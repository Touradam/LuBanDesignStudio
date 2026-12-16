import { z } from "zod";
import { identifier, planes, type Sketch } from "./sketch";

// Feature identity is scoped to a project. The prefixes separate the component,
// its owned body, and sketch/plane namespaces without duplicating recipe data.
const ref = z.string().regex(/^(plane|body|sketch):[a-zA-Z0-9_-]{1,64}$/);
export const featureSchema = z.strictObject({
  kind: z.enum(["plane", "body", "sketch"]), target: identifier, inputs: z.array(ref).max(120),
});
export type Feature = z.infer<typeof featureSchema>;
export const featureId = (feature: Feature) => `${feature.kind}:${feature.target}`;

export function orderFeatures(features: Feature[]): Feature[] {
  const nodes = new Map(features.map(f => [featureId(f), f]));
  if (nodes.size !== features.length) throw Error("Duplicate feature reference.");
  const ordered: Feature[] = [];
  const stack = new Set<string>(), done = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (stack.has(id)) throw Error(`Circular feature dependency at ${id}.`);
    const feature = nodes.get(id);
    if (!feature) throw Error(`Missing feature dependency: ${id}.`);
    stack.add(id);
    for (const input of feature.inputs) visit(input);
    stack.delete(id);
    done.add(id);
    ordered.push(feature);
  }
  for (const id of nodes.keys()) visit(id);
  return ordered;
}

type Sources = { parts: { id: string }[]; sketches: Sketch[] };
export function sourceFeatures({ parts, sketches }: Sources): Feature[] {
  return [
    ...planes.map(target => ({ kind: "plane" as const, target, inputs: [] })),
    ...parts.map(p => ({ kind: "body" as const, target: p.id, inputs: [] })),
    ...sketches.map(s => ({ kind: "sketch" as const, target: s.id, inputs: [`plane:${s.plane}`] })),
  ];
}
export function validateFeatures(project: Sources & { features: Feature[] }) {
  const required = new Map(sourceFeatures(project).map(f => [featureId(f), f]));
  const ordered = orderFeatures(project.features);
  if (ordered.length !== required.size) throw Error("Missing or extra modeling feature.");
  for (const f of ordered) {
    const expected = required.get(featureId(f));
    if (!expected) throw Error(`Missing source for ${featureId(f)}.`);
    if (new Set(f.inputs).size !== f.inputs.length) throw Error("Repeated feature input.");
    if (f.kind === "plane" && f.inputs.length) throw Error("Origin planes cannot have dependencies.");
    if (f.kind === "body" && f.inputs.length) throw Error("A primitive body cannot consume other features.");
    if (f.kind === "sketch" && (f.inputs.length !== 1 || f.inputs[0] !== expected.inputs[0]))
      throw Error(`Wrong plane reference for ${featureId(f)}.`);
  }
}
