import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter, type SolidKernel } from "../lib/kernel";
import { box, current, cylinder } from "../lib/model";
import { sample } from "../lib/sample";
import { triangleFace } from "../lib/topology";
import { coordinates, measure, quantity } from "../lib/inspection";
import type { Part } from "../lib/model";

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
    assert.ok(part.shape.kind !== "Extrusion" && part.shape.kind !== "Revolution" && part.shape.kind !== "Instance" && part.shape.kind !== "Form", "Starter bodies are independent primitives.");
    const { indices, positions, normals } = kernel.build(part.shape);
    assert.equal(normals.length, positions.length);
    assert.ok(indices.every(i => i < positions.length / 3));
  }
  assert.equal(occt.shapeCount, 0);
});

test("box topology maps both triangles of every mathematical face and all adjacent edges", () => {
  const { topology: t, volume, indices } = kernel.build(box(100, 60, 20));
  assert.deepEqual([t.face.length, t.edge.length, t.vertex.length], [6, 12, 8]);
  near(volume, 120000);
  near(t.face.reduce((sum, f) => sum + f.area, 0), 18400);
  t.face.map(f => f.area).sort((a, b) => a - b).forEach((a, i) => near(a, [1200, 2000, 6000][i >> 1]));
  assert.equal(indices.length, 36);
  for (const f of t.face) {
    assert.equal(f.type, "plane");
    assert.equal(f.count, 6);
    assert.equal(f.edges.length, 4);
    assert.equal(f.adjacent.length, 4);
    assert.ok(f.edges.every(i => t.edge[i].faces.includes(f.id)));
    assert.ok(f.centroid.some((v, i) => v * f.normal![i] > 0));
    for (let i = 0; i < 2; i++) assert.equal(triangleFace(t, f.offset / 3 + i), f);
  }
  assert.ok(t.vertex.every(v => v.edges.length === 3 && v.faces.length === 3));
  assert.ok(t.edge.every(e => e.type === "line" && e.vertices.length === 2 && e.count === 6));
  assert.equal(occt.shapeCount, 0);
});
test("cylinder seam, closed circles, sphere poles and exact surface properties", () => {
  const t = kernel.build(cylinder(50, 40)).topology;
  assert.equal(t.face.length, 3);
  const wall = t.face.find(f => f.type === "cylinder")!;
  near(wall.area, 2 * Math.PI * 25 * 40); near(wall.radius!, 25);
  const caps = t.face.filter(f => f.type === "plane");
  assert.deepEqual(caps.map(f => f.normal![2]).sort(), [-1, 1]);
  caps.forEach(f => near(f.area, 625 * Math.PI));
  assert.equal(t.edge.filter(e => e.seam).length, 1);
  const rims = t.edge.filter(e => !e.seam);
  assert.equal(rims.length, 2);
  for (const e of rims) {
    assert.equal(e.type, "circle"); assert.ok(e.closed && !e.start && !e.end);
    near(e.length, 50 * Math.PI); near(e.radius!, 25);
    near(Math.abs(e.center![2]), 20);
  }
  const sphere = kernel.build({ kind: "Sphere", diameter: 50 }).topology;
  assert.equal(sphere.face[0].type, "sphere");
  assert.equal(sphere.edge.filter(e => e.degenerate && !e.count).length, 2);
  assert.equal(sphere.edge.filter(e => e.seam).length, 1);
  assert.equal(occt.shapeCount, 0);
});

test("inspection uses rigid assembly transforms, metric powers and unoriented plane/line angles", () => {
  const shape = box(100, 60, 20);
  const part: Part = { id: "p", material: "ABS", name: "Block", group: "Bodies", shape,
    visible: true, position: [10, 20, 30], rotation: [0, 0, 90] };
  const t = kernel.build(shape).topology;
  const vertex = t.vertex.find(v => v.point.every(x => x > 0))!;
  coordinates(part, vertex.point).forEach((x, i) => near(x, [-20, 70, 40][i]));
  const side = t.face.find(f => f.role === "X+")!;
  coordinates(part, side.normal!, true).forEach((x, i) => near(x, [0, 1, 0][i]));
  const other: Part = { ...part, rotation: [0, 0, 0], position: [0, 0, 0] };
  near(measure({ part, element: side }, { part: other, element: side })!.value, 90);
  const edge = t.edge.find(e => Math.abs(e.length - 100) < 1e-6)!;
  near(measure({ part, element: edge }, { part: other, element: edge })!.value, 90);
  near(measure({ part, element: vertex }, { part: other, element: vertex })!.value, Math.hypot(70, 40, 30));
  assert.equal(measure({ part, element: side }, { part, element: edge }), undefined);
  near(side.area, 1200); near(edge.length, 100);
  assert.equal(quantity(25.4, "in"), "1 in");
  assert.equal(quantity(25.4 ** 2, "in", 2), "1 in²");
});
