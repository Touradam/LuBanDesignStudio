import { z } from "zod";
import { identifier, planes, type Sketch } from "./sketch";
import { extrusionSchema, throughSchema } from "./extrusion";
import { resolveAxis, revolveSchema } from "./revolve";
import { checkEdges, edgeLimit, edgeSchema, edgeState, planarSchema } from "./reference-schema";
import { datums, instanceId, instanceLimit, patternInputs, patternSchema, slots } from "./patterns";
import { holeSchema } from "./hole";
import { constructionSchema, datumInputs, datumReference, datumType } from "./construction";

// Feature identity is scoped to a project. The prefixes separate the component,
// its owned body, and sketch/plane namespaces without duplicating recipe data.
const ref = z.string().regex(/^(plane|datum|body|sketch|extrude|revolve|turn|modify|combine|finish|pattern|shell|hole|form):[a-zA-Z0-9_-]{1,64}$/);
const bodyState = z.string().regex(/^(body|extrude|revolve|turn|modify|combine|finish|pattern|shell|hole|form):[a-zA-Z0-9_-]{1,64}$/);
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
  inputs: z.tuple([sketchRef, bodyState]),
  profile: extrudeSchema.shape.profile,
});
const modification = z.discriminatedUnion("operation", [
  step.extend({ operation: z.literal("join"), parameters: extrusionSchema }),
  step.extend({ operation: z.literal("cut"), parameters: z.union([extrusionSchema, throughSchema]) }),
]);
export type Modification = z.infer<typeof modification>;
const datumRef = z.string().regex(/^datum:[\w-]{1,64}$/);
const revolve = extrudeSchema.extend({ kind: z.literal("revolve"), parameters: revolveSchema, inputs:z.tuple([sketchRef],datumRef) });
const turn = step.extend({ kind: z.literal("turn"), operation: z.enum(["join", "cut"]), parameters: revolveSchema,
  inputs:z.tuple([sketchRef,bodyState],datumRef) });
export type RevolveFeature = z.infer<typeof revolve>;
export type Turn = z.infer<typeof turn>;
export type Sweep = ExtrudeFeature | Modification;
export type ProfileFeature = Sweep | RevolveFeature | Turn;
const combineSchema = z.strictObject({
  kind: z.literal("combine"), target: identifier, body: identifier, tool: identifier,
  operation: z.enum(["union", "subtract", "intersect"]), keepTool: z.boolean(),
  name: step.shape.name, inputs: z.tuple([bodyState, bodyState]),
});
export type Combine = z.infer<typeof combineSchema>;
const finishSchema = z.strictObject({
  kind: z.literal("finish"), target: identifier, body: identifier, name: step.shape.name,
  inputs: z.tuple([bodyState]), operation: z.enum(["fillet", "chamfer"]),
  size: z.number().min(0.001).max(10000), propagation: z.literal("tangent"),
  edges: z.array(edgeSchema).min(1).max(edgeLimit),
});
export type Finish = z.infer<typeof finishSchema>;
const pattern = z.strictObject({ kind: z.literal("pattern"), name: step.shape.name,
  target: identifier.max(48), spec: patternSchema, inputs: z.array(z.union([bodyState,datumRef])).min(1).max(4) });
const copies = pattern.extend({ operation: z.literal("copies"), seed: identifier });
const replay = pattern.extend({ operation: z.enum(["join", "cut"]), body: identifier, generator: bodyState.optional() });
export type Pattern = z.infer<typeof copies> | z.infer<typeof replay>;
const machining = z.strictObject({ target: identifier, body: identifier, inputs: z.tuple([bodyState]), name: step.shape.name });
const shell = machining.extend({ kind: z.literal("shell"), operation: z.literal("shell"),
  faces: z.array(planarSchema).min(1).max(32), direction: z.enum(["inward", "outward"]),
  sizes: z.strictObject({ thickness: z.number().min(0.001, "Enter a positive wall thickness.").max(10000) }) });
const hole = machining.extend({ kind: z.literal("hole"), operation: z.literal("cut"),
  faces: z.tuple([planarSchema]), sizes: holeSchema });
export type Machining = z.infer<typeof shell> | z.infer<typeof hole>;
const section = z.strictObject({ sketch:identifier, profile:extrudeSchema.shape.profile });
const formSpec = z.discriminatedUnion("kind", [
  z.strictObject({ kind:z.literal("sweep"), section, path:identifier,
    edges:z.array(z.string().regex(/^(line|arc):[a-zA-Z0-9_-]{1,64}$/)).min(1).max(500),
    reverse:z.boolean(), orientation:z.enum(["normal","aligned"]) }),
  z.strictObject({ kind:z.literal("loft"), ruled:z.boolean(),
    sections:z.array(section.extend({ seam:z.int().min(0).max(499) })).min(2).max(32) }),
]);
const form = z.strictObject({ kind:z.literal("form"), target:identifier, name:step.shape.name,
  spec:formSpec, inputs:z.array(ref).min(2).max(33) });
const newForm = form.extend({ operation:z.literal("new"), output:identifier });
const changeForm = form.extend({ operation:z.enum(["join","cut"]), body:identifier });
export type Form = z.infer<typeof newForm> | z.infer<typeof changeForm>;
export function formInputs(spec: Form["spec"]) {
  return (spec.kind === "sweep" ? [spec.section.sketch,spec.path] : spec.sections.map(s => s.sketch))
    .map(id => `sketch:${id}`);
}
export const featureSchema = z.union([sourceSchema, constructionSchema, extrudeSchema, modification, combineSchema, finishSchema, revolve, turn, copies, replay, shell, hole, newForm, changeForm]);
export type Feature = z.infer<typeof featureSchema>;
export const featureId = (feature: Feature) => `${feature.kind}:${feature.target}`;
export const sourceId = (feature: ProfileFeature) => feature.inputs[0].slice("sketch:".length);
export const ownerOf = (features: Feature[], output: string) =>
  features.find((f): f is ExtrudeFeature | RevolveFeature => "output" in f && f.kind !== "form" && f.output === output);
export const formOwner = (features: Feature[], output: string) =>
  features.find((f): f is z.infer<typeof newForm> => f.kind === "form" && f.operation === "new" && f.output === output);
export const modifications = (features: Feature[], body: string) =>
  features.filter((f): f is Modification => f.kind === "modify" && f.body === body);
export const bodySteps = (features: Feature[], body?: string) =>
  features.filter((f): f is Modification | Combine | Finish | Turn | Machining | z.infer<typeof replay> | z.infer<typeof changeForm> =>
    "body" in f && (body === undefined || f.body === body));
export const consumed = (features: Feature[], body: string) =>
  features.some(f => f.kind === "combine" && f.tool === body && !f.keepTool);
export const displayed = (features: Feature[], p: { id: string; visible: boolean }) =>
  p.visible && !consumed(features, p.id);
export function latestState(features: Feature[], body: string) {
  const last = bodySteps(features, body).at(-1) ?? ownerOf(features, body) ?? formOwner(features,body);
  return last ? featureId(last) : `body:${body}`;
}
// A move may not orphan a sketch/operation, insert before another step
// or change traversal order. The original support remains a separate input.
export function canRetarget(features: Feature[], step: Modification | Turn, body: string) {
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

type Sources = { parts: { id: string; shape: { kind: string; pattern?: string; slot?: string }; name: string; group: string }[]; sketches: Sketch[] };
export function sketchInput(s: Sketch) {
  if (s.plane === "Datum") return `datum:${s.datum}`;
  if (s.plane !== "UV") return `plane:${s.plane}`;
  const { body, producer, state } = s.support.reference;
  if (state) return state.includes(":") ? state : `modify:${state}`;
  return producer.kind === "Extrusion" ? `extrude:${producer.feature}` :
    producer.kind === "Revolution" ? `revolve:${producer.feature}` : `body:${body}`;
}
const derived = (p: Sources["parts"][number]) => ["Extrusion","Revolution","Form"].includes(p.shape.kind);
export function sourceFeatures({ parts, sketches }: Sources): Feature[] {
  return [
    ...planes.map(target => ({ kind: "plane" as const, target, inputs: [] })),
    ...parts.filter(p => !derived(p)).map(p => ({ kind: "body" as const, target: p.id,
      inputs: p.shape.kind === "Instance" ? [`pattern:${p.shape.pattern}`] : [] })),
    ...sketches.map(s => ({ kind: "sketch" as const, target: s.id, inputs: [sketchInput(s)] })),
  ];
}
export function validateFeatures(project: Sources & { features: Feature[] }) {
  const required = new Map(sourceFeatures(project).map(f => [featureId(f), f]));
  const construction = new Map(project.features.filter(f=>f.kind==="datum").map(f=>[featureId(f),datumType(f.spec)]));
  const requireDatum = (id:string,type:string) => {
    if (id.startsWith("datum:") && construction.get(id)!==type) throw Error(`Missing or incompatible ${type} reference: ${id}.`);
  };
  for (const s of project.sketches) if (s.plane==="Datum") requireDatum(sketchInput(s),"plane");
  const steps = bodySteps(project.features);
  const parents = project.features.filter(f => f.kind === "pattern" && f.operation === "copies");
  const outputsById = new Map(project.parts.filter(p => p.shape.kind === "Instance").map(p => [p.id, p.shape]));
  let generated = 0;
  if (steps.length + parents.length > stepLimit) throw Error(`At most ${stepLimit} Join, Cut, Combine, pattern or finishing steps per project.`);
  // Give cyclic cross-body graphs a cycle diagnostic before the order
  // check. Keep the more specific legacy source/parent errors otherwise.
  const crossBodyOrder = steps.some(f => f.kind !== "modify") ? orderFeatures(project.features) : undefined;
  const prior: Feature[] = [];
  const repeated = new Set<string>();
  for (const f of project.features) {
    if (f.kind==="datum") {
      const s = f.spec, ref = datumReference(s);
      const expected = datumInputs(s);
      if (expected.length!==f.inputs.length || expected.some((input,i)=>input!==f.inputs[i]))
        throw Error(`${f.name}: inconsistent construction inputs.`);
      if ("plane" in s && typeof s.plane==="string") requireDatum(s.plane,"plane");
      if ("axis" in s) requireDatum(s.axis,"axis");
      if ("point" in s) requireDatum(s.point,"point");
      if ("a" in s) for (const id of f.inputs)
        requireDatum(id,s.type==="midplane" || s.type==="intersection" ? "plane":"point");
      if (s.type==="perpendicular" && !project.sketches.some(k=>k.id===s.sketch && !k.archived &&
        k.entities.some(e=>e.id===s.edge && (e.kind==="line" || e.kind==="arc"))))
        throw Error(`${f.name}: restore the selected path segment.`);
      if (ref) {
        const state = project.features.find(node=>featureId(node)===edgeState(ref));
        const owner = state && ("output" in state ? state.output : "body" in state ? state.body : state.kind==="body" ? state.target : undefined);
        if (owner!==ref.body || !project.parts.some(p=>p.id===ref.body && p.group!=="Archive"))
          throw Error(`${f.name}: missing, archived or incompatible support state.`);
      }
    }
    if (f.kind === "form") {
      const inputs = formInputs(f.spec);
      if (new Set(inputs).size !== inputs.length) throw Error(`${f.name}: choose distinct sketches.`);
      if ("body" in f) inputs.unshift(latestState(prior,f.body));
      if (inputs.join("|") !== f.inputs.join("|")) throw Error(`${f.name}: inconsistent ordered inputs.`);
      const check = (id: string, tokens: string[]) => {
        const s = project.sketches.find(s => s.id === id && !s.archived);
        if (!s) throw Error(`${f.name}: restore the missing or archived sketch.`);
        const edges = new Set(s.entities.filter(e => !e.construction && e.kind !== "point").map(e => `${e.kind}:${e.id}`));
        for (const key of tokens) if (!edges.delete(key)) throw Error(`${s.name}: missing or repeated edge ${key}. Reselect the boundary.`);
      };
      const sections = f.spec.kind === "loft" ? f.spec.sections : [f.spec.section];
      for (const s of sections) check(s.sketch,s.profile.split(/[,|]/));
      if (f.spec.kind === "sweep") check(f.spec.path,f.spec.edges);
    }
    if (f.kind === "pattern") {
      const seed = "seed" in f ? f.seed : f.body;
      const part = project.parts.find(p => p.id === seed);
      const generator = "generator" in f ? f.generator : undefined;
      const inputs = patternInputs(latestState(prior, seed), f.spec, generator);
      for (const input of inputs) requireDatum(input,f.spec.kind==="mirror"?"plane":"axis");
      if (!part || part.group === "Archive" || part.shape.kind === "Instance")
        throw Error(`${f.name}: choose an active, non-instance source.`);
      if (inputs.join("|") !== f.inputs.join("|") || inputs.some(id => !construction.has(id) && !prior.some(p => featureId(p) === id)))
        throw Error(`${f.name}: missing or inconsistent pattern predecessor.`);
      if (datums(f.spec).some(r => !project.parts.some(p => p.id === r.body && p.group !== "Archive")))
        throw Error(`${f.name}: missing or archived reference.`);
      if (generator) {
        const tool = prior.find(p => featureId(p) === generator);
        if (!tool || (tool.kind !== "turn" && tool.kind !== "modify" && tool.kind !== "hole") ||
            tool.body !== seed || tool.operation !== f.operation)
          throw Error(`${f.name}: choose an earlier Hole, extrusion or revolution Join or Cut on this body.`);
      } else if (f.operation !== "copies" && (f.operation !== "join" || f.spec.kind !== "mirror"))
        throw Error(`${f.name}: only a body mirror can join without a generating feature.`);
      if (!generator && repeated.has(inputs[0]))
        throw Error(`${f.name}: nested body patterns are unsupported.`);
      const list = slots(patternSchema.parse(f.spec));
      generated += list.length;
      if (generated > instanceLimit) throw Error(`Limit the project to ${instanceLimit} generated instances.`);
      if (f.operation === "copies") for (const slot of list) {
        const id = instanceId(f.target, slot), shape = outputsById.get(id);
        if (shape?.pattern !== f.target || shape.slot !== slot) throw Error(`${f.name}: missing or inconsistent instance ${slot}.`);
        outputsById.delete(id);
      }
    }
    if ("body" in f) {
      if (!project.parts.some(p => p.id === f.body)) throw Error(`${f.name}: missing target body.`);
      const previous = f.kind === "modify" || f.kind === "turn" ? f.inputs[1] : f.inputs[0];
      if (previous !== latestState(prior, f.body) || !prior.some(p => featureId(p) === previous))
        throw Error(`${f.name}: wrong predecessor or inconsistent body history.`);
      if (f.kind === "finish") checkEdges(f.edges, f.body, previous);
      if ("faces" in f) {
        if (f.faces.some(ref => ref.body !== f.body || edgeState(ref) !== previous))
          throw Error(`${f.name}: reselect faces on the immediate predecessor.`);
        if (new Set(f.faces.map(r => r.roles[0])).size !== f.faces.length)
          throw Error(`${f.name}: select each face only once.`);
      }
      if (f.kind === "combine") {
        if (f.body === f.tool) throw Error(`${f.name}: cannot combine a body with itself.`);
        const tool = project.parts.find(p => p.id === f.tool);
        if (!tool || tool.group === "Archive") throw Error(`${f.name}: missing or archived tool. Hide it instead.`);
        const producer = prior.find(p => featureId(p) === f.inputs[1]);
        const owner = producer?.kind === "body" ? producer.target : producer && "output" in producer ? producer.output
          : producer && "body" in producer ? producer.body : undefined;
        if (owner !== f.tool) throw Error(`${f.name}: invalid historical tool state or feature order.`);
      }
    }
    if (f.kind === "pattern" || f.inputs.some(id => repeated.has(id))) repeated.add(featureId(f));
    prior.push(f);
  }
  for (const s of project.sketches) {
    if (s.plane !== "UV") continue;
    const { body, producer } = s.support.reference;
    const state = s.support.reference.state;
    if (state && !steps.some(f => featureId(f) === sketchInput(s) && f.body === body))
      throw Error(`${s.name}: missing upstream body state.`);
    const p = project.parts.find(part => part.id === body);
    if (!p) throw Error(`${s.name}: missing parent body ${body}.`);
    if (p.group === "Archive") throw Error(`${s.name} requires ${p.name}. Hide the parent instead of archiving it.`);
    if (p.shape.kind !== producer.kind) throw Error(`${s.name}: ${p.name} changed support type.`);
    if ("feature" in producer) {
      const f = ownerOf(project.features, body);
      if (!f || f.target !== producer.feature || sourceId(f) !== producer.sketch)
        throw Error(`${s.name}: missing source extrusion ${producer.feature} on ${p.name}.`);
      if (f.profile !== producer.profile)
        throw Error(`${s.name}: supporting profile of ${p.name} changed. Restore the original edges and holes or cancel.`);
    }
  }
  const ordered = crossBodyOrder ?? orderFeatures(project.features);
  const outputs = new Map(project.parts.filter(derived).map(p => [p.id, p]));
  if (outputsById.size) throw Error("Unexpected pattern instance.");
  if (ordered.length !== required.size + outputs.size + steps.length + parents.length + construction.size) throw Error("Missing or extra modeling feature.");
  for (const f of ordered) {
    if (f.kind==="datum") continue;
    if (f.kind === "form") {
      if ("output" in f && (outputs.get(f.output)?.shape.kind !== "Form" || !outputs.delete(f.output)))
        throw Error(`${f.name}: missing or multiply owned Sweep or Loft output.`);
      continue;
    }
    if (f.kind === "combine" || f.kind === "finish" || f.kind === "pattern" || "faces" in f) continue;
    if ("profile" in f) {
      const body = "output" in f ? outputs.get(f.output) : project.parts.find(p => p.id === f.body);
      if (!body) throw Error(`Missing or multiply owned extrusion body: ${"output" in f ? f.output : f.body}.`);
      if ("output" in f) {
        if (body.shape.kind !== (f.kind === "revolve" ? "Revolution" : "Extrusion"))
          throw Error(`${body.name}: inconsistent producing feature.`);
        outputs.delete(f.output);
      }
      const source = project.sketches.find(s => s.id === sourceId(f));
      if (!source || source.archived) throw Error(`${body.name} needs an active source sketch. Hide it instead of archiving.`);
      if (f.kind==="turn" || f.kind==="revolve") {
        const axis = f.parameters.axis;
        const input = typeof axis==="object" && "datum" in axis ? `datum:${axis.datum}` : undefined;
        const base = f.kind==="turn" ? 2 : 1;
        if (f.inputs.length!==base+Number(!!input) || f.inputs[base]!==input)
          throw Error("Inconsistent revolution axis dependency.");
        if (input) requireDatum(input,"axis");
        else resolveAxis(source,axis);
      }
      const valid = new Set(source.entities.filter(e => !e.construction && e.kind !== "point").map(e => `${e.kind}:${e.id}`));
      for (const token of f.profile.split(/[,|]/)) if (!valid.delete(token)) {
        const attached = project.sketches.filter(s => s.plane === "UV" && s.support.reference.body === body.id);
        const reason = attached.length ? ` Required by ${attached.map(s => s.name).join(", ")}.` : "";
        throw Error(`${"name" in f ? f.name : body.name}: missing or repeated profile edge ${token}.${reason} Restore the original boundary and holes.`);
      }
      continue;
    }
    const expected = required.get(featureId(f));
    if (!expected) throw Error(`Missing source for ${featureId(f)}.`);
    if (new Set(f.inputs).size !== f.inputs.length) throw Error("Repeated feature input.");
    if (f.kind === "plane" && f.inputs.length) throw Error("Origin planes cannot have dependencies.");
    if (f.kind === "body" && f.inputs.join("|") !== expected.inputs.join("|"))
      throw Error(expected.inputs.length ? "Wrong body producer." : "A primitive body cannot consume other features.");
    if (f.kind === "sketch" && (f.inputs.length !== 1 || f.inputs[0] !== expected.inputs[0]))
      throw Error(`Wrong plane reference for ${featureId(f)}.`);
  }
  if (outputs.size) throw Error("An extrusion body has no producing feature.");
}
