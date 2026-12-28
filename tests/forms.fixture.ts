import assert from "node:assert/strict";
import type { Constraint, PointRef } from "../lib/constraint-schema";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, putForm, putSketch, type Document } from "../lib/model";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import type { Entity, Sketch, XY } from "../lib/sketch";
import { solve } from "../lib/solver";
import { part } from "./combine.fixture";
import { disk, rectangle } from "./enclosure.fixture";
import { mm } from "./parametric-enclosure.fixture";
import { circle } from "./profiles.fixture";

function dimensions(doc:Document, values:Record<string,number|string>, links:Record<string,string>) {
  return commitParameters(doc,"Engineering dimensions",{ create:Object.entries(values).map(([id,value]) => ({
    id, name:id, dimension:"length" as const, definition:typeof value === "number" ? mm(value) : value,
  })) },Object.entries(links).map(([target,parameter]) => ({ target,parameter })));
}
export const resizeForm = (doc:Document, edits:Record<string,number>) =>
  commitParameters(doc,"Change dimensions",{ edit:Object.entries(edits).map(([id,value]) => ({ id,definition:mm(value) })) });

function drawing(id:string,name:string,plane:"XY"|"XZ",entities:Entity[],constraints:Constraint[],offset=0):Sketch {
  const solved = solve(entities,constraints);
  // The existing solver retains one editable curvature DOF per three-point arc.
  assert.equal(solved.dof,entities.filter(e => e.kind === "arc").length);
  return { id,name,plane,offset,entities:solved.entities,constraints,visible:true,archived:false };
}
const section = (s:Sketch) => ({ sketch:s.id,profile:regions(s.entities)[0].ref });
export const pipe = { Outside:30,Wall:3,BendRadius:60,Inlet:40,Outlet:40 };
export function elbow() {
  const start = blank("LuBan-Pipe-Elbow-V1");
  const ring = drawing("ring","Pipe cross section","XY",[circle("outer",[0,0],15),circle("inner",[0,0],12)],[
    { version:1,id:"origin",type:"fixed",refs:[{ entity:"outer",anchor:"center" }],target:[0,0] },
    { version:1,id:"axis",type:"concentric",refs:[{ entity:"outer" },{ entity:"inner" }] },
    { version:1,id:"OD",type:"diameter",refs:[{ entity:"outer" }],value:30,label:[23,20] },
    { version:1,id:"ID",type:"diameter",refs:[{ entity:"inner" }],value:24,label:[-25,16] },
  ]);
  const a:XY = [0,40], b:XY = [60,100], q = 60*Math.SQRT1_2;
  const ref = (entity:string,anchor:"a"|"b"):PointRef => ({ entity,anchor });
  const path = drawing("path","Bend centerline","XZ",[
    { kind:"line",id:"entry",a:[0,0],b:a,construction:false },
    { kind:"arc",id:"bend",a,through:[60-q,40+q],b,construction:false },
    { kind:"line",id:"exit",a:b,b:[100,100],construction:false },
  ],[
    { version:1,id:"origin",type:"fixed",refs:[ref("entry","a")],target:[0,0] },
    { version:1,id:"axis",type:"vertical",refs:[{ entity:"entry" }] },
    { version:1,id:"cross",type:"horizontal",refs:[{ entity:"exit" }] },
    { version:1,id:"start",type:"coincident",refs:[ref("entry","b"),ref("bend","a")] },
    { version:1,id:"end",type:"coincident",refs:[ref("bend","b"),ref("exit","a")] },
    { version:1,id:"inlet",type:"length",refs:[{ entity:"entry" }],value:40,label:[-14,20] },
    { version:1,id:"outlet",type:"length",refs:[{ entity:"exit" }],value:40,label:[80,114] },
    // The sketch solver transports an arc by similarity. Equal signed spans
    // preserve the quarter turn and both tangent directions as the radius changes.
    { version:1,id:"rx",type:"dx",refs:[ref("bend","a"),ref("bend","b")],value:60,label:[30,0] },
    { version:1,id:"rz",type:"dy",refs:[ref("bend","a"),ref("bend","b")],value:60,label:[-14,70] },
  ]);
  const source = commit(start,"Profile and spine",putSketch(putSketch(current(start),ring),path));
  const p = putForm(current(source),{ kind:"form",operation:"new",inputs:[],target:"pipe",name:"Bend",output:"elbow",
    spec:{ kind:"sweep",section:section(ring),path:path.id,edges:["line:entry","arc:bend","line:exit"],
      orientation:"aligned",reverse:false } },{ ...part("elbow",{ kind:"Form" }),name:"Pipe elbow" });
  return dimensions(commit(source,"Sweep annulus",p),{ ...pipe,Inside:"Outside - 2 * Wall" },{
    "sketch:ring:OD":"Outside","sketch:ring:ID":"Inside","sketch:path:rx":"BendRadius","sketch:path:rz":"BendRadius",
    "sketch:path:inlet":"Inlet","sketch:path:outlet":"Outlet",
  });
}

export function duct() {
  let doc = blank("LuBan-Transition-Duct-V1");
  for (const inner of [false,true]) {
    const prefix = inner ? "Inner" : "Outer", inset = inner ? 4 : 0;
    const rect = rectangle(80-inset,60-inset), round = disk([0,0],50-inset);
    const inlet = drawing(`${prefix}Base`,`${prefix} inlet`,"XY",rect.entities,rect.constraints);
    const outlet = drawing(`${prefix}End`,`${prefix} outlet`,"XY",round.entities,round.constraints,120);
    const sketches = putSketch(putSketch(current(doc),inlet),outlet);
    const spec = { kind:"loft" as const,ruled:true,sections:[inlet,outlet].map(s => ({ ...section(s),seam:0 })) };
    const next = inner ? putForm(sketches,{ kind:"form",operation:"cut",body:"duct",inputs:[],
      target:"opening",name:"Air passage",spec }) : putForm(sketches,{ kind:"form",operation:"new",output:"duct",
      inputs:[],target:"transition",name:"Outer transition",spec },
    { ...part("duct",{ kind:"Form" }),material:"Aluminum",name:"Transition duct" });
    doc = commit(doc,inner ? "Open ends" : "Loft transition",next);
  }
  return dimensions(doc,{ Width:80,Height:60,Diameter:50,Length:120,Inset:2,
    InnerWidth:"Width - 2 * Inset",InnerHeight:"Height - 2 * Inset",InnerDiameter:"Diameter - 2 * Inset" },{
    "sketch:OuterBase:width":"Width","sketch:OuterBase:depth":"Height","sketch:OuterEnd:diameter":"Diameter",
    "sketch:InnerBase:width":"InnerWidth","sketch:InnerBase:depth":"InnerHeight","sketch:InnerEnd:diameter":"InnerDiameter",
    "offset:OuterEnd":"Length","offset:InnerEnd":"Length",
  });
}

export function near(a:number,b:number) {
  assert.ok(Math.abs(a-b)<Math.max(1e-6,Math.abs(b)*1e-8),`${a} vs ${b}`);
}
export function inspectPipe(s:Solid,changes:Partial<typeof pipe>={}) {
  const { Outside,Wall,BendRadius:R,Inlet,Outlet } = { ...pipe,...changes };
  const r = Outside/2, inner = r-Wall;
  near(s.volume,Math.PI*(r*r-inner*inner)*(Inlet+Outlet+R*Math.PI/2));
  const faces = s.topology.face;
  assert.equal(faces.length,8);
  for (const radius of [r,inner]) {
    const bend = faces.find(f => f.type==="torus" && Math.abs(f.minorRadius!-radius)<1e-6)!;
    near(bend.majorRadius!,R);
    near(bend.area,Math.PI**2*R*radius);
    const legs = faces.filter(f => f.type==="cylinder" && Math.abs(f.radius!-radius)<1e-6);
    assert.equal(legs.length,2);
    assert.ok(legs.every(f => f.adjacent.includes(bend.id)));
  }
  for (const role of ["start","end"]) {
    const cap = faces.find(f => f.role===role)!;
    assert.equal(cap.boundaries,2);
    near(cap.area,Math.PI*(r*r-inner*inner));
    near(cap.centroid[0],role==="start"?0:R+Outlet);
    near(cap.centroid[2],role==="start"?0:R+Inlet);
  }
}
export function inspectDuct(s:Solid,length=120) {
  near(s.bounds.zmin,0); near(s.bounds.zmax,length);
  near(s.bounds.xmax,40); near(s.bounds.ymax,30);
  const planes = s.topology.face.filter(f => f.type==="plane");
  assert.equal(planes.length,2);
  for (const f of planes) {
    assert.equal(f.boundaries,2);
    near(f.area,f.centroid[2]<length/2 ? 4800-76*56 : Math.PI*(625-529));
  }
  const change = s.forms![0];
  near(change.toolVolume,change.overlap);
  near(s.volume,change.before-change.toolVolume);
}
