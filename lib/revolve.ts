import { z } from "zod";
import type { Resolved } from "./construction";
import { arc, cross, distance, frameOf, identifier, local, originBasis, positive, subtract, tau,
  type Basis, type Sketch, type XY } from "./sketch";
import type { Region } from "./regions";

export const revolveSchema = z.strictObject({
  axis: z.union([z.enum(["horizontal", "vertical"]), z.strictObject({ line: identifier }), z.strictObject({ datum: identifier })]),
  angle: z.number().positive().max(tau),
  direction: z.enum(["forward", "reverse", "symmetric"]),
});
export type Revolve = z.infer<typeof revolveSchema>;
export type Revolution = {
  kind: "Revolution"; plane: Basis; region: Region;
  axis: [XY, XY]; angle: number; direction: Revolve["direction"];
};

export function resolveAxis(source: Sketch, axis: Revolve["axis"], datums?: ReadonlyMap<string, Resolved>,
  worldPlane?: Basis): [XY, XY] {
  if (axis === "horizontal") return [[0, 0], [1, 0]];
  if (axis === "vertical") return [[0, 0], [0, 1]];
  if ("datum" in axis) {
    const datum = datums?.get(axis.datum);
    if (datum?.kind !== "axis") throw Error("Select a valid construction axis for the revolution.");
    const support = source.plane === "Datum" ? datums?.get(source.datum) : undefined;
    const basis = worldPlane ?? (source.plane === "Datum" || source.plane === "UV"
      ? support?.kind === "plane" ? support.frame : undefined
      : originBasis(source));
    if (!basis) throw Error("Resolve the sketch plane before using a construction axis.");
    // The tool plane can be body-local for Join/Cut. Project the world axis
    // into the source sketch once, then reuse the same UV coordinates there.
    const [x, y, offset] = local(basis, datum.point);
    const [u, v, normal] = local({ ...frameOf(basis), origin: [0, 0, 0] }, datum.direction);
    const length = Math.hypot(u, v);
    if (!(Math.abs(offset) <= 1e-7 && length > 0 && Number.isFinite(length) && Math.abs(normal) <= length * 1e-10))
      throw Error("The construction axis must lie in the sketch plane.");
    return [[x, y], [x + u / length, y + v / length]];
  }
  const e = source.entities.find(e => e.id === axis.line);
  if (e?.kind !== "line" || distance(e.a, e.b) < 1e-6)
    throw Error("Missing or invalid axis. Select a straight line or construction centerline in the source sketch.");
  return [e.a, e.b];
}

export function revolution(plane: Basis, source: Sketch, region: Region, p: Revolve,
  datums?: ReadonlyMap<string, Resolved>, worldPlane: Basis = plane): Revolution {
  return { kind: "Revolution", plane, region, axis: resolveAxis(source, p.axis, datums, worldPlane),
    angle: p.angle, direction: p.direction };
}

// Linear support extrema are at endpoints or at the two circle tangencies.
// Test only tangencies inside each trimmed arc, never the sampled display path.
export function checkRevolution({ region, axis: [a, b], angle, direction }: Revolution) {
  if (!(angle > 0 && angle <= tau)) throw Error("Use an angle above 0° and at most 360°.");
  revolveSchema.shape.direction.parse(direction);
  const length = distance(a, b);
  if (!(length >= 1e-6 && Number.isFinite(length))) throw Error("Select a nonzero straight axis.");
  const u: XY = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const offset = (p: XY) => cross(u, subtract(p, a));
  const limits: number[] = [];
  for (const edge of region.outer.edges) {
    if (edge.kind !== "circle") limits.push(offset(edge.a), offset(edge.b));
    if (edge.kind === "line") continue;
    const c = edge.kind === "circle" ? edge : arc(edge.a, edge.through, edge.b);
    for (const sign of [-1, 1]) {
      const t = Math.atan2(sign * u[0], -sign * u[1]);
      if ("sweep" in c && positive((t - c.start) * Math.sign(c.sweep)) > Math.abs(c.sweep)) continue;
      limits.push(offset(c.center) + sign * c.radius);
    }
  }
  if (Math.min(...limits) < -1e-8 && Math.max(...limits) > 1e-8)
    throw Error("Profile crosses the axis. Keep the entire region on one side; touching the axis is allowed.");
  return u;
}
