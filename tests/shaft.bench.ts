import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { current, decode, encode, historyLimit, type Document } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { inspect, product, resize, shaft } from "./shaft.fixture";

const dir = resolve("Archive", "phase26a"), path = resolve(dir, `${product}.luban`);
const k = await OcctKernel.init(), builds: string[] = [], engine = evaluator(k, undefined, builds);
function report(label: string, times: number[]) {
  times.sort((a, b) => a - b);
  const n = times.length;
  console.log(label, n, "median ms", ((times[(n - 1) >> 1] + times[n >> 1]) / 2).toFixed(2),
    "p95 ms", times[Math.ceil(0.95 * n) - 1].toFixed(2));
}
const references = (d: Document) => current(d).features.map(f => f.kind === "finish" ? f.edges
  : "profile" in f ? [f.inputs, f.profile, "axis" in f.parameters && f.parameters.axis] : f.inputs);

try {
  const exporting = process.argv.includes("--export");
  const text = exporting ? encode(await shaft(engine)) : await readFile(path, "utf8");
  const open: number[] = [], edits: number[] = [], geometry: number[] = [], total: number[] = [];
  for (let i = 0; i < 5; i++) {
    const cold = evaluator(k);
    try {
      const start = performance.now(), doc = decode(text);
      await cold.verifyHistory(doc);
      const solid = (await regenerate(doc, cold)).scene.get("shaft")!;
      open.push(performance.now() - start);
      inspect(solid);
      if (!i) console.log(product, solid.volume, "mm³", solid.topology.face.length, "faces", solid.topology.edge.length, "edges");
    } finally { cold.dispose(); }
  }
  report("Reopen with full history, empty cache", open);
  const baseline = decode(text);
  let doc = baseline, peak = 0;
  const before = builds.length;
  for (let i = 1; i <= 100; i++) {
    const changes = { TotalLength: 150 + i / 10, LeftDiameter: 20 + (i % 7) / 10,
      MainDiameter: 35 + (i % 5) / 10, ShoulderRadius: 2 + (i % 4) / 10, GrooveWidth: 2 + (i % 3) / 10 };
    const start = performance.now();
    doc = resize(doc, changes);
    const middle = performance.now();
    const scene = await engine.build(current(doc));
    const end = performance.now();
    edits.push(middle - start); geometry.push(end - middle); total.push(end - start);
    const solid = scene.get("shaft")!;
    inspect(solid, changes);
    assert.deepEqual(references(doc), references(baseline));
    assert.deepEqual(current(doc).bindings, current(baseline).bindings);
    assert.equal((await engine.build(current(doc))).get("shaft"), solid);
    assert.equal(k.shapeCount, 0);
    peak = Math.max(peak, engine.cacheSize);
  }
  assert.equal(builds.length - before, 100);
  assert.equal(doc.revisions.length, historyLimit);
  assert.ok(peak <= 96);
  report("Parameter solve + revision validation", edits);
  report("Geometry", geometry);
  report("Combined", total);
  console.log("Cache peak", peak, "100 builds, 100 immediate hits; live handles", k.shapeCount);
  if (exporting) {
    await mkdir(dir, { recursive: true });
    await writeFile(path, text, { flag: "wx" });
    console.log("Saved", path, Buffer.byteLength(text), "bytes");
  }
} finally {
  engine.dispose();
  assert.equal(engine.cacheSize, 0);
  k[Symbol.dispose]();
}
