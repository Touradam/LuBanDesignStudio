import type { EvolutionData, OcctKernel, ShapeHandle } from "occt-wasm";
import { preciseBounds, volume } from "./boolean";
import { resolveEdges } from "./edge-input";
import type { EdgeRef } from "./reference-schema";

export type FinishStep = {
  target: string; body: string; input: string; edges: EdgeRef[];
  operation: "fillet" | "chamfer"; size: number; propagation: "tangent";
};
export type FinishChange = {
  id: string; before: number; after: number; affected: number; surfaces: string[];
};
export type FinishTiming = { resolution?: number; finishing?: number };

function generatedFaces(history: EvolutionData) {
  const generated = new Map<number, number[]>();
  const data = history.edgeGeneratedIndexed;
  for (let i = 0; i < data.length;) {
    const input = data[i++], edge = data[i++], count = data[i++];
    for (let j = 0; j < count; j++) {
      const kind = data[i++], face = data[i++];
      if (input !== 0 || kind !== 4) continue;
      const faces = generated.get(edge) ?? [];
      faces.push(face);
      generated.set(edge, faces);
    }
  }
  return generated;
}

// The caller's replay checkpoint owns all handles, including the returned result.
export function finishSolid(k: OcctKernel, stock: ShapeHandle, roles: Map<number, string>, step: FinishStep,
  before: number, timing?: FinishTiming) {
  const { size, edges, body, input } = step;
  const round = step.operation === "fillet";
  const label = round ? "Fillet radius" : "Chamfer distance";
  if (!Number.isFinite(size) || size < 0.001) throw Error(`${label} must be at least 0.001 mm.`);
  const start = timing && performance.now();
  const source = resolveEdges(k, stock, roles, body, input, edges);
  const handles = source.selected.map(e => e.handle);
  const bound = 2147483647;
  const hashes = k.subShapeHashes(source.solid, "face", bound);
  const resolved = timing && performance.now();
  if (timing) timing.resolution = (timing.resolution ?? 0) + resolved! - start!;
  let history: EvolutionData;
  try {
    // One contour-building call for the whole set, never sequential retries.
    history = round ? k.filletWithHistory(source.solid, handles, size, hashes, bound)
      : k.chamferWithHistory(source.solid, handles, size, hashes, bound);
  } catch {
    throw Error(`${label} ${size} mm failed. Reduce the size or change the edge set. Check tangent neighbors and local clearance.`);
  }
  const result = history.result;
  const after = volume(k, result);
  preciseBounds(k, result);
  const generated = generatedFaces(history);
  if (source.selected.some(e => !generated.has(e.index)))
    throw Error("A selected edge did not produce a finish. Check for tangent or overlapping selections.");
  const faces = k.getSubShapes(result, "face");
  const indices = [...new Set([...generated.values()].flat())];
  const surfaces = indices.map(index => {
    const face = faces[index];
    if (face === undefined || !(k.getSurfaceArea(face) > 0)) throw Error("Invalid finishing surface.");
    const type = k.surfaceType(face);
    if (round && type === "cylinder") {
      const surface = k.surfaceData(face);
      if (!("radius" in surface) || Math.abs(surface.radius - size) > Math.max(1e-7, size * 1e-9))
        throw Error("Unexpected generated radius. Check local curvature.");
    }
    if (round && type === "torus") {
      const surface = k.surfaceData(face);
      if (surface.kind !== "torus" || Math.abs(surface.minorRadius - size) > Math.max(1e-7, size * 1e-9))
        throw Error("Unexpected shoulder fillet radius. Check local curvature.");
    }
    return type;
  });
  if (timing) timing.finishing = (timing.finishing ?? 0) + performance.now() - resolved!;
  const change: FinishChange = { id: step.target, before, after, affected: generated.size, surfaces };
  return { source, history, generated, indices, change };
}
