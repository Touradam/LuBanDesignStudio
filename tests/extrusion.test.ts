import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { adapter, withPrism } from "../lib/kernel";
import { regions } from "../lib/regions";
import type { Prism } from "../lib/extrusion";
import { cap, circle, plate } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k?.[Symbol.dispose]());
function prism(items = plate(), depth = 20): Prism {
  return { kind: "Prism", plane: "XY", region: regions(items)[0],
    parameters: { depth, direction: "positive", mode: "one-sided" } };
}
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
}

test("one valid prism on each right-handed plane, no recentering, reversed and symmetric total depth", () => {
  const p = prism();
  for (const [plane, mode, direction, expected] of [
    ["XY", "one-sided", "positive", [0, 0, 0, 100, 60, 20]],
    ["XZ", "one-sided", "positive", [0, -20, 0, 100, 0, 60]],
    ["YZ", "one-sided", "positive", [0, 0, 0, 20, 100, 60]],
    ["XY", "one-sided", "negative", [0, 0, -20, 100, 60, 0]],
    ["XY", "symmetric", "positive", [0, 0, -10, 100, 60, 10]],
    ["XZ", "symmetric", "positive", [0, -10, 0, 100, 10, 60]],
    ["YZ", "one-sided", "negative", [-20, 0, 0, 0, 100, 60]],
  ] as const) {
    const recipe = { ...p, plane, parameters: { depth: 20, mode, direction } };
    const { bounds, volume, profileArea } = adapter(k).build(recipe);
    near(volume, 120000); near(profileArea!, 6000);
    const { xmin, ymin, zmin, xmax, ymax, zmax } = bounds;
    [xmin, ymin, zmin, xmax, ymax, zmax].forEach((n, i) => near(n, expected[i]));
    withPrism(k, recipe, handle => {
      assert.equal(k.isValid(handle), true);
      assert.equal(k.getSubShapes(handle, "solid").length, 1);
    });
    assert.equal(k.shapeCount, 0);
  }
});
test("full cylinder, mixed arc, centered bore and four through holes use B-rep properties", () => {
  near(adapter(k).build(prism([circle("disk", [0, 0], 25)], 40)).volume, Math.PI * 625 * 40);
  near(adapter(k).build(prism(cap)).volume, Math.PI * 50 * 20);
  for (const holes of [1, 4, 25]) {
    const edges = plate(holes), input = prism(edges);
    const solid = adapter(k).build(input);
    const area = 6000 - Math.PI * (holes === 1 ? 225 : holes * 16);
    near(solid.profileArea!, area); near(solid.volume, area * 20);
    withPrism(k, input, handle => {
      for (const z of [0.001, 10, 19.999]) {
        for (const e of edges) if (e.kind === "circle") {
          const [x, y] = e.center;
          assert.equal(k.containsPoint(handle, { x, y, z }), false);
        }
        assert.equal(k.containsPoint(handle, { x: 1, y: 1, z }), true);
      }
    });
    assert.equal(k.shapeCount, 0);
  }
});
test("depth validation, exceptional cleanup and 100 drift-free regenerations", () => {
  const engine = adapter(k);
  for (const depth of [0, -1, 10001, NaN, Infinity]) assert.throws(() => engine.build(prism(plate(), depth)));
  assert.throws(() => withPrism(k, prism(), () => { throw Error("aborted"); }), /aborted/);
  assert.equal(k.shapeCount, 0);
  for (let i = 0; i < 100; i++) {
    const depth = 10 + i % 10;
    const solid = engine.build(prism(plate(1), depth));
    near(solid.volume, (6000 - 225 * Math.PI) * depth);
    near(solid.bounds.zmin, 0); near(solid.bounds.zmax, depth);
    assert.equal(k.shapeCount, 0);
  }
});
