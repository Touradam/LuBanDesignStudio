import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { latestState } from "../lib/features";
import { addBody, box, commit, current, decode, encode, putModification, putPattern, putSketch } from "../lib/model";
import { blank } from "../lib/sample";
import { assembly, part } from "./combine.fixture";
import { evaluator } from "./finish.fixture";
import { near } from "./forms.fixture";
import { circle } from "./profiles.fixture";

test("capacity: 64 patterned instances plus 16 independent bodies survive native replay",async()=>{
  const item = (i:number)=>part(`stock${i}`,box(10,10,10),[0,20*i,0]);
  const seed = assembly(item(0));
  const array = (count:number)=>putPattern(seed,{kind:"pattern",name:"Stock",target:"array",
    seed:"stock0",operation:"copies",inputs:[],spec:{kind:"linear",axis:"X",reverse:false,count,spacing:20}});
  assert.throws(()=>array(65),/64/);
  let p = array(64);
  for (let i=1;i<=16;i++) p = addBody(p,item(i));
  const doc = decode(encode(commit(blank(),"80 bodies",p)));
  assert.throws(()=>commit(doc,"81st body",addBody(p,item(17))),/80/);
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const scene = await engine.build(current(doc));
    assert.equal(scene.size,80);
    for (const solid of scene.values()) near(solid.volume,1000);
  } finally { engine.dispose(); assert.equal(k.shapeCount,0); k[Symbol.dispose](); }
});

test("capacity: 32 sketches, cuts and snapshots regenerate together",async()=>{
  let doc = commit(blank(),"Stock",assembly(part("bar",box(330,20,10))));
  const sketch = (i:number)=>({id:`s${i}`,name:`Drill ${i}`,plane:"XY" as const,offset:5,
    entities:[circle("disk",[10*i-155,0],2)],constraints:[],visible:false,archived:false});
  for (let i=0;i<32;i++) {
    const p = putSketch(current(doc),sketch(i));
    doc = commit(doc,`Drill ${i}`,putModification(p,{kind:"modify",name:`Hole ${i}`,target:`cut${i}`,
      body:"bar",inputs:[`sketch:s${i}`,latestState(p.features,"bar")],operation:"cut",profile:"circle:disk",
      parameters:{mode:"through",direction:"negative"}}));
  }
  assert.equal(doc.revisions.length,32);
  assert.equal(doc.revisions[0].label,"Drill 0");
  assert.throws(()=>putSketch(current(doc),sketch(32)),/32/);
  const raw = encode(doc), opened = decode(raw);
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    const bar = (await engine.build(current(opened))).get("bar")!;
    near(bar.volume,330*20*10-32*Math.PI*4*10);
    assert.equal(bar.topology.face.filter(f=>f.type==="cylinder").length,32);
  } finally { engine.dispose(); assert.equal(k.shapeCount,0); k[Symbol.dispose](); }
});
