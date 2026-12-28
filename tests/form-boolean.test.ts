import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import type { FormRecipe } from "../lib/boolean";
import { adapter } from "../lib/kernel";
import { box } from "../lib/model";
import { regions } from "../lib/regions";
import { frames } from "../lib/sketch";
import { circle } from "./profiles.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount,0); k[Symbol.dispose](); });
const region = regions([circle("disk",[0,0],5)])[0];
const forms: FormRecipe[] = [
  { kind:"Sweep", plane:"XY", region, orientation:"normal", reverse:false, pathPlane:"XZ",
    path:[{ kind:"line", id:"rail", a:[0,0], b:[0,20], construction:false }] },
  { kind:"Loft", ruled:true, sections:[{ plane:"XY", region, seam:0 },
    { plane:{ ...frames.XY, origin:[0,0,20] }, region, seam:0 }] },
];
for (const form of forms) test(`${form.kind} joins and cuts against an independently measured intersection`, () => {
  const mark = k.checkpoint();
  try {
    const stock = k.translate(k.makeBox(30,30,20),-15,-15,-10);
    const expected = k.getVolume(k.common(stock,k.makeCylinder(5,20)));
    assert.ok(Math.abs(expected-250*Math.PI)<1e-6);
    const engine = adapter(k);
    for (const operation of ["join","cut"] as const) {
      const s = engine.build({ kind:"Chain", root:"body:A", base:box(30,30,20),
        steps:[{ form, operation, target:"feature", input:"body:A" }] });
      assert.ok(Math.abs(s.forms![0].overlap-expected)<1e-6);
      assert.ok(Math.abs(s.volume-(18000+(operation==="join"?1:-1)*expected))<1e-6);
      assert.equal(s.topology.state,"form:feature");
    }
  } finally { k.releaseSince(mark); }
});
