import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { addBody, box, current, cylinder, putExtrusion, putSketch, zero, type Part } from "../lib/model";
import { blank } from "../lib/sample";
import { Geometry } from "../lib/geometry";
import { regions } from "../lib/regions";
import { captureReference } from "../lib/references";
import { boundaryPaths, resolveSupport } from "../lib/support";
import { local, signedDistance, world, type Sketch, type XYZ } from "../lib/sketch";
import { plate, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k[Symbol.dispose]());
const engine = new Geometry({ analyze: async items => regions(items),
  build: async jobs => jobs.map(j => adapter(k).build(j.recipe)), dispose() {} });
const stock: Part = { id: "base", name: "Block", group: "Bodies", visible: true, shape: box(100, 60, 20),
  position: zero, rotation: zero, material: "Copper" };
const empty = current(blank());
const near = (p: XYZ, q: XYZ) => assert.ok(p.every((n, i) => Math.abs(n - q[i]) < 1e-8), `${p} != ${q}`);

test("all six plain box supports use the projected body origin and outward normals", async () => {
  const p = addBody(empty, stock);
  const scene = await engine.build(p), t = scene.get(stock.id)!.topology;
  assert.equal(t.face.length, 6);
  for (const face of t.face) {
    const ref = captureReference(p, stock.id, t, face)!;
    const a = resolveSupport(p, scene, ref, new Map());
    const i = "XYZ".indexOf(face.role![0]), sign = face.role![1] === "+" ? 1 : -1;
    const normal: XYZ = [0, 0, 0], origin: XYZ = [0, 0, 0];
    normal[i] = sign; origin[i] = sign * [50, 30, 10][i];
    near(a.world.normal, normal); near(a.world.origin, origin);
    const point = world(a.world, [110, -500]);
    near(local(a.body, point), [110, -500, 0]);
    assert.ok(Math.abs(signedDistance(a.world, point)) < 1e-9);
    assert.equal(boundaryPaths(a, scene.get(stock.id)!).length, 4);
    const duplicate = { ...scene.get(stock.id)!, topology: { ...t, face: [...t.face, face] } };
    assert.throws(() => resolveSupport(p, new Map([[stock.id, duplicate]]), ref, new Map()), /ambiguous/);
  }
});

test("perforated caps, inclined wall, rejected curved walls and modified primitives", async () => {
  for (const entities of [plate(1), polygon([[0, 0], [80, 0], [0, 60]])]) {
    const sketch: Sketch = { plane: "XY", id: "s", visible: true, archived: false, name: "Plate", entities, constraints: [] };
    const p = putExtrusion(putSketch(empty, sketch), { kind: "extrude", target: "pad", inputs: ["sketch:s"],
      profile: regions(entities)[0].ref, output: stock.id, parameters: { depth: 20, mode: "one-sided", direction: "positive" } },
    { ...stock, shape: { kind: "Extrusion" } });
    const scene = await engine.build(p), solid = scene.get(stock.id)!;
    for (const face of solid.topology.face) {
      const ref = captureReference(p, stock.id, solid.topology, face)!;
      const resolve = () => resolveSupport(p, scene, ref, new Map());
      if (face.type !== "plane") { assert.throws(resolve, /planar face/); continue; }
      const a = resolve();
      if (face.role === "start") near(a.world.normal, [0, 0, -1]);
      if (face.role === "end") {
        near(a.world.origin, [0, 0, 20]); near(a.world.normal, [0, 0, 1]);
        assert.equal(boundaryPaths(a, solid).length, entities.length);
      }
      if (face.role === "outer:line:p1") {
        near(a.world.normal, [0.6, 0.8, 0]); near(a.world.u, [-0.8, 0.6, 0]);
        near(a.world.origin, [28.8, 38.4, 0]);
      }
      near(local(a.body, world(a.body, [17, 9])), [17, 9, 0]);
    }
  }
  for (const shape of [box(100, 60, 20, 3), cylinder(20, 40), { kind: "Sphere", diameter: 12 } as const]) {
    const p = addBody(empty, { ...stock, shape });
    const scene = await engine.build(p), t = scene.get(stock.id)!.topology;
    for (const f of t.face)
      assert.throws(() => resolveSupport(p, scene, captureReference(p, stock.id, t, f), new Map()), /planar face/);
  }
  assert.equal(k.shapeCount, 0);
});
