import { latestState, type Combine } from "../lib/features";
import { addBody, box, current, putCombine, zero, type Part, type Project, type Shape, type Vector } from "../lib/model";
import { blank } from "../lib/sample";

export function part(id: string, shape: Shape, position: Vector = zero, rotation: Vector = zero): Part {
  return { id, name: id, group: "Bodies", visible: true, material: "Copper", shape, position, rotation };
}
export const plate = part("A", box(100, 60, 20));
export const block = part("B", box(40, 40, 20), [50, 0, 0]);
export const assembly = (...parts: Part[]) => parts.reduce(addBody, current(blank()));
export function pair(p: Project, operation: Combine["operation"], body = "A", tool = "B", id = "pair"): Combine {
  return { kind: "combine", body, tool, operation, target: id, name: id, keepTool: false,
    inputs: [latestState(p.features, body), latestState(p.features, tool)] };
}
export function combine(p: Project, operation: Combine["operation"], body = "A", tool = "B", id = "pair") {
  return putCombine(p, pair(p, operation, body, tool, id));
}
