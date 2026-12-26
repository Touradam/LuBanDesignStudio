import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { box, commit, cylinder, decode, encode, replace } from "../lib/model";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { assembly, block, combine, featured, part, plate } from "./combine.fixture";

const k = await OcctKernel.init();
const counters = () => ({ total: 0, kernel: 0, transform: 0, boolean: 0, tessellation: 0, topology: 0, builds: 0, steps: 0 });
const timing = counters();
const kernel = adapter(k, undefined, timing);
function create() {
  return new Geometry({ analyze: async e => regions(e), dispose() {},
    build: async jobs => jobs.map(({ recipe }) => {
      const start = performance.now();
      const result = kernel.build(recipe);
      timing.kernel += performance.now() - start;
      timing.builds++;
      if (recipe.kind === "Chain") timing.steps += recipe.steps.length;
      assert.equal(k.shapeCount, 0);
      return result;
    }) });
}
async function measure(label: string, run: (i: number) => Promise<unknown>) {
  const trials: (typeof timing)[] = [];
  for (let i = 0; i < 13; i++) {
    Object.assign(timing, counters());
    const start = performance.now();
    await run(i);
    timing.total = performance.now() - start;
    if (i >= 2) trials.push({ ...timing });
  }
  const keys = Object.keys(timing) as (keyof typeof timing)[];
  console.log(label, keys.map(key =>
    `${key}=${trials.map(t => t[key]).sort((a, b) => a - b)[5].toFixed(3)}`).join(" "));
}
try {
  const doc = blank();
  const boxes = assembly(plate, block);
  const drill = part("B", cylinder(10, 40));
  const hole = combine(assembly(plate, drill), "subtract");
  const tilted = combine(assembly(plate, part("B", box(20, 10, 40), undefined, [0, 0, 45])), "subtract");
  const history = await featured(create());
  const start = assembly(plate, block, part("C", cylinder(8, 40)), part("D", cylinder(6, 40), [-30, 0, 0]));
  const three = combine(combine(combine(start, "union"), "subtract", "A", "C", "hole"), "subtract", "A", "D", "slot");
  const base = assembly(plate, drill, part("C", box(90, 50, 20)), part("D", cylinder(2, 60), [5, 0, 0]));
  const tool = combine(base, "subtract", "B", "D", "notch");
  const shared = combine(combine(tool, "subtract", "A", "B", "first"), "subtract", "C", "B", "second");
  const diamond = combine(shared, "intersect", "A", "C", "last");
  for (const [name, p] of Object.entries({ union: combine(boxes, "union"), subtract: combine(boxes, "subtract"),
    intersect: combine(boxes, "intersect"), hole, tilted, featured: history.result, three, diamond })) {
    const candidate = commit(doc, name, p);
    await measure(name, () => regenerate(candidate, create()));
  }
  const warm = create();
  await measure("edit", i => regenerate(commit(doc, "Edit", replace(hole,
    { ...drill, shape: cylinder(10 + i, 40) })), warm));
  const saved = Object.entries(history).reduce((d, [label, p]) => commit(d, label, p), doc);
  const text = encode(saved);
  await measure("cached", () => regenerate(saved, warm));
  await measure("open", async () => {
    const engine = create(), restored = decode(text);
    await engine.verifyHistory(restored);
    await regenerate(restored, engine);
  });
  console.log("Warm cache", warm.cacheSize, "live handles", k.shapeCount);
} finally { k[Symbol.dispose](); }
