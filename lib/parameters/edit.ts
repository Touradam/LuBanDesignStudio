import { evaluate } from "./graph";
import { tokenize } from "./parser";
import { indexNames, limits, metadata, type Parameter, type ParameterInfo, type Input } from "./schema";

type Draft = ParameterInfo & { definition: Input | string };
export type Changes = {
  create?: readonly Draft[];
  edit?: readonly (Partial<Draft> & { id: string })[];
  remove?: readonly string[];
  order?: readonly string[];
};

// Existing token references never participate in name lookup. Only freshly
// supplied text binds against the complete candidate namespace.
export function preview(base: readonly Parameter[], changes: Changes) {
  const { create = [], edit = [], remove = [], order } = changes;
  for (const list of [base, create, edit, remove, order ?? []])
    if (list.length > limits.parameters) throw Error(`At most ${limits.parameters} parameters.`);
  const next = new Map<string, ParameterInfo & { definition: Parameter["definition"] | string }>(
    base.map(p => [p.id, p]));
  const touched = new Set<string>();
  function touch(id: string) {
    if (touched.has(id)) throw Error(`Repeated change for parameter ${id}.`);
    touched.add(id);
  }
  for (const id of remove) {
    touch(id);
    if (!next.delete(id)) throw Error(`Unknown parameter ${id}.`);
  }
  for (const patch of edit) {
    touch(patch.id);
    const p = next.get(patch.id);
    if (!p) throw Error(`Unknown parameter ${patch.id}.`);
    next.set(patch.id, { ...p, ...patch });
  }
  for (const p of create) {
    touch(p.id);
    if (next.has(p.id)) throw Error(`Duplicate parameter ID: ${p.id}.`);
    next.set(p.id, p);
  }
  if (next.size > limits.parameters) throw Error(`At most ${limits.parameters} parameters.`);
  if (order && (order.length !== next.size || new Set(order).size !== next.size || order.some(id => !next.has(id))))
    throw Error("Order must include each candidate parameter ID exactly once.");
  const items = (order ?? [...next.keys()]).map(id => next.get(id)!);
  const names = indexNames(items.map(({ id, name, dimension, displayUnit, description }) =>
    metadata.parse({ id, name, dimension, displayUnit, description })));
  const candidate = items.map(p => {
    if (typeof p.definition !== "string") {
      if (remove.length && p.definition.kind === "expression") {
        for (const t of p.definition.tokens) if (typeof t === "object" && "ref" in t && !next.has(t.ref))
          throw Error(`${p.name} still references ${t.ref}. Rebind or retire consumers before removal.`);
      }
      return p;
    }
    try { return { ...p, definition: { kind: "expression", tokens: tokenize(p.definition, names) } }; }
    catch (e) { throw Error(`${p.name}: ${(e as Error).message}`); }
  });
  return evaluate(candidate);
}
