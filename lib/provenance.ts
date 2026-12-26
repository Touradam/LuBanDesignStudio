import type { EvolutionData, OcctKernel, ShapeHandle, Vec3 } from "occt-wasm";
import type { Prism } from "./extrusion";
import type { Shape, Vector } from "./model";
import { arc, polar, world } from "./sketch";
import type { Face } from "./topology";
import { checkIsometry, checkRigid } from "./placement";
import { checkMeasure } from "./face";
import { volume } from "./boolean";
import type { finishSolid, FinishStep } from "./finish-kernel";

const near = (p: Vec3, q: Vector) => Math.hypot(p.x - q[0], p.y - q[1], p.z - q[2]) <= 1e-7;

// makeWire can replace edges to join their vertices. Match the *finished*
// input face's trimmed curves in this build only, then use indexed history.
export function sweepRoles(k: OcctKernel, face: ShapeHandle, { region, plane }: Pick<Prism, "plane" | "region">, offset: number,
  history: EvolutionData) {
  const roles = new Map<number, string>();
  if (history.firstShapeIndexed.length === 1) roles.set(history.firstShapeIndexed[0], "start");
  if (history.lastShapeIndexed.length === 1) roles.set(history.lastShapeIndexed[0], "end");
  const sources = [region.outer, ...region.holes].flatMap(loop => loop.edges.map(e => {
    const role = `${loop === region.outer ? "outer" : "inner"}:${e.kind}:${e.id}`;
    if (e.kind === "circle") return { role, center: world(plane, e.center, offset), radius: e.radius };
    const curve = e.kind === "arc" && arc(e.a, e.through, e.b);
    return { role, a: world(plane, e.a, offset), b: world(plane, e.b, offset),
      mid: curve ? world(plane, polar(curve.center, curve.radius, curve.start + curve.sweep / 2), offset) : undefined };
  }));
  const inputs = k.getSubShapes(face, "edge").map(edge => {
    const c = k.curveData(edge);
    const a = k.curvePointAtParam(edge, c.first), b = k.curvePointAtParam(edge, c.last);
    const mid = k.curvePointAtParam(edge, (c.first + c.last) / 2);
    const matches = sources.filter(s => s.center
      ? c.kind === "circle" && near(c.center, s.center) && Math.abs(c.radius - s.radius) <= 1e-7 && k.curveIsClosed(edge)
      : (s.mid ? c.kind === "circle" && near(mid, s.mid) : c.kind === "line") &&
        ((near(a, s.a) && near(b, s.b)) || (near(a, s.b) && near(b, s.a))));
    return matches.length === 1 ? matches[0].role : undefined;
  });
  const generated = history.edgeGeneratedIndexed;
  const assigned = new Set<number>();
  for (let i = 0; i < generated.length;) {
    const input = generated[i++], edge = generated[i++], count = generated[i++];
    const role = inputs[edge];
    if (input === 0 && role && count === 1 && generated[i] === 4) {
      const id = generated[i + 1];
      if (assigned.has(id)) roles.delete(id);
      else roles.set(id, role);
      assigned.add(id);
    }
    i += 2 * count;
  }
  return roles;
}

export function primitiveRole(s: Shape, f: Pick<Face, "type" | "normal" | "radius">) {
  if (s.kind === "Sphere" && f.type === "sphere") return "sphere";
  if (s.kind === "Cylinder" && f.type === "cylinder" && f.radius !== undefined) {
    if (Math.abs(2 * f.radius - s.diameter) < 1e-7) return "barrel";
    if (s.bore && Math.abs(2 * f.radius - s.bore) < 1e-7) return "bore";
  }
  if (s.kind === "Box" && (s.slots || s.rim || s.fillet)) return;
  if (f.type !== "plane" || !f.normal) return;
  const axis = f.normal.findIndex(x => Math.abs(x) > 1 - 1e-12);
  if (axis >= 0) return `${"XYZ"[axis]}${f.normal[axis] > 0 ? "+" : "-"}`;
}

// Assign axis roles before rotating the input or reversing a cavity wall.
export function primitiveRoles(k: OcctKernel, shape: Shape, handle: ShapeHandle) {
  const roles = new Map<number, string>();
  k.getSubShapes(handle, "face").forEach((face, index) => {
    const type = k.surfaceType(face);
    const n = type === "plane" ? k.surfaceNormal(face, 0, 0) : undefined;
    const surface = type === "cylinder" ? k.surfaceData(face) : undefined;
    const role = primitiveRole(shape, { type, normal: n && [n.x, n.y, n.z],
      radius: surface && "radius" in surface ? surface.radius : undefined });
    if (role) roles.set(index, role);
  });
  return roles;
}

// OCCT 5.28 reports unchanged shapes by identity, modified ones as
// [input, face, count, kind, index, ...]. Never pick one child of a split.
export function evolveFaces(k: OcctKernel, history: EvolutionData, stock: ShapeHandle, tool: ShapeHandle,
  previous: Map<number, string>, swept: Map<number, string>, feature: string, prefix = `op:${feature}:`) {
  return remap(k, history, [stock, tool], [previous, swept], prefix);
}

export function transformTool(k: OcctKernel, tool: ShapeHandle, matrix: number[], roles: Map<number, string>, before: number) {
  checkRigid(matrix);
  return transformInstance(k, tool, matrix, roles, before);
}
export function transformInstance(k: OcctKernel, tool: ShapeHandle, matrix: number[], roles: Map<number, string>, before: number) {
  checkIsometry(matrix);
  const bound = 2147483647;
  const history = k.transformWithHistory(tool, matrix, k.subShapeHashes(tool, "face", bound), bound);
  checkMeasure(volume(k, history.result), before, "rigid tool volume");
  return { handle: history.result, roles: remap(k, history, [tool], [roles], "") };
}

export function finishRoles(k: OcctKernel, step: FinishStep, result: ReturnType<typeof finishSolid>) {
  const { source, history, generated, indices, change } = result;
  const next = remap(k, history, [source.solid], [source.faces], "");
  if (step.operation !== "chamfer") return next;
  const claims = new Map<number, number>();
  for (const faces of generated.values()) for (const face of faces) claims.set(face, (claims.get(face) ?? 0) + 1);
  // Generated planes are addressed by the original pair, never by selection
  // order. A propagated edge, shared patch or split has no such guarantee.
  for (const { ref, index } of source.selected) {
    const faces = generated.get(index);
    if (ref.type !== "line" || faces?.length !== 1) continue;
    const face = faces[0];
    if (claims.get(face) !== 1 || next.has(face) || change.surfaces[indices.indexOf(face)] !== "plane") continue;
    const cap = ref.roles.find(r => r === "start" || r === "end");
    const wall = ref.roles.find(r => /^(outer|inner):line:/.test(r));
    const key = ref.roles.every(r => /^[XYZ][+-]$/.test(r)) ? ref.roles.join(":")
      : cap && wall ? `${cap}:${wall}` : undefined;
    if (key) next.set(face, `bevel:${step.target}:${key}`);
  }
  return next;
}

function remap(k: OcctKernel, history: EvolutionData, handles: ShapeHandle[], sources: Map<number, string>[], prefix: string) {
  const next = new Map<number, string>(), claimed = new Set<number>();
  const maps = handles.map(h => k.subShapesIndexed(history.result, h, "face")
    .map(id => new Set(id < 0 ? [] : [id])));
  const records = history.modifiedIndexed;
  for (let i = 0; i < records.length;) {
    const input = records[i++], from = records[i++], count = records[i++];
    for (let j = 0; j < count; j++) {
      const kind = records[i++], to = records[i++];
      if (kind === 4) maps[input][from].add(to);
    }
  }
  maps.forEach((faces, input) => faces.forEach((indices, source) => {
    const role = sources[input].get(source);
    for (const id of indices) {
      if (claimed.has(id)) next.delete(id);
      else if (role && indices.size === 1) next.set(id, input ? prefix + role : role);
      claimed.add(id);
    }
  }));
  return next;
}
