import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { current, decode, encode, historyLimit, type Document } from "../lib/model";
import { evaluator } from "./finish.fixture";
import { bindEnclosure, examine, productV2, resize, variants } from "./parametric-enclosure.fixture";

const dir = resolve("Archive", "phase25f");
const path = resolve(dir, `${productV2}.luban`);
const source = resolve("Archive", "phase25e-validation", "LuBan-Electronic-Enclosure-V1.luban");
const k = await OcctKernel.init(), engine = evaluator(k);
const now = () => performance.now();
function stats(label: string, samples: number[]) {
  samples.sort((a, b) => a - b);
  const n = samples.length;
  console.log(label, n, "median ms", ((samples[(n-1) >> 1] + samples[n >> 1]) / 2).toFixed(2),
    "p95 ms", samples[Math.ceil(n * .95) - 1].toFixed(2));
}
async function exportModels() {
  const original = await readFile(source, "utf8");
  const baseline = bindEnclosure(decode(original));
  const checked = new Map<string, string>();
  for (const [name, edits] of Object.entries({ "": {}, ...variants })) {
    const doc = name ? resize(baseline, edits, name) : baseline;
    const raw = encode(doc), opened = decode(raw);
    assert.deepEqual(opened, doc);
    await engine.verifyHistory(opened);
    const result = examine(opened, (await regenerate(opened, engine)).scene, edits);
    assert.equal(k.shapeCount, 0);
    console.log(name || "Baseline", result, Buffer.byteLength(raw), "bytes");
    checked.set(name ? `${productV2}-${name}` : productV2, raw);
  }
  await mkdir(dir, { recursive: true });
  for (const [name, raw] of checked) await writeFile(resolve(dir, `${name}.luban`), raw, { flag: "wx" });
  assert.equal(await readFile(source, "utf8"), original);
  console.log("Saved", path);
}
async function stress() {
  const raw = await readFile(path, "utf8"), opening: number[] = [];
  for (let i = 0; i < 5; i++) {
    const cold = evaluator(k);
    try {
      const start = now(), loaded = decode(raw);
      await cold.verifyHistory(loaded);
      const { scene } = await regenerate(loaded, cold);
      opening.push(now() - start);
      examine(loaded, scene);
    } finally { cold.dispose(); }
  }
  stats("Open + history verification (fresh cache)", opening);
  const commits: number[] = [], builds: number[] = [], total: number[] = [];
  const original = decode(raw);
  let doc: Document = original, peak = 0;
  const references = (d: Document) => current(d).features.map(f => f.kind === "finish" ? f.edges : f.inputs);
  await engine.build(current(doc));
  for (let i = 1; i <= 100; i++) {
    const inputs = { ExternalRadius: 5 + i / 100 };
    const start = now(), next = resize(doc, inputs, `Radius ${i}`), middle = now();
    const accepted = await regenerate(next, engine);
    const end = now();
    commits.push(middle - start); builds.push(end - middle); total.push(end - start);
    doc = accepted.doc;
    examine(doc, accepted.scene, inputs);
    assert.deepEqual(current(doc).bindings, current(original).bindings);
    assert.deepEqual(references(doc), references(original));
    assert.equal(k.shapeCount, 0);
    peak = Math.max(peak, engine.cacheSize);
    if (i % 20 === 0) {
      await assert.rejects(regenerate(resize(doc, { FloorThickness: -1 }), engine));
      assert.equal(encode(doc), accepted.text);
      assert.equal(k.shapeCount, 0);
      console.log("Verified", i, "successive edits and failed floor recovery");
    }
  }
  assert.equal(doc.revisions.length, historyLimit);
  assert.ok(peak <= 96);
  assert.deepEqual(decode(encode(doc)), doc);
  stats("Resolve + solve + candidate validation", commits);
  stats("Regenerate including encode", builds);
  stats("Total edit", total);
  console.log("Retained snapshots", doc.revisions.length, "bytes", Buffer.byteLength(encode(doc)), "peak cached solids", peak);
}
try {
  if (process.argv.includes("--stress")) await stress();
  else await exportModels();
} finally {
  engine.dispose();
  assert.equal(engine.cacheSize, 0);
  assert.equal(k.shapeCount, 0);
  k[Symbol.dispose]();
}
