import assert from "node:assert/strict";
import { test } from "node:test";
import { orderFeatures, featureId, type Feature } from "../lib/features";
import { regenerate } from "../lib/geometry";
import { bodyParameters, commit, current, decode, encode, jump, legacyKey, putSketch, storageKey } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { sample } from "../lib/sample";
import type { Sketch } from "../lib/sketch";

const doc = sample();
const legacy = { format: "luban/1", index: 2, revisions: doc.revisions.map(({ label, project: { name, parts } }) =>
  ({ label, project: { name, parts } })) };
const sketch: Sketch = { id: "s", name: "Mount", plane: "XZ", visible: true, archived: false, constraints: [], entities: [
  { kind: "circle", center: [1, 2], radius: 15, id: "e", construction: false },
] };

test("v1 migration preserves every revision, component, placement, label and redo cursor", () => {
  const migrated = decode(JSON.stringify(legacy));
  assert.equal(migrated.index, 2);
  assert.equal(migrated.format, "luban/10");
  for (const [i, step] of migrated.revisions.entries()) {
    assert.deepEqual(step, doc.revisions[i]);
  }
  assert.deepEqual(decode(encode(migrated)), migrated);
  assert.throws(() => decode('{"format":"luban/11"}'), /Unsupported project version/);
  assert.throws(() => decode(JSON.stringify({ ...legacy, unrecognized: 1 })));
});

test("editable sketch references and parameters survive native round trips and undo", () => {
  const next = commit(doc, "Sketch", putSketch(current(doc), sketch));
  const loaded = decode(encode(next));
  assert.deepEqual(current(loaded).sketches, [sketch]);
  assert.deepEqual(current(loaded).features.at(-1)?.inputs, ["plane:XZ"]);
  assert.deepEqual(current(jump(loaded, doc.index)), current(doc));
  assert.equal(bodyParameters(current(next).parts[0])[0].id, "body:base/width");
  assert.throws(() => putSketch(current(next), { ...sketch, plane: "XY" }), /plane reference/);
  assert.throws(() => putSketch(current(next), { ...sketch, entities: [...sketch.entities, ...sketch.entities] }));
});
test("regeneration order is stable; cycles, missing and duplicate references are rejected", () => {
  const a: Feature = { kind: "body", target: "a", inputs: ["body:b"] };
  const b: Feature = { kind: "body", target: "b", inputs: [] };
  assert.deepEqual(orderFeatures([a, b]).map(featureId), ["body:b", "body:a"]);
  assert.throws(() => orderFeatures([a]), /Missing/);
  assert.throws(() => orderFeatures([a, { ...b, inputs: ["body:a"] }]), /Circular/);
  assert.throws(() => orderFeatures([b, b]), /Duplicate/);
  assert.throws(() => commit(doc, "Bad", { ...current(doc), features: [] }));
  const project = structuredClone(current(doc));
  project.features.find(f => f.kind === "body")!.inputs.push("plane:XY");
  assert.throws(() => commit(doc, "Bad dependency", project), /primitive body/);
});

test("a failed kernel transaction cannot promote a candidate", async () => {
  let live = doc;
  const candidate = commit(doc, "Edit", putSketch(current(doc), sketch));
  await assert.rejects(async () => {
    live = (await regenerate(candidate, { build: async () => { throw Error("Invalid B-rep"); } })).doc;
  }, /Invalid B-rep/);
  assert.deepEqual(live, doc);
});
test("preserve the legacy slot, rejected bytes and concurrent edits", () => {
  const old = JSON.stringify(legacy);
  const entries = new Map([[legacyKey, old]]);
  const store = { getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, v: string) => entries.set(k, v) };
  const slot = new ProjectSlot();
  const migrated = slot.read(store)!;
  slot.accept();
  slot.write(store, encode(migrated));
  assert.equal(entries.get(legacyKey), old);
  entries.set(storageKey, "broken bytes");
  assert.throws(() => slot.write(store, encode(doc)), /changed/);
  const recovery = new ProjectSlot();
  assert.throws(() => recovery.read(store));
  assert.throws(() => recovery.write({ ...store, setItem: () => { throw Error("Full"); } }, encode(doc)));
  assert.equal(entries.get(storageKey), "broken bytes");
  recovery.write(store, encode(doc));
  assert.ok([...entries].some(([k, v]) => k.startsWith("luban:recovery:") && v === "broken bytes"));
});
