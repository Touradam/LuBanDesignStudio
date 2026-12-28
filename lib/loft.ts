import type { EvolutionData, OcctKernel, ShapeHandle } from "occt-wasm";
import { Quaternion, Vector3 } from "three";
import { volume } from "./boolean";
import { checkMeasure } from "./face";
import { checkedFrame } from "./placement";
import { signedArea, type Region } from "./regions";
import type { Tool } from "./repetition";
import { cross, distance, EPS, frameOf, subtract, world, type Basis } from "./sketch";

export type Loft = {
  kind: "Loft";
  sections: { plane: Basis; region: Region; seam: number }[];
  ruled: boolean;
};

function profile({ plane, region, seam }: Loft["sections"][number]) {
  const frame = checkedFrame(frameOf(plane)), normal = new Vector3(...frame.normal);
  const { edges } = region.outer;
  if (region.holes.length || !edges.length)
    throw Error("Loft needs one closed boundary per section. Cut a second loft for a hollow body.");
  if (!Number.isInteger(seam) || seam < 0 || seam >= edges.length)
    throw Error("Invalid loft seam index. Use 0 for automatic alignment.");
  const circle = edges.length === 1 && edges[0].kind === "circle" ? edges[0] : undefined;
  if (circle) {
    if (!(circle.radius > EPS && circle.center.every(Number.isFinite))) throw Error("Invalid loft circle.");
    checkMeasure(Math.PI * circle.radius ** 2, region.area, "loft circle area");
    return { normal, center: new Vector3(...world(frame, circle.center)), radius: circle.radius,
      rays: [], ids: [circle.id], seam };
  }
  const lines = edges.filter(e => e.kind === "line");
  if (lines.length !== edges.length || lines.length < 3)
    throw Error("Loft supports circles and convex, straight-sided polygons.");
  // Every other vertex must be strictly left of each directed edge. Unlike
  // checking consecutive turns alone, this also excludes star crossings.
  const rays = lines.map(({ a, b }, i) => {
    const next = (i + 1) % lines.length, length = distance(a, b);
    if (!(length > EPS && distance(b, lines[next].a) <= 1e-8))
      throw Error("Open or degenerate loft section.");
    if (lines.some((p, j) => j !== i && j !== next && cross(subtract(b, a), subtract(p.a, a)) <= EPS * length))
      throw Error("Self-intersecting or non-convex loft section. Use a simple convex polygon.");
    return new Vector3(...world(frame, a));
  });
  checkMeasure(signedArea(edges), region.area, "loft polygon area");
  const center = rays.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(rays.length);
  return { normal, center, radius: 0, rays: rays.map(p => p.sub(center)), ids: lines.map(l => l.id), seam };
}
type Profile = ReturnType<typeof profile>;
const rotate = <T>(items: T[], i: number) => [...items.slice(i), ...items.slice(0, i)];

function checkOrder(rows: Profile[]) {
  const axis = rows[0].normal.clone();
  if (axis.dot(rows.at(-1)!.center.clone().sub(rows[0].center)) < 0) axis.negate();
  // Every section plane must strictly separate all earlier and later
  // profiles, including the exact extrema of a tilted circular boundary.
  for (const [i, a] of rows.entries()) {
    if (a.normal.dot(rows[0].normal) <= EPS) throw Error("Use consistently oriented loft planes.");
    for (const [j, b] of rows.entries()) {
      if (i === j) continue;
      const n = a.normal.clone().multiplyScalar(Math.sign(a.normal.dot(axis)) * Math.sign(j - i));
      const gap = n.dot(b.center.clone().sub(a.center));
      const reach = b.radius ? b.radius * n.clone().cross(b.normal).length() : Math.max(...b.rays.map(p => -p.dot(n)));
      if (!(gap - reach > EPS)) throw Error("Loft sections cross, coincide or are out of order.");
    }
  }
  return axis;
}

// Zero starts at the first polygon's native vertex, then automatically
// minimizes angular mismatch. A positive seam pins that zero-based vertex
// in the ordered outer loop. Circles have no native corner: only 0 is valid.
function align(rows: Profile[]) {
  let anchor: Vector3[] | undefined;
  for (const row of rows) {
    if (row.radius) continue;
    const { rays, seam } = row;
    let shift = seam;
    if (anchor) {
      const previous = anchor;
      if (rays.length !== previous.length) throw Error("Incompatible loft polygons. Match their vertex counts.");
      const unit = rays.map(p => p.clone().normalize());
      const scores = rays.map((_, i) => previous.reduce((s, p, j) => s + p.dot(unit[(i + j) % rays.length]), 0));
      const best = Math.max(...scores);
      if (!seam) {
        if (scores.filter(s => best - s < 1e-9).length !== 1) throw Error("Ambiguous loft alignment. Specify a seam.");
        shift = scores.indexOf(best);
      }
      if (best - scores[shift] > 1e-9 || previous.some((p, j) => p.dot(unit[(shift + j) % rays.length]) <= EPS))
        throw Error("Loft seam would twist the sections. Align corresponding vertices.");
    }
    row.rays = rotate(rays, shift);
    row.ids = rotate(row.ids, shift);
    anchor = row.rays.map(p => p.clone().normalize());
  }
  // For a duct, split the exact circle at projected polygon corners. Leaving
  // OCCT to split it introduces an extra patch at its arbitrary native seam.
  // Pick the same frame in either section order. Projecting one tilted
  // circle's axes onto the other would change the solid on reversal.
  const forward = rows[0].normal.dot(rows.at(-1)!.center.clone().sub(rows[0].center)) > 0;
  const reference = (forward ? rows : [...rows].reverse()).find(r => !r.radius);
  const parallel = rows.every(r => r.normal.distanceTo(rows[0].normal) < 1e-10);
  if (reference || !parallel) {
    const normal = reference?.normal ?? rows.reduce((n, row) => n.add(row.normal), new Vector3()).normalize();
    const x = new Vector3(1, 0, 0);
    if (Math.abs(normal.x) > 0.9) x.set(0, 1, 0);
    x.projectOnPlane(normal).normalize();
    const y = normal.clone().cross(x);
    const directions = reference?.rays ?? [x, y, x.clone().negate(), y.clone().negate()];
    for (const row of rows) if (row.radius) {
      const rotation = new Quaternion().setFromUnitVectors(normal, row.normal);
      row.rays = directions.map(p => p.clone().applyQuaternion(rotation).setLength(row.radius));
    }
  }
  return parallel;
}

function wire(k: OcctKernel, { center, normal, radius, rays }: Profile) {
  if (!rays.length) return k.makeWire([k.makeCircleEdge(center, normal, radius)]);
  return k.makeWire(rays.map((p, i) => {
    const q = rays[(i + 1) % rays.length];
    const a = center.clone().add(p), b = center.clone().add(q);
    return radius ? k.makeArcEdge(a, p.clone().add(q).setLength(radius).add(center), b) : k.makeLineEdge(a, b);
  }));
}

// A positive control polygon bounds the whole scalar Bezier curve. Subdivide
// uncertain intervals, so a harmless negative control value can still pass.
function positive(values: number[], depth = 0): boolean {
  if (values.every(x => x > EPS)) return true;
  if (depth === 10 || !(values[0] > EPS && values.at(-1)! > EPS)) return false;
  const left = [values[0]], right = [values.at(-1)!];
  while (values.length > 1) {
    values = values.slice(1).map((x, i) => (x + values[i]) / 2);
    left.push(values[0]); right.unshift(values.at(-1)!);
  }
  return positive(left, depth + 1) && positive(right, depth + 1);
}

// BRepCheck alone accepts a smooth waist that folds through zero radius.
// In OCCT's thru-sections patches U runs around the profile and V runs
// along the loft. Certify forward travel and no reversal of U tangents.
function checkSmooth(k: OcctKernel, face: ShapeHandle, axis: Vector3) {
  const data = k.surfaceData(face);
  const error = "Smooth loft may fold or self-intersect. Adjust section spacing or use ruled mode.";
  if (data.kind !== "bspline" || data.bspline.knotsV.length !== 2 ||
    data.bspline.weights?.some(row => row.some(w => Math.abs(w - 1) > 1e-8))) throw Error(error);
  const poles = data.bspline.poles.map(row => row.map(p => new Vector3(p.x, p.y, p.z)));
  for (const [i, row] of poles.entries()) {
    if (!positive(row.slice(1).map((p, j) => axis.dot(p.clone().sub(row[j]))))) throw Error(error);
    if (!i) continue;
    const tangents = row.map((p, j) => p.clone().sub(poles[i - 1][j]));
    const direction = tangents[0].clone().normalize();
    if (!positive(tangents.map(t => t.dot(direction)))) throw Error(error);
  }
}

function faceRoles(history: EvolutionData, rows: Profile[], faceCount: number) {
  const { firstShapeIndexed: first, lastShapeIndexed: last, edgeGeneratedIndexed: generated } = history;
  if (first.length !== 1 || last.length !== 1 || first[0] === last[0])
    throw Error("Missing or ambiguous loft caps.");
  const roles = new Map<number, string>([[first[0], "start"], [last[0], "end"]]);
  // ThruSections may silently rotate a wire. Require the same indexed
  // generated face set for each corresponding input edge, even in ruled mode.
  const count = rows[0].rays.length || 1;
  const walls = rows.map(() => Array.from({ length: count }, () => [] as number[]));
  for (let i = 0; i < generated.length;) {
    const input = generated[i++], edge = generated[i++], size = generated[i++];
    for (let j = 0; j < size; j++) {
      const kind = generated[i++], index = generated[i++];
      if (kind === 4) walls[input][edge].push(index);
    }
  }
  const claimed = new Set(roles.keys());
  for (const [edge, ids] of walls[0].entries()) {
    if (!ids.length || walls.some(row => row[edge].length !== ids.length || row[edge].some(id => !ids.includes(id))))
      throw Error("OCCT changed loft seam correspondence. Check section alignment.");
    for (const id of ids) {
      if (claimed.has(id)) throw Error("Ambiguous loft side correspondence.");
      claimed.add(id);
    }
    if (ids.length === 1 && !rows[0].radius) roles.set(ids[0], `outer:line:${rows[0].ids[edge]}`);
    if (ids.length === 1 && count === 1) roles.set(ids[0], `outer:circle:${rows[0].ids[0]}`);
  }
  if (claimed.size !== faceCount) throw Error("Incomplete loft face history.");
  return roles;
}

// The caller owns the checkpoint for the wires, result and validation handles.
export function loft(k: OcctKernel, input: Loft): Tool {
  if (input.sections.length < 2) throw Error("Select at least two ordered loft sections.");
  const rows = input.sections.map(profile);
  const axis = checkOrder(rows), parallel = align(rows);
  const smooth = !input.ruled && rows.length > 2;
  if (smooth && (!parallel || rows.some(r => !!r.radius !== !!rows[0].radius)))
    throw Error("Smooth multi-section lofts need parallel sections of one profile type. Use ruled mode.");
  const history = k.loftWithHistory(rows.map(p => wire(k, p)), true, input.ruled, [], 2147483647);
  const handle = history.result;
  volume(k, handle);
  const faces = k.getSubShapes(handle, "face");
  const roles = faceRoles(history, rows, faces.length);
  for (const [i, face] of faces.entries()) {
    const role = roles.get(i);
    if (role === "start" || role === "end") {
      const section = role === "start" ? input.sections[0] : input.sections.at(-1)!;
      checkMeasure(k.getSurfaceArea(face), section.region.area, "loft cap area");
    } else if (smooth) checkSmooth(k, face, axis);
  }
  return { handle, roles };
}
