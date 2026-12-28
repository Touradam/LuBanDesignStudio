import { formOwner, ownerOf, sourceId } from "./features";
import type { Project } from "./model";
import { edgeSchema, originalRole, referenceSchema, type Reference } from "./reference-schema";
import type { Element, Topology } from "./topology";

export { referenceSchema, type Reference };
export type Resolution = { status: "resolved"; element: Element } |
  { status: "missing" | "ambiguous" | "incompatible" | "unsupported" };

function producer(project: Project, body: string): Reference["producer"] | undefined {
  const p = project.parts.find(p => p.id === body);
  if (!p) return;
  if (p.shape.kind === "Form") {
    const f = formOwner(project.features,body);
    return f && { kind:"Form", form:f.target, signature:JSON.stringify(f.spec) };
  }
  if (p.shape.kind !== "Extrusion" && p.shape.kind !== "Revolution") return { kind: p.shape.kind };
  const feature = ownerOf(project.features, body);
  if (feature) return { kind: p.shape.kind, feature: feature.target, sketch: sourceId(feature), profile: feature.profile };
}

function roles(t: Topology, e: Element) {
  if (e.kind === "edge" && (e.degenerate || e.seam)) return;
  if (e.kind === "vertex" && e.edges.some(i => t.edge[i].seam || t.edge[i].degenerate)) return;
  const names = e.kind === "face" ? [e.role] : e.faces.map(i => t.face[i].role);
  if (names.length && names.every((s): s is string => !!s)) return names.sort();
}
const classification = (e: Element) => e.kind === "vertex" ? "vertex"
  : e.kind === "edge" && e.closed ? `closed:${e.type}` : e.type;

function generators(project: Project, body: string, names?: string[]) {
  const ids = new Set(names?.map(originalRole).filter(r => r.startsWith("op:")).map(r => r.split(":")[1]));
  if (ids.size) return project.features.flatMap(f => (f.kind === "modify" || f.kind === "turn") && ids.has(f.target)
    && (f.body === body || names?.some(n => n.startsWith("tool:") && n.split(":")[2] === f.body))
    ? [{ feature: f.target, sketch: sourceId(f), operation: f.operation, profile: f.profile,
      ...(f.kind === "turn" && { revolved: true as const }) }] : []);
}

function toolSources(project: Project, body: string, names?: string[]) {
  const ids = new Set(names?.filter(r => r.startsWith("tool:")).map(r => r.split(":")[1]));
  if (ids.size) return project.features.flatMap(f => f.kind === "combine" && f.body === body && ids.has(f.target)
    ? [{ feature: f.target, body: f.tool, producer: producer(project, f.tool), operation: f.operation, input: f.inputs[1] }]
    : []);
}

export function provenanceProblem(ref: Reference, project: Project) {
  const from = producer(project, ref.body);
  if (!from) return "missing";
  if (JSON.stringify(ref.tools) !== JSON.stringify(toolSources(project, ref.body, ref.roles))
    || JSON.stringify(ref.generators) !== JSON.stringify(generators(project, ref.body, ref.roles)))
    return "incompatible";
  if (from.kind !== ref.producer.kind) return "incompatible";
  if (from.kind === "Form" && ref.producer.kind === "Form" &&
    (from.form !== ref.producer.form || from.signature !== ref.producer.signature)) return "incompatible";
  if ("feature" in from && "feature" in ref.producer &&
    (from.feature !== ref.producer.feature || from.sketch !== ref.producer.sketch || from.profile !== ref.producer.profile))
    return "missing";
}

export function resolveReference(input: unknown, project: Project, scene: ReadonlyMap<string, { topology: Topology }>): Resolution {
  const parsed = referenceSchema.safeParse(input);
  if (!parsed.success) return { status: "unsupported" };
  const ref = parsed.data, t = scene.get(ref.body)?.topology;
  if (!t) return { status: "missing" };
  if (ref.state !== t.state) return { status: "incompatible" };
  const problem = provenanceProblem(ref, project);
  if (problem) return { status: problem };
  const candidates = t[ref.kind].filter(e => roles(t, e)?.join("|") === ref.roles.join("|"));
  if (candidates.length > 1) return { status: "ambiguous" };
  if (!candidates.length) return { status: t.face.some(f => !f.role) ? "unsupported" : "missing" };
  if (classification(candidates[0]) !== ref.type) return { status: "incompatible" };
  return { status: "resolved", element: candidates[0] };
}

export function captureReference(project: Project, body: string, t: Topology, e: Element): Reference | undefined {
  if (t[e.kind][e.id] !== e) return;
  const names = roles(t, e);
  const generated = generators(project, body, names), tools = toolSources(project, body, names);
  const parsed = referenceSchema.safeParse({ version: 1, body, producer: producer(project, body),
    ...(t.state && { state: t.state }), ...(generated && { generators: generated }), ...(tools && { tools }),
    kind: e.kind, type: classification(e), roles: names });
  if (!parsed.success) return;
  const result = resolveReference(parsed.data, project, new Map([[body, { topology: t }]]));
  return result.status === "resolved" && result.element === e ? parsed.data : undefined;
}

export function finishingEdge(project: Project, body: string, t: Topology, e: Element) {
  if (e.kind !== "edge") throw Error("Select a mathematical edge.");
  if (e.degenerate || e.seam || e.faces.length !== 2 || e.length <= 1e-7)
    throw Error("Seam, degenerate and non-manifold edges cannot be finished.");
  const ref = edgeSchema.safeParse(captureReference(project, body, t, e));
  if (!ref.success) throw Error("Choose a straight edge or full circular rim with two unique face roles. Split or unclassified edges are unsupported.");
  return ref.data;
}
