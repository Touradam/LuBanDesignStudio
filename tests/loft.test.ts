import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { booleanResult, volume } from "../lib/boolean";
import { loft, type Loft } from "../lib/loft";
import { regions, type Region } from "../lib/regions";
import { frames, type Frame, type XY } from "../lib/sketch";

let k: OcctKernel, mark: ReturnType<OcctKernel["checkpoint"]>;
before(async () => { k = await OcctKernel.init(); });
beforeEach(() => { mark = k.checkpoint(); });
afterEach(() => { k.releaseSince(mark); assert.equal(k.shapeCount, 0); });
after(() => k?.[Symbol.dispose]());

const circle = (radius: number) => regions([{ id: "c", construction: false, kind: "circle", center: [0, 0], radius }])[0];
const lines = (points: XY[]) => points.map((a, i) => ({
  kind: "line" as const, id: `l${i}`, construction: false, a, b: points[(i + 1) % points.length],
}));
function rectangle(width: number, height: number, offset = 0) {
  const x = width / 2, y = height / 2;
  const corners: XY[] = [[-x, -y], [x, -y], [x, y], [-x, y]];
  return regions(lines([...corners.slice(offset), ...corners.slice(0, offset)]))[0];
}
function section(z: number, region: Region, seam = 0) {
  const plane: Frame = { ...frames.XY, origin: [0, 0, z] };
  return { plane, region, seam };
}
function build(sections: Loft["sections"], ruled = false) {
  return loft(k, { kind: "Loft", sections, ruled });
}
function near(actual: number, expected: number, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

test("cylinder, frustum and reversed indexed caps preserve the analytic volumes", () => {
  const base = section(0, circle(10));
  const cylinder = build([base, section(50, circle(10))]);
  near(volume(k, cylinder.handle), 5000 * Math.PI);
  assert.ok([...cylinder.roles.values()].includes("outer:circle:c"));
  const ends = [section(0, circle(20)), section(60, circle(10))];
  for (const sections of [ends, [...ends].reverse()]) {
    const { handle, roles } = build(sections, true);
    near(volume(k, handle), 14000 * Math.PI);
    const faces = k.getSubShapes(handle, "face");
    for (const [i, name] of ["start", "end"].entries()) {
      const cap = faces.find((_, j) => roles.get(j) === name);
      assert.notEqual(cap, undefined);
      near(k.getSurfaceCenterOfMass(cap!).z, sections[i].plane.origin[2]);
      near(k.getSurfaceArea(cap!), sections[i].region.area);
    }
  }
});

test("automatic and explicit cyclic seam alignment preserve a rectangular taper", () => {
  const base = section(0, rectangle(60, 40));
  for (const seam of [0, 3]) {
    const { handle, roles } = build([base, section(90, rectangle(30, 20, 1), seam)]);
    near(volume(k, handle), 126000);
    assert.equal(roles.size, 6);
    const faces = k.getSubShapes(handle, "face");
    const bottom = faces.find((_, i) => roles.get(i) === "outer:line:l0");
    assert.ok(k.getSurfaceCenterOfMass(bottom!).y < -10);
  }
  for (const seam of [-1, 0.5, 4, NaN])
    assert.throws(() => build([base, section(90, rectangle(30, 20), seam)]), /seam index/);
  assert.throws(() => build([base, section(90, rectangle(30, 20), 2)]), /twist/);
  assert.throws(() => build([base, section(90, circle(10), 1)]), /seam index/);
});

test("parallel offset triangle and separated tilted profiles produce single solids", () => {
  const triangle = regions(lines([[-6, -4], [6, -4], [0, 4]]))[0];
  const top = section(20, triangle);
  top.plane.origin[0] = 3;
  near(volume(k, build([section(0, triangle), top]).handle), 960);
  const tilted = section(30, circle(10));
  tilted.plane.normal = [0, 0.6, 0.8];
  tilted.plane.v = [0, 0.8, -0.6];
  const base = section(0, circle(10));
  const forward = build([base, tilted]), reverse = build([tilted, base]);
  near(volume(k, forward.handle), volume(k, reverse.handle));
  assert.deepEqual([...forward.roles.values()].sort(), ["end", "start"]);
  const c = Math.SQRT1_2;
  tilted.plane = { origin: [5, 0, 25], normal: [0.6 * c, 0.6 * c, 0.8],
    u: [c, -c, 0], v: [0.8 * c, 0.8 * c, -0.6] };
  near(volume(k, build([base, tilted], true).handle), volume(k, build([tilted, base], true).handle));
  tilted.plane.origin[2] = 4;
  assert.throws(() => build([base, tilted]), /cross/);
});

test("smooth circular interpolation is tangent continuous, ruled segments meet at a crease", () => {
  const sections = [section(0, circle(10)), section(25, circle(16)), section(50, circle(10))];
  const smooth = build(sections), ruled = build(sections, true);
  // r(t) = 16 - 6(2t - 1)^2; the ruled alternative is two frusta.
  near(volume(k, smooth.handle), 9960 * Math.PI, 1e-4);
  near(volume(k, ruled.handle), 8600 * Math.PI);
  const sides = (tool: typeof smooth) => k.getSubShapes(tool.handle, "face").filter(f => k.surfaceType(f) !== "plane");
  const [patch] = sides(smooth);
  assert.equal(sides(smooth).length, 1);
  const { uMin, vMin, vMax } = k.uvBounds(patch), mid = (vMin + vMax) / 2;
  const p = k.pointOnSurface(patch, uMin, mid);
  near(p.z, 25); near(Math.hypot(p.x, p.y), 16);
  for (const v of [mid - 1e-7, mid + 1e-7]) near(k.surfaceNormal(patch, uMin, v).z, 0);
  const segments = sides(ruled);
  assert.equal(segments.length, 2);
  assert.equal(ruled.roles.size, 2);
  const slopes = segments.map(f => {
    const { u, v } = k.uvFromPoint(f, p);
    const q = k.pointOnSurface(f, u, v);
    near(q.z, p.z); near(Math.hypot(q.x, q.y), 16);
    return k.surfaceNormal(f, u, v).z;
  });
  assert.ok(slopes[0] * slopes[1] < 0);
});

test("multi-section rectangular smooth and ruled lofts retain the intermediate profile", () => {
  const sections = [section(0, rectangle(6, 4)), section(25, rectangle(12, 8)), section(50, rectangle(6, 4))];
  near(volume(k, build(sections).handle), 3440);
  near(volume(k, build(sections, true).handle), 2800);
});

test("80×60 to Ø50 duct opens through both caps after the 76×56 to Ø46 loft cut", () => {
  const duct = (d: number) => [section(0, rectangle(80 - d, 60 - d)), section(120, circle((50 - d) / 2))];
  const outer = build(duct(0)), inner = build(duct(4));
  const before = volume(k, outer.handle), tool = volume(k, inner.handle);
  near(volume(k, build(duct(0).reverse(), true).handle), before);
  const { history, change } = booleanResult(k, outer.handle, inner.handle, "cut", "duct", before);
  near(change.overlap, tool);
  near(volume(k, history.result), before - tool);
  const rims = k.getSubShapes(history.result, "face").filter(f => k.surfaceType(f) === "plane");
  assert.equal(rims.length, 2);
  for (const f of rims) {
    assert.equal(k.subShapeCount(f, "wire"), 2);
    near(k.getSurfaceArea(f), k.getSurfaceCenterOfMass(f).z < 60 ? 80 * 60 - 76 * 56 : Math.PI * (25 ** 2 - 23 ** 2));
  }
});

test("reject missing, coincident, misordered, incompatible and self-crossing sections", () => {
  const a = section(0, circle(10)), b = section(50, circle(10));
  assert.throws(() => build([a]), /at least two/);
  assert.throws(() => build([a, a]), /coincide/);
  assert.throws(() => build([a, b, section(20, circle(10))]), /order/);
  const rect = rectangle(10, 8);
  const tri = regions(lines([[0, 0], [10, 0], [0, 8]]))[0];
  assert.throws(() => build([section(0, tri), section(20, rect)]), /vertex counts/);
  assert.throws(() => build([a, section(20, { ...rect, holes: [circle(1).outer] })]), /hollow/);
  rect.outer.edges = lines([[-5, -4], [5, 4], [-5, 4], [5, -4]]);
  assert.throws(() => build([a, section(20, rect)]), /Self-intersecting/);
  rect.outer.edges.pop();
  assert.throws(() => build([a, section(20, rect)]), /Open/);
});

test("reject a smooth radius inversion even when BRepCheck accepts it", () => {
  const sections = [section(0, circle(30)), section(40, circle(1)), section(80, circle(1))];
  assert.throws(() => build(sections), /fold or self-intersect/);
  assert.ok(volume(k, build(sections, true).handle) > 0);
});
