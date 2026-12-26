import { z } from "zod";
import type { BoundingBox } from "occt-wasm";
import type { Region } from "./regions";
import { frameOf, type Basis } from "./sketch";

export const extrusionSchema = z.strictObject({
  depth: z.number().min(0.001).max(10000),
  mode: z.enum(["one-sided", "symmetric"]),
  direction: z.enum(["positive", "negative"]),
}).refine(p => p.mode !== "symmetric" || p.direction === "positive",
  "Symmetric depth spans both sides; do not reverse it.");
export type Extrusion = z.infer<typeof extrusionSchema>;
export const throughSchema = z.strictObject({
  mode: z.literal("through"), direction: extrusionSchema.shape.direction,
});
export type Extent = Extrusion | z.infer<typeof throughSchema>;
export type Prism = { kind: "Prism"; plane: Basis; region: Region; parameters: Extrusion };

// The support function of the exact, non-triangulated bounding box along
// the selected signed axis is the maximum of all eight corner projections.
export function throughDistance(plane: Basis, direction: Extent["direction"], b: BoundingBox) {
  const { origin, normal } = frameOf(plane);
  const low = [b.xmin, b.ymin, b.zmin], high = [b.xmax, b.ymax, b.zmax];
  const far = normal.reduce((sum, n, i) => {
    const axis = direction === "negative" ? -n : n;
    return sum + axis * ((axis < 0 ? low[i] : high[i]) - origin[i]);
  }, 0);
  if (!(far > 0) || !Number.isFinite(far)) throw Error("Through All points away from the target. Reverse direction.");
  return far + Math.max(1e-5, Math.hypot(...high.map((x, i) => x - low[i])) * 1e-8);
}

export function extent(plane: Basis, input: Extrusion) {
  return sweepVector(plane, extrusionSchema.parse(input));
}
export function sweepVector(plane: Basis, { mode, direction, depth }: Extrusion) {
  const offset = mode === "symmetric" ? -depth / 2 : 0;
  const signed = direction === "negative" ? -depth : depth;
  const vector = frameOf(plane).normal.map(v => v * signed) as [number, number, number];
  return { offset, vector, signed };
}
