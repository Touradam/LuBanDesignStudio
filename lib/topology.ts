import type { BoundingBox, IndexedAncestors, Mesh, OcctKernel, ShapeHandle, Vec3 } from "occt-wasm";
import type { Vector } from "./model";

// Positions are unique only within this generated solid. Ownership is supplied
// by the scene's body key, so identical placed instances can share all buffers.
export type Face = {
  kind: "face"; id: number; type: string; area: number; centroid: Vector; bounds: BoundingBox;
  normal?: Vector; point?: Vector; radius?: number; boundaries: number; role?: string;
  majorRadius?: number; minorRadius?: number;
  axis?: { point: Vector; direction: Vector };
  edges: number[]; adjacent: number[]; offset: number; count: number;
};
export type Edge = {
  kind: "edge"; id: number; type: string; length: number; start?: Vector; end?: Vector;
  radius?: number; center?: Vector; closed: boolean; seam: boolean; degenerate: boolean;
  vertices: number[]; faces: number[]; offset: number; count: number;
};
export type Vertex = { kind: "vertex"; id: number; point: Vector; edges: number[]; faces: number[] };
export type Element = Face | Edge | Vertex;
export type Topology = { state?: string; face: Face[]; edge: Edge[]; vertex: Vertex[]; lines: Float32Array };

function xyz({ x, y, z }: Vec3): Vector {
  if (![x, y, z].every(Number.isFinite)) throw Error("Invalid topology coordinate.");
  return [x, y, z];
}
function parents({ offsets, values }: IndexedAncestors, id: number) {
  return Array.from(values.subarray(offsets[id], offsets[id + 1]));
}
function location(k: OcctKernel, f: ShapeHandle, type: string) {
  const { uMin, uMax, vMin, vMax } = k.uvBounds(f);
  // A surface centroid can be in a hole. Only label an actual trimmed point.
  for (const [a, b] of [[0.5, 0.5], [0.15, 0.15], [0.85, 0.85], [0.15, 0.85], [0.85, 0.15]]) {
    const u = uMin + a * (uMax - uMin), v = vMin + b * (vMax - vMin);
    if (k.classifyPointOnFace(f, u, v) === "in")
      return { point: xyz(k.pointOnSurface(f, u, v)), normal: xyz(k.surfaceNormal(f, u, v)) };
  }
  return type === "plane" ? { normal: xyz(k.surfaceNormal(f, uMin, vMin)) } : {};
}

// In occt-wasm 5.28 the starts/counts are scalar offsets (indices or XYZ
// floats), not triangle or vector numbers. Check the full partition at runtime.
function ranges(groups: Int32Array | undefined, indexed: Int32Array | undefined, size: number, length: number) {
  if (!groups || !indexed || groups.length !== indexed.length * 3) throw Error("Missing topology groups.");
  const result = new Map<number, { offset: number; count: number }>();
  let next = 0;
  indexed.forEach((id, i) => {
    const offset = groups[i * 3], count = groups[i * 3 + 1];
    if (id < 0 || id >= size || result.has(id) || offset !== next || count <= 0 || count % 3)
      throw Error("Inconsistent topology mapping.");
    result.set(id, { offset, count });
    next += count;
  });
  if (next !== length) throw Error("Incomplete topology mapping.");
  return result;
}

export function extractTopology(k: OcctKernel, shape: ShapeHandle, mesh: Mesh): Topology {
  const faces = k.getSubShapes(shape, "face"), edges = k.getSubShapes(shape, "edge");
  const fe = k.ancestorsIndexed(shape, "edge", "face");
  const ve = k.ancestorsIndexed(shape, "vertex", "edge"), vf = k.ancestorsIndexed(shape, "vertex", "face");
  const groups = ranges(mesh.faceGroups, mesh.faceGroupsIndexed, faces.length, mesh.indices.length);
  const wire = k.wireframe(shape, { source: "triangulation" });
  const paths = ranges(wire.edgeGroups, wire.edgeGroupsIndexed, edges.length, wire.points.length);
  if (!wire.points.every(Number.isFinite)) throw Error("Invalid edge samples.");
  const vertex = k.getSubShapes(shape, "vertex").map((v, id): Vertex => ({
    kind: "vertex", id, point: xyz(k.vertexPosition(v)), edges: parents(ve, id), faces: parents(vf, id),
  }));
  const edge = edges.map((e, id): Edge => {
    const faces = parents(fe, id), vertices = k.subShapesIndexed(shape, e, "vertex");
    const length = k.getLength(e), path = paths.get(id);
    if (!Number.isFinite(length) || length < 0 || vertices.some(v => !vertex[v])) throw Error("Invalid B-rep edge.");
    const degenerate = !path && length < 1e-7;
    if (!path && !degenerate) throw Error("Missing edge display mapping.");
    const common = { id, length, faces, vertices, degenerate, seam: !degenerate && faces.length === 1 };
    if (!path) return { ...common, kind: "edge", type: "degenerate", closed: false, offset: 0, count: 0 };
    const curve = k.curveData(e);
    const closed = vertices.length === 1 && k.curveIsClosed(e);
    return { ...common, ...path, kind: "edge", type: curve.kind, closed,
      ...(!closed && { start: xyz(k.curvePointAtParam(e, curve.first)), end: xyz(k.curvePointAtParam(e, curve.last)) }),
      ...(curve.kind === "circle" && { center: xyz(curve.center), radius: curve.radius }) };
  });
  const face = faces.map((f, id): Face => {
    const type = k.surfaceType(f), area = k.getSurfaceArea(f);
    const surface = type === "cylinder" || type === "sphere" || type === "torus" ? k.surfaceData(f) : undefined;
    const edges = k.subShapesIndexed(shape, f, "edge");
    const adjacent = [...new Set(edges.flatMap(i => edge[i].faces))].filter(i => i !== id);
    const bounds = k.getBoundingBox(f, { precise: true, useTriangulation: false });
    if (!groups.has(id) || !(area > 0) || !Number.isFinite(area) || !Object.values(bounds).every(Number.isFinite))
      throw Error("Invalid face geometry or missing tessellation.");
    return { kind: "face", id, type, area, bounds, edges, adjacent, ...groups.get(id)!,
      ...location(k, f, type), centroid: xyz(k.getSurfaceCenterOfMass(f)),
      boundaries: k.subShapesIndexed(shape, f, "wire").length,
      ...(surface?.kind === "torus" && { majorRadius: surface.majorRadius, minorRadius: surface.minorRadius }),
      ...(surface?.kind === "cylinder" && { axis: { point: xyz(surface.location), direction: xyz(surface.axis) } }),
      ...(surface && "radius" in surface && { radius: surface.radius }) };
  });
  return { face, edge, vertex, lines: wire.points };
}

export function triangleFace(t: Topology, triangle: number) {
  const index = triangle * 3;
  return t.face.find(f => f.offset <= index && index < f.offset + f.count);
}
