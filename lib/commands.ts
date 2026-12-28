import { z } from "zod";
import { material, partSchema, type Part, type Shape } from "./model";

const commandSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("scale"), factor: z.number().min(0.05).max(10) }),
  z.strictObject({ operation: z.literal("material"), value: material }),
  z.strictObject({ operation: z.literal("slots"), count: z.int().min(0).max(16) }),
  z.strictObject({ operation: z.literal("fillet"), radius: z.number().nonnegative() }),
  z.strictObject({ operation: z.literal("bore"), diameter: z.number().nonnegative() }),
]);
type Command = z.infer<typeof commandSchema>;

function resize(s: Shape, f: number): Shape {
  switch (s.kind) {
    case "Box": return { ...s, width: s.width * f, depth: s.depth * f, height: s.height * f,
      fillet: s.fillet * f, rim: s.rim * f, floor: s.floor * f };
    case "Cylinder": return { ...s, diameter: s.diameter * f, height: s.height * f, bore: s.bore * f };
    case "Sphere": return { ...s, diameter: s.diameter * f };
  }
}
const operations: { [K in Command["operation"]]: (p: Part, c: Extract<Command, { operation: K }>) => Part } = {
  scale: (p, c) => {
    if (p.shape.kind === "Form") throw Error("Resize the generating sketches or linked offsets.");
    if (p.shape.kind === "Instance") throw Error("Resize the source of the pattern.");
    if (p.shape.kind === "Revolution") throw Error("Edit the revolution angle or its source sketch to resize this body.");
    if (p.shape.kind === "Extrusion") throw Error("Edit the extrusion depth or its source sketch to resize this body.");
    return { ...p, shape: resize(p.shape, c.factor) };
  },
  material: (p, c) => ({ ...p, material: c.value }),
  slots: (p, c) => {
    if (p.shape.kind !== "Box") throw Error("Select a box to cut slots.");
    return { ...p, shape: { ...p.shape, slots: c.count } };
  },
  fillet: (p, c) => {
    if (p.shape.kind !== "Box") throw Error("Select a box to round its edges.");
    return { ...p, shape: { ...p.shape, fillet: c.radius } };
  },
  bore: (p, c) => {
    if (p.shape.kind !== "Cylinder") throw Error("Select a cylinder to bore a hole.");
    return { ...p, shape: { ...p.shape, bore: c.diameter } };
  },
};
export function execute(part: Part, input: unknown): Part {
  const command = commandSchema.parse(input);
  const run: (p: Part, c: Command) => Part = operations[command.operation] as (p: Part, c: Command) => Part;
  return partSchema.parse(run(part, command));
}

// Offline, anchored grammar. Do not infer an operation from a partial match.
export function parseShortcut(text: string): Command {
  const input = text.trim().toLowerCase();
  const scale = input.match(/^(?:make (?:it |this )?)?(\d+(?:\.\d+)?)% (smaller|larger)$/);
  if (scale) return { operation: "scale", factor: 1 + Number(scale[1]) / (scale[2] === "smaller" ? -100 : 100) };
  const finish = material.options.find(m => `use ${m.toLowerCase()}` === input);
  if (finish) return { operation: "material", value: finish };
  const slots = input.match(/^(?:set )?(\d+) slots$/);
  if (slots) return { operation: "slots", count: Number(slots[1]) };
  const size = input.match(/^(fillet|bore) (\d+(?:\.\d+)?) mm$/);
  if (size) return size[1] === "fillet" ? { operation: "fillet", radius: Number(size[2]) }
    : { operation: "bore", diameter: Number(size[2]) };
  throw Error("Unknown shortcut. Try one of the examples.");
}
