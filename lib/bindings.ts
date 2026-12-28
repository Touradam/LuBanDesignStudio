import { z } from "zod";
import { constraintSchema, identifier } from "./constraint-schema";
import { featureId, orderFeatures, type Feature } from "./features";
import type { Project } from "./model";
import { preview, type Changes } from "./parameters/edit";
import { evaluate } from "./parameters/graph";
import { solve } from "./solver";
import { setPatternValues, syncInstances } from "./pattern-model";

const link = z.strictObject({
  target: z.string().regex(/^(?:(sketch|pattern|shell|hole|datum):[a-zA-Z0-9_-]{1,64}|offset|extrude|modify|finish|revolve|turn):[a-zA-Z0-9_-]{1,64}$/),
  parameter: identifier,
}).readonly();
export type Binding = z.infer<typeof link>;
export const bindingsSchema = z.custom<unknown[]>(a => Array.isArray(a) && a.length <= 4096,
  "Expected at most 4096 CAD bindings.").pipe(z.array(link)).readonly();

type Consumer = { target: string; label: string; dimension: "length" | "angle" | "scalar"; value: number };
export function consumers(project: Project) {
  const items: Consumer[] = [];
  for (const s of project.sketches) {
    const counts = new Map<string, number>();
    for (const c of s.constraints) {
      if (!("value" in c) || c.value === null) continue;
      const index = (counts.get(c.type) ?? 0) + 1;
      counts.set(c.type, index);
      items.push({ target: `sketch:${s.id}:${c.id}`, label: `${s.name} · ${c.type} ${index}`,
        dimension: c.type === "angle" ? "angle" : "length", value: c.value });
    }
  }
  for (const f of project.features) {
    if ((f.kind === "extrude" || f.kind === "modify") && "depth" in f.parameters) {
      const name = f.kind === "extrude" ? project.parts.find(p => p.id === f.output)?.name : f.name;
      const operation = f.kind === "extrude" ? "extrusion" : f.operation;
      items.push({ target: featureId(f), label: `${name} · ${operation} depth`, dimension: "length", value: f.parameters.depth });
    } else if (f.kind === "revolve" || f.kind === "turn") {
      const name = f.kind === "revolve" ? project.parts.find(p => p.id === f.output)?.name : f.name;
      items.push({ target: featureId(f), label: `${name} · revolve angle`, dimension: "angle", value: f.parameters.angle });
    } else if ("sizes" in f || f.kind==="datum") {
      for (const [key, value] of Object.entries(f.kind==="datum" ? f.spec : f.sizes)) if (typeof value === "number")
        items.push({ target: `${featureId(f)}:${key}`, label: `${f.name} · ${key}`,
          dimension: key === "angle" ? "angle" : "length", value });
    } else if (f.kind === "pattern") {
      const add = (key: string, dimension: Consumer["dimension"], value: number) =>
        items.push({ target: `${featureId(f)}:${key}`, label: `${f.name} · ${key}`, dimension, value });
      if (f.spec.kind === "mirror") {
        add("offset", "length", f.spec.offset ?? 0);
        continue;
      }
      add("count", "scalar", f.spec.count);
      if (f.spec.kind === "circular") add("angle", "angle", f.spec.angle);
      else {
        add("spacing", "length", f.spec.spacing);
        if (f.spec.second) {
          add("rows", "scalar", f.spec.second.count);
          add("pitch", "length", f.spec.second.spacing);
        }
      }
    } else if (f.kind === "finish") {
      const size = f.operation === "fillet" ? "fillet radius" : "chamfer distance";
      items.push({ target: featureId(f), label: `${f.name} · ${size}`, dimension: "length", value: f.size });
    }
  }
  for (const s of project.sketches) if (s.plane !== "UV" && s.plane !== "Datum")
    items.push({ target: `offset:${s.id}`, label: `${s.name} · plane offset`, dimension: "length", value: s.offset ?? 0 });
  return items;
}

export function linkedName(project: Project, target: string) {
  const id = project.bindings.find(b => b.target === target)?.parameter;
  return id && project.parameters.find(p => p.id === id)?.name;
}

export function affectedConsumers(project: Project, id: string) {
  const ids = new Set([id, ...evaluate(project.parameters).affected(id)]);
  const labels = new Map(consumers(project).map(c => [c.target, c.label]));
  const affected = new Set<string>(), result: string[] = [];
  for (const { target, parameter } of project.bindings) if (ids.has(parameter)) {
    result.push(labels.get(target)!);
    affected.add(/^(sketch|pattern|shell|hole|datum):/.test(target) ? target.slice(0, target.lastIndexOf(":")) : target.replace(/^offset:/,"sketch:"));
  }
  for (const f of orderFeatures(project.features)) {
    if (affected.has(featureId(f)) || !f.inputs.some(input => affected.has(input))) continue;
    affected.add(featureId(f));
    if ("name" in f) result.push(f.name);
    else if ("output" in f) result.push(project.parts.find(p => p.id === f.output)!.name);
  }
  return result;
}

// Never "repair" imported snapshots. Only an explicit parameter transaction
// may change numeric fields; every other path requires exact agreement.
function substitutions(project: Project, editing: boolean) {
  const updates = new Map<string, number>();
  if (!project.bindings.length) return updates;
  const plan = evaluate(project.parameters);
  const targets = new Map(consumers(project).map(c => [c.target, c]));
  for (const { target, parameter } of project.bindings) {
    const item = targets.get(target);
    if (!item) throw Error(`Missing, duplicate or non-driving target ${target}. Unlink it in Parameters first.`);
    targets.delete(target);
    const value = plan.value(parameter, item.dimension);
    if (item.value === value) continue;
    if (!editing) throw Error(`${item.label} is linked. Edit or unlink it in Parameters.`);
    if (/^(revolve|turn):/.test(target) && !(value > 0 && value <= 2 * Math.PI))
      throw Error(`${item.label}: use an angle above 0° and at most 360°.`);
    if (item.dimension === "length" && !/^(sketch|pattern|hole|offset|datum):/.test(target) && (value < 0.001 || value > 10000))
      throw Error(`${item.label}: use a value from 0.001 to 10000 mm.`);
    updates.set(target, value);
  }
  return updates;
}

export function validateBindings(project: Project) {
  substitutions(project, false);
}

export function resolveBindings(base: Project, changes: Changes, bindings: readonly Binding[] = base.bindings): Project {
  const { parameters } = preview(base.parameters, changes);
  const candidate = { ...base, parameters, bindings: bindingsSchema.parse(bindings) };
  const updates = substitutions(candidate, true);
  if (!updates.size) return candidate;
  const sketches = base.sketches.map(original => {
    const offset = updates.get(`offset:${original.id}`);
    const s = original.plane !== "UV" && offset !== undefined ? { ...original, offset } : original;
    let changed = false;
    const constraints = s.constraints.map(c => {
      const value = updates.get(`sketch:${s.id}:${c.id}`);
      if (value === undefined) return c;
      const next = constraintSchema.safeParse({ ...c, value });
      if (!next.success) throw Error(`${s.name} · ${c.type}: ${next.error.issues[0].message}`);
      changed = true;
      return next.data;
    });
    if (!changed) return s;
    try { return { ...s, constraints, entities: solve(s.entities, constraints).entities }; }
    catch (error) { throw Error(`${s.name}: ${(error as Error).message}`); }
  });
  const features = base.features.map((f): Feature => {
    if (f.kind === "pattern") return setPatternValues(f, updates);
    if ("sizes" in f || f.kind==="datum") {
      const next = structuredClone(f);
      const fields = next.kind==="datum" ? next.spec : next.sizes;
      for (const key of Object.keys(fields)) {
        const value = updates.get(`${featureId(f)}:${key}`);
        if (value !== undefined) Object.assign(fields, { [key]: value });
      }
      return next;
    }
    const value = updates.get(featureId(f));
    if (value === undefined) return f;
    if (f.kind === "finish") return { ...f, size: value };
    if (f.kind === "revolve" || f.kind === "turn") return { ...f, parameters: { ...f.parameters, angle: value } };
    if ((f.kind === "extrude" || f.kind === "modify") && "depth" in f.parameters)
      return { ...f, parameters: { ...f.parameters, depth: value } };
    throw Error(`Cannot bind ${featureId(f)}.`);
  });
  const result = { ...candidate, sketches, features };
  return [...updates.keys()].some(t => t.startsWith("pattern:")) ? syncInstances(result) : result;
}
