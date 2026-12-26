import { OcctKernel, type BoundingBox, type ShapeHandle, type TessellateOptions } from "occt-wasm";
import { extractTopology, type Topology } from "./topology";
import { evolveFaces, primitiveRole, sweepRoles } from "./provenance";
import { message, shapeSchema, type Shape } from "./model";
import { combine, volume, type Chain, type Change } from "./boolean";
import { stepLimit } from "./features";
import { checkMeasure, withFace } from "./face";
import { extrusionSchema, sweepVector, throughDistance, throughSchema, type Extrusion, type Prism } from "./extrusion";

export interface Solid {
  topology: Topology;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  volume: number;
  bounds: BoundingBox;
  profileArea?: number;
  changes?: Change[];
  delta?: DisplayMesh;
  original?: DisplayMesh;
  toolCenter?: [number, number, number];
}
export type DisplayMesh = Pick<Solid, "positions" | "normals" | "indices">;
export type Recipe = Shape | Prism | Chain;
export interface SolidKernel {
  build(shape: Recipe): Solid;
}
export type Timings = { boolean: number; tessellation: number; topology: number };

function recipe(k: OcctKernel, shape: Shape): ShapeHandle {
  if (shape.kind === "Sphere") return k.makeSphere(shape.diameter / 2);
  if (shape.kind === "Cylinder") {
    const body = k.makeCylinder(shape.diameter / 2, shape.height);
    const ring = shape.bore ? k.cut(body,
      k.translate(k.makeCylinder(shape.bore / 2, shape.height + 2), 0, 0, -1)) : body;
    return k.translate(ring, 0, 0, -shape.height / 2);
  }
  const { width: w, depth: d, height: h, fillet, slots } = shape;
  let body = k.makeBox(w, d, h);
  if (fillet) body = k.fillet(body, k.getSubShapes(body, "edge"), fillet);
  if (shape.rim) {
    const { rim, floor } = shape;
    const bottom = floor || -1;
    const cutter = k.makeBox(w - rim * 2, d - rim * 2, h - bottom + 1);
    body = k.cut(body, k.translate(cutter, rim, rim, bottom));
  }
  if (slots) {
    const pitch = w * 0.58 / slots;
    const gap = Math.min(pitch * 0.45, d * 0.14);
    const length = d * 0.48;
    // Extend both ends beyond the stock to avoid coincident cutter faces.
    const tool = k.makeBox(gap, length, h + gap * 2);
    const rounded = k.fillet(tool, k.getSubShapes(tool, "edge"), gap * 0.47);
    for (let i = 0; i < slots; i++) {
      const x = (w - gap) / 2 + (i - (slots - 1) / 2) * pitch;
      body = k.cut(body, k.translate(rounded, x, (d - length) / 2, -gap));
    }
  }
  return k.translate(body, -w / 2, -d / 2, -h / 2);
}

export function withPrism<T>(k: OcctKernel, prism: Prism,
  consume: (handle: ShapeHandle, area: number, roles: Map<number, string>) => T) {
  extrusionSchema.parse(prism.parameters);
  return sweep(k, prism, consume);
}

function sweep<T>(k: OcctKernel, prism: Prism,
  consume: (handle: ShapeHandle, area: number, roles: Map<number, string>) => T) {
  const { plane, parameters, region } = prism;
  const { offset, vector } = sweepVector(plane, parameters);
  return withFace(k, plane, region, offset, (face, area) => {
    const bound = 2147483647;
    const history = k.extrudeWithHistory(face, ...vector, k.subShapeHashes(face, "face", bound), bound);
    const handle = history.result;
    const sides = [region.outer, ...region.holes].reduce((sum, loop) => sum + loop.edges.length, 0);
    if (k.getSubShapes(handle, "face").length !== sides + 2)
      throw Error("Extrusion lost a boundary wall or end cap.");
    return consume(handle, area, sweepRoles(k, face, prism, offset, history));
  });
}

export function readSolid(k: OcctKernel, handle: ShapeHandle, profileArea?: number, depth?: number,
  settings: TessellateOptions = { linearDeflection: 0.06, angularDeflection: 0.22 }, timing?: Timings): Solid {
  if (!k.isValid(handle) || k.getSubShapes(handle, "solid").length !== 1)
    throw Error("Operation did not produce one valid solid.");
  const volume = k.getVolume(handle);
  if (!Number.isFinite(volume) || volume <= 0) throw Error("Invalid solid volume.");
  if (profileArea !== undefined && depth !== undefined) checkMeasure(volume, profileArea * depth, "extrusion volume");
  const bounds = k.getBoundingBox(handle, { precise: true, useTriangulation: false });
  if (!Object.values(bounds).every(Number.isFinite) || bounds.xmax <= bounds.xmin ||
    bounds.ymax <= bounds.ymin || bounds.zmax <= bounds.zmin) throw Error("Invalid solid bounds.");
  const started = timing && performance.now();
  const mesh = k.meshShape(handle, settings);
  if (timing) timing.tessellation += performance.now() - started!;
  const { positions, normals, indices } = mesh;
  if (!indices.length || indices.length % 3 || !positions.length || positions.length % 3 ||
    normals.length !== positions.length || !indices.every(i => i < positions.length / 3) ||
    !positions.every(Number.isFinite) || !normals.every(Number.isFinite))
    throw Error("Invalid display mesh.");
  const extracting = timing && performance.now();
  const topology = extractTopology(k, handle, mesh);
  if (timing) timing.topology += performance.now() - extracting!;
  return { positions, normals, indices, volume, bounds, profileArea, topology };
}

function replay(k: OcctKernel, chain: Chain, settings?: TessellateOptions, timing?: Timings): Solid {
  if (!chain.steps.length || chain.steps.length > stepLimit) throw Error("Invalid feature count.");
  const changes: Change[] = [];
  const mesh = (h: ShapeHandle): DisplayMesh => {
    const { positions, normals, indices } = k.meshShape(h, settings ?? { linearDeflection: 0.06, angularDeflection: 0.22 });
    return { positions, normals, indices };
  };
  // Enter the next step before releasing the current one. The bounded stack
  // owns every tool, result and subshape, even when a downstream step fails.
  function evaluate(stock: ShapeHandle, before: number, index: number, roles: Map<number, string>): Solid {
    const step = chain.steps[index];
    const last = index === chain.steps.length - 1;
    try {
      let parameters: Extrusion;
      if (step.parameters.mode === "through") {
        if (step.operation !== "cut") throw Error("Through All is only available for cuts.");
        const { direction } = throughSchema.parse(step.parameters);
        const bounds = k.getBoundingBox(stock, { precise: true, useTriangulation: false });
        parameters = { direction, mode: "one-sided", depth: throughDistance(step.plane, direction, bounds) };
      } else parameters = extrusionSchema.parse(step.parameters);
      return sweep(k, { ...step, parameters, kind: "Prism" }, (tool, _, swept) => {
        const start = timing && performance.now();
        const { history, change, material } = combine(k, stock, tool, step, before, parameters.depth, last && !!chain.preview);
        if (timing) timing.boolean += performance.now() - start!;
        const next = evolveFaces(k, history, stock, tool, roles, swept, step.target);
        changes.push(change);
        if (!last) return evaluate(history.result, change.after, index + 1, next);
        const solid = readSolid(k, history.result, undefined, undefined, settings, timing);
        solid.changes = changes;
        solid.topology.state = step.target;
        for (const face of solid.topology.face) {
          const role = next.get(face.id);
          face.role = role === "primitive" && base.kind !== "Prism" ? primitiveRole(base, face) : role;
        }
        if (material !== undefined) {
          const { x, y, z } = k.getCenterOfMass(tool);
          solid.toolCenter = [x, y, z];
          solid.delta = mesh(material);
          solid.original = mesh(stock);
        }
        return solid;
      });
    } catch (err) {
      if (!last && changes.length > index) throw err;
      throw Error(`${step.operation === "join" ? "Join" : "Cut"} ${step.target}: ${message(err)}`);
    }
  }
  const base = chain.base;
  if (base.kind === "Prism") return withPrism(k, base, (stock, area, roles) => {
    const initial = volume(k, stock);
    checkMeasure(initial, area * base.parameters.depth, "base volume");
    return { ...evaluate(stock, initial, 0, roles), profileArea: area };
  });
  const mark = k.checkpoint();
  try {
    const stock = recipe(k, shapeSchema.parse(base));
    const roles = new Map(k.getSubShapes(stock, "face").map((_, id) => [id, "primitive"] as const));
    return evaluate(stock, volume(k, stock), 0, roles);
  } finally { k.releaseSince(mark); }
}

export function adapter(k: OcctKernel, settings?: TessellateOptions, timing?: Timings): SolidKernel {
  return {
    build(input) {
      if (input.kind === "Chain") return replay(k, input, settings, timing);
      if (input.kind === "Prism")
        return withPrism(k, input, (handle, area, roles) => {
          const solid = readSolid(k, handle, area, input.parameters.depth, settings, timing);
          for (const f of solid.topology.face) f.role = roles.get(f.id);
          return solid;
        });
      const shape = shapeSchema.parse(input);
      const mark = k.checkpoint();
      try {
        const solid = readSolid(k, recipe(k, shape), undefined, undefined, settings, timing);
        for (const f of solid.topology.face) f.role = primitiveRole(shape, f);
        return solid;
      } finally {
        k.releaseSince(mark);
      }
    },
  };
}

export async function createKernel(): Promise<SolidKernel> {
  return adapter(await OcctKernel.init());
}
