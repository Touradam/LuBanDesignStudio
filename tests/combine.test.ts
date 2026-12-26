import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { Vector3 } from "three";
import { Geometry } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { box, cylinder, putCombine, replace, type Part, type Vector } from "../lib/model";
import { placement } from "../lib/placement";
import { regions } from "../lib/regions";
import { assembly, block, combine, pair, part, plate } from "./combine.fixture";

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
