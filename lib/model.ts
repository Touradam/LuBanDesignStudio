import { z } from "zod";
import { canRetarget, featureSchema, sketchInput, sourceFeatures, sourceId, sourceSchema, stepLimit, validateFeatures,
  featureId, type Combine, type ExtrudeFeature, type Finish, type Modification, type RevolveFeature, type Turn } from "./features";
import { provenanceProblem } from "./references";
import { datums, patternInputs } from "./patterns";
import { formInputs, latestState, type Form, type Machining, type Pattern } from "./features";
import { syncInstances } from "./pattern-model";
import { identifier, originSketch, sketchSchema, unconstrainedSketch, type Sketch } from "./sketch";
import { checkSolution } from "./equations";
import { parameterSchema } from "./parameters/graph";
import type { Changes } from "./parameters/edit";
import { bindingsSchema, resolveBindings, validateBindings, type Binding } from "./bindings";
import { datumInputs, datumReference, datumType, type Construction } from "./construction";

export const finishes = {
  Aluminum: "#c4cad1",
  Graphite: "#39414b",
  ABS: "#191e26",
  Titanium: "#808c99",
  Copper: "#be7651",
  "Safety orange": "#ff651c",
  Teal: "#11aa92",
};
export type Material = keyof typeof finishes;
export const material = z.enum(Object.keys(finishes) as [Material, ...Material[]]);
const length = z.number().min(0.1).max(10000);
const offset = z.number().min(-50000).max(50000);
const angle = z.number().min(-360).max(360);
const name = z.string().trim().min(1).max(64);
const id = identifier;

export const shapeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("Box"), width: length, depth: length, height: length,
    fillet: z.number().min(0).max(5000), slots: z.int().min(0).max(16),
    rim: z.number().nonnegative().default(0), floor: z.number().nonnegative().default(0),
  }),
  z.strictObject({
    kind: z.literal("Cylinder"), diameter: length, height: length,
    bore: z.number().min(0).max(10000),
  }),
  z.strictObject({ kind: z.literal("Sphere"), diameter: length }),
]).superRefine((s, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (s.kind === "Box") {
    if (s.fillet && (s.fillet < 0.01 || s.fillet * 2 >= Math.min(s.width, s.depth, s.height)))
      fail("Fillet must be zero or at least 0.01 mm and less than half the smallest side.");
    if (s.slots && (s.width / s.slots < 2 || s.depth < 4))
      fail("Allow at least 2 mm width per slot and 4 mm depth.");
    if (s.rim && (s.rim < s.fillet + 0.1 || Math.min(s.width, s.depth) - 2 * s.rim < 0.1))
      fail("Rim must exceed the fillet by 0.1 mm and leave room for a pocket.");
    if (s.floor && (!s.rim || s.floor < 0.1 || s.height - s.floor < 0.1))
      fail("A pocket floor needs a rim and at least 0.1 mm of stock and cut depth.");
    if (s.rim && s.slots) fail("Use a separate vented cover for a pocketed box.");
  }
  if (s.kind === "Cylinder" && s.bore && (s.bore < 0.1 || s.diameter - s.bore < 0.2))
    fail("Bore must leave a wall of at least 0.1 mm.");
});
export type Shape = z.infer<typeof shapeSchema>;
export type Vector = [number, number, number];
export const zero: Vector = [0, 0, 0];
const primitivePart = z.strictObject({
  id, name, group: name, visible: z.boolean(), material, shape: shapeSchema,
  position: z.tuple([offset, offset, offset]),
  rotation: z.tuple([angle, angle, angle]),
});
export const partSchema = primitivePart.extend({
  shape: z.union([shapeSchema, z.strictObject({ kind: z.literal("Extrusion") }), z.strictObject({ kind: z.literal("Revolution") }),
    z.strictObject({ kind:z.literal("Form") }), z.strictObject({ kind: z.literal("Instance"), pattern: identifier, slot: identifier })]),
});
export type Part = z.infer<typeof partSchema>;
const legacyProject = z.strictObject({
  name,
  parts: z.array(primitivePart).max(80).refine(
    parts => new Set(parts.map(p => p.id)).size === parts.length, "Duplicate component ID.",
  ),
});
export const projectSchema = legacyProject.extend({
  parameters: parameterSchema,
  bindings: bindingsSchema,
  parts: z.array(partSchema).max(80).refine(
    parts => new Set(parts.map(p => p.id)).size === parts.length, "Duplicate component ID."),
  sketches: z.array(sketchSchema).max(32).refine(
    items => new Set(items.map(s => s.id)).size === items.length, "Duplicate sketch ID."),
  features: z.array(featureSchema).max(115 + stepLimit),
}).superRefine((project, ctx) => {
  try {
    validateFeatures(project);
    validateBindings(project);
    for (const f of project.features) if (f.kind==="datum") {
      const ref = datumReference(f.spec);
      if (ref && provenanceProblem(ref,project)) throw Error(`${f.name}: incompatible construction support. Reselect the reference.`);
    }
    for (const f of project.features) if ("faces" in f) for (const ref of f.faces) {
      const problem = provenanceProblem(ref, project);
      if (problem) throw Error(`${f.name}: ${problem} face provenance. Reselect the face.`);
    }
    for (const f of project.features) if (f.kind === "pattern") for (const ref of datums(f.spec)) {
      const problem = provenanceProblem(ref, project);
      if (problem) throw Error(`${f.name}: ${problem} datum provenance. Reselect the reference.`);
    }
    for (const f of project.features) if (f.kind === "finish") {
      for (const ref of f.edges) {
        const problem = provenanceProblem(ref, project);
        if (problem) throw Error(`${f.name}: ${problem} edge provenance. Restore the original feature or reselect the edge.`);
      }
    }
    for (const sketch of project.sketches) checkSolution(sketch.entities, sketch.constraints);
  }
  catch (err) { ctx.addIssue({ code: "custom", message: message(err) }); }
});
export type Project = z.infer<typeof projectSchema>;
export const historyLimit = 32;
const legacySchema = z.strictObject({
  format: z.literal("luban/1"), index: z.int().nonnegative(),
  revisions: z.array(z.strictObject({ label: name, project: legacyProject })).min(1).max(historyLimit),
});
const revision = z.strictObject({ label: name, project: projectSchema });
function history<T extends z.ZodType>(snapshot: T) {
  return z.strictObject({
    format: z.literal("luban/15"), projectId: id,
    revisions: z.array(snapshot).min(1).max(historyLimit),
    index: z.int().nonnegative(),
  }).refine(doc => doc.index < doc.revisions.length, "Invalid revision.");
}
const documentSchema = history(revision);
export type Document = z.infer<typeof documentSchema>;
export const maxBytes = 6_000_000;
export const legacyKey = "luban:document:1";
export const phaseTwoKey = "luban:document:2";
export const constrainedKey = "luban:document:3";
export const extrusionKey = "luban:document:4";
export const faceKey = "luban:document:5";
export const modificationKey = "luban:document:6";
export const combineKey = "luban:document:7";
export const finishKey = "luban:document:8";
export const parameterKey = "luban:document:9";
export const bindingKey = "luban:document:10";
export const revolveKey = "luban:document:11";
export const patternKey = "luban:document:12";
export const machiningKey = "luban:document:13";
export const formKey = "luban:document:14";
export const storageKey = "luban:document:15";
const phaseTwo = z.strictObject({
  format: z.literal("luban/2"), projectId: id, index: z.int().nonnegative(),
  revisions: z.array(z.strictObject({ label: name, project: legacyProject.extend({
    features: z.array(sourceSchema).max(115), sketches: z.array(unconstrainedSketch).max(32),
  }) })).min(1).max(historyLimit),
});
const phaseThree = phaseTwo.extend({
  format: z.literal("luban/3"),
  revisions: z.array(z.strictObject({ label: name, project: legacyProject.extend({
    features: z.array(sourceSchema).max(115), sketches: z.array(originSketch).max(32),
  }) })).min(1).max(historyLimit),
});
// Before v9 only feature recipes could carry a parameters field. Never
// overwrite or accept an unexpected project-level collection in older data.
function unboundHistory(hasParameters: boolean) {
  return history(revision.extend({ project: z.preprocess((project, ctx) => {
    if (!project || typeof project !== "object" || Array.isArray(project)) return project;
    if (!hasParameters && "parameters" in project) {
      ctx.addIssue({ code: "custom", message: "Named parameters require luban/9." });
      return z.NEVER;
    }
    if ("bindings" in project) {
      ctx.addIssue({ code: "custom", message: "CAD bindings require luban/10." });
      return z.NEVER;
    }
    return { ...project, ...(!hasParameters && { parameters: [] }), bindings: [] };
  }, projectSchema) }));
}
const oldDocument = unboundHistory(false);
const parameterDocument = unboundHistory(true);
export function migrate(input: unknown): Document {
  const version = input && typeof input === "object" && "format" in input ? input.format : undefined;
  const doc = version === "luban/11" || version === "luban/12" || version === "luban/13" || version === "luban/14"
    ? documentSchema.parse({ ...input as object, format: "luban/15" }) : migrateLegacy(input);
  if (doc.revisions.some(r=>r.project.features.some(f=>f.kind==="datum")))
    throw Error("Construction geometry requires luban/15.");
  if (version==="luban/14") return doc;
  if (doc.revisions.some(({project:p}) => p.features.some(f => f.kind === "form") ||
    p.sketches.some(s => "offset" in s) || p.bindings.some(b => b.target.startsWith("offset:"))))
    throw Error("Sweep, Loft and plane offsets require luban/14.");
  if (version === "luban/13") return doc;
  if (doc.revisions.some(r => r.project.features.some(f => "faces" in f)))
    throw Error("Shell and Hole require luban/13.");
  if (version === "luban/12") return doc;
  if (doc.revisions.some(r => r.project.features.some(f => f.kind === "pattern")))
    throw Error("Patterns require luban/12.");
  if (version === "luban/11") return doc;
  if (doc.revisions.some(r => r.project.features.some(f => f.kind === "revolve" || f.kind === "turn")))
    throw Error("Revolve requires luban/11.");
  return doc;
}
function migrateLegacy(input: unknown): Document {
  if (input && typeof input === "object" && "format" in input && input.format === "luban/10")
    return documentSchema.parse({ ...input, format: "luban/15" });
  if (input && typeof input === "object" && "format" in input && input.format === "luban/9")
    return parameterDocument.parse({ ...input, format: "luban/15" });
  if (input && typeof input === "object" && "format" in input &&
    (input.format === "luban/4" || input.format === "luban/5" || input.format === "luban/6" ||
      input.format === "luban/7" || input.format === "luban/8")) {
    const doc = oldDocument.parse({ ...input, format: "luban/15" });
    if (input.format === "luban/8") return doc;
    if (doc.revisions.some(({ project }) => project.features.some(f => f.kind === "finish") ||
      project.sketches.some(s => s.plane === "UV" && s.support.reference.roles[0].startsWith("bevel:"))))
      throw Error("Selective edge finishes require luban/8.");
    if (input.format === "luban/7") return doc;
    if (doc.revisions.some(({ project }) => project.features.some(f => f.kind === "combine") ||
      project.sketches.some(s => s.plane === "UV" && s.support.reference.tools)))
      throw Error("Combine requires luban/7.");
    if (input.format !== "luban/6" && doc.revisions.some(r => r.project.features.some(f => f.kind === "modify")))
      throw Error("Join and Cut require luban/6.");
    if (input.format === "luban/4" && doc.revisions.some(r => r.project.sketches.some(s => s.plane === "UV")))
      throw Error("A luban/4 project cannot contain face attachments.");
    return doc;
  }
  if (input && typeof input === "object" && "format" in input && input.format === "luban/3")
    return oldDocument.parse({ ...phaseThree.parse(input), format: "luban/15" });
  if (input && typeof input === "object" && "format" in input && input.format === "luban/2") {
    const old = phaseTwo.parse(input);
    return oldDocument.parse({ ...old, format: "luban/15",
      revisions: old.revisions.map(({ label, project }) => ({ label, project: {
        ...project, sketches: project.sketches.map(s => ({ ...s, constraints: [] })),
      } })),
    });
  }
  const old = legacySchema.parse(input);
  return oldDocument.parse({
    format: "luban/15", projectId: crypto.randomUUID(), index: old.index,
    revisions: old.revisions.map(({ label, project }) => ({
      label, project: { ...project, sketches: [], features: sourceFeatures({ ...project, sketches: [] }) },
    })),
  });
}
export function decode(text: string): Document {
  if (new TextEncoder().encode(text).length > maxBytes) throw Error("Project exceeds 6 MB.");
  const data = JSON.parse(text);
  if (typeof data?.format === "string" && /^luban\/([1-9]|1[0-4])$/.test(data.format)) return migrate(data);
  if (data?.format !== "luban/15") throw Error("Unsupported project version. Open a luban/1 through luban/15 document.");
  return documentSchema.parse(data);
}
export function encode(doc: Document) {
  const text = JSON.stringify(documentSchema.parse(doc));
  if (new TextEncoder().encode(text).length > maxBytes)
    throw Error("Project history exceeds 6 MB. Download a backup before reducing the design.");
  return text;
}
export function current(doc: Document) {
  return doc.revisions[doc.index].project;
}
export function commit(doc: Document, label: string, project: Project): Document {
  const next = revision.parse({ label, project });
  const revisions = [...doc.revisions.slice(0, doc.index + 1), next].slice(-historyLimit);
  return { format: doc.format, projectId: doc.projectId, revisions, index: revisions.length - 1 };
}
export function commitParameters(doc: Document, label: string, changes: Changes, bindings?: readonly Binding[]): Document {
  const candidate = commit(doc, label, resolveBindings(current(doc), changes, bindings));
  encode(candidate); // Check the entire retained history and byte budget before acceptance.
  return candidate;
}
export function addBody(project: Project, part: Part): Project {
  if (part.shape.kind === "Form") throw Error("Use Sweep or Loft to create this body.");
  if (part.shape.kind === "Instance") throw Error("An instance requires a pattern.");
  if (part.shape.kind === "Revolution") throw Error("A revolution requires a sketch feature.");
  if (part.shape.kind === "Extrusion") throw Error("An extrusion requires a sketch feature.");
  return { ...project, parts: [...project.parts, part],
    features: [...project.features, { kind: "body", target: part.id, inputs: [] }] };
}
// One feature owns one body. Its name, visibility and placement live on the output.
export function putExtrusion(project: Project, feature: ExtrudeFeature, body: Part): Project {
  const existing = project.features.find(f => f.kind === "extrude" && f.target === feature.target);
  if (body.shape.kind !== "Extrusion" || body.id !== feature.output ||
    (existing?.kind === "extrude" && existing.output !== body.id)) throw Error("Inconsistent extrusion output identity.");
  return projectSchema.parse({
    ...project,
    parts: existing ? project.parts.map(p => p.id === body.id ? body : p) : [...project.parts, body],
    features: existing ? project.features.map(f => f === existing ? feature : f) : [...project.features, feature],
    sketches: existing ? project.sketches : project.sketches.map(s => s.id === sourceId(feature) ? { ...s, visible: false } : s),
  });
}
export function putForm(project: Project, feature: Form, output?: Part): Project {
  const index = project.features.findIndex(f => featureId(f) === featureId(feature));
  const prior = index < 0 ? project.features : project.features.slice(0,index);
  const old = project.features[index];
  const inputs = formInputs(feature.spec);
  let parts = project.parts;
  if (old && (old.kind !== "form" || old.spec.kind !== feature.spec.kind ||
      ("output" in old ? !("output" in feature) || feature.output !== old.output :
        !("body" in feature) || feature.body !== old.body)))
    throw Error("Keep the original operation type and body identity.");
  if (feature.operation === "new") {
    if (!old) {
      if (!output || output.id !== feature.output || output.shape.kind !== "Form") throw Error("Missing form output.");
      parts = [...parts,output];
    }
  } else inputs.unshift(latestState(prior,feature.body));
  const features = project.features.slice();
  features[index < 0 ? features.length : index] = { ...feature, inputs };
  const sketches = project.sketches.map(s => !old && inputs.includes(`sketch:${s.id}`) ? { ...s,visible:false } : s);
  return projectSchema.parse({ ...project, features, parts, sketches });
}
export function putDatum(project:Project,feature:Construction,links?:readonly Binding[]):Project {
  const id = featureId(feature), features = project.features.slice();
  const i = features.findIndex(f=>featureId(f)===id), old = features[i];
  if (old && (old.kind!=="datum" || datumType(old.spec)!==datumType(feature.spec)))
    throw Error("An edit must preserve the construction reference type.");
  features[i<0 ? features.length : i] = {...feature,inputs:datumInputs(feature.spec)};
  if (links?.some(b=>!b.target.startsWith(`${id}:`))) throw Error("Unexpected construction link.");
  const bindings = links ? [...project.bindings.filter(b=>!b.target.startsWith(`${id}:`)),...links] : project.bindings;
  return projectSchema.parse(resolveBindings({...project,features},{},bindings));
}
export function putPattern(project: Project, feature: Pattern, links?: readonly Binding[]): Project {
  const id = featureId(feature), index = project.features.findIndex(f => featureId(f) === id);
  const prior = index < 0 ? project.features : project.features.slice(0, index);
  const seed = "seed" in feature ? feature.seed : feature.body;
  const inputs = patternInputs(latestState(prior, seed), feature.spec, "generator" in feature ? feature.generator : undefined);
  const features = project.features.slice();
  features[index < 0 ? features.length : index] = { ...feature, inputs };
  const bindings = links ? [...project.bindings.filter(b => !b.target.startsWith(`${id}:`)), ...links] : project.bindings;
  return projectSchema.parse(syncInstances(resolveBindings({ ...project, features }, {}, bindings)));
}
export function putRevolve(project: Project, feature: RevolveFeature | Turn, body: Part | undefined, parameter?: string): Project {
  const target = featureId(feature);
  const axis = feature.parameters.axis;
  const extra = typeof axis==="object" && "datum" in axis ? [`datum:${axis.datum}`] : [];
  feature = feature.kind==="turn" ? {...feature,inputs:[feature.inputs[0],feature.inputs[1],...extra]} :
    {...feature,inputs:[feature.inputs[0],...extra]};
  const old = project.features.find(f => featureId(f) === target);
  if (feature.kind === "revolve") {
    if (body?.shape.kind !== "Revolution" || body.id !== feature.output ||
      (old?.kind === "revolve" && old.output !== body.id)) throw Error("Inconsistent revolution output identity.");
  } else if (body || (old?.kind === "turn" && (old.body === feature.body ? old.inputs[1] !== feature.inputs[1]
    : !canRetarget(project.features, old, feature.body)))) throw Error("Cannot move a revolved operation with dependents or reorder body states.");
  const bindings = project.bindings.filter(b => b.target !== target);
  if (parameter) {
    const index = project.bindings.findIndex(b => b.target === target);
    bindings.splice(index < 0 ? bindings.length : index, 0, { target, parameter });
  }
  return projectSchema.parse({ ...project, bindings,
    parts: !body ? project.parts : old ? project.parts.map(p => p.id === body.id ? body : p) : [...project.parts, body],
    features: old ? project.features.map(f => f === old ? feature : f) : [...project.features, feature],
    sketches: old ? project.sketches : project.sketches.map(s => s.id === sourceId(feature) ? { ...s, visible: false } : s),
  });
}
export function putMachining(project: Project, feature: Machining, links?: readonly Binding[]): Project {
  const id = featureId(feature), old = project.features.find(f => featureId(f) === id);
  if (old && (!("faces" in old) || old.body !== feature.body || old.inputs[0] !== feature.inputs[0]))
    throw Error("Keep the original target and predecessor when editing.");
  const features = old ? project.features.map(f => f === old ? feature : f) : [...project.features, feature];
  if (links?.some(b => !b.target.startsWith(`${id}:`))) throw Error("Unexpected dimension link.");
  const bindings = links ? [...project.bindings.filter(b => !b.target.startsWith(`${id}:`)), ...links] : project.bindings;
  return projectSchema.parse(resolveBindings({ ...project, features }, {}, bindings));
}
export function putFinish(project: Project, feature: Finish): Project {
  const old = project.features.find(f => f.kind === "finish" && f.target === feature.target);
  if (old?.kind === "finish" && (old.body !== feature.body || old.inputs[0] !== feature.inputs[0] ||
    old.operation !== feature.operation)) throw Error("An edited finish must keep its operation, target and predecessor.");
  return projectSchema.parse({ ...project, features: old
    ? project.features.map(f => f === old ? feature : f) : [...project.features, feature] });
}
export function putCombine(project: Project, feature: Combine): Project {
  const old = project.features.find(f => f.kind === "combine" && f.target === feature.target);
  if (old?.kind === "combine" && (old.body !== feature.body || old.inputs[0] !== feature.inputs[0]))
    throw Error("An existing Combine must keep its target and predecessor.");
  return projectSchema.parse({ ...project, features: old
    ? project.features.map(f => f === old ? feature : f) : [...project.features, feature] });
}
export function putModification(project: Project, feature: Modification): Project {
  const old = project.features.find(f => f.kind === "modify" && f.target === feature.target);
  if (old?.kind === "modify" && (old.body === feature.body ? old.inputs[1] !== feature.inputs[1]
    : !canRetarget(project.features, old, feature.body)))
    throw Error("Cannot move an operation with dependents or reorder body states.");
  return projectSchema.parse({
    ...project,
    features: old ? project.features.map(f => f === old ? feature : f) : [...project.features, feature],
    sketches: old ? project.sketches : project.sketches.map(s => s.id === sourceId(feature) ? { ...s, visible: false } : s),
  });
}
export function putSketch(project: Project, sketch: Sketch): Project {
  const existing = project.sketches.some(s => s.id === sketch.id);
  return projectSchema.parse({
    ...project,
    sketches: existing ? project.sketches.map(s => s.id === sketch.id ? sketch : s) : [...project.sketches, sketch],
    features: existing ? project.features : [...project.features,
      { kind: "sketch", target: sketch.id, inputs: [sketchInput(sketch)] }],
  });
}
// Numeric recipe fields are parameters, not a second set of copied values.
export function bodyParameters(part: Part) {
  return Object.entries(part.shape).flatMap(([key, value]) => typeof value === "number"
    ? [{ id: `body:${part.id}/${key}`, key, value, unit: key === "slots" ? "count" : "mm" }] : []);
}
export function jump(doc: Document, index: number): Document {
  if (!Number.isInteger(index) || index < 0 || index >= doc.revisions.length) return doc;
  return { ...doc, index };
}
export function replace(project: Project, part: Part): Project {
  if (!project.parts.some(p => p.id === part.id)) throw Error("Component no longer exists.");
  return projectSchema.parse({ ...project, parts: project.parts.map(p => p.id === part.id ? part : p) });
}
export function box(width: number, depth: number, height: number, fillet = 0, slots = 0,
  pocket = { rim: 0, floor: 0 }): Shape {
  return { kind: "Box", width, depth, height, fillet, slots, ...pocket };
}
export function cylinder(diameter: number, height: number, bore = 0): Shape {
  return { kind: "Cylinder", diameter, height, bore };
}
export const primitives = {
  Box: box(60, 40, 30),
  Cylinder: cylinder(40, 50),
  Sphere: { kind: "Sphere", diameter: 40 },
} satisfies Record<Shape["kind"], Shape>;
export function dimensions(shape: Shape): Vector {
  switch (shape.kind) {
    case "Box": return [shape.width, shape.depth, shape.height];
    case "Cylinder": return [shape.diameter, shape.diameter, shape.height];
    case "Sphere": return [shape.diameter, shape.diameter, shape.diameter];
  }
}
export function message(error: unknown) {
  if (error instanceof z.ZodError) return error.issues[0].message;
  return error instanceof Error ? error.message : "Operation failed.";
}
