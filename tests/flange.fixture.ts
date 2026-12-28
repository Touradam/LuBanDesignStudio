import assert from "node:assert/strict";
import type { Constraint } from "../lib/constraint-schema";
import { latestState } from "../lib/features";
import type { Geometry } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { addBody, box, commit, commitParameters, current, putModification, putPattern, putRevolve, putSketch,
  type Document, type Project } from "../lib/model";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import { tau, type Entity, type XY } from "../lib/sketch";
import { solve } from "../lib/solver";
import { part } from "./combine.fixture";
import { apply, byRoles } from "./finish.fixture";
import { circle, polygon } from "./profiles.fixture";

export const dimensions = { FlangeDiameter: 100, Thickness: 12, BoreDiameter: 20, BoltCircle: 70, HoleDiameter: 6, Chamfer: 1 };
const mm = (value: number) => ({ kind: "input", unit: "mm", value } as const);
const origin = { entity: "datum", anchor: "at" } as const;
const datum: Entity = { kind: "point", id: "datum", at: [0, 0], construction: true };
const fixed: Constraint = { version: 1, id: "fix", type: "fixed", refs: [origin], target: [0, 0] };
function drive(id: string, type: "dx" | "dy", entity: string, value: number, label: XY): Constraint {
  return { version: 1, id, type, refs: [origin, { entity, anchor: entity === "hole" ? "center" : "a" }], value, label };
}

function drill(p: Project, body: string, id: string, x: number, y: number) {
  const entities = [circle("hole", [x, y], 3), datum];
  const constraints: Constraint[] = [fixed, drive("BoltRadius", "dx", "hole", x, [x/2, y-10]),
    drive("level", "dy", "hole", y, [x+12, y/2]),
    { version: 1, id: "HoleDiameter", type: "diameter", refs: [{ entity: "hole" }], value: 6, label: [x+6,y+6] }];
  assert.equal(solve(entities, constraints).dof, 0);
  const sketch = putSketch(p, { id, name: `${id} center`, plane: "XY", entities, constraints, archived: false, visible: true });
  return putModification(sketch, { kind: "modify", target: id, name: `${id} hole`, body, operation: "cut",
    inputs: [`sketch:${id}`, latestState(p.features, body)], profile: "circle:hole",
    parameters: { mode: "through", direction: "positive" } });
}

export function flangeBlank(project: string, sizes: Record<string, number>) {
  const doc = commitParameters(blank(project), "Engineering parameters", { create: [
    ...Object.entries(sizes).map(([name, value]) => ({ id: name, name, dimension: "length" as const, definition: mm(value) })),
    ...Object.entries({ OuterRadius: "FlangeDiameter / 2", BoreRadius: "BoreDiameter / 2", BoltRadius: "BoltCircle / 2" })
      .map(([name, definition]) => ({ id: name, name, dimension: "length" as const, definition })),
    { id: "HoleCount", name: "HoleCount", dimension: "scalar", definition: { kind: "input", value: 8 } },
    { id: "Span", name: "BoltSpan", dimension: "angle", definition: { kind: "input", value: 360, unit: "deg" } },
  ] });
  const entities = polygon([[10, 0], [50, 0], [50, 12], [10, 12]]);
  const constraints = [...automatic("rectangle", entities, [10, 0]), fixed, drive("BoreRadius", "dx", "p0", 10, [5, -6]),
    drive("OuterRadius", "dx", "p1", 50, [25, -12]), drive("level", "dy", "p0", 0, [-6, 0]),
    drive("Thickness", "dy", "p2", 12, [58, 6])];
  entities.push(datum);
  assert.equal(solve(entities, constraints).dof, 0);
  const sketch = putSketch(current(doc), { id: "section", name: "Annular section", plane: "XZ",
    entities, constraints, archived: false, visible: true });
  const stock = putRevolve(sketch, { kind: "revolve", target: "ring", output: "flange", inputs: ["sketch:section"],
    profile: regions(entities)[0].ref, parameters: { axis: "vertical", direction: "forward", angle: tau } },
  { ...part("flange", { kind: "Revolution" }), material: "Titanium", name: "Mounting flange" });
  return commit(doc, "Revolve ring", { ...stock, bindings: ["BoreRadius", "OuterRadius", "Thickness"]
    .map(parameter => ({ target: `sketch:section:${parameter}`, parameter })) });
}

export async function flange(engine: Geometry) {
  let doc = flangeBlank("LuBan-Mounting-Flange-V1", dimensions);
  const rim = await apply(engine, current(doc), "chamfer", 1, byRoles("outer:line:p1", "outer:line:p2"), "Chamfer", "flange");
  doc = commit(doc, "Break upper edge", { ...rim, bindings: [...rim.bindings, { target: "finish:Chamfer", parameter: "Chamfer" }] });
  const seed = drill(current(doc), "flange", "Bolt", 35, 0);
  doc = commit(doc, "Through hole", { ...seed, bindings: [...seed.bindings,
    ...["BoltRadius", "HoleDiameter"].map(parameter => ({ target: `sketch:Bolt:${parameter}`, parameter }))] });
  return commit(doc, "Circular bolt pattern", putPattern(current(doc), { kind: "pattern", target: "bolts",
    name: "Bolt circle", operation: "cut", generator: "modify:Bolt", body: "flange", inputs: [],
    spec: { kind: "circular", axis: "Z", reverse: false, count: 8, angle: tau } },
  [{ target: "pattern:bolts:count", parameter: "HoleCount" }, { target: "pattern:bolts:angle", parameter: "Span" }]));
}

export function mountingPlate() {
  let doc = blank("LuBan-Mounting-Plate-V1");
  const plate = part("plate", box(120, 80, 8), [0, 0, 4]);
  doc = commit(doc, "Plate blank", addBody(current(doc), { ...plate, material: "Aluminum" }));
  for (const [id, y] of [["Front", -25], ["Rear", 25]] as const) {
    const seed = drill(current(doc), "plate", id, -40, y);
    const base = { kind: "pattern", generator: `modify:${id}`, operation: "cut", body: "plate" } as const;
    const mirrored = putPattern(seed, { ...base, inputs: [], target: `${id}Ends`, name: `${id} ends`,
      spec: { kind: "mirror", plane: "YZ" } });
    doc = commit(doc, `${id} mirrored ends`, mirrored);
    doc = commit(doc, `${id} row`, putPattern(mirrored, { ...base, inputs: [], target: `${id}Row`, name: `${id} row`,
      spec: { kind: "linear", axis: "X", count: 4, spacing: 20, reverse: false } }));
  }
  return doc;
}

type Changes = Partial<typeof dimensions & { HoleCount: number; Span: number }>;
export const change = (doc: Document, changes: Changes) => commitParameters(doc, "Change flange", {
  edit: Object.entries(changes).map(([id, value]) => ({ id, definition: id === "HoleCount" ?
    { kind: "input", value } : id === "Span" ? { kind: "input", value, unit: "deg" } : mm(value) })),
});
export const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-5, `${a} vs ${b}`);
export function inspect(s: Solid, changes: Changes = {}) {
  const p = { ...dimensions, HoleCount: 8, Span: 360, ...changes };
  const r = p.FlangeDiameter/2, c = p.Chamfer, h = p.Thickness, n = p.HoleCount;
  near(s.volume, Math.PI * ((r*r - (p.BoreDiameter/2)**2 - n*(p.HoleDiameter/2)**2)*h - r*c*c + c**3/3));
  near(s.bounds.xmax, r); near(s.bounds.zmax, h);
  const holes = s.topology.face.filter(f => f.type === "cylinder" && Math.abs(f.radius! - p.HoleDiameter/2) < 1e-6);
  assert.equal(holes.length, n);
  const slots = s.patterns![0].slots;
  assert.deepEqual(slots, Array.from({ length: n-1 }, (_, i) => String(i+1)));
  for (let i = 0; i < n; i++) {
    const angle = p.Span / 180 * Math.PI * i / (p.Span === 360 ? n : n-1);
    const face = holes.find(f => Math.hypot(f.centroid[0]-p.BoltCircle/2*Math.cos(angle),
      f.centroid[1]-p.BoltCircle/2*Math.sin(angle)) < 1e-6);
    assert.ok(face);
    near(face.area, Math.PI * p.HoleDiameter * h);
    assert.ok(face.role?.startsWith(i ? `repeat:bolts:${i}:` : "op:Bolt:"));
  }
}
