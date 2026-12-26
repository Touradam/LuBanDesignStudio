import type { OcctKernel, ShapeHandle } from "occt-wasm";
import { checkEdges, edgeKey, type EdgeRef } from "./reference-schema";

// Never resolve a display index against a fresh B-rep. Boolean compounds
// need unwrapping; face positions must be mapped back to the owning shape.
export function resolveEdges(k: OcctKernel, stock: ShapeHandle, roles: Map<number, string>,
  body: string, input: string, refs: EdgeRef[]) {
  checkEdges(refs, body, input);
  const solids = k.getSubShapes(stock, "solid");
  if (solids.length !== 1) throw Error("Finishing requires one solid.");
  const solid = solids[0], faces = new Map<number, string>();
  k.subShapesIndexed(stock, solid, "face").forEach((source, i) => {
    const name = roles.get(source);
    if (name) faces.set(i, name);
  });
  const edges = k.getSubShapes(solid, "edge");
  const { offsets, values } = k.ancestorsIndexed(solid, "edge", "face");
  const found = new Map<string, number[]>();
  edges.forEach((edge, i) => {
    if (offsets[i + 1] - offsets[i] !== 2 || !(k.getLength(edge) > 1e-7)) return;
    const a = faces.get(values[offsets[i]]), b = faces.get(values[offsets[i] + 1]);
    if (!a || !b || a === b) return;
    const kind = k.curveData(edge).kind;
    const type = kind === "line" ? "line" : kind === "circle" && k.curveIsClosed(edge) &&
      k.subShapeCount(edge, "vertex") === 1 ? "closed:circle" : undefined;
    if (!type) return;
    const key = [type, ...[a, b].sort()].join("|");
    const list = found.get(key) ?? [];
    list.push(i);
    found.set(key, list);
  });
  const ordered = [...refs].sort((a, b) => edgeKey(a) < edgeKey(b) ? -1 : 1);
  const selected = ordered.map(ref => {
    const matches = found.get(edgeKey(ref));
    if (matches?.length !== 1)
      throw Error(`${matches ? "Ambiguous" : "Missing"} edge ${ref.roles.join(" / ")}. Restore the upstream geometry or reselect edges.`);
    return { ref, index: matches[0], handle: edges[matches[0]] };
  });
  return { solid, faces, selected };
}
