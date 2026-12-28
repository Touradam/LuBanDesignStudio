import { Vector3 } from "three";
import type { Part, Project } from "./model";
import type { Recipe, Solid } from "./kernel";
import { actionId, type Chain } from "./boolean";
import type { Combine, Finish, Modification, Turn } from "./features";
import { revolution } from "./revolve";
import { edgeKey } from "./reference-schema";
import type { Region } from "./regions";
import { bodyFrame, checkedFrame, placedFrame, relativePlacement } from "./placement";
import { resolveReference, type Reference } from "./references";
import { originalRole, supportRole, supportSchema, type FaceSupport } from "./reference-schema";
import { frames, frameOf, originBasis, local, projectPoint, vectorIn, type Basis, type Frame, type Sketch, type XY } from "./sketch";
import type { Face } from "./topology";
import type { Resolved } from "./construction";

export type Attachment = { support: FaceSupport; face: Face; body: Frame; world: Frame; paths?: XY[][] };
function constructionPlane(id:string,datums?:ReadonlyMap<string,Resolved>) {
  const resolved = datums?.get(id);
  if (resolved?.kind!=="plane") throw Error("Missing construction plane. Restore its definition.");
  return resolved.frame;
}
export function toolFrame(part: Part, sketch: Sketch, attachments: ReadonlyMap<string, Attachment>,datums?:ReadonlyMap<string,Resolved>) {
  if (sketch.plane==="Datum") return bodyFrame(part,constructionPlane(sketch.datum,datums));
  if (sketch.plane !== "UV") return bodyFrame(part, frameOf(originBasis(sketch)));
  const attachment = attachments.get(sketch.id);
  if (!attachment) throw Error(`${sketch.name}: missing upstream sketch frame.`);
  return sketch.support.reference.body === part.id ? attachment.body : bodyFrame(part, attachment.world);
}
export class EvaluatedScene extends Map<string, Solid> {
  readonly datums = new Map<string,Resolved>();
  readonly attachments = new Map<string, Attachment>();
  readonly programs = new Map<string, Recipe>();
  finish(f: Finish): Chain {
    const input = f.inputs[0], prior = this.programs.get(input);
    if (!prior) throw Error(`${f.name}: missing finishing predecessor.`);
    const { operation, target, body, size, propagation } = f;
    const edges = [...f.edges].sort((a, b) => edgeKey(a) < edgeKey(b) ? -1 : 1);
    const step = { input, operation, target, body, size, propagation, edges };
    return prior.kind === "Chain" ? { ...prior, steps: [...prior.steps, step] }
      : { kind: "Chain", root: input, base: prior, steps: [step] };
  }
  extend(part: Part, source: Sketch, region: Region, f: Modification | Turn): Chain {
    const prior = this.programs.get(f.inputs[1]);
    if (!prior || part.id !== f.body) throw Error(`${f.name}: missing upstream target.`);
    const { operation, parameters, target } = f;
    const plane = toolFrame(part, source, this.attachments,this.datums);
    const step = "axis" in parameters
      ? { ...revolution(plane, source, region, parameters,this.datums,this.basis(source)), operation, target, input: f.inputs[1] }
      : { operation, parameters, target, plane, region, input: f.inputs[1] };
    return prior.kind === "Chain" ? { ...prior, steps: [...prior.steps, step] }
      : { kind: "Chain", root: f.inputs[1], base: prior, steps: [step] };
  }
  combine(target: Part, tool: Part, f: Combine): Chain {
    if (target.id !== f.body || tool.id !== f.tool || target.id === tool.id) throw Error("Select two different bodies.");
    const roots = new Map<string, Chain["base"]>();
    const actions = new Map<string, Chain["steps"][number]>();
    // Both prefixes are already topologically sorted. Merge by stable state,
    // never by recipe equality: identical tools have different provenance.
    for (const id of f.inputs) {
      const program = this.programs.get(id);
      if (!program) throw Error(`${f.name}: unresolved input ${id}.`);
      if (program.kind !== "Chain") roots.set(id, program);
      else {
        roots.set(program.root!, program.base);
        for (const r of program.roots ?? []) roots.set(r.id, r.base);
        for (const action of program.steps) actions.set(actionId(action), action);
      }
    }
    const [[root, base], ...others] = [...roots];
    const matrix = relativePlacement(target, tool);
    return { kind: "Chain", root, base, roots: others.map(([id, base]) => ({ id, base })),
      steps: [...actions.values(), { target: f.target, tool: f.tool, inputs: f.inputs, operation: f.operation, matrix }] };
  }
  basis(sketch: Sketch): Basis {
    if (sketch.plane==="Datum") return constructionPlane(sketch.datum,this.datums);
    if (sketch.plane !== "UV") return originBasis(sketch);
    const resolved = this.attachments.get(sketch.id);
    if (!resolved) throw Error(`${sketch.name}: unresolved supporting face.`);
    return resolved.world;
  }
}
export function supportLabel(project: Project, sketch: Sketch) {
  if (sketch.plane==="Datum") {
    const plane = project.features.find(f=>f.kind==="datum" && f.target===sketch.datum);
    return plane?.kind==="datum" ? plane.name : "Missing plane";
  }
  if (sketch.plane !== "UV") return sketch.offset ? `${sketch.plane} · ${sketch.offset} mm` : sketch.plane;
  const ref = sketch.support.reference;
  const name = project.parts.find(p => p.id === ref.body)?.name;
  const role = originalRole(ref.roles[0]).replace(/^op:[^:]+:/, "");
  if (role.startsWith("bevel:")) return `${name} · chamfer plane`;
  if (ref.tools) return `${name} · ${ref.tools[0].operation} ${role.split(":")[0]}`;
  const generator = ref.generators?.[0];
  if (generator) return `${name} · ${generator.operation} ${role.split(":")[0]}`;
  return `${name} · ${role.includes(":") ? `${role.split(":")[0]} wall` : role}`;
}
export const unsupported = "Sketching requires a planar face with a stable geometric reference. Select a plain box face, extrusion cap or straight wall.";
export function canSketch(ref?: Reference) {
  return supportSchema.safeParse({ kind: "face", convention: "projected-origin-v1", reference: ref, sense: 1 }).success;
}

// Always derive axes in the generating body's coordinates before placement.
// The projected datum is independent of trim area, holes and tessellation.
export function resolveSupport(project: Project, scene: ReadonlyMap<string, Solid>,
  reference: Reference | undefined, sourceFrames: ReadonlyMap<string, Attachment>, expected?: FaceSupport,
  datums:ReadonlyMap<string,Resolved>|undefined = scene instanceof EvaluatedScene ? scene.datums : undefined): Attachment {
  const parsed = supportSchema.safeParse({ kind: "face", convention: "projected-origin-v1", reference, sense: 1 });
  if (!parsed.success) throw Error(unsupported);
  const support = parsed.data;
  const ref = support.reference;
  const part = project.parts.find(p => p.id === ref.body);
  if (!part) throw Error("Missing parent body.");
  if (part.group === "Archive") throw Error("Restore the supporting body from Archive.");
  const match = resolveReference(ref, project, scene);
  if (match.status !== "resolved") throw Error(`Supporting face ${match.status}. It may have split or disappeared. Restore its original profile and face type.`);
  const face = match.element;
  if (face.kind !== "face" || face.type !== "plane" || !face.normal || !(face.area > 0)) throw Error(unsupported);
  const role = supportRole(ref.roles[0]).replace(/^op:[^:]+:/, "");
  const bevel = role.startsWith("bevel:") ? role.split(":").slice(2) : undefined;
  const n = new Vector3(...face.normal);
  let datum = frames.XY, u = new Vector3(1, 0, 0);
  let axis: Vector3;
  const tool = ref.tools?.[0];
  const origin = tool ? project.parts.find(p => p.id === tool.body) : part;
  if (!origin) throw Error("Missing original tool for this support.");
  const intoTarget = (basis: Frame) => tool ? bodyFrame(part, placedFrame(origin, basis)) : basis;
  const producer = tool?.producer ?? ref.producer;
  const generator = ref.generators?.[0];
  const source = generator?.sketch ?? (producer.kind === "Extrusion" ? producer.sketch : undefined);
  if (source) {
    const sketch = project.sketches.find(s => s.id === source);
    if (!sketch) throw Error("Missing source sketch.");
    const basis = generator ? toolFrame(origin, sketch, sourceFrames,datums)
      : sketch.plane === "Datum" ? constructionPlane(sketch.datum,datums)
      : sketch.plane === "UV" ? sourceFrames.get(sketch.id)?.world : frameOf(originBasis(sketch));
    if (!basis) throw Error("Missing upstream sketch frame.");
    datum = intoTarget(basis);
    axis = new Vector3(...datum.normal);
    if (role === "start" || role === "end") u = new Vector3(...datum.u);
    else {
      const line = sketch.entities.find(e => e.id === (bevel ? bevel[3] : role.split(":")[2]));
      if (!line || line.kind !== "line" || line.construction) throw Error("Missing generating line.");
      u = new Vector3(...vectorIn(datum, [line.b[0] - line.a[0], line.b[1] - line.a[1], 0])).normalize();
      if (bevel) {
        // Equal setbacks between a cap and a straight extrusion wall.
        const dot = axis.dot(n);
        if (Math.abs(Math.abs(dot) - Math.SQRT1_2) > 1e-10) throw Error("Inconsistent chamfer plane.");
        axis = n.clone().multiplyScalar(Math.sign(dot));
      } else axis = u.clone().cross(axis);
    }
  } else {
    if (origin.shape.kind !== "Box" || origin.shape.rim || origin.shape.slots || origin.shape.fillet) throw Error(unsupported);
    datum = intoTarget(frames.XY);
    const axes = [datum.u, datum.v, datum.normal];
    const direction = (r: string) => new Vector3(...axes["XYZ".indexOf(r[0])]).multiplyScalar(r[1] === "+" ? 1 : -1);
    if (bevel) {
      axis = direction(bevel[0]).add(direction(bevel[1])).normalize();
      u = direction(bevel[0]).cross(direction(bevel[1]));
    } else {
      axis = direction(role);
      u = new Vector3(...(role[0] === "X" ? datum.v : datum.u));
    }
    if (axis.dot(n) * (tool?.operation === "subtract" || ref.roles[0].startsWith("wall:") ? -1 : 1) < 0)
      throw Error("Inconsistent box orientation.");
  }
  if (axis.clone().cross(n).length() > 1e-10) throw Error("Invalid supporting face orientation.");
  support.sense = axis.dot(n) < 0 ? -1 : 1;
  if (expected && expected.sense !== support.sense)
    throw Error("Supporting normal reversed. Restore the original direction to avoid mirroring the sketch.");
  const body = checkedFrame({ origin: face.point ?? face.centroid, u: u.toArray(),
    v: n.clone().cross(u).toArray(), normal: n.toArray() });
  body.origin = projectPoint(body, datum.origin);
  return { support, face, body, world: placedFrame(part, body) };
}

// Only for the non-interactive overlay. Each polyline belongs to an actual
// trimmed edge of the resolved face, including the inner wires.
export function boundaryPaths({ face, body, paths }: Attachment, solid: Solid): XY[][] {
  if (paths) return paths;
  const { edge, lines } = solid.topology;
  return face.edges.map(id => {
    const { offset, count } = edge[id];
    const points: XY[] = [];
    for (let i = offset; i < offset + count; i += 3) {
      const [x, y] = local(body, [lines[i], lines[i + 1], lines[i + 2]]);
      points.push([x, y]);
    }
    return points;
  });
}
