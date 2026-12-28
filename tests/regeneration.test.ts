import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { OcctKernel } from "occt-wasm";
import { execute } from "../lib/commands";
import { ownerOf, type ExtrudeFeature } from "../lib/features";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter, type Solid } from "../lib/kernel";
import { addBody, box, commit, constrainedKey, current, decode, encode, jump, putExtrusion, putSketch,
  replace, storageKey, type Part } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { captureReference, resolveReference } from "../lib/references";
import { automatic } from "../lib/relations";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import type { Sketch } from "../lib/sketch";
import { settle } from "../lib/sketch-transaction";
import { circle, plate } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k?.[Symbol.dispose]());
const body: Part = { id: "out", name: "Base", group: "Bodies", visible: true, shape: { kind: "Extrusion" },
  position: [0, 0, 0], rotation: [0, 0, 0], material: "Titanium" };
const drawing: Sketch = { id: "source", name: "Footprint", plane: "XY", visible: true, archived: false,
  entities: plate(), constraints: [
    ...automatic("rectangle", plate(), [0, 0]),
    { version: 1, id: "origin", type: "fixed", refs: [{ entity: "e0", anchor: "a" }], target: [0, 0] },
    { version: 1, id: "width", type: "length", refs: [{ entity: "e0" }], value: 100, label: [50, -10] },
    { version: 1, id: "height", type: "length", refs: [{ entity: "e1" }], value: 60, label: [110, 30] },
  ] };
const feature: ExtrudeFeature = { kind: "extrude", target: "pad", inputs: ["sketch:source"], output: body.id,
  parameters: { depth: 20, mode: "one-sided", direction: "positive" }, profile: regions(drawing.entities)[0].ref };
const base = blank();
const project = putExtrusion(putSketch(current(base), drawing), feature, body);
const resize = (s: Sketch, value: number) => settle({ sketch: { ...s,
  constraints: s.constraints.map(c => c.id === "width" ? { ...c, value } : c) } }).sketch;
function harness() {
  const calls: string[] = [];
  const engine = new Geometry({
    analyze: async items => regions(items),
    build: async jobs => jobs.map(job => { calls.push(job.name); return adapter(k).build(job.recipe); }),
    dispose() {},
  });
  return { engine, calls };
}
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-6, `${x} != ${y}`);

test("serialized prism references resolve after width/depth changes and reject replaced or ambiguous geometry", async () => {
  const { engine } = harness();
  const t = (await engine.build(project)).get("out")!.topology;
  assert.deepEqual(t.face.map(f => f.role).sort(), ["end", ...[0, 1, 2, 3].map(i => `outer:line:e${i}`), "start"]);
  const refs = [...t.face, ...t.edge, ...t.vertex].map(e => {
    const ref = captureReference(project, body.id, t, e);
    assert.ok(ref);
    assert.deepEqual(ref.producer, { kind: "Extrusion", feature: "pad", sketch: "source", profile: feature.profile });
    return ref;
  });
  const end = refs.find(r => r.roles.join() === "end")!;
  const wide = putSketch(project, resize(drawing, 150));
  for (const depth of [20, 50]) {
    const next = putExtrusion(wide, { ...feature, parameters: { ...feature.parameters, depth } }, body);
    const scene = await engine.build(next);
    for (const ref of refs) {
      const r = resolveReference(JSON.parse(JSON.stringify(ref)), next, scene);
      assert.ok(r.status === "resolved");
      if (r.element.kind === "face") {
        const f = r.element;
        assert.equal(f.role, ref.roles[0]);
        if (f.role === "end") { near(f.centroid[2], depth); near(f.area, 9000); }
        if (f.role === "outer:line:e0") { near(f.area, 150 * depth); near(f.centroid[1], 0); }
      }
    }
  }
  const ambiguous = structuredClone(t);
  ambiguous.face.push({ ...t.face.find(f => f.role === "end")!, id: 6 });
  const scene = new Map([[body.id, { topology: ambiguous }]]);
  assert.equal(resolveReference(end, project, scene).status, "ambiguous");
  assert.equal(resolveReference({ ...end, triangle: 1 }, project, scene).status, "unsupported");
  assert.equal(resolveReference({ ...end, type: "sphere" }, project, await engine.build(project)).status, "incompatible");
  const changed = { ...drawing, entities: plate(1) };
  const other = putExtrusion(putSketch(current(base), changed),
    { ...feature, profile: regions(changed.entities)[0].ref }, body);
  assert.equal(resolveReference(end, other, await engine.build(other)).status, "missing");
});

test("exact inner wall and cap roles survive independent tessellation densities", () => {
  const region = regions(plate(1))[0];
  const recipe = { kind: "Prism", parameters: feature.parameters, plane: drawing.plane, region } as const;
  const p = putExtrusion(putSketch(current(base), { ...drawing, entities: plate(1) }), { ...feature, profile: region.ref }, body);
  const coarse = adapter(k, { linearDeflection: 0.4, angularDeflection: 0.5 }).build(recipe);
  const fine = adapter(k, { linearDeflection: 0.01, angularDeflection: 0.08 }).build(recipe);
  assert.ok(fine.indices.length > coarse.indices.length);
  const wall = coarse.topology.face.find(f => f.role === "inner:circle:hole")!;
  assert.equal(wall.type, "cylinder"); near(wall.area, Math.PI * 30 * 20);
  near(coarse.topology.face.find(f => f.role === "start")!.area, 6000 - 225 * Math.PI);
  const rims = wall.edges.map(i => coarse.topology.edge[i]).filter(e => e.closed);
  assert.equal(rims.length, 2);
  for (const rim of rims) near(rim.radius!, 15);
  for (const e of [wall, ...rims]) {
    const ref = captureReference(p, body.id, coarse.topology, e);
    const r = resolveReference(ref, p, new Map([[body.id, fine]]));
    assert.ok(r.status === "resolved");
    assert.deepEqual(captureReference(p, body.id, fine.topology, r.element), ref);
  }
  assert.equal(k.shapeCount, 0);
});

test("sketch → extrusion → stable output; dimension, depth and display-only cache changes", async () => {
  const { engine, calls } = harness();
  const first = await regenerate(commit(base, "Create", project), engine);
  const initial = first.scene.get(body.id)!;
  near(initial.profileArea!, 6000); near(initial.volume, 120000);
  const next = putSketch(project, resize(project.sketches[0], 150));
  const second = await regenerate(commit(first.doc, "Change width", next), engine);
  assert.deepEqual(ownerOf(next.features, body.id), feature);
  assert.equal(next.sketches[0].id, drawing.id);
  near(second.scene.get(body.id)!.profileArea!, 9000); near(second.scene.get(body.id)!.volume, 180000);
  const third = putExtrusion(next, { ...feature, parameters: { ...feature.parameters, depth: 30 } }, body);
  assert.deepEqual(third.sketches, next.sketches);
  const solid = (await engine.build(third)).get(body.id)!;
  near(solid.volume, 270000);
  const display = replace(third, { ...body, name: "New", material: "ABS", position: [1, 2, 3], visible: false });
  const s = display.sketches[0];
  const moved = putSketch(display, { ...s, name: "Renamed", visible: true, constraints: s.constraints.map(c =>
    "label" in c ? { ...c, label: [1, 2] } : c) });
  assert.equal((await engine.build(moved)).get(body.id), solid);
  assert.equal((await engine.build(project)).get(body.id), initial);
  assert.equal(calls.length, 3);
  assert.equal(execute(body, { operation: "material", value: "ABS" }).material, "ABS");
  assert.throws(() => execute(body, { operation: "scale", factor: 2 }), /source sketch/);
});

test("missing source, unsupported inputs, duplicate ownership, sketch archive and zero depth fail", () => {
  for (const patch of [{ inputs: ["sketch:gone"] }, { inputs: ["plane:XY"] }, { inputs: [] },
    { profile: "circle:gone" }, { parameters: { ...feature.parameters, depth: 0 } }, { output: "missing" }]) {
    assert.throws(() => commit(base, "Bad", { ...project, features: project.features.map(f =>
      f.kind === "extrude" ? { ...f, ...patch } as ExtrudeFeature : f) }));
  }
  assert.throws(() => commit(base, "Duplicates", { ...project, parts: [...project.parts, { ...body, id: "other" }],
    features: [...project.features, { ...feature, target: "other" }] }), /multiply owned/);
  assert.throws(() => putSketch(project, { ...drawing, archived: true }), /Hide it/);
});

test("hole edit only rebuilds affected region; losing or gaining a hole is a transactional failure", async () => {
  const { engine, calls } = harness();
  const source = { ...drawing, entities: [...plate(4), circle("island", [180, 80], 10)] };
  const all = regions(source.entities);
  const withHoles = { ...feature, profile: all.find(r => r.holes.length)!.ref };
  const first = putExtrusion(putSketch(current(base), source), withHoles, body);
  const both = putExtrusion(first, { ...feature, target: "islandPad", output: "islandBody",
    profile: all.find(r => !r.holes.length)!.ref }, { ...body, id: "islandBody", name: "Island" });
  let live = await regenerate(commit(base, "Both", both), engine);
  const island = live.scene.get("islandBody");
  const changed = { ...source, entities: source.entities.map(e => e.id === "h0" ? circle("h0", [10, 6], 5) : e) };
  live = await regenerate(commit(live.doc, "Hole", putSketch(both, changed)), engine);
  near(live.scene.get("out")!.volume, (6000 - Math.PI * (25 + 3 * 16)) * 20);
  assert.equal(live.scene.get("islandBody"), island);
  assert.deepEqual(calls, ["Base", "Island", "Base"]);
  const previous = live;
  for (const entities of [source.entities.slice(1), [...source.entities, circle("new", [50, 35], 2)],
    source.entities.map(e => e.id === "h0" ? circle("h0", [150, 6], 4) : e),
    source.entities.map(e => e.id === "h0" ? circle("h0", [4, 6], 4) : e)]) {
    await assert.rejects(async () => {
      const draft = { ...changed, constraints: [], entities };
      live = await regenerate(commit(live.doc, "Invalid", putSketch(both, draft)), engine);
    }, /Base/);
    assert.equal(live, previous);
    assert.equal(encode(live.doc), previous.text);
  }
  assert.equal((await engine.build(both)).get("islandBody"), island);
});

test("bounded cache, stale job rejection and ordered replay under repeated driving edits", async () => {
  const { engine } = harness();
  for (let i = 0; i < 105; i++) {
    const next = putSketch(project, resize(drawing, 100 + i));
    const result = (await engine.build(next)).get("out")!;
    near(result.volume, (100 + i) * 60 * 20);
    near(result.bounds.xmin, 0);
    assert.equal(k.shapeCount, 0);
  }
  assert.equal(engine.cacheSize, 96);
  let complete!: (solids: Solid[]) => void;
  let started!: () => void;
  const inFlight = new Promise<void>(resolve => { started = resolve; });
  const delayed = new Geometry({ analyze: async items => regions(items),
    build: () => new Promise(resolve => { complete = resolve; started(); }), dispose() {} });
  await delayed.analyze(drawing.entities);
  const old = delayed.build(project);
  await inFlight;
  await delayed.build(current(base));
  complete([]);
  await assert.rejects(old, /Cancelled/);
  assert.equal(delayed.cacheSize, 0);
});

test("luban/3 to luban/13 preserves constrained revisions, archived content and original storage on success or failure", () => {
  const a = commit(base, "Draw", putSketch(current(base), drawing));
  const doc = jump(commit(a, "Resize", putSketch(current(a), { ...resize(drawing, 150), archived: true })), a.index);
  const raw = JSON.stringify(legacyDocument(doc, 3));
  const slots = new Map([[constrainedKey, raw]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => { slots.set(key, value); } };
  const reader = new ProjectSlot();
  const migrated = reader.read(store)!;
  assert.equal(reader.legacy, true);
  assert.deepEqual(migrated, doc);
  reader.accept();
  reader.write(store, encode(migrated));
  assert.equal(slots.get(constrainedKey), raw);
  assert.equal(decode(slots.get(storageKey)!).format, "luban/13");
  const invalid = JSON.stringify(legacyDocument(commit(base, "Extrusion", project), 3));
  const failed = new ProjectSlot();
  assert.throws(() => failed.read({ ...store, getItem: key => key === constrainedKey ? invalid : null }));
  assert.equal(failed.raw, invalid);
  assert.equal(slots.get(constrainedKey), raw);
});

test("mixed native replay restores depth, direction, driven width, holes, names and visibility as atomic revisions", async () => {
  const other = { ...drawing, id: "disk", entities: [circle("disk", [200, 5], 8)], constraints: [] };
  const plateSource = { ...drawing, entities: plate(1) };
  const perforated = { ...feature, profile: regions(plateSource.entities)[0].ref };
  const assembly = addBody(putSketch(putSketch(current(base), other), plateSource),
    { ...body, id: "stock", shape: box(4, 6, 10), group: "Archive", visible: false });
  const first = putExtrusion(assembly, { ...feature, target: "rod", output: "shaft",
    inputs: ["sketch:disk"], profile: regions(other.entities)[0].ref }, { ...body, id: "shaft" });
  const placed: Part = { ...body, position: [10, 20, 30], rotation: [0, 0, 90] };
  const deep = { ...perforated, parameters: { ...feature.parameters, depth: 30 } };
  let doc = commit(base, "Prepare", first);
  const step = (name: string, p: typeof first) => { doc = commit(doc, name, p); };
  step("Create", putExtrusion(first, perforated, placed));
  step("Depth", putExtrusion(current(doc), deep, placed));
  step("Reverse", putExtrusion(current(doc), { ...deep, parameters: { ...deep.parameters, direction: "negative" } }, placed));
  const wide = resize(current(doc).sketches[1], 150);
  step("Width", putSketch(current(doc), wide));
  step("Hole", putSketch(current(doc), { ...wide, entities: [...wide.entities.slice(0, 4), circle("hole", [50, 30], 12)] }));
  step("Rename", replace(current(doc), { ...placed, name: "Panel" }));
  step("Hide", replace(current(doc), { ...placed, name: "Panel", visible: false }));
  const reopened = decode(encode(doc));
  assert.deepEqual(reopened, doc);
  const { engine } = harness();
  await engine.verifyHistory(reopened);
  for (const i of [8, 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7, 8]) {
    const revision = jump(reopened, i);
    const scene = (await regenerate(revision, engine)).scene;
    near(scene.get("shaft")!.volume, Math.PI * 64 * 20);
    assert.deepEqual(current(revision), doc.revisions[i].project);
    if (i === 1) { assert.ok(!scene.has("out")); continue; }
    const depth = i >= 3 ? 30 : 20, width = i >= 5 ? 150 : 100, radius = i >= 6 ? 12 : 15;
    const solid = scene.get("out")!;
    near(solid.volume, (width * 60 - Math.PI * radius ** 2) * depth);
    near(solid.bounds.zmin, i >= 4 ? -30 : 0);
  }
  const edited = putSketch(current(reopened), resize(current(reopened).sketches[1], 125));
  near((await engine.build(edited)).get("out")!.volume, (125 * 60 - 144 * Math.PI) * 30);
  const corrupt = structuredClone(reopened);
  ownerOf(corrupt.revisions[2].project.features, body.id)!.profile = feature.profile;
  await assert.rejects(engine.verifyHistory(decode(encode(corrupt))), /Revision 3: Base.*holes/);
  assert.equal(k.shapeCount, 0);
});
