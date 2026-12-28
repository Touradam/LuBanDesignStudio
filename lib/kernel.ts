import { OcctKernel, type BoundingBox, type ShapeHandle, type TessellateOptions } from "occt-wasm";
import { extractTopology, type Topology } from "./topology";
import { evolveFaces, finishRoles, primitiveRole, primitiveRoles, sweepRoles, transformTool } from "./provenance";
import { finishSolid, type FinishChange, type FinishTiming } from "./finish-kernel";
import { message, shapeSchema, type Shape } from "./model";
import { actionId, booleanResult, combine, preciseBounds, volume, type BodyChange, type Chain, type Change } from "./boolean";
import { stepLimit } from "./features";
import { checkMeasure, vector, withFace } from "./face";
import { Matrix4, Vector3 } from "three";
import { frameOf, vectorIn, world, type Frame, type XYZ } from "./sketch";
import { checkRevolution, type Revolution } from "./revolve";
import { repeatSolid, type PatternChange, type Tool } from "./repetition";
import { shellSolid } from "./shell";
import { pathSweep } from "./path-sweep";
import { loft } from "./loft";
import type { Base, FormRecipe } from "./boolean";
import { checkDrill, cutter, locateDrill } from "./hole";
import { extrusionSchema, sweepVector, throughDistance, throughSchema, type Extrusion, type Prism } from "./extrusion";

export interface Solid {
  topology: Topology;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  volume: number;
  bounds: BoundingBox;
  profileArea?: number;
  changes?: Change[];
  turns?: BodyChange[];
  forms?: BodyChange[];
  patterns?: PatternChange[];
  pairs?: BodyChange[];
  finishes?: FinishChange[];
  finishFaces?: number[];
  toolMesh?: DisplayMesh;
  commonMesh?: DisplayMesh;
  delta?: DisplayMesh;
  original?: DisplayMesh;
  toolCenter?: [number, number, number];
}
export type DisplayMesh = Pick<Solid, "positions" | "normals" | "indices">;
export type Recipe = Base | Chain;
function formSolid(k: OcctKernel, recipe: FormRecipe) {
  return recipe.kind === "Sweep" ? pathSweep(k, recipe) : loft(k, recipe);
}
export interface SolidKernel {
  build(shape: Recipe): Solid;
}
export type Timings = FinishTiming & { boolean: number; tessellation: number; topology: number; transform?: number };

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
  extrusionSchema.parse(prism.parameters);
  return sweep(k, prism, consume);
}

function sweep<T>(k: OcctKernel, prism: Prism,
  consume: (handle: ShapeHandle, area: number, roles: Map<number, string>) => T) {
  const { plane, parameters, region } = prism;
  const { offset, vector } = sweepVector(plane, parameters);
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

function turn<T>(k: OcctKernel, input: Revolution,
  consume: (handle: ShapeHandle, area: number, roles: Map<number, string>) => T) {
  const u = checkRevolution(input);
  const { angle, direction, region } = input;
  const p = new Vector3(...world(input.plane, input.axis[0]));
  const d = new Vector3(...vectorIn(input.plane, [...u, 0]));
  let plane = frameOf(input.plane);
  if (direction === "reverse") d.negate();
  if (direction === "symmetric") {
    const rotate = (v: Vector3) => v.applyAxisAngle(d, -angle / 2);
    const basis = (v: XYZ) => rotate(new Vector3(...v)).toArray();
    plane = { origin: rotate(new Vector3(...plane.origin).sub(p)).add(p).toArray(),
      u: basis(plane.u), v: basis(plane.v), normal: basis(plane.normal) } satisfies Frame;
  }
  return withFace(k, plane, region, 0, (face, area) => {
    const bound = 2147483647;
    const axis = { point: vector(p.toArray()), direction: vector(d.toArray()) };
    const h = k.revolveWithHistory(face, axis, angle, k.subShapeHashes(face, "face", bound), bound);
    const c = k.getSurfaceCenterOfMass(face);
    const radius = new Vector3(c.x, c.y, c.z).sub(p).cross(d).length();
    checkMeasure(volume(k, h.result), area * radius * angle, "revolution volume");
    return consume(h.result, area, sweepRoles(k, face, { region, plane }, 0, h));
  });
}

export function readSolid(k: OcctKernel, handle: ShapeHandle, profileArea?: number, depth?: number,
  settings: TessellateOptions = { linearDeflection: 0.06, angularDeflection: 0.22 }, timing?: Timings): Solid {
  if (!k.isValid(handle) || k.getSubShapes(handle, "solid").length !== 1)
    throw Error("Operation did not produce one valid solid.");
  const volume = k.getVolume(handle);
  if (!Number.isFinite(volume) || volume <= 0) throw Error("Invalid solid volume.");
  if (profileArea !== undefined && depth !== undefined) checkMeasure(volume, profileArea * depth, "extrusion volume");
  const bounds = preciseBounds(k, handle);
  const started = timing && performance.now();
  const mesh = k.meshShape(handle, settings);
  if (timing) timing.tessellation += performance.now() - started!;
  const { positions, normals, indices } = mesh;
  if (!indices.length || indices.length % 3 || !positions.length || positions.length % 3 ||
    normals.length !== positions.length || !indices.every(i => i < positions.length / 3) ||
    !positions.every(Number.isFinite) || !normals.every(Number.isFinite))
    throw Error("Invalid display mesh.");
  const extracting = timing && performance.now();
  const topology = extractTopology(k, handle, mesh);
  if (timing) timing.topology += performance.now() - extracting!;
  return { positions, normals, indices, volume, bounds, profileArea, topology };
}

function replay(k: OcctKernel, chain: Chain, settings?: TessellateOptions, timing?: Timings): Solid {
  const roots = [{ id: chain.root ?? "base", base: chain.base }, ...chain.roots ?? []];
  if (!chain.steps.length || chain.steps.length > stepLimit || roots.length > chain.steps.length + 1)
    throw Error("Invalid feature count.");
  type State = { handle: ShapeHandle; value: number; roles: Map<number, string>; changes: Change[];
    pairs: BodyChange[]; turns?: BodyChange[]; forms?: BodyChange[]; patterns?: PatternChange[]; finishes?: FinishChange[]; area?: number };
  const states = new Map<string, State>();
  const generators = new Map<string, Tool & { through?: Prism }>();
  function state(id: string) {
    const value = states.get(id);
    if (!value) throw Error(`Missing or out-of-order input ${id}.`);
    return value;
  }
  const mesh = (h: ShapeHandle): DisplayMesh => {
    const { positions, normals, indices } = k.meshShape(h, settings ?? { linearDeflection: 0.06, angularDeflection: 0.22 });
    return { positions, normals, indices };
  };
  // Walk a flat, deduplicated program once. Continue inside each prism's
  // checkpoint so all earlier states stay alive until the final extraction.
  function evaluate(index: number): Solid {
    const step = chain.steps[index];
    const last = index === chain.steps.length - 1;
    const id = actionId(step);
    if (states.has(id)) throw Error(`Duplicate operation ${id}.`);
    const upstream = state("tool" in step ? step.inputs[0] : step.input ??
      (index ? actionId(chain.steps[index - 1]) : roots[0].id));
    const { handle: stock, value: before, roles } = upstream;
    function finish(next: State, tool?: ShapeHandle, material?: ShapeHandle, common?: ShapeHandle): Solid {
      states.set(id, next);
      if (!last) return evaluate(index + 1);
      const solid = readSolid(k, next.handle, undefined, undefined, settings, timing);
      solid.profileArea = next.area;
      solid.changes = next.changes;
      solid.turns = next.turns;
      solid.forms = next.forms;
      solid.patterns = next.patterns;
      solid.pairs = next.pairs;
      solid.finishes = next.finishes;
      solid.topology.state = step.operation === "copy" ? undefined : "parameters" in step ? step.target : id;
      for (const face of solid.topology.face) face.role = next.roles.get(face.id);
      if (material !== undefined && tool !== undefined) {
        solid.delta = mesh(material);
        solid.original = mesh(stock);
        if ("tool" in step) {
          solid.toolMesh = mesh(tool);
          if (common !== undefined && next.pairs.at(-1)!.overlap > 0 && common !== material) solid.commonMesh = mesh(common);
        } else {
          const { x, y, z } = k.getCenterOfMass(tool);
          solid.toolCenter = [x, y, z];
        }
      }
      return solid;
    }
    try {
      if ("form" in step) {
        const tool = formSolid(k, step.form);
        const { history, change } = booleanResult(k, stock, tool.handle, step.operation, step.target, before);
        const next = evolveFaces(k, history, stock, tool.handle, roles, tool.roles, step.target, `form:${step.target}:`);
        return finish({ ...upstream, handle: history.result, value: change.after, roles: next,
          forms: [...upstream.forms ?? [], change] });
      }
      if ("openings" in step) return finish({ ...upstream, ...shellSolid(k, upstream, step) });
      if ("hole" in step) {
        const drill = locateDrill(k, upstream, step), tool = cutter(k, stock, drill);
        generators.set(id, { ...tool, drill });
        const { history, change } = booleanResult(k, stock, tool.handle, "cut", step.target, before);
        const prefix = `drill:${step.target}:`;
        const next = { handle: history.result, roles: evolveFaces(k, history, stock, tool.handle, roles, tool.roles,
          step.target, prefix) };
        checkDrill(k, next, prefix, drill.hole);
        return finish({ ...upstream, ...next, value: change.after });
      }
      if ("instances" in step) {
        const seed = "generator" in step && step.generator ? generators.get(step.generator) : upstream;
        if (!seed) throw Error("Missing additive or subtractive seed.");
        const replay = (tool: Tool) => {
          const { handle, roles, change } = repeatSolid(k, upstream, tool, step);
          if (step.operation === "copy")
            return finish({ handle, roles, value: change.after, changes: [], pairs: [] });
          return finish({ ...upstream, handle, roles, value: change.after, patterns: [...upstream.patterns ?? [], change] });
        };
        // A transformed Through All cutter must still exit the current stock.
        const prism = "through" in seed ? seed.through : undefined;
        if (prism) {
          const frame = frameOf(prism.plane), bounds = preciseBounds(k, stock);
          let depth = prism.parameters.depth;
          for (const { matrix: m } of step.instances) {
            const transform = new Matrix4().set(m[0],m[1],m[2],m[3], m[4],m[5],m[6],m[7], m[8],m[9],m[10],m[11], 0,0,0,1);
            const origin = new Vector3(...frame.origin).applyMatrix4(transform).toArray();
            const normal = new Vector3(...frame.normal).transformDirection(transform).toArray();
            depth = Math.max(depth, throughDistance({ ...frame, origin, normal }, prism.parameters.direction, bounds));
          }
          if (depth > prism.parameters.depth + 1e-8)
            return sweep(k, { ...prism, parameters: { ...prism.parameters, depth } },
              (handle, _, roles) => replay({ handle, roles }));
        }
        return replay(seed);
      }
      if ("edges" in step) {
        const output = finishSolid(k, stock, roles, step, before, timing);
        const { history, change, indices } = output;
        const next = finishRoles(k, step, output);
        const solid = finish({ ...upstream, handle: history.result, value: change.after, roles: next,
          finishes: [...upstream.finishes ?? [], change] });
        if (last) solid.finishFaces = indices;
        return solid;
      }
      if ("tool" in step) {
        const input = state(step.inputs[1]);
        const transformStart = timing && performance.now();
        const transformed = transformTool(k, input.handle, step.matrix, input.roles, input.value);
        if (timing) timing.transform = (timing.transform ?? 0) + performance.now() - transformStart!;
        const start = timing && performance.now();
        const { history, change, material, intersection } = booleanResult(k, stock, transformed.handle, step.operation,
          step.target, before, last && !!chain.preview);
        if (timing) timing.boolean += performance.now() - start!;
        const next = evolveFaces(k, history, stock, transformed.handle, roles, transformed.roles, step.target,
          `tool:${step.target}:${step.tool}:`);
        return finish({ ...upstream, handle: history.result, value: change.after, roles: next,
          pairs: [...upstream.pairs, change] }, transformed.handle, material, intersection);
      }
      if ("axis" in step) return turn(k, step, (tool, _, swept) => {
        generators.set(id, { handle: tool, roles: swept });
        const start = timing && performance.now();
        const { history, change, material } = booleanResult(k, stock, tool, step.operation,
          step.target, before, last && !!chain.preview);
        if (timing) timing.boolean += performance.now() - start!;
        const next = evolveFaces(k, history, stock, tool, roles, swept, step.target);
        return finish({ ...upstream, handle: history.result, value: change.after, roles: next,
          turns: [...upstream.turns ?? [], change] }, tool, material);
      });
      let parameters: Extrusion;
      if (step.parameters.mode === "through") {
        if (step.operation !== "cut") throw Error("Through All is only available for cuts.");
        const { direction } = throughSchema.parse(step.parameters);
        const bounds = k.getBoundingBox(stock, { precise: true, useTriangulation: false });
        parameters = { direction, mode: "one-sided", depth: throughDistance(step.plane, direction, bounds) };
      } else parameters = extrusionSchema.parse(step.parameters);
      return sweep(k, { ...step, parameters, kind: "Prism" }, (tool, _, swept) => {
        generators.set(id, { handle: tool, roles: swept, ...(step.parameters.mode === "through" && {
          through: { kind: "Prism", parameters, plane: step.plane, region: step.region },
        }) });
        const start = timing && performance.now();
        const { history, change, material } = combine(k, stock, tool, step, before, parameters.depth, last && !!chain.preview);
        if (timing) timing.boolean += performance.now() - start!;
        const next = evolveFaces(k, history, stock, tool, roles, swept, step.target);
        return finish({ ...upstream, handle: history.result, value: change.after, roles: next,
          changes: [...upstream.changes, change] }, tool, material);
      });
    } catch (err) {
      if (!last && states.has(id)) throw err;
      throw Error(`${step.operation[0].toUpperCase()}${step.operation.slice(1)} ${step.target}: ${message(err)}`);
    }
  }
  function buildRoot(index: number): Solid {
    if (index === roots.length) return evaluate(0);
    const { id, base } = roots[index];
    if (states.has(id)) throw Error(`Duplicate input ${id}.`);
    if (base.kind === "Sweep" || base.kind === "Loft") {
      const tool = formSolid(k,base);
      states.set(id,{ ...tool, value:volume(k,tool.handle), changes:[], pairs:[] });
      return buildRoot(index+1);
    }
    if (base.kind === "Revolution") return turn(k, base, (handle, area, roles) => {
      states.set(id, { handle, value: volume(k, handle), area, roles, changes: [], pairs: [] });
      return buildRoot(index + 1);
    });
    if (base.kind === "Prism") return withPrism(k, base, (handle, area, roles) => {
      const value = volume(k, handle);
      checkMeasure(value, area * base.parameters.depth, "base volume");
      states.set(id, { handle, value, area, roles, changes: [], pairs: [] });
      return buildRoot(index + 1);
    });
    const handle = recipe(k, shapeSchema.parse(base));
    const roles = primitiveRoles(k, base, handle);
    states.set(id, { handle, value: volume(k, handle), roles, changes: [], pairs: [] });
    return buildRoot(index + 1);
  }
  const mark = k.checkpoint();
  try { return buildRoot(0); } finally { k.releaseSince(mark); }
}

export function adapter(k: OcctKernel, settings?: TessellateOptions, timing?: Timings): SolidKernel {
  return {
    build(input) {
      if (input.kind === "Chain") return replay(k, input, settings, timing);
      if (input.kind === "Sweep" || input.kind === "Loft") {
        const mark = k.checkpoint();
        try {
          const { handle, roles } = formSolid(k,input);
          const solid = readSolid(k,handle,undefined,undefined,settings,timing);
          for (const f of solid.topology.face) f.role = roles.get(f.id);
          return solid;
        } finally { k.releaseSince(mark); }
      }
      if (input.kind === "Revolution")
        return turn(k, input, (handle, area, roles) => {
          const solid = readSolid(k, handle, area, undefined, settings, timing);
          for (const f of solid.topology.face) f.role = roles.get(f.id);
          return solid;
        });
      if (input.kind === "Prism")
        return withPrism(k, input, (handle, area, roles) => {
          const solid = readSolid(k, handle, area, input.parameters.depth, settings, timing);
          for (const f of solid.topology.face) f.role = roles.get(f.id);
          return solid;
        });
      const shape = shapeSchema.parse(input);
      const mark = k.checkpoint();
      try {
        const solid = readSolid(k, recipe(k, shape), undefined, undefined, settings, timing);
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
