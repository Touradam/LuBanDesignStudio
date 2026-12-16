import { EPS, angle, arc, cross, distance, polar, positive, subtract, type Entity, type XY } from "./sketch";

type Edge = Exclude<Entity, { kind: "point" }>;
type Line = Extract<Edge, { kind: "line" }>;
type Round = Exclude<Edge, Line>;
type Hit = XY[] | "Overlap" | "Duplicate";
const same = (a: XY, b: XY) => distance(a, b) <= EPS;
const ends = (e: Edge) => e.kind === "circle" ? [] : [e.a, e.b];
const endAt = (e: Edge, p: XY) => ends(e).some(q => same(p, q));
const curve = (e: Round) => e.kind === "arc" ? arc(e.a, e.through, e.b) : e;
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const along = (line: Line, t: number): XY =>
  [line.a[0] + (line.b[0] - line.a[0]) * t, line.a[1] + (line.b[1] - line.a[1]) * t];
function inArc(e: Round, p: XY) {
  if (e.kind === "circle" || endAt(e, p)) return true;
  const { center, start, sweep, radius } = arc(e.a, e.through, e.b);
  return positive((angle(center, p) - start) * Math.sign(sweep)) <= Math.abs(sweep) + EPS / radius;
}

function lines(a: Line, b: Line): Hit {
  const u = subtract(a.b, a.a), v = subtract(b.b, b.a), w = subtract(b.a, a.a);
  const length = distance(a.a, a.b), lengthB = distance(b.a, b.b);
  const det = cross(u, v);
  if (Math.abs(cross(w, u)) <= EPS * length &&
      Math.abs(cross(subtract(b.b, a.a), u)) <= EPS * length) {
    if (endAt(a, b.a) && endAt(a, b.b)) return "Duplicate";
    const t0 = dot(w, u) / length, t1 = dot(subtract(b.b, a.a), u) / length;
    const low = Math.max(0, Math.min(t0, t1)), high = Math.min(length, Math.max(t0, t1));
    if (high - low > EPS) return "Overlap";
    return high < low - EPS ? [] : [along(a, low / length)];
  }
  if (det === 0) return [];
  const t = cross(w, v) / det, s = cross(w, u) / det;
  return t >= -EPS / length && t <= 1 + EPS / length && s >= -EPS / lengthB && s <= 1 + EPS / lengthB
    ? [along(a, t)] : [];
}
function lineRound(line: Line, e: Round): Hit {
  const { center, radius } = curve(e);
  const d = subtract(line.b, line.a), length = distance(line.a, line.b);
  const t = dot(subtract(center, line.a), d) / (length * length);
  const nearest = distance(center, along(line, t));
  if (nearest > radius + EPS) return [];
  const offset = Math.sqrt(Math.max(0, (radius - nearest) * (radius + nearest))) / length;
  return [t - offset, t + offset].filter(n => n >= -EPS / length && n <= 1 + EPS / length)
    .map(n => along(line, n)).filter(p => inArc(e, p));
}
function rounds(a: Round, b: Round): Hit {
  const x = curve(a), y = curve(b), d = distance(x.center, y.center);
  const r = x.radius, s = y.radius;
  if (d <= EPS && Math.abs(r - s) <= EPS) {
    if (a.kind === "circle" || b.kind === "circle") return a.kind === b.kind ? "Duplicate" : "Overlap";
    const mid = (e: typeof a) => {
      const c = arc(e.a, e.through, e.b);
      return polar(c.center, c.radius, c.start + c.sweep / 2);
    };
    if (endAt(b, a.a) && endAt(b, a.b) && same(mid(a), mid(b))) return "Duplicate";
    if ([...ends(a), mid(a)].some(p => !endAt(b, p) && inArc(b, p)) ||
        [...ends(b), mid(b)].some(p => !endAt(a, p) && inArc(a, p))) return "Overlap";
    return [];
  }
  if (d <= EPS || d > r + s + EPS || d < Math.abs(r - s) - EPS) return [];
  const projection = ((r - s) * (r + s) + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, (r - projection) * (r + projection)));
  const base = polar(x.center, projection, angle(x.center, y.center));
  const normal = angle(x.center, y.center) + Math.PI / 2;
  return [polar(base, h, normal), polar(base, -h, normal)].filter(p => inArc(a, p) && inArc(b, p));
}
function hits(a: Edge, b: Edge): Hit {
  if (a.kind === "line") return b.kind === "line" ? lines(a, b) : lineRound(a, b);
  return b.kind === "line" ? lineRound(b, a) : rounds(a, b);
}

export type ProfileReport = {
  closed: string[][]; open: string[][]; invalid: string[][]; issues: string[];
};

// Count independent boundaries, not material regions. Nesting/hole assignment
// belongs to the future face builder. Reject any branching or interior contact.
export function profiles(entities: Entity[]): ProfileReport {
  const report: ProfileReport = { closed: [], open: [], invalid: [], issues: [] };
  const edges = entities.filter((e): e is Edge => !e.construction && e.kind !== "point");
  const issues = new Set<string>();
  const bad = new Set<Edge>();
  const vertices: { point: XY; edges: Edge[] }[] = [];
  const endpoints = new Map<Edge, typeof vertices>();
  function reject(e: Edge, cause: string) { bad.add(e); issues.add(cause); }
  for (const edge of edges) {
    if (edge.kind === "line" && same(edge.a, edge.b)) reject(edge, "Zero-length line");
    if (edge.kind === "circle" && edge.radius <= EPS) reject(edge, "Invalid radius");
    if (edge.kind === "arc") {
      try { arc(edge.a, edge.through, edge.b); } catch { reject(edge, "Degenerate arc"); }
    }
    endpoints.set(edge, ends(edge).map(point => {
      const matches = vertices.filter(v => same(point, v.point));
      if (matches.length > 1) {
        reject(edge, "Ambiguous endpoint");
        matches.forEach(v => v.edges.forEach(e => reject(e, "Ambiguous endpoint")));
      }
      if (!matches.length) vertices.push({ point, edges: [edge] });
      else matches[0].edges.push(edge);
      return matches[0] ?? vertices[vertices.length - 1];
    }));
  }
  const usable = edges.filter(e => !bad.has(e));
  for (const [i, a] of usable.entries()) {
    for (let j = i + 1; j < usable.length; j++) {
      const b = usable[j], contact = hits(a, b);
      if (typeof contact !== "string" && !contact.some(p => !endAt(a, p) || !endAt(b, p))) continue;
      const cause = typeof contact === "string" ? `${contact} geometry` : "Self-intersection or touching profiles";
      reject(a, cause);
      reject(b, cause);
    }
  }
  const visited = new Set<Edge>();
  for (const seed of edges) {
    if (visited.has(seed)) continue;
    const pending = [seed], ids: string[] = [];
    let invalid = false, closed = true;
    while (pending.length) {
      const edge = pending.pop()!;
      if (visited.has(edge)) continue;
      visited.add(edge);
      ids.push(edge.id);
      if (bad.has(edge)) invalid = true;
      for (const vertex of endpoints.get(edge)!) {
        if (vertex.edges.length === 1) closed = false;
        if (vertex.edges.length > 2) { invalid = true; issues.add("Ambiguous branch"); }
        for (const other of vertex.edges) if (!visited.has(other)) pending.push(other);
      }
    }
    (invalid ? report.invalid : closed ? report.closed : report.open).push(ids);
  }
  if (report.open.length) issues.add("Open endpoints. Connect the ends to close the profile.");
  report.issues = [...issues];
  return report;
}
