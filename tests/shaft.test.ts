import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { commitParameters, current, decode, encode, jump, type Document } from "../lib/model";
import { solve } from "../lib/solver";
import { evaluator } from "./finish.fixture";
import { inspect, near, resize, shaft, shaftBlank } from "./shaft.fixture";

const angle = (d: Document, degrees: number) => commitParameters(d, "Angle", {
  edit: [{ id: "Angle", definition: `${degrees} deg` }],
});

test("shaft: stations, diameters, groove, shoulder radii and bore regenerate through persistent edge selections", async () => {
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const d = await shaft(engine), opened = decode(encode(d));
    await engine.verifyHistory(opened);
    const p = current(opened);
    assert.equal(p.parts.length, 1);
    assert.equal(p.features.filter(f => f.kind === "revolve").length, 1);
    for (const changes of [{}, { TotalLength: 175 }, { LeftDiameter: 22 }, { MainDiameter: 39 }, { RightDiameter: 24 },
      { LeftLength: 35, RightLength: 25 }, { GrooveWidth: 3, GrooveDepth: 1.3, GrooveOffset: 8 },
      { ShoulderRadius: 1.5 }, { BoreDiameter: 7, EndChamfer: 0.8 }]) {
      const next = resize(opened, changes);
      const { scene } = await regenerate(next, engine);
      inspect(scene.get("shaft")!, changes);
      assert.deepEqual(current(next).bindings, p.bindings);
      for (const s of current(next).sketches) assert.equal(solve(s.entities, s.constraints).dof, 0);
      assert.equal(k.shapeCount, 0);
    }
    const redo = jump(opened, opened.index - 2);
    near((await engine.build(current(redo))).get("shaft")!.volume, (await engine.build(p)).get("shaft")!.turns![0].before);
    inspect((await engine.build(current(jump(redo, opened.index)))).get("shaft")!);
  } finally { engine.dispose(); k[Symbol.dispose](); }
});

test("shaft: partial angle is valid before finishing; losing circular references rolls back cleanly", async () => {
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const partial = await regenerate(angle(shaftBlank(), 90), engine);
    near(partial.scene.get("shaft")!.volume, Math.PI * (30 * 100 + 90 * 17.5 ** 2 + 30 * 12.5 ** 2) / 4);
    const complete = await shaft(engine), before = await regenerate(complete, engine);
    await assert.rejects(regenerate(angle(complete, 180), engine), /Missing edge/);
    await assert.rejects(regenerate(resize(complete, { GrooveOffset: 200 }), engine), /misses/);
    assert.equal(encode(complete), before.text);
    assert.equal((await engine.build(current(complete))).get("shaft"), before.scene.get("shaft"));
    assert.equal(k.shapeCount, 0);
  } finally { engine.dispose(); k[Symbol.dispose](); }
});
