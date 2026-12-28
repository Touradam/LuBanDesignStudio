import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { preciseBounds, volume } from "../lib/boolean";
import { pathSweep, type PathSweep } from "../lib/path-sweep";
import { regions } from "../lib/regions";
import { frames, type Entity, type XY, type XYZ } from "../lib/sketch";
import { circle, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const line = (id: string, a: XY, b: XY): Entity => ({ kind: "line", id, a, b, construction: false });
const bend = (r: number, leg = 0): Entity => ({
  kind: "arc", id: "arc", a: [0, leg], b: [r, leg + r], construction: false,
  through: [r - r * Math.SQRT1_2, leg + r * Math.SQRT1_2],
});
const straight = line("path", [0, 0], [0, 100]);
const disk = [circle("disk", [0, 0], 5)];
const box = polygon([[-5, -3], [5, -3], [5, 3], [-5, 3]]);
function recipe(path = [straight], profile = disk): PathSweep {
  return { kind: "Sweep", plane: "XY", region: regions(profile)[0], pathPlane: "XZ",
    path, reverse: false, orientation: "normal" };
}
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);
}
function inspect(input: PathSweep, expected: number, start: XYZ, end: XYZ) {
  const mark = k.checkpoint();
  try {
    const { handle, roles } = pathSweep(k, input);
    close(volume(k, handle), expected);
    const faces = k.getSubShapes(handle, "face");
    for (const [role, point] of [["start", start], ["end", end]] as const) {
      const ids = [...roles].filter(([, name]) => name === role);
      assert.equal(ids.length, 1);
      const cap = faces[ids[0][0]];
      assert.equal(k.surfaceType(cap), "plane");
      const c = k.getSurfaceCenterOfMass(cap);
      [c.x, c.y, c.z].forEach((n, i) => close(n, point[i]));
      close(k.getSurfaceArea(cap), input.region.area);
      assert.equal(k.subShapeCount(cap, "wire"), input.region.holes.length + 1);
    }
    return { roles: [...roles.values()].sort(), bounds: preciseBounds(k, handle),
      types: faces.map(f => k.surfaceType(f)).sort() };
  } finally { k.releaseSince(mark); }
}

test("Ø10 × 100 cylinder, reverse swaps the indexed caps", () => {
  const input = recipe();
  const forward = inspect(input, 2500 * Math.PI, [0, 0, 0], [0, 0, 100]);
  assert.deepEqual(forward.types, ["cylinder", "plane", "plane"]);
  assert.deepEqual(forward.roles, ["end", "outer:circle:disk", "start"]);
  inspect({ ...input, reverse: true }, 2500 * Math.PI, [0, 0, 100], [0, 0, 0]);
});

test("10 × 6 rectangle keeps sketch X,Y at the translated path start", () => {
  const input = recipe([line("path", [20, 5], [20, 105])], box);
  const { bounds: b, roles } = inspect(input, 6000, [20, 0, 5], [20, 0, 105]);
  close(b.xmin, 15); close(b.xmax, 25); close(b.ymin, -3); close(b.ymax, 3);
  assert.deepEqual(roles, ["end", "outer:line:p0", "outer:line:p1", "outer:line:p2", "outer:line:p3", "start"]);
  const plane = { ...frames.XY, origin: [20, 0, 5] as XYZ };
  inspect({ ...input, plane, orientation: "aligned" }, 6000, [20, 0, 5], [20, 0, 105]);
});

test("R40 quarter bend is toroidal, including the centroid correction for an offset sketch", () => {
  const shape = inspect(recipe([bend(40)]), 500 * Math.PI ** 2, [0, 0, 0], [40, 0, 40]);
  assert.deepEqual(shape.types, ["plane", "plane", "torus"]);
  inspect(recipe([bend(40)], [circle("offset", [4, 0], 5)]), 450 * Math.PI ** 2, [4, 0, 0], [40, 0, 36]);
});

test("Ø30/24 annular elbow: unordered edges, reversed arc, R60 and two tangent 40 mm legs", () => {
  const arc = bend(60, 40);
  assert.equal(arc.kind, "arc");
  const input = recipe([line("exit", [60, 100], [100, 100]), { ...arc, a: arc.b, b: arc.a },
    line("entry", [0, 0], [0, 40])], [circle("tube", [0, 0], 15), circle("bore", [0, 0], 12)]);
  const expected = Math.PI * (15 ** 2 - 12 ** 2) * (80 + 30 * Math.PI);
  const shape = inspect(input, expected, [0, 0, 0], [100, 0, 100]);
  assert.deepEqual(shape.types, ["cylinder", "cylinder", "cylinder", "cylinder", "plane", "plane", "torus", "torus"]);
  assert.deepEqual(shape.roles, ["end", "start"]);
  inspect({ ...input, reverse: true }, expected, [100, 0, 100], [0, 0, 0]);
});

function reject(input: PathSweep, reason: RegExp) {
  const mark = k.checkpoint();
  try { assert.throws(() => pathSweep(k, input), reason); }
  finally { k.releaseSince(mark); }
}

test("rejects invalid, closed, disconnected, branched, sharp and crossing paths", () => {
  reject(recipe([]), /nonempty/);
  reject(recipe(disk), /lines and arcs/);
  reject(recipe([{ ...straight, construction: true }]), /non-construction/);
  reject(recipe([line("zero", [0, 0], [0, 0])]), /Zero-length/);
  reject(recipe(box), /open/);
  reject(recipe([straight, line("gap", [0, 101], [0, 120])]), /connected/);
  const corner = line("corner", [0, 100], [20, 100]);
  reject(recipe([straight, corner, line("branch", [0, 100], [-20, 100])]), /branch/);
  reject(recipe([straight, corner]), /tangent/);
  reject(recipe([straight, corner, line("cross", [20, 100], [-20, 20])]), /self-intersection/);
});

test("rejects excessive curvature and a noncrossing spine whose return leg hits the swept wall", () => {
  for (const r of [4, 5]) reject(recipe([bend(r)]), /bend radius/);
  const turn: Entity = { kind: "arc", id: "turn", a: [0, 40], through: [40, 40], b: [20, 20], construction: false };
  reject(recipe([line("a", [0, 0], [0, 40]), turn, line("b", [20, 20], [4, 20])]), /envelope self-intersects/);
});

test("rejects open profiles and misaligned position, center or plane", () => {
  const input = recipe([straight], box);
  input.region.outer.edges.pop();
  reject(input, /Open endpoints/);
  reject({ ...recipe(), plane: "XZ", orientation: "aligned" }, /perpendicular/);
  reject({ ...recipe(), orientation: "aligned", reverse: true }, /centered/);
  reject({ ...recipe([straight], [circle("off", [2, 0], 5)]), orientation: "aligned" }, /centered/);
});
