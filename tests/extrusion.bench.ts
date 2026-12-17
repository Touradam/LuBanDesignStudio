import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { withFace } from "../lib/face";
import { Geometry } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { current, putExtrusion, putSketch, zero } from "../lib/model";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import type { Entity, Sketch } from "../lib/sketch";
import { settle } from "../lib/sketch-transaction";
import { cap, circle, plate } from "./profiles.fixture";

const k = await OcctKernel.init();
const cad = adapter(k);
const parameters = { depth: 20, direction: "positive", mode: "one-sided" } as const;
const samples: [string, Entity[]][] = [["rectangle", plate()], ["circle", [circle("disk", [0, 0], 25)]],
  ["mixed", cap], ["four", plate(4)], ["25", plate(25)]];
const median = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)].toFixed(3);
try {
  let project = current(blank());
  console.log("Median ms: regions / validated face / raw sweep / mesh / full adapter");
  for (const [id, entities] of samples) {
    const runs: number[][] = [];
    for (let i = -3; i < 15; i++) {
      const start = performance.now();
      const region = regions(entities)[0];
      const face = performance.now();
      const stages = withFace(k, "XY", region, 0, handle => {
        const sweep = performance.now();
        const solid = k.extrude(handle, 0, 0, parameters.depth);
        const mesh = performance.now();
        k.tessellate(solid, { linearDeflection: 0.06, angularDeflection: 0.22 });
        return [face - start, sweep - face, mesh - sweep, performance.now() - mesh];
      });
      const before = performance.now();
      cad.build({ kind: "Prism", region, parameters, plane: "XY" });
      if (i >= 0) runs.push([...stages, performance.now() - before]);
      assert.equal(k.shapeCount, 0);
    }
    console.log(id, runs[0].map((_, i) => median(runs.map(row => row[i]))).join(" / "));
    const source: Sketch = { id, name: id, plane: "XY", visible: true, archived: false, entities,
      constraints: id === "rectangle" ? [...automatic("rectangle", entities, [0, 0]),
        { id: "width", version: 1, type: "length", refs: [{ entity: "e0" }], value: 100, label: [50, -5] }] : [] };
    project = putExtrusion(putSketch(project, source), { kind: "extrude", target: id, output: id,
      inputs: [`sketch:${id}`], profile: regions(entities)[0].ref, parameters },
    { id, name: id, group: "Bodies", visible: true, shape: { kind: "Extrusion" },
      position: zero, rotation: zero, material: "Copper" });
  }
  let builds = 0;
  const engine = new Geometry({ analyze: async items => regions(items), dispose() {},
    build: async jobs => jobs.map(job => { builds++; return cad.build(job.recipe); }) });
  const start = performance.now();
  await engine.build(project);
  console.log("Five independent, empty cache ms", (performance.now() - start).toFixed(3));
  const repeated: number[] = [], hits: number[] = [];
  for (let i = 1; i <= 105; i++) {
    const begin = performance.now();
    const source = project.sketches[0];
    const sketch = settle({ sketch: { ...source, constraints: source.constraints.map(c =>
      c.id === "width" ? { ...c, value: 100 + i } : c) } }).sketch;
    project = putSketch(project, sketch);
    const scene = await engine.build(project);
    repeated.push(performance.now() - begin);
    assert.ok(Math.abs(scene.get("rectangle")!.volume - (100 + i) * 1200) < 1e-6);
    const hit = performance.now();
    await engine.build(project);
    hits.push(performance.now() - hit);
    assert.equal(k.shapeCount, 0);
  }
  assert.equal(builds, 110);
  assert.equal(engine.cacheSize, 96);
  console.log("Driven edit / warm replay median ms", median(repeated), median(hits),
    "builds", builds, "cached", engine.cacheSize, "live handles", k.shapeCount);
  engine.dispose();
} finally { k[Symbol.dispose](); }
