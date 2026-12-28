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
export const holeSchema = simple.refine(s => (s.mode === "blind") === (s.depth !== undefined),
  "Only blind holes require a depth.");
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
  if (!(k.distanceBetween(face, point) < 1e-7) ||
      k.getSubShapes(face, "edge").some(e => !(k.distanceBetween(e, point) > hole.diameter/2 + 1e-7)))
    throw Error("Move the hole inside the face and leave clearance around its opening.");
}

export function cutter(k: OcctKernel, stock: ShapeHandle, drill: Drill, reach?: number): Tool {
  const { center, normal, hole } = drill;
  const { u, v } = holeAxes(normal);
  const depth = reach ?? hole.depth ?? throughDistance({ origin: center.toArray(), normal: normal.toArray(),
    u: u.toArray(), v: v.toArray() }, "negative", preciseBounds(k, stock));
  const pose = new Matrix4().makeBasis(u, v.negate(), normal.clone().negate()).setPosition(center);
  const handle = k.transform(k.makeCylinder(hole.diameter/2, depth), rows(pose));
  checkMeasure(volume(k, handle), Math.PI*(hole.diameter/2)**2*depth, "drill volume");
  const roles = new Map<number, string>();
  k.getSubShapes(handle, "face").forEach((f, i) => {
    if (k.surfaceType(f) === "cylinder") roles.set(i, "shaft");
    else {
      const p = k.getSurfaceCenterOfMass(f);
      if (Math.abs(new Vector3(p.x,p.y,p.z).sub(center).dot(normal) + depth) < 1e-6) roles.set(i, "floor");
    }
  });
  return { handle, roles };
}

export function checkDrill(k: OcctKernel, result: Tool, prefix: string, hole: Hole) {
  const roles = new Set(result.roles.values());
  if (!roles.has(prefix+"shaft")) throw Error("The hole was split or missed its target. Check placement.");
  if (hole.mode === "blind" && !roles.has(prefix+"floor"))
    throw Error("Blind hole breaks through the target. Reduce depth or choose Through All.");
}
