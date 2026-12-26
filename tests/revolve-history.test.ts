import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { latestState, ownerOf, type RevolveFeature } from "../lib/features";
import { regenerate } from "../lib/geometry";
import { commit, commitParameters, current, decode, encode, jump, putRevolve, putSketch, type Project } from "../lib/model";
import { regions } from "../lib/regions";
import { tau, type Sketch } from "../lib/sketch";
import { blank } from "../lib/sample";
import { assembly, part, plate, sketchOn } from "./combine.fixture";
import { evaluator } from "./finish.fixture";
import { polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const parameters = { axis: "vertical", angle: tau, direction: "forward" } as const;
const output = part("shaft", { kind: "Revolution" });
function rectangle(id: string, r: number, R: number, y: number, end: number): Sketch {
  return { id, name: id, plane: "XY", archived: false, visible: true, constraints: [],
    entities: polygon([[r, y], [R, y], [R, end], [r, end]]) };
}
function base(s: Sketch, p = current(blank()), axis: RevolveFeature["parameters"]["axis"] = "vertical") {
  return putRevolve(putSketch(p, s), { kind: "revolve", output: output.id, target: "stock",
    inputs: [`sketch:${s.id}`], profile: regions(s.entities)[0].ref, parameters: { ...parameters, axis } }, output);
}
function tool(p: Project, s: Sketch, operation: "join" | "cut") {
  return putRevolve(putSketch(p, s), { kind: "turn", target: s.id, body: output.id, name: s.id, operation,
    inputs: [`sketch:${s.id}`, latestState(p.features, output.id)], profile: regions(s.entities)[0].ref,
    parameters }, undefined);
}

test("Revolve Join flange and Cut retaining groove: independent material budgets and replay", async () => {
  const engine = evaluator(k);
  const stock = base(rectangle("bar", 0, 10, 0, 50));
  const flange = tool(stock, rectangle("flange", 8, 15, 5, 10), "join");
  const groove = tool(flange, rectangle("groove", 8, 12, 20, 23), "cut");
  const doc = [stock, flange, groove].reduce((d, p) => commit(d, "Step", p), blank());
  const restored = decode(encode(jump(doc, 1)));
  await engine.verifyHistory(restored);
  const joined = (await engine.build(current(jump(restored, 2)))).get(output.id)!;
  const added = Math.PI * 125 * 5, removed = Math.PI * 36 * 3;
  close(joined.volume, Math.PI * 5000 + added);
  close(joined.turns![0].after - joined.turns![0].before, added);
  assert.equal(joined.topology.face.length, 7);
  const final = (await engine.build(current(jump(restored, 3)))).get(output.id)!;
  close(final.volume, joined.volume - removed);
  close(final.turns![1].before - final.turns![1].after, removed);
  assert.equal(final.topology.state, "turn:groove");
  assert.equal(final.topology.face.length, 11);
  assert.deepEqual(final.topology.face.filter(f => f.type === "cylinder").map(f => f.radius).sort((a, b) => a! - b!),
    [8, 10, 10, 10, 15]);
  close(final.bounds.ymax - final.bounds.ymin, 50);
  close(final.bounds.xmax - final.bounds.xmin, 30);
  const linked = commitParameters(doc, "Drive tools", { create: [
    { id: "sector", name: "Sector", dimension: "angle", definition: "180 deg" },
    { id: "partial", name: "Notch", dimension: "angle", definition: "Sector / 2" },
  ] }, [{ target: "turn:flange", parameter: "sector" }, { target: "turn:groove", parameter: "partial" }]);
  const partial = (await regenerate(decode(encode(linked)), engine)).scene.get(output.id)!;
  close(partial.volume, Math.PI * 5000 + added / 2 - removed / 4);
  assert.throws(() => commitParameters(linked, "Wrong unit", { edit: [
    { id: "partial", dimension: "length", definition: "1 mm" },
  ] }), /expected angle/);
  engine.dispose();
});

test("invalid revolved tools leave the prior document, history, cached solid and handles intact", async () => {
  const engine = evaluator(k);
  const stock = base(rectangle("bar", 0, 10, 0, 50));
  const doc = commit(blank(), "Shaft", stock);
  const accepted = await regenerate(doc, engine);
  for (const [s, op, reason] of [
    [rectangle("miss", 11, 12, 20, 30), "cut", /misses/],
    [rectangle("void", 11, 12, 20, 30), "join", /Disconnected/],
    [rectangle("inside", 1, 2, 20, 30), "join", /no material/],
    [rectangle("all", 0, 12, -1, 51), "cut", /complete/],
    [rectangle("split", 0, 12, 20, 30), "cut", /splits/],
    [rectangle("cross", -1, 12, 20, 30), "cut", /crosses/],
  ] as const) {
    await assert.rejects(regenerate(commit(doc, "Invalid", tool(stock, s, op)), engine), reason);
    assert.equal(encode(doc), accepted.text);
    assert.equal((await engine.build(stock)).get(output.id), accepted.scene.get(output.id));
    assert.equal(k.shapeCount, 0);
  }
  engine.dispose();
});

test("construction axis, angle expression, unlink, invalid redo and version gates", async () => {
  const engine = evaluator(k);
  const s = rectangle("ring", 11, 21, 0, 40);
  s.entities.push({ kind: "line", construction: true, id: "axis", a: [1, 0], b: [1, 40] });
  const p = base(s, current(blank()), { line: "axis" });
  const root = commit(blank(), "Ring", p);
  const doc = commitParameters(root, "Bind", { create: [
    { id: "a", name: "Sector", dimension: "angle", definition: "45 deg" },
    { id: "b", name: "SweepAngle", dimension: "angle", definition: "2 * Sector" },
  ] }, [{ target: "revolve:stock", parameter: "b" }]);
  const edit = (definition: string) => commitParameters(doc, "Edit", { edit: [{ id: "a", definition }] });
  const full = edit("180 deg");
  const read = async (p: Project) => (await engine.build(p)).get(output.id)!.volume;
  close(await read(current(doc)), 3000 * Math.PI);
  close(await read(current(full)), 12000 * Math.PI);
  for (const def of ["0 deg", "181 deg", "-1 deg"]) assert.throws(() => edit(def), /360/);
  const f = ownerOf(current(doc).features, output.id)!;
  assert.equal(f.kind, "revolve");
  const unlinked = putRevolve(current(doc), f, output);
  assert.equal(unlinked.bindings.length, 0);
  close(await read(unlinked), 3000 * Math.PI);
  const old = JSON.parse(encode(root));
  assert.throws(() => decode(JSON.stringify({ ...old, format: "luban/10" })));
  const damaged = jump(decode(encode(root)), 0);
  const redo = current(jump(damaged, 1)).sketches[0];
  const axis = redo.entities.at(-1)!;
  assert.ok(axis.kind === "line");
  axis.a = [15, 0]; axis.b = [15, 40];
  await assert.rejects(engine.verifyHistory(decode(encode(damaged))), /crosses/);
  axis.id = "missing";
  assert.throws(() => decode(JSON.stringify(damaged)), /axis/);
  engine.dispose();
});

test("axis on a profile edge and a face-based profile follow sketch and support coordinates", async () => {
  const engine = evaluator(k);
  const p = base(rectangle("edge", 10, 20, 0, 40), current(blank()), { line: "p3" });
  close((await engine.build(p)).get(output.id)!.volume, Math.PI * 4000);
  const stock = await sketchOn(engine, assembly(plate), "A", "Z+", "disk", 30, 5);
  const onFace = base(stock.sketches[0], stock);
  const body = (await engine.build(onFace)).get(output.id)!;
  close(body.volume, 2 * Math.PI ** 2 * 30 * 25);
  close(body.bounds.zmax, 45);
  close(body.bounds.zmin, -25);
  engine.dispose();
});
