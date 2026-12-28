import { Matrix4, Vector3 } from "three";
import { z } from "zod";
import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { Tool } from "./repetition";
import { preciseBounds, volume } from "./boolean";
import { checkMeasure } from "./face";
import { rows } from "./placement";
import { throughDistance } from "./extrusion";

const size = z.number().min(0.001, "Enter a positive dimension.").max(10000);
const coordinate = z.number().min(-150000).max(150000);
const simple = z.strictObject({ type: z.literal("simple"), u: coordinate, v: coordinate, diameter: size,
  mode: z.enum(["through", "blind"]), depth: size.optional() });
const counterbore = simple.extend({ type: z.literal("counterbore"), opening: size, recess: size });
const countersink = simple.extend({ type: z.literal("countersink"), opening: size,
  angle: z.number().gt(0, "Included angle must be positive.").lt(Math.PI, "Included angle must be below 180°.") });
const profile = z.discriminatedUnion("type", [simple, counterbore, countersink]);
export function transition(h: z.infer<typeof profile>) {
  return h.type === "simple" ? 0 : h.type === "counterbore" ? h.recess :
    (h.opening - h.diameter) / (2 * Math.tan(h.angle / 2));
}
export const holeSchema = profile.refine(s => (s.mode === "blind") === (s.depth !== undefined),
  "Only blind holes require a depth.").refine(h => h.type === "simple" || h.opening > h.diameter,
  "Opening diameter must exceed hole diameter.").refine(h => h.type === "simple" ||
    (transition(h) >= 0.001 && transition(h) < (h.depth ?? 10000)),
  "The recess must leave room for the cylindrical hole. Reduce its depth or opening diameter.");
export type Hole = z.infer<typeof holeSchema>;
export type HoleStep = { input: string; target: string; operation: "cut"; face: string; hole: Hole };
export type Drill = { center: Vector3; normal: Vector3; hole: Hole };

// U is projected body X (Y on X-normal faces). The origin is projected
// body zero, so the center never moves just because a trim changes.
export function holeAxes(normal: Vector3) {
  const u = (Math.abs(normal.x) > 0.999999 ? new Vector3(0,1,0) : new Vector3(1,0,0))
    .projectOnPlane(normal).normalize();
  return { u, v: normal.clone().cross(u) };
}
export function locateDrill(k: OcctKernel, stock: Tool, step: HoleStep): Drill {
  const faces = k.getSubShapes(stock.handle, "face").filter((_, i) => stock.roles.get(i) === step.face);
  if (faces.length !== 1 || k.surfaceType(faces[0]) !== "plane")
    throw Error("Reselect a unique planar face for the hole.");
  const face = faces[0], n = k.surfaceNormal(face, 0, 0), p = k.getSurfaceCenterOfMass(face);
  const normal = new Vector3(n.x,n.y,n.z).normalize(), { u, v } = holeAxes(normal);
  const hole = holeSchema.parse(step.hole);
  const center = normal.clone().multiplyScalar(normal.dot(new Vector3(p.x,p.y,p.z)))
    .addScaledVector(u, hole.u).addScaledVector(v, hole.v);
  checkEntry(k, face, center, hole);
  return { center, normal, hole };
}

function checkEntry(k: OcctKernel, face: ShapeHandle, center: Vector3, hole: Hole) {
  const point = k.makeVertex(center.x,center.y,center.z);
  const radius = (hole.type === "simple" ? hole.diameter : hole.opening)/2;
  if (!(k.distanceBetween(face, point) < 1e-7) ||
      k.getSubShapes(face, "edge").some(e => !(k.distanceBetween(e, point) > radius + 1e-7)))
    throw Error("Move the hole inside the face and leave clearance around its opening.");
}

export function repeatedDrill(k: OcctKernel, stock: ShapeHandle, drill: Drill, m: number[]) {
  const matrix = new Matrix4().set(m[0],m[1],m[2],m[3], m[4],m[5],m[6],m[7], m[8],m[9],m[10],m[11], 0,0,0,1);
  const center = drill.center.clone().applyMatrix4(matrix), normal = drill.normal.clone().transformDirection(matrix);
  const point = k.makeVertex(center.x, center.y, center.z);
  const face = k.getSubShapes(stock, "face").find(f => {
    if (k.surfaceType(f) !== "plane") return false;
    const n = k.surfaceNormal(f,0,0);
    return normal.dot(new Vector3(n.x,n.y,n.z)) > 1-1e-10 && k.distanceBetween(f, point) < 1e-7;
  });
  if (!face) throw Error("Hole needs a planar entry. Check pattern placement and direction.");
  checkEntry(k, face, center, drill.hole);
  // Rotationally symmetric tool: transform the complete profile's frame,
  // recomputing the Through All extent against the receiving stock.
  return cutter(k, stock, { center, normal, hole: drill.hole });
}

export function cutter(k: OcctKernel, stock: ShapeHandle, drill: Drill): Tool {
  const { center, normal, hole } = drill;
  const { u, v } = holeAxes(normal);
  const depth = hole.depth ?? throughDistance({ origin: center.toArray(), normal: normal.toArray(),
    u: u.toArray(), v: v.toArray() }, "negative", preciseBounds(k, stock));
  const pose = new Matrix4().makeBasis(u, v.negate(), normal.clone().negate()).setPosition(center);
  const d = transition(hole), r = hole.diameter/2;
  if (depth - d < 1e-6) throw Error("Recess reaches through the stock. Reduce opening size or depth.");
  let shape = k.makeCylinder(r, depth-d), expected = Math.PI*r*r*(depth-d);
  if (hole.type !== "simple") {
    const R = hole.opening/2;
    const head = hole.type === "counterbore" ? k.makeCylinder(R, d) : k.makeCone(R, r, d);
    expected += Math.PI*d*(hole.type === "counterbore" ? R*R : (R*R+R*r+r*r)/3);
    shape = k.fuse(head, k.translate(shape, 0, 0, d));
  }
  const handle = k.transform(shape, rows(pose));
  checkMeasure(volume(k, handle), expected, "drill volume");
  const roles = new Map<number, string>();
  k.getSubShapes(handle, "face").forEach((f, i) => {
    const type = k.surfaceType(f);
    if (type === "cylinder") {
      const cylinder = k.surfaceData(f);
      if (cylinder.kind === "cylinder") roles.set(i, Math.abs(cylinder.radius-r) < 1e-7 ? "shaft" : "seat");
    } else if (type === "cone") roles.set(i, "cone");
    else {
      const p = k.getSurfaceCenterOfMass(f);
      const z = -new Vector3(p.x,p.y,p.z).sub(center).dot(normal);
      if (Math.abs(z-depth) < 1e-6) roles.set(i, "floor");
      else if (d && Math.abs(z-d) < 1e-6) roles.set(i, "shoulder");
    }
  });
  return { handle, roles };
}

export function checkDrill(k: OcctKernel, result: Tool, prefix: string, hole: Hole) {
  const faces = k.getSubShapes(result.handle, "face");
  const area = (name: string) => {
    const found = faces.filter((_,i) => result.roles.get(i) === prefix+name);
    return found.length === 1 ? k.getSurfaceArea(found[0]) : 0;
  };
  const d = transition(hole), r = hole.diameter/2;
  if (!area("shaft")) throw Error("Hole missed or split its target. Check placement and recess depth.");
  if (hole.depth !== undefined) {
    if (Math.abs(area("floor") - Math.PI*r*r) > 1e-6)
      throw Error("Blind hole breaks through the target. Reduce depth or choose Through All.");
    checkMeasure(area("shaft"), 2*Math.PI*r*(hole.depth-d), "blind cylinder area");
  }
  if (hole.type !== "simple") {
    const R = hole.opening/2;
    if (hole.type === "counterbore") {
      checkMeasure(area("seat"), 2*Math.PI*R*d, "counterbore wall");
      checkMeasure(area("shoulder"), Math.PI*(R*R-r*r), "counterbore shoulder");
    } else checkMeasure(area("cone"), Math.PI*(R+r)*Math.hypot(d,R-r), "countersink cone");
  }
}
