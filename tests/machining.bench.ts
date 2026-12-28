import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { current, decode, encode, historyLimit, type Document } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { change } from "./flange.fixture";
import { checkEnclosure, checkFlange, EnclosureV3, flangeV2 } from "./machining.fixture";
import { resize } from "./parametric-enclosure.fixture";

const k = await OcctKernel.init(), builds: string[] = [], engine = evaluator(k,undefined,builds);
function report(label: string, times: number[]) {
  times.sort((a,b) => a-b);
  const n = times.length;
  console.log(label,n,"samples, median/p95 ms", ((times[(n-1)>>1]+times[n>>1])/2).toFixed(2),
    times[Math.ceil(0.95*n)-1].toFixed(2));
}
async function reopen(text: string, repeats: number) {
  const times = [];
  for (let i = 0; i < repeats; i++) {
    const cold = evaluator(k);
    try {
      const start = performance.now(), doc = decode(text);
      await cold.verifyHistory(doc);
      const scene = await cold.build(current(doc));
      times.push(performance.now()-start);
      if (repeats > 1) {
        if (scene.has("flange")) checkFlange(scene.get("flange")!);
        else checkEnclosure(scene);
      }
      assert.ok(scene.size && [...scene.values()].every(s => s.volume > 0));
      if (!i) console.log(current(doc).name,Buffer.byteLength(text),"bytes; volumes", [...scene.values()].map(s => s.volume));
      assert.equal(k.shapeCount,0);
    } finally { cold.dispose(); }
  }
  if (repeats > 1) report("Cold history reopen",times);
}
async function compare(doc: Document, legacy: boolean) {
  const p = current(doc), times = [];
  console.log(p.name,p.features.length,"features including",p.sketches.length,"sketches");
  await engine.build(p);
  for (let i = 1; i <= 10; i++) {
    const t = 3+i/10, candidate = resize(doc,legacy ? { WallThickness:t, FloorThickness:t } : { WallThickness:t });
    const start = performance.now(), scene = await engine.build(current(candidate));
    times.push(performance.now()-start);
    if (!legacy) checkEnclosure(scene,t);
    assert.equal(k.shapeCount,0);
  }
  report("Wall + floor regeneration",times);
}

try {
  const flange = await flangeV2(engine), enclosure = await new EnclosureV3(engine).build();
  for (const doc of [flange,enclosure]) {
    const text = encode(doc);
    await reopen(text,5);
    if (process.argv.includes("--export")) {
      const dir = resolve("Archive","phase26c");
      await mkdir(dir,{ recursive: true });
      await writeFile(resolve(dir,`${current(doc).name}.luban`),text,{ flag: "wx" });
    }
  }
  const edits = [], geometry = [], total = [];
  let doc = flange, peak = 0;
  const initial = builds.length;
  for (let i = 1; i <= 100; i++) {
    const changes = { FlangeDiameter: 100+i/10, Thickness: 12+i%6/10, HoleCount: 6+i%5, BoltCircle: 70+i%4 };
    const start = performance.now();
    doc = change(doc,changes);
    const middle = performance.now(), s = (await engine.build(current(doc))).get("flange")!, end = performance.now();
    edits.push(middle-start); geometry.push(end-middle); total.push(end-start);
    checkFlange(s,changes);
    assert.deepEqual(current(doc).bindings,current(flange).bindings);
    const seed = (d: Document) => current(d).features.find(f => f.kind === "hole");
    assert.deepEqual(seed(doc)?.faces,seed(flange)?.faces);
    assert.equal((await engine.build(current(doc))).get("flange"),s);
    assert.equal(k.shapeCount,0);
    peak = Math.max(peak,engine.cacheSize);
  }
  assert.equal(builds.length-initial,100);
  assert.equal(doc.revisions.length,historyLimit);
  assert.ok(peak <= 96);
  report("Parameter + history",edits); report("Regeneration",geometry); report("Combined",total);
  console.log("Peak cache",peak,"history bytes",Buffer.byteLength(encode(doc)));
  const accepted = await engine.build(current(doc));
  await assert.rejects(engine.build(current(change(doc,{ BoltCircle:140 }))));
  assert.equal((await engine.build(current(doc))).get("flange"),accepted.get("flange"));
  await reopen(encode(doc),1);
  await compare(enclosure,false);
  const v2 = "phase25f/LuBan-Parametric-Enclosure-V2";
  for (const id of [v2,...["Compact","Tall","Wide"].map(v => `${v2}-${v}`),
    "phase25e-validation/LuBan-Electronic-Enclosure-V1","phase26a/LuBan-Drive-Shaft-V1",
    "phase26b/LuBan-Mounting-Flange-V1","phase26b/LuBan-Mounting-Plate-V1"]) {
    const text = await readFile(resolve("Archive",`${id}.luban`),"utf8");
    await reopen(text,1);
    if (id === v2) await compare(decode(text),true);
  }
} finally {
  engine.dispose();
  assert.equal(engine.cacheSize,0);
  assert.equal(k.shapeCount,0);
  k[Symbol.dispose]();
}
