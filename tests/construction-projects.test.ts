import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { commit, current, decode, encode, jump, putDatum } from "../lib/model";
import { datum, inspectPlate, inspectReducer, offsetPlate, reducer } from "./construction.fixture";
import { evaluator } from "./finish.fixture";
import { near, resizeForm } from "./forms.fixture";

let k:OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount,0));
after(() => k[Symbol.dispose]());

test("Reducer: the shared midplane and ruled sections follow length and diameter edits after reopening",async () => {
  const engine = evaluator(k);
  try {
    const doc = decode(encode(reducer())), p = current(doc);
    await engine.verifyHistory(doc);
    const original = await engine.build(p);
    inspectReducer(p,original);
    near(original.get("reducer")!.volume,28000*Math.PI);
    const longer = resizeForm(doc,{ Length:160 });
    const resized = await engine.build(current(longer));
    inspectReducer(current(longer),resized,{ Length:160 });
    near(resized.get("reducer")!.volume,28000*Math.PI*4/3);
    assert.deepEqual(current(longer).sketches,p.sketches);
    const changes = { InletDiameter:44, MiddleDiameter:36, OutletDiameter:18 };
    const edited = decode(encode(resizeForm(longer,changes)));
    await engine.verifyHistory(edited);
    inspectReducer(current(edited),await engine.build(current(edited)),{ Length:160,...changes });
    const restored = current(jump(edited,doc.index));
    assert.equal((await engine.build(restored)).get("reducer"),original.get("reducer"));
    await assert.rejects(async () => engine.build(current(resizeForm(doc,{ Length:0 }))),/distinct|midplane/i);
    inspectReducer(p,await engine.build(p));
  } finally { engine.dispose(); }
});

test("Offset plate: moving and reversing the axis keeps the seed and all five indexed copies on the bolt circle",async () => {
  const engine = evaluator(k);
  try {
    const doc = decode(encode(await offsetPlate(engine)));
    await engine.verifyHistory(doc);
    const original = await engine.build(current(doc));
    inspectPlate(original);
    near(original.get("plate")!.volume,192000-648*Math.PI);
    const move = { AxisX:-16, AxisY:-8 };
    const moved = resizeForm(doc,move), p = current(moved);
    const scene = await engine.build(p);
    inspectPlate(scene,move);
    assert.notEqual(scene.get("plate"),original.get("plate"));
    const axis = p.features.find(f => f.kind === "datum" && f.target === "axis");
    assert.ok(axis?.kind === "datum" && axis.spec.type === "normal");
    const reversed = commit(moved,"Reverse normal",putDatum(p,{ ...axis, inputs:[], spec:{ ...axis.spec, reverse:true } }));
    const sizes = { BoltCircle:60, HoleDiameter:8 };
    const reopened = decode(encode(resizeForm(reversed,sizes)));
    await engine.verifyHistory(reopened);
    inspectPlate(await engine.build(current(reversed)),move,true);
    inspectPlate(await engine.build(current(reopened)),{ ...move,...sizes },true);
    // The seed fits, but a repeated cutter runs off the upper edge.
    await assert.rejects(engine.build(current(resizeForm(moved,{ AxisY:32 }))),/entry|face|clearance/i);
    assert.equal((await engine.build(p)).get("plate"),scene.get("plate"));
  } finally { engine.dispose(); }
});

test("An axis through (20,10,0) and (20,10,100) drives all six mathematical hole locations",async()=>{
  const engine = evaluator(k);
  try {
    const doc = await offsetPlate(engine);
    const top = putDatum(current(doc),datum("second","Upper point",{type:"xyz",reverse:false,x:20,y:10,z:100}));
    const through = putDatum(top,datum("axis","Two-point axis",{
      type:"through",reverse:false,a:"datum:center",b:"datum:second",
    }));
    const restored = decode(encode(commit(doc,"Two-point axis",through)));
    await engine.verifyHistory(restored);
    const scene = await engine.build(current(restored));
    inspectPlate(scene);
    assert.deepEqual(scene.datums.get("axis"),{kind:"axis",point:[20,10,0],direction:[0,0,1]});
    const collapsed = putDatum(through,datum("second","Upper point",{type:"xyz",reverse:false,x:20,y:10,z:0}));
    await assert.rejects(engine.build(collapsed),/distinct/);
    inspectPlate(await engine.build(through));
  } finally { engine.dispose(); }
});
