import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import type { Solid } from "../lib/kernel";
import { Enclosure } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";

let kernel: OcctKernel, model: Enclosure;
before(async () => {
  kernel = await OcctKernel.init();
  model = await Enclosure.build(evaluator(kernel));
});
afterEach(() => assert.equal(kernel.shapeCount, 0));
after(() => { model.engine.dispose(); kernel[Symbol.dispose](); });

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= Math.max(5e-7, Math.abs(expected) * 1e-9), `${actual} != ${expected}`);
}
function bounds({ bounds: b }: Pick<Solid, "bounds">, ...expected: number[]) {
  assert.equal(expected.length, 6);
  [b.xmin, b.xmax, b.ymin, b.ymax, b.zmin, b.zmax].forEach((v, i) => near(v, expected[i]));
}
function face(s: Solid, role: string) {
  const faces = s.topology.face.filter(f => f.role === role);
  assert.equal(faces.length, 1, role);
  return faces[0];
}
async function stage(label: string, body = "base") {
  const revision = model.doc.revisions.find(r => r.label === label);
  assert.ok(revision, label);
  return (await model.engine.build(revision.project)).get(body)!;
}

test("enclosure: centered pad, wall offsets and blind floor", async () => {
  const pad = await stage("Enclosure base");
  near(pad.volume, 307200);
  bounds(pad, -60, 60, -40, 40, 0, 32);
  const shell = await stage("Electronics cavity");
  near(shell.volume, 62556);
  near(pad.volume - shell.volume, 244644);
  bounds(shell, -60, 60, -40, 40, 0, 32);
  bounds(face(shell, "start"), -60, 60, -40, 40, 0, 0);
  bounds(face(shell, "op:cavity:end"), -57, 57, -37, 37, 3, 3);
  for (let i = 0; i < 4; i++) {
    const wall = `outer:line:p${i}`;
    const outer = face(shell, wall), inner = face(shell, `op:cavity:${wall}`);
    const axis = i % 2 ? 0 : 1;
    near(Math.abs(outer.centroid[axis] - inner.centroid[axis]), 3);
    near(inner.bounds.zmin, 3); near(inner.bounds.zmax, 32);
  }
});

function mounts(s: Solid, floor: number, boss = 4, bore = 1.5, beveled = true) {
  for (const [i, [x, y]] of [[-46, -26], [46, -26], [46, 26], [-46, 26]].entries()) {
    const outer = i ? 4 : boss, inner = i ? 1.5 : bore;
    const cylinder = face(s, `op:boss${i + 1}:outer:circle:disk`);
    near(cylinder.radius!, outer);
    bounds(cylinder, x - outer, x + outer, y - outer, y + outer, floor, floor + 8);
    const hole = face(s, `op:bore${i + 1}:outer:circle:disk`);
    near(hole.radius!, inner);
    bounds(hole, x - inner, x + inner, y - inner, y + inner, floor + 2, floor + (beveled ? 7.5 : 8));
    const end = face(s, `op:bore${i + 1}:end`);
    near(end.area, Math.PI * inner ** 2);
    near(end.centroid[0], x); near(end.centroid[1], y); near(end.centroid[2], floor + 2);
    if (beveled) {
      const cone = s.topology.face.find(f => f.type === "cone" && Math.hypot(f.centroid[0] - x, f.centroid[1] - y) < 1e-6);
      assert.ok(cone);
      const r = inner + 0.5;
      bounds(cone, x - r, x + r, y - r, y + r, floor + 7.5, floor + 8);
      assert.ok(cone.edges.some(id => s.topology.edge[id].radius === r));
    }
  }
}

test("enclosure: four fused bosses and blind bores leave 2 mm over the floor", async () => {
  const stock = await stage("PCB boss 4"), drilled = await stage("Blind hole 4");
  near(stock.volume - 62556, 512 * Math.PI);
  near(stock.volume - drilled.volume, 54 * Math.PI);
  for (const change of drilled.changes!.slice(1))
    near(change.after - change.before, (change.id.startsWith("boss") ? 128 : -13.5) * Math.PI);
  mounts(drilled, 3, 4, 1.5, false);
  near(face(drilled, "start").area, 9600);
});

test("enclosure: connector penetrates only the front wall at Z16", async () => {
  const s = await stage("Connector clearance");
  near((await stage("Blind hole 4")).volume - s.volume, 120);
  near(face(s, "outer:line:p2").area, 120 * 32);
  near(face(s, "outer:line:p0").area, 120 * 32 - 40);
  near(face(s, "op:cavity:outer:line:p0").area, 114 * 29 - 40);
  for (const [i, z] of [[0, 14], [2, 18]])
    bounds(face(s, `op:port:outer:line:p${i}`), -5, 5, -40, -37, z, z);
});

const loss = 4 - Math.PI;
// Frustum volume minus the already empty cylindrical portion.
const lead = (r: number) => Math.PI * (r * 0.5 ** 2 + 0.5 ** 3 / 3);
const baseVolume = 62556 + 458 * Math.PI - 120 - loss * (25 * 32 - 4 * 29) - 4 * lead(1.5);
function corners(s: Solid, r: number, bottom: number, top: number, width = 120, depth = 80) {
  const rounds = s.topology.face.filter(f => f.type === "cylinder" && f.radius === r
    && Math.abs(f.bounds.zmax - top) < 1e-6);
  assert.equal(rounds.length, 4);
  for (const f of rounds) {
    near(f.area, Math.PI / 2 * r * (top - bottom));
    near(f.bounds.zmin, bottom);
    const x = Math.max(Math.abs(f.bounds.xmin), Math.abs(f.bounds.xmax));
    const y = Math.max(Math.abs(f.bounds.ymin), Math.abs(f.bounds.ymax));
    near(x, width / 2); near(y, depth / 2);
    near(f.bounds.xmax - f.bounds.xmin, r); near(f.bounds.ymax - f.bounds.ymin, r);
  }
}
test("enclosure: matching corner centers and four conical hole entries", async () => {
  const s = await stage("Hole lead-ins");
  near(s.volume, baseVolume);
  const changes = s.finishes!;
  assert.deepEqual(changes.map(c => c.affected), [4, 4, 4]);
  [-loss * 25 * 32, loss * 4 * 29, -4 * lead(1.5)].forEach((v, i) => near(changes[i].after - changes[i].before, v));
  corners(s, 5, 0, 32); corners(s, 2, 3, 32, 114, 74);
  mounts(s, 3);
});

const lidArea = 120 * 80 - loss * 25 - 6 * 60;
function vents(s: Solid, z: number, thickness: number) {
  bounds(s, -60, 60, -40, 40, z, z + thickness);
  near(s.volume, lidArea * thickness);
  corners(s, 5, z, z + thickness);
  for (const cap of ["start", "end"]) {
    near(face(s, cap).area, lidArea);
    assert.equal(face(s, cap).boundaries, 7);
  }
  assert.equal(s.changes!.length, 6);
  s.changes!.forEach((c, i) => {
    const y = 6 * i - 15;
    near(c.before - c.after, 60 * thickness);
    for (const [j, v] of [[0, y - 1], [2, y + 1]])
      bounds(face(s, `op:vent${i + 1}:outer:line:p${j}`), -15, 15, v, v, z, z + thickness);
  });
}

test("enclosure: independent lid, zero overlap and six full-depth ventilation slots", async () => {
  const scene = await model.engine.build(model.project);
  assert.equal(scene.size, 2);
  const base = scene.get("base")!, lid = scene.get("lid")!;
  near(base.volume, baseVolume);
  near((await stage("Enclosure lid", "lid")).volume, 28800);
  near((await stage("Round lid corners", "lid")).volume - lid.volume, 1080);
  vents(lid, 32, 3);
  // With identity placements, separating Z bounds prove no positive-volume intersection.
  for (const p of model.project.parts) {
    assert.deepEqual(p.position, [0, 0, 0]); assert.deepEqual(p.rotation, [0, 0, 0]);
  }
  near(base.bounds.zmax, lid.bounds.zmin);
  near(base.bounds.zmax, 32);
  assert.equal(scene.attachments.size, 17);
  assert.equal(model.project.sketches.length, 18);
  assert.equal(model.project.features.length, 43);
});
