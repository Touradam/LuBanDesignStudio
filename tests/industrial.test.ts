import assert from "node:assert/strict";
import { after, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { current, decode, encode, jump } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { change, industrial, nominal, type Sizes } from "./industrial.fixture";
import { invalid, reject, verify } from "./industrial.verify";

const k = await OcctKernel.init(), engine = evaluator(k);
const base = await industrial(engine);
after(()=>{engine.dispose(); assert.equal(k.shapeCount,0); k[Symbol.dispose]();});

test("industrial reducer: three separate mating solids and cold native history",async()=>{
  const opened = decode(encode(base)), fresh = evaluator(k);
  try {
    assert.deepEqual(opened,base);
    await fresh.verifyHistory(opened);
    verify(opened,await fresh.build(current(opened)));
  } finally { fresh.dispose(); }
});

const edits:Partial<Sizes>[] = [
  {ReducerLength:180},{InletDiameter:50},{OutletDiameter:26},{RadialWallThickness:4},
  {InletHoleCount:12},{OutletHoleCount:8},{InletFlangeThickness:14,OutletFlangeThickness:10},
  {InletBoltCircle:76,OutletBoltCircle:54},
];
for (const patch of [...edits,Object.assign({},...edits)]) {
  test(`industrial reducer: regenerate ${Object.keys(patch).join(", ")}`,async()=>{
    const next = change(base,patch);
    verify(next,await engine.build(current(next)),{...nominal,...patch});
    assert.deepEqual(current(next).bindings,current(base).bindings);
    assert.deepEqual(current(next).features.map(f=>[f.target,f.inputs]),current(base).features.map(f=>[f.target,f.inputs]));
    const undo = jump(next,next.index-1);
    assert.deepEqual(current(undo),current(base));
    assert.deepEqual(jump(undo,undo.index+1),next);
    assert.equal(k.shapeCount,0);
  });
}
for (const t of invalid) test(`industrial reducer: reject ${t.label}`,()=>reject(engine,base,t));
