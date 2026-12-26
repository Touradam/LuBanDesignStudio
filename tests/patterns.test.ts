import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Matrix4, Vector3 } from "three";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box } from "../lib/model";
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
