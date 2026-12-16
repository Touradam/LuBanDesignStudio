import { draw } from "../lib/drawing";
import type { Entity, XY } from "../lib/sketch";

export const circle = (id: string, center: XY, radius: number): Entity =>
  ({ kind: "circle", id, center, radius, construction: false });
export function plate(holes = 0): Entity[] {
  let id = 0;
  const edges = draw("rectangle", [[0, 0], [100, 60]], false, () => `e${id++}`);
  if (holes === 1) return [...edges, circle("hole", [50, 30], 15)];
  return [...edges, ...Array.from({ length: holes }, (_, i) =>
    circle(`h${i}`, [10 + (i % 5) * 20, 6 + Math.floor(i / 5) * 12], 4))];
}
export const cap: Entity[] = [
  { kind: "arc", a: [10, 0], through: [0, 10], b: [-10, 0], construction: false, id: "arc" },
  { kind: "line", a: [10, 0], b: [-10, 0], construction: false, id: "base" },
];
export function polygon(points: XY[]): Entity[] {
  return points.map((a, i) => ({ kind: "line", a, b: points[(i + 1) % points.length], id: `p${i}`, construction: false }));
}
