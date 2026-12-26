import assert from "node:assert/strict";
import { test } from "node:test";
import { OcctKernel } from "occt-wasm";
import { regenerate } from "../lib/geometry";
import { commitParameters, current, decode, encode, type Document } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { blank } from "../lib/sample";
import { Enclosure } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";

const independent = {
  EnclosureWidth: 120, EnclosureDepth: 80, BaseHeight: 32, WallThickness: 3, FloorThickness: 3,
  LidThickness: 3, ExternalRadius: 5, BossDiameter: 8, MountingHoleDiameter: 3,
};
const formulas = {
  CavityWidth: "EnclosureWidth - 2 * WallThickness", CavityDepth: "EnclosureDepth - 2 * WallThickness",
  PocketDepth: "BaseHeight - FloorThickness", InternalRadius: "ExternalRadius - WallThickness",
  LidWidth: "EnclosureWidth", LidDepth: "EnclosureDepth", LidRadius: "ExternalRadius",
  AssembledHeight: "BaseHeight + LidThickness",
};
const expected = {
  ...independent, CavityWidth: 114, CavityDepth: 74, PocketDepth: 29, InternalRadius: 2,
  LidWidth: 120, LidDepth: 80, LidRadius: 5, AssembledHeight: 35,
};
const mm = (value: number) => ({ kind: "input", value, unit: "mm" } as const);
const fields = (name: string) => ({ id: `id_${name}`, name, dimension: "length" as const, description: `Enclosure: ${name}` });
const attach = (doc: Document) => commitParameters(doc, "Design intent", { create: [
  ...Object.entries(independent).map(([name, value]) => ({ ...fields(name), definition: mm(value) })),
  ...Object.entries(formulas).map(([name, definition]) => ({ ...fields(name), definition })),
] });
const baseline = attach(blank());
function verify(doc: Document, changes: Partial<typeof expected> = {}) {
  const result = evaluate(current(doc).parameters);
  for (const [key, value] of Object.entries({ ...expected, ...changes }))
    assert.equal(result.value(`id_${key}`, "length"), value, key);
  return result;
}

test("enclosure mathematics: baseline and independent examinations A to D preserve all unaffected quantities", () => {
  verify(baseline);
  for (const [key, value, derived] of [
    ["EnclosureWidth", 140, { CavityWidth: 134, LidWidth: 140 }],
    ["BaseHeight", 42, { PocketDepth: 39, AssembledHeight: 45 }],
    ["ExternalRadius", 6, { InternalRadius: 3, LidRadius: 6 }],
    ["WallThickness", 4, { CavityWidth: 112, CavityDepth: 72, InternalRadius: 1 }],
  ] as const) {
    const doc = commitParameters(baseline, key, { edit: [{ id: `id_${key}`, definition: mm(value) }] });
    verify(doc, { [key]: value, ...derived });
  }
  verify(baseline);
});

test("enclosure mathematics E to G: rename by ID, reject a cycle atomically and reopen every definition", () => {
  const renamed = commitParameters(baseline, "Rename", { edit: [{ id: "id_EnclosureWidth", name: "HousingWidth" }] });
  const saved = encode(renamed);
  const view = verify(renamed);
  assert.equal(view.formula("id_CavityWidth"), "HousingWidth - 2 * WallThickness");
  assert.equal(view.formula("id_LidWidth"), "HousingWidth");
  assert.throws(() => commitParameters(renamed, "Cycle", { edit: [
    { id: "id_WallThickness", definition: mm(4) },
    { id: "id_EnclosureWidth", definition: "CavityWidth + 2 * WallThickness" },
  ] }), /CavityWidth → HousingWidth → CavityWidth/);
  assert.equal(encode(renamed), saved);
  const reopened = decode(saved);
  assert.deepEqual(reopened, renamed);
  assert.deepEqual(verify(reopened).dependencies("id_CavityWidth"), ["id_EnclosureWidth", "id_WallThickness"]);
});

test("unbound enclosure parameters leave CAD recipes, OCCT solids and worker build count unchanged", async () => {
  const kernel = await OcctKernel.init();
  const builds: string[] = [];
  const engine = evaluator(kernel, undefined, builds);
  try {
    const { doc } = await Enclosure.build(engine);
    const original = await regenerate(doc, engine);
    const count = builds.length;
    assert.ok(count > 0);
    const changed = commitParameters(attach(doc), "Width", { edit: [{ id: "id_EnclosureWidth", definition: mm(140) }] });
    const loaded = decode(encode(changed));
    verify(loaded, { EnclosureWidth: 140, CavityWidth: 134, LidWidth: 140 });
    assert.deepEqual({ ...current(loaded), parameters: [] }, current(doc));
    const replay = await regenerate(loaded, engine);
    for (const [id, volume] of [["base", 63282.46282264366], ["lid", 27655.61944901924]] as const) {
      assert.ok(Math.abs(replay.scene.get(id)!.volume - volume) < 1e-6);
      assert.equal(replay.scene.get(id), original.scene.get(id));
    }
    assert.equal(builds.length, count);
    assert.equal(kernel.shapeCount, 0);
  } finally { engine.dispose(); kernel[Symbol.dispose](); }
});
