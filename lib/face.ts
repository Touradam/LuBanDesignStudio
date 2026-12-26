import type { OcctKernel, ShapeHandle, Vec3 } from "occt-wasm";
import type { Loop, Region } from "./regions";
import { frameOf, world, type Basis, type XY } from "./sketch";

export const vector = ([x, y, z]: number[]): Vec3 => ({ x, y, z });
export function checkMeasure(actual: number, expected: number, label: string) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected) || !(actual > 0 && expected > 0) ||
    Math.abs(actual - expected) > 1e-8 * expected)
    throw Error(`Unexpected ${label}: OCCT returned ${actual}, expected ${expected}. Check geometry and tolerances.`);
}

// All handles are scoped to the callback, including on OCCT or validation failure.
export function withFace<T>(k: OcctKernel, plane: Basis, region: Region, offset: number,
  consume: (face: ShapeHandle, area: number) => T): T {
  const mark = k.checkpoint();
  try {
    const point = (p: XY) => vector(world(plane, p, offset));
    const wire = (loop: Loop) => {
      const result = k.makeWire(loop.edges.map(edge => {
        if (edge.kind === "circle") return k.makeCircleEdge(point(edge.center), vector(frameOf(plane).normal), edge.radius);
        if (edge.kind === "arc") return k.makeArcEdge(point(edge.a), point(edge.through), point(edge.b));
        return k.makeLineEdge(point(edge.a), point(edge.b));
      }));
      if (!k.isValid(result) || k.getSubShapes(result, "edge").length !== loop.edges.length)
        throw Error("Incomplete planar wire. Check endpoint coincidence.");
      return result;
    };
    const outer = k.makeFace(wire(region.outer));
    const holes = region.holes.map(h => k.reverseShape(wire(h)));
    const face = holes.length ? k.addHolesInFace(outer, holes) : outer;
    if (!k.isValid(face) || k.getSubShapes(face, "wire").length !== 1 + holes.length)
      throw Error("Invalid planar face. Check boundary spacing and hole placement.");
    const area = k.getSurfaceArea(face);
    checkMeasure(area, region.area, "profile area");
    return consume(face, area);
  } finally { k.releaseSince(mark); }
}
