import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Matrix4, Vector3 } from "three";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box, cylinder, commit, commitParameters, current, decode, encode, jump, putPattern, replace } from "../lib/model";
import { blank } from "../lib/sample";
import { captureReference } from "../lib/references";
import { assembly, part } from "./combine.fixture";
import { apply, byRoles, evaluator } from "./finish.fixture";
import { rows } from "../lib/placement";
import type { Chain } from "../lib/boolean";
import type { Instance } from "../lib/repetition";
import { instances } from "../lib/patterns";
import { frames } from "../lib/sketch";
import { circle } from "./profiles.fixture";
import { regions } from "../lib/regions";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const copy = (instances: Instance[]): Chain => ({ kind: "Chain", root: "body:A", base: box(40, 20, 10),
  steps: [{ operation: "copy", input: "body:A", target: "B", instances, slot: instances[0].slot }] });

test("instance transforms preserve analytic faces, reject scaling and always release handles", () => {
  const kernel = adapter(k);
  const solid = kernel.build(copy([{ slot: "1", matrix: rows(new Matrix4().makeTranslation(60, 0, 0)) }]));
  near(solid.volume, 8000);
  near(solid.bounds.xmin, 40);
  assert.equal(solid.topology.face.filter(f => f.type === "plane" && f.role).length, 6);
  assert.throws(() => kernel.build(copy([{ slot: "1", matrix: rows(new Matrix4().makeScale(2, 1, 1)) }])), /frame/);
  assert.throws(() => kernel.build(copy([{ slot: "1", matrix: rows(new Matrix4()) }])), /overlap/);
  assert.equal(k.shapeCount, 0);
});

function holes(x: number, y: number, list: Instance[], operation: "join" | "cut" = "cut"): Chain {
  return { kind: "Chain", root: "body:A", base: box(120, 80, 8), steps: [
    { input: "body:A", target: "hole", operation, region: regions([circle("b", [x, y], 3)])[0],
      plane: { ...frames.XY, origin: [0, 0, 4] }, parameters: operation === "cut"
        ? { mode: "through", direction: "negative" } : { mode: "one-sided", depth: 5, direction: "positive" } },
    { input: "modify:hole", target: "pattern", generator: "modify:hole", operation, instances: list },
  ] };
}

test("Mirror: independent box B-rep retains orientation and exact reflected bounds on all planes", () => {
  const kernel = adapter(k), seed = new Matrix4().makeTranslation(30, 25, 15);
  for (const plane of ["XY", "XZ", "YZ"] as const) {
    const chain = copy(instances({ kind: "mirror", plane }, seed, new Matrix4()));
    const step = chain.steps[0];
    assert.ok(step.operation === "copy");
    step.placement = rows(seed);
    const solid = kernel.build(chain);
    near(solid.volume, 8000);
    near(solid.bounds.xmin, (plane === "YZ" ? -30 : 30) - 20);
    near(solid.bounds.ymin, (plane === "XZ" ? -25 : 25) - 10);
    near(solid.bounds.zmin, (plane === "XY" ? -15 : 15) - 5);
    const role = ({ XY: "Z+", XZ: "Y+", YZ: "X+" })[plane];
    const face = solid.topology.face.find(f => f.role === role)!;
    near(new Vector3(...face.normal!).dot(new Vector3(...frames[plane].normal)), plane === "XZ" ? 1 : -1);
  }
  near(kernel.build(box(40, 20, 10)).bounds.xmin, -20);
});

test("Mirror: shared-face body Join, additive and subtractive feature replay", () => {
  const kernel = adapter(k);
  const mirror = { kind: "mirror", plane: "YZ" } as const;
  const join = (offset: number) => kernel.build({ kind: "Chain", base: box(40, 20, 10), root: "body:A",
    steps: [{ operation: "join", input: "body:A", target: "mirror",
      instances: instances(mirror, new Matrix4().makeTranslation(offset, 0, 0)) }] });
  near(join(20).volume, 16000);
  assert.throws(() => join(25), /Disconnected/);
  near(kernel.build(holes(-20, 0, instances(mirror))).volume, 76800 - 2 * Math.PI * 9 * 8);
  near(kernel.build(holes(-20, 0, instances(mirror), "join")).volume, 76800 + 2 * Math.PI * 9 * 5);
  assert.throws(() => kernel.build(holes(0, 0, instances(mirror))), /overlap/);
});

const line = { kind: "linear", axis: "X", count: 5, spacing: 20, reverse: false } as const;
function centers(chain: Chain, expected: [number, number][], total: number, thickness: number) {
  const solid = adapter(k).build(chain);
  near(solid.volume, total - expected.length * Math.PI * 9 * thickness);
  const bores = solid.topology.face.filter(f => f.type === "cylinder" && Math.abs(f.radius! - 3) < 1e-6);
  assert.equal(bores.length, expected.length);
  for (const [x, y] of expected) {
    const matches = bores.filter(f => Math.hypot(f.centroid[0] - x, f.centroid[1] - y) < 1e-6);
    assert.equal(matches.length, 1, `${x},${y}`);
    near(matches[0].area, Math.PI * 6 * thickness);
  }
  assert.equal(k.shapeCount, 0);
}
test("Linear: five holes including the seed; rectangular grid retains stable column/row identities", () => {
  centers(holes(-40, 0, instances(line)), [-40, -20, 0, 20, 40].map(x => [x, 0]), 76800, 8);
  const grid = { ...line, count: 4, spacing: 25, second: { axis: "Y", count: 3, spacing: 20, reverse: true } } as const;
  const list = instances(grid);
  assert.equal(list[3].slot, "0_1");
  assert.equal(instances({ ...grid, count: 5 })[4].slot, "0_1");
  centers(holes(-37.5, 20, list), [-37.5, -12.5, 12.5, 37.5].flatMap(x =>
    [20, 0, -20].map(y => [x, y] as [number, number])), 76800, 8);
});
test("Linear: noninteger, empty, excessive, parallel and overlapping patterns fail", () => {
  for (const count of [0, 1, 1.5, 65]) assert.throws(() => instances({ ...line, count }));
  assert.throws(() => instances({ ...line, spacing: 0 }), /positive/);
  assert.throws(() => instances({ ...line, second: { axis: "X", count: 2, spacing: 20, reverse: true } }), /perpendicular/);
  assert.throws(() => adapter(k).build(holes(-40, 0, instances({ ...line, spacing: 5 }))), /overlaps/);
});

test("Circular: eight full or five partial flange holes at exact 45 degree intervals", () => {
  for (const count of [8, 5]) for (const reverse of [false, true]) {
    const angle = count === 8 ? Math.PI * 2 : Math.PI;
    const list = instances({ kind: "circular", axis: "Z", count, angle, reverse });
    assert.equal(list.length, count - 1);
    const chain = holes(35, 0, list);
    chain.base = cylinder(100, 12, 20);
    const seed = chain.steps[0];
    assert.ok("plane" in seed);
    seed.plane = { ...frames.XY, origin: [0, 0, 6] };
    centers(chain, Array.from({ length: count }, (_, i) => {
      const a = (reverse ? -1 : 1) * i * Math.PI / 4;
      return [35 * Math.cos(a), 35 * Math.sin(a)];
    }), 2400 * Math.PI * 12, 12);
  }
  for (const angle of [0, -1, 7]) assert.throws(() =>
    instances({ kind: "circular", axis: "Z", count: 5, angle, reverse: false }));
});

test("Historical datum, deterministic body IDs, downstream finishing and guarded count reduction", async () => {
  const engine = evaluator(k);
  const p = assembly(part("A", box(40, 20, 10), [30, 0, 0]));
  const t = (await engine.build(p)).get("A")!.topology;
  const plane = captureReference(p, "A", t, t.face.find(f => f.role === "X+")!)!;
  const mirror = putPattern(p, { kind: "pattern", target: "mirror", operation: "copies", seed: "A",
    spec: { kind: "mirror", plane }, inputs: [], name: "Mirror" });
  const scene = await engine.build(mirror);
  near(scene.get("inst_mirror_1")!.bounds.xmin, 50);
  near(scene.get("A")!.volume, 8000);
  const moved = replace(mirror, { ...p.parts[0], shape: box(30, 20, 10) });
  near((await engine.build(moved)).get("inst_mirror_1")!.bounds.xmin, 45);
  const doc = commitParameters(commit(blank(), "Base", p), "Drivers", { create: [
    { id: "n", name: "Copies", dimension: "scalar", definition: { kind: "input", value: 4 } },
    { id: "s", name: "Pitch", dimension: "length", definition: { kind: "input", value: 55, unit: "mm" } },
  ] });
  const edge = t.edge.find(e => e.start && e.end && Math.abs(e.end[0] - e.start[0]) > 39)!;
  const axis = captureReference(p, "A", t, edge)!;
  const array = putPattern(current(doc), { kind: "pattern", target: "array", name: "Array", operation: "copies",
    seed: "A", spec: { kind: "linear", count: 2, spacing: 1, reverse: false, axis }, inputs: [] },
  [{ target: "pattern:array:count", parameter: "n" }, { target: "pattern:array:spacing", parameter: "s" }]);
  const last = "inst_array_3_0";
  near((await engine.build(array)).get(last)!.bounds.xmin, 175);
  const finished = await apply(engine, array, "chamfer", 1, byRoles("X+", "Y+"), "rim", last);
  const base = commit(doc, "Finish", finished);
  const resize = (value: number) => commitParameters(base, "Count", { edit: [{ id: "n", definition: { kind: "input", value } }] });
  for (const n of [0, 1, 2, 2.5, 65]) assert.throws(() => resize(n));
  const bigger = resize(5);
  const loaded = decode(encode(jump(bigger, base.index)));
  assert.deepEqual(current(loaded), current(base));
  assert.deepEqual(jump(loaded, bigger.index), bigger);
  await engine.verifyHistory(loaded);
  near((await engine.build(current(bigger))).get(last)!.volume, 7995);
  const corrupt = JSON.parse(encode(loaded));
  corrupt.revisions.at(-1).project.features.find((f: { kind: string }) => f.kind === "pattern").inputs = ["body:lost"];
  assert.throws(() => decode(JSON.stringify(corrupt)));
  assert.throws(() => decode(encode(base).replace("luban/15", "luban/11")), /require luban\/12/);
  assert.deepEqual(decode(encode(doc).replace("luban/15", "luban/11")), doc);
  engine.dispose();
});

test("Signed mirror offset binds a length, not an angle, and preserves slot identity", async () => {
  const engine = evaluator(k);
  const doc = commitParameters(commit(blank(), "Stock", assembly(part("A", box(40,20,10)))), "Datum", { create: [
    { id: "x", name: "Offset", dimension: "length", definition: { kind: "input", value: -30, unit: "mm" } },
    { id: "a", name: "Angle", dimension: "angle", definition: { kind: "input", value: 30, unit: "deg" } },
  ] });
  const mirror = (parameter: string) => putPattern(current(doc), { kind: "pattern", target: "reflect",
    operation: "copies", seed: "A", spec: { kind: "mirror", plane: "YZ" }, inputs: [], name: "Mirror" },
  [{ target: "pattern:reflect:offset", parameter }]);
  assert.throws(() => mirror("a"));
  const p = mirror("x");
  near((await engine.build(p)).get("inst_reflect_1")!.bounds.xmax, -40);
  const next = commitParameters(commit(doc, "Mirror", p), "Move", { edit: [
    { id: "x", definition: { kind: "input", value: 40, unit: "mm" } },
  ] });
  near((await engine.build(current(next))).get("inst_reflect_1")!.bounds.xmax, 100);
  engine.dispose();
});
