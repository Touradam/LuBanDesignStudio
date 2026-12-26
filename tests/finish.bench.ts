import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { box, commit, cylinder, decode, encode, putFinish, replace } from "../lib/model";
import { blank } from "../lib/sample";
import { assembly, combine, part, plate } from "./combine.fixture";
import { apply, byRoles, evaluator, finish, mixed } from "./finish.fixture";

const k = await OcctKernel.init();
const counters = () => ({ total: 0, resolution: 0, finishing: 0, boolean: 0, transform: 0, tessellation: 0, topology: 0 });
const timing = counters(), warm = evaluator(k, timing);
async function measure(label: string, run: (i: number) => Promise<unknown>) {
  const trials: (typeof timing)[] = [];
  for (let i = 0; i < 13; i++) {
    Object.assign(timing, counters());
    const start = performance.now();
    await run(i);
    timing.total = performance.now() - start;
    if (i >= 2) trials.push({ ...timing });
    assert.equal(k.shapeCount, 0);
    assert.ok(warm.cacheSize <= 96);
  }
  console.log(label, (Object.keys(timing) as (keyof typeof timing)[]).map(key =>
    `${key}=${trials.map(t => t[key]).sort((a, b) => a - b)[5].toFixed(3)}`).join(" "));
}
try {
  const doc = blank(), stock = assembly(plate);
  const long = byRoles("Y-", "Z+");
  const one = await apply(warm, stock, "fillet", 5, long);
  const four = await apply(warm, stock, "fillet", 5, t => t.edge.filter(e => e.length === 20));
  const corner = await apply(warm, stock, "fillet", 3, t => t.vertex[0].edges.map(i => t.edge[i]));
  const chamfer = await apply(warm, stock, "chamfer", 2, long);
  const hole = combine(assembly(plate, part("B", cylinder(10, 40))), "subtract");
  const rim = await apply(warm, hole, "chamfer", 1, byRoles("Z+", "tool:pair:B:barrel"));
  const lip = await apply(warm, hole, "fillet", 1, byRoles("Z+", "tool:pair:B:barrel"));
  const blind = combine(assembly(plate, part("B", box(40, 20, 16), [0, 0, 10])), "subtract");
  const pocket = await apply(warm, blind, "fillet", 2, byRoles("tool:pair:B:Z-", "tool:pair:B:Y-"));
  const history = await mixed(warm), text = encode(history);
  for (const [label, p] of Object.entries({ one, four, corner, chamfer, rim, lip, pocket, chain: history.revisions.at(-1)!.project })) {
    const candidate = commit(doc, label, p);
    await measure(label, async () => {
      const fresh = evaluator(k, timing);
      try { await regenerate(candidate, fresh); } finally { fresh.dispose(); }
    });
  }
  await measure("radius", i => regenerate(commit(doc, "Radius",
    putFinish(one, { ...finish(one, "fillet"), size: 2 + i / 10 })), warm));
  await measure("width", i => regenerate(commit(doc, "Width", replace(one, { ...plate, shape: box(120 + i, 60, 20) })), warm));
  await measure("cached", () => regenerate(history, warm));
  await measure("open", async () => {
    const fresh = evaluator(k, timing), saved = decode(text);
    try {
      await fresh.verifyHistory(saved);
      await regenerate(saved, fresh);
    } finally { fresh.dispose(); }
  });
  for (const p of [stock, one, four]) {
    let d = doc;
    for (let i = 1; i <= 32; i++) {
      d = commit(d, "Snapshot", p);
      if (i === 1 || i === 32) console.log("features", p.features.length, "edits", i, "bytes", Buffer.byteLength(encode(d)));
    }
  }
  console.log("Mixed bytes", Buffer.byteLength(text), "cached solids", warm.cacheSize, "live handles", k.shapeCount);
} finally { warm.dispose(); k[Symbol.dispose](); }
