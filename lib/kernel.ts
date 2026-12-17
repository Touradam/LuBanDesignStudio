import { OcctKernel, type BoundingBox, type ShapeHandle, type TessellateOptions } from "occt-wasm";
import { extractTopology, type Topology } from "./topology";
import { primitiveRole, sweepRoles } from "./provenance";
import { shapeSchema, type Shape } from "./model";
import { checkMeasure, withFace } from "./face";
import { extent, type Prism } from "./extrusion";

export interface Solid {
  topology: Topology;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  volume: number;
  bounds: BoundingBox;
  profileArea?: number;
}
export type Recipe = Shape | Prism;
export interface SolidKernel {
  build(shape: Recipe): Solid;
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

export function withPrism<T>(k: OcctKernel, prism: Prism,
  consume: (handle: ShapeHandle, area: number, roles: Map<number, string>) => T) {
  const { plane, parameters, region } = prism;
  const { offset, vector } = extent(plane, parameters);
  return withFace(k, plane, region, offset, (face, area) => {
    const bound = 2147483647;
    const history = k.extrudeWithHistory(face, ...vector, k.subShapeHashes(face, "face", bound), bound);
    const handle = history.result;
    const sides = [region.outer, ...region.holes].reduce((sum, loop) => sum + loop.edges.length, 0);
    if (k.getSubShapes(handle, "face").length !== sides + 2)
      throw Error("Extrusion lost a boundary wall or end cap.");
    return consume(handle, area, sweepRoles(k, face, prism, offset, history));
  });
}

export function readSolid(k: OcctKernel, handle: ShapeHandle, profileArea?: number, depth?: number,
  settings: TessellateOptions = { linearDeflection: 0.06, angularDeflection: 0.22 }): Solid {
  if (!k.isValid(handle) || k.getSubShapes(handle, "solid").length !== 1)
    throw Error("Operation did not produce one valid solid.");
  const volume = k.getVolume(handle);
  if (!Number.isFinite(volume) || volume <= 0) throw Error("Invalid solid volume.");
  if (profileArea !== undefined && depth !== undefined) checkMeasure(volume, profileArea * depth, "extrusion volume");
  const bounds = k.getBoundingBox(handle, { precise: true, useTriangulation: false });
  if (!Object.values(bounds).every(Number.isFinite) || bounds.xmax <= bounds.xmin ||
    bounds.ymax <= bounds.ymin || bounds.zmax <= bounds.zmin) throw Error("Invalid solid bounds.");
  const mesh = k.meshShape(handle, settings);
  const { positions, normals, indices } = mesh;
  if (!indices.length || indices.length % 3 || !positions.length || positions.length % 3 ||
    normals.length !== positions.length || !indices.every(i => i < positions.length / 3) ||
    !positions.every(Number.isFinite) || !normals.every(Number.isFinite))
    throw Error("Invalid display mesh.");
  return { positions, normals, indices, volume, bounds, profileArea, topology: extractTopology(k, handle, mesh) };
}

export function adapter(k: OcctKernel, settings?: TessellateOptions): SolidKernel {
  return {
    build(input) {
      if (input.kind === "Prism")
        return withPrism(k, input, (handle, area, roles) => {
          const solid = readSolid(k, handle, area, input.parameters.depth, settings);
          for (const f of solid.topology.face) f.role = roles.get(f.id);
          return solid;
        });
      const shape = shapeSchema.parse(input);
      const mark = k.checkpoint();
      try {
        const solid = readSolid(k, recipe(k, shape), undefined, undefined, settings);
        for (const f of solid.topology.face) f.role = primitiveRole(shape, f);
        return solid;
      } finally {
        k.releaseSince(mark);
      }
    },
  };
}

export async function createKernel(): Promise<SolidKernel> {
  return adapter(await OcctKernel.init());
}
