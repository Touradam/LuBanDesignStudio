import { Matrix4, Vector3 } from "three";
import { z } from "zod";
import type { Resolved } from "./construction";
import { identifier } from "./constraint-schema";
import { edgeState, referenceSchema, type Reference } from "./reference-schema";
import type { Instance } from "./repetition";
import { rows } from "./placement";

export const instanceLimit = 64;
const count = z.int("Count must be a whole number.").min(2, "Include the seed and at least one copy.").max(instanceLimit);
const construction = z.strictObject({ datum: identifier });
const axis = z.union([z.enum(["X", "Y", "Z"]), referenceSchema, construction]);
const linearDirection = z.strictObject({
  axis, count, spacing: z.number().min(0.001, "Spacing must be positive (at least 0.001 mm).").max(10000),
  reverse: z.boolean(),
});
const mirror = z.strictObject({
  kind: z.literal("mirror"), plane: z.union([z.enum(["XY", "XZ", "YZ"]), referenceSchema, construction]),
  offset: z.number().min(-10000).max(10000).optional(),
});
const linear = linearDirection.extend({ kind: z.literal("linear"), second: linearDirection.optional() });
const circular = z.strictObject({ kind: z.literal("circular"), axis, count, reverse: z.boolean(),
  angle: z.number().positive("The total angle must be positive.").max(2 * Math.PI, "Use at most 360°.") });
export const patternSchema = z.discriminatedUnion("kind", [mirror, linear, circular]).refine(
  p => p.kind !== "linear" || p.count * (p.second?.count ?? 1) <= instanceLimit,
  `Use at most ${instanceLimit} instances including the seed.`);
export type PatternSpec = z.infer<typeof patternSchema>;
function references(spec: PatternSpec) {
  const values = spec.kind === "mirror" ? [spec.plane] :
    [spec.axis, spec.kind === "linear" ? spec.second?.axis : undefined];
  return values.filter(v => typeof v === "object");
}
export function datums(spec: PatternSpec): Reference[] {
  return references(spec).filter((v): v is Reference => !("datum" in v));
}
export function patternInputs(input: string, spec: PatternSpec, generator?: string) {
  const refs = references(spec).map(v => "datum" in v ? `datum:${v.datum}` : edgeState(v));
  return [...new Set([input, ...generator ? [generator] : [], ...refs])];
}
export function slots(spec: PatternSpec) {
  if (spec.kind === "mirror") return ["1"];
  if (spec.kind === "circular") return Array.from({ length: spec.count - 1 }, (_, i) => String(i + 1));
  return Array.from({ length: spec.count * (spec.second?.count ?? 1) - 1 },
    (_, i) => `${(i + 1) % spec.count}_${Math.floor((i + 1) / spec.count)}`);
}
export const instanceId = (target: string, slot: string) => `inst_${target}_${slot}`;
export type Datum = { point: Vector3; direction: Vector3 };
type Resolve = (ref: Reference, kind: "plane" | "line" | "axis") => Datum;
const axes = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] } as const;
const normal = { XY: "Z", XZ: "Y", YZ: "X" } as const;

function about(p: Vector3, linear: Matrix4) {
  return linear.setPosition(p.clone().sub(p.clone().applyMatrix4(linear)));
}

// World-space construction followed by a change into the receiving body's frame.
export function instances(spec: PatternSpec, source = new Matrix4(), output = source,
  resolve: Resolve = () => { throw Error("Reselect the missing pattern reference."); },
  datums?: ReadonlyMap<string, Resolved>): Instance[] {
  function reference(ref: Reference | z.infer<typeof construction>, kind: "plane" | "line" | "axis"): Datum {
    if (!("datum" in ref)) return resolve(ref, kind);
    const datum = datums?.get(ref.datum);
    if (kind === "plane" && datum?.kind === "plane")
      return { point: new Vector3(...datum.frame.origin), direction: new Vector3(...datum.frame.normal) };
    if (kind !== "plane" && datum?.kind === "axis")
      return { point: new Vector3(...datum.point), direction: new Vector3(...datum.direction) };
    throw Error(`Reselect the missing or invalid construction ${kind === "plane" ? "plane" : "axis"}.`);
  }
  const inverse = output.clone().invert();
  const instance = (slot: string, transform: Matrix4) => ({
    slot, matrix: rows(inverse.clone().multiply(transform).multiply(source)),
  });
  const parsed = patternSchema.safeParse(spec);
  if (!parsed.success) throw Error(parsed.error.issues[0].message);
  if (spec.kind === "circular") {
    const { point, direction } = typeof spec.axis === "string"
      ? { point: new Vector3(), direction: new Vector3(...axes[spec.axis]) } : reference(spec.axis, "axis");
    const pitch = spec.angle / (spec.angle === 2 * Math.PI ? spec.count : spec.count - 1);
    const u = direction.clone().normalize();
    return Array.from({ length: spec.count - 1 }, (_, i) => instance(`${i + 1}`,
      about(point, new Matrix4().makeRotationAxis(u, (spec.reverse ? -1 : 1) * pitch * (i + 1)))));
  }
  if (spec.kind === "linear") {
    const increment = (item: z.infer<typeof linearDirection>) => {
      const u = typeof item.axis === "string" ? new Vector3(...axes[item.axis]) : reference(item.axis, "line").direction.clone();
      return u.normalize().multiplyScalar(item.spacing * (item.reverse ? -1 : 1));
    };
    const u = increment(spec), v = spec.second ? increment(spec.second) : new Vector3();
    if (spec.second && Math.abs(u.dot(v)) > u.length() * v.length() * 1e-8)
      throw Error("Choose perpendicular directions for a rectangular pattern.");
    const list: Instance[] = [];
    for (let j = 0; j < (spec.second?.count ?? 1); j++) for (let i = 0; i < spec.count; i++) {
      if (!i && !j) continue;
      const shift = u.clone().multiplyScalar(i).addScaledVector(v, j);
      list.push(instance(`${i}_${j}`, new Matrix4().makeTranslation(shift)));
    }
    return list;
  }
  const { point, direction } = typeof spec.plane === "string"
    ? { point: new Vector3(), direction: new Vector3(...axes[normal[spec.plane]]) } : reference(spec.plane, "plane");
  const unit = direction.clone().normalize();
  const { x, y, z } = unit;
  const reflection = new Matrix4().set(
    1 - 2*x*x, -2*x*y, -2*x*z, 0,
    -2*y*x, 1 - 2*y*y, -2*y*z, 0,
    -2*z*x, -2*z*y, 1 - 2*z*z, 0,
    0, 0, 0, 1);
  return [instance("1", about(point.clone().addScaledVector(unit, spec.offset ?? 0), reflection))];
}
