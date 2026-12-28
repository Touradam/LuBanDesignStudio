import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { loft, type Loft } from "../lib/loft";
import { current, decode, encode, historyLimit, type Document } from "../lib/model";
import type { PathSweep } from "../lib/path-sweep";
import { regions } from "../lib/regions";
import { frames } from "../lib/sketch";
import { evaluator } from "./finish.fixture";
import { duct, elbow, inspectDuct, inspectPipe, near, resizeForm } from "./forms.fixture";
import { circle } from "./profiles.fixture";

const k = await OcctKernel.init(), kernel = adapter(k);
const archive = resolve("Archive","phase26d");
function report(label:string,times:number[]) {
  times.sort((a,b) => a-b);
  const n = times.length;
  console.log(label,n,"median/p95 ms",((times[(n-1)>>1]+times[n>>1])/2).toFixed(2),times[Math.ceil(.95*n)-1].toFixed(2));
}
function series(label:string,build:()=>number,expected:number) {
  const times = [];
  for (let i=0;i<11;i++) {
    const start = performance.now(), value = build();
    if (i) times.push(performance.now()-start);
    near(value,expected);
    assert.equal(k.shapeCount,0);
  }
  report(label,times);
}
const disk = (r:number) => regions([circle("c",[0,0],r)])[0];
const straight:PathSweep = { kind:"Sweep",plane:"XY",region:disk(5),pathPlane:"XZ",reverse:false,
  orientation:"normal",path:[{ id:"leg",kind:"line",a:[0,0],b:[0,100],construction:false }] };
const curved:PathSweep = { ...straight,path:[{ id:"bend",kind:"arc",a:[0,0],b:[40,40],
  through:[40-40*Math.SQRT1_2,40*Math.SQRT1_2],construction:false }] };
const section = (z:number,r:number):Loft["sections"][number] => ({
  plane:{ ...frames.XY,origin:[0,0,z] },region:disk(r),seam:0,
});

function measureInset(outer:Loft,inner:Loft) {
  const mark = k.checkpoint();
  try {
    const sides = (recipe:Loft) => k.getSubShapes(loft(k,recipe).handle,"face").filter(f => k.surfaceType(f)!=="plane");
    const a = sides(outer), b = sides(inner), samples:number[] = [];
    const min = Math.min(...a.flatMap(f => b.map(g => k.distanceBetween(f,g))));
    assert.ok(min>0);
    for (const f of a) {
      const { uMin,uMax,vMin,vMax } = k.uvBounds(f);
      for (const u of [.1,.25,.5,.75,.9]) for (const v of [.1,.5,.9]) {
        const p = k.pointOnSurface(f,uMin+u*(uMax-uMin),vMin+v*(vMax-vMin));
        const point = k.makeVertex(p.x,p.y,p.z);
        samples.push(Math.min(...b.map(g => k.distanceBetween(g,point))));
      }
    }
    console.log("Duct side minimum and",samples.length,"outer-to-inner distance samples (mm)",min,Math.min(...samples),Math.max(...samples));
  } finally { k.releaseSince(mark); }
}

async function full(doc:Document) {
  const raw = encode(doc), name = current(doc).name, reopen = [], regen = [];
  for (let i=0;i<6;i++) {
    const cold = evaluator(k), replay = evaluator(k);
    try {
      const t = performance.now(), loaded = decode(raw);
      await cold.verifyHistory(loaded);
      const scene = await cold.build(current(loaded)), a = performance.now();
      const fresh = await replay.build(current(doc)), b = performance.now();
      if (i) { reopen.push(a-t); regen.push(b-a); }
      for (const result of [scene,fresh]) {
        if (result.has("elbow")) inspectPipe(result.get("elbow")!);
        else inspectDuct(result.get("duct")!);
      }
      if (!i) {
        console.log(name,Buffer.byteLength(raw),"bytes", [...scene.values()][0].volume,"mm³");
        const chain = scene.programs.get("form:opening");
        if (chain?.kind==="Chain" && chain.base.kind==="Loft") {
          const cut = chain.steps[0];
          assert.ok("form" in cut && cut.form.kind==="Loft");
          measureInset(chain.base,cut.form);
        }
      }
    } finally { cold.dispose(); replay.dispose(); }
    assert.equal(k.shapeCount,0);
  }
  report("Cold history reopen",reopen); report("Cold regeneration",regen);
  if (process.argv.includes("--export")) {
    await mkdir(archive,{ recursive:true });
    await writeFile(resolve(archive,`${name}.luban`),raw,{ flag:"wx" });
  }
}
async function endurance(base:Document) {
  const builds:string[] = [], engine = evaluator(k,undefined,builds);
  let doc = base, peak = 0;
  const edits = [], regen = [], total = [];
  try {
    for (let i=1;i<=100;i++) {
      const changes = { BendRadius:60+i/10,Inlet:40+i%8,Outlet:40+i%5,Wall:3+(i%3)/10,Outside:30+i%4 };
      const start = performance.now();
      doc = resizeForm(doc,changes);
      const mid = performance.now(), solid = (await engine.build(current(doc))).get("elbow")!, end = performance.now();
      edits.push(mid-start); regen.push(end-mid); total.push(end-start);
      inspectPipe(solid,changes);
      assert.deepEqual(current(doc).features,current(base).features);
      assert.deepEqual(current(doc).bindings,current(base).bindings);
      assert.equal((await engine.build(current(doc))).get("elbow"),solid);
      assert.equal(k.shapeCount,0);
      peak = Math.max(peak,engine.cacheSize);
    }
    assert.equal(builds.length,100); assert.equal(doc.revisions.length,historyLimit);
    assert.ok(peak<=96);
    report("Parameter + history",edits); report("Multi-segment elbow",regen); report("Combined",total);
    const accepted = await engine.build(current(doc)), raw = encode(doc);
    await assert.rejects(engine.build(current(resizeForm(doc,{ BendRadius:10 }))));
    assert.equal((await engine.build(current(doc))).get("elbow"),accepted.get("elbow"));
    assert.equal(encode(doc),raw);
    console.log("Peak cache",peak,"history bytes",Buffer.byteLength(raw));
    await engine.verifyHistory(decode(raw));
  } finally { engine.dispose(); assert.equal(engine.cacheSize,0); }
}
async function priorExamples() {
  const v2 = "phase25f/LuBan-Parametric-Enclosure-V2";
  for (const file of [v2,...["Compact","Tall","Wide"].map(v => `${v2}-${v}`),
    "phase25e-validation/LuBan-Electronic-Enclosure-V1","phase26a/LuBan-Drive-Shaft-V1",
    "phase26b/LuBan-Mounting-Flange-V1","phase26b/LuBan-Mounting-Plate-V1",
    "phase26c/LuBan-Mounting-Flange-V2","phase26c/LuBan-Electronic-Enclosure-V3"]) {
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
  await full(elbow()); await full(duct());
  series("Straight sweep",()=>kernel.build(straight).volume,2500*Math.PI);
  series("Quarter arc",()=>kernel.build(curved).volume,500*Math.PI**2);
  const ends = [section(0,10),section(50,10)];
  for (const ruled of [true,false]) {
    const type = ruled ? "Ruled" : "Smooth";
    series(`${type} two`,()=>kernel.build({ kind:"Loft",sections:ends,ruled }).volume,5000*Math.PI);
    const sections = [ends[0],section(25,16),ends[1]];
    // Interpolating quadratic r(z) = 16 - 6 ((z-25)/25)².
    series(`${type} three`,()=>kernel.build({ kind:"Loft",sections,ruled }).volume,
      (ruled ? 8600 : 50*(256-64+36/5))*Math.PI);
  }
  await endurance(elbow());
  await priorExamples();
  assert.equal(k.shapeCount,0);
} finally { k[Symbol.dispose](); }
