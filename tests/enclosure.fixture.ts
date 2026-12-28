import assert from "node:assert/strict";
import type { Constraint } from "../lib/constraint-schema";
import { latestState } from "../lib/features";
import type { Geometry } from "../lib/geometry";
import { commit, current, putExtrusion, putFinish, putModification, putSketch, zero, type Project } from "../lib/model";
import { captureReference } from "../lib/references";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import type { Entity, XY } from "../lib/sketch";
import { solve } from "../lib/solver";
import { resolveSupport } from "../lib/support";
import { apply, byRoles, finish } from "./finish.fixture";
import { circle, polygon } from "./profiles.fixture";

export const product = "Lu Ban Electronic Enclosure V1";
export const centers: XY[] = [[-46, -26], [46, -26], [46, 26], [-46, 26]];

export function drive(p: Project, sketch: string, dimension: string, value: number) {
  const s = p.sketches.find(s => s.id === sketch)!;
  assert.ok(s.constraints.some(c => c.id === dimension && "value" in c));
  const rules = s.constraints.map(c => c.id === dimension ? { ...c, value } : c);
  return putSketch(p, { ...s, ...constrained(s.entities, rules) });
}

export function height(p: Project, body: string, depth: number) {
  const f = p.features.find(f => f.kind === "extrude" && f.output === body);
  assert.ok(f?.kind === "extrude");
  return putExtrusion(p, { ...f, parameters: { ...f.parameters, depth } }, p.parts.find(b => b.id === body)!);
}

function constrained(entities: Entity[], constraints: Constraint[]) {
  const solved = solve(entities, constraints);
  assert.equal(solved.dof, 0);
  return { entities: solved.entities, constraints };
}

export function disk(target: XY, diameter: number) {
  return constrained([circle("disk", target, diameter / 2)], [
    { version: 1, id: "center", type: "fixed", refs: [{ entity: "disk", anchor: "center" }], target },
    { version: 1, id: "diameter", type: "diameter", refs: [{ entity: "disk" }], value: diameter,
      label: [target[0] + 9, target[1] + 7] },
  ]);
}

export function rectangle(w: number, h: number, center: XY = [0, 0]) {
  const [x, y] = center, a = w / 2, b = h / 2;
  const edges = polygon([[x - a, y - b], [x + a, y - b], [x + a, y + b], [x - a, y + b]]);
  return constrained(edges, [
    ...automatic("center", edges, center),
    { version: 1, id: "width", type: "length", refs: [{ entity: "p0" }], value: w, label: [x, y - b - 7] },
    { version: 1, id: "depth", type: "length", refs: [{ entity: "p1" }], value: h, label: [x + a + 7, y] },
  ]);
}

// One revision per solid operation. Bind each support against the real
// preceding B-rep, never an index in the finished display.
export class Enclosure {
  doc = blank(product);
  constructor(readonly engine: Geometry) {}
  get project() { return current(this.doc); }

  private async profile(id: string, name: string, drawing: ReturnType<typeof constrained>, body: string, role?: string) {
    const data = { id, name, visible: true, archived: false, ...drawing };
    if (!role) return putSketch(this.project, { ...data, plane: "XY" });
    const scene = await this.engine.build(this.project);
    const t = scene.get(body)!.topology;
    const matches = t.face.filter(f => f.role === role);
    assert.equal(matches.length, 1, `${name} requires one ${role} on ${body}`);
    const ref = captureReference(this.project, body, t, matches[0]);
    const { support } = resolveSupport(this.project, scene, ref, scene.attachments);
    return putSketch(this.project, { ...data, plane: "UV", support });
  }

  protected async plate(body: "base" | "lid", depth: number, role?: string) {
    const drawing = rectangle(120, 80);
    const name = `Enclosure ${body}`;
    const p = await this.profile(`${body}Plan`, `${name} outline`, drawing, "base", role);
    this.doc = commit(this.doc, name, putExtrusion(p, {
      kind: "extrude", target: `${body}Pad`, output: body, inputs: [`sketch:${body}Plan`],
      profile: regions(drawing.entities)[0].ref, parameters: { mode: "one-sided", depth, direction: "positive" },
    }, { id: body, name, visible: true, group: "Housing", material: body === "base" ? "ABS" : "Graphite",
      position: zero, rotation: zero, shape: { kind: "Extrusion" } }));
  }

  protected async modify(id: string, name: string, role: string, drawing: ReturnType<typeof constrained>,
    depth: number | "through" | { join: number }, body = "base") {
    const p = await this.profile(`${id}Plan`, `${name} profile`, drawing, body, role);
    const inputs: [string, string] = [`sketch:${id}Plan`, latestState(p.features, body)];
    const step = { kind: "modify" as const, body, target: id, name, inputs, profile: regions(drawing.entities)[0].ref };
    this.doc = commit(this.doc, name, putModification(p, typeof depth === "object"
      ? { ...step, operation: "join", parameters: { mode: "one-sided", depth: depth.join, direction: "positive" } }
      : { ...step, operation: "cut", parameters: depth === "through" ? { mode: "through", direction: "negative" }
        : { mode: "one-sided", depth, direction: "negative" } }));
  }

  async base() {
    await this.plate("base", 32);
    await this.modify("cavity", "Electronics cavity", "end", rectangle(114, 74), 29);
  }

  async mounts() {
    for (const [i, xy] of centers.entries())
      await this.modify(`boss${i + 1}`, `PCB boss ${i + 1}`, "op:cavity:end", disk(xy, 8), { join: 8 });
    for (const [i, xy] of centers.entries())
      await this.modify(`bore${i + 1}`, `Blind hole ${i + 1}`, `op:boss${i + 1}:end`, disk(xy, 3), 6);
  }

  async connector() {
    // The front generating line points along X, so U=X, V=Z, +N=-Y.
    await this.modify("port", "Connector clearance", "outer:line:p0", rectangle(10, 4, [0, 16]), 4);
  }

  private async edges(body: string, id: string, name: string, size: number, pairs: string[][]) {
    const p = await apply(this.engine, this.project, id === "lead" ? "chamfer" : "fillet", size, t =>
      pairs.map(pair => {
        const matches = byRoles(...pair)(t);
        assert.equal(matches.length, 1, `${name}: ${pair.join(" / ")}`);
        return matches[0];
      }), id, body);
    this.doc = commit(this.doc, name, putFinish(p, { ...finish(p, id), name }));
  }

  protected corners(body: string, internal = false) {
    const wall = (i: number) => `${internal ? "op:cavity:" : ""}outer:line:p${i}`;
    return this.edges(body, internal ? "inner" : `${body}Round`, internal ? "Cavity corners" : `Round ${body} corners`,
      internal ? 2 : 5, [0, 1, 2, 3].map(i => [wall(i), wall((i + 1) % 4)]));
  }

  async finishes() {
    await this.corners("base");
    await this.corners("base", true);
    await this.edges("base", "lead", "Hole lead-ins", 0.5,
      [1, 2, 3, 4].map(i => [`op:boss${i}:end`, `op:bore${i}:outer:circle:disk`]));
  }

  async lid() {
    await this.plate("lid", 3, "end");
    await this.corners("lid");
    for (const [i, y] of [-15, -9, -3, 3, 9, 15].entries())
      await this.modify(`vent${i + 1}`, `Lid vent ${i + 1}`, "end", rectangle(30, 2, [0, y]), "through", "lid");
  }

  static async build(engine: Geometry) {
    const model = new Enclosure(engine);
    await model.base();
    await model.mounts();
    await model.connector();
    await model.finishes();
    await model.lid();
    await engine.build(model.project);
    return model;
  }
}
