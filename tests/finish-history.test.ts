import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { box, combineKey, commit, current, cylinder, decode, encode, jump, projectSchema, putFinish, replace,
  storageKey, type Part } from "../lib/model";
import { regenerate } from "../lib/geometry";
import { ProjectSlot } from "../lib/persistence";
import { blank } from "../lib/sample";
import { assembly, combine, featured, modify, part, plate, sketchOn } from "./combine.fixture";
import { apply, byRoles, driveWidth, evaluator, finish, mixed, mixedVolume } from "./finish.fixture";
import { adapter } from "../lib/kernel";
import { placement } from "../lib/placement";
import { Vector3 } from "three";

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

test("v7 slot and primitive rounds survive migration; v8 finishes retain inactive edges and exact revisions", async () => {
  const engine = evaluator(k);
  const base = assembly(plate, part("B", cylinder(10, 40)), part("C", box(20, 20, 20, 2)));
  const cut = combine(base, "subtract");
  const legacy = commit(commit(blank(), "Base", base), "Cut", cut);
  const raw = JSON.stringify(legacyDocument(legacy, 7));
  const slots = new Map([[combineKey, raw]]);
  const store = { getItem: (key: string) => slots.get(key) ?? null, setItem: (key: string, text: string) => slots.set(key, text) };
  const slot = new ProjectSlot();
  assert.deepEqual(slot.read(store), legacy);
  assert.ok(slot.legacy);
  slot.accept(); slot.write(store, encode(legacy));
  assert.equal(slots.get(combineKey), raw);
  const rounded = await apply(engine, cut, "fillet", 5, long);
  const resized = putFinish(rounded, { ...finish(rounded, "fillet"), size: 8 });
  const bothEdges = await apply(engine, cut, "fillet", 8, t => [...long(t), ...byRoles("Y+", "Z+")(t)]);
  const both = await apply(engine, bothEdges, "chamfer", 2, byRoles("Y+", "Z-"));
  const renamed = putFinish(both, { ...finish(both, "chamfer"), name: "Lead-in", size: 3 });
  const wider = replace(renamed, { ...plate, shape: box(150, 60, 20) });
  const steps = [rounded, resized, bothEdges, both, renamed, wider];
  const doc = steps.reduce((d, p, i) => commit(d, `Finish ${i}`, p), legacy);
  const text = encode(doc);
  assert.doesNotMatch(text, /"(indices|handle|triangle|edgeIndex|positions|finishFaces|hash)"/);
  assert.throws(() => decode(JSON.stringify(legacyDocument(doc, 7))), /require luban\/8/);
  assert.deepEqual(decode(JSON.stringify(legacyDocument(doc, 8))), doc);
  const loaded = decode(text);
  assert.deepEqual(loaded, doc);
  await engine.verifyHistory(loaded);
  for (const i of [8, 7, 6, 5, 4, 3, 2, 3, 4, 5, 6, 7, 8]) {
    const snapshot = jump(loaded, i);
    assert.deepEqual(current(snapshot), i === 2 ? cut : steps[i - 3]);
    const w = i === 8 ? 150 : 100, count = i < 3 ? 0 : i < 5 ? 1 : 2;
    const r = i === 3 ? 5 : 8, d = i < 6 ? 0 : i === 6 ? 2 : 3;
    near((await regenerate(snapshot, engine)).scene.get("A")!.volume,
      w * (1200 - count * r ** 2 * (1 - Math.PI / 4) - d ** 2 / 2) - 500 * Math.PI);
  }
  const corrupt = structuredClone(doc);
  finish(corrupt.revisions[3].project, "fillet").edges[0].roles = ["X+", "X-"];
  await assert.rejects(engine.verifyHistory(decode(JSON.stringify(corrupt))), /Revision 4:.*Missing edge/);
  const invalid = structuredClone(doc);
  finish(invalid.revisions[3].project, "fillet").edges[0].body = "B";
  assert.throws(() => decode(JSON.stringify(invalid)), /one target/);
  slot.write(store, text);
  const bad = putFinish(wider, { ...finish(wider, "fillet"), size: 100 });
  await assert.rejects(regenerate(commit(doc, "Bad", bad), engine).then(next => slot.write(store, next.text)), /radius/);
  assert.equal(slots.get(storageKey), text);
  assert.equal(slots.get(combineKey), raw);
});

test("a constrained extrusion and a mixed mechanical history follow driving edits after reopening", async () => {
  const engine = evaluator(k), { pad } = await featured(engine);
  const p = await apply(engine, driveWidth(pad, 100), "fillet", 5, byRoles("end", "outer:line:p0"));
  for (const w of [100, 150]) {
    const scene = await engine.build(driveWidth(p, w));
    const a = scene.get("A")!;
    near(a.volume, w * (1200 - 25 * (1 - Math.PI / 4)));
    const rounds = a.topology.face.filter(f => f.type === "cylinder");
    assert.equal(rounds.length, 1); near(rounds[0].radius!, 5); near(rounds[0].centroid[0], w / 2 - 50);
    near(rounds[0].bounds.ymin, -30);
  }
  const history = await mixed(engine);
  const raw = encode(history), doc = decode(raw);
  assert.deepEqual(doc, history);
  const fresh = evaluator(k);
  await fresh.verifyHistory(doc);
  const scene = (await regenerate(doc, fresh)).scene;
  near(scene.get("A")!.volume, mixedVolume(100));
  const updated = driveWidth(current(doc), 150);
  near((await fresh.build(updated)).get("A")!.volume, mixedVolume(150));
  assert.deepEqual(finish(updated, "fillet").edges, finish(current(doc), "fillet").edges);
  const chain = scene.programs.get("combine:mount")!;
  assert.ok(chain.kind === "Chain");
  assert.equal(chain.steps.length, 6);
  const solids = [0.02, 0.15].map(linearDeflection =>
    adapter(k, { linearDeflection, angularDeflection: linearDeflection * 3 }).build(chain));
  assert.notEqual(solids[0].indices.length, solids[1].indices.length);
  near(solids[0].volume, solids[1].volume);
  assert.deepEqual(solids[0].finishes, solids[1].finishes);
  const obsolete = fresh.preview(chain), accepted = fresh.preview(chain);
  await assert.rejects(obsolete, /Cancelled/);
  near((await accepted).volume, mixedVolume(100));
});

test("100 fresh radius and width edits preserve placement, edge identity and bounded caches after failure", async () => {
  const engine = evaluator(k);
  const stock: Part = { ...plate, position: [8, -31, 20], rotation: [23, -40, 7] };
  const rounded = await apply(engine, assembly(stock), "fillet", 5, long);
  const both = await apply(engine, rounded, "chamfer", 2, byRoles("Y+", "Z-"));
  const f = finish(both, "fillet");
  for (let i = 0; i < 100; i++) {
    const w = 100 + i, size = 1 + i / 20;
    if (!(i % 20)) await assert.rejects(engine.build(putFinish(both, { ...f, size: 45 })), /radius/);
    const p = replace(putFinish(both, { ...f, size }), { ...stock, shape: box(w, 60, 20) });
    const s = (await engine.build(p)).get("A")!;
    near(s.volume, w * (1200 - size ** 2 * (1 - Math.PI / 4) - 2));
    const round = s.topology.face.find(f => f.type === "cylinder")!;
    near(round.radius!, size); near(round.bounds.ymin, -30); near(round.bounds.zmax, 10);
    const bevel = s.topology.face.find(f => f.role === "bevel:chamfer:Y+:Z-")!;
    const center = new Vector3(...bevel.centroid).applyMatrix4(placement(p.parts[0]));
    near(center.distanceTo(new Vector3(0, 29, -9).applyMatrix4(placement(stock))), 0);
    assert.deepEqual(finish(p, "fillet").edges, f.edges);
    assert.ok(engine.cacheSize <= 96);
    assert.equal(k.shapeCount, 0);
  }
  near((await engine.build(both)).get("A")!.volume, 119800 - 2500 * (1 - Math.PI / 4));
  engine.dispose();
  assert.equal(engine.cacheSize, 0);
});
