import { test } from "node:test";
import assert from "node:assert/strict";
import { draw, translate } from "../lib/drawing";
import { type Constraint, type Dimension } from "../lib/constraint-schema";
import { checkSolution, layout, measureDimension, tolerance } from "../lib/equations";
import { automatic } from "../lib/relations";
import { profiles } from "../lib/profiles";
import { distance, type Entity, type XY } from "../lib/sketch";
import { solve, SolveError } from "../lib/solver";

const origin: XY = [0, 0];
const entity = (entity: string) => ({ entity });
const base = (id: string) => ({ id, version: 1 as const });
const line = (id: string, a: XY, b: XY): Entity => ({ id, kind: "line", a, b, construction: false });
const length = (id: string, value: number): Dimension => ({
  ...base("size" + id), type: "length", refs: [entity(id)], value, label: [10, -20],
});
const fixed: Constraint = { ...base("fix"), type: "fixed", refs: [{ entity: "0", anchor: "a" }], target: origin };
const horizontal: Constraint = { ...base("h"), type: "horizontal", refs: [entity("0")] };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
function rectangle(center = false) {
  let i = 0;
  const tool = center ? "center" : "rectangle";
  const edges = draw(tool, [origin, center ? [50, 30] : [100, 60]], false, () => String(i++));
  return { edges, rules: automatic(tool, edges, origin) };
}

test("fixed 100 × 60 becomes 150 × 60, fully defined, 9000 mm² without gaps after repeated edits", () => {
  const { edges, rules } = rectangle();
  let current = edges;
  for (const width of [100, 150, ...Array.from({ length: 100 }, (_, i) => i + 51)]) {
    const solved = solve(current, [...rules, fixed, length("0", width), length("1", 60)]);
    assert.equal(solved.dof, 0);
    assert.equal(solved.fully.length, 4);
    assert.deepEqual(solved.redundant, []);
    current = solved.entities;
    assert.equal(profiles(current).closed.length, 1);
    const corners = [origin, [width, 0], [width, 60], [0, 60]];
    let area = 0;
    for (const [i, e] of current.entries()) {
      assert.ok(e.kind === "line");
      assert.deepEqual(e.a, corners[i]);
      assert.deepEqual(e.b, corners[(i + 1) % 4]);
      area += (e.a[0] * e.b[1] - e.b[0] * e.a[1]) / 2;
    }
    assert.equal(area, width * 60);
  }
});

test("centered resizing, connected movement, failed moves and isolated profiles", () => {
  const { edges, rules } = rectangle(true);
  const result = solve(edges, [...rules, length("0", 150)]);
  assert.equal(result.dof, 1);
  assert.deepEqual(result.entities[0], line("0", [-75, -30], [75, -30]));
  const regular = rectangle(), extra = line("extra", [20, 0], [19, 31]);
  const moved = solve([...regular.edges, extra], [...regular.rules, fixed], [translate(regular.edges[1], [5, 0])], true);
  assert.equal(moved.dof, 6);
  assert.deepEqual(moved.entities[0], line("0", origin, [105, 0]));
  assert.deepEqual(moved.entities[4], extra);
  assert.throws(() => solve(regular.edges, [...regular.rules, fixed], [translate(regular.edges[0], [1, 2])], true), SolveError);
});

test("fixed circle R15 to R25; diameter measurement follows, conflicting diameter rejected", () => {
  const circles = draw("circle", [origin, [15, 0]], false, () => "0");
  const center: Constraint = { ...fixed, refs: [{ entity: "0", anchor: "center" }] };
  const ref: Dimension = { ...base("ref"), type: "diameter", value: null, label: [4, 5], refs: [entity("0")] };
  for (const radius of [15, 25, 0.00001, 50000]) {
    const driver: Dimension = { ...ref, type: "radius", id: "r", value: radius };
    const solved = solve(circles, [driver, center, ref]);
    assert.equal(solved.dof, 0);
    assert.deepEqual(solved.entities[0], { ...circles[0], radius, center: origin });
    assert.equal(measureDimension(ref, layout(solved.entities)), 2 * radius);
    assert.throws(() => solve(circles, [driver, { ...ref, value: 12 }]), /Conflict/);
  }
});

test("rank, redundancy, invalid targets, missing anchors and recovery", () => {
  const items = [line("0", origin, [5, 1])], snapshot = structuredClone(items);
  assert.equal(solve(items, []).dof, 4);
  assert.equal(solve(items, [horizontal]).dof, 3);
  const constraints = [horizontal, fixed, length("0", 80)];
  const result = solve(items, [...constraints, { ...horizontal, id: "dup" }]);
  assert.equal(result.dof, 0);
  assert.deepEqual(result.redundant, ["dup"]);
  assert.throws(() => solve(items, [...constraints, { ...length("0", 20), id: "bad" }]), /Conflict/);
  for (const value of [0, -1, 1e-7, Infinity, NaN, 120000]) assert.throws(() => solve(items, [fixed, length("0", value)]));
  assert.throws(() => solve(items, [horizontal, horizontal]), /Duplicate/);
  assert.throws(() => solve(items, [length("deleted", 10)]), /Missing/);
  assert.throws(() => solve(items, [{ ...fixed, refs: [{ entity: "0", anchor: "center" }] }]), /Invalid/);
  assert.throws(() => checkSolution(items, constraints), /Unsatisfied/);
  assert.deepEqual(items, snapshot);
});

test("analytic Jacobian: near-parallel, perpendicular, equal lengths, directed angles and dependent rows", () => {
  const items = [line("0", origin, [10, 0]), line("1", [2, 5], [20, 5.00001])];
  const refs: [{entity: string}, {entity: string}] = [entity("0"), entity("1")];
  const angle: Dimension = { ...base("angle"), type: "angle", refs, label: [10, 5], value: null };
  for (const type of ["parallel", "perpendicular", "angle"] as const) {
    const target = type === "parallel" ? 0 : type === "angle" ? -0.75 : Math.PI / 2;
    const solved = solve(items, [fixed, horizontal, length("0", 10), { ...base("equal"), type: "equalLength", refs },
      type === "angle" ? { ...angle, value: target } : { ...base("dir"), type, refs }]);
    assert.equal(solved.dof, 2);
    const other = solved.entities[1];
    assert.ok(other.kind === "line");
    near(distance(other.a, other.b), 10);
    near(measureDimension(angle, layout(solved.entities)), target);
  }
  const duplicate = solve(items, [{ ...base("dir"), type: "parallel", refs }, { ...angle, value: 0 }]);
  assert.equal(duplicate.dof, 7);
  assert.deepEqual(duplicate.redundant, ["angle"]);
});

test("signed distances, aligned distance, midpoint, point on line and arc endpoint references", () => {
  const items = [line("0", origin, [3, 4]), ...draw("point", [[8, 2]], true, () => "p")];
  const p = { entity: "p", anchor: "at" as const };
  for (const type of ["dx", "dy", "distance"] as const) {
    const dim: Dimension = { ...base("d"), type, refs: [fixed.refs[0], p], value: type === "distance" ? 10 : -7, label: origin };
    const result = solve(items, [fixed, dim]);
    near(measureDimension(dim, layout(result.entities)), dim.value!);
    assert.equal(result.dof, 3);
  }
  for (const type of ["midpoint", "onLine"] as const)
    assert.equal(solve(items, [{ ...base("on"), type, refs: [p, entity("0")] }]).dof, type === "midpoint" ? 4 : 5);
  const curve = draw("arc", [[1, 0], [2, 1], [3, 0]], false, () => "0");
  assert.equal(solve(curve, [fixed]).dof, 3);
});

test("concentric, equal radius, diameter and point on circle", () => {
  const items = [...draw("circle", [origin, [1, 0]], false, () => "c"),
    ...draw("circle", [[2, 3], [5, 0]], true, () => "d"), ...draw("point", [[10, 0]], false, () => "p")];
  const result = solve(items, [
    { ...base("same"), type: "concentric", refs: [entity("c"), entity("d")] },
    { ...base("equal"), type: "equalRadius", refs: [entity("c"), entity("d")] },
    { ...base("dia"), type: "diameter", refs: [entity("d")], value: 10, label: origin },
    { ...base("on"), type: "onCircle", refs: [{ entity: "p", anchor: "at" }, entity("c")] },
  ]);
  assert.equal(result.dof, 3);
  assert.equal(result.entities[0].kind === "circle" && result.entities[0].radius, 5);
});
