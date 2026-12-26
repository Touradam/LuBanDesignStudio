import { calculate, literal } from "./math";
import { z } from "zod";
import { format, parse, type Node } from "./parser";
import { definitions, limits, type Dimension, type Parameter, type Quantity } from "./schema";

const programs = new WeakMap<Parameter, readonly Node[]>();

function contextual<T>(name: string, run: () => T) {
  try { return run(); }
  catch (error) { throw Error(`${name}: ${(error as Error).message}`); }
}

function required<T>(map: ReadonlyMap<string, T>, id: string) {
  const result = map.get(id);
  if (result === undefined) throw Error(`Missing parameter ID: ${id}.`);
  return result;
}

// Input is the immutable output of definitions.parse. Use evaluate() for raw data.
export function graph(parameters: readonly Parameter[]) {
  const byId = new Map(parameters.map(p => [p.id, p]));
  const names = new Map(parameters.map(p => [p.id, p.name]));
  const inputs = new Map<string, string[]>(), consumers = new Map<string, string[]>();
  const ids = [...byId.keys()].sort();
  let references = 0;
  for (const id of ids) consumers.set(id, []);
  for (const id of ids) {
    const p = byId.get(id)!;
    const deps = new Set<string>();
    const d = p.definition;
    if (d.kind === "expression") contextual(p.name, () => {
      format(d.tokens, names); // Also ensures the rendered formula remains editable after renames.
      if (!programs.has(p)) programs.set(p, parse(d.tokens));
      for (const t of d.tokens) if (typeof t === "object" && "ref" in t) {
        if (++references > limits.references) throw Error(`More than ${limits.references} references.`);
        deps.add(t.ref);
      }
    });
    inputs.set(id, [...deps].sort());
    for (const dep of deps) consumers.get(dep)!.push(id);
  }

  const depths = new Map<string, number>();
  const path: string[] = [], order: string[] = [];
  function visit(id: string): number {
    const done = depths.get(id);
    if (done !== undefined) return done;
    const start = path.indexOf(id);
    if (start !== -1) {
      const cycle = [...path.slice(start), id].map(key => names.get(key)).join(" → ");
      throw Error(`Circular dependency detected: ${cycle}`);
    }
    if (path.length >= limits.depth) throw Error(`${names.get(id)}: dependency depth exceeds ${limits.depth}.`);
    path.push(id);
    let depth = 1;
    for (const dep of inputs.get(id)!) depth = Math.max(depth, 1 + visit(dep));
    path.pop();
    if (depth > limits.depth) throw Error(`${names.get(id)}: dependency depth exceeds ${limits.depth}.`);
    depths.set(id, depth);
    order.push(id);
    return depth;
  }
  for (const id of ids) visit(id);

  function resolve() {
    const values = new Map<string, Quantity>();
    for (const id of order) {
      const p = byId.get(id)!;
      const d = p.definition;
      const value = contextual(p.name, () => d.kind === "input"
        ? literal(d.value, d.unit) : calculate(programs.get(p)!, values));
      if (value.dimension !== p.dimension) throw Error(`${p.name}: expected ${p.dimension}, got ${value.dimension}.`);
      values.set(id, value);
    }
    return (id: string, expected: Dimension) => {
      const q = required(values, id);
      if (q.dimension !== expected) throw Error(`${names.get(id)}: expected ${expected}, got ${q.dimension}.`);
      return q.value;
    };
  }
  return {
    parameters, order: Object.freeze(order), references, resolve,
    dependencies: (id: string) => [...required(inputs, id)],
    usedBy: (id: string) => [...required(consumers, id)],
    affected(id: string) {
      const impact = new Set(required(consumers, id));
      for (const key of impact) for (const next of consumers.get(key)!) impact.add(next);
      return order.filter(key => impact.has(key));
    },
    formula(id: string) {
      const d = required(byId, id).definition;
      return d.kind === "expression" ? format(d.tokens, names) : undefined;
    },
  };
}

function resolved(parameters: readonly Parameter[]) {
  const plan = graph(parameters);
  return Object.freeze({ ...plan, value: plan.resolve() });
}

// Only deeply frozen arrays produced here can hit the cache. Preview, CAD
// substitution, commit and whole-history validation share the same result.
const snapshots = new WeakMap<readonly Parameter[], ReturnType<typeof resolved>>();
export function evaluate(raw: unknown) {
  const cached = snapshots.get(raw as readonly Parameter[]);
  if (cached) return cached;
  const result = resolved(definitions.parse(raw));
  snapshots.set(result.parameters, result);
  return result;
}

export const parameterSchema = z.transform((raw, ctx) => {
  try { return evaluate(raw).parameters; }
  catch (e) {
    const message = e instanceof z.ZodError ? e.issues[0].message : (e as Error).message;
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  }
});
