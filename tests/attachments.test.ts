import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { addBody, box, commit, current, putExtrusion, putSketch, replace, zero, type Part, type Project } from "../lib/model";
import type { Extrusion } from "../lib/extrusion";
import { automatic } from "../lib/relations";
import { settle } from "../lib/sketch-transaction";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { captureReference } from "../lib/references";
import { resolveSupport } from "../lib/support";
import { local, world, type Sketch, type XYZ } from "../lib/sketch";
import { circle, plate } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k[Symbol.dispose]());
const engine = new Geometry({ analyze: async items => regions(items),
  build: async jobs => jobs.map(j => adapter(k).build(j.recipe)), dispose() {} });
const block: Part = { id: "stock", name: "Stock", group: "Bodies", visible: true, shape: box(100, 60, 20),
  position: zero, rotation: zero, material: "Copper" };
const base = blank();
const stock = addBody(current(base), block);
function near(p: XYZ, q: XYZ) {
  assert.ok(p.every((n, i) => Math.abs(n - q[i]) < 1e-7), `${p} != ${q}`);
}
async function attach(p: Project, parent: string, role: string, id: string) {
  const scene = await engine.build(p);
  const t = scene.get(parent)!.topology;
  const ref = captureReference(p, parent, t, t.face.find(f => f.role === role)!);
  const { support } = resolveSupport(p, scene, ref, scene.attachments);
  const s: Sketch = { plane: "UV", support, id, name: id, visible: true, archived: false,
    entities: [circle("disk", [20, 15], 10)], constraints: [
      { id: "r", version: 1, type: "radius", refs: [{ entity: "disk" }], label: [30, 25], value: 10 },
    ] };
  return putSketch(p, s);
}

test("multiple attached sketches stage parents first, independently of visibility and graph order", async () => {
  const p = await attach(await attach(stock, "stock", "Z+", "Top"), "stock", "X-", "Left");
  const doc = commit(base, "Attach", { ...p, features: [...p.features].reverse() });
  const result = await regenerate(doc, engine);
  near(result.scene.attachments.get("Top")!.world.origin, [0, 0, 10]);
  near(result.scene.attachments.get("Left")!.world.origin, [-50, 0, 0]);
  const updated = replace(p, { ...block, visible: false, shape: box(150, 60, 30),
    position: [12, 0, -3], rotation: [0, 90, 0] });
  const moved = await engine.build(updated);
  const top = moved.attachments.get("Top")!;
  near(top.world.normal, [1, 0, 0]); near(top.world.origin, [27, 0, -3]);
  near(moved.attachments.get("Left")!.world.origin, [12, 0, 72]);
  near(local(top.world, world(top.world, [10, 12])), [10, 12, 0]);
  assert.deepEqual(updated.sketches, p.sketches);
  assert.throws(() => replace(p, { ...block, group: "Archive" }), /Hide the parent/);
  assert.throws(() => commit(doc, "Missing", { ...p, parts: [] }), /missing parent/);
  const bad = replace(p, { ...block, shape: box(100, 60, 20, 2) });
  await assert.rejects(regenerate(commit(doc, "Fillet", bad), engine), /Top on Stock/);
  assert.equal(result.scene.get("stock")!.volume, 120000);
  assert.equal(k.shapeCount, 0);
});

function pad(p: Project, id: string, source: string, depth: number,
  direction: Extrusion["direction"] = "positive", mode: Extrusion["mode"] = "one-sided") {
  const s = p.sketches.find(s => s.id === source)!;
  return putExtrusion(p, { kind: "extrude", target: `pad-${id}`, inputs: [`sketch:${source}`],
    profile: regions(s.entities)[0].ref, output: id, parameters: { depth, mode, direction } },
  { ...block, id, name: id, shape: { kind: "Extrusion" } });
}
const drawing: Sketch = { plane: "XY", name: "Rectangle", id: "s", visible: true, archived: false,
  entities: plate(), constraints: [...automatic("rectangle", plate(), [0, 0]),
    { version: 1, id: "fixed", type: "fixed", refs: [{ entity: "e0", anchor: "a" }], target: [0, 0] },
    { version: 1, id: "width", type: "length", refs: [{ entity: "e0" }], value: 100, label: [50, -10] }] };
const plateProject = pad(putSketch(stock, drawing), "plate", "s", 20);

test("cap-driven New Body retains offsets, dimensions, volume and identities across all extents", async () => {
  const p = pad(await attach(plateProject, "plate", "end", "Boss"), "child", "Boss", 15);
  const a = await engine.build(p);
  assert.equal(a.get("plate")!.volume, 120000);
  const wider = settle({ sketch: { ...drawing, constraints: drawing.constraints.map(c =>
    c.id === "width" ? { ...c, value: 150 } : c) } }).sketch;
  const changed = pad(putSketch(p, wider), "plate", "s", 50);
  assert.deepEqual(changed.sketches[1], p.sketches[1]);
  for (const [project, min, max] of [[p, 20, 35], [changed, 50, 65],
    [pad(changed, "child", "Boss", 15, "negative"), 35, 50],
    [pad(changed, "child", "Boss", 15, "positive", "symmetric"), 42.5, 57.5]] as const) {
    const scene = await engine.build(project);
    const child = scene.get("child")!;
    near(scene.attachments.get("Boss")!.world.origin, [0, 0, project === p ? 20 : 50]);
    near([child.bounds.zmin, child.bounds.zmax, child.volume], [min, max, 1500 * Math.PI]);
    assert.equal(scene.get("stock"), a.get("stock"));
    assert.equal(scene.size, 3);
  }
  await assert.rejects(engine.build(pad(p, "plate", "s", 20, "negative")), /Boss on plate.*reversed/);
  assert.equal(k.shapeCount, 0);
});

test("placement is applied once across two dependent extrusions for 100 rebuilds", async () => {
  const p = pad(await attach(stock, "stock", "Z+", "Top"), "child", "Top", 15);
  const nested = pad(await attach(p, "child", "end", "Next"), "tip", "Next", 5);
  for (let i = 0; i < 100; i++) {
    const changed = replace(nested, { ...block, shape: box(100 + i, 60, 20),
      position: [i, -4, 14], rotation: i % 2 ? [31, -50, 23] : [0, 90, 0] });
    const scene = await engine.build(changed);
    const top = scene.attachments.get("Top")!.world;
    const next = scene.attachments.get("Next")!.world;
    near(next.origin, world(top, [0, 0], 15)); near(next.normal, top.normal);
    if (!(i % 2)) near(next.origin, [i + 25, -4, 14]);
    near(scene.get("tip")!.topology.face.find(f => f.role === "end")!.centroid, world(top, [20, 15], 20));
    assert.ok(Math.abs(scene.get("child")!.volume - Math.PI * 1500) < 1e-7);
    assert.ok(engine.cacheSize <= 96);
    assert.equal(k.shapeCount, 0);
  }
});
