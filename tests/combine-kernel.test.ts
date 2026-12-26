import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { booleanResult, volume } from "../lib/boolean";
import type { Combine } from "../lib/features";
import { readSolid } from "../lib/kernel";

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
