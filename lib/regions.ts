import { z } from "zod";
import { profiles } from "./profiles";
import { arc, cross, distance, entitySchema, EPS, polar, positive, subtract, type Entity, type XY } from "./sketch";

export type Edge = Exclude<Entity, { kind: "point" }>;
type Segment = Exclude<Edge, { kind: "circle" }>;
export type Loop = { edges: Edge[]; area: number; key: string };
export type Region = { outer: Loop; holes: Loop[]; area: number; ref: string };
const joinTolerance = 1e-8;
const flip = (e: Segment): Segment => ({ ...e, a: e.b, b: e.a });
const start = (e: Edge): XY => e.kind === "circle" ? [e.center[0] + e.radius, e.center[1]] : e.a;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// Green's theorem: chord shoelace plus the signed circular segment.
export function signedArea(edges: Edge[]) {
  const origin = start(edges[0]);
  let area = 0;
  for (const e of edges) {
    if (e.kind === "circle") return Math.PI * e.radius ** 2;
    area += cross(subtract(e.a, origin), subtract(e.b, origin)) / 2;
    if (e.kind === "arc") {
      const { sweep: t, radius } = arc(e.a, e.through, e.b);
      const segment = Math.abs(t) < 0.001 ? t ** 3 * (1 / 6 - t * t / 120) : t - Math.sin(t);
      area += radius ** 2 * segment / 2;
    }
  }
  return area;
}

function ordered(group: Edge[]): Loop {
  group.sort((a, b) => compare(a.id, b.id));
  const [seed, ...rest] = group;
  let edges: Edge[];
  if (seed.kind === "circle") edges = [seed];
  else {
    const chain = [seed];
    let end = seed.b;
    while (rest.length) {
      const candidates = rest.filter((e): e is Segment => e.kind !== "circle" &&
        Math.min(distance(e.a, end), distance(e.b, end)) <= joinTolerance);
      if (candidates.length !== 1) throw Error(`Gap or ambiguous join after ${chain.at(-1)!.id}. Apply Coincident.`);
      const next = candidates[0];
      rest.splice(rest.indexOf(next), 1);
      const edge = distance(next.a, end) <= joinTolerance ? next : flip(next);
      chain.push(edge);
      end = edge.b;
    }
    if (distance(seed.a, end) > joinTolerance) throw Error("Boundary gap. Apply Coincident at the closing vertex.");
    edges = signedArea(chain) < 0 ? [flip(seed), ...chain.slice(1).reverse().map(flip)] : chain;
  }
  const area = signedArea(edges);
  if (!Number.isFinite(area) || area <= EPS ** 2) throw Error("Zero or indeterminate profile area.");
  // IDs exclude punctuation. Keep cyclic adjacency, not the original pick direction.
  return { edges, area, key: edges.map(e => `${e.kind}:${e.id}`).join(",") };
}

// Horizontal ray parity. Split arcs at vertical extrema, then each piece
// has at most one crossing. Half-open Y ranges count shared vertices once.
export function inside(loop: Loop, [x, y]: XY) {
  let odd = false;
  for (const edge of loop.edges) {
    if (edge.kind === "circle") return distance([x, y], edge.center) < edge.radius;
    const { a, b } = edge;
    if (edge.kind === "line") {
      if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) odd = !odd;
      continue;
    }
    const { center, start, radius, sweep } = arc(a, edge.through, b);
    const cuts = [Math.PI / 2, -Math.PI / 2].map(t => positive((t - start) * Math.sign(sweep)) / Math.abs(sweep))
      .filter(t => t > 1e-13 && t < 1 - 1e-13).sort((u, v) => u - v);
    let last = 0, from = a;
    for (const t of [...cuts, 1]) {
      const to = t === 1 ? b : polar(center, radius, start + t * sweep);
      if ((from[1] > y) !== (to[1] > y)) {
        const side = Math.sign(Math.cos(start + (t + last) * sweep / 2));
        const dy = Math.abs(y - center[1]);
        if (x < center[0] + side * Math.sqrt(Math.max(0, (radius - dy) * (radius + dy)))) odd = !odd;
      }
      last = t; from = to;
    }
  }
  return odd;
}
export const regionAt = (regions: Region[], p: XY) =>
  regions.find(r => inside(r.outer, p) && !r.holes.some(h => inside(h, p)));

export function regions(input: Entity[]): Region[] {
  const entities = z.array(entitySchema).max(500).parse(input);
  const edges = new Map(entities.filter((e): e is Edge => !e.construction && e.kind !== "point").map(e => [e.id, e]));
  if (new Set(entities.map(e => e.id)).size !== entities.length) throw Error("Duplicate entity ID.");
  const report = profiles([...edges.values()].sort((a, b) => compare(a.id, b.id)));
  if (report.issues.length) throw Error(`${report.issues.join(". ")} Repair the sketch or mark unused edges as construction.`);
  if (!report.closed.length) throw Error("Draw a closed, non-construction boundary first.");
  const loops = report.closed.map(ids => ordered(ids.map(id => edges.get(id)!))).sort((a, b) => compare(a.key, b.key));
  const parents = new Map<Loop, Loop>();
  for (const loop of loops) {
    const probe = start(loop.edges[0]);
    const containers = loops.filter(other => other !== loop && inside(other, probe)).sort((a, b) => a.area - b.area);
    if (containers.length) {
      if (containers[0].area <= loop.area) throw Error("Ambiguous containment. Check touching boundaries.");
      parents.set(loop, containers[0]);
    }
  }
  const material: Region[] = [];
  for (const outer of loops) {
    let depth = 0;
    for (let p = parents.get(outer); p; p = parents.get(p)) depth++;
    if (depth % 2) continue;
    const holes = loops.filter(loop => parents.get(loop) === outer);
    const area = outer.area - holes.reduce((sum, h) => sum + h.area, 0);
    if (!(area > EPS ** 2)) throw Error("No positive material area remains.");
    material.push({ outer, holes, area, ref: [outer, ...holes].map(loop => loop.key).join("|") });
  }
  return material;
}

export function resolveRegion(items: Region[], ref: string) {
  const region = items.find(item => item.ref === ref);
  if (!region) throw Error("The selected boundary or its holes changed. Restore the original edges or explicitly reselect the region.");
  return region;
}
