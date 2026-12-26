import assert from "node:assert/strict";
import type { Constraint } from "../lib/constraint-schema";
import { latestState } from "../lib/features";
import type { Geometry } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, putRevolve, putSketch, type Document } from "../lib/model";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { tau, type XY, type Sketch } from "../lib/sketch";
import { solve } from "../lib/solver";
import { part } from "./combine.fixture";
import { apply, byRoles } from "./finish.fixture";
import { polygon } from "./profiles.fixture";

export const product = "LuBan-Drive-Shaft-V1";
export const inputs = {
  TotalLength: 150, LeftLength: 30, RightLength: 30, LeftDiameter: 20, MainDiameter: 35, RightDiameter: 25,
  ShoulderRadius: 2, EndChamfer: 1, GrooveWidth: 2, GrooveDepth: 1, GrooveOffset: 6, BoreDiameter: 6,
};
const formulas = {
  MainLength: "TotalLength - LeftLength - RightLength", LeftRadius: "LeftDiameter / 2",
  MainRadius: "MainDiameter / 2", RightRadius: "RightDiameter / 2", BoreRadius: "BoreDiameter / 2",
  GrooveRoot: "LeftRadius - GrooveDepth", ToolHeight: "GrooveDepth + 2 mm",
};
const mm = (value: number) => ({ kind: "input", value, unit: "mm" } as const);
const parameters = { axis: "horizontal", direction: "forward", angle: tau } as const;
type Name = keyof typeof inputs | keyof typeof formulas;
type Driver = [index: number, name: Name, label: XY];

// Each corner is shared by coincidence. Horizontal/vertical lines leave
// one freedom per station or radius, plus the two origin coordinates.
function section(id: string, name: string, points: XY[], lengths: Driver[], offsets: Driver[] = []) {
  const entities = polygon(points);
  const constraints: Constraint[] = [];
  const links: { target: string; parameter: string }[] = [];
  const point = (i: number) => ({ entity: `p${i}`, anchor: "a" as const });
  points.forEach(([x], i) => {
    const next = (i + 1) % points.length;
    constraints.push({ version: 1, id: `c${i}`, type: "coincident",
      refs: [{ entity: `p${i}`, anchor: "b" }, point(next)] },
    { version: 1, id: `d${i}`, type: points[next][0] === x ? "vertical" : "horizontal", refs: [{ entity: `p${i}` }] });
  });
  const datum = id === "groove" ? { entity: "origin", anchor: "at" as const } : point(0);
  if (id === "groove") entities.push({ kind: "point", id: "origin", at: [0, 0], construction: true });
  constraints.push({ version: 1, id: "fixed", type: "fixed", refs: [datum], target: [0, 0] });
  const link = (parameter: Name) => links.push({ target: `sketch:${id}:${parameter}`, parameter });
  for (const [i, parameter, label] of lengths) {
    const [x, y] = points[i], [u, v] = points[(i + 1) % points.length];
    constraints.push({ version: 1, id: parameter, type: "length", refs: [{ entity: `p${i}` }],
      value: Math.hypot(u - x, v - y), label });
    link(parameter);
  }
  for (const [i, parameter, label] of offsets) {
    const x = parameter === "GrooveOffset";
    constraints.push({ version: 1, id: parameter, type: x ? "dx" : "dy", refs: [datum, point(i)],
      value: points[i][x ? 0 : 1], label });
    link(parameter);
  }
  const sketch: Sketch = { id, name, entities, constraints, plane: "XY", visible: true, archived: false };
  assert.equal(solve(entities, constraints).dof, 0);
  return { sketch, links, profile: regions(entities)[0].ref };
}

export function shaftBlank() {
  const doc = commitParameters(blank(product), "Shaft dimensions", { create: [
    ...Object.entries(inputs).map(([name, value]) => ({ id: name, name, dimension: "length" as const, definition: mm(value) })),
    ...Object.entries(formulas).map(([name, definition]) => ({ id: name, name, dimension: "length" as const, definition })),
    { id: "Angle", name: "ShaftAngle", dimension: "angle", definition: { kind: "input", value: 360, unit: "deg" } },
  ] });
  const s = section("section", "Stepped section", [[0, 0], [0, 10], [30, 10], [30, 17.5],
    [120, 17.5], [120, 12.5], [150, 12.5], [150, 0]],
  [[0, "LeftRadius", [-6, 6]], [1, "LeftLength", [15, 25]], [3, "MainLength", [75, 25]],
    [5, "RightLength", [135, 25]], [6, "RightRadius", [157, 6]]], [[3, "MainRadius", [45, 8]]]);
  const drawing = commit(doc, "Stepped section", putSketch(current(doc), s.sketch));
  const linked = commitParameters(drawing, "Link stations", {}, s.links);
  const body = { ...part("shaft", { kind: "Revolution" }), name: "Drive shaft", material: "Titanium" as const };
  return commit(linked, "Revolve shaft", putRevolve(current(linked), { kind: "revolve", target: "stock",
    inputs: ["sketch:section"], output: body.id, profile: s.profile, parameters }, body, "Angle"));
}

export async function shaft(engine: Geometry) {
  let doc = shaftBlank();
  const rims = (a: number, b: number) => byRoles(`outer:line:p${a}`, `outer:line:p${b}`);
  for (const [op, key, first, last] of [
    ["fillet", "ShoulderRadius", rims(1, 2), rims(4, 5)],
    ["chamfer", "EndChamfer", rims(0, 1), rims(5, 6)],
  ] as const) {
    const p = await apply(engine, current(doc), op, inputs[key], t => [...first(t), ...last(t)], key, "shaft");
    doc = commit(doc, key, { ...p, bindings: [...p.bindings, { target: `finish:${key}`, parameter: key }] });
  }
  for (const { sketch, profile, links } of [
    section("groove", "Retaining groove", [[6, 9], [8, 9], [8, 12], [6, 12]],
      [[0, "GrooveWidth", [7, 15]], [1, "ToolHeight", [11, 11]]],
      [[0, "GrooveOffset", [3, -2]], [0, "GrooveRoot", [-3, 5]]]),
    section("bore", "Axial bore", [[0, 0], [150, 0], [150, 3], [0, 3]],
      [[0, "TotalLength", [75, -7]], [1, "BoreRadius", [155, 2]]]),
  ]) {
    const p = putSketch(current(doc), sketch);
    doc = commit(doc, sketch.name, putRevolve({ ...p, bindings: [...p.bindings, ...links] }, {
      kind: "turn", operation: "cut", target: sketch.id, name: sketch.name, body: "shaft", profile, parameters,
      inputs: [`sketch:${sketch.id}`, latestState(p.features, "shaft")],
    }, undefined));
  }
  return doc;
}

export type Edits = Partial<typeof inputs>;
export const resize = (doc: Document, changes: Edits) => commitParameters(doc, "Shaft dimensions", {
  edit: Object.entries(changes).map(([id, value]) => ({ id, definition: mm(value) })),
});
export const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} vs ${b}`);
export function inspect(s: Solid, changes: Edits = {}) {
  const p = { ...inputs, ...changes }, pi = Math.PI, l = p.LeftDiameter / 2, m = p.MainDiameter / 2, r = p.RightDiameter / 2;
  const c = p.EndChamfer, f = p.ShoulderRadius, t = p.TotalLength, root = l - p.GrooveDepth;
  const raw = pi * (l ** 2 * p.LeftLength + m ** 2 * (t - p.LeftLength - p.RightLength) + r ** 2 * p.RightLength);
  // Moment of the shoulder square minus the quarter circle about the shaft axis.
  const round = (radius: number) => 2 * pi * ((radius + f) * f ** 2 * (1 - pi / 4) - f ** 3 / 6);
  const rounded = raw + round(l) + round(r);
  const beveled = rounded - pi * ((l + r) * c ** 2 - 2 * c ** 3 / 3);
  const grooved = beveled - pi * (l ** 2 - root ** 2) * p.GrooveWidth;
  near(s.finishes![0].before, raw); near(s.finishes![0].after, rounded); near(s.finishes![1].after, beveled);
  near(s.turns![0].after, grooved); near(s.volume, grooved - pi * (p.BoreDiameter / 2) ** 2 * t);
  near(s.bounds.xmax - s.bounds.xmin, t); near(s.bounds.zmax - s.bounds.zmin, 2 * m);
  const faces = s.topology.face;
  const rounds = faces.filter(a => a.type === "torus");
  assert.equal(rounds.length, 2);
  for (const face of rounds) near(face.minorRadius!, f);
  assert.equal(faces.filter(a => a.type === "cone").length, 2);
  const groove = faces.find(a => a.role === "op:groove:outer:line:p0")!;
  near(groove.radius!, root); near(groove.bounds.xmin, p.GrooveOffset); near(groove.bounds.xmax, p.GrooveOffset + p.GrooveWidth);
  near(faces.find(a => a.role === "op:bore:outer:line:p2")!.radius!, p.BoreDiameter / 2);
  const main = faces.find(a => a.role === "outer:line:p3")!;
  near(main.radius!, m); near(main.bounds.xmin, p.LeftLength); near(main.bounds.xmax, t - p.RightLength);
  assert.equal(faces.length, 16);
}
