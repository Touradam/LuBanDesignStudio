import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { commit, current, decode, encode, putFinish } from "../lib/model";
import { evaluator, finish } from "./finish.fixture";
import { Enclosure, height } from "./enclosure.fixture";

const now = () => performance.now();
const init = now(), k = await OcctKernel.init();
console.log("Node OCCT init ms", (now() - init).toFixed(2));
const counters = () => ({ boolean: 0, finishing: 0, resolution: 0, topology: 0, tessellation: 0, transform: 0 });
const timing = counters(), jobs: string[] = [], engine = evaluator(k, timing, jobs);
function stats(name: string, times: number[]) {
  times.sort((a, b) => a - b);
  const n = times.length;
  console.log(name, "n", n, "median ms", ((times[(n - 1) >> 1] + times[n >> 1]) / 2).toFixed(2),
    n >= 20 ? `p95 ${times[Math.ceil(n * 0.95) - 1].toFixed(2)}` : "");
}

try {
  const model = await Enclosure.build(engine), raw = encode(model.doc);
  const scene = await engine.build(model.project), initial = scene.get("base")!;
  const program = scene.programs.get("finish:lead")!;
  const cold: number[] = [], reopen: number[] = [], kernel: number[] = [], cached: number[] = [], save: number[] = [];
  for (let i = 0; i < 5; i++) {
    const fresh = evaluator(k);
    const start = now();
    await fresh.build(model.project);
    cold.push(now() - start);
    fresh.dispose();
    const load = evaluator(k), before = now(), doc = decode(raw);
    await load.verifyHistory(doc);
    await regenerate(doc, load);
    reopen.push(now() - before);
    load.dispose();
    const run = now();
    const solid = adapter(k).build(program);
    kernel.push(now() - run);
    assert.equal(solid.volume, initial.volume);
    assert.equal(k.shapeCount, 0);
  }
  jobs.length = 0;
  for (let i = 0; i < 20; i++) {
    const start = now();
    encode(model.doc);
    const middle = now();
    await engine.build(model.project);
    cached.push(now() - middle); save.push(middle - start);
  }
  assert.equal(jobs.length, 0);
  stats("Cold scene", cold); stats("Fresh open + historical verification", reopen);
  stats("Base adapter incl mesh and topology", kernel); stats("Cached scene", cached); stats("Encode", save);
  const times: number[] = [], parts: ReturnType<typeof counters>[] = [];
  let doc = model.doc, peak = 0;
  const original = finish(model.project, "baseRound");
  for (let i = 1; i <= 100; i++) {
    if (i % 20 === 0) await assert.rejects(engine.build(height(current(doc), "base", 28)), /Supporting face/);
    const r = 5 + i / 100;
    const next = putFinish(current(doc), { ...original, size: r });
    Object.assign(timing, counters());
    const start = now();
    const accepted = await regenerate(commit(doc, "Radius edit", next), engine);
    times.push(now() - start); parts.push({ ...timing });
    doc = accepted.doc;
    const base = accepted.scene.get("base")!;
    const expected = initial.volume - 32 * (4 - Math.PI) * (r ** 2 - 25);
    assert.ok(Math.abs(base.volume - expected) <= Math.abs(expected) * 1e-9);
    assert.equal(base.topology.face.filter(f => f.type === "cylinder" && Math.abs(f.radius! - r) < 1e-7).length, 4);
    assert.equal(base.topology.face.filter(f => f.type === "cone").length, 4);
    assert.deepEqual(base.finishes!.map(f => f.affected), [4, 4, 4]);
    assert.equal(accepted.scene.attachments.size, 17);
    assert.equal(accepted.scene.get("lid")!.volume, scene.get("lid")!.volume);
    assert.deepEqual(finish(current(doc), "baseRound").edges, original.edges);
    assert.equal(k.shapeCount, 0);
    peak = Math.max(peak, engine.cacheSize);
    assert.ok(peak <= 96);
  }
  stats("Radius edit + rolling commit + validation + encode + build", times);
  for (const key of Object.keys(timing) as (keyof typeof timing)[]) stats(key, parts.map(t => t[key]));
  console.log("Peak cache entries", peak, "adapter builds", jobs.length, "rolling file bytes", Buffer.byteLength(encode(doc)));
  const stale = engine.preview(program), latest = engine.preview(program);
  await assert.rejects(stale, /Cancelled/);
  assert.equal((await latest).volume, initial.volume);
  const restored = await engine.build(model.project);
  assert.equal(restored.get("base")!.volume, initial.volume);
  assert.equal(k.shapeCount, 0);
  console.log("Stale preview rejected; original volume restored; live handles", k.shapeCount);
} finally { engine.dispose(); k[Symbol.dispose](); }
