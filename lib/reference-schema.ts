import { z } from "zod";
import { identifier } from "./constraint-schema";

const producer = z.discriminatedUnion("kind", [
  z.strictObject({ kind:z.literal("Form"), form:identifier, signature:z.string().min(1).max(120000) }),
  z.strictObject({ kind: z.enum(["Box", "Cylinder", "Sphere", "Instance"]) }),
  z.strictObject({ kind: z.enum(["Extrusion", "Revolution"]), feature: identifier, sketch: identifier,
    profile: z.string().min(1).max(36000) }),
]);
export const originalRole = (name: string) => name.replace(/^tool:[^:]+:[^:]+:/, "");
const bevel = /^bevel:[a-zA-Z0-9_-]{1,64}:([XYZ][+-]:[XYZ][+-]|(start|end):(outer|inner):line:[a-zA-Z0-9_-]{1,64})$/;
// Keep the data contract independent of the feature graph that consumes it.
export const referenceSchema = z.strictObject({
  version: z.literal(1), body: identifier, state: z.string().regex(/^((combine|finish|turn|pattern|shell|hole|form):)?[a-zA-Z0-9_-]{1,64}$/).optional(),
  tools: z.array(z.strictObject({ feature: identifier, body: identifier, producer,
    operation: z.enum(["union", "subtract", "intersect"]),
    input: z.string().regex(/^(body|extrude|revolve|turn|modify|combine|finish|pattern|shell|hole|form):[a-zA-Z0-9_-]{1,64}$/) })).min(1).max(16).optional(),
  generators: z.array(z.strictObject({ feature: identifier, sketch: identifier,
    operation: z.enum(["join", "cut"]), profile: z.string().min(1).max(36000),
    revolved: z.literal(true).optional() })).min(1).max(16).optional(),
  producer,
  kind: z.enum(["face", "edge", "vertex"]), type: z.string().min(1).max(64),
  roles: z.array(z.union([z.string().regex(bevel),
    z.string().regex(/^(drill:[a-zA-Z0-9_-]{1,64}|repeat:[a-zA-Z0-9_-]{1,48}:\d{1,2}(_\d{1,2})?):(shaft|floor|seat|shoulder|cone)$/),
    z.string().regex(/^(wall|rim):[a-zA-Z0-9_-]{1,64}:(start|end|[XYZ][+-]|bore|barrel|(outer|inner):(line|arc|circle):[a-zA-Z0-9_-]{1,64})$/),
    z.string().regex(/^repeat:[a-zA-Z0-9_-]{1,48}:\d{1,2}(_\d{1,2})?:(start|end|[XYZ][+-]|bore|barrel|sphere|(outer|inner):(line|arc|circle):[a-zA-Z0-9_-]{1,64})$/),
    z.string().regex(/^(tool:[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{1,64}:)?(op:[a-zA-Z0-9_-]{1,64}:)?(start|end|[XYZ][+-]|bore|barrel|sphere|(outer|inner):(line|arc|circle):[a-zA-Z0-9_-]{1,64})$/)
  ])).min(1).max(16),
});
export type Reference = z.infer<typeof referenceSchema>;

const role = referenceSchema.shape.roles.element;
export const planarSchema = referenceSchema.extend({
  kind: z.literal("face"), type: z.literal("plane"), roles: z.tuple([role]),
});
export type PlanarRef = z.infer<typeof planarSchema>;
export const supportRole = (name: string) => originalRole(name).replace(/^(wall|rim):[^:]+:/, "");
export const edgeSchema = referenceSchema.extend({
  kind: z.literal("edge"), type: z.enum(["line", "closed:circle"]), roles: z.tuple([role, role]),
}).refine(r => r.roles[0] < r.roles[1], "Expected two distinct, ordered face roles.");
export type EdgeRef = z.infer<typeof edgeSchema>;
export const edgeKey = (r: EdgeRef) => [r.type, ...r.roles].join("|");
export const edgeLimit = 64;
export function edgeState(r: Reference) {
  if (r.state) return r.state.includes(":") ? r.state : `modify:${r.state}`;
  if (r.producer.kind === "Form") return `form:${r.producer.form}`;
  return r.producer.kind === "Extrusion" ? `extrude:${r.producer.feature}` :
    r.producer.kind === "Revolution" ? `revolve:${r.producer.feature}` : `body:${r.body}`;
}
export function checkEdges(edges: EdgeRef[], body: string, input: string) {
  if (!edges.length || edges.length > edgeLimit) throw Error(`Select 1 to ${edgeLimit} supported edges.`);
  const keys = new Set<string>();
  for (const r of edges) {
    if (r.body !== body) throw Error("Select edges on one target body only.");
    if (edgeState(r) !== input) throw Error("Edge belongs to another predecessor state. Reselect it.");
    const key = edgeKey(r);
    if (keys.has(key)) throw Error("Duplicate finishing edge.");
    keys.add(key);
  }
}

export const supportSchema = z.strictObject({
  kind: z.literal("face"),
  convention: z.literal("projected-origin-v1"),
  sense: z.union([z.literal(1), z.literal(-1)]),
  reference: planarSchema,
}).refine(({ reference: { producer, roles: [name], generators, state, tools } }) => {
  const role = supportRole(name);
  if (originalRole(name) !== name ? !state || tools?.length !== 1 || !name.startsWith(`tool:${tools[0].feature}:${tools[0].body}:`) : !!tools)
    return false;
  if (/^(wall|rim):/.test(name) && !state) return false;
  const from = tools?.[0].producer ?? producer;
  if (generators?.some(g => g.revolved)) return false;
  if (bevel.test(role)) return !!state && !generators &&
    (role.includes(":line:") ? from.kind === "Extrusion" : from.kind === "Box");
  return role.startsWith("op:") ? !!state && generators?.length === 1 && generators[0].feature === role.split(":")[1]
    && /^op:[^:]+:(start$|end$|(inner|outer):line:)/.test(role)
    : generators ? false : from.kind === "Box" ? /^[XYZ][+-]$/.test(role)
    : from.kind === "Extrusion" && /^(start$|end$|(inner|outer):line:)/.test(role);
},
  "Sketching requires a planar face with a stable geometric reference.");
export type FaceSupport = z.infer<typeof supportSchema>;
