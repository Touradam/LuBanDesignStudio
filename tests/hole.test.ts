import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box } from "../lib/model";
import type { Hole } from "../lib/hole";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-6, `${a} vs ${b}`);
const simple = { type: "simple", diameter: 6, mode: "through", u: 12, v: -4 } as const;
function drill(hole: Hole, face = "Z+") {
  return adapter(k).build({ kind: "Chain", root: "body:A", base: box(100,60,12),
    steps: [{ operation: "cut", input: "body:A", target: "bore", face, hole }] });
}

test("D/E: exact through and flat-bottom blind holes use projected local coordinates", () => {
  const through = drill(simple);
  near(through.volume, 72000-108*Math.PI);
  const shaft = through.topology.face.find(f => f.role === "drill:bore:shaft")!;
  near(shaft.radius!, 3); near(shaft.centroid[0],12); near(shaft.centroid[1],-4);
  near(shaft.area, 72*Math.PI);
  const blind = drill({ ...simple, mode: "blind", depth: 8 });
  near(blind.volume, 72000-72*Math.PI);
  const floor = blind.topology.face.find(f => f.role === "drill:bore:floor")!;
  near(floor.centroid[2],-2); near(floor.area,9*Math.PI);
  near(drill({ ...simple, v: 0 }, "X-").volume,72000-900*Math.PI);
});
test("Reject edge breakout, excess blind depth and invalid dimensions", () => {
  for (const u of [47,49,90]) assert.throws(() => drill({ ...simple, u }), /clearance/);
  assert.throws(() => drill({ ...simple, mode: "blind", depth: 12 }), /breaks through/);
  assert.throws(() => drill({ ...simple, diameter: -5 }));
  assert.throws(() => drill({ ...simple, depth: 4 }));
  assert.equal(k.shapeCount, 0);
});
