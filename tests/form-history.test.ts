import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { commit, commitParameters, current, decode, encode, jump, putForm, putMachining, putSketch } from "../lib/model";
import { formOwner } from "../lib/features";
import { captureReference } from "../lib/references";
import { planarSchema } from "../lib/reference-schema";
import { blank } from "../lib/sample";
import { part } from "./combine.fixture";
import { evaluator } from "./finish.fixture";
import { circle } from "./profiles.fixture";

test("Ordered loft links, hole support, history replay and failed offset recovery", async () => {
  const k = await OcctKernel.init(), engine = evaluator(k);
  try {
    let p = current(blank());
    const sections = ["bottom","top"].map((sketch,i) => {
      p = putSketch(p,{ id:sketch, name:sketch, plane:"XY", offset:50*i, entities:[circle("c",[0,0],10)],
        visible:true, archived:false, constraints:[] });
      return { sketch, profile:"circle:c", seam:0 };
    });
    p = putForm(p,{ kind:"form", name:"Loft", target:"blend", inputs:[], operation:"new", output:"A",
      spec:{ kind:"loft", sections, ruled:true } },part("A",{ kind:"Form" }));
    const t = (await engine.build(p)).get("A")!.topology;
    const end = planarSchema.parse(captureReference(p,"A",t,t.face.find(f => f.role === "end")!));
    const drilled = putMachining(p,{ kind:"hole", operation:"cut", target:"h", name:"Through", body:"A",
      faces:[end], inputs:["form:blend"], sizes:{ type:"simple", mode:"through", u:0,v:0,diameter:6 } });
    const base = commit(blank(),"Drill",drilled);
    const edited = commitParameters(base,"Raise",{ create:[
      { name:"Height",id:"height",dimension:"length",definition:{ kind:"input",value:75,unit:"mm" } },
    ] },[{ target:"offset:top",parameter:"height" }]);
    const raw = encode(jump(edited,base.index));
    assert.deepEqual(decode(raw.replace("luban/15","luban/14")),decode(raw));
    assert.throws(() => decode(raw.replace("luban/15","luban/13")), /require luban\/14/);
    assert.throws(() => decode(raw.replace("sketch:top","sketch:lost")));
    const reopened = decode(raw);
    await engine.verifyHistory(reopened);
    for (const [index,h] of [[1,50],[2,75]]) {
      const solid = (await engine.build(current(jump(reopened,index)))).get("A")!;
      assert.ok(Math.abs(solid.volume-91*Math.PI*h)<1e-5);
    }
    const changed = { ...formOwner(p.features,"A")!, spec:{ kind:"loft" as const,sections:[...sections].reverse(),ruled:true } };
    assert.throws(() => putForm(drilled,changed),/provenance/);
    const invalid = commitParameters(edited,"Collapse",{ edit:[
      { id:"height", definition:{ kind:"input", value:0,unit:"mm" } },
    ] });
    await assert.rejects(engine.build(current(invalid)),/coincide/);
    await assert.rejects(engine.verifyHistory(jump(invalid,1)),/Revision/);
    assert.equal(encode(reopened),raw);
    assert.equal(k.shapeCount,0);
  } finally { engine.dispose(); k[Symbol.dispose](); }
});
