import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import type { SceneData } from "../lib/geometry";
import { current, decode, encode, historyLimit, putDatum, putSketch, type Document, type Project } from "../lib/model";
import { blank } from "../lib/sample";
import { frameOf } from "../lib/sketch";
import { datum, inspectPlate, inspectReducer, offsetPlate, reducer } from "./construction.fixture";
import { disk } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";
import { near, resizeForm } from "./forms.fixture";

const k = await OcctKernel.init();
function report(label:string,times:number[]) {
  times.sort((a,b) => a-b);
  const n = times.length;
  console.log(label,n,"median/p95 ms",((times[(n-1)>>1]+times[n>>1])/2).toFixed(4),
    times[Math.ceil(.95*n)-1].toFixed(4));
}

// Keep project validation outside the timer. Change the upstream reference
// before every evaluation, including the root of the nested offset chain.
async function references() {
  const engine = evaluator(k), root = current(blank()), depth = 32;
  const offset = (distance:number) => datum("base","Base",
    { type:"offset", plane:"plane:XY", distance, reverse:false });
  const plane = putDatum(root,offset(1));
  let chain = plane;
  for (let i=1;i<depth;i++) {
    chain = putDatum(chain,datum(`p${i}`,`Plane ${i}`,{
      type:"offset", plane:i===1 ? "datum:base" : `datum:p${i-1}`, distance:1, reverse:false,
    }));
  }
  const section = putSketch(plane,{ id:"section", name:"Section", plane:"Datum", datum:"base",
    visible:true, archived:false, ...disk([0,0],40) });
  const point = (x:number) => datum("center","Point",{ type:"xyz", x, y:10, z:0, reverse:false });
  const axis = putDatum(putDatum(root,point(0)),datum("axis","Axis",
    { type:"normal", plane:"plane:XY", point:"datum:center", reverse:false }));
  const points:number[] = [], axes:number[] = [], planes:number[] = [], deep:number[] = [], sketches:number[] = [];
  async function sample(p:Project,times:number[],i:number) {
    const start = performance.now(), scene = await engine.build(p);
    const sketch = p.sketches[0];
    const profile = sketch && { frame:frameOf(scene.basis(sketch)), regions:await engine.analyze(sketch.entities) };
    if (i) times.push(performance.now()-start);
    if (profile) {
      near(profile.frame.origin[2],i);
      near(profile.regions[0].area,400*Math.PI);
    }
    return scene.datums;
  }
  try {
    for (let i=0;i<=100;i++) {
      const pt = (await sample(putDatum(root,point(i)),points,i)).get("center");
      const line = (await sample(putDatum(axis,point(i)),axes,i)).get("axis");
      const base = (await sample(putDatum(plane,offset(i)),planes,i)).get("base");
      const last = (await sample(putDatum(chain,offset(i)),deep,i)).get(`p${depth-1}`);
      await sample(putDatum(section,offset(i)),sketches,i);
      assert.ok(pt?.kind==="point" && line?.kind==="axis" && base?.kind==="plane" && last?.kind==="plane");
      assert.deepEqual(pt.point,[i,10,0]); assert.deepEqual(line.point,pt.point);
      assert.deepEqual(line.direction,[0,0,1]);
      near(base.frame.origin[2],i); near(last.frame.origin[2],i+depth-1);
      assert.equal(engine.cacheSize,0); assert.equal(k.shapeCount,0);
    }
    report("Point",points); report("Point + normal axis",axes); report("Offset plane",planes);
    report(`${depth} chained planes`,deep); report("Plane + dependent sketch (cached profile)",sketches);
  } finally { engine.dispose(); }
}

type Example = {
  doc:Document;
  body:string;
  edit:(i:number) => Record<string,number>;
  inspect:(p:Project,scene:SceneData,edits:Record<string,number>) => void;
  invalid:Record<string,number>;
};
async function cold({ doc,body,inspect }:Example) {
  const raw = encode(doc), reopen = [], regen = [];
  for (let i=0;i<6;i++) {
    const history = evaluator(k), fresh = evaluator(k);
    try {
      const start = performance.now(), loaded = decode(raw);
      await history.verifyHistory(loaded);
      const scene = await history.build(current(loaded)), middle = performance.now();
      const rebuilt = await fresh.build(current(doc)), end = performance.now();
      if (i) { reopen.push(middle-start); regen.push(end-middle); }
      inspect(current(loaded),scene,{}); inspect(current(doc),rebuilt,{});
      if (!i) console.log(current(doc).name,Buffer.byteLength(raw),"bytes",scene.get(body)!.volume,"mm³");
    } finally { history.dispose(); fresh.dispose(); }
    assert.equal(k.shapeCount,0);
  }
  report("Cold history reopen",reopen); report("Cold solid regeneration",regen);
}

async function endurance({ doc,body,edit,inspect,invalid }:Example) {
  const jobs:string[] = [], engine = evaluator(k,undefined,jobs);
  const bindings = current(doc).bindings, edits = [], solids = [], combined = [];
  let peak = 0;
  try {
    for (let i=1;i<=100;i++) {
      const changes = edit(i), start = performance.now();
      doc = resizeForm(doc,changes);
      const middle = performance.now(), p = current(doc), scene = await engine.build(p), end = performance.now();
      edits.push(middle-start); solids.push(end-middle); combined.push(end-start);
      inspect(p,scene,changes);
      assert.deepEqual(p.bindings,bindings);
      assert.equal((await engine.build(p)).get(body),scene.get(body));
      assert.equal(k.shapeCount,0);
      peak = Math.max(peak,engine.cacheSize);
    }
    assert.equal(jobs.length,100); assert.equal(doc.revisions.length,historyLimit);
    assert.ok(peak>0 && peak<=96);
    report("Reference edit + history",edits); report(`${body} solid regeneration`,solids); report("Combined",combined);
    const accepted = await engine.build(current(doc)), raw = encode(doc);
    await assert.rejects(async () => engine.build(current(resizeForm(doc,invalid))),
      body==="reducer" ? /distinct|midplane/i : /entry|face|clearance/i);
    assert.equal(k.shapeCount,0); assert.equal(encode(doc),raw);
    assert.equal((await engine.build(current(doc))).get(body),accepted.get(body));
    const loaded = decode(raw);
    await engine.verifyHistory(loaded);
    inspect(current(loaded),await engine.build(current(loaded)),edit(100));
    const next = current(resizeForm(loaded,edit(101)));
    inspect(next,await engine.build(next),edit(101));
    assert.ok(engine.cacheSize<=96);
    console.log("Recovered after rejected edit; peak cache",peak,"history bytes",Buffer.byteLength(raw));
  } finally { engine.dispose(); assert.equal(engine.cacheSize,0); assert.equal(k.shapeCount,0); }
}

async function priorExamples() {
  const v2 = "phase25f/LuBan-Parametric-Enclosure-V2";
  for (const file of [v2,...["Compact","Tall","Wide"].map(v => `${v2}-${v}`),
    "phase25e-validation/LuBan-Electronic-Enclosure-V1","phase26a/LuBan-Drive-Shaft-V1",
    "phase26b/LuBan-Mounting-Flange-V1","phase26b/LuBan-Mounting-Plate-V1",
    "phase26c/LuBan-Mounting-Flange-V2","phase26c/LuBan-Electronic-Enclosure-V3",
    "phase26d/LuBan-Pipe-Elbow-V1","phase26d/LuBan-Transition-Duct-V1"]) {
    const engine = evaluator(k);
    try {
      const d = decode(await readFile(resolve("Archive",`${file}.luban`),"utf8"));
      await engine.verifyHistory(d);
      const scene = await engine.build(current(d));
      assert.ok(scene.size && [...scene.values()].every(s => s.volume>0));
      console.log(file,[...scene.values()].map(s => s.volume));
      assert.equal(k.shapeCount,0);
    } finally { engine.dispose(); }
  }
}

try {
  const engine = evaluator(k);
  let plate:Document;
  try { plate = await offsetPlate(engine); } finally { engine.dispose(); }
  const examples:Example[] = [
    { doc:reducer(), body:"reducer", edit:i => ({ Length:120+0.4*i }), invalid:{ Length:0 }, inspect:inspectReducer },
    { doc:plate, body:"plate", edit:i => ({ AxisX:20-i/4, AxisY:10-i/5 }), invalid:{ AxisY:32 },
      inspect:(_,scene,edits) => inspectPlate(scene,edits) },
  ];
  await references();
  for (const example of examples) {
    await cold(example);
    await endurance(example);
  }
  await priorExamples();
  assert.equal(k.shapeCount,0);
  if (process.argv.includes("--export")) {
    const archive = resolve("Archive","phase26e");
    await mkdir(archive,{ recursive:true });
    for (const { doc } of examples)
      await writeFile(resolve(archive,`${current(doc).name}.luban`),encode(doc),{ flag:"wx" });
  }
} finally { k[Symbol.dispose](); }
