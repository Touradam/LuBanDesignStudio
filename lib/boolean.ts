import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { Prism } from "./extrusion";
import { checkMeasure } from "./face";
import type { Modification } from "./features";
import type { Shape } from "./model";

export type Step = Pick<Modification, "target" | "operation" | "parameters"> & Pick<Prism, "plane" | "region">;
export type Chain = { kind: "Chain"; base: Shape | Prism; steps: Step[]; preview?: boolean };
export type Change = { id: string; before: number; after: number; depth: number; overlap: number };

export function volume(k: OcctKernel, handle: ShapeHandle) {
  const value = k.getVolume(handle);
  if (!k.isValid(handle) || k.subShapeCount(handle, "solid") !== 1 || !Number.isFinite(value) || value <= 0)
    throw Error("Expected a single valid solid with positive volume.");
  return value;
}

// All returned handles live within the caller's withPrism checkpoint.
export function combine(k: OcctKernel, stock: ShapeHandle, tool: ShapeHandle, step: Step,
  before: number, depth: number, preview: boolean) {
  const toolVolume = volume(k, tool);
  checkMeasure(toolVolume, step.region.area * depth, "tool volume");
  const intersection = k.common(stock, tool);
  const overlap = k.getVolume(intersection);
  const tolerance = Math.max(1e-7, before * 1e-10);
  if (!k.isValid(intersection) || !Number.isFinite(overlap) || overlap < -tolerance ||
    overlap > Math.min(before, toolVolume) + tolerance) throw Error("Unreliable tool intersection. Check the profile.");
  const join = step.operation === "join";
  if (!join && overlap <= tolerance)
    throw Error("Cut misses the target. Check direction, depth and profile location.");
  if (!join && before - overlap <= tolerance) throw Error("Cut would remove the complete body.");
  if (join && toolVolume - overlap <= tolerance) throw Error("Join adds no material. Check direction or depth.");
  const bound = 2147483647;
  const inputs = [stock, tool].flatMap(s => Array.from(k.subShapeHashes(s, "face", bound)));
  const history = join ? k.fuseWithHistory(stock, tool, inputs, bound) : k.cutWithHistory(stock, tool, inputs, bound);
  if (k.subShapeCount(history.result, "solid") > 1)
    throw Error(join ? "Disconnected Join. Reposition the sketch, extend the depth or choose New Body."
      : "Cut splits the target into disconnected solids. Leave a material bridge.");
  const after = volume(k, history.result);
  const delta = join ? after - before : before - after;
  const expected = join ? toolVolume - overlap : overlap;
  if (delta <= tolerance || Math.abs(delta - expected) > Math.max(tolerance, expected * 1e-8))
    throw Error("Boolean volume mismatch. Check for nearly coincident faces or thin walls.");
  const change: Change = { id: step.target, before, after, overlap, depth };
  const material = preview ? (join ? k.cut(tool, stock) : intersection) : undefined;
  if (material !== undefined) checkMeasure(k.getVolume(material), delta, "preview material volume");
  return { history, change, material };
}
