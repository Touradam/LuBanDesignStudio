import type { OcctKernel, ShapeHandle } from "occt-wasm";
import { booleanResult, preciseBounds, volume } from "./boolean";
import { evolveFaces, transformInstance } from "./provenance";
import { checkDrill, repeatedDrill, type Drill } from "./hole";
import { checkIsometry } from "./placement";
import { instanceLimit } from "./patterns";

export type Instance = { slot: string; matrix: number[] };
type Common = { input: string; target: string; instances: Instance[] };
export type RepeatStep = Common & (
  | { operation: "copy"; slot: string; placement?: number[] }
  | { operation: "join" | "cut"; generator?: string }
);
export type Tool = { handle: ShapeHandle; roles: Map<number, string>; drill?: Drill };
export type PatternChange = { id: string; before: number; after: number; slots: string[] };

// Exact intersection only for overlapping analytic boxes. The caller owns the
// seed and transformed handles; the temporary common never escapes this check.
function distinct(k: OcctKernel, seed: ShapeHandle) {
  const prior = [{ handle: seed, bounds: preciseBounds(k, seed) }];
  return (handle: ShapeHandle, slot: string) => {
    const b = preciseBounds(k, handle);
    for (const { handle: other, bounds: a } of prior) {
      if (a.xmax <= b.xmin || b.xmax <= a.xmin || a.ymax <= b.ymin || b.ymax <= a.ymin ||
        a.zmax <= b.zmin || b.zmax <= a.zmin) continue;
      const mark = k.checkpoint();
      try {
        const common = k.common(other, handle);
        if (!k.isValid(common) || !(Math.abs(k.getVolume(common)) < 1e-7))
          throw Error(`Instance ${slot} overlaps the seed or another instance. Adjust the spacing or reference.`);
      } finally { k.releaseSince(mark); }
    }
    prior.push({ handle, bounds: b });
  };
}

export function repeatSolid(k: OcctKernel, stock: Tool, seed: Tool, step: RepeatStep) {
  const { instances, operation } = step;
  if (!instances.length || instances.length >= instanceLimit || new Set(instances.map(i => i.slot)).size !== instances.length)
    throw Error("Invalid instance set.");
  const before = volume(k, stock.handle), size = volume(k, seed.handle);
  const placed = operation === "copy" && step.placement && step.slot === instances[0].slot
    ? transformInstance(k, seed.handle, step.placement, seed.roles, size) : seed;
  const check = distinct(k, placed.handle);
  let result = stock, after = before;
  // Only the first independent output performs the sibling collision pass.
  const verify = operation !== "copy" || step.slot === instances[0].slot;
  let copied: Tool | undefined;
  for (const { slot, matrix } of instances) {
    if (operation === "copy" && !verify && slot !== step.slot) continue;
    if (seed.drill) checkIsometry(matrix);
    const tool = seed.drill ? repeatedDrill(k, result.handle, seed.drill, matrix)
      : transformInstance(k, seed.handle, matrix, seed.roles, size);
    if (operation === "copy" || step.generator) check(tool.handle, slot);
    if (operation === "copy") {
      if (slot === step.slot) copied = tool;
      continue;
    }
    try {
      const { history, change } = booleanResult(k, result.handle, tool.handle, operation, step.target, after);
      const roles = evolveFaces(k, history, result.handle, tool.handle, result.roles, tool.roles,
        step.target, `repeat:${step.target}:${slot}:`);
      result = { handle: history.result, roles };
      if (seed.drill) checkDrill(k, result, `repeat:${step.target}:${slot}:`, seed.drill.hole);
      after = change.after;
    } catch (err) { throw Error(`Instance ${slot}: ${(err as Error).message}`); }
  }
  if (operation === "copy" && !copied) throw Error("Missing body instance.");
  return { ...copied ?? result, change: { id: step.target, before, after, slots: instances.map(i => i.slot) } };
}
