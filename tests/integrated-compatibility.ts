// Local archive acceptance run: node --import tsx tests/integrated-compatibility.ts
// The original files are required, never regenerated or overwritten.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { OcctKernel } from "occt-wasm";
import type { Geometry, SceneData } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, decode, encode, putSketch, type Document, type Project } from "../lib/model";
import { blank } from "../lib/sample";
import { assembly, block, featured, plate, sketchOn } from "./combine.fixture";
import { inspectPlate, inspectReducer } from "./construction.fixture";
import { disk } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";
import { inspect as inspectFlange } from "./flange.fixture";
import { inspectDuct, inspectPipe, near } from "./forms.fixture";
import { legacyDocument } from "./legacy.fixture";
import { checkEnclosure, checkFlange } from "./machining.fixture";
import { examine, mm, productV2, variants } from "./parametric-enclosure.fixture";
import { inspect as inspectShaft } from "./shaft.fixture";

type Check = (scene: SceneData, doc: Document) => void;
type Example = { file: string; version: number; check: Check };

function bounds(s: Solid, xmin: number, xmax: number, ymin: number, ymax: number, zmin: number, zmax: number) {
  const b = s.bounds;
  [b.xmin,b.xmax,b.ymin,b.ymax,b.zmin,b.zmax].forEach((v,i) => near(v,[xmin,xmax,ymin,ymax,zmin,zmax][i]));
}

function housing(scene: SceneData) {
  assert.deepEqual([...scene.keys()], ["base","lid"]);
  bounds(scene.get("base")!, -60,60,-40,40,0,32);
  bounds(scene.get("lid")!, -60,60,-40,40,32,35);
}

function enclosureV1(scene: SceneData) {
  housing(scene);
  const base = scene.get("base")!, lid = scene.get("lid")!, loss = 4 - Math.PI;
  // Four bored bosses, each with a 0.5 mm lead-in; a 10 x 4 port through one wall.
  const posts = 4*Math.PI*(4**2*8 - 1.5**2*6 - 1.5*0.5**2 - 0.5**3/3);
  near(base.volume, (120*80-25*loss)*32 - (114*74-4*loss)*29 + posts - 40*3);
  near(lid.volume, (120*80-25*loss-6*30*2)*3);
  assert.equal(base.topology.face.find(f => f.role === "op:cavity:end")?.boundaries, 5);
  assert.equal(lid.topology.face.find(f => f.role === "end")?.boundaries, 7);
}

function mountingPlate(s: Solid) {
  near(s.volume, (120*80-10*Math.PI*3**2)*8);
  const holes = s.topology.face.filter(f => f.type === "cylinder");
  assert.equal(holes.length, 10);
  for (const x of [-40,-20,0,20,40]) for (const y of [-25,25]) {
    const hole = holes.find(f => Math.hypot(f.centroid[0]-x,f.centroid[1]-y) < 1e-6);
    assert.ok(hole?.role);
    near(hole.radius!, 3);
    near(hole.area, 6*Math.PI*8);
  }
}

function single(id: string, limits: [number,number,number,number,number,number], inspect: (s: Solid) => void): Check {
  return scene => {
    assert.deepEqual([...scene.keys()], [id]);
    const s = scene.get(id)!;
    bounds(s,...limits);
    inspect(s);
  };
}

const examples: Example[] = [
  { file:"phase25e-validation/LuBan-Electronic-Enclosure-V1", version:8, check:enclosureV1 },
  ...Object.entries({ "":{}, ...variants }).map(([variant, edits]): Example => ({
    file:`phase25f/${productV2}${variant ? `-${variant}` : ""}`, version:10,
    check:(scene,doc) => { examine(doc,scene,edits); },
  })),
  { file:"phase26a/LuBan-Drive-Shaft-V1", version:11,
    check:single("shaft",[0,150,-17.5,17.5,-17.5,17.5],inspectShaft) },
  { file:"phase26b/LuBan-Mounting-Flange-V1", version:12,
    check:single("flange",[-50,50,-50,50,0,12],inspectFlange) },
  { file:"phase26b/LuBan-Mounting-Plate-V1", version:12,
    // Solid bounds are body-local. The part placement lifts this plate by 4 mm.
    check:single("plate",[-60,60,-40,40,-4,4],mountingPlate) },
  { file:"phase26c/LuBan-Mounting-Flange-V2", version:13,
    check:single("flange",[-50,50,-50,50,0,12],checkFlange) },
  { file:"phase26c/LuBan-Electronic-Enclosure-V3", version:13,
    check:scene => { housing(scene); checkEnclosure(scene); } },
  { file:"phase26d/LuBan-Pipe-Elbow-V1", version:14,
    check:single("elbow",[-15,100,-15,15,0,115],inspectPipe) },
  { file:"phase26d/LuBan-Transition-Duct-V1", version:14,
    // End annuli are analytical; the loft's volume check is a Boolean balance.
    check:single("duct",[-40,40,-30,30,0,120],inspectDuct) },
  { file:"phase26e/LuBan-Parametric-Reducer-V1", version:15, check:(scene,doc) => {
    assert.deepEqual([...scene.keys()], ["reducer"]);
    bounds(scene.get("reducer")!, -20,20,-20,20,0,120);
    inspectReducer(current(doc),scene);
  } },
  { file:"phase26e/LuBan-Offset-Mounting-Plate-V1", version:15, check:scene => {
    assert.deepEqual([...scene.keys()], ["plate"]);
    bounds(scene.get("plate")!, -80,80,-50,50,-6,6);
    inspectPlate(scene);
  } },
];

const kernel = await OcctKernel.init();
async function fresh<T>(run: (engine: Geometry) => Promise<T>) {
  const engine = evaluator(kernel);
  try { return await run(engine); }
  finally {
    engine.dispose();
    assert.equal(engine.cacheSize, 0);
    assert.equal(kernel.shapeCount, 0);
  }
}

function snapshot(p: Project, scene: SceneData) {
  assert.deepEqual([...scene.keys()], p.parts.map(b => b.id));
  for (const sketch of p.sketches) if (sketch.plane === "UV") {
    const attachment = scene.attachments.get(sketch.id);
    assert.ok(attachment, sketch.id);
    assert.equal(attachment.face.role, sketch.support.reference.roles[0]);
    assert.deepEqual(attachment.support, sketch.support);
  }
  return [...scene].map(([id,s]) => {
    const { face, edge, vertex } = s.topology, b = s.bounds;
    assert.ok(Number.isFinite(s.volume) && s.volume > 0, id);
    assert.ok(Object.values(b).every(Number.isFinite) && b.xmin < b.xmax && b.ymin < b.ymax && b.zmin < b.zmax);
    assert.ok(s.positions.length && s.indices.length && face.length && edge.length && vertex.length);
    return { id, volume:s.volume, bounds:b, edges:edge.length, vertices:vertex.length,
      faces:face.map(f => `${f.type}:${f.role ?? ""}`).sort(), slots:s.patterns?.map(p => p.slots) };
  });
}

function replay(doc: Document, check?: Check) {
  return fresh(async engine => {
    // Start at the cursor with an empty cache, including when redo exists.
    const active = await engine.build(current(doc));
    check?.(active,doc);
    await engine.verifyHistory(doc);
    const history = [];
    for (const [i,{ project }] of doc.revisions.entries()) {
      const scene = i === doc.index ? active : await engine.build(project);
      history.push(snapshot(project,scene));
      assert.equal(kernel.shapeCount, 0);
    }
    return history;
  });
}

type Expected = Omit<Document,"projectId"> & { projectId:string | undefined };
async function roundTrip(raw: string, expected: Expected, check?: Check) {
  const doc = decode(raw);
  // v1 has no project ID. All other fields, including every feature input,
  // reference, parameter definition and binding, must match before re-saving.
  assert.deepEqual(doc, { ...expected, projectId:expected.projectId ?? doc.projectId });
  const first = await replay(doc,check);
  const text = encode(doc), reopened = decode(text);
  assert.deepEqual(reopened,doc);
  assert.equal(encode(reopened),text);
  assert.deepEqual(await replay(reopened,check),first);
  return first[doc.index];
}

async function archive({ file,version,check }: Example) {
  const raw = await readFile(new URL(`../Archive/${file}.luban`,import.meta.url),"utf8");
  const source = JSON.parse(raw);
  assert.equal(source.format,`luban/${version}`);
  const expected: Document = { ...source, format:"luban/15",
    revisions:source.revisions.map(({ label,project }: Document["revisions"][number]) => ({
      label, project:version === 8 ? { ...project, parameters:[], bindings:[] } : project,
    })) };
  const bodies = await roundTrip(raw,expected,check);
  const p = current(expected);
  console.log(file,source.format,expected.revisions.length,"revisions",p.features.length,"features",
    p.parameters.length,"parameters",p.bindings.length,"bindings",
    bodies.map(s => `${s.id}=${s.volume.toFixed(6)} mm³`).join(", "));
  return { revisions:expected.revisions.length, bodies:bodies.length };
}

// Pre-binding formats not covered by an original archive use in-memory
// fixtures with the respective feature set, not just a renamed v15 header.
async function fixtures() {
  const primitive = commit(blank(),"Plate",assembly(plate));
  const redo = commit(primitive,"Second body",assembly(plate,block));
  const v1 = { format:"luban/1", index:1, revisions:redo.revisions.map(({ label,project:{ name,parts } }) =>
    ({ label,project:{ name,parts } })) };
  const sketch = { id:"hole", name:"Hole", plane:"XY", visible:true, archived:false, ...disk([0,0],6) } as const;
  const loose = commit(primitive,"Circle",putSketch(current(primitive),{ ...sketch, constraints:[] }));
  const constrained = commit(loose,"Constrain",putSketch(current(loose),sketch));
  const { pad,boss,result } = await fresh(featured);
  const attached = await fresh(engine => sketchOn(engine,pad,"A","end","bossSketch",0,10));
  const v4 = commit(blank(),"Pad",pad), v5 = commit(v4,"Face sketch",attached);
  const v6 = commit(v5,"Join",boss), v7 = commit(v6,"Subtract",result);
  const named = commitParameters(v7,"Dimensions",{ create:[
    { id:"width", name:"Width", dimension:"length", definition:mm(100) },
    { id:"half", name:"HalfWidth", dimension:"length", definition:"Width / 2" },
  ] });
  const early = (doc: Document, version: 2 | 3 | 4 | 5 | 6 | 7 | 9) => ({
    version, doc, raw:JSON.stringify(legacyDocument(doc,version),
      (key,value) => version === 2 && key === "constraints" ? undefined : value),
  });
  return [
    { version:1, doc:{ ...redo,index:1,projectId:undefined }, raw:JSON.stringify(v1) },
    early(loose,2),early(constrained,3),early(v4,4),early(v5,5),early(v6,6),early(v7,7),early(named,9),
  ];
}

try {
  const versions = new Set<number>();
  let revisions = 0, bodies = 0;
  for (const example of examples) {
    const result = await archive(example).catch(cause => { throw Error(example.file,{ cause }); });
    versions.add(example.version);
    revisions += result.revisions;
    bodies += result.bodies;
  }
  assert.equal(examples.length,14);
  console.log("Archives:",examples.length,"projects,",revisions,"retained revisions,",bodies,"current bodies");
  for (const { version,doc,raw } of await fixtures()) {
    await roundTrip(raw,doc);
    versions.add(version);
    console.log(`luban/${version} fixture:`,doc.revisions.length,"revisions");
  }
  assert.deepEqual(versions,new Set(Array.from({ length:15 },(_,i) => i+1)));
  console.log("luban/1 through /14 migrated; /15 native. Live OCCT shapes:",kernel.shapeCount);
} finally { kernel[Symbol.dispose](); }
