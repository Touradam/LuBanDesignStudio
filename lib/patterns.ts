import { Matrix4, Vector3 } from "three";
import { z } from "zod";
import { referenceSchema, type Reference } from "./reference-schema";
import type { Instance } from "./repetition";
import { rows } from "./placement";

export const patternSchema = z.strictObject({
  kind: z.literal("mirror"), plane: z.union([z.enum(["XY", "XZ", "YZ"]), referenceSchema]),
});
export type PatternSpec = z.infer<typeof patternSchema>;
export type Datum = { point: Vector3; direction: Vector3 };
type Resolve = (ref: Reference, kind: "plane" | "line" | "axis") => Datum;
const axes = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] } as const;
const normal = { XY: "Z", XZ: "Y", YZ: "X" } as const;

function about(p: Vector3, linear: Matrix4) {
  return linear.setPosition(p.clone().sub(p.clone().applyMatrix4(linear)));
}

// World-space construction followed by a change into the receiving body's frame.
export function instances(spec: PatternSpec, source = new Matrix4(), output = source,
  resolve: Resolve = () => { throw Error("Reselect the missing pattern reference."); }): Instance[] {
  const inverse = output.clone().invert();
  const instance = (slot: string, transform: Matrix4) => ({
    slot, matrix: rows(inverse.clone().multiply(transform).multiply(source)),
  });
  const { point, direction } = typeof spec.plane === "string"
    ? { point: new Vector3(), direction: new Vector3(...axes[normal[spec.plane]]) } : resolve(spec.plane, "plane");
  const { x, y, z } = direction.clone().normalize();
  const reflection = new Matrix4().set(
    1 - 2*x*x, -2*x*y, -2*x*z, 0,
    -2*y*x, 1 - 2*y*y, -2*y*z, 0,
    -2*z*x, -2*z*y, 1 - 2*z*z, 0,
    0, 0, 0, 1);
  return [instance("1", about(point, reflection))];
}
