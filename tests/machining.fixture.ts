import assert from "node:assert/strict";
import { latestState } from "../lib/features";
import type { Geometry, SceneData } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import { commit, commitParameters, current, putMachining, putPattern, type Project } from "../lib/model";
import { planarSchema } from "../lib/reference-schema";
import { captureReference } from "../lib/references";
import { blank } from "../lib/sample";
import { tau } from "../lib/sketch";
import { centers, disk, Enclosure, rectangle } from "./enclosure.fixture";
import { dimensions, flangeBlank, near } from "./flange.fixture";
import { independent, mm } from "./parametric-enclosure.fixture";

async function support(engine: Geometry, p: Project, body: string, role: string) {
  const t = (await engine.build(p)).get(body)!.topology;
  const matches = t.face.filter(f => f.role === role);
  assert.equal(matches.length, 1, role);
  return planarSchema.parse(captureReference(p, body, t, matches[0]));
}

export async function flangeV2(engine: Geometry) {
  const sizes = { ...dimensions, Opening: 10, Recess: 4 };
  const doc = flangeBlank("LuBan-Mounting-Flange-V2", Object.fromEntries(Object.entries(sizes).filter(([k]) => k !== "Chamfer")));
  const p = current(doc);
  const seed = putMachining(p, { kind: "hole", target: "Bolt", name: "Bolt seat", operation: "cut",
    body: "flange", inputs: [latestState(p.features, "flange")],
    faces: [await support(engine, p, "flange", "outer:line:p2")],
    sizes: { type: "counterbore", mode: "through", u: 35, v: 0, diameter: 6, opening: 10, recess: 4 } },
  Object.entries({ u: "BoltRadius", diameter: "HoleDiameter", opening: "Opening", recess: "Recess" })
    .map(([key,parameter]) => ({ target: `hole:Bolt:${key}`, parameter })));
  return commit(commit(doc, "Bolt seat", seed), "Bolt circle", putPattern(seed, {
    kind: "pattern", target: "bolts", name: "Bolt circle", operation: "cut", generator: "hole:Bolt",
    body: "flange", inputs: [], spec: { kind: "circular", axis: "Z", reverse: false, count: 8, angle: tau } },
  [{ target: "pattern:bolts:count", parameter: "HoleCount" }, { target: "pattern:bolts:angle", parameter: "Span" }]));
}

export function checkFlange(s: Solid, edits: Partial<typeof dimensions & { HoleCount: number }> = {}) {
  const p = { ...dimensions, HoleCount: 8, ...edits };
  const n = p.HoleCount, h = p.Thickness, r = p.HoleDiameter/2;
  near(s.volume, Math.PI * (((p.FlangeDiameter/2)**2-(p.BoreDiameter/2)**2)*h - n*(r*r*(h-4)+100)));
  near(s.bounds.xmax,p.FlangeDiameter/2); near(s.bounds.zmax,h);
  assert.deepEqual(s.patterns![0].slots, Array.from({ length: n-1 }, (_,i) => String(i+1)));
  const walls = s.topology.face.filter(f => f.type === "cylinder");
  assert.equal(walls.length, 2*n+2);
  for (let i = 0; i < n; i++) {
    const a = tau*i/n, x = p.BoltCircle/2*Math.cos(a), y = p.BoltCircle/2*Math.sin(a);
    for (const [radius,length] of [[5,4],[r,h-4]]) {
      const face = walls.find(f => Math.hypot(f.centroid[0]-x, f.centroid[1]-y, f.radius!-radius) < 1e-6);
      assert.ok(face?.role?.startsWith(i ? `repeat:bolts:${i}:` : "drill:Bolt:"));
      near(face!.area,tau*radius*length);
    }
  }
}

const grid = { kind: "linear", axis: "X", count: 2, spacing: 92, reverse: false,
  second: { axis: "Y", count: 2, spacing: 52, reverse: false } } as const;

export class EnclosureV3 extends Enclosure {
  async build() {
    this.doc = blank("LuBan-Electronic-Enclosure-V3");
    await this.plate("base",32);
    await this.corners("base");
    const top = await support(this.engine,this.project,"base","end");
    this.doc = commit(this.doc,"Shell",putMachining(this.project, { kind: "shell", operation: "shell",
      body: "base", target: "skin", name: "Uniform walls", inputs: [latestState(this.project.features,"base")],
      faces: [top], direction: "inward", sizes: { thickness: 3 } }));
    await this.modify("boss","PCB boss","wall:skin:start",disk(centers[0],8),{ join: 8 });
    this.doc = commit(this.doc,"Boss array",putPattern(this.project, { kind: "pattern", body: "base", inputs: [],
      name: "Boss array", target: "mounts", generator: "modify:boss", operation: "join", spec: grid }));
    const mount = await support(this.engine,this.project,"base","op:boss:end");
    this.doc = commit(this.doc,"Blind countersink",putMachining(this.project, { kind: "hole", operation: "cut",
      body: "base", target: "screw", name: "Blind countersink", inputs: [latestState(this.project.features,"base")],
      faces: [mount], sizes: { type: "countersink", mode: "blind", depth: 6, diameter: 3, opening: 4,
        angle: Math.PI/2, u: centers[0][0], v: centers[0][1] } }));
    this.doc = commit(this.doc,"Screw array",putPattern(this.project,{ kind: "pattern", body: "base", inputs: [],
      name: "Screw array", target: "screws", generator: "hole:screw", operation: "cut", spec: grid }));
    await this.connector();
    await this.plate("lid",3,"rim:skin:end");
    await this.corners("lid");
    await this.modify("vent","Lid vent","end",rectangle(30,2,[0,-15]),"through","lid");
    this.doc = commit(this.doc,"Vent array",putPattern(this.project,{ kind: "pattern", body: "lid", inputs: [],
      name: "Vent array", target: "vents", generator: "modify:vent", operation: "cut",
      spec: { kind: "linear", axis: "Y", count: 6, spacing: 6, reverse: false } }));
    const field = (name: string) => ({ id: `id_${name}`, name, dimension: "length" as const });
    const create = [
      ...Object.entries(independent).filter(([name]) => name !== "FloorThickness")
        .map(([name,v]) => ({ ...field(name), definition: mm(v) })),
      { ...field("PortReach"), definition: "WallThickness + 1 mm" },
      { ...field("LeadDiameter"), definition: "MountingHoleDiameter + 1 mm" },
    ];
    const targets = { "shell:skin:thickness": "WallThickness", "extrude:basePad": "BaseHeight",
      "extrude:lidPad": "LidThickness", "sketch:bossPlan:diameter": "BossDiameter",
      "hole:screw:diameter": "MountingHoleDiameter", "hole:screw:opening": "LeadDiameter", "modify:port": "PortReach",
      "sketch:basePlan:width": "EnclosureWidth", "sketch:lidPlan:width": "EnclosureWidth",
      "sketch:basePlan:depth": "EnclosureDepth", "sketch:lidPlan:depth": "EnclosureDepth",
      "finish:baseRound": "ExternalRadius", "finish:lidRound": "ExternalRadius" };
    this.doc = commitParameters(this.doc, "Engineering dimensions", { create },
      Object.entries(targets).map(([target,name]) => ({ target, parameter: field(name).id })));
    return this.doc;
  }
}

export function checkEnclosure(scene: SceneData, t = 3) {
  const base = scene.get("base")!, lid = scene.get("lid")!, loss = 4-Math.PI;
  const cavity = ((120-2*t)*(80-2*t)-loss*(5-t)**2)*(32-t);
  const boss = Math.PI*(4**2*8-1.5**2*6-1.5*0.25-0.125/3);
  near(base.volume,(9600-25*loss)*32-cavity+4*boss-40*t);
  near(lid.volume,(9600-25*loss-360)*3);
  near(scene.attachments.get("lidPlan")!.body.origin[2],32);
  const faces = base.topology.face;
  const floor = faces.find(f => f.role === "wall:skin:start")!;
  near(floor.centroid[2],t); near(floor.bounds.xmax,60-t); near(floor.bounds.ymax,40-t);
  assert.equal(faces.filter(f => f.type === "cylinder" && Math.abs(f.radius!-(5-t)) < 1e-6 &&
    Math.abs(f.bounds.zmin-t) < 1e-6 && Math.abs(f.bounds.zmax-32) < 1e-6).length,4);
  for (const [x,y] of centers) {
    const bore = faces.find(f => f.type === "cone" && Math.hypot(f.centroid[0]-x,f.centroid[1]-y) < 1e-6)!;
    near(bore.bounds.zmax,t+8); near(bore.bounds.zmin,t+7.5);
  }
  assert.equal(lid.patterns![0].slots.length,5);
}
