import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { box, cylinder, projectSchema, putFinish, replace, type Part } from "../lib/model";
import { assembly, combine, featured, modify, part, plate, sketchOn } from "./combine.fixture";
import { apply, byRoles, evaluator, finish } from "./finish.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= Math.max(1e-7, Math.abs(b) * 1e-9), `${a} != ${b}`);
const long = byRoles("Y-", "Z+");

test("edit reuses the sharp predecessor, keeps identity and refreshes only dependent geometry", async () => {
  const jobs: string[] = [], engine = evaluator(k, undefined, jobs);
  const base = assembly(plate, part("B", cylinder(20, 30)));
  const rounded = await apply(engine, base, "fillet", 5, long);
  const f = finish(rounded, "fillet");
  const old = (await engine.build(rounded)).get("A")!;
  near(old.volume, 120000 - 2500 * (1 - Math.PI / 4));
  jobs.length = 0;
  const renamed = putFinish(rounded, { ...f, name: "Grip" });
  assert.equal((await engine.build(renamed)).get("A"), old);
  assert.deepEqual(jobs, []);
  const edited = putFinish(renamed, { ...f, name: "Grip", size: 8 });
  assert.equal(edited.features.length, rounded.features.length);
  const result = (await engine.build(edited)).get("A")!;
  near(result.volume, 120000 - 6400 * (1 - Math.PI / 4));
  assert.equal(result.topology.state, "finish:fillet");
  near(result.topology.face.find(f => f.type === "cylinder")!.radius!, 8);
  assert.equal(jobs.length, 1);
  const chamfer = await apply(engine, edited, "chamfer", 2, byRoles("Y+", "Z-"));
  const both = (await engine.build(chamfer)).get("A")!;
  near(both.volume, result.volume - 200);
  const moved: Part = { ...plate, position: [-10, 5, 28], rotation: [23, 10, 51] };
  assert.equal((await engine.build(replace(chamfer, moved))).get("A"), both);
  const resized = replace(chamfer, { ...moved, shape: box(150, 60, 20) });
  near((await engine.build(resized)).get("A")!.volume, 1.5 * both.volume);
  await assert.rejects(engine.build(putFinish(chamfer, { ...f, size: 50 })), /radius/);
  assert.equal((await engine.build(chamfer)).get("A"), both);
  const missed = putFinish(chamfer, { ...f, edges: finish(chamfer, "chamfer").edges.map(r => ({ ...r, state: undefined })) });
  await assert.rejects(engine.build(missed), /Chamfer chamfer: Missing edge/);
  assert.throws(() => putFinish(chamfer, { ...f, edges: finish(chamfer, "chamfer").edges }), /predecessor/);
  assert.throws(() => putFinish(chamfer, { ...f, edges: [{ ...f.edges[0], producer: { kind: "Cylinder" } }] }), /provenance/);
  assert.throws(() => projectSchema.parse({ ...base, features: [...base.features, { ...f, inputs: ["finish:fillet"] }] }), /Circular/);
});

test("a combined circular through rim gets the correct cone and follows tool diameter", async () => {
  const engine = evaluator(k), drill = part("B", cylinder(10, 40));
  const plateWithHole = combine(assembly(plate, drill), "subtract");
  const p = await apply(engine, plateWithHole, "chamfer", 1, byRoles("Z+", "tool:pair:B:barrel"));
  assert.equal(finish(p, "chamfer").edges[0].tools![0].input, "body:B");
  for (const radius of [5, 10]) {
    const scene = await engine.build(replace(p, { ...drill, shape: cylinder(radius * 2, 40) }));
    const a = scene.get("A")!;
    near(a.volume, 120000 - Math.PI * (20 * radius ** 2 + radius + 1 / 3));
    const cone = a.topology.face.find(f => f.type === "cone")!;
    near(cone.bounds.zmax, 10); near(cone.bounds.zmin, 9);
    near(a.topology.face.find(f => f.type === "cylinder")!.radius!, radius);
    assert.ok(a.topology.edge.some(e => e.closed && e.radius === radius + 1));
  }
  await assert.rejects(engine.build(replace(p, { ...drill, position: [0, 0, -15] })), /Missing edge/);
});

test("chamfer sketches follow a specific edge through a distance edit and reject reassignment", async () => {
  const engine = evaluator(k), base = assembly(plate);
  const p = await apply(engine, base, "chamfer", 2, long);
  const attached = await sketchOn(engine, p, "A", "bevel:chamfer:Y-:Z+", "bevelSketch");
  const f = finish(p, "chamfer");
  for (const size of [2, 4]) {
    const scene = await engine.build(putFinish(attached, { ...f, size }));
    const { normal, origin } = scene.attachments.get("bevelSketch")!.body;
    near(normal[1], -Math.SQRT1_2); near(normal[2], Math.SQRT1_2);
    near(origin[2] - origin[1], 40 - size);
  }
  const changed = await apply(engine, base, "chamfer", 2, byRoles("Y+", "Z-"));
  await assert.rejects(engine.build(putFinish(attached, finish(changed, "chamfer"))), /bevelSketch.*disappeared/);
  const { pad } = await featured(engine);
  const extruded = await apply(engine, pad, "chamfer", 2, t => [t.edge.find(e =>
    e.faces.some(i => t.face[i].role === "end") && e.length === 100)!]);
  const role = (await engine.build(extruded)).get("A")!.topology.face.find(f => f.role?.startsWith("bevel:"))!.role!;
  const supported = await sketchOn(engine, extruded, "A", role, "side");
  assert.ok((await engine.build(supported)).attachments.get("side"));
});

test("concave pocket and mounting boss add stock, including a toroidal root", async () => {
  const engine = evaluator(k);
  const pocket = combine(assembly(plate, part("B", box(40, 20, 16), [0, 0, 10])), "subtract");
  const edge = byRoles("tool:pair:B:Z-", "tool:pair:B:Y-");
  for (const op of ["fillet", "chamfer"] as const) {
    const p = await apply(engine, pocket, op, 2, edge);
    const s = (await engine.build(p)).get("A")!;
    near(s.volume, 113600 + 40 * 4 * (op === "fillet" ? 1 - Math.PI / 4 : 0.5));
    if (op === "fillet") near(s.topology.face.find(f => f.type === "cylinder")!.radius!, 2);
    near(s.bounds.zmin, -10);
  }
  const { boss } = await featured(engine);
  const p = await apply(engine, boss, "fillet", 2, byRoles("end", "op:boss:outer:circle:disk"));
  const s = (await engine.build(p)).get("A")!;
  assert.ok(s.volume > 120000 + 1000 * Math.PI);
  assert.ok(s.topology.face.some(f => f.type === "torus"));
  near(s.bounds.zmax, 30);
  const drilled = modify(await sketchOn(engine, p, "A", "op:boss:end", "bore"), "A", "drill", 40);
  near((await engine.build(drilled)).get("A")!.volume, s.volume - 120 * Math.PI);
});

test("one rim selection reports the full OCCT tangent contour and surviving planar roles", async () => {
  const engine = evaluator(k);
  const rounded = await apply(engine, assembly(plate), "fillet", 5, t => t.edge.filter(e => e.length === 20));
  for (const op of ["fillet", "chamfer"] as const) {
    const p = await apply(engine, rounded, op, 2, long, "rim");
    const s = (await engine.build(p)).get("A")!;
    assert.equal(s.finishes!.at(-1)!.affected, 8);
    assert.equal(s.finishFaces!.length, 8);
    assert.ok(s.topology.face.some(f => f.role === "Z+"));
    assert.ok(s.finishes!.at(-1)!.surfaces.includes(op === "fillet" ? "torus" : "cone"));
  }
});
