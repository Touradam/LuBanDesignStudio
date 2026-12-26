import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { regenerate, type Geometry } from "../lib/geometry";
import { commitParameters, current, decode, encode, jump, type Document } from "../lib/model";
import { Enclosure } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";
import { bindEnclosure, examine, resize, variants } from "./parametric-enclosure.fixture";

let k: OcctKernel, engine: Geometry, baseline: Document;
before(async () => {
  k = await OcctKernel.init();
  engine = evaluator(k);
  const source = (await Enclosure.build(engine)).doc;
  baseline = bindEnclosure(source);
  assert.notEqual(source.projectId, baseline.projectId);
  assert.deepEqual(current(source).features, current(baseline).features);
  examine(baseline, await engine.build(current(baseline)));
});
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => { engine.dispose(); k[Symbol.dispose](); });

for (const [name, inputs] of Object.entries({
  A: { EnclosureWidth: 140 }, B: { BaseHeight: 42 }, C: { ExternalRadius: 6 }, D: { WallThickness: 4 },
  E: { MountingHoleDiameter: 3.5 }, ...variants,
})) test(`V2 ${name}: solve links, rebuild B-reps and validate independent measurements`, async () => {
  const changed = resize(baseline, inputs);
  assert.equal(changed.index, baseline.index + 1);
  const doc = decode(encode(changed));
  const { scene } = await regenerate(doc, engine);
  examine(doc, scene, inputs);
  const original = current(baseline), next = current(doc);
  assert.deepEqual(next.bindings, original.bindings);
  assert.deepEqual(next.features.map(f => f.kind === "finish" ? f.edges : f.inputs),
    original.features.map(f => f.kind === "finish" ? f.edges : f.inputs));
  assert.deepEqual(next.sketches.map(s => s.plane === "UV" && s.support),
    original.sketches.map(s => s.plane === "UV" && s.support));
  const undo = jump(doc, baseline.index);
  assert.deepEqual(current(undo), original);
  assert.deepEqual(jump(undo, doc.index), changed);
});

test("V2 F: impossible radii and floors, missing references and cycles never reach publication", async () => {
  const accepted = await regenerate(baseline, engine);
  let saved = accepted.text;
  async function publish(candidate: () => Document) {
    saved = (await regenerate(candidate(), engine)).text;
  }
  await assert.rejects(publish(() => resize(baseline, { ExternalRadius: 2 })), /fillet radius/);
  await assert.rejects(publish(() => resize(baseline, { FloorThickness: 40 })), /cut depth/);
  await assert.rejects(publish(() => resize(baseline, { FloorThickness: -2 })), /Supporting face/);
  await assert.rejects(publish(() => resize(baseline, { ExternalRadius: 70 })));
  await assert.rejects(publish(() => commitParameters(baseline, "Missing", {}, [
    { target: "extrude:basePad", parameter: "gone" },
  ])), /Missing/);
  await assert.rejects(publish(() => commitParameters(baseline, "Cycle", { edit: [
    { id: "id_EnclosureWidth", definition: "CavityWidth" },
  ] })), /Circular/);
  assert.equal(saved, accepted.text);
  assert.deepEqual(decode(saved), baseline);
  examine(baseline, await engine.build(current(baseline)));
});
