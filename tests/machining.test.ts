import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { current, decode, encode, jump } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { change } from "./flange.fixture";
import { checkEnclosure, checkFlange, EnclosureV3, flangeV2 } from "./machining.fixture";
import { resize } from "./parametric-enclosure.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });

test("V3: one thickness offsets walls, corners, floor, patterned bosses and blind seats", async () => {
  const engine = evaluator(k);
  try {
    const base = decode(encode(await new EnclosureV3(engine).build()));
    await engine.verifyHistory(base);
    for (const WallThickness of [3,4,2.5]) {
      const doc = WallThickness === 3 ? base : resize(base,{ WallThickness });
      checkEnclosure(await engine.build(current(doc)), WallThickness);
    }
    await assert.rejects(engine.build(current(resize(base,{ WallThickness: 6 }))));
    checkEnclosure(await engine.build(current(base)));
  } finally { engine.dispose(); }
});

test("V2 flange: linked stepped holes regenerate, reject breakout and survive undo/reopen", async () => {
  const engine = evaluator(k);
  try {
    const base = await flangeV2(engine);
    const edits = { FlangeDiameter: 112, Thickness: 16, BoreDiameter: 25, BoltCircle: 84, HoleCount: 10 };
    const changed = change(base,edits), raw = encode(jump(changed,base.index));
    const reopened = decode(raw);
    await engine.verifyHistory(reopened);
    checkFlange((await engine.build(current(reopened))).get("flange")!);
    checkFlange((await engine.build(current(jump(reopened,changed.index)))).get("flange")!,edits);
    await assert.rejects(engine.build(current(change(base,{ BoltCircle: 96 }))), /clearance/);
    assert.equal(encode(reopened),raw);
    assert.throws(() => decode(raw.replace("hole:Bolt:recess","hole:Bolt:angle")));
    checkFlange((await engine.build(current(base))).get("flange")!);
  } finally { engine.dispose(); }
});
