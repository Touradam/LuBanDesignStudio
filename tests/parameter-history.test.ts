import assert from "node:assert/strict";
import { test } from "node:test";
import { commitParameters, current, decode, encode, finishKey, jump, storageKey } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { ProjectSlot } from "../lib/persistence";
import { blank, sample } from "../lib/sample";
import { legacyDocument } from "./legacy.fixture";

const input = { id: "w", name: "Width", dimension: "length", description: "Outer width",
  definition: { kind: "input", value: 12, unit: "cm" }, displayUnit: "in" } as const;
const named = commitParameters(blank(), "Dimensions", { create: [input,
  { id: "i", name: "Inner", dimension: "length", definition: "Width - 6 mm" }] });
const edited = commitParameters(named, "Rename", { edit: [{ id: "w", name: "HousingWidth" }], order: ["i", "w"] });

test("stable IDs, display units, descriptions, definitions and redo survive native persistence", () => {
  const text = encode(jump(edited, 1));
  const loaded = decode(text);
  assert.equal(loaded.format, "luban/11");
  assert.equal(loaded.index, 1);
  assert.deepEqual(current(loaded).parameters[0], input);
  const old = evaluate(current(loaded).parameters);
  const redo = evaluate(current(jump(loaded, 2)).parameters);
  assert.equal(old.formula("i"), "Width - 6 mm");
  assert.equal(redo.formula("i"), "HousingWidth - 6 mm");
  assert.equal(redo.value("i", "length"), 114);
  assert.deepEqual(redo.parameters[0], old.parameters[1]);
  assert.deepEqual(current(jump(loaded, 0)).parameters, []);
  assert.equal(encode(loaded), text);
  const changed = commitParameters(loaded, "Change", { edit: [{ id: "w", definition: { ...input.definition, value: 14 } }] });
  assert.equal(evaluate(current(changed).parameters).value("i", "length"), 134);
  assert.equal(current(changed).parameters[0].name, "Width");
  assert.equal(encode(loaded), text);
});

function inactive(parameters: unknown) {
  const [first, second] = named.revisions;
  return JSON.stringify({ ...named, index: 0, revisions: [first, { ...second, project: { ...second.project, parameters } }] });
}
const expr = (tokens: unknown[]) => ({ ...input, definition: { kind: "expression", tokens } });

test("untrusted active and inactive revisions require exact definitions, legal tokens and valid graphs", () => {
  for (const bad of [undefined, null, {}, [input, input], [input, { ...input, id: "b" }],
    [{ ...input, cache: 120 }], [{ ...input, dimension: "angle" }], [{ ...input, definition: { kind: "input", value: null } }],
    [expr([{ ref: "lost" }])], [expr([{ ref: "w" }])], [expr([])], [expr(["("])], [expr(["sqrt"])],
    [expr([{ op: "eval" }])], [expr([{ decimal: "NaN" }])], [expr([{ decimal: "4", unit: "ft" }])],
    [expr([{ decimal: "2" }])], [expr([{ decimal: "1", unit: "mm" }, "/", { decimal: "0" }])],
    [expr(Array(256).fill("+"))], [expr(["(".repeat(5000)])], [expr([{ ref: "w", name: "Width" }])]])
    assert.throws(() => decode(inactive(bad)));
  assert.throws(() => decode(inactive([input]).replace('"value":12', '"value":1e999')));
  assert.throws(() => decode(encode(named).replace("luban/11", "luban/8")), /require luban\/9/);
  assert.throws(() => decode(encode(blank()).replace("luban/11", "luban/4")), /require luban\/9/);
  assert.deepEqual(decode(JSON.stringify(legacyDocument(edited, 9))), edited);
  assert.throws(() => decode(encode(named).replace("luban/11", "luban/9")), /require luban\/10/);
  assert.deepEqual(decode(encode(edited).replace("luban/11", "luban/10")), edited);
});

test("v8 slot remains intact; invalid edits preserve the last autosave and rejected v10 bytes are recoverable", () => {
  const doc = jump(sample(), 2);
  const raw = JSON.stringify(legacyDocument(doc, 8));
  const slots = new Map([[finishKey, raw]]);
  const store = { getItem: (k: string) => slots.get(k) ?? null, setItem: (k: string, v: string) => slots.set(k, v) };
  const slot = new ProjectSlot();
  assert.deepEqual(slot.read(store), doc);
  assert.ok(slot.legacy);
  slot.accept();
  slot.write(store, encode(named));
  assert.throws(() => slot.write(store, encode(commitParameters(named, "Bad", {
    edit: [{ id: "w", definition: "Inner" }],
  }))), /Circular/);
  assert.equal(slots.get(storageKey), encode(named));
  const corrupt = inactive([expr([{ ref: "missing" }])]);
  slots.set(storageKey, corrupt);
  const rejected = new ProjectSlot();
  assert.throws(() => rejected.read(store), /Missing/);
  assert.equal(rejected.raw, corrupt);
  rejected.write(store, encode(doc));
  assert.ok([...slots].some(([k, v]) => k.startsWith("luban:recovery:") && v === corrupt));
  assert.equal(slots.get(finishKey), raw);
});
