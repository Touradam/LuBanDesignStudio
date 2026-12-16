import { type Constraint, type Dimension, type PointRef } from "./constraint-schema";
import { EPS, type Entity, type XY } from "./sketch";

export const tolerance = 1e-8; // mm, or radians for direction equations
type Reading = { error: number; gradient: number[] };
export type Equation = {
  owner: Constraint;
  indices: number[];
  read: (x: number[]) => Reading;
  // Exact elimination: x[first] - x[second] = delta (absent second means zero).
  delta?: number;
};
export function anchorPoint(e: Entity, key: PointRef["anchor"]): XY {
  if (e.kind === "point" && key === "at") return e.at;
  if (e.kind === "circle" && key === "center") return e.center;
  if ((e.kind === "line" || e.kind === "arc") && (key === "a" || key === "b")) return e[key];
  throw Error(`Invalid ${key} reference on ${e.kind} ${e.id}.`);
}

export const coordinates = (e: Entity) => e.kind === "circle" ? [...e.center, e.radius]
  : e.kind === "point" ? [...e.at] : [...e.a, ...e.b];
export function restore(e: Entity, [x, y, u, v]: number[]): Entity {
  const a: XY = [x, y], b: XY = [u, v];
  if (e.kind === "point") return { ...e, at: a };
  if (e.kind === "circle") return { ...e, center: a, radius: u };
  if (e.kind === "line") return { ...e, a, b };
  if (e.a[0] === x && e.a[1] === y && e.b[0] === u && e.b[1] === v) return e;
  // Endpoint-only arc constraints: transport the through point by a direct similarity.
  const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], d = dx * dx + dy * dy;
  const re = ((u - x) * dx + (v - y) * dy) / d, im = ((v - y) * dx - (u - x) * dy) / d;
  const tx = e.through[0] - e.a[0], ty = e.through[1] - e.a[1];
  return { ...e, a, b, through: [x + re * tx - im * ty, y + im * tx + re * ty] };
}

function segment([x, y, u, v]: number[]) {
  const dx = u - x, dy = v - y, length = Math.hypot(dx, dy);
  if (!(length > EPS)) throw Error("Undefined direction at coincident points. Separate the points first.");
  const c = dx / length, s = dy / length;
  return { length, direction: Math.atan2(dy, dx), dl: [-c, -s, c, s],
    da: [s / length, -c / length, -s / length, c / length] };
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const minus = (n: number) => -n;
export function layout(entities: Entity[]) {
  const values: number[] = [];
  const offsets = new Map<string, number>();
  const items = new Map<string, Entity>();
  for (const e of entities) {
    if (items.has(e.id)) throw Error("Duplicate entity ID.");
    offsets.set(e.id, values.length);
    items.set(e.id, e);
    values.push(...coordinates(e));
  }
  function compile(owner: Constraint): Equation[] {
    const rows: Equation[] = [];
    const { type, refs } = owner;
    const ids = refs.map(ref => {
      const item = items.get(ref.entity);
      if (!item) throw Error(`Missing entity ${ref.entity} for ${type}.`);
      const offset = offsets.get(item.id)!;
      if ("anchor" in ref) {
        anchorPoint(item, ref.anchor);
        return offset + (ref.anchor === "b" ? 2 : 0);
      }
      const kind = ["radius", "diameter", "concentric", "equalRadius", "onCircle"].includes(type) ? "circle" : "line";
      if (item.kind !== kind) throw Error(`${type} requires a ${kind}.`);
      return offset;
    });
    const [a, b] = ids;
    if (refs[1] && refs[0].entity === refs[1].entity &&
      (a === b || !("anchor" in refs[1]))) throw Error(`Choose distinct references for ${type}.`);
    const value = "value" in owner ? owner.value ?? 0 : 0;
    function difference(first: number, second?: number, delta = 0) {
      const indices = second === undefined ? [first] : [first, second];
      rows.push({ owner, indices, delta, read: ([u, v = 0]) =>
        ({ error: u - v - delta, gradient: indices.length === 1 ? [1] : [1, -1] }) });
    }
    const line = (i: number) => [i, i + 1, i + 2, i + 3];
    switch (type) {
      case "horizontal": difference(a + 3, a + 1); break;
      case "vertical": difference(a + 2, a); break;
      case "concentric":
      case "coincident": difference(a, b); difference(a + 1, b + 1); break;
      case "fixed": difference(a, undefined, owner.target[0]); difference(a + 1, undefined, owner.target[1]); break;
      case "equalRadius": difference(a + 2, b + 2); break;
      case "radius": difference(a + 2, undefined, value); break;
      case "diameter": difference(a + 2, undefined, value / 2); break;
      case "dx": difference(b, a, value); break;
      case "dy": difference(b + 1, a + 1, value); break;
      case "centered":
      case "midpoint":
        for (const k of [0, 1]) {
          const indices = type === "centered" ? [a + k, b + k] : [b + k, b + 2 + k, a + k];
          const target = type === "centered" ? owner.target[k] : 0;
          rows.push({ owner, indices, read: ([x, y, z = 0]) =>
            ({ error: (x + y) / 2 - z - target, gradient: indices.length === 2 ? [0.5, 0.5] : [0.5, 0.5, -1] }) });
        }
        break;
      case "onLine":
        rows.push({ owner, indices: [...line(b), a, a + 1], read: x => {
          const { dl, da } = segment(x);
          const [c, s] = dl.slice(2), dx = x[4] - x[0], dy = x[5] - x[1];
          const grad = da.map(n => -n * (c * dx + s * dy));
          grad[0] += s; grad[1] -= c;
          return { error: c * dy - s * dx, gradient: [...grad, -s, c] };
        } });
        break;
      case "length":
      case "distance":
      case "onCircle": {
        const indices = type === "length" ? line(a) : [a, a + 1, b, b + 1];
        if (type === "onCircle") indices.push(b + 2);
        rows.push({ owner, indices, read: x => {
          const length = Math.hypot(x[2] - x[0], x[3] - x[1]);
          if (type === "distance" && owner.value === null) return { error: length, gradient: [] };
          const { dl } = segment(x);
          return { error: length - (x[4] ?? value), gradient: x.length === 5 ? [...dl, -1] : dl };
        } });
        break;
      }
      case "equalLength":
      case "parallel":
      case "perpendicular":
      case "angle":
        rows.push({ owner, indices: [...line(a), ...line(b)], read: x => {
          const p = segment(x), q = segment(x.slice(4));
          if (type === "equalLength") return { error: q.length - p.length, gradient: [...p.dl.map(minus), ...q.dl] };
          const diff = q.direction - p.direction - (type === "perpendicular" ? Math.PI / 2 : value);
          return { error: type === "angle" ? wrap(diff) : wrap(2 * diff) / 2, gradient: [...p.da.map(minus), ...q.da] };
        } });
        break;
    }
    return rows;
  }
  return { values, offsets, compile };
}
export function measureDimension(d: Dimension, model: ReturnType<typeof layout>) {
  const row = model.compile({ ...d, value: null })[0];
  return row.read(row.indices.map(i => model.values[i])).error * (d.type === "diameter" ? 2 : 1);
}
export function checkSolution(entities: Entity[], constraints: Constraint[]) {
  const model = layout(entities);
  for (const c of constraints) for (const row of model.compile(c)) {
    const { error } = row.read(row.indices.map(i => model.values[i]));
    if (!Number.isFinite(error) || (!("value" in c && c.value === null) &&
      Math.abs(error) * (c.type === "diameter" ? 2 : 1) > tolerance))
      throw Error(`Unsatisfied ${c.type} ${c.id}. Check its value and referenced geometry.`);
  }
}
