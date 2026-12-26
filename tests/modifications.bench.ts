import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { latestState, type Modification } from "../lib/features";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { addBody, box, commit, current, decode, encode, jump, putModification, putSketch, replace, zero,
  type Part, type Project } from "../lib/model";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { resolveSupport } from "../lib/support";
import { circle, polygon } from "./profiles.fixture";

const k = await OcctKernel.init();
const timing = { boolean: 0, tessellation: 0, topology: 0, geometry: 0, builds: 0 };
const kernel = adapter(k, undefined, timing);
const create = () => new Geometry({ analyze: async entities => regions(entities), dispose() {},
  build: async jobs => jobs.map(job => {
    const start = performance.now();
    const result = kernel.build(job.recipe);
    timing.geometry += performance.now() - start;
    timing.builds++;
    assert.equal(k.shapeCount, 0);
    return result;
  }) });
const engine = create();
const part: Part = { id: "plate", name: "Plate", group: "Bodies", visible: true, shape: box(100, 60, 20),
  position: zero, rotation: zero, material: "Copper" };
const doc = blank(), stock = addBody(current(doc), part);
async function append(p: Project, operation: "join" | "cut", role: string, radius: number, x = 0, y = 0) {
  const scene = await engine.build(p);
  const t = scene.get("plate")!.topology;
  const ref = captureReference(p, "plate", t, t.face.find(f => f.role === role)!);
  const { support } = resolveSupport(p, scene, ref, scene.attachments);
  const id = `s${p.sketches.length}`;
  const entities = radius ? [circle("c", [x, y], radius)] : polygon([[-20, -10], [20, -10], [20, 10], [-20, 10]]);
  const feature = { kind: "modify" as const, target: id, body: "plate", name: id,
    inputs: [`sketch:${id}`, latestState(p.features, "plate")] as [string, string], profile: regions(entities)[0].ref };
  const step: Modification = operation === "join"
    ? { ...feature, operation, parameters: { mode: "one-sided", direction: "positive", depth: 15 } }
    : { ...feature, operation, parameters: radius ? { mode: "through", direction: "negative" }
      : { mode: "one-sided", direction: "negative", depth: 8 } };
  return putModification(putSketch(p, { id, name: id, plane: "UV", support, entities,
    constraints: [], archived: false, visible: false }), step);
}
async function measure(name: string, run: (i: number) => Promise<unknown>) {
  const samples: (typeof timing & { total: number })[] = [];
  for (let i = 0; i < 13; ++i) {
    Object.assign(timing, { geometry: 0, boolean: 0, topology: 0, tessellation: 0, builds: 0 });
    const start = performance.now();
    await run(i);
    if (i >= 2) samples.push({ ...timing, total: performance.now() - start });
    assert.ok(engine.cacheSize <= 96 && k.shapeCount === 0);
  }
  const metrics = Object.keys(samples[0]) as (keyof typeof samples[number])[];
  console.log(name, metrics.map(key => `${key}=${samples.map(s => s[key]).sort((a, b) => a - b)[5].toFixed(3)}`).join(" "));
}
try {
  const boss = await append(stock, "join", "Z+", 10);
  const pocket = await append(stock, "cut", "Z+", 0);
  const hole = await append(stock, "cut", "Z+", 5);
  const chain = await append(boss, "cut", "op:s0:end", 4);
  let four = stock;
  for (const x of [-30, 30]) for (const y of [-15, 15]) four = await append(four, "cut", "Z+", 3, x, y);
  for (const [name, p] of Object.entries({ boss, pocket, hole, four, chain })) {
    const candidate = commit(doc, name, p);
    await measure(name, () => regenerate(candidate, create()));
  }
  const history = commit(commit(commit(doc, "Base", stock), "Boss", boss), "Drill", chain);
  const raw = encode(history);
  await measure("parent", i => regenerate(commit(history, "Resize", replace(chain,
    { ...part, shape: box(100, 60, 21 + i) })), engine));
  await measure("undo+redo", async () => {
    await regenerate(jump(history, 2), engine);
    await regenerate(jump(history, 3), engine);
  });
  await measure("load", async () => {
    const fresh = create(), decoded = decode(raw);
    await fresh.verifyHistory(decoded);
    await regenerate(decoded, fresh);
  });
  console.log("cache entries", engine.cacheSize, "live handles", k.shapeCount);
} finally { k[Symbol.dispose](); }
