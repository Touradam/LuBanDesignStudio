import assert from "node:assert/strict";
import { test } from "node:test";
import { definitions, limits } from "../lib/parameters/schema";
import { preview } from "../lib/parameters/edit";
import { evaluate } from "../lib/parameters/graph";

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
  assert.throws(() => definitions.parse(large.map(p => ({ ...p, description: "寬".repeat(80) }))), /bytes/);
  const malformed = { ...width, definition: { kind: "expression", tokens: ["?"] } };
  const resultOfBatch = definitions.safeParse(Array(limits.parameters).fill(malformed));
  assert.equal(resultOfBatch.error?.issues.length, 1);
});

const expr = (id: string, definition: string) => ({ id, name: id, definition, dimension: "length" as const });
const base = preview([], { create: [
  expr("Half", "Inner / 2"), expr("Inner", "Width - 2 * Wall"),
  expr("Shared", "Width + Half + Half"), expr("Wall", "3 mm"), width,
] });

test("forward references, shared dependencies, deterministic order, inspection and dimension gate", () => {
  assert.deepEqual(base.dependencies("Shared"), ["Half", "w"]);
  assert.deepEqual(base.usedBy("w"), ["Inner", "Shared"]);
  assert.deepEqual(base.affected("w"), ["Inner", "Half", "Shared"]);
  assert.equal(base.references, 6);
  assert.equal(base.value("Shared", "length"), 234);
  assert.throws(() => base.value("Half", "angle"), /expected angle/);
  assert.throws(() => base.value("none", "scalar"), /Missing/);
  for (let i = 0; i < 100; i++) {
    const result = evaluate([...base.parameters].reverse());
    assert.deepEqual(result.order, base.order);
    assert.equal(result.value("Shared", "length"), 234);
  }
});

test("candidate edits reuse unchanged definitions; rename and reorder do not rebind old references", () => {
  const edited = preview(base.parameters, {
    edit: [{ id: "w", name: "HousingWidth", displayUnit: "cm", definition: { ...width.definition, value: 140 } }],
    order: [...base.order].reverse(),
  });
  assert.equal(edited.formula("Inner"), "HousingWidth - 2 * Wall");
  assert.deepEqual(edited.parameters.map(p => p.id), [...base.order].reverse());
  assert.equal(edited.parameters.find(p => p.id === "Inner"), base.parameters[1]);
  const inner = base.parameters[1].definition;
  assert.ok(inner.kind === "expression" && Object.isFrozen(inner.tokens) && Object.isFrozen(inner.tokens[0]));
  assert.equal(edited.value("Inner", "length"), 134);
  assert.equal(edited.value("Half", "length"), 67);
  const reused = preview(edited.parameters, { create: [expr("other", "1mm")], edit: [{ id: "Wall", name: "Width" }] });
  assert.equal(reused.formula("Inner"), "HousingWidth - 2 * Width");
  assert.equal(reused.value("Inner", "length"), 134);
  assert.equal(base.value("Half", "length"), 57);
  assert.throws(() => preview(base.parameters, { order: ["w", "w"] }));
});

test("failed batch changes roll back; retirement requires explicit rebinding or removal of dependents", () => {
  const before = JSON.stringify(base.parameters);
  for (const definition of ["1", "Missing + 1mm", "1mm / 0", "abs()", "Width + 10mm", "Half"]) {
    assert.throws(() => preview(base.parameters, { edit: [
      { id: "Wall", definition: "4 mm" }, { id: "w", definition },
    ] }));
  }
  assert.throws(() => preview(base.parameters, { remove: ["w"], create: [{ ...width, id: "new" }] }), /still references/);
  assert.throws(() => preview([], { create: [expr("A", "A")] }), /A → A/);
  assert.throws(() => preview([], { create: [expr("B", "C+1mm"), expr("C", "A"), expr("A", "B")] }), /A → B → C → A/);
  assert.equal(JSON.stringify(base.parameters), before);
  const retired = preview(base.parameters, { remove: ["Wall"], edit: [{ id: "Inner", definition: "Width-6mm" }] });
  assert.equal(retired.value("Inner", "length"), 114);
  assert.equal(retired.parameters.length, 4);
});

test("depth is checked even when earlier nodes were resolved, repeated references count against budget", () => {
  const chain = Array.from({ length: limits.depth }, (_, i) => expr(`P${i}`, i ? `P${i-1}+1mm` : "1mm"));
  const accepted = preview([], { create: chain });
  assert.equal(accepted.value("P63", "length"), 64);
  assert.throws(() => preview(accepted.parameters, { create: [expr("Z", "P63")] }), /depth/);
  const many = Array.from({ length: 65 }, (_, i) => expr(`P${i}`, Array(64).fill("Width").join("+")));
  assert.throws(() => preview([], { create: [width, ...many] }), /references/);
});
