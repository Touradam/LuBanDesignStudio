import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { resolveEdges } from "../lib/edge-input";
import { adapter, readSolid } from "../lib/kernel";
import { box, cylinder } from "../lib/model";
import { primitiveRoles } from "../lib/provenance";
import { finishingEdge } from "../lib/references";
import { checkEdges, type EdgeRef } from "../lib/reference-schema";
import { finishSolid, type FinishStep } from "../lib/finish-kernel";
import { assembly, plate } from "./combine.fixture";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
afterEach(() => assert.equal(k.shapeCount, 0));
after(() => k[Symbol.dispose]());
function scoped(run: () => void) {
  const mark = k.checkpoint();
  try { run(); } finally { k.releaseSince(mark); }
}
function boxEdges(stock: ShapeHandle) {
  const roles = primitiveRoles(k, box(100, 60, 20), stock);
  const t = readSolid(k, stock).topology;
  for (const f of t.face) f.role = roles.get(f.id);
  const refs = t.edge.map(e => finishingEdge(assembly(plate), "A", t, e));
  const along = (length: number) => refs.filter((_, i) => Math.abs(t.edge[i].length - length) < 1e-7);
  return { t, roles, refs, along };
}

test("finishing edges resolve by adjacent roles across remeshing and resizing, never by position", () => scoped(() => {
  const { refs, along } = boxEdges(k.makeBox(100, 60, 20));
  const resized = k.makeBox(150, 60, 20);
  const roles = primitiveRoles(k, box(150, 60, 20), resized);
  const set = resolveEdges(k, resized, roles, "A", "body:A", along(100).reverse());
  assert.equal(set.selected.length, 4);
  for (const e of set.selected) assert.equal(k.getLength(e.handle), 150);
  assert.doesNotMatch(JSON.stringify(refs), /index|triangle|offset|length|handle|hash/i);
  const shape = cylinder(10, 20), p = assembly({ ...plate, shape });
  const rims = [0.06, 0.002].map(linearDeflection => {
    const t = adapter(k, { linearDeflection, angularDeflection: linearDeflection * 4 }).build(shape).topology;
    assert.throws(() => finishingEdge(p, "A", t, t.edge.find(e => e.seam)!), /Seam/);
    return t.edge.filter(e => !e.seam).map(e => finishingEdge(p, "A", t, e));
  });
  assert.equal(rims[0].length, 2);
  assert.deepEqual(rims[0], rims[1]);
}));

test("invalid, mixed, duplicate, split, degenerate or incompatible finish inputs fail closed", () => scoped(() => {
  const stock = k.makeBox(100, 60, 20);
  const { t, roles, refs } = boxEdges(stock);
  const ref = refs[0];
  assert.throws(() => checkEdges([ref, ref], "A", "body:A"), /Duplicate/);
  assert.throws(() => checkEdges([ref, { ...ref, body: "B" }], "A", "body:A"), /one target/);
  assert.throws(() => checkEdges([ref], "A", "modify:later"), /predecessor/);
  assert.throws(() => resolveEdges(k, stock, new Map(), "A", "body:A", [ref]), /Missing edge/);
  assert.throws(() => finishingEdge(assembly(plate), "A", t, { ...t.edge[0], degenerate: true }), /degenerate/);
  t.edge.push({ ...t.edge[0], id: t.edge.length });
  assert.throws(() => finishingEdge(assembly(plate), "A", t, t.edge[0]), /unique/);
  const repeated = new Map([...roles].map(([i, role]) => [i, role.replace("-", "+")]));
  assert.throws(() => resolveEdges(k, stock, repeated, "A", "body:A", [{ ...ref, roles: ["X+", "Y+"] }]), /Ambiguous/);
}));

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= Math.max(1e-7, Math.abs(b) * 1e-9), `${a} != ${b}`);
function fixture() {
  const stock = k.makeBox(100, 60, 20);
  const info = boxEdges(stock);
  function apply(operation: FinishStep["operation"], size: number, edges: EdgeRef[]) {
    const step: FinishStep = { body: "A", input: "body:A", target: "round", operation, propagation: "tangent", size, edges };
    const { history, change } = finishSolid(k, stock, info.roles, step, 120000);
    return { ...readSolid(k, history.result), change };
  }
  return { ...info, apply };
}

test("constant fillets: one long edge, four verticals, interacting corners and recovery", () => scoped(() => {
  const { along, apply, refs, t } = fixture();
  const one = along(100).slice(0, 1);
  for (const r of [0, -1, 1e-6, Infinity, NaN, 25]) assert.throws(() => apply("fillet", r, one), /radius/);
  for (const [edges, length] of [[one, 100], [along(20), 80]] as const) {
    const s = apply("fillet", 5, edges);
    near(s.volume, 120000 - length * 25 * (1 - Math.PI / 4));
    const rounds = s.topology.face.filter(f => f.type === "cylinder");
    assert.equal(rounds.length, edges.length);
    assert.equal(s.topology.face.length, 6 + edges.length);
    rounds.forEach(f => near(f.radius!, 5));
  }
  const corner = t.vertex[0].edges.map(i => refs[i]);
  const s = apply("fillet", 3, corner);
  assert.equal(s.change.affected, 3);
  assert.equal(s.change.surfaces.length, 3);
  assert.ok(s.topology.face.some(f => f.type === "sphere"));
  near(apply("fillet", 3, corner.reverse()).volume, s.volume);
  near(apply("fillet", 25, along(20).slice(0, 1)).volume, 120000 - 20 * 625 * (1 - Math.PI / 4));
}));

test("equal-distance chamfers measure setbacks, bevel width and independent vertical edges", () => scoped(() => {
  const { apply, along } = fixture();
  const one = along(100).slice(0, 1);
  for (const d of [0, -2, Infinity, 0.00001, 30]) assert.throws(() => apply("chamfer", d, one), /distance/);
  const s = apply("chamfer", 2, one);
  near(s.volume, 119800);
  const bevel = s.topology.face.find(f => f.normal && Math.abs(Math.abs(f.normal[1]) - Math.SQRT1_2) < 1e-7)!;
  near(bevel.bounds.ymax - bevel.bounds.ymin, 2);
  near(bevel.bounds.zmax - bevel.bounds.zmin, 2);
  near(bevel.area / 100, 2 * Math.SQRT2);
  const four = apply("chamfer", 2, along(20));
  near(four.volume, 119840);
  assert.deepEqual(four.change.surfaces, Array(4).fill("plane"));
}));
