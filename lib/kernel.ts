import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { shapeSchema, type Shape } from "./model";

export interface Solid {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  volume: number;
}
export interface SolidKernel {
  build(shape: Shape): Solid;
}

function recipe(k: OcctKernel, shape: Shape): ShapeHandle {
  if (shape.kind === "Sphere") return k.makeSphere(shape.diameter / 2);
  if (shape.kind === "Cylinder") {
    const body = k.makeCylinder(shape.diameter / 2, shape.height);
    const ring = shape.bore ? k.cut(body,
      k.translate(k.makeCylinder(shape.bore / 2, shape.height + 2), 0, 0, -1)) : body;
    return k.translate(ring, 0, 0, -shape.height / 2);
  }
  const { width: w, depth: d, height: h, fillet, slots } = shape;
  let body = k.makeBox(w, d, h);
  if (fillet) body = k.fillet(body, k.getSubShapes(body, "edge"), fillet);
  if (shape.rim) {
    const { rim, floor } = shape;
    const bottom = floor || -1;
    const cutter = k.makeBox(w - rim * 2, d - rim * 2, h - bottom + 1);
    body = k.cut(body, k.translate(cutter, rim, rim, bottom));
  }
  if (slots) {
    const pitch = w * 0.58 / slots;
    const gap = Math.min(pitch * 0.45, d * 0.14);
    const length = d * 0.48;
    // Extend both ends beyond the stock to avoid coincident cutter faces.
    const tool = k.makeBox(gap, length, h + gap * 2);
    const rounded = k.fillet(tool, k.getSubShapes(tool, "edge"), gap * 0.47);
    for (let i = 0; i < slots; i++) {
      const x = (w - gap) / 2 + (i - (slots - 1) / 2) * pitch;
      body = k.cut(body, k.translate(rounded, x, (d - length) / 2, -gap));
    }
  }
  return k.translate(body, -w / 2, -d / 2, -h / 2);
}

export function adapter(k: OcctKernel): SolidKernel {
  return {
    build(input) {
      const shape = shapeSchema.parse(input);
      const mark = k.checkpoint();
      try {
        const handle = recipe(k, shape);
        if (!k.isValid(handle) || k.getSubShapes(handle, "solid").length !== 1)
          throw Error("Operation did not produce one valid solid.");
        const volume = k.getVolume(handle);
        if (!Number.isFinite(volume) || volume <= 0) throw Error("Invalid solid volume.");
        const { positions, normals, indices } = k.tessellate(handle, {
          linearDeflection: 0.06, angularDeflection: 0.22,
        });
        if (!indices.length || !positions.every(Number.isFinite) || !normals.every(Number.isFinite))
          throw Error("Invalid display mesh.");
        return { positions, normals, indices, volume };
      } finally {
        k.releaseSince(mark);
      }
    },
  };
}

export async function createKernel(): Promise<SolidKernel> {
  return adapter(await OcctKernel.init());
}
