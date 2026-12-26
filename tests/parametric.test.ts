import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { test } from "node:test";
import type { Constraint, Dimension } from "../lib/constraint-schema";
import { active, draw, record, translate, travel } from "../lib/drawing";
import { layout, measureDimension } from "../lib/equations";
import { commit, current, decode, encode, jump, phaseTwoKey, putSketch, storageKey } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { automatic } from "../lib/relations";
import { sample } from "../lib/sample";
import { type Sketch } from "../lib/sketch";
import { settle } from "../lib/sketch-transaction";
import { solve, SolveError } from "../lib/solver";

let counter = 0;
const makeId = () => String(counter++);
const entities = draw("rectangle", [[0, 0], [100, 60]], false, makeId);
const plain: Sketch = { name: "Base", id: "outline", plane: "YZ", visible: false, archived: true, entities, constraints: [] };
const rules = automatic("rectangle", entities, [0, 0]);
const driver: Dimension = { id: "width", type: "length", version: 1, refs: [{ entity: "0" }], label: [40, -10], value: 100 };
const ref: Dimension = { ...driver, id: "reading", label: [40, -15], value: null };
const target: Constraint = { id: "pin", type: "fixed", version: 1, refs: [{ entity: "0", anchor: "a" }], target: [0, 0] };
const defined = { ...plain, constraints: [...rules, target, driver, ref] };

test("v2 retains every revision, archived geometry, placements, IDs and storage bytes, with no inferred rules", () => {
  const starter = sample();
  const first = commit(starter, "Legacy rectangle", putSketch(current(starter), plain));
  const doc = jump(commit(first, "Renamed", putSketch(current(first), { ...plain, name: "After" })), first.index);
  const text = JSON.stringify(legacyDocument(doc, 2), (k, v) => k === "constraints" ? undefined : v);
  const map = new Map([[phaseTwoKey, text]]);
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k, v) };
  const slot = new ProjectSlot();
  const migrated = slot.read(store)!;
  assert.deepEqual(migrated, doc);
  slot.accept(); slot.write(store, encode(migrated));
  assert.equal(map.get(phaseTwoKey), text);
  assert.deepEqual(decode(map.get(storageKey)!), doc);
  const edited = settle({ sketch: current(migrated).sketches[0], drives: [translate(entities[0], [2, 3])] });
  assert.deepEqual(edited.sketch.entities.slice(1), entities.slice(1));
  assert.equal(edited.analysis.dof, 16);
  assert.throws(() => decode(JSON.stringify(legacyDocument(doc, 2))));
});

test("native dimensions and every revision are checked, including inactive and archived sketches", () => {
  const starter = sample();
  const doc = commit(starter, "Driven", putSketch(current(starter), defined));
  const restored = decode(encode(jump(doc, 0)));
  assert.deepEqual(current(jump(restored, doc.index)).sketches, [defined]);
  for (const patch of [{ value: 99 }, { value: "99" }, { version: 2 }, { refs: [{ entity: "gone" }] },
    { refs: [{ entity: "0", anchor: "a" }] }, { id: "pin" }, { unexpected: 1 }]) {
    const corrupt = JSON.stringify(restored, (_, v) => v?.id === "width" ? { ...v, ...patch } : v);
    assert.throws(() => decode(corrupt));
  }
  const corrupt = JSON.stringify(restored, (_, v) => v?.id === "reading" ? { ...v, refs: [{ entity: "gone" }] } : v);
  const entries = new Map([[storageKey, corrupt]]);
  const store = { getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, v: string) => entries.set(k, v) };
  const slot = new ProjectSlot();
  assert.throws(() => slot.read(store), /Missing entity/);
  assert.equal(slot.raw, corrupt);
  slot.write(store, encode(starter));
  assert.ok([...entries].some(([k, v]) => k.startsWith("luban:recovery:") && v === corrupt));
});

test("reference conversion, automatic relations, moves and label changes are atomic across 100 history cycles", () => {
  let draft = { index: 0, steps: [{ ...plain, entities: [] } as Sketch] };
  const accept = (args: Parameters<typeof settle>[0]) => {
    const result = settle(args);
    assert.equal(result.report.closed.length, 1);
    draft = record(draft, result.sketch);
  };
  accept({ sketch: { ...plain, constraints: rules } });
  accept({ sketch: defined });
  const resized = { ...defined, constraints: [...rules, target, { ...driver, value: 150 }, ref] };
  accept({ sketch: resized });
  assert.equal(measureDimension(ref, layout(active(draft).entities)), 150);
  accept({ sketch: active(draft), rigid: true, drives: [translate(active(draft).entities[2], [0, 10])] });
  const moved = active(draft);
  accept({ sketch: { ...moved, constraints: [...moved.constraints.slice(0, -1), { ...ref, label: [0, 20] }] }, preserve: true });
  assert.deepEqual(active(draft).entities, moved.entities);
  accept({ sketch: { ...moved, constraints: [...rules, target, { ...driver, value: null }, ref] }, preserve: true });
  accept({ sketch: { ...moved, constraints: rules }, preserve: true });
  const snapshot = structuredClone(draft);
  assert.throws(() => accept({ sketch: { ...defined, constraints: [...defined.constraints, { ...ref, id: "conflict", value: 11 }] } }), /Conflict/);
  assert.throws(() => record(draft, resized), /Unsatisfied/);
  for (let cycle = 0; cycle < 100; cycle++) {
    for (let i = draft.index - 1; i >= 0; i--) {
      draft = travel(draft, -1);
      assert.deepEqual(active(draft), snapshot.steps[i]);
    }
    while (draft.index < snapshot.index) draft = travel(draft, 1);
  }
  assert.deepEqual(draft, snapshot);
});

test("polyline links are explicit, diagnostics isolate conflicts and rank ambiguity fails closed", () => {
  const a = entities[0], b = entities[1];
  const links = automatic("polyline", [b], [100, 0], a);
  assert.equal(links.length, 1);
  assert.equal(automatic("polyline", [b], [50, 0], a).length, 0);
  const connected = solve([a, b], links, [translate(a, [30, -20])], true);
  assert.ok(connected.entities[1].kind === "line");
  assert.deepEqual(connected.entities[1].a, [130, -20]);
  const other: Constraint = { ...target, id: "other", refs: [{ entity: "2", anchor: "a" }], target: [100, 60] };
  assert.throws(() => solve(entities, [target, other, { ...target, id: "clash", target: [20, 10] }]),
    (err: SolveError) => err.state === "conflict" && !err.implicated.some(c => c.id === "other"));
  assert.throws(() => solve([a], [driver, { ...driver, id: "x", type: "dx",
    refs: [{ entity: a.id, anchor: "a" }, { entity: a.id, anchor: "b" }] }]), /Singular distance/);
  assert.throws(() => solve([a], [{ id: "h", version: 1, type: "horizontal", refs: [{ entity: a.id }] },
    { id: "v", version: 1, type: "vertical", refs: [{ entity: a.id }] }]), /Conflict/);
  const pair = [a, b].map(item => ({ entity: item.id })) as [{ entity: string }, { entity: string }];
  assert.throws(() => solve([a, b], [{ id: "p", version: 1, type: "parallel", refs: pair },
    { id: "n", version: 1, type: "perpendicular", refs: pair }]), /Conflict/);
});

test("independent constrained profiles stay isolated; oversized nonlinear blocks fail without a partial result", () => {
  const more = draw("rectangle", [[200, 0], [300, 60]], false, makeId);
  const result = solve([...entities, ...more], [...rules, target, { ...driver, value: 150 }, ...automatic("rectangle", more, [200, 0])]);
  assert.deepEqual(result.entities.slice(4), more);
  const repeated = Array.from({ length: 129 }, (_, i) => ({ ...driver, id: `L${i}` }));
  assert.throws(() => settle({ sketch: { ...plain, constraints: repeated } }), /Nonlinear group too large/);
});
