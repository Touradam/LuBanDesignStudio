import { test } from "node:test";
import assert from "node:assert/strict";
import { checkedFrame, placedFrame } from "../lib/placement";
import { frames, local, projectPoint, signedDistance, vectorIn, world, type XYZ } from "../lib/sketch";
import { box, type Part } from "../lib/model";

test("rigid frames: right handed, reversible, signed offsets, vectors ignore translation", () => {
  const part: Part = { name: "Stock", id: "block", group: "Bodies", material: "ABS", visible: true,
    shape: box(100, 60, 20), position: [300, -15, 9], rotation: [34, 71, -120] };
  const near = (p: XYZ, q: XYZ) => assert.ok(p.every((n, i) => Math.abs(n - q[i]) < 1e-10));
  for (const frame of Object.values(frames)) {
    const basis = placedFrame(part, frame);
    const p = world(basis, [12, 25], -4);
    near(local(basis, p), [12, 25, -4]);
    near(projectPoint(basis, p), world(basis, [12, 25]));
    near(vectorIn(basis, [0, 0, 1]), basis.normal);
    assert.ok(Math.abs(signedDistance(basis, p) + 4) < 1e-10);
    assert.throws(() => checkedFrame({ ...basis, v: basis.u }));
    assert.throws(() => checkedFrame({ ...basis, u: basis.v, v: basis.u }));
    assert.throws(() => checkedFrame({ ...basis, normal: [NaN, 0, 0] }));
  }
});
