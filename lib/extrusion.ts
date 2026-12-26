import { z } from "zod";
import type { Region } from "./regions";
import { frameOf, type Basis } from "./sketch";

export const extrusionSchema = z.strictObject({
  depth: z.number().min(0.001).max(10000),
  mode: z.enum(["one-sided", "symmetric"]),
  direction: z.enum(["positive", "negative"]),
}).refine(p => p.mode !== "symmetric" || p.direction === "positive",
  "Symmetric depth spans both sides; do not reverse it.");
export type Extrusion = z.infer<typeof extrusionSchema>;
export type Prism = { kind: "Prism"; plane: Basis; region: Region; parameters: Extrusion };

export function extent(plane: Basis, input: Extrusion) {
  const { mode, depth, direction } = extrusionSchema.parse(input);
  const offset = mode === "symmetric" ? -depth / 2 : 0;
  const signed = direction === "negative" ? -depth : depth;
  const vector = frameOf(plane).normal.map(v => v * signed) as [number, number, number];
  return { offset, vector, signed };
}
