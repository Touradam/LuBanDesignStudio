import { z } from "zod";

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
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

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
export const partSchema = z.strictObject({
  id, name, group: name, visible: z.boolean(), material, shape: shapeSchema,
  position: z.tuple([offset, offset, offset]),
  rotation: z.tuple([angle, angle, angle]),
});
export type Part = z.infer<typeof partSchema>;
export const projectSchema = z.strictObject({
  name,
  parts: z.array(partSchema).max(80).refine(
    parts => new Set(parts.map(p => p.id)).size === parts.length, "Duplicate component ID.",
  ),
});
export type Project = z.infer<typeof projectSchema>;
export const historyLimit = 32;
const revision = z.strictObject({ label: name, project: projectSchema });
const documentSchema = z.strictObject({
  format: z.literal("luban/1"),
  revisions: z.array(revision).min(1).max(historyLimit),
  index: z.int().nonnegative(),
}).refine(doc => doc.index < doc.revisions.length, "Invalid revision.");
export type Document = z.infer<typeof documentSchema>;
export const maxBytes = 2_000_000;
export const storageKey = "luban:document:1";
export function decode(text: string): Document {
  if (new TextEncoder().encode(text).length > maxBytes) throw Error("Project exceeds 2 MB.");
  return documentSchema.parse(JSON.parse(text));
}
export function encode(doc: Document) {
  const text = JSON.stringify(documentSchema.parse(doc));
  if (new TextEncoder().encode(text).length > maxBytes) throw Error("Project exceeds 2 MB.");
  return text;
}
export function current(doc: Document) {
  return doc.revisions[doc.index].project;
}
export function commit(doc: Document, label: string, project: Project): Document {
  const next = revision.parse({ label, project });
  const revisions = [...doc.revisions.slice(0, doc.index + 1), next].slice(-historyLimit);
  return { format: "luban/1", revisions, index: revisions.length - 1 };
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
