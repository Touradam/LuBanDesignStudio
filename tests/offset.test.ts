import assert from "node:assert/strict";
import { test } from "node:test";
import { commit, commitParameters, current, putSketch } from "../lib/model";
import { blank } from "../lib/sample";
import { EvaluatedScene } from "../lib/support";
import { planes, world } from "../lib/sketch";
import { circle } from "./profiles.fixture";

test("Signed offset follows each sketch normal and a named length without moving its drawing", () => {
  const scene = new EvaluatedScene();
  const origins = [[0,0,-7],[0,7,0],[-7,0,0]];
  for (const [i,plane] of planes.entries()) {
    const p = putSketch(current(blank()), { plane, id:"s", name:"Station", offset:5,
      entities:[circle("disk",[0,0],3)], constraints:[], visible:true, archived:false });
    const doc = commitParameters(commit(blank(),"Section",p),"Shift",{ create:[
      { id:"h", name:"Height", dimension:"length", definition:{ kind:"input", value:-7, unit:"mm" } },
    ] },[{ target:"offset:s", parameter:"h" }]);
    const shifted = current(doc).sketches[0];
    assert.deepEqual(world(scene.basis(shifted),[0,0]),origins[i]);
    assert.deepEqual(shifted.entities,p.sketches[0].entities);
    assert.throws(() => putSketch(current(doc),{ ...shifted, plane, offset:9 }),/linked/);
  }
});
