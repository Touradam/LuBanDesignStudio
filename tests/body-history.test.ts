import assert from "node:assert/strict";
import { test } from "node:test";
import { latestState, orderFeatures, type Modification } from "../lib/features";
import { addBody, box, current, projectSchema, putModification, putSketch, zero } from "../lib/model";
import { blank } from "../lib/sample";
import { circle } from "./profiles.fixture";

const stock = putSketch(addBody(current(blank()), { id: "plate", name: "Plate", group: "Bodies", visible: true,
  position: zero, rotation: zero, material: "Copper", shape: box(100, 60, 20) }),
{ id: "disk", name: "Disk", plane: "XY", visible: true, archived: false, constraints: [], entities: [circle("c", [0, 0], 5)] });
const boss: Modification = { kind: "modify", name: "Boss", operation: "join", target: "boss",
  inputs: ["sketch:disk", "body:plate"], body: "plate", profile: "circle:c",
  parameters: { depth: 15, direction: "positive", mode: "one-sided" } };
const joined = putModification(stock, boss);
const hole: Modification = { ...boss, name: "Hole", target: "hole", operation: "cut", inputs: ["sketch:disk", "modify:boss"] };

test("ordered modifications keep a single logical body, independent of revision history", () => {
  const p = putModification(joined, hole);
  assert.deepEqual(p.parts, stock.parts);
  assert.equal(latestState(p.features, "plate"), "modify:hole");
  assert.equal(p.sketches[0].visible, false);
  assert.deepEqual(putModification(p, { ...boss, name: "Pad" }).features.at(-1), hole);
  assert.throws(() => putModification(p, { ...hole, body: "other" }), /move/);
  assert.throws(() => putModification(joined, { ...hole, inputs: boss.inputs }), /predecessor/);
  assert.throws(() => putModification(stock, { ...boss, body: "missing" }), /target body/);
  assert.throws(() => putModification(stock, { ...boss, profile: "circle:missing" }), /profile/);
  assert.throws(() => projectSchema.parse({ ...p, features: [...stock.features, hole, boss] }), /predecessor/);
  assert.throws(() => orderFeatures([boss, { kind: "sketch", target: "disk", inputs: ["modify:boss"] }]), /Circular/);
});
