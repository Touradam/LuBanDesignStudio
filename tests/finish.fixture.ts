import type { OcctKernel } from "occt-wasm";
import { Geometry } from "../lib/geometry";
import { adapter, type Timings } from "../lib/kernel";
import { latestState, type Finish } from "../lib/features";
import { finishingEdge } from "../lib/references";
import { addBody, commit, cylinder, putFinish, putModification, putSketch, type Project } from "../lib/model";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import { solve } from "../lib/solver";
import { combine, featured, part, sketchOn } from "./combine.fixture";
import { regions } from "../lib/regions";
import type { Edge, Topology } from "../lib/topology";

export function evaluator(k: OcctKernel, timing?: Timings, builds: string[] = []) {
  return new Geometry({ analyze: async entities => regions(entities), dispose() {},
    build: async jobs => jobs.map(j => {
      builds.push(j.name);
      return adapter(k, undefined, timing).build(j.recipe);
    }) });
}
export function finish(p: Project, id: string) {
  const f = p.features.find(f => f.kind === "finish" && f.target === id);
  if (f?.kind !== "finish") throw Error(`Missing ${id}`);
  return f;
}
export async function apply(engine: Geometry, p: Project, operation: Finish["operation"], size: number,
  select: (t: Topology) => Edge[], id: string = operation, body = "A") {
  const t = (await engine.build(p)).get(body)!.topology;
  const edges = select(t).map(e => finishingEdge(p, body, t, e));
  return putFinish(p, { kind: "finish", operation, target: id, name: id, body, edges, size, propagation: "tangent",
    inputs: [latestState(p.features, body)] });
}
export function byRoles(...names: string[]) {
  return (t: Topology) => t.edge.filter(e => names.every(n => e.faces.some(i => t.face[i].role === n)));
}

export function driveWidth(p: Project, value: number) {
  const s = p.sketches.find(s => s.id === "outline")!;
  const constraints = [...automatic("rectangle", s.entities, [-50, -30]),
    { version: 1, id: "anchor", type: "fixed", refs: [{ entity: "p0", anchor: "a" }], target: [-50, -30] },
    { version: 1, id: "width", type: "length", refs: [{ entity: "p0" }], value, label: [0, -40] },
    { version: 1, id: "depth", type: "length", refs: [{ entity: "p1" }], value: 60, label: [60, 0] },
  ] satisfies typeof s.constraints;
  const rules = s.constraints.length ? s.constraints.map(c => c.id === "width" ? { ...c, value } : c) : constraints;
  return putSketch(p, { ...s, constraints: rules, entities: solve(s.entities, rules).entities });
}

export const mixedVolume = (w: number, r = 5) => w * (1200 - r ** 2 * (1 - Math.PI / 4) - 2) + 700 * Math.PI - 2000;
export async function mixed(engine: Geometry) {
  const { boss } = await featured(engine);
  const solid = driveWidth(boss, 100);
  const sketch = await sketchOn(engine, solid, "A", "op:boss:end", "bore");
  const hole = putModification(sketch, { kind: "modify", target: "drill", body: "A", name: "Through bore",
    operation: "cut", parameters: { mode: "through", direction: "negative" }, profile: "circle:disk",
    inputs: ["sketch:bore", "modify:boss"] });
  const notch = combine(hole, "subtract");
  const round = await apply(engine, notch, "fillet", 5, byRoles("end", "outer:line:p0"));
  const lead = await apply(engine, round, "chamfer", 2, byRoles("start", "outer:line:p2"));
  const result = combine(addBody(lead, part("C", cylinder(6, 50), [25, 0, 10])), "subtract", "A", "C", "mount");
  return Object.entries({ solid, hole, notch, round, lead, result }).reduce((d, [label, p]) => commit(d, label, p), blank());
}
