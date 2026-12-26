import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { addBody, box, commit, current, decode, encode, extrusionKey, faceKey, jump, putExtrusion, putSketch,
  replace, storageKey, zero, type Part, type Project } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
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

test("lost wall and reversed cap fail atomically; no implicit reassignment or broken redo", async () => {
  const p = await attach(await attach(plateProject, "plate", "outer:line:e0", "Wall"), "plate", "end", "Cap");
  let accepted = await regenerate(commit(base, "Attached", p), engine);
  const previous = accepted;
  const broken = { ...drawing, constraints: [], entities: drawing.entities.slice(1) };
  assert.throws(() => putSketch(p, broken), /plate:.*Wall/);
  const reversed = pad(p, "plate", "s", 20, "negative");
  const attempt = commit(previous.doc, "Reverse", reversed);
  await assert.rejects(async () => { accepted = await regenerate(attempt, engine); }, /Cap on plate.*reversed/);
  assert.equal(accepted, previous);
  assert.equal(encode(accepted.doc), previous.text);
  await assert.rejects(engine.verifyHistory(jump(attempt, 1)), /Revision 3.*Cap/);
  const repaired = await regenerate(commit(accepted.doc, "Correct", pad(p, "plate", "s", 30)), engine);
  near(repaired.scene.attachments.get("Cap")!.world.origin, [0, 0, 30]);
  assert.deepEqual(current(repaired.doc).sketches, p.sketches);
});

test("direct and indirect extrusion support cycles are rejected before evaluation", async () => {
  const p = pad(await attach(plateProject, "plate", "end", "Top"), "child", "Top", 10);
  for (const id of ["plate", "child"]) {
    const draft = await attach(p, id, "end", "Cycle");
    const last = draft.sketches.at(-1)!;
    const cyclic = { ...p, sketches: [{ ...last, id: "s", entities: drawing.entities }, p.sketches[1]],
      features: p.features.map(f => f.kind === "sketch" && f.target === "s" ? { ...f, inputs: [`extrude:pad-${id}`] } : f) };
    assert.throws(() => commit(base, "Cycle", cyclic), /Circular/);
  }
});

test("v4 migration preserves every extrusion snapshot and storage; no inferred or injected supports", async () => {
  const doc = jump(commit(commit(base, "Plate", plateProject), "Depth", pad(plateProject, "plate", "s", 50)), 1);
  const raw = JSON.stringify(legacyDocument(doc, 4));
  const slots = new Map([[extrusionKey, raw]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => { slots.set(key, value); } };
  const slot = new ProjectSlot();
  const migrated = slot.read(store)!;
  assert.equal(slot.legacy, true);
  assert.deepEqual(migrated, doc);
  await engine.verifyHistory(migrated);
  slot.accept(); slot.write(store, (await regenerate(migrated, engine)).text);
  assert.equal(slots.get(extrusionKey), raw);
  assert.equal(slots.get(storageKey), encode(doc));
  const attached = commit(doc, "Face", await attach(plateProject, "plate", "end", "Top"));
  assert.throws(() => decode(JSON.stringify(legacyDocument(attached, 4))), /cannot contain/);
  const s = current(attached).sketches.at(-1)!;
  assert.ok(s.plane === "UV");
  for (const patch of [{ body: "missing" }, { type: "cylinder" }, { faceIndex: 0 }, { roles: ["end", "start"] }]) {
    assert.throws(() => decode(JSON.stringify(attached, (key, value) => key === "reference" ? { ...value, ...patch } : value)));
  }
  assert.throws(() => decode(JSON.stringify(attached, (key, value) => key === "feature" ? "gone" : value)), /missing source/);
});

test("fresh v5 graph replay keeps sketch edits, parent placement and dependent solids synchronized", async () => {
  let doc = commit(base, "Plate", plateProject);
  const step = (name: string, p: Project) => { doc = commit(doc, name, p); };
  step("Attach", await attach(plateProject, "plate", "end", "Top"));
  const top = current(doc).sketches[1];
  const resized = settle({ sketch: { ...top, constraints: top.constraints.map(c => ({ ...c, value: 12 })) } }).sketch;
  step("Radius", putSketch(current(doc), resized));
  step("Rename", putSketch(current(doc), { ...resized, name: "Circular" }));
  step("Hide", putSketch(current(doc), { ...resized, name: "Circular", visible: false }));
  step("New body", pad(current(doc), "child", "Top", 15));
  step("Depth", pad(current(doc), "plate", "s", 50));
  const parent = current(doc).parts.find(p => p.id === "plate")!;
  step("Move", replace(current(doc), { ...parent, position: [5, 6, 7] }));
  step("Rotate", replace(current(doc), { ...parent, position: [5, 6, 7], rotation: [90, 0, 0] }));
  const raw = JSON.stringify(legacyDocument(doc, 5));
  const slots = new Map([[faceKey, raw]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => { slots.set(key, value); } };
  const slot = new ProjectSlot();
  const opened = slot.read(store)!;
  assert.ok(slot.legacy);
  assert.deepEqual(opened, doc);
  const fresh = new Geometry({ analyze: async items => regions(items),
    build: async jobs => jobs.map(j => adapter(k).build(j.recipe)), dispose() {} });
  await fresh.verifyHistory(opened);
  slot.accept();
  slot.write(store, encode(opened));
  assert.equal(slots.get(faceKey), raw);
  assert.deepEqual(decode(slots.get(storageKey)!), doc);
  for (const index of [9, 8, 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const revision = jump(opened, index);
    const { scene } = await regenerate(revision, fresh);
    assert.deepEqual(current(revision), doc.revisions[index].project);
    assert.equal(scene.has("child"), index >= 6);
    if (index < 2) { assert.equal(scene.attachments.size, 0); continue; }
    const frame = scene.attachments.get("Top")!.world;
    near(frame.origin, index === 9 ? [5, -44, 7] : index === 8 ? [5, 6, 57] : [0, 0, index >= 7 ? 50 : 20]);
    if (index >= 6) {
      const child = scene.get("child")!;
      assert.ok(Math.abs(child.volume - 144 * Math.PI * 15) < 1e-7);
      near(child.topology.face.find(f => f.role === "start")!.centroid, world(frame, [20, 15]));
    }
  }
  fresh.dispose();
  assert.equal(fresh.cacheSize, 0); assert.equal(k.shapeCount, 0);
});
