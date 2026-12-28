import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { Matrix4, Vector3 } from "three";
import type { Resolved } from "../lib/construction";
import { adapter } from "../lib/kernel";
import { datums, instances, patternInputs, patternSchema, type PatternSpec } from "../lib/patterns";
import { checkIsometry } from "../lib/placement";
import type { Reference } from "../lib/reference-schema";
import { regions } from "../lib/regions";
import { checkRevolution, resolveAxis, revolution, revolveSchema } from "../lib/revolve";
import { frames, tau, type Frame, type Sketch, type XYZ } from "../lib/sketch";
import { polygon } from "./profiles.fixture";

const support: Frame = { ...frames.YZ, origin: [10, 20, 30] };
const values = new Map<string, Resolved>([
  ["support", { kind: "plane", frame: support }],
  ["spindle", { kind: "axis", point: [10, 22, 31], direction: [0, 0, -1] }],
  ["row", { kind: "axis", point: [3, 4, 5], direction: [0, 1, 0] }],
  ["point", { kind: "point", point: [10, 22, 31] }],
]);
const axis = { datum: "spindle" };
const linear = { kind: "linear", axis, count: 2, spacing: 4, reverse: false } as const;
function moved(matrix: number[], point: XYZ, expected: XYZ) {
  checkIsometry(matrix);
  const transform = new Matrix4().fromArray([...matrix, 0, 0, 0, 1]).transpose();
  const actual = new Vector3(...point).applyMatrix4(transform);
  assert.ok(actual.distanceTo(new Vector3(...expected)) < 1e-9, `${actual.toArray()} vs ${expected}`);
}

test("Mirror uses the construction plane origin and offset in world space before changing frames", () => {
  const spec: PatternSpec = { kind: "mirror", plane: { datum: "support" }, offset: 2 };
  assert.deepEqual(patternInputs("body:seed", spec), ["body:seed", "datum:support"]);
  const from = new Matrix4().makeTranslation(15, 2, 3), into = new Matrix4().makeTranslation(1, 2, 3);
  const [copy] = instances(spec, from, into, undefined, values);
  moved(copy.matrix, [1, 2, 3], [7, 2, 3]);
});

test("Linear patterns use both datum directions, not axis origins, and preserve direction signs", () => {
  const spec = { ...linear, second: { axis: { datum: "row" }, count: 2, spacing: 7, reverse: true } };
  assert.deepEqual(patternInputs("body:b", spec, "turn:t"), ["body:b", "turn:t", "datum:spindle", "datum:row"]);
  assert.deepEqual(datums(spec), []);
  const copies = instances(spec, undefined, undefined, undefined, values);
  moved(copies[0].matrix, [1, 2, 3], [1, 2, -1]);
  moved(copies[2].matrix, [1, 2, 3], [1, -5, -1]);
  const parallel = { ...spec, second: { ...spec.second, axis } };
  assert.deepEqual(patternInputs("body:b", parallel), ["body:b", "datum:spindle"]);
  assert.throws(() => instances(parallel, undefined, undefined, undefined, values), /perpendicular/);
});

test("Circular pattern rotates about the translated, oriented construction axis", () => {
  const spec: PatternSpec = { kind: "circular", axis, angle: tau, count: 4, reverse: false };
  const copies = instances(spec, undefined, undefined, undefined, values);
  assert.equal(copies.length, 3);
  moved(copies[0].matrix, [12, 22, 9], [10, 20, 9]);
  moved(copies[2].matrix, [12, 22, 9], [10, 24, 9]);
});

test("Mixed references preserve semantic dependencies and reject missing, wrong-kind or prefixed IDs", () => {
  const edge: Reference = { version: 1, body: "box", kind: "edge", type: "line", roles: ["X+", "Z+"],
    producer: { kind: "Box" } };
  const spec = { ...linear, second: { axis: edge, count: 2, spacing: 7, reverse: false } };
  assert.deepEqual(datums(spec), [edge]);
  assert.deepEqual(patternInputs("body:b", spec), ["body:b", "datum:spindle", "body:box"]);
  assert.throws(() => instances(linear), /construction axis/);
  assert.throws(() => instances({ ...linear, axis: { datum: "point" } }, undefined, undefined, undefined, values), /axis/);
  assert.throws(() => instances({ kind: "mirror", plane: axis }, undefined, undefined, undefined, values), /plane/);
  assert.equal(patternSchema.safeParse({ ...linear, axis: { datum: "datum:spindle" } }).success, false);
  assert.equal(revolveSchema.shape.axis.safeParse({ datum: "spindle", line: "line1" }).success, false);
});

const sketch: Sketch = { id: "profile", name: "Profile", visible: true, archived: false, constraints: [],
  plane: "Datum", datum: "support", entities: polygon([[2, 0], [5, 0], [5, 8], [2, 8]]) };
const region = regions(sketch.entities)[0];
const parameters = { axis, angle: tau, direction: "forward" } as const;

test("Revolve uses the sketch world basis for a body-local tool and retains the signed axis", async () => {
  const recipe = revolution("XY", sketch, region, parameters, values, support);
  assert.equal(recipe.plane, "XY");
  assert.deepEqual(recipe.axis, [[2, 1], [2, 0]]);
  assert.deepEqual(resolveAxis(sketch, axis, values), recipe.axis);
  const kernel = await OcctKernel.init();
  try {
    const solid = adapter(kernel).build(recipe);
    assert.ok(Math.abs(solid.volume - Math.PI * 3 ** 2 * 8) < 1e-6);
    assert.deepEqual(solid.topology.face.map(f => f.type).sort(), ["cylinder", "plane", "plane"]);
    assert.equal(kernel.shapeCount, 0);
  } finally { kernel[Symbol.dispose](); }
});

test("Revolve rejects off-plane, tilted, missing and crossing datum axes", () => {
  const offset: Sketch = { ...sketch, plane: "XY", offset: 5 };
  assert.deepEqual(resolveAxis(offset, { datum: "row" }, values), [[3, 4], [3, 5]]);
  assert.throws(() => resolveAxis(sketch, { datum: "row" }, values), /sketch plane/);
  assert.throws(() => resolveAxis(sketch, { datum: "point" }, values), /construction axis/);
  assert.throws(() => resolveAxis(sketch, axis), /construction axis/);
  const edited = new Map(values);
  edited.set("spindle", { kind: "axis", point: [10, 24, 31], direction: [0.6, 0, 0.8] });
  assert.throws(() => resolveAxis(sketch, axis, edited), /sketch plane/);
  edited.set("spindle", { kind: "axis", point: [10, 24, 31], direction: [0, 0, 1] });
  assert.throws(() => checkRevolution(revolution(support, sketch, region, parameters, edited)), /crosses/);
});
