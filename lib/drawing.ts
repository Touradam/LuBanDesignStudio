import { checkSolution } from "./equations";
import {
  EPS, add, angle, arc, distance, entitySchema, polar, sketchSchema, subtract, tau,
  type Entity, type Sketch, type XY,
} from "./sketch";

export type DrawTool = "point" | "line" | "polyline" | "rectangle" | "center" | "circle" | "arc";
export type SketchTool = DrawTool | "select" | "move" | "pan" | "dimension";
export const anchors = (tool: DrawTool) => tool === "point" ? 1 : tool === "arc" ? 3 : 2;
export function rectangle(a: XY, b: XY, centered: boolean): XY[] {
  const start = centered ? subtract(a, subtract(b, a)) : a;
  if (Math.abs(start[0] - b[0]) <= EPS || Math.abs(start[1] - b[1]) <= EPS)
    throw Error("Rectangle width and height must be positive.");
  return [start, [b[0], start[1]], b, [start[0], b[1]]];
}

export function draw(tool: DrawTool, points: XY[], construction: boolean, makeId: () => string): Entity[] {
  if (points.length !== anchors(tool)) throw Error("Missing drawing points.");
  const [a, b, end] = points;
  const attrs = () => ({ id: makeId(), construction });
  let items: Entity[];
  switch (tool) {
    case "point": items = [{ ...attrs(), kind: "point", at: a }]; break;
    case "arc": items = [{ ...attrs(), kind: "arc", a, through: b, b: end }]; break;
    case "circle": items = [{ ...attrs(), kind: "circle", center: a, radius: distance(a, b) }]; break;
    case "line":
    case "polyline": items = [{ ...attrs(), kind: "line", a, b }]; break;
    default: {
      const corners = rectangle(a, b, tool === "center");
      items = corners.map((p, i) => ({ ...attrs(), kind: "line", a: p, b: corners[(i + 1) % 4] }));
    }
  }
  return items.map(item => entitySchema.parse(item));
}

export function preciseEnd(tool: DrawTool, start: XY, length: number, second = 0): XY {
  if (!Number.isFinite(length) || length <= EPS || !Number.isFinite(second))
    throw Error("Enter a positive length and valid numeric values.");
  if (tool === "rectangle" || tool === "center") {
    if (second <= EPS) throw Error("Enter a positive height.");
    const scale = tool === "center" ? 0.5 : 1;
    return add(start, [length * scale, second * scale]);
  }
  if (tool === "line" || tool === "polyline") return polar(start, length, second * Math.PI / 180);
  if (tool === "circle") return add(start, [length, 0]);
  throw Error("Use point placement for this tool.");
}
export function translate(entity: Entity, delta: XY): Entity {
  const move = (p: XY) => add(p, delta);
  switch (entity.kind) {
    case "point": return { ...entity, at: move(entity.at) };
    case "line": return { ...entity, a: move(entity.a), b: move(entity.b) };
    case "arc": return { ...entity, a: move(entity.a), through: move(entity.through), b: move(entity.b) };
    case "circle": return { ...entity, center: move(entity.center) };
  }
}

type Reference = { point: XY; label: string };
export function references(items: Entity[]): Reference[] {
  const result: Reference[] = [{ point: [0, 0], label: "Origin" }];
  for (const e of items) {
    if (e.kind === "point") result.push({ point: e.at, label: "Point" });
    else if (e.kind === "circle") result.push({ point: e.center, label: "Center" });
    else {
      result.push({ point: e.a, label: "Endpoint" }, { point: e.b, label: "Endpoint" });
      if (e.kind === "line") result.push({
        point: [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2], label: "Midpoint",
      });
      else {
        const { center, radius, start, sweep } = arc(e.a, e.through, e.b);
        result.push({ point: center, label: "Center" },
          { point: polar(center, radius, start + sweep / 2), label: "Midpoint" });
      }
    }
  }
  return result;
}
export function snap(point: XY, targets: Reference[], zoom: number, grid: number, anchor?: XY): Reference {
  if (!(zoom > 0) || !Number.isFinite(zoom) || !Number.isFinite(grid) || grid < 0)
    throw Error("Invalid drawing scale.");
  let near: Reference | undefined;
  let best = 9 / zoom;
  for (const ref of targets) {
    const d = distance(point, ref.point);
    if (d < best) { near = ref; best = d; }
  }
  if (near) return near;
  let result: XY = [...point], label = "";
  if (grid) {
    const node = point.map(n => Math.round(n / grid) * grid) as XY;
    if (distance(point, node) <= 9 / zoom) { result = node; label = "Grid"; }
  }
  if (anchor) {
    const [dx, dy] = subtract(point, anchor).map(Math.abs);
    const axis = dx < dy ? 0 : 1;
    if (Math.min(dx, dy) < 5 / zoom && Math.max(dx, dy) > 9 / zoom) {
      result[axis] = anchor[axis];
      label = axis ? "Horizontal" : "Vertical";
    }
  }
  return { point: result, label };
}

// Display-only samples. Neither snapping nor profile analysis reads this polyline.
export function samples(e: Entity): XY[] {
  if (e.kind === "point") return [e.at];
  if (e.kind === "line") return [e.a, e.b];
  const { center, radius, start, sweep } = e.kind === "circle"
    ? { ...e, start: 0, sweep: tau } : arc(e.a, e.through, e.b);
  const n = Math.max(8, Math.min(1024, Math.ceil(Math.abs(sweep) / Math.min(0.07, Math.sqrt(0.4 / radius)))));
  return Array.from({ length: n + 1 }, (_, i) => polar(center, radius, start + sweep * i / n));
}

export function lineLength(e: Extract<Entity, { kind: "line" }>, length: number): Entity {
  if (length <= EPS) throw Error("Length must be positive.");
  return entitySchema.parse({ ...e, b: polar(e.a, length, angle(e.a, e.b)) });
}
export type Draft = { steps: Sketch[]; index: number };
export const active = (draft: Draft) => draft.steps[draft.index];
export function record(draft: Draft, next: Sketch): Draft {
  const valid = sketchSchema.parse(next);
  checkSolution(valid.entities, valid.constraints);
  const steps = [...draft.steps.slice(0, draft.index + 1), valid].slice(-80);
  return { steps, index: steps.length - 1 };
}
export function travel(draft: Draft, delta: number): Draft {
  return { ...draft, index: Math.min(draft.steps.length - 1, Math.max(0, draft.index + delta)) };
}
