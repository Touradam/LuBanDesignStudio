import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Matrix4 } from "three";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box } from "../lib/model";
import { rows } from "../lib/placement";
import type { Chain } from "../lib/boolean";
import type { Instance } from "../lib/repetition";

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
