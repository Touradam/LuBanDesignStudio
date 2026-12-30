import assert from "node:assert/strict";
import type { Geometry, SceneData } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, encode, putDatum, type Document } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { datum } from "./construction.fixture";
import { near } from "./forms.fixture";
import { change, nominal, type Sizes } from "./industrial.fixture";

const pi = Math.PI;
function bounds(s:Solid,r:number,low:number,high:number) {
  near(s.bounds.xmin,-r); near(s.bounds.xmax,r);
  near(s.bounds.ymin,-r); near(s.bounds.ymax,r);
  near(s.bounds.zmin,low); near(s.bounds.zmax,high);
}

function flange(s:Solid,d:Sizes,side:"Inlet"|"Outlet",chamfer:number) {
  const inlet = side==="Inlet", sign = inlet?1:-1;
  const h = d[`${side}FlangeThickness`], n = d[`${side}HoleCount`], R = d[`${side}FlangeDiameter`]/2;
  const bore = d[`${side}Diameter`]/2-d.RadialWallThickness, bolt = d[`${side}BoltCircle`]/2;
  const r = d.HoleDiameter/2, c = d.CounterboreDiameter/2, depth = d.CounterboreDepth;
  const mating = inlet?0:d.ReducerLength, entry = mating-sign*h;
  bounds(s,R,Math.min(entry,mating),Math.max(entry,mating));
  // Integrate the 45 degree rim wedge; the two drill stages do not overlap.
  const rim = R*chamfer**2-chamfer**3/3;
  near(s.volume,pi*((R**2-bore**2)*h-rim-n*(r**2*(h-depth)+c**2*depth)));
  const faces = s.topology.face, cylinders = faces.filter(f=>f.type==="cylinder");
  assert.equal(cylinders.length,2*n+2);
  assert.equal(faces.filter(f=>f.type==="cone").length,inlet?1:0);
  assert.equal(faces.filter(f=>f.type==="plane").length,n+2);
  const seat = faces.find(f=>f.type==="plane" && Math.abs(f.centroid[2]-mating)<1e-6);
  assert.ok(seat && seat.normal);
  near(seat.normal[2],sign);
  near(seat.area,pi*(R*R-bore*bore-n*r*r));
  assert.ok(bolt-r>d[`${side}Diameter`]/2); // full annular contact at the joint
  const wall = (x:number,y:number,radius:number,z:number,length:number)=>{
    const matches = cylinders.filter(f=>Math.hypot(f.centroid[0]-x,f.centroid[1]-y,f.radius!-radius)<1e-6);
    assert.equal(matches.length,1);
    const f = matches[0];
    near(f.area,2*pi*radius*length);
    near(f.centroid[2],z);
    near(f.bounds.zmin,z-length/2); near(f.bounds.zmax,z+length/2);
    return f;
  };
  assert.ok(wall(0,0,bore,(entry+mating)/2,h).adjacent.includes(seat.id));
  wall(0,0,R,mating-sign*(h-chamfer)/2,h-chamfer);
  for (let i=0;i<n;i++) {
    const a = 2*pi*i/n, x = bolt*Math.cos(a), y = bolt*Math.sin(a);
    const prefix = i?`repeat:${side.toLowerCase()}Bolts:${i}:`:`drill:${side.toLowerCase()}Seed:`;
    assert.equal(wall(x,y,c,entry+sign*depth/2,depth).role,prefix+"seat");
    assert.equal(wall(x,y,r,mating-sign*(h-depth)/2,h-depth).role,prefix+"shaft");
  }
}

export function verify(doc:Document,scene:SceneData,d:Sizes=nominal,chamfer=1) {
  const p = current(doc), g = evaluate(p.parameters);
  const L = d.ReducerLength, a = d.InletDiameter/2, b = d.OutletDiameter/2, w = d.RadialWallThickness;
  assert.deepEqual([...scene.keys()].sort(),["inlet","outlet","taper"]);
  for (const body of p.parts) {
    assert.deepEqual(body.position,[0,0,0]); assert.deepEqual(body.rotation,[0,0,0]);
  }
  near(g.value("OverallLength","length"),L+d.InletFlangeThickness+d.OutletFlangeThickness);
  near(g.value("MidplaneZ","length"),L/2);
  flange(scene.get("inlet")!,d,"Inlet",chamfer);
  flange(scene.get("outlet")!,d,"Outlet",0);
  const s = scene.get("taper")!;
  bounds(s,Math.max(a,b),0,L);
  const frustum = (x:number,y:number)=>pi*L*(x*x+x*y+y*y)/3;
  near(s.volume,frustum(a,b)-frustum(a-w,b-w));
  const {face,edge} = s.topology;
  assert.equal(face.length,6);
  assert.equal(face.filter(f=>f.type==="cone").length,4);
  // Follow both skins through their shared circular edges, not the display triangulation.
  for (const [i,id] of ["start","middle","end"].entries()) {
    const plane = scene.datums.get(id), z = L*i/2, radius = a+(b-a)*i/2;
    assert.ok(plane?.kind==="plane");
    near(plane.frame.origin[2],z);
    const cap = face.find(f=>f.role===id);
    if (i!==1) {
      assert.ok(cap?.type==="plane" && cap.normal);
      near(cap.normal[2],i-1);
      assert.equal(cap.boundaries,2);
      near(cap.area,pi*(radius**2-(radius-w)**2));
    }
    for (const r of [radius,radius-w]) {
      const ring = edge.find(e=>e.closed && e.center &&
        Math.hypot(e.center[0],e.center[1],e.center[2]-z,e.radius!-r)<1e-6);
      assert.ok(ring);
      near(ring.length,2*pi*r);
      assert.equal(ring.faces.length,2);
      if (cap) assert.ok(ring.faces.includes(cap.id));
      else {
        for (const j of ring.faces) {
          const f = face[j];
          assert.equal(f.type,"cone");
          const other = f.centroid[2]<z?a:b;
          near(f.area,pi*(r+other-(radius-r))*Math.hypot(L/2,(a-b)/2));
        }
      }
    }
  }
}

export const invalid = [
  {label:"overlapping openings",make:(d:Document)=>change(d,{InletHoleCount:32}),reason:/clearance/i},
  {label:"breakout",make:(d:Document)=>change(d,{OutletBoltCircle:74}),reason:/clearance/i},
  {label:"collapsed bore",make:(d:Document)=>change(d,{RadialWallThickness:16}),reason:/positive|diameter|dimension/i},
  {label:"missing plane",make:(d:Document)=>commit(d,"Lost reference",putDatum(current(d),
    datum("middle","Midplane",{type:"midplane",a:"datum:absent",b:"datum:end",reverse:false}))),reason:/absent|missing|reference|earlier/i},
  {label:"cycle",make:(d:Document)=>commitParameters(d,"Cycle",{edit:[{id:"ReducerLength",definition:"2 * MidplaneZ"}]}),
    reason:/circular dependency/i},
];
export async function reject(engine:Geometry,doc:Document,test:typeof invalid[number]) {
  const original = encode(doc), before = await engine.build(current(doc));
  await assert.rejects(async()=>engine.build(current(test.make(doc))),test.reason,test.label);
  assert.equal(encode(doc),original);
  const recovered = await engine.build(current(doc));
  for (const [id,solid] of before) assert.equal(recovered.get(id),solid);
}
