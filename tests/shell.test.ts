import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { adapter } from "../lib/kernel";
import { box, commit, commitParameters, current, cylinder, decode, encode, jump, patternKey, putMachining, storageKey } from "../lib/model";
import { ProjectSlot } from "../lib/persistence";
import { captureReference } from "../lib/references";
import { planarSchema } from "../lib/reference-schema";
import { blank } from "../lib/sample";
import { assembly, part, sketchOn } from "./combine.fixture";
import { evaluator } from "./finish.fixture";
import type { ShellStep } from "../lib/shell";

let k: OcctKernel;
before(async () => { k = await OcctKernel.init(); });
after(() => { assert.equal(k.shapeCount, 0); k[Symbol.dispose](); });
const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-6, `${a} vs ${b}`);
function shell(thickness: number, openings = ["Z+"], direction: ShellStep["direction"] = "inward", tube = false) {
  return adapter(k).build({ kind: "Chain", root: "body:A", base: tube ? cylinder(40,50) : box(120,80,32),
    steps: [{ operation: "shell", input: "body:A", target: "skin", openings, thickness, direction }] });
}

test("Shell A/B: exact box wall, floor, opening, cavity extents and multiple removals", () => {
  for (const t of [3,4]) {
    const s = shell(t);
    near(s.volume, t === 3 ? 62556 : 81408);
    const floor = s.topology.face.find(f => f.role === "wall:skin:Z-")!;
    near(floor.bounds.xmax-floor.bounds.xmin, 120-2*t);
    near(floor.bounds.ymax-floor.bounds.ymin, 80-2*t);
    near(s.bounds.zmax-floor.centroid[2], 32-t);
    near(floor.normal![2], 1);
    assert.equal(s.topology.face.find(f => f.role === "rim:skin:Z+")!.boundaries, 2);
    near(shell(t, ["Z+", "Z-"]).volume, (120*80-(120-2*t)*(80-2*t))*32);
  }
  near(shell(3, ["Z+"], "outward").volume, 126*86*35-120*80*32);
});
test("Shell C: analytic cylindrical offsets, failure recovery and cleanup", () => {
  const tube = shell(3, ["Z+"], "inward", true);
  near(tube.volume, Math.PI*(400*50-289*47));
  near(tube.topology.face.find(f => f.role === "wall:skin:barrel")!.radius!, 17);
  near(shell(3, ["Z+"], "outward", true).volume, Math.PI*(529*53-400*50));
  for (const t of [0, -2, 32, 45]) assert.throws(() => shell(t));
  for (const openings of [[], ["Z-", "Z-"], ["missing"]]) assert.throws(() => shell(3, openings));
  near(shell(3).volume, 62556);
  assert.equal(k.shapeCount, 0);
});

test("Named thickness drives an attached floor sketch and preserves the accepted shell on failure", async () => {
  const engine = evaluator(k);
  const p = assembly(part("A", box(120,80,32)));
  const t = (await engine.build(p)).get("A")!.topology;
  const face = planarSchema.parse(captureReference(p, "A", t, t.face.find(f => f.role === "Z+")!));
  const shell = putMachining(p, { kind: "shell", operation: "shell", target: "skin", name: "Shell", body: "A",
    inputs: ["body:A"], direction: "inward", faces: [face], sizes: { thickness: 3 } });
  const supported = await sketchOn(engine, shell, "A", "wall:skin:Z-", "mount");
  const base = commitParameters(commit(blank(), "Skin", supported), "Link", { create: [
    { id: "t", name: "Wall", dimension: "length", definition: { kind: "input", value: 3, unit: "mm" } },
  ] }, [{ target: "shell:skin:thickness", parameter: "t" }]);
  const resize = (value: number) => current(commitParameters(base, "Edit", {
    edit: [{ id: "t", definition: { kind: "input", value, unit: "mm" } }],
  }));
  const scene = await engine.build(resize(4));
  near(scene.get("A")!.volume, 81408);
  near(scene.attachments.get("mount")!.body.origin[2], -12);
  await assert.rejects(engine.build(resize(60)));
  near((await engine.build(current(base))).get("A")!.volume, 62556);
  const raw = encode(jump(base, 0));
  assert.throws(() => decode(raw.replace("luban/15", "luban/12")), /require luban\/13/);
  assert.throws(() => decode(raw.replace("shell:skin:thickness", "shell:missing:thickness")));
  const reopened = decode(raw);
  await engine.verifyHistory(reopened);
  assert.deepEqual(jump(reopened, base.index), base);
  engine.dispose();
});

test("luban/12 migration retains the previous autosave bytes", () => {
  const doc = commit(blank(), "Stock", assembly(part("A", box(120,80,32))));
  const original = encode(doc).replace("luban/15", "luban/12");
  const bytes = new Map([[patternKey, original]]);
  const store = { getItem: (key: string) => bytes.get(key) ?? null,
    setItem: (key: string, text: string) => bytes.set(key, text) };
  const slot = new ProjectSlot();
  assert.deepEqual(slot.read(store), doc);
  assert.ok(slot.legacy);
  slot.accept();
  slot.write(store, encode(doc));
  assert.equal(bytes.get(patternKey), original);
  assert.equal(bytes.get(storageKey), encode(doc));
});
