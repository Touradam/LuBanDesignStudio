import { z } from "zod";
import { ownerOf, sourceId } from "./features";
import type { Project } from "./model";
import { identifier } from "./sketch";
import type { Element, Topology } from "./topology";

// Scoped to one project. Nothing in this schema names a tessellation or
// subshape position. Adjacent face roles name intersections only if unique.
export const referenceSchema = z.strictObject({
  version: z.literal(1), body: identifier,
  producer: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["Box", "Cylinder", "Sphere"]) }),
    z.strictObject({ kind: z.literal("Extrusion"), feature: identifier, sketch: identifier,
      profile: z.string().min(1).max(36000) }),
  ]),
  kind: z.enum(["face", "edge", "vertex"]), type: z.string().min(1).max(64),
  roles: z.array(z.string().regex(/^(start|end|[XYZ][+-]|bore|barrel|sphere|(outer|inner):(line|arc|circle):[a-zA-Z0-9_-]{1,64})$/)).min(1).max(16),
});
export type Reference = z.infer<typeof referenceSchema>;
export type Resolution = { status: "resolved"; element: Element } |
  { status: "missing" | "ambiguous" | "incompatible" | "unsupported" };

function producer(project: Project, body: string): Reference["producer"] | undefined {
  const p = project.parts.find(p => p.id === body);
  if (!p) return;
  if (p.shape.kind !== "Extrusion") return { kind: p.shape.kind };
  const feature = ownerOf(project.features, body);
  if (feature) return { kind: "Extrusion", feature: feature.target, sketch: sourceId(feature), profile: feature.profile };
}

function roles(t: Topology, e: Element) {
  if (e.kind === "edge" && (e.degenerate || e.seam)) return;
  if (e.kind === "vertex" && e.edges.some(i => t.edge[i].seam || t.edge[i].degenerate)) return;
  const names = e.kind === "face" ? [e.role] : e.faces.map(i => t.face[i].role);
  if (names.length && names.every((s): s is string => !!s)) return names.sort();
}
const classification = (e: Element) => e.kind === "vertex" ? "vertex"
  : e.kind === "edge" && e.closed ? `closed:${e.type}` : e.type;

export function resolveReference(input: unknown, project: Project, scene: ReadonlyMap<string, { topology: Topology }>): Resolution {
  const parsed = referenceSchema.safeParse(input);
  if (!parsed.success) return { status: "unsupported" };
  const ref = parsed.data, from = producer(project, ref.body);
  const t = scene.get(ref.body)?.topology;
  if (!from || !t) return { status: "missing" };
  if (from.kind !== ref.producer.kind) return { status: "incompatible" };
  if (from.kind === "Extrusion" && ref.producer.kind === "Extrusion" &&
    (from.feature !== ref.producer.feature || from.sketch !== ref.producer.sketch || from.profile !== ref.producer.profile))
    return { status: "missing" };
  const candidates = t[ref.kind].filter(e => roles(t, e)?.join("|") === ref.roles.join("|"));
  if (candidates.length > 1) return { status: "ambiguous" };
  if (!candidates.length) return { status: t.face.some(f => !f.role) ? "unsupported" : "missing" };
  if (classification(candidates[0]) !== ref.type) return { status: "incompatible" };
  return { status: "resolved", element: candidates[0] };
}

export function captureReference(project: Project, body: string, t: Topology, e: Element): Reference | undefined {
  if (t[e.kind][e.id] !== e) return;
  const parsed = referenceSchema.safeParse({ version: 1, body, producer: producer(project, body),
    kind: e.kind, type: classification(e), roles: roles(t, e) });
  if (!parsed.success) return;
  const result = resolveReference(parsed.data, project, new Map([[body, { topology: t }]]));
  return result.status === "resolved" && result.element === e ? parsed.data : undefined;
}
