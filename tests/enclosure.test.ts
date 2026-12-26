import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import type { Solid } from "../lib/kernel";
import { Enclosure } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";

let kernel: OcctKernel, model: Enclosure;
before(async () => {
  kernel = await OcctKernel.init();
  model = new Enclosure(evaluator(kernel));
  await model.base();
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
