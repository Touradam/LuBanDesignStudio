import { latestState, type Combine } from "../lib/features";
import { addBody, box, current, putCombine, putExtrusion, putModification, putSketch, zero,
  type Part, type Project, type Vector } from "../lib/model";
import type { Geometry } from "../lib/geometry";
import { captureReference } from "../lib/references";
import { resolveSupport } from "../lib/support";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { circle, polygon } from "./profiles.fixture";

export function part(id: string, shape: Part["shape"], position: Vector = zero, rotation: Vector = zero): Part {
  return { id, name: id, group: "Bodies", visible: true, material: "Copper", shape, position, rotation };
}
export const plate = part("A", box(100, 60, 20));
export const block = part("B", box(40, 40, 20), [50, 0, 0]);
export const assembly = (...parts: Part[]) => parts.reduce(addBody, current(blank()));
export function pair(p: Project, operation: Combine["operation"], body = "A", tool = "B", id = "pair"): Combine {
  return { kind: "combine", body, tool, operation, target: id, name: id, keepTool: false,
    inputs: [latestState(p.features, body), latestState(p.features, tool)] };
}
export function combine(p: Project, operation: Combine["operation"], body = "A", tool = "B", id = "pair") {
  return putCombine(p, pair(p, operation, body, tool, id));
}

export async function sketchOn(engine: Geometry, p: Project, body: string, role: string, id: string, x = 0, radius = 2) {
  const scene = await engine.build(p), t = scene.get(body)!.topology;
  const face = t.face.find(f => f.role === role);
  if (!face) throw Error(`No ${role}: ${t.face.map(f => f.role)}`);
  const ref = captureReference(p, body, t, face);
  const { support } = resolveSupport(p, scene, ref, scene.attachments);
  return putSketch(p, { plane: "UV", id, name: id, support, visible: true, archived: false,
    entities: [circle("disk", [x, 0], radius)], constraints: [] });
}
export function modify(p: Project, body: string, id: string, depth: number, join = false) {
  return putModification(p, { kind: "modify", target: id, name: id, body, operation: join ? "join" : "cut",
    inputs: [`sketch:${p.sketches.at(-1)!.id}`, latestState(p.features, body)], profile: "circle:disk",
    parameters: { mode: "one-sided", direction: join ? "positive" : "negative", depth } });
}

export async function featured(engine: Geometry) {
  const base = assembly(part("B", box(10, 10, 40), [-25, 0, 10]));
  const entities = polygon([[-50, -30], [50, -30], [50, 30], [-50, 30]]);
  const pad = putExtrusion(putSketch(base, { id: "outline", name: "Outline", plane: "XY", entities,
    constraints: [], archived: false, visible: true }), { kind: "extrude", target: "base", output: "A",
    inputs: ["sketch:outline"], profile: regions(entities)[0].ref,
    parameters: { mode: "one-sided", depth: 20, direction: "positive" } }, { ...plate, shape: { kind: "Extrusion" } });
  const boss = modify(await sketchOn(engine, pad, "A", "end", "bossSketch", 0, 10), "A", "boss", 10, true);
  const pocket = modify(await sketchOn(engine, boss, "A", "end", "recessSketch", 25, 5), "A", "pocket", 6);
  const tool = modify(await sketchOn(engine, pocket, "B", "Z+", "toolSketch", 5), "B", "toolPocket", 15);
  return { pad, boss, pocket, tool, result: combine(tool, "subtract") };
}
