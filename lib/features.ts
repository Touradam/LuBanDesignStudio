import { z } from "zod";
import { identifier, planes, type Sketch } from "./sketch";
import { extrusionSchema, throughSchema } from "./extrusion";

// Feature identity is scoped to a project. The prefixes separate the component,
// its owned body, and sketch/plane namespaces without duplicating recipe data.
const ref = z.string().regex(/^(plane|body|sketch|extrude|modify):[a-zA-Z0-9_-]{1,64}$/);
export const sourceSchema = z.strictObject({
  kind: z.enum(["plane", "body", "sketch"]), target: identifier, inputs: z.array(ref).max(120),
});
const sketchRef = z.string().regex(/^sketch:[a-zA-Z0-9_-]{1,64}$/);
const extrudeSchema = z.strictObject({
  kind: z.literal("extrude"), target: identifier, inputs: z.tuple([sketchRef]),
  output: identifier, profile: z.string().min(1).max(36000), parameters: extrusionSchema,
});
export type ExtrudeFeature = z.infer<typeof extrudeSchema>;
const step = z.strictObject({
  kind: z.literal("modify"), target: identifier, body: identifier,
  name: z.string().trim().min(1).max(64),
  inputs: z.tuple([sketchRef, z.string().regex(/^(body|extrude|modify):[a-zA-Z0-9_-]{1,64}$/)]),
  profile: extrudeSchema.shape.profile,
});
const modification = z.discriminatedUnion("operation", [
  step.extend({ operation: z.literal("join"), parameters: extrusionSchema }),
  step.extend({ operation: z.literal("cut"), parameters: z.union([extrusionSchema, throughSchema]) }),
]);
export type Modification = z.infer<typeof modification>;
export type Sweep = ExtrudeFeature | Modification;
export const featureSchema = z.union([sourceSchema, extrudeSchema, modification]);
export type Feature = z.infer<typeof featureSchema>;
export const featureId = (feature: Feature) => `${feature.kind}:${feature.target}`;
export const sourceId = (feature: Sweep) => feature.inputs[0].slice("sketch:".length);
export const ownerOf = (features: Feature[], output: string) =>
  features.find((f): f is ExtrudeFeature => f.kind === "extrude" && f.output === output);
export const modifications = (features: Feature[], body: string) =>
  features.filter((f): f is Modification => f.kind === "modify" && f.body === body);
export function latestState(features: Feature[], body: string) {
  const last = modifications(features, body).at(-1) ?? ownerOf(features, body);
  return last ? featureId(last) : `body:${body}`;
}
// A move may not orphan a sketch/operation, insert before another step
// or change traversal order. The original support remains a separate input.
export function canRetarget(features: Feature[], step: Modification, body: string) {
  const id = featureId(step);
  const tip = latestState(features, body);
  const index = features.findIndex(f => featureId(f) === id);
  return !features.some(f => f.inputs.includes(id)) &&
    features.some((f, i) => i < index && featureId(f) === tip);
}
export const stepLimit = 32;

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

type Sources = { parts: { id: string; shape: { kind: string }; name: string; group: string }[]; sketches: Sketch[] };
export function sketchInput(s: Sketch) {
  if (s.plane !== "UV") return `plane:${s.plane}`;
  const { body, producer, state } = s.support.reference;
  if (state) return `modify:${state}`;
  return producer.kind === "Extrusion" ? `extrude:${producer.feature}` : `body:${body}`;
}
export function sourceFeatures({ parts, sketches }: Sources): Feature[] {
  return [
    ...planes.map(target => ({ kind: "plane" as const, target, inputs: [] })),
    ...parts.filter(p => p.shape.kind !== "Extrusion").map(p => ({ kind: "body" as const, target: p.id, inputs: [] })),
    ...sketches.map(s => ({ kind: "sketch" as const, target: s.id, inputs: [sketchInput(s)] })),
  ];
}
export function validateFeatures(project: Sources & { features: Feature[] }) {
  const required = new Map(sourceFeatures(project).map(f => [featureId(f), f]));
  const steps = project.features.filter(f => f.kind === "modify");
  if (steps.length > stepLimit) throw Error(`At most ${stepLimit} Join or Cut features per project.`);
  const prior: Feature[] = [];
  for (const f of project.features) {
    if (f.kind === "modify") {
      if (!project.parts.some(p => p.id === f.body)) throw Error(`${f.name}: missing target body.`);
      if (f.inputs[1] !== latestState(prior, f.body) || !prior.some(p => featureId(p) === f.inputs[1]))
        throw Error(`${f.name}: wrong predecessor or inconsistent body history.`);
    }
    prior.push(f);
  }
  for (const s of project.sketches) {
    if (s.plane !== "UV") continue;
    const { body, producer } = s.support.reference;
    const state = s.support.reference.state;
    if (state && !steps.some(f => f.target === state && f.body === body))
      throw Error(`${s.name}: missing upstream body state.`);
    const p = project.parts.find(part => part.id === body);
    if (!p) throw Error(`${s.name}: missing parent body ${body}.`);
    if (p.group === "Archive") throw Error(`${s.name} requires ${p.name}. Hide the parent instead of archiving it.`);
    if (p.shape.kind !== producer.kind) throw Error(`${s.name}: ${p.name} changed support type.`);
    if (producer.kind === "Extrusion") {
      const f = ownerOf(project.features, body);
      if (!f || f.target !== producer.feature || sourceId(f) !== producer.sketch)
        throw Error(`${s.name}: missing source extrusion ${producer.feature} on ${p.name}.`);
      if (f.profile !== producer.profile)
        throw Error(`${s.name}: supporting profile of ${p.name} changed. Restore the original edges and holes or cancel.`);
    }
  }
  const ordered = orderFeatures(project.features);
  const outputs = new Map(project.parts.filter(p => p.shape.kind === "Extrusion").map(p => [p.id, p]));
  if (ordered.length !== required.size + outputs.size + steps.length) throw Error("Missing or extra modeling feature.");
  for (const f of ordered) {
    if (f.kind === "extrude" || f.kind === "modify") {
      const body = f.kind === "extrude" ? outputs.get(f.output) : project.parts.find(p => p.id === f.body);
      if (!body) throw Error(`Missing or multiply owned extrusion body: ${f.kind === "extrude" ? f.output : f.body}.`);
      if (f.kind === "extrude") outputs.delete(f.output);
      const source = project.sketches.find(s => s.id === sourceId(f));
      if (!source || source.archived) throw Error(`${body.name} needs an active source sketch. Hide it instead of archiving.`);
      const valid = new Set(source.entities.filter(e => !e.construction && e.kind !== "point").map(e => `${e.kind}:${e.id}`));
      for (const token of f.profile.split(/[,|]/)) if (!valid.delete(token)) {
        const attached = project.sketches.filter(s => s.plane === "UV" && s.support.reference.body === body.id);
        const reason = attached.length ? ` Required by ${attached.map(s => s.name).join(", ")}.` : "";
        throw Error(`${f.kind === "modify" ? f.name : body.name}: missing or repeated profile edge ${token}.${reason} Restore the original boundary and holes.`);
      }
      continue;
    }
    const expected = required.get(featureId(f));
    if (!expected) throw Error(`Missing source for ${featureId(f)}.`);
    if (new Set(f.inputs).size !== f.inputs.length) throw Error("Repeated feature input.");
    if (f.kind === "plane" && f.inputs.length) throw Error("Origin planes cannot have dependencies.");
    if (f.kind === "body" && f.inputs.length) throw Error("A primitive body cannot consume other features.");
    if (f.kind === "sketch" && (f.inputs.length !== 1 || f.inputs[0] !== expected.inputs[0]))
      throw Error(`Wrong plane reference for ${featureId(f)}.`);
  }
  if (outputs.size) throw Error("An extrusion body has no producing feature.");
}
