import { z } from "zod";
import { constraintsSchema, identifier } from "./constraint-schema";
import { supportSchema } from "./reference-schema";

export { identifier };
export const planes = ["XY", "XZ", "YZ"] as const;
export type Plane = typeof planes[number];
export type XY = [number, number];
export type XYZ = [number, number, number];
export type Frame = { origin: XYZ; u: XYZ; v: XYZ; normal: XYZ };
export type Basis = Plane | Frame;
export const frames: Record<Plane, Frame> = {
  XY: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], u: [0, 1, 0], v: [0, 0, 1], normal: [1, 0, 0] },
};
export const frameOf = (plane: Basis) => typeof plane === "string" ? frames[plane] : plane;
export function vectorIn(plane: Basis, [x, y, offset]: XYZ): XYZ {
  const { u, v, normal } = frameOf(plane);
  return u.map((a, i) => a * x + v[i] * y + normal[i] * offset) as XYZ;
}
export function world(plane: Basis, [x, y]: XY, offset = 0): XYZ {
  const { origin } = frameOf(plane);
  return vectorIn(plane, [x, y, offset]).map((n, i) => n + origin[i]) as XYZ;
}
export function local(plane: Basis, point: XYZ): XYZ {
  const { origin, u, v, normal } = frameOf(plane);
  const dot = (a: XYZ) => a.reduce((s, x, i) => s + x * (point[i] - origin[i]), 0);
  return [dot(u), dot(v), dot(normal)];
}
export const signedDistance = (plane: Basis, point: XYZ) => local(plane, point)[2];
export function projectPoint(plane: Basis, point: XYZ): XYZ {
  const [x, y] = local(plane, point);
  return world(plane, [x, y]);
}

export const EPS = 1e-6; // millimetres
export const tau = 2 * Math.PI;
export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const subtract = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
export const add = (a: XY, b: XY): XY => [a[0] + b[0], a[1] + b[1]];
export const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
export const positive = (radians: number) => (radians % tau + tau) % tau;
export const angle = (c: XY, p: XY) => Math.atan2(p[1] - c[1], p[0] - c[0]);
export const polar = (c: XY, r: number, a: number): XY => add(c, [r * Math.cos(a), r * Math.sin(a)]);

// Work relative to the first point to avoid cancellation far from the origin.
export function arc(a: XY, through: XY, b: XY) {
  const u = subtract(through, a), v = subtract(b, a);
  const d = 2 * cross(u, v);
  if (Math.abs(d) <= 2 * EPS * Math.max(distance(a, through), distance(a, b), distance(through, b)))
    throw Error("Choose three distinct, non-collinear arc points.");
  const uu = u[0] ** 2 + u[1] ** 2, vv = v[0] ** 2 + v[1] ** 2;
  const center = add(a, [(v[1] * uu - u[1] * vv) / d, (u[0] * vv - v[0] * uu) / d]);
  const radius = distance(a, center);
  if (!Number.isFinite(radius) || radius > 100000) throw Error("Arc radius exceeds 100,000 mm.");
  const start = angle(center, a);
  const sweep = positive(angle(center, b) - start) - (d < 0 ? tau : 0);
  return { center, radius, start, sweep };
}

const coordinate = z.number().min(-50000).max(50000);
const xy = z.tuple([coordinate, coordinate]);
const attributes = { id: identifier, construction: z.boolean() };
export const entitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...attributes, kind: z.literal("point"), at: xy }),
  z.strictObject({ ...attributes, kind: z.literal("line"), a: xy, b: xy }),
  z.strictObject({ ...attributes, kind: z.literal("circle"), center: xy, radius: z.number().gt(EPS).max(50000) }),
  z.strictObject({ ...attributes, kind: z.literal("arc"), a: xy, through: xy, b: xy }),
]).superRefine((entity, ctx) => {
  if (entity.kind === "line" && distance(entity.a, entity.b) <= EPS)
    ctx.addIssue({ code: "custom", message: "Zero-length line. Pick a different endpoint." });
  if (entity.kind === "arc") {
    try { arc(entity.a, entity.through, entity.b); }
    catch (error) { ctx.addIssue({ code: "custom", message: (error as Error).message }); }
  }
});
export type Entity = z.infer<typeof entitySchema>;
export const unconstrainedSketch = z.strictObject({
  id: identifier, name: z.string().trim().min(1).max(64), plane: z.enum(planes),
  visible: z.boolean(), archived: z.boolean(),
  entities: z.array(entitySchema).max(500).refine(items => new Set(items.map(e => e.id)).size === items.length,
    "Duplicate sketch entity ID."),
});
export const originSketch = unconstrainedSketch.extend({ constraints: constraintsSchema });
export const sketchSchema = z.discriminatedUnion("plane", [
  originSketch.extend({ offset: coordinate.optional() }),
  originSketch.extend({ plane: z.literal("Datum"), datum: identifier }),
  originSketch.extend({ plane: z.literal("UV"), support: supportSchema }),
]);
export type Sketch = z.infer<typeof sketchSchema>;

export function originBasis(s: Exclude<Sketch, { plane: "UV" | "Datum" }>): Basis {
  return s.offset ? { ...frames[s.plane], origin: world(s.plane, [0,0], s.offset) } : s.plane;
}
