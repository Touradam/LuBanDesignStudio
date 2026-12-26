import { z } from "zod";
import { identifier } from "../constraint-schema";

export const limits = {
  parameters: 512, characters: 4096, tokens: 255, nodes: 128, nesting: 32,
  depth: 64, references: 4096, bytes: 160_000, magnitude: 1e12,
} as const;

export const units = ["mm", "cm", "m", "in", "rad", "deg"] as const;
export const functions = ["abs", "min", "max"] as const;
export const symbols = ["+", "-", "*", "/", "(", ")", ","] as const;
const reserved = new Set<string>([...units, ...functions, "NaN", "Infinity"]);
const unit = z.enum(units);
const dimension = z.enum(["scalar", "length", "angle"]);
export type Unit = z.infer<typeof unit>;
export type Dimension = z.infer<typeof dimension>;
export type Quantity = Readonly<{ dimension: Dimension; value: number }>;
export const unitDimension = (u?: Unit): Dimension =>
  u === undefined ? "scalar" : u === "deg" || u === "rad" ? "angle" : "length";

// Guard before walking elements, not after Zod has allocated per-element errors.
function boundedArray<T extends z.ZodType>(element: T, max: number, what: string) {
  return z.custom<unknown[]>(a => Array.isArray(a) && a.length <= max, `Expected at most ${max} ${what}.`)
    .pipe(z.array(element)).readonly();
}

// The flat, ID-bound infix sequence is the only stored formula. Even hostile
// nesting cannot cause recursive deserialization of an untrusted syntax tree.
const token = z.union([
  z.enum([...symbols, ...functions]),
  z.strictObject({ ref: identifier }).readonly(),
  z.strictObject({ decimal: z.string().max(32).regex(/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/), unit: unit.optional() }).readonly(),
]);
export type Token = z.infer<typeof token>;
export const inputDefinition = z.strictObject({
  kind: z.literal("input"), value: z.number().min(-limits.magnitude).max(limits.magnitude), unit: unit.optional(),
});
const expressionDefinition = z.strictObject({
  kind: z.literal("expression"), tokens: boundedArray(token, limits.tokens, "formula tokens"),
});
export const metadata = z.strictObject({
  id: identifier,
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/,
    "Use 1 to 64 ASCII letters, digits or underscores, starting with a letter and without spaces.")
    .refine(n => !reserved.has(n), "This name is reserved for a unit, function or numeric symbol."),
  dimension, description: z.string().max(256).optional(), displayUnit: unit.optional(),
});

const parameter = metadata.extend({
  definition: z.discriminatedUnion("kind", [inputDefinition, expressionDefinition]).readonly(),
}).superRefine((p, ctx) => {
  if (p.displayUnit !== undefined && unitDimension(p.displayUnit) !== p.dimension)
    ctx.addIssue({ code: "custom", message: `${p.name}: display unit does not match ${p.dimension}.` });
  if (p.definition.kind === "input" && unitDimension(p.definition.unit) !== p.dimension)
    ctx.addIssue({ code: "custom", message: `${p.name}: expected ${p.dimension} input. Specify units only for lengths and angles.` });
}).readonly();

export type Parameter = z.infer<typeof parameter>;
export type ParameterInfo = z.infer<typeof metadata>;
export type Input = z.infer<typeof inputDefinition>;

export function indexNames(items: readonly Pick<ParameterInfo, "id" | "name">[]) {
  const ids = new Set<string>(), names = new Map<string, string>();
  for (const { id, name } of items) {
    if (ids.has(id)) throw Error(`Duplicate parameter ID: ${id}.`);
    if (names.has(name)) throw Error(`Duplicate parameter name: ${name}.`);
    ids.add(id);
    names.set(name, id);
  }
  return names;
}

// Only reuse objects validated and deeply frozen here. JSON input never has
// this identity, and therefore always goes through the strict schema.
const sizes = new WeakMap<Parameter, number>();
const encoder = new TextEncoder();
export const definitions = z.custom<unknown[]>(a => Array.isArray(a) && a.length <= limits.parameters,
  `Expected at most ${limits.parameters} parameters.`).transform((raw, ctx) => {
  // Stop on the first malformed definition instead of collecting thousands
  // of token errors. Count UTF-8 bytes as we go, including array separators.
  const list: Parameter[] = [];
  let bytes = 2;
  for (const item of raw) {
    let p = item as Parameter;
    let size = sizes.get(p);
    if (size === undefined) {
      const result = parameter.safeParse(item);
      if (!result.success) {
        const { message, path } = result.error.issues[0];
        ctx.addIssue({ code: "custom", path: [list.length, ...path], message });
        return z.NEVER;
      }
      p = result.data;
      size = encoder.encode(JSON.stringify(p)).length;
      sizes.set(p, size);
    }
    bytes += size + (list.length ? 1 : 0);
    if (bytes > limits.bytes) {
      ctx.addIssue({ code: "custom", message: `Parameter data exceeds ${limits.bytes} bytes per revision.` });
      return z.NEVER;
    }
    list.push(p);
  }
  try { indexNames(list); }
  catch (e) { ctx.addIssue({ code: "custom", message: (e as Error).message }); }
  return Object.freeze(list);
});
