import type { Constraint } from "./constraint-schema";
import type { DrawTool } from "./drawing";
import { distance, type Entity, type XY } from "./sketch";

export function automatic(tool: DrawTool, created: Entity[], start: XY, previous?: Entity): Constraint[] {
  const base = () => ({ version: 1 as const, id: crypto.randomUUID() });
  const join = (first: Entity, next: Entity): Constraint => ({
    ...base(), type: "coincident", refs: [{ entity: first.id, anchor: "b" }, { entity: next.id, anchor: "a" }],
  });
  if (tool === "polyline" && previous?.kind === "line" && distance(previous.b, start) === 0)
    return [join(previous, created[0])];
  if (tool !== "rectangle" && tool !== "center") return [];
  const result: Constraint[] = [];
  created.forEach((edge, i) => {
    result.push(join(edge, created[(i + 1) % 4]), {
      ...base(), type: i % 2 ? "vertical" : "horizontal", refs: [{ entity: edge.id }],
    });
  });
  if (tool === "center") result.push({
    ...base(), type: "centered", target: start,
    refs: [{ entity: created[0].id, anchor: "a" }, { entity: created[2].id, anchor: "a" }],
  });
  return result;
}
