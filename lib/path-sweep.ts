import { SweepMode, type OcctKernel } from "occt-wasm";
import { Vector3 } from "three";
import { volume } from "./boolean";
import { checkMeasure, vector, withFace } from "./face";
import { profiles } from "./profiles";
import { evolveFaces, sweepRoles } from "./provenance";
import { regions, type Edge, type Loop, type Region } from "./regions";
import type { Tool } from "./repetition";
import {
  arc, distance, entitySchema, EPS, frameOf, polar, positive, vectorIn, world,
  type Basis, type Entity, type Frame, type XY,
} from "./sketch";

export type PathSweep = {
  kind: "Sweep"; plane: Basis; region: Region; pathPlane: Basis; path: Entity[];
  reverse: boolean; orientation: "normal" | "aligned";
};
type Segment = Exclude<Edge, { kind: "circle" }>;
const flip = (e: Segment): Segment => ({ ...e, a: e.b, b: e.a });
const joined = (a: XY, b: XY) => distance(a, b) <= 1e-8;

function tangent(e: Segment, p: XY): XY {
  if (e.kind === "line") {
    const d = distance(e.a, e.b);
    return [(e.b[0] - e.a[0]) / d, (e.b[1] - e.a[1]) / d];
  }
  const { center, radius, sweep } = arc(e.a, e.through, e.b);
  const scale = Math.sign(sweep) / radius;
  return [(center[1] - p[1]) * scale, (p[0] - center[0]) * scale];
}

function ordered(path: Entity[], reverse: boolean) {
  if (!path.length || path.length > 500 || new Set(path.map(e => e.id)).size !== path.length)
    throw Error("Select a nonempty sweep path with unique edges.");
  const edges = path.map((e): Segment => {
    entitySchema.parse(e);
    if (e.construction || (e.kind !== "line" && e.kind !== "arc"))
      throw Error("Sweep paths require non-construction lines and arcs.");
    return e;
  });
  const report = profiles(edges);
  if (report.invalid.length || report.closed.length || report.open.length !== 1)
    throw Error(`Use one connected, open, unbranched sweep path without self-intersections. ${report.issues[0] ?? ""}`);

  // Prefer the endpoint drawn as a start. Break mixed-direction ties by
  // entity ID so reordering the sketch array cannot reverse the operation.
  const ends = edges.flatMap(e => [e.a, e.b].filter(p =>
    !edges.some(other => other !== e && (joined(other.a, p) || joined(other.b, p))))
    .map(p => ({ p, id: e.id, last: p === e.b })));
  if (ends.length !== 2) throw Error("Sweep path has a gap. Apply Coincident at each join.");
  ends.sort((a, b) => Number(a.last) - Number(b.last) || (a.id < b.id ? -1 : 1));
  let start = ends[reverse ? 1 : 0].p;
  const chain: Segment[] = [];
  while (edges.length) {
    const index = edges.findIndex(e => joined(e.a, start) || joined(e.b, start));
    if (index < 0) throw Error("Disconnected sweep path.");
    const [edge] = edges.splice(index, 1);
    const next = joined(edge.a, start) ? edge : flip(edge);
    const prev = chain.at(-1);
    if (prev && distance(tangent(prev, prev.b), tangent(next, next.a)) > 1e-8)
      throw Error("Sharp sweep corner. Connect adjacent edges tangentially.");
    chain.push(next);
    start = next.b;
  }
  return chain;
}

function placement(input: PathSweep, first: Segment) {
  const source = frameOf(input.plane);
  const origin = world(input.pathPlane, first.a);
  const normal = new Vector3(...vectorIn(input.pathPlane, [...tangent(first, first.a), 0]));
  const binormal = new Vector3(...frameOf(input.pathPlane).normal);
  const left = binormal.clone().cross(normal);
  let plane: Frame;
  if (input.orientation === "aligned") {
    if (new Vector3(...source.normal).cross(normal).length() > 1e-8)
      throw Error("Aligned sweep profile must be perpendicular to the starting tangent.");
    plane = source;
  } else if (input.orientation === "normal") {
    // Keep sketch X when possible, otherwise preserve sketch Y.
    const u = new Vector3(...source.u).projectOnPlane(normal);
    if (u.length() < EPS) u.crossVectors(new Vector3(...source.v), normal);
    u.normalize();
    const v = normal.clone().cross(u);
    plane = { origin, u: u.toArray(), v: v.toArray(), normal: normal.toArray() };
  } else throw Error("Unknown sweep orientation.");
  return { plane, start: new Vector3(...origin), left, binormal };
}

// Exact extrema along the in-plane normal to the spine. For trimmed circles,
// test the support tangencies only if they lie on the selected arc.
function span(loop: Loop, { plane, start, left }: ReturnType<typeof placement>) {
  const project = (p: XY) => new Vector3(...world(plane, p)).sub(start).dot(left);
  const angle = Math.atan2(left.dot(new Vector3(...plane.v)), left.dot(new Vector3(...plane.u)));
  const limits: number[] = [];
  for (const e of loop.edges) {
    if (e.kind !== "circle") limits.push(project(e.a), project(e.b));
    if (e.kind === "line") continue;
    const c = e.kind === "circle" ? e : arc(e.a, e.through, e.b);
    for (const sign of [-1, 1]) {
      const t = angle + (sign < 0 ? Math.PI : 0);
      if ("sweep" in c && positive((t - c.start) * Math.sign(c.sweep)) > Math.abs(c.sweep)) continue;
      limits.push(project(c.center) + sign * c.radius);
    }
  }
  return [Math.min(...limits), Math.max(...limits)];
}

// With a fixed binormal, the projected swept strip has two analytic offset
// chains and two end cuts. Reject folds and global crossings before OCCT:
// a self-overlapping pipe can pass a BRep validity and signed-volume check.
function strip(path: Segment[], [low, high]: number[]) {
  let length = 0, turn = 0;
  const side = (offset: number) => path.map((e): Segment => {
    const shift = (p: XY): XY => {
      const [x, y] = tangent(e, p);
      return [p[0] - offset * y, p[1] + offset * x];
    };
    const a = shift(e.a), b = shift(e.b);
    if (e.kind === "line") return { ...e, a, b };
    const c = arc(e.a, e.through, e.b);
    const radius = c.radius - Math.sign(c.sweep) * offset;
    if (radius <= EPS) throw Error("Sweep bend radius is too small for the profile. Increase the radius.");
    return { ...e, a, b, through: polar(c.center, radius, c.start + c.sweep / 2) };
  });
  for (const e of path) {
    if (e.kind === "line") length += distance(e.a, e.b);
    else {
      const c = arc(e.a, e.through, e.b);
      length += c.radius * Math.abs(c.sweep);
      turn += c.sweep;
    }
  }
  if (path.some(e => e.kind === "arc")) {
    const a = side(low), b = side(high);
    const cap = (a: XY, b: XY): Segment => ({ kind: "line", a, b, id: "cap", construction: false });
    const boundary = profiles([...a, ...b, cap(a[0].a, b[0].a), cap(a.at(-1)!.b, b.at(-1)!.b)]);
    if (boundary.invalid.length || boundary.closed.length !== 1 || boundary.open.length)
      throw Error("Sweep envelope self-intersects or touches. Increase clearance or reduce the profile.");
  }
  return { length, turn };
}

// The caller owns the checkpoint for every wire, intermediate solid and result.
export function pathSweep(k: OcctKernel, input: PathSweep): Tool {
  const path = ordered(input.path, input.reverse);
  const loops = [input.region.outer, ...input.region.holes];
  const material = regions(loops.flatMap(loop => loop.edges));
  const region = material[0];
  if (material.length !== 1 || region.holes.length !== input.region.holes.length || region.ref !== input.region.ref)
    throw Error("Sweep requires one closed profile with valid boundaries.");
  checkMeasure(region.area, input.region.area, "sweep profile area");
  const pose = placement(input, path[0]);
  const { plane, start, left, binormal } = pose;
  const { length, turn } = strip(path, span(region.outer, pose));
  const centroid = withFace(k, plane, region, 0, face => {
    const c = k.getSurfaceCenterOfMass(face);
    return new Vector3(c.x, c.y, c.z).sub(start);
  });
  if (input.orientation === "aligned" && centroid.length() > EPS)
    throw Error("Aligned sweep profile must be centered at the path start.");

  const wire = (basis: Basis, edges: Edge[]) => {
    const point = (p: XY) => vector(world(basis, p));
    const w = k.makeWire(edges.map(e => {
      if (e.kind === "circle") return k.makeCircleEdge(point(e.center), vector(frameOf(basis).normal), e.radius);
      if (e.kind === "arc") return k.makeArcEdge(point(e.a), point(e.through), point(e.b));
      return k.makeLineEdge(point(e.a), point(e.b));
    }));
    if (!k.isValid(w) || k.subShapeCount(w, "edge") !== edges.length) throw Error("Incomplete sweep wire.");
    return w;
  };
  const spine = wire(input.pathPlane, path), bound = 2147483647;
  checkMeasure(k.getLength(spine), length, "sweep path length");
  const sweep = (loop: Loop): Tool => {
    const profile = wire(plane, loop.edges);
    const history = k.sweepWithHistory(profile, spine, [], bound, { mode: SweepMode.FixedUp, up: vector(binormal.toArray()) });
    const section = { outer: loop, holes: [], area: loop.area, ref: loop.key };
    const roles = sweepRoles(k, profile, { region: section, plane }, 0, history);
    return { handle: history.result, roles };
  };
  let result = sweep(region.outer);
  for (const hole of region.holes) {
    const bore = sweep(hole);
    volume(k, result.handle);
    volume(k, bore.handle);
    const inputs = [result.handle, bore.handle].flatMap(h => Array.from(k.subShapeHashes(h, "face", bound)));
    const cut = k.cutWithHistory(result.handle, bore.handle, inputs, bound);
    const walls = new Map<number, string>();
    for (const [index, role] of bore.roles)
      if (role.startsWith("outer:")) walls.set(index, role.replace("outer:", "inner:"));
    const roles = evolveFaces(k, cut, result.handle, bore.handle, result.roles, walls, "", "");
    result = { handle: cut.result, roles };
  }
  // Off-origin profiles travel a different length on bends (signed turn).
  checkMeasure(volume(k, result.handle), region.area * (length - centroid.dot(left) * turn), "sweep volume");
  const roles = new Set(result.roles.values());
  if (!roles.has("start") || !roles.has("end")) throw Error("Sweep lost its indexed start or end cap.");
  return result;
}
