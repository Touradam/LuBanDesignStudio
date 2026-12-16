import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter, type SolidKernel } from "../lib/kernel";
import { box, current, cylinder } from "../lib/model";
import { sample } from "../lib/sample";

let occt: OcctKernel;
let kernel: SolidKernel;
before(async () => {
  occt = await OcctKernel.init();
  kernel = adapter(occt);
});
after(() => occt?.[Symbol.dispose]());
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
}

test("exact analytic volumes, centered display and correct OCCT cleanup", () => {
  const block = kernel.build(box(20, 30, 10));
  near(block.volume, 6000);
  for (const [axis, extent] of [10, 15, 5].entries()) {
    const coords = block.positions.filter((_, i) => i % 3 === axis);
    near(Math.min(...coords), -extent);
    near(Math.max(...coords), extent);
  }
  near(kernel.build(cylinder(10, 15)).volume, Math.PI * 25 * 15);
  near(kernel.build({ kind: "Sphere", diameter: 20 }).volume, 4 * Math.PI * 1000 / 3);
  assert.equal(occt.shapeCount, 0);
});
test("boolean through bore and slot pattern remove the analytic swept volume", () => {
  near(kernel.build(cylinder(20, 15, 8)).volume, Math.PI * (100 - 16) * 15);
  const gap = 100 * 0.58 / 4 * 0.45;
  const area = gap * 80 * 0.48 - (4 - Math.PI) * (gap * 0.47) ** 2;
  near(kernel.build(box(100, 80, 10, 0, 4)).volume, (8000 - 4 * area) * 10);
  assert.equal(occt.shapeCount, 0);
});
test("blind pockets and perimeter seals leave the specified stock", () => {
  const pocket = (floor: number) => box(100, 80, 10, 0, 0, { rim: 4, floor });
  near(kernel.build(pocket(0)).volume, 80000 - 92 * 72 * 10);
  near(kernel.build(pocket(3)).volume, 80000 - 92 * 72 * 7);
  assert.throws(() => kernel.build(pocket(10)));
  assert.throws(() => kernel.build(box(10, 8, 2, 0, 0, { rim: 4, floor: 0 })));
  assert.equal(occt.shapeCount, 0);
});
test("failed inputs cannot poison subsequent rebuilds", () => {
  assert.throws(() => kernel.build(cylinder(10, 5, 15)));
  assert.throws(() => kernel.build(box(3, 5, 5, 2)));
  near(kernel.build(box(3, 5, 5)).volume, 75);
});
test("every starter part regenerates with complete, in-bounds mesh data", () => {
  for (const part of current(sample()).parts) {
    assert.ok(part.shape.kind !== "Extrusion", "Starter bodies are independent primitives.");
    const { indices, positions, normals } = kernel.build(part.shape);
    assert.equal(normals.length, positions.length);
    assert.ok(indices.every(i => i < positions.length / 3));
  }
  assert.equal(occt.shapeCount, 0);
});
