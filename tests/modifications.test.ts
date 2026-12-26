import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { latestState, modifications, type Modification } from "../lib/features";
import { Geometry } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { addBody, box, current, putModification, putSketch, replace, zero, type Part, type Project } from "../lib/model";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import type { Entity } from "../lib/sketch";
import { boundaryPaths, resolveSupport } from "../lib/support";
import { circle, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
const engine = new Geometry({ analyze: async items => regions(items),
  build: async jobs => jobs.map(j => adapter(k).build(j.recipe)), dispose() {} });
const part: Part = { id: "plate", name: "Plate", group: "Bodies", visible: true, shape: box(100, 60, 20),
  position: zero, rotation: zero, material: "Copper" };
const stock = addBody(current(blank()), part);
const near = (n: number, expected: number) => assert.ok(Math.abs(n - expected) < Math.max(1e-7, Math.abs(expected) * 1e-9),
  `${n} != ${expected}`);
const disk = (radius: number, x = 0, y = 0) => [circle("disk", [x, y], radius)];
async function attach(p: Project, role: string, id: string, entities: Entity[]) {
  const scene = await engine.build(p);
  const t = scene.get("plate")!.topology;
  const face = t.face.find(f => f.role === role);
  assert.ok(face, `${role} absent from ${t.face.map(f => f.role)}`);
  const ref = captureReference(p, "plate", t, face);
  const { support } = resolveSupport(p, scene, ref, scene.attachments);
  return putSketch(p, { id, plane: "UV", support, entities, constraints: [], name: id, visible: true, archived: false });
}
function apply(p: Project, id: string, depth?: number, join = false) {
  const s = p.sketches.at(-1)!;
  const common = { kind: "modify" as const, target: id, name: id, body: "plate",
    inputs: [`sketch:${s.id}`, latestState(p.features, "plate")] as [string, string], profile: regions(s.entities)[0].ref };
  const f: Modification = join
    ? { ...common, operation: "join", parameters: { mode: "one-sided", depth: depth!, direction: "positive" } }
    : { ...common, operation: "cut", parameters: depth === undefined ? { mode: "through", direction: "negative" }
      : { mode: "one-sided", depth, direction: "negative" } };
  return putModification(p, f);
}
async function chain(p: Project) {
  const boss = apply(await attach(p, "Z+", "bossSketch", disk(10)), "boss", 15, true);
  return apply(await attach(boss, "op:boss:end", "holeSketch", disk(4)), "hole");
}

test("boss cap supports a concentric through hole on translated, rotated and resized stock", async () => {
  const p = await chain(replace(stock, { ...part, position: [8, 10, -5], rotation: [0, 90, 0] }));
  for (const h of [20, 50]) {
    const scene = await engine.build(replace(p, { ...p.parts[0], shape: box(100, 60, h) }));
    const solid = scene.get("plate")!;
    near(solid.volume, 6000 * h + 1500 * Math.PI - 16 * Math.PI * (h + 15));
    assert.equal(scene.size, 1);
    near(scene.attachments.get("holeSketch")!.world.origin[0], 8 + h / 2 + 15);
    near(scene.attachments.get("holeSketch")!.world.normal[0], 1);
    assert.equal(boundaryPaths(scene.attachments.get("bossSketch")!, solid).length, 4);
    for (const role of ["Z+", "Z-", "op:boss:end", "op:hole:outer:circle:disk"])
      assert.equal(solid.topology.face.filter(f => f.role === role).length, 1, role);
    assert.equal(modifications(p.features, "plate")[1].parameters.mode, "through");
  }
});

test("four sequential holes preserve the trimmed parent and regenerate", async () => {
  let p = stock;
  for (let i = 0; i < 4; i++) {
    p = apply(await attach(p, "Z+", `s${i}`, disk(3, i % 2 ? 35 : -35, i < 2 ? 20 : -20)), `hole${i}`);
  }
  for (const h of [20, 50]) {
    const solid = (await engine.build(replace(p, { ...part, shape: box(100, 60, h) }))).get("plate")!;
    near(solid.volume, (6000 - 36 * Math.PI) * h);
    assert.equal(solid.topology.face.filter(f => f.type === "cylinder").length, 4);
    assert.equal(solid.topology.face.find(f => f.role === "Z+")!.boundaries, 5);
  }
});

test("a lost floor or split top fails explicitly without rebinding a dependent sketch", async () => {
  const pocket = apply(await attach(stock, "Z+", "pocket", disk(12)), "recess", 8);
  const p = await attach(pocket, "op:recess:end", "floor", disk(2));
  const scene = await engine.build(p);
  near(scene.attachments.get("floor")!.body.origin[2], 2);
  const cut = modifications(p.features, "plate")[0];
  await assert.rejects(engine.build(putModification(p, { ...cut, operation: "cut",
    parameters: { mode: "through", direction: "negative" } })), /floor on Plate.*disappeared/);
  const top = await attach(pocket, "Z+", "top", disk(4, 25));
  const slot = polygon([[-4, -35], [4, -35], [4, 35], [-4, 35]]);
  const changed = putSketch({ ...top, features: top.features.map(f => f.kind === "modify"
    ? { ...f, profile: regions(slot)[0].ref } : f) }, { ...top.sketches[0], entities: slot });
  await assert.rejects(engine.build(changed), /top on Plate.*split/);
  near(scene.get("plate")!.volume, 120000 - 1152 * Math.PI);
});
