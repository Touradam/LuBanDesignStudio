import { z } from "zod";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const anchor = z.enum(["a", "b", "center", "at"]);
const point = z.strictObject({ entity: identifier, anchor });
const whole = z.strictObject({ entity: identifier });
const pair = z.tuple([point, point]);
const objects = z.tuple([whole, whole]);
const coordinate = z.number().min(-1e8).max(1e8);
const position = z.tuple([coordinate, coordinate]);
const base = { version: z.literal(1), id: identifier };
const dimension = {
  ...base, label: position,
  // Null is a live measurement, never a stale cached target.
  value: z.number().min(-150000).max(150000).nullable(),
};
export const constraintSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("fixed"), refs: z.tuple([point]), target: position }),
  z.strictObject({ ...base, type: z.literal("centered"), refs: pair, target: position }),
  z.strictObject({ ...base, type: z.literal("coincident"), refs: pair }),
  z.strictObject({ ...base, type: z.enum(["horizontal", "vertical"]), refs: z.tuple([whole]) }),
  z.strictObject({ ...base, type: z.enum(["parallel", "perpendicular", "equalLength", "concentric", "equalRadius"]), refs: objects }),
  z.strictObject({ ...base, type: z.enum(["midpoint", "onLine", "onCircle"]), refs: z.tuple([point, whole]) }),
  z.strictObject({ ...dimension, type: z.enum(["dx", "dy", "distance"]), refs: pair }),
  z.strictObject({ ...dimension, type: z.enum(["length", "radius", "diameter"]), refs: z.tuple([whole]) }),
  z.strictObject({ ...dimension, type: z.literal("angle"), refs: objects }),
]).superRefine((c, ctx) => {
  if (!("value" in c) || c.value === null) return;
  if (c.type === "angle" ? Math.abs(c.value) > Math.PI :
    c.type !== "dx" && c.type !== "dy" && c.value <= (c.type === "diameter" ? 2e-6 : 1e-6))
    ctx.addIssue({ code: "custom", message: "Use a positive size above tolerance or a directed angle within ±180°." });
});
export const constraintsSchema = z.array(constraintSchema).max(2000).refine(
  list => new Set(list.map(c => c.id)).size === list.length, "Duplicate constraint ID.");
export type Constraint = z.infer<typeof constraintSchema>;
export type Dimension = Extract<Constraint, { value: number | null }>;
export type Anchor = z.infer<typeof anchor>;
export type PointRef = z.infer<typeof point>;
