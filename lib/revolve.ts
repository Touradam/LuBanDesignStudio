import { z } from "zod";
import { arc, cross, distance, identifier, positive, subtract, tau, type Basis, type Sketch, type XY } from "./sketch";
import type { Region } from "./regions";

export const revolveSchema = z.strictObject({
  axis: z.union([z.enum(["horizontal", "vertical"]), z.strictObject({ line: identifier })]),
  angle: z.number().positive().max(tau),
  direction: z.enum(["forward", "reverse", "symmetric"]),
});
export type Revolve = z.infer<typeof revolveSchema>;
export type Revolution = {
  kind: "Revolution"; plane: Basis; region: Region;
  axis: [XY, XY]; angle: number; direction: Revolve["direction"];
};

export function resolveAxis(source: Sketch, axis: Revolve["axis"]): [XY, XY] {
  if (axis === "horizontal") return [[0, 0], [1, 0]];
  if (axis === "vertical") return [[0, 0], [0, 1]];
  const e = source.entities.find(e => e.id === axis.line);
  if (e?.kind !== "line" || distance(e.a, e.b) < 1e-6)
    throw Error("Missing or invalid axis. Select a straight line or construction centerline in the source sketch.");
  return [e.a, e.b];
}

export function revolution(plane: Basis, source: Sketch, region: Region, p: Revolve): Revolution {
  return { kind: "Revolution", plane, region, axis: resolveAxis(source, p.axis), angle: p.angle, direction: p.direction };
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
