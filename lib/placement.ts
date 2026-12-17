import { Box3, Euler, MathUtils, Matrix4, Vector3 } from "three";
import type { Solid } from "./kernel";
import type { Part, Vector } from "./model";

export function extents({ bounds: b }: Solid): Vector {
  return [b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin];
}

export function placement(part: Part) {
  const rotation = part.rotation.map(MathUtils.degToRad) as Vector;
  return new Matrix4().makeRotationFromEuler(new Euler(...rotation)).setPosition(...part.position);
}

// Conservative assembly frame for fitting and duplication, never a mass property.
export function placedBounds(part: Part, { bounds: b }: Solid) {
  return new Box3(new Vector3(b.xmin, b.ymin, b.zmin), new Vector3(b.xmax, b.ymax, b.zmax)).applyMatrix4(placement(part));
}
