import { Box3, Euler, MathUtils, Matrix4, Vector3 } from "three";
import type { Solid } from "./kernel";
import type { Part, Vector } from "./model";
import type { Frame } from "./sketch";

export function extents({ bounds: b }: Solid): Vector {
  return [b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin];
}

export function placement(part: Part) {
  const rotation = part.rotation.map(MathUtils.degToRad) as Vector;
  return new Matrix4().makeRotationFromEuler(new Euler(...rotation)).setPosition(...part.position);
}

export function checkedFrame(frame: Frame): Frame {
  const { origin, u, v, normal } = frame;
  const [x, y, n] = [u, v, normal].map(a => new Vector3(...a));
  if (![...origin, ...u, ...v, ...normal].every(Number.isFinite) ||
    Math.max(...[x, y, n].map(a => Math.abs(a.length() - 1)), Math.abs(x.dot(y)),
      Math.abs(x.dot(n)), Math.abs(y.dot(n)), x.cross(y).distanceTo(n)) > 1e-10)
    throw Error("Invalid right-handed sketch frame.");
  return frame;
}

export function placedFrame(part: Part, frame: Frame): Frame {
  return transformFrame(placement(part), frame);
}
export function bodyFrame(part: Part, frame: Frame): Frame {
  return transformFrame(placement(part).invert(), frame);
}
function transformFrame(m: Matrix4, frame: Frame): Frame {
  const axis = (v: Vector) => new Vector3(...v).transformDirection(m).toArray();
  return checkedFrame({ origin: new Vector3(...frame.origin).applyMatrix4(m).toArray(),
    u: axis(frame.u), v: axis(frame.v), normal: axis(frame.normal) });
}

// Conservative assembly frame for fitting and duplication, never a mass property.
export function placedBounds(part: Part, { bounds: b }: Solid) {
  return new Box3(new Vector3(b.xmin, b.ymin, b.zmin), new Vector3(b.xmax, b.ymax, b.zmax)).applyMatrix4(placement(part));
}
