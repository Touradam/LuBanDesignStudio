import assert from "node:assert/strict";
import { test } from "node:test";
import { datumInputs, resolveDatum, type ConstructionSpec, type DatumSources, type Resolved } from "../lib/construction";
import { frames, signedDistance } from "../lib/sketch";

const missing = ():never => { throw Error("Unexpected source"); };
const sources:DatumSources = {face:missing,geometry:missing,path:missing};
const values = new Map<string,Resolved>([
  ["a",{kind:"point",point:[0,0,0]}],["b",{kind:"point",point:[100,0,0]}],["c",{kind:"point",point:[0,100,50]}],
  ["d",{kind:"point",point:[20,10,0]}],["e",{kind:"point",point:[20,10,100]}],
]);
const resolve = (s:ConstructionSpec) => resolveDatum(s,values,sources);
const near = (v:number,w:number) => assert.ok(Math.abs(v-w)<1e-9,`${v} != ${w}`);
test("Parallel, chained and reversed offsets keep the first plane's axes",()=>{
  const offset = (distance:number) => resolve({type:"offset",plane:"plane:XY",distance,reverse:false});
  values.set("low",offset(20));
  for (const height of [80,100]) {
    values.set("high",offset(height));
    const mid = resolve({type:"midplane",a:"datum:low",b:"datum:high",reverse:false});
    assert.ok(mid.kind==="plane");
    assert.deepEqual(mid.frame,{...frames.XY,origin:[0,0,(20+height)/2]});
  }
  assert.deepEqual(resolve({type:"offset",plane:"datum:low",distance:15,reverse:true}),offset(5));
  assert.throws(()=>resolve({type:"midplane",a:"plane:XY",b:"plane:XZ",reverse:false}),/parallel/);
});
test("Ordered three-point basis is orthonormal and incident; rotations use radians",()=>{
  const s = {type:"three",a:"datum:a",b:"datum:b",c:"datum:c",reverse:false} as const;
  const result = resolve(s);
  assert.ok(result.kind==="plane");
  const f = result.frame;
  for (const key of ["a","b","c"]) {
    const p = values.get(key)!;
    assert.ok(p.kind==="point");
    near(signedDistance(f,p.point),0);
  }
  assert.deepEqual(f.u,[1,0,0]);
  near(f.normal[1],-1/Math.sqrt(5)); near(f.normal[2],2/Math.sqrt(5));
  near(f.v[2],1/Math.sqrt(5)); near(f.v[1],2/Math.sqrt(5));
  assert.throws(()=>resolve({...s,c:s.b}),/non-collinear/);
  const angled = resolve({type:"angled",plane:"plane:XY",axis:"axis:X",angle:Math.PI/6,reverse:false});
  assert.ok(angled.kind==="plane");
  near(angled.frame.normal[1],-0.5); near(angled.frame.normal[2],Math.sqrt(3)/2);
});
test("Axis directions, plane intersections, point incidence and degeneracies",()=>{
  const s = {type:"through",a:"datum:d",b:"datum:e",reverse:false} as const;
  const axis = resolve(s);
  assert.deepEqual(axis,{kind:"axis",point:[20,10,0],direction:[0,0,1]});
  values.set("rail",axis);
  values.set("first",resolve({type:"offset",plane:"plane:XY",distance:50,reverse:false}));
  const pierce = {type:"pierce",axis:"datum:rail",plane:"datum:first",reverse:false} as const;
  assert.deepEqual(datumInputs(pierce),["datum:first","datum:rail"]);
  assert.deepEqual(resolve(pierce),{kind:"point",point:[20,10,50]});
  assert.deepEqual(resolve({...s,type:"midpoint"}),resolve(pierce));
  assert.throws(()=>resolve({...s,b:s.a}),/distinct/);
  assert.throws(()=>resolve({...s,b:"datum:lost"}),/Missing/);
  assert.throws(()=>resolve({...pierce,axis:"axis:Y"}),/parallel/);
  const intersection = {type:"intersection",a:"datum:first",b:"plane:YZ",reverse:false} as const;
  assert.deepEqual(resolve(intersection),{kind:"axis",point:[0,0,50],direction:[0,1,0]});
  assert.throws(()=>resolve({...intersection,b:"plane:XY"}),/Parallel/);
});
test("Path section uses the exact tangents of trimmed sketch segments",()=>{
  const def = {type:"perpendicular",sketch:"s",edge:"edge",point:"datum:a",reverse:false} as const;
  const line = {kind:"line",a:[0,0],b:[10,0],construction:false,id:"edge"} as const;
  const path:DatumSources["path"] = () => ({frame:frames.XY,entity:{...line,a:[0,0],b:[10,0]}});
  const straight = resolveDatum(def,values,{...sources,path});
  assert.ok(straight.kind==="plane");
  assert.deepEqual(straight.frame.normal,[1,0,0]);
  assert.throws(()=>resolveDatum({...def,point:"datum:b"},values,{...sources,path}),/segment/);
  const bend = resolveDatum(def,values,{...sources,path:()=>({frame:frames.XY,
    entity:{...line,kind:"arc",a:[0,0],through:[10,10],b:[20,0]}})});
  assert.ok(bend.kind==="plane");
  near(bend.frame.normal[1],1);
});
