import assert from "node:assert/strict";
import type { Constraint } from "../lib/constraint-schema";
import { latestState } from "../lib/features";
import type { Geometry } from "../lib/geometry";
import { commit, commitParameters, current, putDatum, putExtrusion, putForm, putMachining, putPattern,
  putRevolve, putSketch, type Document } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { planarSchema } from "../lib/reference-schema";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import { tau, type XY } from "../lib/sketch";
import { solve } from "../lib/solver";
import { part } from "./combine.fixture";
import { datum } from "./construction.fixture";
import { disk } from "./enclosure.fixture";
import { apply, byRoles } from "./finish.fixture";
import { mm } from "./parametric-enclosure.fixture";
import { circle, polygon } from "./profiles.fixture";

export const product = "LuBan-Industrial-Flanged-Reducer-V1";
export const nominal = {
  ReducerLength:120, InletDiameter:40, OutletDiameter:20, RadialWallThickness:3,
  InletFlangeDiameter:100, OutletFlangeDiameter:76, InletFlangeThickness:10, OutletFlangeThickness:8,
  InletBoltCircle:70, OutletBoltCircle:50, InletHoleCount:8, OutletHoleCount:6,
  HoleDiameter:6, CounterboreDiameter:10, CounterboreDepth:4,
};
export type Sizes = typeof nominal;
const derived = {
  InletBore:"InletDiameter - 2 * RadialWallThickness",
  OutletBore:"OutletDiameter - 2 * RadialWallThickness",
  MiddleDiameter:"(InletDiameter + OutletDiameter) / 2",
  MiddleBore:"(InletBore + OutletBore) / 2",
  InletBoreRadius:"InletBore / 2", InletFlangeRadius:"InletFlangeDiameter / 2",
  InletBoltRadius:"InletBoltCircle / 2", OutletBoltRadius:"OutletBoltCircle / 2",
  InletEntryZ:"0 mm - InletFlangeThickness", OutletFlangeZ:"ReducerLength",
  MidplaneZ:"OutletFlangeZ / 2", OverallLength:"InletFlangeThickness + ReducerLength + OutletFlangeThickness",
};
const input = (id:string,value:number) => id.endsWith("Count") ? {kind:"input" as const,value} : mm(value);
export function change(doc:Document, edits:Partial<Sizes>) {
  return commitParameters(doc,"Engineering change",{edit:Object.entries(edits).map(([id,v])=>({id,definition:input(id,v)}))});
}
function dimensions() {
  return commitParameters(blank(product),"Design intent",{create:[
    ...Object.entries(nominal).map(([id,v])=>({id,name:id,dimension:id.endsWith("Count")?"scalar" as const:"length" as const,
      definition:input(id,v)})),
    ...Object.entries(derived).map(([id,definition])=>({id,name:id,dimension:"length" as const,definition})),
  ]});
}
function link(doc:Document,links:Record<string,string>) {
  return commitParameters(doc,"Link dimensions",{},[...current(doc).bindings,
    ...Object.entries(links).map(([target,parameter])=>({target,parameter}))]);
}
function inletBlank(doc:Document) {
  const p = current(doc), graph = evaluate(p.parameters);
  const r = graph.value("InletBoreRadius","length"), R = graph.value("InletFlangeRadius","length");
  const bottom = graph.value("InletEntryZ","length");
  const entities = polygon([[r,bottom],[R,bottom],[R,0],[r,0]]);
  const origin = {entity:"origin",anchor:"at"} as const;
  const drive = (id:string,type:"dx"|"dy",entity:string,value:number,label:XY):Constraint =>
    ({version:1,id,type,refs:[origin,{entity,anchor:"a"}],value,label});
  const constraints:Constraint[] = [...automatic("rectangle",entities,[r,bottom]),
    {version:1,id:"fix",type:"fixed",refs:[origin],target:[0,0]},
    drive("inside","dx","p0",r,[8,-15]),drive("outside","dx","p1",R,[25,-23]),
    drive("entry","dy","p0",bottom,[58,-5]),drive("rim","dy","p2",0,[-5,0])];
  entities.push({kind:"point",id:"origin",at:[0,0],construction:true});
  assert.equal(solve(entities,constraints).dof,0);
  const section = putSketch(p,{plane:"XZ",id:"ring",name:"Inlet radial section",entities,constraints,visible:true,archived:false});
  const stock = putRevolve(section,{kind:"revolve",target:"inletRing",output:"inlet",inputs:["sketch:ring"],
    profile:regions(entities)[0].ref,parameters:{axis:"vertical",angle:tau,direction:"forward"}},
  {...part("inlet",{kind:"Revolution"}),name:"Inlet flange",material:"Aluminum"});
  return link(commit(doc,"Revolve inlet",stock),{"sketch:ring:inside":"InletBoreRadius",
    "sketch:ring:outside":"InletFlangeRadius","sketch:ring:entry":"InletEntryZ"});
}
async function drill(doc:Document,engine:Geometry,side:"Inlet"|"Outlet") {
  const body = side.toLowerCase(), p = current(doc), t = (await engine.build(p)).get(body)!.topology;
  const role = side==="Inlet" ? "outer:line:p0" : "end";
  const face = t.face.find(f=>f.role===role);
  assert.ok(face?.normal && face.normal[2]===(side==="Inlet"?-1:1));
  const ref = planarSchema.parse(captureReference(p,body,t,face));
  const target = `${body}Seed`, pattern = `${body}Bolts`;
  const seed = putMachining(p,{kind:"hole",target,body,name:`${side} counterbore`,operation:"cut",
    inputs:[latestState(p.features,body)],faces:[ref],sizes:{type:"counterbore",mode:"through",
      u:nominal[`${side}BoltCircle`]/2,v:0,diameter:nominal.HoleDiameter,opening:nominal.CounterboreDiameter,
      recess:nominal.CounterboreDepth}},
  Object.entries({u:`${side}BoltRadius`,diameter:"HoleDiameter",opening:"CounterboreDiameter",recess:"CounterboreDepth"})
    .map(([key,parameter])=>({target:`hole:${target}:${key}`,parameter})));
  const array = putPattern(seed,{kind:"pattern",operation:"cut",generator:`hole:${target}`,body,target:pattern,
    inputs:[],name:`${side} bolt circle`,spec:{kind:"circular",axis:"Z",reverse:false,angle:tau,count:nominal[`${side}HoleCount`]}},
  [{target:`pattern:${pattern}:count`,parameter:`${side}HoleCount`}]);
  return commit(commit(doc,`${side} hole`,seed),`${side} bolt circle`,array);
}
function passage(doc:Document) {
  let p = putDatum(current(doc),datum("start","Inlet plane",{type:"offset",plane:"plane:XY",distance:0,reverse:false}));
  p = putDatum(p,datum("end","Outlet plane",{type:"offset",plane:"datum:start",distance:nominal.ReducerLength,reverse:false}),
    [{target:"datum:end:distance",parameter:"OutletFlangeZ"}]);
  p = putDatum(p,datum("middle","Midplane",{type:"midplane",a:"datum:start",b:"datum:end",reverse:false}));
  doc = commit(doc,"Shared stations",p);
  const graph = evaluate(p.parameters);
  for (const inner of [false,true]) {
    const links:Record<string,string> = {};
    const sections = ["Inlet","Middle","Outlet"].map((station,i)=>{
      const id = station+(inner?"Bore":"Diameter");
      const section = disk([0,0],graph.value(id,"length"));
      p = putSketch(p,{...section,plane:"Datum",datum:["start","middle","end"][i],id,name:`${station} ${inner?"ID":"OD"}`,
        visible:true,archived:false});
      links[`sketch:${id}:diameter`] = id;
      return {sketch:id,profile:regions(section.entities)[0].ref,seam:0};
    });
    const spec = {kind:"loft",ruled:true,sections} as const;
    p = inner ? putForm(p,{kind:"form",operation:"cut",body:"taper",name:"Internal passage",target:"inside",inputs:[],spec}) :
      putForm(p,{kind:"form",operation:"new",output:"taper",name:"Outer taper",target:"outside",inputs:[],spec},
        {...part("taper",{kind:"Form"}),name:"Tapered reducer",material:"Aluminum"});
    doc = link(commit(doc,inner?"Open passage":"Loft reducer",p),links);
    p = current(doc);
  }
  return doc;
}
function outletBlank(doc:Document) {
  const p = current(doc), graph = evaluate(p.parameters);
  const ids = ["OutletFlangeDiameter","OutletBore"];
  const entities = ids.map(id=>circle(id,[0,0],graph.value(id,"length")/2));
  const constraints = ids.flatMap((id,i):Constraint[]=>[
    {version:1,id:`center${i}`,type:"fixed",refs:[{entity:id,anchor:"center"}],target:[0,0]},
    {version:1,id,type:"diameter",refs:[{entity:id}],value:graph.value(id,"length"),label:i?[9,9]:[42,42]},
  ]);
  assert.equal(solve(entities,constraints).dof,0);
  const annulus = putSketch(p,{plane:"Datum",datum:"end",id:"out",name:"Outlet annulus",entities,constraints,visible:true,archived:false});
  const stock = putExtrusion(annulus,{kind:"extrude",target:"outletRing",output:"outlet",inputs:["sketch:out"],
    profile:regions(entities)[0].ref,parameters:{mode:"one-sided",depth:nominal.OutletFlangeThickness,direction:"positive"}},
  {...part("outlet",{kind:"Extrusion"}),name:"Outlet flange",material:"Aluminum"});
  return link(commit(doc,"Extrude outlet",stock),{"sketch:out:OutletFlangeDiameter":"OutletFlangeDiameter",
    "sketch:out:OutletBore":"OutletBore","extrude:outletRing":"OutletFlangeThickness"});
}
export async function industrial(engine:Geometry) {
  const doc = inletBlank(dimensions());
  const beveled = await apply(engine,current(doc),"chamfer",1,byRoles("outer:line:p0","outer:line:p1"),"rim","inlet");
  const inlet = await drill(commit(doc,"Inlet rim chamfer",beveled),engine,"Inlet");
  return drill(outletBlank(passage(inlet)),engine,"Outlet");
}
