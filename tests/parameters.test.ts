import assert from "node:assert/strict";
import { test } from "node:test";
import { definitions, limits } from "../lib/parameters/schema";

const width = { id: "w", name: "Width", dimension: "length", displayUnit: "in",
  definition: { kind: "input", value: 120, unit: "mm" } } as const;

test("parameter names are exact, case-sensitive identifiers; IDs and names are unique", () => {
  for (const name of ["Length", "HousingHeight", "PCB_Offset", "BossDiameter1", "width", "W".repeat(64)])
    assert.equal(definitions.parse([width, { ...width, id: "b", name }])[1].name, name);
  for (const name of ["", "123Width", "Wall Thickness", "Width+", " Width", "Width ", "_w", "W".repeat(65),
    "mm", "cm", "in", "m", "deg", "rad", "abs", "min", "max", "Infinity", "NaN"])
    assert.throws(() => definitions.parse([{ ...width, name }]));
  assert.throws(() => definitions.parse([width, { ...width, id: "b" }]), /Duplicate parameter name/);
  assert.throws(() => definitions.parse([width, { ...width, name: "Height" }]), /Duplicate parameter ID/);
});

test("definition metadata, immutable snapshots and early collection limits", () => {
  const result = definitions.parse([width]);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result[0]) && Object.isFrozen(result[0].definition));
  for (const patch of [{ cached: 120 }, { description: "x".repeat(257) }, { displayUnit: "deg" }, { id: "" },
    { definition: { kind: "input", value: 42 } }, { definition: { ...width.definition, value: Infinity } }])
    assert.throws(() => definitions.parse([{ ...width, ...patch }]));
  assert.throws(() => definitions.parse(Array(limits.parameters + 1).fill(width)), /512/);
  const large = Array.from({ length: 512 }, (_, i) =>
    ({ ...width, id: String(i), name: `A${i}`, description: "x".repeat(256) }));
  assert.throws(() => definitions.parse(large), /bytes/);
});
