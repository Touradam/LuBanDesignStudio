import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { regions, regionAt, resolveRegion, signedArea } from "../lib/regions";
import { withFace } from "../lib/face";
import { planes, type Entity } from "../lib/sketch";
import { cap, circle, plate, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k?.[Symbol.dispose]());

test("unordered reversed edges retain canonical adjacency, winding and hole identity", () => {
  const items = plate(1);
  const [expected] = regions(items);
  const shuffled = [2, 4, 1, 3, 0].map(i => {
    const e = items[i];
    return e.kind === "line" && i !== 1 ? { ...e, a: e.b, b: e.a } : e;
  });
  assert.deepEqual(regions(shuffled), [expected]);
  assert.equal(signedArea(expected.outer.edges), 6000);
  assert.equal(expected.area, 6000 - Math.PI * 225);
  assert.throws(() => resolveRegion(regions(plate()), expected.ref), /holes changed/);
  assert.throws(() => resolveRegion(regions(items), "missing"));
  assert.deepEqual(regions([...items, { ...items[0], construction: true, id: "guide" },
    { kind: "point", at: [1, 2], id: "point", construction: false }]), [expected]);
});
test("even-odd material islands, concave outlines and analytic arc containment", () => {
  const items = [circle("a", [0, 0], 30), circle("b", [0, 0], 20), circle("c", [0, 0], 10),
    circle("d", [0, 0], 5), circle("elsewhere", [50, 0], 2)];
  const result = regions(items);
  assert.equal(result.length, 3);
  assert.equal(regionAt(result, [0, 0]), undefined);
  assert.equal(regionAt(result, [7, 0])?.holes[0].edges[0].id, "d");
  assert.equal(regionAt(result, [25, 0])?.holes[0].edges[0].id, "b");
  const arch = regions([...cap, circle("h", [0, 5], 2)]);
  assert.equal(arch[0].holes.length, 1);
  assert.equal(regionAt(arch, [0, 5]), undefined);
  assert.equal(regionAt(arch, [-5, 5]), arch[0]);
  const elbow = polygon([[0, 0], [10, 0], [10, 3], [3, 3], [3, 10], [0, 10]]);
  assert.equal(regions([...elbow, circle("out", [7, 7], 1)]).length, 2);
  assert.equal(regions(elbow)[0].area, 51);
});
test("invalid or ambiguous boundaries are rejected before face creation", () => {
  const edges = plate();
  const bad: Entity[][] = [[], edges.slice(1), [...edges, { ...edges[0], id: "extra" }],
    polygon([[0, 0], [2, 2], [0, 2], [2, 0]]), polygon([[0, 0], [1, 0], [2, 0]]),
    [...edges, circle("t", [10, 30], 10)], [...plate(1), circle("t", [70, 30], 5)],
    [...edges, circle("bad", [0, 0], 0)], [...edges, ...edges],
    [{ kind: "arc", id: "a", construction: false, a: [0, 0], through: [1, 1], b: [2, 2] }]];
  for (const input of bad) assert.throws(() => regions(input));
});
test("real OCCT face areas and hole counts on every plane, including exceptional cleanup", () => {
  for (const plane of planes) for (const items of [plate(), plate(1), plate(4), cap, [circle("c", [20, 1], 10)],
    [...plate(), ...polygon([[5, 5], [10, 5], [10, 10]])]]) {
    const [region] = regions(items);
    const area = withFace(k, plane, region, 0, (face, area) => {
      assert.equal(k.getSubShapes(face, "wire").length, 1 + region.holes.length);
      return area;
    });
    assert.ok(Math.abs(area - region.area) < 1e-7);
    if (items === cap) assert.ok(Math.abs(area - Math.PI * 50) < 1e-7);
    assert.equal(k.shapeCount, 0);
  }
  assert.throws(() => withFace(k, "XY", { ...regions(plate(1))[0], area: 1 }, 0, () => null), /area/);
  assert.equal(k.shapeCount, 0);
});
