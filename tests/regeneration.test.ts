import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { execute } from "../lib/commands";
import { ownerOf, type ExtrudeFeature } from "../lib/features";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter, type Solid } from "../lib/kernel";
import { commit, current, encode, putExtrusion, putSketch, replace, type Part } from "../lib/model";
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
  const delayed = new Geometry({ analyze: async items => regions(items),
    build: () => new Promise(resolve => { complete = resolve; }), dispose() {} });
  await delayed.analyze(drawing.entities);
  const old = delayed.build(project);
  await Promise.resolve();
  await delayed.build(current(base));
  complete([]);
  await assert.rejects(old, /Cancelled/);
  assert.equal(delayed.cacheSize, 0);
});
