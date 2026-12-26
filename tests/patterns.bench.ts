import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { current, decode, encode, historyLimit } from "../lib/model";
import { change, flange, inspect, mountingPlate, near } from "./flange.fixture";
import { evaluator } from "./finish.fixture";

const dir = resolve("Archive", "phase26b");
const k = await OcctKernel.init(), builds: string[] = [], engine = evaluator(k, undefined, builds);
function report(label: string, times: number[]) {
  times.sort((a, b) => a - b);
  const n = times.length;
  console.log(label, n, "samples, median/p95 ms", ((times[(n-1)>>1] + times[n>>1])/2).toFixed(2),
    times[Math.ceil(0.95*n)-1].toFixed(2));
}
try {
  const base = await flange(engine);
  for (const doc of [base, mountingPlate()]) {
    const text = encode(doc), times = [];
    for (let i = 0; i < 5; i++) {
      const cold = evaluator(k);
      try {
        const start = performance.now(), reopened = decode(text);
        await cold.verifyHistory(reopened);
        const scene = await cold.build(current(reopened));
        times.push(performance.now()-start);
        if (scene.has("flange")) inspect(scene.get("flange")!);
        else near(scene.get("plate")!.volume, 76800-720*Math.PI);
        assert.equal(k.shapeCount, 0);
      } finally { cold.dispose(); }
    }
    report(`${current(doc).name} reopen`, times);
    console.log("Native bytes", Buffer.byteLength(text));
    if (process.argv.includes("--export")) {
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(dir, `${current(doc).name}.luban`), text, { flag: "wx" });
    }
  }
  const edits = [], geometry = [], total = [];
  let doc = base, peak = 0;
  const initial = builds.length;
  for (let i = 1; i <= 100; i++) {
    const changes = { FlangeDiameter: 100+i/10, Thickness: 12+(i%6)/10, HoleCount: 6+i%5, BoltCircle: 70+i%4 };
    const start = performance.now();
    doc = change(doc, changes);
    const middle = performance.now(), s = (await engine.build(current(doc))).get("flange")!, end = performance.now();
    edits.push(middle-start); geometry.push(end-middle); total.push(end-start);
    inspect(s, changes);
    assert.deepEqual(current(doc).bindings, current(base).bindings);
    assert.deepEqual(current(doc).features, current(change(base, { HoleCount: changes.HoleCount })).features);
    assert.equal((await engine.build(current(doc))).get("flange"), s);
    assert.equal(k.shapeCount, 0);
    peak = Math.max(peak, engine.cacheSize);
  }
  assert.equal(builds.length-initial, 100);
  assert.equal(doc.revisions.length, historyLimit);
  assert.ok(peak <= 96);
  report("Parameter + history", edits); report("Regeneration", geometry); report("Combined", total);
  console.log("100 builds and hits, peak cache entries", peak, "history bytes", Buffer.byteLength(encode(doc)));
  const accepted = await engine.build(current(doc));
  await assert.rejects(engine.build(current(change(doc, { BoltCircle: 140 }))));
  assert.equal((await engine.build(current(doc))).get("flange"), accepted.get("flange"));
  assert.equal(k.shapeCount, 0);
  for (const n of [4,8,16,32,48,64]) {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const changes = { HoleCount: n, HoleDiameter: n > 32 ? 2 : 6, Thickness: 12+i/100 };
      const candidate = change(base, changes), start = performance.now();
      const solid = (await engine.build(current(candidate))).get("flange")!;
      times.push(performance.now()-start);
      inspect(solid, changes);
      assert.equal(k.shapeCount, 0);
    }
    report(`Instances ${n}`, times);
  }
} finally {
  engine.dispose();
  assert.equal(engine.cacheSize, 0);
  console.log("Disposed cache", engine.cacheSize, "kernel handles", k.shapeCount);
  k[Symbol.dispose]();
}
