import assert from "node:assert/strict";
import { test } from "node:test";
import { displayed, latestState, stepLimit } from "../lib/features";
import { projectSchema, putCombine } from "../lib/model";
import { assembly, block, combine, pair, plate } from "./combine.fixture";

const p = assembly(plate, block, { ...block, id: "C" });
const first = pair(p, "subtract");
const result = putCombine(p, first);

test("Combine binds two prior states, preserves tool identity and separates visibility requests", () => {
  assert.deepEqual(result.parts, p.parts);
  assert.equal(latestState(result.features, "A"), "combine:pair");
  assert.equal(latestState(result.features, "B"), "body:B");
  assert.ok(!displayed(result.features, block));
  const kept = putCombine(result, { ...first, keepTool: true });
  assert.ok(displayed(kept.features, block));
  assert.ok(!displayed(kept.features, { ...block, visible: false }));
  const shared = combine(kept, "union", "C", "B", "second");
  assert.ok(!displayed(shared.features, block));
  const later = combine(shared, "intersect", "B", "A", "third");
  assert.deepEqual(later.features.at(-1)?.inputs, ["body:B", "combine:pair"]);
  assert.deepEqual(later.features.at(-3)?.inputs, ["body:A", "body:B"]);
});

test("reject same-body, wrong-owner, forward, duplicate, cyclic and over-budget states", () => {
  assert.throws(() => combine(p, "union", "A", "A"), /itself/);
  assert.throws(() => putCombine(p, { ...first, tool: "absent" }), /missing/);
  assert.throws(() => putCombine(p, { ...first, tool: "C" }), /historical/);
  assert.throws(() => putCombine(p, { ...first, body: "absent" }), /missing/);
  const check = (...steps: unknown[]) => projectSchema.parse({ ...p, features: [...p.features, ...steps] });
  assert.throws(() => check(first, first), /Duplicate/);
  assert.throws(() => check({ ...first, inputs: ["body:A", "combine:pair"] }), /Circular/);
  const forward = { ...first, inputs: ["body:A", "combine:reverse"] };
  assert.throws(() => check(forward, pair(result, "subtract", "B", "A", "reverse")), /Circular/);
  assert.throws(() => check(forward, pair(p, "union", "B", "C", "reverse")), /order/);
  assert.throws(() => check({ ...first, inputs: ["body:A", "combine:missing"] }), /Missing/);
  let chain = p;
  for (let i = 0; i < stepLimit; ++i) chain = combine(chain, "subtract", "A", "B", `step${i}`);
  assert.throws(() => combine(chain, "union"), /32/);
});
