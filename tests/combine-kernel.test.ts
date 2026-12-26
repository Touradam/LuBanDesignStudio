import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { booleanResult, volume } from "../lib/boolean";
import type { Combine } from "../lib/features";
import { readSolid } from "../lib/kernel";
import { placement, relativePlacement } from "../lib/placement";
import { transformTool } from "../lib/provenance";
import { Vector3 } from "three";
import { block, plate } from "./combine.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => k[Symbol.dispose]());
function scoped(run: () => void) {
  const mark = k.checkpoint();
  try { run(); } finally { k.releaseSince(mark); assert.equal(k.shapeCount, 0); }
}
function result(a: ShapeHandle, b: ShapeHandle, op: Combine["operation"]) {
  const { history, change } = booleanResult(k, a, b, op, "pair", volume(k, a), true);
  const solid = readSolid(k, history.result);
  assert.equal(k.subShapeCount(history.result, "solid"), 1);
  assert.ok(solid.indices.length && solid.topology.face.length);
  return { ...solid, change, shells: k.subShapeCount(history.result, "shell") };
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= Math.max(1e-7, Math.abs(b) * 1e-9), `${a} != ${b}`);

test("overlap conservation and both subtraction orders", () => scoped(() => {
  const a = k.makeBox(100, 60, 20), b = k.translate(k.makeBox(40, 40, 20), 80, 10, 0);
  const union = result(a, b, "union");
  near(union.change.before, 120000); near(union.change.toolVolume, 32000);
  near(union.change.overlap, 16000); near(union.volume, 136000);
  near(result(a, b, "intersect").volume, 16000);
  near(result(a, b, "subtract").volume, 104000);
  near(result(b, a, "subtract").volume, 16000);
}));

test("row-major rigid transforms agree with world-space placement and preserve unique tool faces", () => scoped(() => {
  const base = k.translate(k.makeBox(100, 60, 20), -50, -30, -10);
  const tool = k.translate(k.makeBox(20, 10, 40), -10, -5, -20);
  const roles = new Map(k.getSubShapes(tool, "face").map((_, i) => [i, `face${i}`]));
  const rotated = transformTool(k, tool, relativePlacement(plate, { ...block, position: [0, 0, 0],
    rotation: [0, 0, 45] }), roles, 8000);
  const cut = result(base, rotated.handle, "subtract");
  near(cut.volume, 116000);
  assert.equal(cut.topology.face.filter(f => Math.abs(Math.abs(f.normal?.[0] ?? 0) - Math.SQRT1_2) < 1e-9).length, 4);
  const a = { ...plate, position: [9, -14, 8], rotation: [12, -23, 48] } as typeof plate;
  const b = { ...block, position: [12, 8, -10], rotation: [-42, 25, 9] } as typeof block;
  const moved = transformTool(k, tool, relativePlacement(a, b), roles, 8000);
  const faces = k.getSubShapes(moved.handle, "face");
  assert.equal(moved.roles.size, 6);
  k.getSubShapes(tool, "face").forEach((h, i) => {
    const c = k.getSurfaceCenterOfMass(h);
    const id = [...moved.roles].find(([, role]) => role === `face${i}`)![0];
    const d = k.getSurfaceCenterOfMass(faces[id]);
    near(new Vector3(c.x, c.y, c.z).applyMatrix4(placement(b))
      .distanceTo(new Vector3(d.x, d.y, d.z).applyMatrix4(placement(a))), 0);
  });
  assert.throws(() => transformTool(k, tool, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], roles, 8000), /frame/);
}));

test("cavity shells, containment and identical-body policies", () => scoped(() => {
  const a = k.makeBox(100, 60, 40), b = k.translate(k.makeBox(80, 40, 20), 10, 10, 10);
  const hollow = result(a, b, "subtract");
  near(hollow.volume, 176000); assert.equal(hollow.shells, 2);
  const inner = result(a, b, "intersect");
  near(inner.volume, 64000);
  assert.deepEqual(inner.bounds, readSolid(k, b).bounds);
  assert.equal(inner.topology.face.length, 6);
  near(result(b, a, "intersect").volume, 64000);
  near(result(a, k.copy(a), "intersect").volume, 240000);
  assert.throws(() => result(a, b, "union"), /no material/);
  assert.throws(() => result(a, k.copy(a), "subtract"), /complete/);
}));

test("contact, near coincidence, thin overlap and disconnected outputs", () => scoped(() => {
  const a = k.makeBox(20, 20, 20);
  near(result(a, k.translate(a, 20, 0, 0), "union").volume, 16000);
  for (const [x, y, z] of [[21, 0, 0], [20 + 1e-8, 0, 0], [20, 20, 0], [20, 20, 20], [20, 0, 0]]) {
    const b = k.translate(a, x, y, z);
    if (x > 20 || y) assert.throws(() => result(a, b, "union"), /Disconnected/);
    for (const op of ["subtract", "intersect"] as const) assert.throws(() => result(a, b, op), /No measurable/);
  }
  assert.throws(() => result(a, k.translate(a, 20 - 1e-8, 0, 0), "intersect"), /No measurable/);
  near(result(a, k.translate(a, 20 - 1e-5, 0, 0), "intersect").volume, 0.004);
  assert.throws(() => result(a, k.translate(k.makeBox(2, 22, 22), 8, -1, -1), "subtract"), /splits/);
  const u = k.cut(a, k.translate(k.makeBox(10, 22, 20), 5, -1, 5));
  assert.throws(() => result(u, k.translate(a, 0, 0, 10), "intersect"), /multiple/);
}));
