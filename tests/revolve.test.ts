import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { regions } from "../lib/regions";
import type { Revolution } from "../lib/revolve";
import { tau, type Entity, type XY } from "../lib/sketch";
import { cap, circle, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
function recipe(entities: Entity[], angle = tau): Revolution {
  return { kind: "Revolution", plane: "XY", region: regions(entities)[0],
    axis: [[0, 0], [0, 1]], angle, direction: "forward" };
}
const rect = (r: number, h: number) => polygon([[r, 0], [20, 0], [20, h], [r, h]]);
const pi = Math.PI;
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);
}
for (const [name, input, expected, types, width, height] of [
  ["cylinder", recipe(rect(0, 50)), pi * 400 * 50, ["cylinder", "plane", "plane"], 40, 50],
  ["bushing", recipe(rect(10, 40)), pi * 300 * 40, ["cylinder", "cylinder", "plane", "plane"], 40, 40],
  ["quarter", recipe(rect(10, 40), pi / 2), pi * 3000, ["cylinder", "cylinder", "plane", "plane", "plane", "plane"], 20, 40],
  ["torus", recipe([circle("ring", [30, 0], 5)]), 2 * pi ** 2 * 30 * 25, ["torus"], 70, 10],
  ["cone", recipe(polygon([[0, 0], [20, 0], [0, 60]])), pi * 400 * 20, ["cone", "plane"], 40, 60],
] as const) {
  test(`Revolve New Body: ${name}`, () => {
    const { topology, volume, bounds: b } = adapter(k).build(input);
    close(volume, expected);
    close(b.xmax - b.xmin, width);
    close(b.ymax - b.ymin, height);
    assert.deepEqual(topology.face.map(f => f.type).sort(), types);
    if (name === "torus") {
      close(topology.face[0].majorRadius!, 30);
      close(topology.face[0].minorRadius!, 5);
    }
    assert.ok(topology.face.every(f => f.role && f.area > 0));
    assert.equal(k.shapeCount, 0);
  });
}
test("Revolve reverse and symmetric extents, invalid axes, profiles and angles", () => {
  const kernel = adapter(k), input = recipe(rect(10, 40), pi / 2);
  close(kernel.build({ ...input, direction: "reverse" }).bounds.zmax, 20);
  const symmetric = kernel.build({ ...input, direction: "symmetric" });
  close(symmetric.bounds.zmin, -Math.sqrt(200));
  close(symmetric.bounds.zmax, Math.sqrt(200));
  assert.ok(symmetric.topology.face.every(f => f.role));
  for (const angle of [0, -1, NaN, tau + 0.01]) assert.throws(() => kernel.build({ ...input, angle }), /angle/);
  assert.throws(() => kernel.build({ ...input, axis: [[1, 1], [1, 1]] }), /axis/);
  for (const edges of [rect(-1, 30), [circle("ring", [4, 0], 5)]])
    assert.throws(() => kernel.build(recipe(edges)), /crosses/);
  for (const points of [[[0, 0], [2, 0], [1, 0]], [[0, 0], [2, 2], [0, 2], [2, 0]]] as XY[][])
    assert.throws(() => kernel.build(recipe(polygon(points))));
});

test("trimmed arc, hole and offset oblique axis retain their analytic geometry in all sketch planes", () => {
  const kernel = adapter(k);
  const horizontal: Revolution["axis"] = [[0, 0], [1, 0]];
  for (const plane of ["XY", "YZ", "XZ"] as const) {
    const sphere = kernel.build({ ...recipe(cap), plane, axis: horizontal });
    close(sphere.volume, 4 / 3 * pi * 1000);
    assert.equal(sphere.topology.face[0].type, "sphere");
    assert.throws(() => kernel.build({ ...recipe(cap), plane, axis: [[0, 9], [1, 9]] }), /crosses/);
    const profile = [...polygon([[0, 5], [40, 5], [40, 20], [0, 20]]), circle("bore", [20, 12], 3)];
    const hollow = kernel.build({ ...recipe(profile), plane, axis: horizontal });
    close(hollow.volume, 40 * pi * (400 - 25) - 2 * pi ** 2 * 12 * 9);
    assert.equal(hollow.topology.face.find(f => f.role === "inner:circle:bore")?.type, "torus");
    const ring = kernel.build({ ...recipe([circle("disk", [20, 0], 3)]), plane,
      axis: [[3, 3], [7, 7]], direction: "symmetric" });
    close(ring.volume, 2 * pi ** 2 * Math.sqrt(200) * 9);
  }
});

test("revolved tools generate exact preview material and survive ordered Boolean replay", () => {
  const base = recipe(rect(0, 50));
  const join = { ...recipe(polygon([[18, 5], [25, 5], [25, 10], [18, 10]])),
    input: "revolve:base", target: "flange", operation: "join" as const };
  const cut = { ...recipe(polygon([[18, 20], [22, 20], [22, 23], [18, 23]])),
    input: "turn:flange", target: "groove", operation: "cut" as const };
  const kernel = adapter(k);
  const solid = kernel.build({ kind: "Chain", root: join.input, base, steps: [join, cut], preview: true });
  assert.ok(solid.delta?.indices.length && solid.original?.indices.length);
  close(solid.turns![0].after, 21125 * pi);
  close(solid.turns![1].overlap, 228 * pi);
  close(solid.volume, 20897 * pi);
  assert.equal(solid.topology.face.find(f => f.role === "op:groove:outer:line:p3")?.radius, 18);
  assert.equal(k.shapeCount, 0);
});
