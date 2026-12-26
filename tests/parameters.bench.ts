// node --import tsx tests/parameters.bench.ts
import assert from "node:assert/strict";
import { commitParameters, current, decode, encode } from "../lib/model";
import { preview } from "../lib/parameters/edit";
import { evaluate, graph } from "../lib/parameters/graph";
import { parse, tokenize } from "../lib/parameters/parser";
import { indexNames, limits } from "../lib/parameters/schema";
import { blank } from "../lib/sample";

function measure(fn: () => unknown) {
  const samples: number[] = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    fn();
    if (i >= 10) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return [((samples[24] + samples[25]) / 2).toFixed(4), samples[47].toFixed(4)].join("/");
}

const input = (value: number) => ({ kind: "input", value, unit: "mm" } as const);
const field = (i: number) => ({ id: `p${i}`, name: `P${i}`, dimension: "length" as const });
console.log(process.version, process.platform, process.arch, "median/p95 ms, 10 warmups + 50 samples");
for (const count of [10, 100, 500]) {
  const formulas = Array.from({ length: count - 2 }, (_, i) => `P0 - ${i + 1} * P1`);
  const create = [{ ...field(0), definition: input(120) }, { ...field(1), definition: input(0.1) },
    ...formulas.map((definition, i) => ({ ...field(i + 2), definition }))];
  const source = blank();
  const doc = commitParameters(source, "Benchmark", { create });
  const list = current(doc).parameters, names = indexNames(list), plan = graph(list);
  const edits = { edit: [{ id: "p0", definition: input(140) }] };
  const chain = preview([], { create: Array.from({ length: count }, (_, i) => ({
    ...field(i), definition: i % limits.depth ? `P${i - 1} + 1 mm` : input(1),
  })) });
  const raw = encode(doc);
  const empty = encode({ ...doc, revisions: [doc.revisions[0], { ...doc.revisions[1], project: current(source) }] });
  assert.deepEqual(decode(raw), doc);
  assert.equal(chain.value(`p${count - 1}`, "length"), (count - 1) % limits.depth + 1);
  assert.equal(preview(list, edits).value("p2", "length"), 139.9);
  console.log(JSON.stringify({
    count, references: plan.references, chainReferences: chain.references, chainDepth: Math.min(count, limits.depth),
    addedBytes: Buffer.byteLength(raw) - Buffer.byteLength(empty),
    parse: measure(() => formulas.map(text => parse(tokenize(text, names)))),
    graph: measure(() => graph(list)), full: measure(() => evaluate([...list])),
    edit: measure(() => preview(list, edits)), commit: measure(() => commitParameters(doc, "Width", edits)),
    chain: measure(chain.resolve), shared: measure(plan.resolve),
    encode: measure(() => encode(doc)), decode: measure(() => decode(raw)),
    processPeakRSSKiB: process.resourceUsage().maxRSS,
  }));
}
