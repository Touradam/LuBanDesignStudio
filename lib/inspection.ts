import { MathUtils, Vector3 } from "three";
import type { Part, Vector } from "./model";
import type { Element } from "./topology";
import { placement } from "./placement";

export type Item = { part: Part; element: Element };
export function coordinates(part: Part, v: Vector, direction = false) {
  const p = new Vector3(...v);
  return (direction ? p.transformDirection(placement(part)) : p.applyMatrix4(placement(part))).toArray();
}

function axis({ part, element: e }: Item) {
  if (e.kind === "face" && e.type === "plane" && e.normal)
    return new Vector3(...e.normal).transformDirection(placement(part));
  if (e.kind === "edge" && e.type === "line" && e.start && e.end && e.length > 0)
    return new Vector3(...e.end).sub(new Vector3(...e.start)).transformDirection(placement(part));
}

export function measure(a: Item, b: Item) {
  if (a.element.kind === "vertex" && b.element.kind === "vertex") {
    const from = new Vector3(...coordinates(a.part, a.element.point));
    return { kind: "distance", value: from.distanceTo(new Vector3(...coordinates(b.part, b.element.point))) } as const;
  }
  if (a.element.kind !== b.element.kind) return;
  const x = axis(a), y = axis(b);
  if (!x || !y) return;
  // Unoriented supporting lines or planes: reversing one axis changes nothing.
  return { kind: "angle", value: MathUtils.radToDeg(Math.atan2(x.clone().cross(y).length(), Math.abs(x.dot(y)))) } as const;
}

export function quantity(value: number, unit: "mm" | "in", power: 1 | 2 = 1) {
  const display = value / (unit === "mm" ? 1 : 25.4) ** power;
  return `${display.toLocaleString("en", { maximumSignificantDigits: 9 })} ${unit}${power === 2 ? "²" : ""}`;
}
