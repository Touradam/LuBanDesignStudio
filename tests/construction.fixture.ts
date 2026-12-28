import assert from "node:assert/strict";
import type { Construction } from "../lib/construction";
import { latestState } from "../lib/features";
import type { Geometry, SceneData } from "../lib/geometry";
import { addBody, box, commit, commitParameters, current, putDatum, putForm, putMachining, putPattern,
  putSketch, type Document, type Project } from "../lib/model";
import { planarSchema } from "../lib/reference-schema";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { frameOf, tau } from "../lib/sketch";
import { part } from "./combine.fixture";
import { disk } from "./enclosure.fixture";
import { near } from "./forms.fixture";
import { mm } from "./parametric-enclosure.fixture";

export function datum(target:string, name:string, spec:Construction["spec"]):Construction {
  return { kind:"datum", target, name, spec, inputs:[], visible:true };
}
function dimensions(name:string, values:Record<string,number|string>) {
  return commitParameters(blank(name),"Engineering dimensions",{ create:Object.entries(values).map(([id,value]) => ({
    id, name:id, dimension:"length" as const, definition:typeof value === "number" ? mm(value) : value,
  })) });
}

export const reducerSizes = { Length:120, InletDiameter:40, MiddleDiameter:30, OutletDiameter:20 };
const stations = ["Inlet","Middle","Outlet"] as const;
export function reducer():Document {
  let doc = dimensions("LuBan-Parametric-Reducer-V1",reducerSizes);
  let p = putDatum(current(doc),datum("Inlet","Inlet plane",
    { type:"offset", plane:"plane:XY", distance:0, reverse:false }));
  p = putDatum(p,datum("Outlet","Outlet plane",
    { type:"offset", plane:"datum:Inlet", distance:reducerSizes.Length, reverse:false }),
  [{ target:"datum:Outlet:distance", parameter:"Length" }]);
  p = putDatum(p,datum("Middle","Section midplane",
    { type:"midplane", a:"datum:Inlet", b:"datum:Outlet", reverse:false }));
  doc = commit(doc,"Reference planes",p);
  for (const station of stations) {
    p = putSketch(p,{ id:`${station}Profile`, name:`${station} section`, plane:"Datum", datum:station,
      ...disk([0,0],reducerSizes[`${station}Diameter`]), visible:true, archived:false });
  }
  doc = commitParameters(commit(doc,"Circular sections",p),"Link diameters",{},[
    ...p.bindings, ...stations.map(station => ({
      target:`sketch:${station}Profile:diameter`, parameter:`${station}Diameter`,
    })),
  ]);
  const sections = current(doc).sketches.map(s => ({ sketch:s.id, profile:regions(s.entities)[0].ref, seam:0 }));
  return commit(doc,"Ruled loft",putForm(current(doc),{ kind:"form", operation:"new", target:"transition",
    name:"Ruled transition", inputs:[], output:"reducer", spec:{ kind:"loft", ruled:true, sections } },
  { ...part("reducer",{ kind:"Form" }), name:"Parametric reducer", material:"Aluminum" }));
}

export const plateSizes = { AxisX:20, AxisY:10, BoltCircle:50, HoleDiameter:6 };
export async function offsetPlate(engine:Geometry):Promise<Document> {
  const { AxisX,AxisY,BoltCircle,HoleDiameter } = plateSizes;
  let doc = dimensions("LuBan-Offset-Mounting-Plate-V1",{ ...plateSizes, SeedU:"AxisX + BoltCircle / 2" });
  doc = commit(doc,"Plate blank",addBody(current(doc),
    { ...part("plate",box(160,100,12)), material:"Aluminum", name:"Offset mounting plate" }));
  const center = putDatum(current(doc),datum("center","Bolt circle center",
    { type:"xyz", x:AxisX, y:AxisY, z:0, reverse:false }),[
    { target:"datum:center:x", parameter:"AxisX" }, { target:"datum:center:y", parameter:"AxisY" },
  ]);
  const p = putDatum(center,datum("axis","Bolt circle axis",
    { type:"normal", plane:"plane:XY", point:"datum:center", reverse:false }));
  doc = commit(doc,"Offset point and normal axis",p);
  const t = (await engine.build(p)).get("plate")!.topology;
  const top = t.face.find(f => f.role === "Z+");
  assert.ok(top);
  const seed = putMachining(p,{ kind:"hole", target:"bolt", name:"Through hole", body:"plate", operation:"cut",
    inputs:[latestState(p.features,"plate")], faces:[planarSchema.parse(captureReference(p,"plate",t,top))],
    sizes:{ type:"simple", mode:"through", u:AxisX+BoltCircle/2, v:AxisY, diameter:HoleDiameter } },
  [{ target:"hole:bolt:u", parameter:"SeedU" }, { target:"hole:bolt:v", parameter:"AxisY" },
    { target:"hole:bolt:diameter", parameter:"HoleDiameter" }]);
  return commit(commit(doc,"Drill seed",seed),"Circular bolt pattern",putPattern(seed,{
    kind:"pattern", target:"bolts", name:"Bolt circle", operation:"cut", generator:"hole:bolt", body:"plate",
    inputs:[], spec:{ kind:"circular", axis:{ datum:"axis" }, reverse:false, count:6, angle:tau },
  }));
}

export function inspectSections(p:Project, scene:SceneData, length:number) {
  assert.equal(scene.datums.size,3);
  stations.forEach((station,i) => {
    const plane = scene.datums.get(station), sketch = p.sketches.find(s => s.id === `${station}Profile`);
    assert.ok(plane?.kind === "plane" && sketch?.plane === "Datum");
    assert.equal(sketch.datum,station);
    near(plane.frame.origin[2],i*length/2);
    assert.deepEqual(frameOf(scene.basis(sketch)),plane.frame);
  });
}
export function inspectReducer(p:Project, scene:SceneData, edits:Partial<typeof reducerSizes>={}) {
  const { Length,InletDiameter,MiddleDiameter,OutletDiameter } = { ...reducerSizes,...edits };
  inspectSections(p,scene,Length);
  const s = scene.get("reducer")!, a = InletDiameter/2, b = MiddleDiameter/2, c = OutletDiameter/2;
  const frustum = (r:number,R:number) => Math.PI*Length*(r*r+r*R+R*R)/6;
  near(s.volume,frustum(a,b)+frustum(b,c));
  near(s.bounds.zmin,0); near(s.bounds.zmax,Length);
  const faces = s.topology.face;
  assert.equal(faces.length,4);
  for (const [role,r,z] of [["start",a,0],["end",c,Length]] as const) {
    const cap = faces.find(f => f.role === role);
    assert.ok(cap?.type === "plane");
    assert.equal(cap.boundaries,1);
    near(cap.centroid[2],z); near(cap.area,Math.PI*r*r);
  }
  const walls = faces.filter(f => f.type !== "plane").sort((x,y) => x.centroid[2]-y.centroid[2]);
  assert.equal(walls.length,2);
  assert.ok(walls[0].adjacent.includes(walls[1].id));
  for (const [i,r,R] of [[0,a,b],[1,b,c]]) {
    near(walls[i].bounds.zmin,i*Length/2); near(walls[i].bounds.zmax,(i+1)*Length/2);
    near(walls[i].area,Math.PI*(r+R)*Math.hypot(Length/2,r-R));
  }
}

export function inspectPlate(scene:SceneData, edits:Partial<typeof plateSizes>={}, reversed=false) {
  const { AxisX,AxisY,BoltCircle,HoleDiameter } = { ...plateSizes,...edits };
  const point = scene.datums.get("center"), axis = scene.datums.get("axis");
  assert.ok(point?.kind === "point" && axis?.kind === "axis");
  assert.deepEqual(point.point,[AxisX,AxisY,0]);
  assert.deepEqual(axis.point,point.point);
  const sign = reversed ? -1 : 1;
  near(axis.direction[2],sign);
  const s = scene.get("plate")!, faces = s.topology.face;
  const area = 160*100-6*Math.PI*(HoleDiameter/2)**2;
  near(s.volume,area*12);
  near(s.bounds.zmin,-6); near(s.bounds.zmax,6);
  assert.equal(faces.length,12);
  const caps = faces.filter(f => f.type === "plane" && f.boundaries === 7);
  assert.equal(caps.length,2);
  for (const cap of caps) near(cap.area,area);
  const holes = faces.filter(f => f.type === "cylinder");
  assert.equal(holes.length,6);
  assert.deepEqual(s.patterns![0].slots,["1","2","3","4","5"]);
  for (let i=0;i<6;i++) {
    const angle = sign*tau*i/6;
    const hole = holes.find(f => f.role?.startsWith(i ? `repeat:bolts:${i}:` : "drill:bolt:"));
    assert.ok(hole);
    near(hole.centroid[0],AxisX+BoltCircle/2*Math.cos(angle));
    near(hole.centroid[1],AxisY+BoltCircle/2*Math.sin(angle));
    near(hole.radius!,HoleDiameter/2); near(hole.area,Math.PI*HoleDiameter*12);
    assert.ok(caps.every(cap => hole.adjacent.includes(cap.id)));
  }
}
