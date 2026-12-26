import assert from "node:assert/strict";
import type { SceneData } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, type Document } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { centers } from "./enclosure.fixture";

export const independent = {
  EnclosureWidth: 120, EnclosureDepth: 80, BaseHeight: 32, WallThickness: 3, FloorThickness: 3,
  LidThickness: 3, ExternalRadius: 5, BossDiameter: 8, MountingHoleDiameter: 3,
};
export type Inputs = Partial<typeof independent>;
const formulas = {
  CavityWidth: "EnclosureWidth - 2 * WallThickness", CavityDepth: "EnclosureDepth - 2 * WallThickness",
  PocketDepth: "BaseHeight - FloorThickness", InternalRadius: "ExternalRadius - WallThickness",
  LidWidth: "EnclosureWidth", LidDepth: "EnclosureDepth", LidRadius: "ExternalRadius",
  AssembledHeight: "BaseHeight + LidThickness",
};
export const mm = (value: number) => ({ kind: "input", value, unit: "mm" } as const);
const fields = (name: string) => ({ id: `id_${name}`, name, dimension: "length" as const, description: `Enclosure: ${name}` });
const create = [
  ...Object.entries(independent).map(([name, value]) => ({ ...fields(name), definition: mm(value) })),
  ...Object.entries(formulas).map(([name, definition]) => ({ ...fields(name), definition })),
];
export const attach = (doc: Document) => commitParameters(doc, "Design intent", { create });
const link = (target: string, name: keyof typeof independent | keyof typeof formulas) => ({ target, parameter: fields(name).id });
const bindings = [
  link("sketch:basePlan:width", "EnclosureWidth"), link("sketch:basePlan:depth", "EnclosureDepth"),
  link("sketch:cavityPlan:width", "CavityWidth"), link("sketch:cavityPlan:depth", "CavityDepth"),
  link("sketch:lidPlan:width", "LidWidth"), link("sketch:lidPlan:depth", "LidDepth"),
  link("extrude:basePad", "BaseHeight"), link("modify:cavity", "PocketDepth"), link("extrude:lidPad", "LidThickness"),
  link("finish:baseRound", "ExternalRadius"), link("finish:inner", "InternalRadius"), link("finish:lidRound", "LidRadius"),
  ...centers.flatMap((_, i) => [link(`sketch:boss${i + 1}Plan:diameter`, "BossDiameter"),
    link(`sketch:bore${i + 1}Plan:diameter`, "MountingHoleDiameter")]),
];

export const productV2 = "LuBan-Parametric-Enclosure-V2";
export function bindEnclosure(source: Document) {
  const named = commitParameters(source, "Link enclosure", { create }, bindings);
  // A separate project, preserving V1 history and every feature and sketch ID.
  return commit({ ...named, projectId: crypto.randomUUID() }, "Enclosure V2", { ...current(named), name: productV2 });
}
export function resize(doc: Document, edits: Inputs, label = "Resize enclosure") {
  return commitParameters(doc, label, { edit: Object.entries(edits).map(([name, value]) =>
    ({ id: fields(name).id, definition: mm(value) })) });
}
export const variants = {
  Wide: { EnclosureWidth: 150, EnclosureDepth: 90, ExternalRadius: 7, WallThickness: 3.5 },
  Tall: { BaseHeight: 48, FloorThickness: 4, LidThickness: 4, BossDiameter: 10, MountingHoleDiameter: 4 },
  Compact: { EnclosureWidth: 116, EnclosureDepth: 76, BaseHeight: 28, ExternalRadius: 4, WallThickness: 2.5, LidThickness: 2.5 },
} satisfies Record<string, Inputs>;

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= Math.max(1e-6, Math.abs(expected) * 1e-9), `${actual} != ${expected}`);
}
function face(s: Solid, role: string) {
  const found = s.topology.face.filter(f => f.role === role);
  assert.equal(found.length, 1, role);
  return found[0];
}
function corners(s: Solid, radius: number, w: number, d: number, bottom: number, top: number) {
  const rounds = s.topology.face.filter(f => f.type === "cylinder" && Math.abs(f.radius! - radius) < 1e-6
    && Math.abs(f.bounds.zmax - top) < 1e-6 && Math.abs(f.bounds.zmin - bottom) < 1e-6);
  assert.equal(rounds.length, 4);
  const quadrants = new Set<string>();
  for (const f of rounds) {
    const b = f.bounds;
    near(f.area, Math.PI * radius / 2 * (top - bottom));
    const sx = Math.sign(f.centroid[0]), sy = Math.sign(f.centroid[1]);
    quadrants.add(`${sx},${sy}`);
    near(sx > 0 ? b.xmax : -b.xmin, w / 2);
    near(sy > 0 ? b.ymax : -b.ymin, d / 2);
    near(sx > 0 ? b.xmin : -b.xmax, w / 2 - radius);
    near(sy > 0 ? b.ymin : -b.ymax, d / 2 - radius);
  }
  assert.equal(quadrants.size, 4);
}

// Expected values depend only on the requested inputs, not on the expression
// graph, the numeric recipes, or a second call to the geometry generator.
export function examine(doc: Document, scene: SceneData, edits: Inputs = {}) {
  const { EnclosureWidth: w, EnclosureDepth: d, BaseHeight: h, WallThickness: wall, FloorThickness: floor,
    LidThickness: t, ExternalRadius: r, BossDiameter, MountingHoleDiameter } = { ...independent, ...edits };
  const boss = BossDiameter / 2, hole = MountingHoleDiameter / 2, inner = r - wall;
  const a = w - 2 * wall, b = d - 2 * wall, base = scene.get("base")!, lid = scene.get("lid")!;
  const project = current(doc);
  assert.equal(project.bindings.length, 20);
  assert.equal(scene.attachments.size, 17);
  assert.equal(scene.size, 2);
  for (const part of project.parts) {
    assert.deepEqual(part.position, [0, 0, 0]);
    assert.deepEqual(part.rotation, [0, 0, 0]);
  }
  const cavity = face(base, "op:cavity:end").bounds;
  near(cavity.xmin, -a / 2); near(cavity.xmax, a / 2);
  near(cavity.ymin, -b / 2); near(cavity.ymax, b / 2);
  near(cavity.zmin, floor); near(base.bounds.zmin, 0); near(base.bounds.zmax, h);
  near(base.bounds.zmax - cavity.zmin, h - floor);
  near(lid.bounds.zmin, base.bounds.zmax); near(lid.bounds.zmax, h + t);
  near(evaluate(project.parameters).value("id_AssembledHeight", "length"), lid.bounds.zmax);
  for (const s of [base, lid]) {
    near(s.bounds.xmin, -w / 2); near(s.bounds.xmax, w / 2);
    near(s.bounds.ymin, -d / 2); near(s.bounds.ymax, d / 2);
  }
  for (let i = 0; i < 4; i++) {
    const role = `outer:line:p${i}`, axis = i % 2 ? 0 : 1;
    near(Math.abs(face(base, role).centroid[axis] - face(base, `op:cavity:${role}`).centroid[axis]), wall);
  }
  corners(base, r, w, d, 0, h);
  corners(base, inner, a, b, floor, h);
  corners(lid, r, w, d, h, h + t);
  const cones = base.topology.face.filter(f => f.type === "cone");
  assert.equal(cones.length, 4);
  let clearance = Infinity;
  for (const [i, [x, y]] of centers.entries()) {
    const post = face(base, `op:boss${i+1}:outer:circle:disk`);
    const bore = face(base, `op:bore${i+1}:outer:circle:disk`);
    near(post.radius!, boss); near(bore.radius!, hole);
    for (const f of [post, bore]) {
      near(f.centroid[0], x); near(f.centroid[1], y);
    }
    near(post.bounds.zmin, floor); near(post.bounds.zmax, floor + 8);
    near(bore.bounds.zmin, floor + 2); near(bore.bounds.zmax, floor + 7.5);
    const cone = cones.find(f => Math.hypot(f.centroid[0] - x, f.centroid[1] - y) < 1e-6)!;
    near(cone.bounds.zmax, floor + 8); near(cone.bounds.zmin, floor + 7.5);
    assert.ok(cone.edges.some(id => Math.abs(base.topology.edge[id].radius! - hole - 0.5) < 1e-6));
    // Distance inside a rounded rectangle, minus the boss envelope.
    const dx = Math.abs(x) - (a / 2 - inner), dy = Math.abs(y) - (b / 2 - inner);
    const gap = inner - Math.min(Math.max(dx, dy), 0) - Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    clearance = Math.min(clearance, gap - boss);
  }
  assert.ok(clearance > 0 && boss > hole + 0.5 && h > floor + 8);
  assert.deepEqual(base.finishes!.map(c => c.affected), [4, 4, 4]);
  assert.equal(face(lid, "end").boundaries, 7);
  assert.equal(lid.changes!.length, 6);
  for (const change of lid.changes!) near(change.before - change.after, 60 * t);
  const loss = 4 - Math.PI;
  const mounts = 4 * Math.PI * (boss ** 2 * 8 - hole ** 2 * 6 - hole * 0.25 - 0.125 / 3);
  near(base.volume, (w * d - loss * r ** 2) * h - (a * b - loss * inner ** 2) * (h - floor) + mounts - 40 * wall);
  near(lid.volume, (w * d - loss * r ** 2 - 360) * t);
  return { base: base.volume, lid: lid.volume, clearance, faces: [base.topology.face.length, lid.topology.face.length] };
}
