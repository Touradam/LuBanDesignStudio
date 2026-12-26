import { z } from "zod";
import { identifier } from "./constraint-schema";

// Keep the data contract independent of the feature graph that consumes it.
export const referenceSchema = z.strictObject({
  version: z.literal(1), body: identifier, state: identifier.optional(),
  generators: z.array(z.strictObject({ feature: identifier, sketch: identifier,
    operation: z.enum(["join", "cut"]), profile: z.string().min(1).max(36000) })).min(1).max(16).optional(),
  producer: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["Box", "Cylinder", "Sphere"]) }),
    z.strictObject({ kind: z.literal("Extrusion"), feature: identifier, sketch: identifier,
      profile: z.string().min(1).max(36000) }),
  ]),
  kind: z.enum(["face", "edge", "vertex"]), type: z.string().min(1).max(64),
  roles: z.array(z.string().regex(/^(op:[a-zA-Z0-9_-]{1,64}:)?(start|end|[XYZ][+-]|bore|barrel|sphere|(outer|inner):(line|arc|circle):[a-zA-Z0-9_-]{1,64})$/)).min(1).max(16),
});
export type Reference = z.infer<typeof referenceSchema>;

export const supportSchema = z.strictObject({
  kind: z.literal("face"),
  convention: z.literal("projected-origin-v1"),
  sense: z.union([z.literal(1), z.literal(-1)]),
  reference: referenceSchema.extend({
    kind: z.literal("face"), type: z.literal("plane"), roles: z.tuple([referenceSchema.shape.roles.element]),
  }),
}).refine(({ reference: { producer, roles: [role], generators, state } }) =>
  role.startsWith("op:") ? !!state && generators?.length === 1 && generators[0].feature === role.split(":")[1]
    && /^op:[^:]+:(start$|end$|(inner|outer):line:)/.test(role)
    : generators ? false : producer.kind === "Box" ? /^[XYZ][+-]$/.test(role)
    : producer.kind === "Extrusion" && /^(start$|end$|(inner|outer):line:)/.test(role),
  "Sketching requires a planar face with a stable geometric reference.");
export type FaceSupport = z.infer<typeof supportSchema>;
