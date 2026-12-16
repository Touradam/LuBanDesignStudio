import assert from "node:assert/strict";
import { test } from "node:test";
import { active, draw, lineLength, preciseEnd, record, references, snap, translate, travel } from "../lib/drawing";
import { profiles } from "../lib/profiles";
import { arc, entitySchema, local, planes, world, type Entity, type Sketch, type XY } from "../lib/sketch";

let n = 0;
const id = () => String(++n);
const origin: XY = [0, 0];
const line = (a: XY, b: XY) => draw("line", [a, b], false, id)[0];
const rect = draw("rectangle", [origin, preciseEnd("rectangle", origin, 100, 60)], false, id);
const circle = draw("circle", [[50, 30], [65, 30]], false, id)[0];
const arch = draw("arc", [[0, 0], [1, 1], [2, 0]], false, id)[0];
const draft: Sketch = { id: "s", name: "Sketch", plane: "YZ", entities: rect, constraints: [], visible: true, archived: false };

test("orthonormal plane frames map both ways including signed normal offset", () => {
  assert.deepEqual(world("XY", [5, 10], 2), [5, 10, 2]);
  assert.deepEqual(world("XZ", [5, 10], 2), [5, -2, 10]);
  assert.deepEqual(world("YZ", [5, 10], 2), [2, 5, 10]);
  for (const p of planes) assert.deepEqual(local(p, world(p, [-3.5, 2], -8)), [-3.5, 2, -8]);
});
test("100 by 60 rectangles and R15 circles are exact; line edits preserve direction", () => {
  assert.deepEqual(rect.map(e => e.kind === "line" && e.a), [origin, [100, 0], [100, 60], [0, 60]]);
  const centered = draw("center", [[50, 30], preciseEnd("center", [50, 30], 100, 60)], false, id);
  assert.deepEqual(centered.map(e => e.kind === "line" && e.a), rect.map(e => e.kind === "line" && e.a));
  assert.equal(circle.kind === "circle" && circle.radius, 15);
  const e = line([1, 1], [4, 5]);
  assert.equal(e.kind, "line");
  const next = lineLength(e, 10);
  assert.ok(next.kind === "line" && Math.hypot(next.b[0] - 7, next.b[1] - 9) < 1e-10);
});
test("signed arcs choose the branch through the middle point", () => {
  const a = arc([0, 0], [1, 1], [2, 0]);
  assert.deepEqual(a.center, [1, 0]);
  assert.equal(a.radius, 1);
  assert.equal(a.sweep, -Math.PI);
  assert.equal(arc([1, 0], [0, -1], [0, 1]).sweep, -Math.PI * 1.5);
  assert.throws(() => arc(origin, [1, 1], [2, 2]));
});
test("reject degenerate and non-finite geometry", () => {
  assert.throws(() => line(origin, origin), /Zero-length/);
  assert.throws(() => draw("circle", [origin, origin], false, id));
  assert.throws(() => draw("rectangle", [origin, [0, 20]], false, id));
  assert.throws(() => entitySchema.parse({ ...circle, radius: Infinity }));
  assert.throws(() => preciseEnd("rectangle", origin, 100, -10));
  assert.throws(() => draw("point", [[50001, 0]], false, id));
});
test("snap priority, screen tolerance and temporary axis inference", () => {
  const refs = references([...rect, circle]);
  assert.equal(snap([1, 1], refs, 4, 10).label, "Origin");
  assert.equal(snap([99, 1], refs, 4, 0).label, "Endpoint");
  assert.equal(snap([49, 1], refs, 4, 0).label, "Midpoint");
  assert.equal(snap([50, 31], refs, 4, 0).label, "Center");
  assert.equal(snap([50, 31], refs, 20, 0).label, "");
  assert.deepEqual(snap([20.5, 39], refs, 4, 10).point, [20, 40]);
  assert.deepEqual(snap([18, 1], refs, 4, 0, origin).point, [18, 0]);
  assert.deepEqual(snap([1, 18], refs, 4, 0, origin).point, [0, 18]);
});
test("closed boundaries, arcs, open chains and construction exclusion", () => {
  const guide = { ...line([-5, 20], [110, 20]), construction: true };
  assert.equal(profiles([...rect, guide, circle]).closed.length, 2);
  assert.equal(profiles([...rect.slice(1), guide]).open.length, 1);
  assert.equal(profiles([arch, line([2, 0], origin)]).closed.length, 1);
  assert.equal(profiles([guide]).closed.length, 0);
});
test("reject crossings, duplicate edges, overlaps, T branches and tangent circles", () => {
  const bow: XY[] = [[0, 0], [5, 5], [0, 5], [5, 0]];
  const cases: Entity[][] = [
    bow.map((p, i) => line(p, bow[(i + 1) % 4])),
    [...rect, line([100, 0], origin)], [line(origin, [5, 0]), line([2, 0], [7, 0])],
    [...rect, line(origin, [-1, 0])], [arch, line([1, 0], [1, 2])],
    [circle, { ...translate(circle, [30, 0]), id: id() }],
    [circle, line([20, 30], [80, 30])], [circle, { ...circle, id: id() }],
  ];
  for (const items of cases) {
    const report = profiles(items);
    assert.ok(report.invalid.length > 0 && report.issues.length > 0);
    assert.equal(report.closed.length, 0);
  }
});
test("draft movement, removal, failure, undo, redo and branch isolation", () => {
  const original = { steps: [draft], index: 0 };
  const moved = record(original, { ...draft, entities: rect.map(e => translate(e, [2, 4])) });
  const removed = record(moved, { ...draft, entities: [] });
  assert.deepEqual(active(travel(removed, -1)), active(moved));
  assert.deepEqual(active(travel(travel(removed, -1), 1)).entities, []);
  assert.throws(() => record(moved, { ...draft, entities: rect.map(e => translate(e, [50001, 0])) }));
  assert.equal(record(travel(removed, -2), draft).steps.length, 2);
  assert.deepEqual(active(original), draft);
});
