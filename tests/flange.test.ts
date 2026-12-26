import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { commit, current, decode, encode, jump, putPattern, putRevolve, putSketch } from "../lib/model";
import { regenerate } from "../lib/geometry";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { tau } from "../lib/sketch";
import { change, flange, inspect, mountingPlate, near } from "./flange.fixture";
import { apply, byRoles, evaluator } from "./finish.fixture";
import { assembly, plate } from "./combine.fixture";
import { polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });

test("Linked flange: angle, count, bolt circle, diameter, thickness and chamfer regenerate independently", async () => {
  const engine = evaluator(k), base = decode(encode(await flange(engine)));
  await engine.verifyHistory(base);
  for (const edits of [{}, { HoleCount: 12 }, { BoltCircle: 74 }, { FlangeDiameter: 110 },
    { Thickness: 15 }, { HoleCount: 5, Span: 180 }, { Chamfer: 2 }]) {
    const model = change(base, edits);
    inspect((await engine.build(current(model))).get("flange")!, edits);
  }
  engine.dispose();
});

test("Cylindrical datum on a revolved bore resolves from the pinned cut, including after upstream changes", async () => {
  const engine = evaluator(k), base = await flange(engine);
  const p = current(jump(base, base.index-1));
  const t = (await engine.build(p)).get("flange")!.topology;
  const axis = captureReference(p, "flange", t, t.face.find(f => f.radius === 10)!)!;
  assert.equal(axis.type, "cylinder");
  const f = current(base).features.at(-1)!;
  assert.ok(f.kind === "pattern" && f.spec.kind === "circular");
  const updated = commit(base, "Bore axis", putPattern(current(base), { ...f, spec: { ...f.spec, axis } }));
  const changes = { BoreDiameter: 22 };
  inspect((await engine.build(current(change(updated, changes)))).get("flange")!, changes);
  const downstream = await apply(engine, current(updated), "chamfer", 0.5,
    byRoles("outer:line:p2", "repeat:bolts:7:outer:circle:hole"), "lead", "flange");
  const next = commit(updated, "Finish slot 7", downstream);
  await engine.build(downstream);
  const before = encode(next);
  let accepted = next;
  for (const invalid of [{ HoleCount: 6 }, { BoltCircle: 130 }, { HoleDiameter: 30 }]) {
    await assert.rejects(async () => { accepted = (await regenerate(change(next, invalid), engine)).doc; });
    assert.equal(encode(accepted), before);
    assert.equal(k.shapeCount, 0);
  }
  assert.throws(() => change(next, { HoleCount: 3.5 }));
  await engine.build(current(change(next, { Thickness: 14 })));
  engine.dispose();
});

test("Two mirrored end pairs plus independent linear cuts make ten exact through holes", async () => {
  const engine = evaluator(k), doc = decode(encode(mountingPlate()));
  await engine.verifyHistory(doc);
  const s = (await engine.build(current(doc))).get("plate")!;
  near(s.volume, 76800 - 10 * 72 * Math.PI);
  const holes = s.topology.face.filter(f => f.type === "cylinder");
  assert.equal(holes.length, 10);
  for (const x of [-40,-20,0,20,40]) for (const y of [-25,25])
    assert.ok(holes.some(f => Math.hypot(f.centroid[0]-x, f.centroid[1]-y) < 1e-6));
  engine.dispose();
});

test("Replay a revolution Cut or Join without replicating the finished target", async () => {
  const engine = evaluator(k);
  for (const operation of ["cut", "join"] as const) {
    const z = operation === "cut" ? 4 : 10;
    const entities = polygon([[0,z],[3,z],[3,z+6],[0,z+6]]);
    const p = putSketch(assembly(plate), { plane: "XZ", id: "tool", name: "Tool", archived: false, visible: false,
      entities, constraints: [] });
    const seed = putRevolve(p, { kind: "turn", body: "A", target: "turned", name: "Turn", operation,
      inputs: ["sketch:tool","body:A"], profile: regions(entities)[0].ref,
      parameters: { axis: "vertical", angle: tau, direction: "forward" } }, undefined);
    const model = putPattern(seed, { kind: "pattern", body: "A", target: "row", name: "Row", operation,
      inputs: [], generator: "turn:turned", spec: { kind: "linear", axis: "X", count: 3, spacing: 15, reverse: true } });
    const s = (await engine.build(model)).get("A")!;
    near(s.volume, 120000 + (operation === "join" ? 1 : -1) * 3 * Math.PI * 9 * 6);
    assert.equal(s.topology.face.filter(f => f.type === "cylinder").length, 3);
  }
  engine.dispose();
});
