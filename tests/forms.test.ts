import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { current, decode, encode } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { duct, elbow, inspectDuct, inspectPipe, resizeForm } from "./forms.fixture";

let k:OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount,0); k[Symbol.dispose](); });
test("Editable elbow: annular caps, tangent connections and linked spans survive native reopening",async () => {
  const engine = evaluator(k);
  try {
    const doc = decode(encode(elbow()));
    await engine.verifyHistory(doc);
    const base = (await engine.build(current(doc))).get("elbow")!;
    inspectPipe(base);
    const changes = { Outside:32, Wall:4, BendRadius:72, Inlet:50, Outlet:45 };
    inspectPipe((await engine.build(current(resizeForm(doc,changes)))).get("elbow")!,changes);
    await assert.rejects(engine.build(current(resizeForm(doc,{ BendRadius:12 }))));
    assert.equal((await engine.build(current(doc))).get("elbow"),base);
  } finally { engine.dispose(); }
});
test("Editable duct: both lofts follow the offset and the inlet and outlet remain open",async () => {
  const engine = evaluator(k);
  try {
    const doc = decode(encode(duct()));
    await engine.verifyHistory(doc);
    inspectDuct((await engine.build(current(doc))).get("duct")!);
    inspectDuct((await engine.build(current(resizeForm(doc,{ Length:140 })))).get("duct")!,140);
  } finally { engine.dispose(); }
});
