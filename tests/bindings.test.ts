import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { affectedConsumers, consumers, linkedName } from "../lib/bindings";
import { layout, measureDimension } from "../lib/equations";
import { regenerate } from "../lib/geometry";
import { commit, commitParameters, current, decode, encode, jump, parameterKey, putSketch, storageKey } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { blank } from "../lib/sample";
import { featured } from "./combine.fixture";
import { driveWidth, evaluator, mixed } from "./finish.fixture";
import { legacyDocument } from "./legacy.fixture";
import { circle, polygon } from "./profiles.fixture";

const mm = (value: number) => ({ kind: "input", value, unit: "mm" } as const);
const length = (id: string, value: number | string) =>
  ({ id, name: id, dimension: "length" as const, definition: typeof value === "string" ? value : mm(value) });
const link = (target: string, parameter: string) => ({ target, parameter });
const empty = blank();
const disk = commit(empty, "Disk", putSketch(current(empty), {
  name: "Profile", id: "disk", plane: "XY", visible: true, archived: false, entities: [circle("c", [0, 0], 4)],
  constraints: [
    { version: 1, id: "r", type: "radius", refs: [{ entity: "c" }], value: 4, label: [0, 5] },
    { version: 1, id: "d", type: "diameter", refs: [{ entity: "c" }], value: null, label: [0, 8] },
  ],
}));
const radius = link("sketch:disk:r", "Radius");
const linked = commitParameters(disk, "Bind", { create: [length("Radius", "Diameter / 2"), length("Diameter", 10)] }, [radius]);

test("angle links solve directed radians, reject out-of-range changes and never infer links from a v9 autosave", () => {
  const angle = commit(empty, "Angle", putSketch(current(empty), {
    name: "Lines", id: "lines", plane: "XY", visible: true, archived: false,
    entities: polygon([[0, 0], [10, 0], [10, 10]]).slice(0, 2),
    constraints: [{ version: 1, id: "theta", type: "angle", refs: [{ entity: "p0" }, { entity: "p1" }],
      value: Math.PI / 2, label: [9, 1] }],
  }));
  const named = commitParameters(angle, "Angle input", { create: [
    { id: "a", name: "Slope", dimension: "angle", definition: "45 deg" },
  ] });
  const old = JSON.stringify(legacyDocument(named, 9));
  const map = new Map([[parameterKey, old]]);
  const store = { getItem: (key: string) => map.get(key) ?? null, setItem: (k: string, v: string) => map.set(k, v) };
  const slot = new ProjectSlot();
  assert.deepEqual(slot.read(store), named);
  const doc = commitParameters(named, "Slope", {}, [link("sketch:lines:theta", "a")]);
  const sketch = current(doc).sketches[0], c = sketch.constraints[0];
  assert.ok(c.type === "angle" && Math.abs(measureDimension(c, layout(sketch.entities)) - Math.PI / 4) < 1e-7);
  slot.accept();
  slot.write(store, encode(doc));
  assert.equal(map.get(parameterKey), old);
  assert.throws(() => commitParameters(doc, "Invalid", { edit: [{ id: "a", definition: "181deg" }] }), /180/);
  assert.equal(map.get(storageKey), encode(doc));
});

test("driving circle, rename, explicit unlink, history and numeric independence", () => {
  assert.deepEqual(affectedConsumers(current(linked), "Diameter"), ["Profile · radius 1"]);
  const next = commitParameters(linked, "Resize", { edit: [{ id: "Diameter", definition: mm(14) },
    { id: "Radius", name: "BoreRadius" }] });
  assert.equal(linkedName(current(next), radius.target), "BoreRadius");
  assert.equal(consumers(current(next))[0].value, 7);
  const unlinked = commitParameters(next, "Unlink", {}, []);
  const changed = commitParameters(unlinked, "Independent", { edit: [{ id: "Diameter", definition: mm(20) }] });
  const restored = decode(encode(jump(changed, next.index)));
  assert.deepEqual(current(restored), current(next));
  assert.deepEqual(jump(restored, changed.index), changed);
  assert.equal(consumers(current(changed))[0].value, 7);
  assert.equal(consumers(current(disk))[0].value, 4);
});

test("reject wrong dimensions, reference constraints, duplicate links, stale values and dangling inactive targets", () => {
  assert.throws(() => commitParameters(linked, "Remove", { remove: ["Radius"] }), /Missing/);
  assert.throws(() => commitParameters(linked, "Angle", { edit: [
    { id: "Radius", dimension: "angle", definition: "45 deg" },
  ] }), /expected length/);
  assert.throws(() => commitParameters(linked, "Negative", { edit: [{ id: "Diameter", definition: mm(-1) }] }), /positive/);
  const doc = jump(linked, 0);
  for (const bindings of [[radius, radius], [link("sketch:disk:d", "Radius")], [link("sketch:disk:r", "unknown")],
    [link("extrude:none", "Radius")], [link("sketch:disk:r", "Diameter")], [{ ...radius, code: "bad" }]]) {
    const revisions = doc.revisions.map((r, i) => i === linked.index ? { ...r, project: { ...r.project, bindings } } : r);
    assert.throws(() => decode(JSON.stringify({ ...doc, revisions })));
  }
});

test("one transaction solves both pad dimensions, updates extrusion, Join, Cut and diameter while preserving another body", async () => {
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const { pocket } = await featured(engine);
    const s = pocket.sketches.find(s => s.id === "bossSketch")!;
    const source = putSketch(driveWidth(pocket, 100), { ...s, constraints: [
      { version: 1, id: "dia", type: "diameter", refs: [{ entity: "disk" }], value: 20, label: [0, 10] },
    ] });
    const base = commit(empty, "Source", source);
    const original = await engine.build(source);
    const updated = commitParameters(base, "Size", { create: [
      length("Width", 120), length("Height", "Width / 2 + 5 mm"), length("Pad", 25),
      length("Join", 12), length("Pocket", 8), length("Boss", 22),
    ] }, [link("sketch:outline:width", "Width"), link("sketch:outline:depth", "Height"),
      link("extrude:base", "Pad"), link("modify:boss", "Join"), link("modify:pocket", "Pocket"),
      link("sketch:bossSketch:dia", "Boss")]);
    assert.equal(updated.index, base.index + 1);
    const { scene } = await regenerate(decode(encode(updated)), engine);
    assert.equal(scene.get("B"), original.get("B"));
    assert.ok(Math.abs(scene.get("A")!.volume - (120 * 65 * 25 + Math.PI * (121 * 12 - 25 * 8))) < 1e-5);
    assert.ok(affectedConsumers(current(updated), "Width").includes("boss"));
    assert.equal(k.shapeCount, 0);
  } finally { engine.dispose(); k[Symbol.dispose](); }
});

test("linked finish sizes regenerate, through extents stay nonnumeric, failed downstream geometry leaves prior solids intact", async () => {
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const doc = await mixed(engine);
    const changes = { create: [length("Round", 4), length("Lead", 1)] };
    assert.throws(() => commitParameters(doc, "Through", changes, [link("modify:drill", "Lead")]), /non-driving/);
    const next = commitParameters(doc, "Finish", changes, [link("finish:fillet", "Round"), link("finish:chamfer", "Lead")]);
    const accepted = await regenerate(next, engine);
    assert.notEqual(accepted.scene.get("A")!.volume, (await engine.build(current(doc))).get("A")!.volume);
    const bad = commitParameters(next, "Too large", { edit: [{ id: "Round", definition: mm(100) }] });
    await assert.rejects(regenerate(bad, engine));
    assert.equal(encode(next), accepted.text);
    assert.equal((await engine.build(current(next))).get("A"), accepted.scene.get("A"));
    assert.equal(k.shapeCount, 0);
  } finally { engine.dispose(); k[Symbol.dispose](); }
});
