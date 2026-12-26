import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { Vector3 } from "three";
import { Geometry, regenerate } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { box, commit, current, cylinder, decode, encode, jump, putCombine, putExtrusion, replace, zero,
  type Part, type Vector } from "../lib/model";
import { displayed } from "../lib/features";
import { blank } from "../lib/sample";
import { resolveReference } from "../lib/references";
import { placement } from "../lib/placement";
import { regions } from "../lib/regions";
import { assembly, block, combine, featured, modify, pair, part, plate, sketchOn } from "./combine.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
function harness() {
  const jobs: string[] = [];
  const engine = new Geometry({ analyze: async entities => regions(entities), dispose() {},
    build: async batch => batch.map(j => { jobs.push(j.name); return adapter(k).build(j.recipe); }) });
  return { engine, jobs };
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= Math.max(1e-7, Math.abs(b) * 1e-9), `${a} != ${b}`);
const drill = part("B", cylinder(10, 40));

test("rotated tool floor follows its source; lost and ambiguous references never jump to other faces", async () => {
  const { engine } = harness();
  const tool = part("B", box(20, 12, 20), [5, 0, 12], [0, 0, 45]);
  const cut = combine(assembly(plate, tool), "subtract");
  const p = await sketchOn(engine, cut, "A", "tool:pair:B:Z-", "floor");
  const old = await engine.build(p);
  const a = old.attachments.get("floor")!;
  near(a.body.origin[2], 2); near(a.body.u[1], Math.SQRT1_2); near(a.body.normal[2], 1);
  assert.equal(a.support.sense, -1);
  const updated = await engine.build(replace(p, { ...tool, position: [-6, 2, 15] }));
  near(updated.attachments.get("floor")!.body.origin[0], -6);
  near(updated.attachments.get("floor")!.body.origin[2], 5);
  await assert.rejects(engine.build(replace(p, { ...tool, shape: box(20, 12, 60) })), /floor on A.*disappeared/);
  const t = old.get("A")!.topology;
  const fake = { ...t, face: [...t.face, { ...a.face, id: t.face.length }] };
  assert.equal(resolveReference(a.support.reference, p, new Map([["A", { topology: fake }]])).status, "ambiguous");
  near(old.get("A")!.volume, 120000 - 20 * 12 * 8);
  const drilled = modify(p, "A", "drill", 4);
  near((await engine.build(drilled)).get("A")!.volume, 118080 - 16 * Math.PI);
});

test("extruded target with boss and pocket accepts an independently modified tool and preserves histories", async () => {
  const { engine } = harness();
  const { pocket, result: p } = await featured(engine);
  // A centered blind tool pocket would leave a loose slug. Opening the
  // pocket at the side leaves a half-cylinder attached to the plate.
  const loose = modify(await sketchOn(engine, pocket, "B", "Z+", "toolSketch"), "B", "toolPocket", 15);
  await assert.rejects(engine.build(combine(loose, "subtract")), /splits/);
  const scene = await engine.build(p);
  near(scene.get("A")!.volume, 120000 + 850 * Math.PI - (2000 - 10 * Math.PI));
  assert.equal(scene.get("A")!.changes!.length, 2);
  assert.equal(scene.get("B")!.changes!.length, 1);
  assert.equal(scene.get("A")!.pairs!.length, 1);
  assert.equal(scene.get("A")!.topology.face.filter(f => f.role === "tool:pair:B:op:toolPocket:end").length, 1);
  await sketchOn(engine, p, "A", "tool:pair:B:op:toolPocket:end", "island", 0, 1);
});

test("sequential union, two subtractions and a tool-cap supported blind cut follow tool edits", async () => {
  const { engine } = harness();
  const boss = part("B", box(20, 20, 10), [0, 0, 15]);
  const base = assembly(plate, boss, part("C", cylinder(6, 40), [30, 0, 0]), part("D", cylinder(6, 40), [-30, 0, 0]));
  const joined = combine(base, "union");
  const p = combine(combine(joined, "subtract", "A", "C", "right"), "subtract", "A", "D", "left");
  const finished = modify(await sketchOn(engine, p, "A", "tool:pair:B:Z+", "top"), "A", "blind", 4);
  for (const w of [20, 30]) {
    const scene = await engine.build(replace(finished, { ...boss, shape: box(w, 20, 10) }));
    near(scene.get("A")!.volume, 120000 + w * 200 - 376 * Math.PI);
    near(scene.attachments.get("top")!.world.origin[2], 20);
    assert.equal(scene.get("A")!.pairs!.length, 3);
  }
  const same = combine(assembly(plate, { ...plate, id: "B", position: zero }), "intersect");
  assert.ok((await engine.build(same)).get("A")!.topology.face.every(f => !f.role));
});

test("cylindrical through tool stays editable, invalidates geometry but not presentation or unrelated parts", async () => {
  const { engine, jobs } = harness();
  const base = assembly(plate, drill, part("C", box(2, 2, 2)));
  const f = pair(base, "subtract");
  const p = putCombine(base, f);
  const first = await engine.build(p);
  const a = first.get("A")!;
  near(a.volume, 120000 - 500 * Math.PI);
  const wall = a.topology.face.find(face => face.type === "cylinder")!;
  near(wall.bounds.zmax - wall.bounds.zmin, 20);
  assert.equal(a.topology.face.filter(face => face.boundaries === 2).length, 2);
  near(first.get("B")!.volume, 1000 * Math.PI);
  jobs.length = 0;
  const shown = putCombine(replace(p, { ...drill, name: "Drill", visible: false, material: "ABS" }),
    { ...f, name: "Bore", keepTool: true });
  assert.equal((await engine.build(shown)).get("A"), a);
  assert.deepEqual(jobs, []);
  const bigger = await engine.build(replace(p, { ...drill, shape: cylinder(20, 40) }));
  near(bigger.get("A")!.volume, 120000 - 2000 * Math.PI);
  assert.equal(bigger.get("C"), first.get("C"));
  assert.equal(jobs.length, 2);
  await assert.rejects(engine.build(replace(p, { ...drill, position: [70, 0, 0] })), /No measurable/);
  assert.equal((await engine.build(p)).get("A"), a);
  const program = first.programs.get("combine:pair")!;
  assert.ok(program.kind === "Chain");
  const stale = engine.preview(program), fresh = engine.preview(program);
  await assert.rejects(stale, /Cancelled/);
  const preview = await fresh;
  assert.ok(preview.delta && preview.original && preview.toolMesh && !a.delta);
});

test("both bodies follow the same rigid transformation without changing relative placement", async () => {
  const { engine } = harness();
  const target: Part = { ...plate, position: [24, -5, 42], rotation: [30, -20, 43] };
  const world = new Vector3(...block.position).applyMatrix4(placement(target)).toArray();
  const tool: Part = { ...block, position: world, rotation: target.rotation };
  for (const op of ["union", "intersect", "subtract"] as const) {
    const scene = await engine.build(combine(assembly(target, tool), op));
    const a = scene.get("A")!;
    near(a.volume, op === "union" ? 136000 : op === "intersect" ? 16000 : 104000);
    near(a.pairs![0].overlap, 16000);
    near(a.bounds.xmax, op === "union" ? 70 : 50);
    const program = scene.programs.get("combine:pair")!;
    assert.ok(program.kind === "Chain");
    const preview = await engine.preview(program);
    if (op === "union") assert.ok(preview.commonMesh?.indices.length);
  }
  const rotation: Vector = [0, 0, 45];
  near((await engine.build(combine(assembly(plate, part("B", box(20, 10, 40), undefined, rotation)),
    "subtract"))).get("A")!.volume, 116000);
});

test("shared tool states appear once per worker program; later tool steps do not alter a pinned result", async () => {
  const { engine } = harness();
  const p = assembly(plate, drill, part("C", box(90, 50, 20)), part("D", cylinder(2, 60), [5, 0, 0]));
  const tool = combine(p, "subtract", "B", "D", "notch");
  const cut = combine(tool, "subtract", "A", "B", "first");
  const shared = combine(cut, "subtract", "C", "B", "second");
  const joined = combine(shared, "intersect", "A", "C", "last");
  const scene = await engine.build(joined);
  const recipe = scene.programs.get("combine:last")!;
  assert.ok(recipe.kind === "Chain");
  assert.equal(recipe.steps.length, 4);
  assert.equal(recipe.roots?.length, 3);
  const previous = scene.get("A")!;
  near(previous.volume, 90000 - scene.get("B")!.volume / 2);
  const later = combine(joined, "union", "B", "D", "later");
  assert.equal((await engine.build(later)).get("A"), previous);
});

test("v7 migration preserves input states, operation edits, retention and dimensions across undo, redo and failed import", async () => {
  const { engine } = harness();
  const base = assembly(plate, block);
  const f = pair(base, "union");
  const joined = putCombine(base, f);
  const cut = putCombine(joined, { ...f, operation: "subtract", name: "Pocket" });
  const common = putCombine(cut, { ...f, operation: "intersect" });
  const kept = putCombine(common, { ...f, operation: "intersect", keepTool: true });
  const wider = replace(kept, { ...block, shape: box(50, 40, 20) });
  const projects = [base, joined, cut, common, kept, wider];
  const history = projects.reduce((doc, p, i) => commit(doc, `Step ${i}`, p), blank());
  const raw = encode(history);
  assert.doesNotMatch(raw, /"(indices|positions|topology|handle|matrix|toolMesh)"/);
  assert.throws(() => decode(JSON.stringify(legacyDocument(history, 6))), /Combine requires/);
  assert.deepEqual(decode(JSON.stringify(legacyDocument(history, 7))), history);
  const loaded = decode(raw);
  assert.deepEqual(loaded, history);
  await engine.verifyHistory(loaded);
  for (const i of [6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6]) {
    const { scene, doc } = await regenerate(jump(loaded, i), engine);
    near(scene.get("A")!.volume, [0, 120000, 136000, 104000, 16000, 16000, 20000][i]);
    near(scene.get("B")!.volume, i === 6 ? 40000 : 32000);
    assert.equal(displayed(current(doc).features, current(doc).parts[1]), i === 1 || i >= 5);
  }
  const broken = structuredClone(loaded);
  broken.revisions[2].project.features.at(-1)!.inputs[1] = "body:missing";
  assert.throws(() => decode(JSON.stringify(broken)), /Missing feature/);
  const invalid = structuredClone(loaded);
  invalid.revisions[3].project.parts[1].position = [300, 0, 0];
  await assert.rejects(engine.verifyHistory(decode(JSON.stringify(invalid))), /Revision 4:.*No measurable/);
  const accepted = await regenerate(loaded, engine);
  const miss = replace(wider, { ...block, position: [200, 0, 0] });
  await assert.rejects(regenerate(commit(loaded, "Miss", miss), engine), /No measurable|overlap/);
  assert.equal(accepted.text, raw);
  near(accepted.scene.get("A")!.volume, 20000);
});

test("100 distinct rotated tool edits preserve wall references and bounded resources after cache eviction", async () => {
  const { engine, jobs } = harness();
  const tool = part("B", box(20, 10, 40), zero, [0, 0, 45]);
  const p = await sketchOn(engine, combine(assembly(plate, tool), "subtract"), "A", "tool:pair:B:X+", "wall");
  let peak = 0;
  for (let i = 1; i <= 100; i++) {
    const width = 20 + i / 50, x = i / 10;
    const candidate = replace(p, { ...tool, shape: box(width, 10, 40), position: [x, 0, 0] });
    const scene = await engine.build(candidate);
    near(scene.get("A")!.volume, 120000 - 200 * width);
    const { normal, origin } = scene.attachments.get("wall")!.world;
    near(normal[0], -Math.SQRT1_2); near(normal[1], -Math.SQRT1_2);
    near(origin[0], x + width * Math.SQRT1_2 / 2); near(origin[1], width * Math.SQRT1_2 / 2);
    assert.equal(k.shapeCount, 0);
    peak = Math.max(peak, engine.cacheSize);
    assert.ok(peak <= 96);
  }
  assert.ok(jobs.length >= 202);
  near((await engine.build(p)).get("A")!.volume, 116000);
  engine.dispose();
  assert.equal(engine.cacheSize, 0);
});

test("an independent extrusion on an earlier placed target face follows its parent exactly once", async () => {
  const { engine } = harness();
  const stock: Part = { ...plate, position: [28, 19, 10], rotation: [34, 12, -50] };
  const sketch = await sketchOn(engine, assembly(stock), "A", "Z+", "outline", 0, 5);
  const extruded = putExtrusion(sketch, { kind: "extrude", target: "borer", inputs: ["sketch:outline"],
    output: "B", profile: "circle:disk", parameters: { mode: "one-sided", depth: 25, direction: "negative" } },
  part("B", { kind: "Extrusion" }));
  const cut = combine(extruded, "subtract");
  const moved: Part = { ...stock, shape: box(100, 60, 15), rotation: [-25, 17, 21], position: [-20, 34, 9] };
  for (const body of [stock, moved]) {
    const scene = await engine.build(replace(cut, body));
    const height = body === stock ? 20 : 15;
    const target = scene.get("A")!;
    near(target.volume, height * (6000 - 25 * Math.PI));
    near(scene.get("B")!.volume, 625 * Math.PI);
    const wall = target.topology.face.find(f => f.role === "tool:pair:B:outer:circle:disk")!;
    near(wall.centroid[0], 0); near(wall.centroid[1], 0);
    near(wall.bounds.zmax, height / 2); near(wall.bounds.zmin, -height / 2);
  }
});
