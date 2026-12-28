import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { Prism } from "./extrusion";
import type { Revolution } from "./revolve";
import type { RepeatStep } from "./repetition";
import type { ShellStep } from "./shell";
import type { HoleStep } from "./hole";
import type { PathSweep } from "./path-sweep";
import type { Loft } from "./loft";
import { checkMeasure } from "./face";
import type { Combine, Modification } from "./features";
import type { Shape } from "./model";
import type { FinishStep } from "./finish-kernel";

export type Step = Pick<Modification, "target" | "operation" | "parameters"> & Pick<Prism, "plane" | "region"> & { input?: string };
export type PairStep = Pick<Combine, "target" | "operation" | "tool" | "inputs"> & { matrix: number[] };
export type TurnStep = Revolution & Pick<Step, "operation" | "target"> & { input: string };
export type FormRecipe = PathSweep | Loft;
export type FormStep = { form: FormRecipe; input: string; operation: "join" | "cut"; target: string };
export type Action = Step | PairStep | FinishStep | TurnStep | RepeatStep | ShellStep | HoleStep | FormStep;
export const actionId = (s: Action) =>
  `${"form" in s ? "form" : "hole" in s ? "hole" : "instances" in s ? s.operation === "copy" ? "body" : "pattern" :
    "openings" in s ? "shell" : "tool" in s ? "combine" : "edges" in s ? "finish" : "axis" in s ? "turn" : "modify"}:${s.target}`;
export type Base = Shape | Prism | Revolution | FormRecipe;
export type Chain = { kind: "Chain"; base: Base; root?: string; roots?: { id: string; base: Base }[];
  steps: Action[]; preview?: boolean };
export type BodyChange = { id: string; before: number; after: number; toolVolume: number; overlap: number };
export type Change = BodyChange & { depth: number };

export function volume(k: OcctKernel, handle: ShapeHandle) {
  const value = k.getVolume(handle);
  if (!k.isValid(handle) || k.subShapeCount(handle, "solid") !== 1 || !Number.isFinite(value) || value <= 0)
    throw Error("Expected a single valid solid with positive volume.");
  return value;
}

export function preciseBounds(k: OcctKernel, h: ShapeHandle) {
  const b = k.getBoundingBox(h, { precise: true, useTriangulation: false });
  if (!Object.values(b).every(Number.isFinite) || b.xmax <= b.xmin || b.ymax <= b.ymin || b.zmax <= b.zmin)
    throw Error("Invalid solid bounds.");
  return b;
}

// All returned handles live within the caller's withPrism checkpoint.
export function combine(k: OcctKernel, stock: ShapeHandle, tool: ShapeHandle, step: Step,
  before: number, depth: number, preview: boolean) {
  checkMeasure(volume(k, tool), step.region.area * depth, "tool volume");
  const result = booleanResult(k, stock, tool, step.operation, step.target, before, preview);
  return { ...result, change: { ...result.change, depth } };
}

// The enclosing evaluation owns the inputs, intermediate common and result.
export function booleanResult(k: OcctKernel, stock: ShapeHandle, tool: ShapeHandle,
  op: Combine["operation"] | Step["operation"], id: string, before: number, preview = false) {
  const toolVolume = volume(k, tool);
  const a = preciseBounds(k, stock), b = preciseBounds(k, tool);
  const join = op === "join" || op === "union";
  if (op === "union") {
    // OCCT distanceBetween can round a positive sub-confusion gap to zero.
    const gap = Math.max(a.xmin - b.xmax, b.xmin - a.xmax, a.ymin - b.ymax, b.ymin - a.ymax,
      a.zmin - b.zmax, b.zmin - a.zmax);
    const roundoff = 64 * Number.EPSILON * Math.max(1, ...[...Object.values(a), ...Object.values(b)].map(Math.abs));
    if (gap > roundoff) throw Error("Disconnected Union. Move the bodies into contact or overlap.");
  }
  const intersection = k.common(stock, tool);
  const overlap = k.getVolume(intersection);
  const tolerance = Math.max(1e-7, (op === "intersect" ? Math.min(before, toolVolume) : before) * 1e-10);
  if (!k.isValid(intersection) || !Number.isFinite(overlap) || overlap < -tolerance ||
    overlap > Math.min(before, toolVolume) + tolerance) throw Error("Unreliable tool intersection. Check dimensions and placement.");
  if (!join && overlap <= tolerance)
    throw Error(op === "cut" ? "Cut misses the target. Check direction, depth and profile location."
      : "No measurable intersection. Move the tool into the target; contact alone is insufficient.");
  if (!join && op !== "intersect" && before - overlap <= tolerance) throw Error("Cut would remove the complete target body.");
  if (join && toolVolume - overlap <= tolerance) throw Error(op === "join" ? "Join adds no material. Check direction or depth."
    : "Union adds no material. The tool is contained in the target.");
  const bound = 2147483647;
  const inputs = [stock, tool].flatMap(s => Array.from(k.subShapeHashes(s, "face", bound)));
  const history = op === "intersect" ? k.intersectWithHistory(stock, tool, inputs, bound)
    : join ? k.fuseWithHistory(stock, tool, inputs, bound) : k.cutWithHistory(stock, tool, inputs, bound);
  if (k.subShapeCount(history.result, "solid") > 1)
    throw Error(op === "union" ? "Disconnected Union. Overlap the bodies or share a face, not just an edge or vertex."
      : op === "intersect" ? "Intersection creates multiple solids. Adjust the overlap."
      : join ? "Disconnected Join. Reposition the sketch, extend the depth or choose New Body."
        : "Cut splits the target into disconnected solids. Leave a material bridge.");
  const after = volume(k, history.result);
  preciseBounds(k, history.result);
  const delta = op === "intersect" ? after : join ? after - before : before - after;
  const expected = join ? toolVolume - overlap : overlap;
  if (delta <= tolerance || (op === "intersect" && after > Math.min(before, toolVolume) + tolerance)
    || Math.abs(delta - expected) > Math.max(tolerance, expected * 1e-8))
    throw Error("Boolean volume mismatch. Check for nearly coincident faces or thin walls.");
  const change: BodyChange = { id, before, after, overlap, toolVolume };
  const material = preview ? (join ? k.cut(tool, stock) : intersection) : undefined;
  if (material !== undefined) checkMeasure(k.getVolume(material), delta, "preview material volume");
  return { history, change, material, intersection };
}
