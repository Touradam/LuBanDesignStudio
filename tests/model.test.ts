import { test } from "node:test";
import assert from "node:assert/strict";
import { current, commit, decode, encode, jump, replace, historyLimit, maxBytes, shapeSchema, box, cylinder } from "../lib/model";
import { sample } from "../lib/sample";
import { execute, parseShortcut } from "../lib/commands";

const doc = sample();
const project = current(doc);
const lid = project.parts.find(p => p.id === "lid")!;

test("native save restores dimensions, placements, revisions and redo cursor", () => {
  const before = jump(doc, 2);
  assert.deepEqual(decode(encode(before)), before);
  assert.deepEqual(current(jump(before, doc.index)), project);
});

test("untrusted documents fail closed", () => {
  for (const bad of [
    { ...doc, format: "luban/12" }, { ...doc, format: "luban/5", faceIndex: 1 }, { ...doc, faceIndex: 1 },
    { ...doc, index: 99 }, { ...doc, code: "run" },
    { ...doc, index: 0, revisions: [{ label: "Bad", project: { ...project, parts: [lid, lid] } }] },
  ]) assert.throws(() => decode(JSON.stringify(bad)));
  assert.throws(() => decode(" ".repeat(maxBytes + 1)));
  assert.throws(() => decode("{"));
});

test("rejects degenerate dimensions, overlarge fillets and impossible bores", () => {
  for (const shape of [box(0, 1, 2), cylinder(-2, 5), cylinder(8, 2, 8), box(5, 2, 2, 1),
    box(6, 6, 6, 0, 15), cylinder(Infinity, 3), box(NaN, 2, 3)]) {
    assert.throws(() => shapeSchema.parse(shape));
  }
});

test("new edit after undo discards redo; long sessions retain bounded history", () => {
  let branch = commit(jump(doc, 1), "Rename", { ...project, name: "Branch" });
  assert.equal(branch.revisions.length, 3);
  assert.equal(jump(branch, 3), branch);
  assert.deepEqual(current(jump(branch, 1)), current(jump(doc, 1)));
  for (let i = 0; i < 50; i++) branch = commit(branch, `Edit ${i}`, project);
  assert.equal(branch.index, historyLimit - 1);
  assert.equal(branch.revisions[0].label, `Edit ${50 - historyLimit}`);
});

test("command registry bounds the operation, parameters and host-selected target", () => {
  const change = execute(lid, parseShortcut("Make it 20% smaller"));
  const updated = replace(project, change);
  assert.equal(change.shape.kind === "Box" && change.shape.width, 164 * 0.8);
  assert.deepEqual(current(doc), project);
  assert.notDeepEqual(updated, project);
  assert.equal(execute(lid, parseShortcut("Use ABS")).material, "ABS");
  assert.throws(() => execute(lid, { operation: "scale", factor: 2, id: "base" }));
  assert.throws(() => execute(lid, parseShortcut("Bore 5 mm")));
  assert.throws(() => execute(lid, parseShortcut("Fillet 8 mm")));
  assert.throws(() => execute(lid, { operation: "eval" }));
  assert.throws(() => parseShortcut("Use ABS and cut an opening"));
  assert.throws(() => replace(project, { ...lid, id: "missing" }));
});
