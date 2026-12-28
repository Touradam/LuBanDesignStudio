import { JoinType, type OcctKernel, type ShapeHandle } from "occt-wasm";
import { volume } from "./boolean";
import type { Tool } from "./repetition";

export type ShellStep = {
  operation: "shell"; input: string; target: string; openings: string[];
  direction: "inward" | "outward"; thickness: number;
};

// A split or merged offset is not proof of a constant, surviving wall.
// Only accept a single indexed face per input. Indices never leave replay.
function descendants(data: ArrayLike<number>) {
  const result = new Map<number, number>();
  for (let i = 0; i < data.length;) {
    const input = data[i++], from = data[i++], count = data[i++];
    if (input || count !== 1 || data[i] !== 4 || result.has(from))
      throw Error("Ambiguous shell history. Use a simpler solid or fewer openings.");
    result.set(from, data[i+1]);
    i += 2;
  }
  return result;
}

export function shellSolid(k: OcctKernel, stock: Tool, step: ShellStep) {
  const { openings, thickness, direction } = step;
  const faces = k.getSubShapes(stock.handle, "face");
  const selected = openings.map(role => {
    const matches = faces.filter((_, i) => stock.roles.get(i) === role);
    if (matches.length !== 1 || k.surfaceType(matches[0]) !== "plane")
      throw Error(`Reselect a unique planar opening (${role}).`);
    return matches[0];
  });
  if (!selected.length || new Set(selected).size !== selected.length || selected.length >= faces.length)
    throw Error("Select distinct openings and retain at least one wall.");
  if (!(thickness >= 0.001 && thickness <= 10000)) throw Error("Enter a positive wall thickness.");
  if (faces.some(f => !["plane", "cylinder"].includes(k.surfaceType(f))))
    throw Error("Shell supports planar and cylindrical walls. Apply complex finishes afterwards.");
  const bound = 2147483647, inward = direction === "inward";
  const solid = k.getSubShapes(stock.handle, "solid")[0];
  // OCCT WASM 5.28 defines positive thickness as inward, unlike the C++ offset.
  const h = k.shellWithHistory(solid, selected, inward ? thickness : -thickness, 1e-6,
    k.subShapeHashes(solid, "face", bound), bound, JoinType.Intersection);
  const value = volume(k, h.result);
  if (inward && value >= volume(k, stock.handle) - 1e-7)
    throw Error("The cavity collapsed. Reduce wall thickness.");
  const generated = descendants(h.generatedIndexed), rims = descendants(h.modifiedIndexed);
  const original = k.subShapesIndexed(h.result, stock.handle, "face");
  const local = k.subShapesIndexed(solid, stock.handle, "face");
  const output = k.getSubShapes(h.result, "face");
  const roles = new Map<number, string>(), claimed = new Set<number>();
  const claim = (id: number | undefined, role?: string): ShapeHandle => {
    if (id === undefined || !output[id] || claimed.has(id))
      throw Error("A wall or opening collapsed. Reduce thickness or change the openings.");
    claimed.add(id);
    if (role) roles.set(id, role);
    return output[id];
  };
  faces.forEach((f, i) => {
    const role = stock.roles.get(i);
    if (selected.includes(f)) {
      const rim = claim(rims.get(local[i]), `rim:${step.target}:${role}`);
      if (k.surfaceType(rim) !== "plane") throw Error("Unsupported opening shape.");
      return;
    }
    claim(original[i], role);
    const wall = claim(generated.get(local[i]), role && `wall:${step.target}:${role}`);
    const distance = k.distanceBetween(f, wall);
    if (k.surfaceType(f) !== k.surfaceType(wall) || !(Math.abs(distance - thickness) < 1e-6))
      throw Error("Cannot verify uniform wall thickness. Reduce the offset or simplify the shape.");
  });
  if (claimed.size !== output.length) throw Error("Unexpected shell faces. Simplify the shape.");
  return { handle: h.result, roles, value };
}
