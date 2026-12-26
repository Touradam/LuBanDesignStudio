import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { Geometry } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { commit, current, decode, encode, putExtrusion, putSketch, replace, zero, type Project } from "../lib/model";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { boundaryPaths, resolveSupport } from "../lib/support";
import { circle, plate } from "./profiles.fixture";

const k = await OcctKernel.init();
const make = () => new Geometry({ analyze: async items => regions(items), dispose() {},
  build: async jobs => jobs.map(job => adapter(k).build(job.recipe)) });
const engine = make();
const doc = blank();
function pad(p: Project, source: string, id: string, depth: number) {
  return putExtrusion(p, { kind: "extrude", target: id, inputs: [`sketch:${source}`], output: id,
    profile: regions(p.sketches.find(s => s.id === source)!.entities)[0].ref,
    parameters: { depth, mode: "one-sided", direction: "positive" } },
  { id, name: id, shape: { kind: "Extrusion" }, group: "Bodies", visible: true, material: "ABS", position: zero, rotation: zero });
}
async function time(label: string, task: (i: number) => unknown, repeat = 1) {
  const samples: number[] = [];
  for (let i = 0; i < 18; ++i) {
    const start = performance.now();
    for (let j = 0; j < repeat; ++j) await task(i);
    if (i >= 3) samples.push((performance.now() - start) / repeat);
    assert.equal(k.shapeCount, 0);
    assert.ok(engine.cacheSize <= 96);
  }
  console.log(label, "median ms", samples.sort((a, b) => a - b)[7].toFixed(4));
}
try {
  const source = putSketch(current(doc), { name: "Source", id: "s", plane: "XY", visible: true,
    archived: false, constraints: [], entities: plate(25) });
  const parent = pad(source, "s", "plate", 20);
  const scene = await engine.build(parent), solid = scene.get("plate")!;
  const t = solid.topology;
  const ref = captureReference(parent, "plate", t, t.face.find(f => f.role === "end")!)!;
  const resolve = () => resolveSupport(parent, scene, ref, scene.attachments);
  const a = resolve();
  await time("Resolve + body/world frames", resolve, 100);
  await time("Project 29 reference edge paths", () => boundaryPaths(a, solid), 10);
  async function attach(p: Project, body: string, role: string, id: string) {
    const scene = await engine.build(p);
    const t = scene.get(body)!.topology;
    const ref = captureReference(p, body, t, t.face.find(f => f.role === role)!);
    const { support } = resolveSupport(p, scene, ref, scene.attachments);
    return putSketch(p, { id, name: id, plane: "UV", support, entities: [circle(id, [20, 12], 3)],
      visible: true, archived: false, constraints: [] });
  }
  let p = await attach(parent, "plate", "end", "top");
  await time("Parent + one sketch", i => engine.build(pad(p, "s", "plate", 21 + i)));
  for (const role of ["start", ...[0, 1, 2, 3].map(i => `outer:line:e${i}`)])
    p = await attach(p, "plate", role, `s${p.sketches.length}`);
  await time("Parent + six sketches", i => engine.build(pad(p, "s", "plate", 51 + i)));
  await time("Placement only, six sketches", i => engine.build(replace(p, { ...p.parts[0], rotation: [i, 30, -i] })));
  const mid = pad(p, "top", "pin", 10);
  const chain = pad(await attach(mid, "pin", "end", "next"), "next", "tip", 4);
  await time("Parent + two nested sweeps", i => engine.build(pad(chain, "s", "plate", 91 + i)));
  let history = doc;
  for (let i = 0; i < 8; i++) history = commit(history, "Resize", pad(chain, "s", "plate", 31 + i));
  const text = encode(history);
  await time("Save nine revisions", () => encode(history));
  await time("Fresh cache decode, verify history, build", async () => {
    const opened = decode(text), fresh = make();
    await fresh.verifyHistory(opened);
    await fresh.build(current(opened));
    fresh.dispose();
  });
  console.log("Live handles", k.shapeCount, "cached solids", engine.cacheSize);
} finally { engine.dispose(); k[Symbol.dispose](); }
