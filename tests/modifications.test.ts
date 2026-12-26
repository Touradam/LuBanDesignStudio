import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { latestState, modifications, type Modification } from "../lib/features";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { addBody, box, commit, current, cylinder, decode, encode, jump, modificationKey, putModification, putSketch, replace, storageKey, zero,
  type Part, type Project } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import type { Entity } from "../lib/sketch";
import { boundaryPaths, canSketch, resolveSupport } from "../lib/support";
import { circle, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
const engine = new Geometry({ analyze: async items => regions(items),
  build: async jobs => jobs.map(j => adapter(k).build(j.recipe)), dispose() {} });
const part: Part = { id: "plate", name: "Plate", group: "Bodies", visible: true, shape: box(100, 60, 20),
  position: zero, rotation: zero, material: "Copper" };
const stock = addBody(current(blank()), part);
const near = (n: number, expected: number) => assert.ok(Math.abs(n - expected) < Math.max(1e-7, Math.abs(expected) * 1e-9),
  `${n} != ${expected}`);
const disk = (radius: number, x = 0, y = 0) => [circle("disk", [x, y], radius)];
async function attach(p: Project, role: string, id: string, entities: Entity[]) {
  const scene = await engine.build(p);
  const t = scene.get("plate")!.topology;
  const face = t.face.find(f => f.role === role);
  assert.ok(face, `${role} absent from ${t.face.map(f => f.role)}`);
  const ref = captureReference(p, "plate", t, face);
  const { support } = resolveSupport(p, scene, ref, scene.attachments);
  return putSketch(p, { id, plane: "UV", support, entities, constraints: [], name: id, visible: true, archived: false });
}
function apply(p: Project, id: string, depth?: number, join = false) {
  const s = p.sketches.at(-1)!;
  const common = { kind: "modify" as const, target: id, name: id, body: "plate",
    inputs: [`sketch:${s.id}`, latestState(p.features, "plate")] as [string, string], profile: regions(s.entities)[0].ref };
  const f: Modification = join
    ? { ...common, operation: "join", parameters: { mode: "one-sided", depth: depth!, direction: "positive" } }
    : { ...common, operation: "cut", parameters: depth === undefined ? { mode: "through", direction: "negative" }
      : { mode: "one-sided", depth, direction: "negative" } };
  return putModification(p, f);
}
async function chain(p: Project) {
  const boss = apply(await attach(p, "Z+", "bossSketch", disk(10)), "boss", 15, true);
  return apply(await attach(boss, "op:boss:end", "holeSketch", disk(4)), "hole");
}

test("boss cap supports a concentric through hole on translated, rotated and resized stock", async () => {
  const p = await chain(replace(stock, { ...part, position: [8, 10, -5], rotation: [0, 90, 0] }));
  for (const h of [20, 50]) {
    const scene = await engine.build(replace(p, { ...p.parts[0], shape: box(100, 60, h) }));
    const solid = scene.get("plate")!;
    near(solid.volume, 6000 * h + 1500 * Math.PI - 16 * Math.PI * (h + 15));
    assert.equal(scene.size, 1);
    near(scene.attachments.get("holeSketch")!.world.origin[0], 8 + h / 2 + 15);
    near(scene.attachments.get("holeSketch")!.world.normal[0], 1);
    assert.equal(boundaryPaths(scene.attachments.get("bossSketch")!, solid).length, 4);
    for (const role of ["Z+", "Z-", "op:boss:end", "op:hole:outer:circle:disk"])
      assert.equal(solid.topology.face.filter(f => f.role === role).length, 1, role);
    assert.equal(modifications(p.features, "plate")[1].parameters.mode, "through");
  }
});

test("four sequential holes preserve the trimmed parent and regenerate", async () => {
  let p = stock;
  for (let i = 0; i < 4; i++) {
    p = apply(await attach(p, "Z+", `s${i}`, disk(3, i % 2 ? 35 : -35, i < 2 ? 20 : -20)), `hole${i}`);
  }
  for (const h of [20, 50]) {
    const solid = (await engine.build(replace(p, { ...part, shape: box(100, 60, h) }))).get("plate")!;
    near(solid.volume, (6000 - 36 * Math.PI) * h);
    assert.equal(solid.topology.face.filter(f => f.type === "cylinder").length, 4);
    assert.equal(solid.topology.face.find(f => f.role === "Z+")!.boundaries, 5);
  }
});

test("a lost floor or split top fails explicitly without rebinding a dependent sketch", async () => {
  const pocket = apply(await attach(stock, "Z+", "pocket", disk(12)), "recess", 8);
  const p = await attach(pocket, "op:recess:end", "floor", disk(2));
  const scene = await engine.build(p);
  near(scene.attachments.get("floor")!.body.origin[2], 2);
  const cut = modifications(p.features, "plate")[0];
  await assert.rejects(engine.build(putModification(p, { ...cut, operation: "cut",
    parameters: { mode: "through", direction: "negative" } })), /floor on Plate.*disappeared/);
  const top = await attach(pocket, "Z+", "top", disk(4, 25));
  const slot = polygon([[-4, -35], [4, -35], [4, 35], [-4, 35]]);
  const changed = putSketch({ ...top, features: top.features.map(f => f.kind === "modify"
    ? { ...f, profile: regions(slot)[0].ref } : f) }, { ...top.sketches[0], entities: slot });
  await assert.rejects(engine.build(changed), /top on Plate.*split/);
  near(scene.get("plate")!.volume, 120000 - 1152 * Math.PI);
});

test("native sequential history replays every individual step and branches safely after undo", async () => {
  let doc = commit(blank(), "Stock", stock);
  const boss = apply(await attach(stock, "Z+", "bossSketch", disk(10)), "boss", 15, true);
  doc = commit(doc, "Join", boss);
  const hole = apply(await attach(boss, "op:boss:end", "holeSketch", disk(4)), "hole");
  doc = commit(doc, "Through", hole);
  const f = modifications(hole.features, "plate")[1];
  const recess = putModification(hole, { ...f, operation: "cut", name: "Counterbore",
    parameters: { direction: "negative", mode: "one-sided", depth: 8 } });
  doc = commit(doc, "Blind", recess);
  const raw = encode(doc);
  assert.doesNotMatch(raw, /"(positions|indices|topology|handle|faceIndex|triangle)"/);
  assert.throws(() => decode(JSON.stringify(legacyDocument(doc, 5))), /require luban\/6/);
  const v6 = JSON.stringify(legacyDocument(doc, 6));
  const slots = new Map([[modificationKey, v6]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null, setItem: (key: string, value: string) => slots.set(key, value) };
  const slot = new ProjectSlot();
  assert.deepEqual(slot.read(store), doc);
  assert.ok(slot.legacy);
  slot.accept();
  slot.write(store, raw);
  assert.equal(slots.get(modificationKey), v6);
  assert.equal(slots.get(storageKey), raw);
  const loaded = decode(raw);
  assert.deepEqual(loaded, doc);
  await engine.verifyHistory(loaded);
  for (const index of [4, 3, 2, 1, 2, 3, 4]) {
    const revision = jump(loaded, index);
    const { scene } = await regenerate(revision, engine);
    const solid = scene.get("plate")!;
    near(solid.volume, 120000 + [0, 0, 1500, 940, 1372][index] * Math.PI);
    assert.equal(modifications(current(revision).features, "plate").length, Math.min(index - 1, 2));
    assert.equal(solid.topology.state, index === 1 ? undefined : index === 2 ? "boss" : "hole");
    assert.equal(solid.topology.face.some(face => face.role === "op:hole:end"), index === 4);
  }
  const fork = commit(jump(loaded, 2), "Rename", putModification(boss, { ...modifications(boss.features, "plate")[0], name: "Pad" }));
  assert.equal(fork.revisions.length, 4);
  assert.equal(jump(fork, 4), fork);
  assert.equal(loaded.revisions.length, 5);
  const bad = structuredClone(loaded);
  modifications(bad.revisions[2].project.features, "plate")[0].inputs[1] = "modify:hole";
  assert.throws(() => decode(JSON.stringify(bad)), /predecessor/);
  const invalid = structuredClone(loaded);
  invalid.revisions[2].project.sketches[0].entities = disk(10, 100);
  await assert.rejects(engine.verifyHistory(decode(JSON.stringify(invalid))), /Revision 3: Join boss.*Disconnected/);
});

test("failed downstream Cut keeps previous geometry and exact autosave; corrected input can retry", async () => {
  const p = await chain(stock);
  const previous = await regenerate(commit(blank(), "Drilled", p), engine);
  const slots = new Map([[storageKey, previous.text]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null, setItem: (key: string, value: string) => slots.set(key, value) };
  const slot = new ProjectSlot();
  slot.read(store); slot.accept();
  const sketch = p.sketches[1];
  const attempt = async (x: number) => {
    const draft = putSketch(p, { ...sketch, entities: disk(4, x) });
    const next = await regenerate(commit(previous.doc, "Edit drill", draft), engine);
    slot.write(store, next.text);
    return next;
  };
  await assert.rejects(attempt(100), /Cut hole.*misses/);
  assert.equal(slots.get(storageKey), previous.text);
  near(previous.scene.get("plate")!.volume, 120000 + 940 * Math.PI);
  assert.equal((await attempt(1)).doc.index, previous.doc.index + 1);
  assert.notEqual(slots.get(storageKey), previous.text);
});

test("off-axis Join on cylindrical stock exposes only the supported tool cap and tracks its preview axis", async () => {
  const base = replace(stock, { ...part, shape: cylinder(60, 20) });
  const sketch = putSketch(base, { id: "eccentric", name: "Boss", plane: "XY",
    entities: disk(5, 14), visible: true, archived: false, constraints: [] });
  const p = apply(sketch, "pad", 20, true);
  const scene = await engine.build(p);
  const program = scene.programs.get("modify:pad")!;
  assert.ok(program.kind === "Chain");
  const preview = await engine.preview(program);
  near(preview.toolCenter![0], 14);
  const t = scene.get("plate")!.topology;
  assert.deepEqual(t.face.filter(f => canSketch(captureReference(p, "plate", t, f))).map(f => f.role), ["op:pad:end"]);
  const drill = apply(await attach(p, "op:pad:end", "drill", disk(2, 14)), "cut");
  near((await engine.build(drill)).get("plate")!.volume, (900 * 20 + 25 * 10 - 4 * 30) * Math.PI);
});

test("retargeting a terminal boss transforms its tool only once and undo restores both bodies", async () => {
  const two = addBody(stock, { ...part, id: "other", name: "Second", position: [10, 0, 0], rotation: [0, 0, 90] });
  const p = apply(await attach(two, "Z+", "pin", disk(10)), "pad", 15, true);
  const f = modifications(p.features, "plate")[0];
  const moved: Modification = { ...f, body: "other", inputs: ["sketch:pin", "body:other"] };
  const doc = commit(commit(blank(), "Join", p), "Retarget", putModification(p, moved));
  for (const i of [2, 1, 2]) {
    const scene = await engine.build(current(jump(doc, i)));
    near(scene.get(i === 2 ? "plate" : "other")!.volume, 120000);
    const solid = scene.get(i === 2 ? "other" : "plate")!;
    near(solid.volume, 120000 + 1500 * Math.PI);
    const cap = solid.topology.face.find(face => face.role === "op:pad:end")!;
    near(cap.centroid[1], i === 2 ? 10 : 0);
    near(cap.centroid[2], 25);
  }
  const dependent = await attach(p, "op:pad:end", "drill", disk(3));
  assert.throws(() => putModification(dependent, moved), /dependents/);
});

test("100 uncached parent edits preserve lineage, exact volumes and bounded cache; stale previews cannot publish", async () => {
  const p = await chain(stock);
  const refs = JSON.stringify(p.sketches);
  for (let i = 1; i <= 100; i++) {
    const height = 20 + i / 4;
    const scene = await engine.build(replace(p, { ...part, shape: box(100, 60, height) }));
    const solid = scene.get("plate")!;
    near(solid.volume, 6000 * height + 1500 * Math.PI - 16 * Math.PI * (height + 15));
    near(scene.attachments.get("holeSketch")!.body.origin[2], height / 2 + 15);
    assert.equal(solid.topology.face.find(f => f.role === "op:boss:end")?.boundaries, 2);
    assert.equal(k.shapeCount, 0);
    assert.ok(engine.cacheSize <= 96);
    assert.equal(JSON.stringify(p.sketches), refs);
  }
  const scene = await engine.build(p);
  const recipe = scene.programs.get("modify:hole")!;
  assert.ok(recipe.kind === "Chain");
  const old = engine.preview(recipe);
  const latest = engine.preview(recipe);
  await assert.rejects(old, /Cancelled/);
  near((await latest).volume, 120000 + 940 * Math.PI);
  assert.equal(scene.get("plate")!.delta, undefined);
});
