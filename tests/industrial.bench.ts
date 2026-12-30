// node --import tsx tests/industrial.bench.ts [--export]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { OcctKernel } from "occt-wasm";
import { bodySteps } from "../lib/features";
import { commit, current, decode, encode, historyLimit, jump, putFinish, type Document } from "../lib/model";
import { regions } from "../lib/regions";
import { solve } from "../lib/solver";
import { evaluator, finish } from "./finish.fixture";
import { change, industrial, nominal, product, type Sizes } from "./industrial.fixture";
import { invalid, reject, verify } from "./industrial.verify";

const results = new Map<string,number[]>();
function record(name:string,value:number) {
  if (!results.has(name)) results.set(name,[]);
  results.get(name)!.push(value);
}
const now = ()=>performance.now();
async function initialize() {
  const start = now(), k = await OcctKernel.init();
  record("WASM init",now()-start);
  return k;
}
for (let i=0;i<9;i++) (await initialize())[Symbol.dispose]();
const k = await initialize();

async function cold(raw:string,d:Sizes,label:string) {
  const cache = evaluator(k), fresh = evaluator(k);
  try {
    const start = now(), doc = decode(raw);
    await cache.verifyHistory(doc);
    const scene = await cache.build(current(doc));
    record(label+" reopen",now()-start);
    const t = now(), rebuilt = await fresh.build(current(doc));
    record(label+" full regeneration",now()-t);
    verify(doc,scene,d); verify(doc,rebuilt,d);
  } finally { cache.dispose(); fresh.dispose(); assert.equal(k.shapeCount,0); }
}

function edit(i:number):Partial<Sizes> {
  const cycle = Math.floor(i/10)+1;
  return [
    {ReducerLength:120+cycle*6}, {InletDiameter:40+cycle}, {OutletDiameter:20+cycle*.6},
    {RadialWallThickness:3+cycle*.1}, {InletHoleCount:cycle%2?12:8,OutletHoleCount:cycle%2?8:6},
    {InletFlangeThickness:10+cycle*.2,OutletFlangeThickness:8+cycle*.2},
    {InletBoltCircle:70+cycle*.6,OutletBoltCircle:50+cycle*.4},
    {HoleDiameter:6+cycle*.05}, {CounterboreDepth:4+cycle*.05,CounterboreDiameter:10+cycle*.1},
    {InletFlangeDiameter:100+cycle,OutletFlangeDiameter:76+cycle},
  ][i%10];
}

async function stress(base:Document) {
  const builds:string[] = [], time = {boolean:0,tessellation:0,topology:0};
  const engine = evaluator(k,time,builds);
  const original = current(base), sketch = original.sketches.find(s=>s.id==="ring")!;
  const refs = (doc:Document)=>current(doc).features.map(f=>[f.target,f.inputs,
    f.kind==="finish"?f.edges:f.kind==="hole"?f.faces:undefined]);
  let doc = base, d = {...nominal}, peak = 0, jobs = 0;
  try {
    await engine.build(original);
    for (let i=0;i<100;i++) {
      const patch = edit(i), count = builds.length;
      const topo = time.topology, mesh = time.tessellation;
      const start = now(), next = change(doc,patch), mid = now();
      const scene = await engine.build(current(next)), end = now();
      record("resolve + commit + history budget",mid-start);
      record("incremental rebuild",end-mid);
      record("mixed edit total",end-start);
      record("topology within rebuild",time.topology-topo);
      record("mesh within rebuild",time.tessellation-mesh);
      jobs += builds.length-count;
      d = {...d,...patch};
      verify(next,scene,d);
      assert.deepEqual(refs(next),refs(base));
      assert.deepEqual(current(next).bindings,original.bindings);
      const built = builds.length, t = now();
      await engine.build(current(next));
      record("warm rebuild",now()-t);
      assert.equal(builds.length,built);
      const back = now(), undo = jump(next,next.index-1);
      await engine.build(current(undo));
      const forward = now(), redo = jump(undo,undo.index+1);
      await engine.build(current(redo));
      record("warm redo",now()-forward); record("warm undo",forward-back);
      assert.deepEqual(current(undo),current(doc)); assert.deepEqual(redo,next);
      doc = next;
      const save = now(), payload = encode(doc);
      record("serialize",now()-save);
      assert.equal(decode(payload).index,doc.index);
      const rules = sketch.constraints.map(c=>c.id==="outside"?{...c,value:50+(i+1)/100}:c);
      const solveStart = now(), solved = solve(sketch.entities,rules), solvedAt = now();
      const loops = regions(solved.entities);
      record("solve changed section",solvedAt-solveStart);
      record("detect profile",now()-solvedAt);
      assert.equal(solved.dof,0); assert.equal(loops.length,1);
      if (i%5===4) await reject(engine,doc,invalid[Math.floor(i/5)%invalid.length]);
      assert.equal(k.shapeCount,0);
      peak = Math.max(peak,engine.cacheSize);
      assert.ok(peak<=96);
    }
    assert.equal(doc.revisions.length,historyLimit);
    const raw = encode(doc);
    console.log("100 changes, 20 rejected, jobs",jobs,"peak cache",peak,"final bytes",Buffer.byteLength(raw));
    for (let i=0;i<5;i++) await cold(raw,d,"32 snapshots");
    for (let i=1;i<=10;i++) {
      const size = 1+i/100, start = now();
      const candidate = commit(base,"Change rim",putFinish(original,{...finish(original,"rim"),size}));
      const scene = await engine.build(current(candidate));
      record("chamfer edit + regeneration",now()-start);
      verify(candidate,scene,nominal,size);
    }
  } finally {
    engine.dispose();
    assert.equal(engine.cacheSize,0); assert.equal(k.shapeCount,0);
  }
}

const engine = evaluator(k);
try {
  const base = await industrial(engine), p = current(base), raw = encode(base);
  const scene = await engine.build(p);
  verify(base,scene);
  console.log("File bytes",Buffer.byteLength(raw),"single snapshot",Buffer.byteLength(encode({...base,
    revisions:[base.revisions[base.index]],index:0})),"revisions",base.revisions.length,
  "steps",bodySteps(p.features).length,"features",p.features.length,"sketches",p.sketches.length,
  "bindings",p.bindings.length,"parameters",p.parameters.length);
  for (const [id,solid] of scene) console.log(id,solid.volume,solid.topology.face.length,"faces");
  for (let i=0;i<10;i++) await cold(raw,nominal,"baseline");
  if (process.argv.includes("--export")) {
    const file = `Archive/phase26f/${product}.luban`;
    await mkdir("Archive/phase26f",{recursive:true});
    await writeFile(file,raw,{flag:"wx"});
    assert.deepEqual(decode(await readFile(file,"utf8")),base);
    console.log(file);
  }
  await stress(base);
  for (const [name,a] of results) {
    a.sort((a,b)=>a-b);
    const n = a.length;
    console.log(name,n,"median/p95 ms",((a[(n-1)>>1]+a[n>>1])/2).toFixed(4),a[Math.ceil(.95*n)-1].toFixed(4));
  }
} finally { engine.dispose(); k[Symbol.dispose](); }
