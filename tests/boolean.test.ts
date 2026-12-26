import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import type { Step } from "../lib/boolean";
import { adapter } from "../lib/kernel";
import { box } from "../lib/model";
import { regions } from "../lib/regions";
import { frames, type Entity } from "../lib/sketch";
import { cap, circle, polygon } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
function tool(entities: Entity[], depth: number, operation: Step["operation"] = "join", z = 10): Step {
  return { target: operation, operation, region: regions(entities)[0],
    plane: { ...frames.XY, origin: [0, 0, z] },
    parameters: { mode: "one-sided", depth, direction: operation === "cut" ? "negative" : "positive" } };
}
const rect = (x: number, y: number) => polygon([[-x, -y], [x, -y], [x, y], [-x, y]]);
const disk = (r: number, x = 0) => [circle("disk", [x, 0], r)];
const build = (...steps: Step[]) => adapter(k).build({ kind: "Chain", base: box(100, 60, 20), steps, preview: true });
function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) <= Math.max(1e-7, Math.abs(b) * 1e-9), `${a} != ${b}`);
}

test("coplanar rectangular and round bosses fuse, blind pocket leaves 12 mm of stock", () => {
  const boss = build(tool(rect(10, 10), 10));
  near(boss.volume, 124000);
  assert.ok(boss.delta?.indices.length && boss.original?.indices.length);
  near(boss.changes![0].overlap, 0);
  near(build(tool(disk(10), 15)).volume, 120000 + 1500 * Math.PI);
  const pocket = build(tool(rect(20, 10), 8, "cut"));
  near(pocket.volume, 113600);
  const floor = pocket.topology.face.find(f => f.type === "plane" && Math.abs(f.area - 800) < 1e-6)!;
  near(floor.centroid[2] - pocket.bounds.zmin, 12);
  near(floor.normal![2], 1);
});

test("partial overlap, mixed curves, polygon and material islands obey exact volume balance", () => {
  const overlap = build(tool(rect(10, 10), 15, "join", 5));
  near(overlap.changes![0].overlap, 2000);
  near(overlap.volume, 120000 + 6000 - 2000);
  const annulus = [...disk(10), circle("hole", [0, 0], 5)];
  for (const op of ["join", "cut"] as const) {
    const sign = op === "join" ? 1 : -1;
    near(build(tool(cap, 5, op)).volume, 120000 + sign * 250 * Math.PI);
    near(build(tool(annulus, 5, op)).volume, 120000 + sign * 375 * Math.PI);
    near(build(tool(polygon([[0, 0], [10, 5], [0, 10]]), 5, op)).volume, 120000 + sign * 250);
  }
  near(build(tool(disk(3, 25), 25, "cut"), tool(annulus, 5)).volume, 120000 + (375 - 180) * Math.PI);
});

test("Through All follows stock thickness and signed axis; symmetric joins and cuts span both sides", () => {
  for (const h of [20, 50, 10000]) {
    const step = tool(disk(5), 1, "cut", h / 2);
    step.parameters = { mode: "through", direction: "negative" };
    const solid = adapter(k).build({ kind: "Chain", base: box(100, 60, h), steps: [step] });
    near(solid.volume, (6000 - 25 * Math.PI) * h);
    assert.ok(solid.changes![0].depth > h);
    const wall = solid.topology.face.find(f => f.type === "cylinder")!;
    near(wall.bounds.zmax - wall.bounds.zmin, h);
    assert.ok(!("depth" in step.parameters));
  }
  const side = tool(disk(5), 1, "cut");
  side.parameters = { mode: "through", direction: "positive" };
  assert.throws(() => build(side), /away|misses/);
  side.plane = { ...frames.YZ, origin: [-50, 0, 0] };
  near(build(side).volume, 120000 - 2500 * Math.PI);
  assert.throws(() => build({ ...side, operation: "join" }), /only available/);
  for (const op of ["join", "cut"] as const) {
    const step = tool(rect(10, 10), 1, op);
    step.parameters = { mode: "symmetric", depth: 10, direction: "positive" };
    near(build(step).volume, op === "join" ? 122000 : 118000);
  }
});

test("reject disjoint, empty, no-op, zero-depth, edge-only and multi-solid outcomes", () => {
  assert.throws(() => build(tool(disk(5, 80), 5)), /Disconnected/);
  assert.throws(() => build(tool(disk(5, 80), 5, "cut")), /misses/);
  assert.throws(() => build(tool(rect(60, 40), 25, "cut")), /complete/);
  assert.throws(() => build(tool(rect(2, 40), 25, "cut")), /splits/);
  assert.throws(() => build(tool(disk(5), 3, "join", 0)), /no material/);
  assert.throws(() => build(tool(disk(5), 0, "cut")));
  assert.throws(() => build(tool(polygon([[50, 0], [60, 0], [60, 10], [50, 10]]), 10)), /Disconnected/);
});
