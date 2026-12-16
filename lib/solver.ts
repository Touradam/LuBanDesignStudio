import { z } from "zod";
import { constraintsSchema, type Constraint } from "./constraint-schema";
import { checkSolution, coordinates, layout, restore, tolerance, type Equation } from "./equations";
import { EPS, entitySchema, type Entity } from "./sketch";

export class SolveError extends Error {
  constructor(public state: "conflict" | "unresolved", public implicated: Constraint[], reason: string) {
    super(`${state === "conflict" ? "Conflict" : "Unresolved"}: ${reason} ${
      implicated.slice(-4).map(c => `${c.type} (${c.id.slice(0, 6)})`).join(", ")
    }. Revise the target or remove a related constraint.`);
  }
}

// Potential-weighted union/find: x[i] = x[root(i)] + offset[i].
class Groups {
  parent: number[];
  offset: number[];
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
    this.offset = Array(size).fill(0);
  }
  root(i: number): number {
    let p = i, total = 0;
    while (this.parent[p] !== p) { total += this.offset[p]; p = this.parent[p]; }
    this.parent[i] = p;
    this.offset[i] = total;
    return p;
  }
  link(i: number, j: number, diff: number) {
    const a = this.root(i), b = this.root(j);
    const shift = diff - this.offset[i] + this.offset[j];
    if (a === b) return Math.abs(shift) > tolerance ? "conflict" : "redundant";
    this.parent[a] = b;
    this.offset[a] = shift;
    return "linked";
  }
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
function project(a: number[], b: number[], scale: number) {
  for (let i = 0; i < a.length; i++) a[i] += scale * b[i];
}
function solveBlock(rows: Equation[], roots: number[], offset: number[], x: number[], fixed: number) {
  const variables = [...new Set(rows.flatMap(r => r.indices.map(i => roots[i])))].filter(i => i !== fixed);
  const owners = [...new Set(rows.map(r => r.owner))];
  if (variables.length > 256 || rows.length > 128)
    throw new SolveError("unresolved", owners, "Nonlinear group too large. Split it into smaller groups.");
  const cols = new Map(variables.map((i, col) => [i, col]));
  const read = (row: Equation) => {
    try { return row.read(row.indices.map(i => x[roots[i]] + offset[i])); }
    catch {
      throw new SolveError("unresolved", owners, "Undefined direction. Separate coincident points first.");
    }
  };
  let dependent: Constraint[] = [];
  for (let step = 0; step <= 40; step++) {
    const basis: number[][] = [];
    const delta = variables.map(() => 0);
    dependent = [];
    let cost = 0, peak = 0;
    // Twice-modified Gram-Schmidt on J^T. The step stays in the row space,
    // so it has no arbitrary displacement in unconstrained directions.
    for (const row of rows) {
      const { error, gradient } = read(row);
      cost += error * error;
      peak = Math.max(peak, Math.abs(error));
      const g = variables.map(() => 0);
      row.indices.forEach((i, k) => {
        const col = cols.get(roots[i]);
        if (col !== undefined) g[col] += gradient[k];
      });
      const norm = Math.hypot(...g);
      if ((row.owner.type === "length" || row.owner.type === "distance") && norm < 1e-8) {
        const [a, b, c, d] = row.indices;
        if (roots[a] !== roots[c] || roots[b] !== roots[d])
          throw new SolveError("unresolved", owners, "Singular distance at a locked projection. Offset an endpoint first.");
      }
      const rhs = -error - dot(g, delta);
      for (let pass = 0; pass < 2; pass++) for (const q of basis) project(g, q, -dot(g, q));
      const pivot = Math.hypot(...g);
      if (pivot <= 1e-11 * norm) { dependent.push(row.owner); continue; }
      if (pivot < 1e-8 * norm || !Number.isFinite(pivot))
        throw new SolveError("unresolved", owners, "Near-singular directions. Separate or reorient the geometry.");
      const q = g.map(v => v / pivot);
      basis.push(q);
      project(delta, q, rhs / pivot);
    }
    if (peak <= tolerance) return {
      rank: basis.length, dependent, step,
      locked: variables.filter((_, j) => basis.reduce((s, q) => s + q[j] ** 2, 0) >= 1 - 1e-12),
    };
    if (step === 40) break;
    const prev = variables.map(i => x[i]);
    let improved = false;
    for (let scale = 1; scale >= 1 / 1024; scale /= 2) {
      variables.forEach((i, j) => { x[i] = prev[j] + scale * delta[j]; });
      try {
        if (rows.reduce((s, r) => s + read(r).error ** 2, 0) < cost) { improved = true; break; }
      } catch { /* Degenerate trial step, retry closer to the previous solution. */ }
    }
    if (!improved) {
      const conflict = !variables.length || dependent.some(c =>
        rows.some(r => r.owner === c && rows.some(o => o.owner !== c && o.owner.type === c.type &&
          String(o.indices) === String(r.indices))));
      throw new SolveError(conflict ? "conflict" : "unresolved", owners,
        conflict ? "Incompatible targets or fixed geometry." : "No stable step. Check for incompatible targets.");
    }
  }
  throw new SolveError("unresolved", owners, "Iteration limit reached.");
}

const geometry = z.array(entitySchema).max(500);
export type Solution = ReturnType<typeof solve>;
export function solve(input: Entity[], requested: Constraint[], drives: Entity[] = [], rigid = false): {
  entities: Entity[]; dof: number; fully: string[]; redundant: string[]; iterations: number;
} {
  const entities = geometry.parse(input), constraints = constraintsSchema.parse(requested);
  const model = layout(entities);
  const n = model.values.length, groups = new Groups(n + 1);
  const redundant = new Set<string>();
  const nonlinear: Equation[] = [], linear: Equation[] = [];
  // Walk the actual references, not the shared constant node. Otherwise every
  // fixed coordinate in an unrelated profile would be blamed for a conflict.
  function related(...seeds: number[]) {
    const graph = new Map<number, Equation[]>();
    for (const row of linear) for (const i of row.indices) {
      if (!graph.has(i)) graph.set(i, []);
      graph.get(i)!.push(row);
    }
    const seen = new Set<Equation>(), queue = new Set(seeds);
    for (const i of queue) for (const row of graph.get(i) ?? []) {
      if (seen.has(row)) continue;
      seen.add(row);
      for (const j of row.indices) queue.add(j);
    }
    return [...new Set([...seen].map(row => row.owner))];
  }
  const directions = new Map<string, Constraint>();
  for (const c of constraints) {
    const rows = model.compile(c);
    if ("value" in c && c.value === null) continue;
    if (c.type === "parallel" || c.type === "perpendicular") {
      const key = c.refs.map(r => r.entity).sort().join(":");
      const prior = directions.get(key);
      if (prior && c.type !== prior.type)
        throw new SolveError("conflict", [prior, c], "Two lines cannot be both parallel and perpendicular.");
      directions.set(key, c);
    }
    for (const row of rows) {
      if (row.delta === undefined) { nonlinear.push(row); continue; }
      const [i, j = n] = row.indices;
      const result = groups.link(i, j, row.delta);
      linear.push(row);
      if (result === "conflict") throw new SolveError("conflict", related(i), "Incompatible positions or dimensions.");
      if (result === "redundant") redundant.add(c.id);
    }
  }
  // An axis-aligned segment with a length target has two discrete branches.
  // Preserve the existing sign and eliminate the distance without a dense solve.
  const remaining = nonlinear.filter(row => {
    if (row.owner.type !== "length" || row.owner.value === null) return true;
    const [a, b, c, d] = row.indices;
    const same = (i: number, j: number) => groups.root(i) === groups.root(j) && groups.offset[i] === groups.offset[j];
    const axis = same(b, d) ? 0 : same(a, c) ? 1 : -1;
    if (axis < 0) return true;
    const sign = Math.sign(model.values[c + axis] - model.values[a + axis]);
    if (!sign) return true;
    const status = groups.link(c + axis, a + axis, sign * row.owner.value);
    linear.push(row);
    if (status === "conflict") throw new SolveError("conflict", related(a + axis), "Incompatible length or fixed endpoints.");
    if (status === "redundant") redundant.add(row.owner.id);
    return false;
  });
  const edits = new Map(geometry.parse(drives).map(e => [e.id, e]));
  for (const [id, edit] of edits) {
    const start = model.offsets.get(id);
    if (start === undefined || entities.find(e => e.id === id)?.kind !== edit.kind) throw Error("Invalid edit reference.");
    coordinates(edit).forEach((value, k) => {
      const i = start + k;
      if ((rigid || value !== model.values[i]) && groups.link(i, n, value) === "conflict")
        throw new SolveError("conflict", related(i), "The requested movement violates a fixed position or dimension.");
    });
  }
  const fixed = groups.root(n);
  const roots = model.values.map((_, i) => groups.root(i));
  const x = Array<number>(n + 1).fill(0), count = x.slice();
  roots.forEach((r, i) => {
    const v = model.values[i] - groups.offset[i];
    x[r] += (v - x[r]) / ++count[r];
  });
  x[fixed] = -groups.offset[n];
  for (const e of entities) {
    if (e.kind !== "line" && e.kind !== "arc") continue;
    const i = model.offsets.get(e.id)!;
    if (roots[i] === roots[i + 2] && roots[i + 1] === roots[i + 3] &&
      Math.hypot(groups.offset[i] - groups.offset[i + 2], groups.offset[i + 1] - groups.offset[i + 3]) <= EPS)
      throw new SolveError("conflict", related(i, i + 1), "These positions collapse an edge to zero length.");
  }
  // Partition after elimination. Sharing a constant does not couple two solves.
  const islands = new Groups(n + 1);
  const blocks = new Map<number, Equation[]>();
  const seeds = remaining.map((row, k) => {
    const free = row.indices.map(i => roots[i]).filter(i => i !== fixed);
    for (const i of free.slice(1)) islands.link(i, free[0], 0);
    return free[0] ?? n + 1 + k;
  });
  remaining.forEach((row, k) => {
    const id = seeds[k] > n ? seeds[k] : islands.root(seeds[k]);
    if (!blocks.has(id)) blocks.set(id, []);
    blocks.get(id)!.push(row);
  });
  const locked = new Set([fixed]);
  let dof = new Set([...roots, fixed]).size - 1, iterations = 0;
  for (const rows of blocks.values()) {
    let block;
    try { block = solveBlock(rows, roots, groups.offset, x, fixed); }
    catch (error) {
      if (error instanceof SolveError) {
        const involved = related(...rows.flatMap(row => row.indices));
        error.implicated = [...new Set([...involved, ...error.implicated])];
      }
      throw error;
    }
    dof -= block.rank;
    iterations = Math.max(iterations, block.step);
    block.locked.forEach(r => locked.add(r));
    block.dependent.forEach(c => redundant.add(c.id));
  }
  const fully: string[] = [];
  const result = entities.map(e => {
    const start = model.offsets.get(e.id)!;
    const vars = coordinates(e).map((_, k) => start + k);
    if (e.kind === "arc") dof++; // independent curvature, not a second through-point DOF
    else if (vars.every(i => locked.has(roots[i]))) fully.push(e.id);
    return entitySchema.parse(restore(edits.get(e.id) ?? e, vars.map(i => x[roots[i]] + groups.offset[i])));
  });
  checkSolution(result, constraints);
  if (edits.size) {
    const analysis = solve(result, constraints);
    return { ...analysis, iterations: iterations + analysis.iterations };
  }
  return { entities: result, dof, fully, redundant: [...redundant], iterations };
}
