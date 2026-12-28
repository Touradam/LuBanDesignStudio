import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box, cylinder } from "../lib/model";
import type { ShellStep } from "../lib/shell";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-6, `${a} vs ${b}`);
function shell(thickness: number, openings = ["Z+"], direction: ShellStep["direction"] = "inward", tube = false) {
  return adapter(k).build({ kind: "Chain", root: "body:A", base: tube ? cylinder(40,50) : box(120,80,32),
    steps: [{ operation: "shell", input: "body:A", target: "skin", openings, thickness, direction }] });
}

test("Shell A/B: exact box wall, floor, opening, cavity extents and multiple removals", () => {
  for (const t of [3,4]) {
    const s = shell(t);
    near(s.volume, t === 3 ? 62556 : 81408);
    const floor = s.topology.face.find(f => f.role === "wall:skin:Z-")!;
    near(floor.bounds.xmax-floor.bounds.xmin, 120-2*t);
    near(floor.bounds.ymax-floor.bounds.ymin, 80-2*t);
    near(s.bounds.zmax-floor.centroid[2], 32-t);
    near(floor.normal![2], 1);
    assert.equal(s.topology.face.find(f => f.role === "rim:skin:Z+")!.boundaries, 2);
    near(shell(t, ["Z+", "Z-"]).volume, (120*80-(120-2*t)*(80-2*t))*32);
  }
  near(shell(3, ["Z+"], "outward").volume, 126*86*35-120*80*32);
});
test("Shell C: analytic cylindrical offsets, failure recovery and cleanup", () => {
  const tube = shell(3, ["Z+"], "inward", true);
  near(tube.volume, Math.PI*(400*50-289*47));
  near(tube.topology.face.find(f => f.role === "wall:skin:barrel")!.radius!, 17);
  near(shell(3, ["Z+"], "outward", true).volume, Math.PI*(529*53-400*50));
  for (const t of [0, -2, 32, 45]) assert.throws(() => shell(t));
  for (const openings of [[], ["Z-", "Z-"], ["missing"]]) assert.throws(() => shell(3, openings));
  near(shell(3).volume, 62556);
  assert.equal(k.shapeCount, 0);
});
