import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import type { Construction, ConstructionSpec } from "../lib/construction";
import { box, commit, commitParameters, current, cylinder, decode, encode, jump, putDatum, putExtrusion,
  putForm, putRevolve, putSketch, replace } from "../lib/model";
import { captureReference } from "../lib/references";
import { resolveSupport } from "../lib/support";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { evaluator } from "./finish.fixture";
import { assembly, part, sketchOn } from "./combine.fixture";
import { circle, polygon } from "./profiles.fixture";

let k:OcctKernel;
before(async()=>{ k = await OcctKernel.init(); });
after(()=>{ assert.equal(k.shapeCount,0); k[Symbol.dispose](); });
const datum = (target:string,spec:ConstructionSpec):Construction =>
  ({kind:"datum",target,name:target,inputs:[],visible:true,spec});
const near = (a:number,b:number) => assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const offset = (plane:string,distance:number):ConstructionSpec => ({type:"offset",plane,distance,reverse:false});

test("One offset supports two sketches, a prism and a downstream face without adding mass",async()=>{
  const engine = evaluator(k);
  try {
    let p = putDatum(assembly(),datum("station",offset("plane:XY",50)));
    const entities = polygon([[0,0],[40,0],[40,30],[0,30]]);
    for (const id of ["s","other"]) p = putSketch(p,{plane:"Datum",datum:"station",name:id,id,
      visible:true,archived:false,entities,constraints:[]});
    assert.equal((await engine.build(p)).size,0);
    p = putExtrusion(p,{kind:"extrude",target:"prism",output:"A",inputs:["sketch:s"],profile:regions(entities)[0].ref,
      parameters:{mode:"one-sided",depth:10,direction:"positive"}},part("A",{kind:"Extrusion"}));
    p = await sketchOn(engine,p,"A","end","top");
    const base = commit(blank(),"Raised",p);
    const changed = commitParameters(base,"Move",{create:[
      {id:"h",name:"Height",dimension:"length",definition:{kind:"input",value:75,unit:"mm"}},
    ]},[{target:"datum:station:distance",parameter:"h"}]);
    const text = encode(jump(changed,base.index)), restored = decode(text);
    await engine.verifyHistory(restored);
    for (const [i,z] of [[base.index,50],[changed.index,75]]) {
      const scene = await engine.build(current(jump(restored,i)));
      assert.equal(scene.size,1);
      const solid = scene.get("A")!;
      near(solid.volume,12000); near(solid.bounds.zmin,z); near(solid.bounds.zmax,z+10);
      near(scene.attachments.get("top")!.world.origin[2],z+10);
    }
    assert.throws(()=>decode(text.replace("luban/15","luban/14")),/requires luban\/15/);
    assert.throws(()=>decode(text.replace("datum:station:distance","datum:gone:distance")));
    assert.equal(encode(restored),text);
  } finally { engine.dispose(); }
});

test("Body-local edge, face, center and cylindrical axis follow exact geometry and placement",async()=>{
  const engine = evaluator(k);
  try {
    let p = assembly(part("rod",cylinder(40,50)),part("block",box(30,40,10)));
    const scene = await engine.build(p), t = scene.get("rod")!.topology, b = scene.get("block")!.topology;
    const ref = captureReference(p,"rod",t,t.face.find(f=>f.type==="cylinder")!)!;
    const rim = captureReference(p,"rod",t,t.edge.find(e=>e.type==="circle" && e.center![2]>0)!)!;
    const edge = b.edge.find(e=>e.type==="line")!;
    const line = captureReference(p,"block",b,edge)!;
    const cap = resolveSupport(p,scene,captureReference(p,"block",b,b.face.find(f=>f.role==="Z+")!),scene.attachments).support;
    p = putDatum(p,datum("center",{type:"center",ref:rim,reverse:false}));
    p = putDatum(p,datum("axis",{type:"cylinder",ref,reverse:false}));
    p = putDatum(p,datum("edge",{type:"edge",ref:line,reverse:false}));
    p = putDatum(p,datum("half",{type:"edgeMid",ref:line,reverse:false}));
    p = putDatum(p,datum("above",{type:"offset",plane:cap,distance:2,reverse:false}));
    p = replace(p,{...p.parts[0],position:[20,10,3],rotation:[0,90,0],shape:cylinder(60,50)});
    const next = await engine.build(p);
    const a = next.datums.get("axis"), c = next.datums.get("center"), h = next.datums.get("half");
    const face = next.datums.get("above"), l = next.datums.get("edge");
    assert.ok(a?.kind==="axis" && c?.kind==="point" && h?.kind==="point" && l?.kind==="axis" && face?.kind==="plane");
    near(Math.abs(a.direction[0]),1); near(a.point[1],10); near(a.point[2],3);
    near(c.point[0],45); near(c.point[1],10); near(c.point[2],3);
    near(face.frame.origin[2],7);
    for(let i=0;i<3;i++) near(h.point[i],(edge.start![i]+edge.end![i])/2);
    near(Math.hypot(...l.direction),1);
    const wrong = putDatum(p,datum("axis",{type:"cylinder",ref:{...ref,roles:["bore"]},reverse:false}));
    await assert.rejects(engine.build(wrong),/missing|unsupported/);
    assert.deepEqual((await engine.build(p)).datums,next.datums);
  } finally { engine.dispose(); }
});

test("Angle links regenerate in radians; invalid references, cycles and inactive failures cannot replace accepted history",async()=>{
  const engine = evaluator(k);
  try {
    const p = putDatum(assembly(),datum("pitch",{type:"angled",angle:0,plane:"plane:XY",axis:"axis:X",reverse:false}));
    const base = commitParameters(commit(blank(),"Tilt",p),"Angle",{create:[
      {name:"Tilt",id:"t",dimension:"angle",definition:{kind:"input",value:30,unit:"deg"}},
    ]},[{target:"datum:pitch:angle",parameter:"t"}]);
    const raised = commitParameters(base,"Raise",{edit:[{id:"t",definition:{kind:"input",value:60,unit:"deg"}}]});
    for (const [i,y] of [[base.index,-0.5],[raised.index,-Math.sqrt(3)/2]]) {
      const result = (await engine.build(current(jump(raised,i)))).datums.get("pitch");
      assert.ok(result?.kind==="plane"); near(result.frame.normal[1],y);
    }
    const raw = encode(raised);
    assert.throws(()=>putDatum(p,datum("pitch",offset("datum:lost",1))),/Missing/);
    const child = putDatum(p,datum("other",offset("datum:pitch",1)));
    assert.throws(()=>putDatum(child,datum("pitch",offset("datum:other",1))),/Circular/);
    const bad = putDatum(current(raised),datum("mid",{type:"midplane",a:"datum:pitch",b:"plane:XY",reverse:false}));
    await assert.rejects(engine.verifyHistory(jump(commit(raised,"Invalid",bad),raised.index)),/parallel/);
    assert.equal(encode(raised),raw);
  } finally { engine.dispose(); }
});

test("Face offsets pin the supporting normal instead of flipping on extrusion reversal",async()=>{
  const engine = evaluator(k);
  try {
    const p = putSketch(assembly(),{plane:"XY",name:"Disk",id:"s",visible:true,archived:false,
      entities:[circle("c",[0,0],10)],constraints:[]});
    const body = part("rod",{kind:"Extrusion"});
    const f = {kind:"extrude",target:"pad",output:"rod",profile:"circle:c",inputs:["sketch:s"] as [string],
      parameters:{mode:"one-sided",direction:"positive",depth:15}} as const;
    const rod = putExtrusion(p,f,body), scene = await engine.build(rod), t = scene.get("rod")!.topology;
    const ref = captureReference(rod,"rod",t,t.face.find(face=>face.role==="end")!);
    const plane = resolveSupport(rod,scene,ref,scene.attachments).support;
    const above = putDatum(rod,datum("above",{type:"offset",distance:5,plane,reverse:false}));
    const accepted = (await engine.build(above)).datums.get("above");
    assert.ok(accepted?.kind==="plane"); near(accepted.frame.origin[2],20);
    const reversed = putExtrusion(above,{...f,parameters:{...f.parameters,direction:"negative"}},body);
    await assert.rejects(engine.build(reversed),/normal reversed/);
    assert.deepEqual((await engine.build(above)).datums.get("above"),accepted);
  } finally { engine.dispose(); }
});

test("A path-normal sketch drives an aligned Sweep; moving its station off the segment rolls back",async()=>{
  const engine = evaluator(k);
  try {
    let p = putSketch(assembly(),{plane:"XZ",name:"Rail",id:"rail",visible:true,archived:false,constraints:[],
      entities:[{kind:"line",a:[0,0],b:[0,100],id:"line",construction:false}]});
    p = putDatum(p,datum("start",{type:"xyz",x:0,y:0,z:0,reverse:false}));
    p = putDatum(p,datum("section",{type:"perpendicular",point:"datum:start",sketch:"rail",edge:"line",reverse:false}));
    p = putSketch(p,{plane:"Datum",datum:"section",id:"profile",name:"Disk",visible:true,archived:false,
      entities:[circle("c",[0,0],5)],constraints:[]});
    p = putForm(p,{kind:"form",name:"Rod",target:"rod",operation:"new",output:"solid",inputs:[],
      spec:{kind:"sweep",section:{sketch:"profile",profile:"circle:c"},orientation:"aligned",
        path:"rail",edges:["line:line"],reverse:false}},part("solid",{kind:"Form"}));
    const solid = (await engine.build(p)).get("solid")!;
    near(solid.volume,2500*Math.PI); near(solid.bounds.zmax,100);
    await assert.rejects(engine.build(putDatum(p,datum("start",{type:"xyz",x:0,y:0,z:101,reverse:false}))),/segment/);
    assert.equal((await engine.build(p)).get("solid"),solid);
  } finally { engine.dispose(); }
});

test("A named revolution axis remains a required input and cannot drift out of the sketch",async()=>{
  const engine = evaluator(k);
  try {
    let p = putDatum(assembly(),datum("station",offset("plane:XY",50)));
    p = putDatum(p,datum("base",{type:"xyz",x:0,y:0,z:50,reverse:false}));
    p = putDatum(p,datum("shaft",{type:"normal",plane:"plane:YZ",point:"datum:base",reverse:false}));
    const entities = polygon([[0,0],[50,0],[50,20],[0,20]]);
    p = putSketch(p,{plane:"Datum",datum:"station",name:"Rectangle",id:"s",visible:true,archived:false,entities,constraints:[]});
    p = putRevolve(p,{kind:"revolve",target:"rev",inputs:["sketch:s"],output:"body",profile:regions(entities)[0].ref,
      parameters:{axis:{datum:"shaft"},angle:2*Math.PI,direction:"forward"}},part("body",{kind:"Revolution"}));
    assert.deepEqual(p.features.at(-1)!.inputs,["sketch:s","datum:shaft"]);
    const solid = (await engine.build(p)).get("body")!;
    near(solid.volume,20000*Math.PI); near(solid.bounds.zmin,30); near(solid.bounds.zmax,70);
    await assert.rejects(engine.build(putDatum(p,datum("station",offset("plane:XY",55)))),/sketch plane/);
    assert.equal((await engine.build(p)).get("body"),solid);
  } finally { engine.dispose(); }
});
