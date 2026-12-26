import type { OcctKernel } from "occt-wasm";
import { Geometry } from "../lib/geometry";
import { adapter, type Timings } from "../lib/kernel";
import { latestState, type Finish } from "../lib/features";
import { finishingEdge } from "../lib/references";
import { putFinish, type Project } from "../lib/model";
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
