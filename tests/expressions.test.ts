import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenize, parse, format } from "../lib/parameters/parser";
import { calculate, inUnit, literal } from "../lib/parameters/math";
import { limits } from "../lib/parameters/schema";

const names = new Map([["Width", "x"], ["Width2", "y"]]);
const run = (s: string) => calculate(parse(tokenize(s, names)), new Map([["x", literal(120, "mm")]]));

test("bound tokens preserve grouping and exact decimal spelling across a rename", () => {
  const tokens = tokenize("Width2 - (Width - .30mm)", names);
  assert.deepEqual(tokens, [{ ref: "y" }, "-", "(", { ref: "x" }, "-", { decimal: ".30", unit: "mm" }, ")"]);
  const text = format(tokens, new Map([["x", "HousingWidth"], ["y", "Width2"]]));
  assert.equal(text, "Width2 - (HousingWidth - .30 mm)");
  assert.deepEqual(tokenize(text, new Map([["HousingWidth", "x"], ["Width2", "y"]])), tokens);
  assert.throws(() => format(tokens, new Map()), /Missing/);
});

test("precedence, associativity, nested signs and grouping", () => {
  for (const [s, value] of Object.entries({
    "1 + 2 * 3": 7, "(1 + 2) * 3": 9, "20 / 5 / 2": 2, "9-3-2": 4, "9-(3-2)": 8,
    "-(-+.5 * 2.)": 1, "120 mm / 60 mm": 2, "max(1, min(4,2,3), abs(-1))": 2,
  })) assert.deepEqual(run(s), { value, dimension: "scalar" });
});

test("canonical mm and rad values, dimensionless scaling, signed offsets and display conversions", () => {
  for (const [s, value] of Object.entries({
    "100 mm + 20 mm": 120, "10cm + 20mm": 120, "2 in + 10 mm": 60.8, "Width / 2": 60,
    "3*5mm": 15, "5 mm * 3": 15, "-(Width + 3 mm)": -123, "min(1m, 102 cm, 1010mm)": 1000,
    "abs(-5mm)": 5, "max(1mm,2cm)": 20, "(Width/7)*7": 120,
  })) assert.deepEqual(run(s), { value, dimension: "length" });
  assert.deepEqual(run("180deg + 1rad"), { value: Math.PI + 1, dimension: "angle" });
  assert.equal(inUnit(run("180deg / 2"), "deg"), 90);
  assert.equal(inUnit(run("25.4mm"), "in"), 1);
  assert.throws(() => inUnit(run("1mm"), "rad"));
});

test("invalid syntax, tokens, dimensions, overflow and unsafe expressions fail closed", () => {
  for (const s of ["", ".", "1..2", "1 2", "4mm cm", "()", "2(", "(2", "3)", "-", "2+", "2(3)",
    "max(1,)", "min(1)", "abs()", "abs(1,2)", "abs 3", "min(1 2)", "sqrt(4)", "Width.value", "a[0]",
    "1e5", "3 ** 2", "1;2", "2^3", "constructor()", "this", "1ft", "1mm+20degrees", "1mm+20deg",
    "1mm+2", "2/1mm", "2mm/1deg", "1mm*2mm", "1rad*1mm", "min(1mm,1)", "UnknownDimension*5",
    "1000000000000m", "10000000 * 10000000 / 1000", "9".repeat(33)])
    assert.throws(() => run(s), Error, s);
  assert.throws(() => run("10mm / (2-2)"), /Division by zero/);
  assert.throws(() => literal(NaN), /finite/);
  assert.throws(() => literal(Infinity), /finite/);
  assert.throws(() => literal(Number.MIN_VALUE, "deg"), /underflow/);
  assert.throws(() => calculate(parse(tokenize("1/Width", names)), new Map([["x", literal(Number.MIN_VALUE)]])), /finite/);
});

test("length, token count, node count and nesting are independently bounded", () => {
  assert.throws(() => run(" ".repeat(limits.characters + 1)), /characters/);
  assert.throws(() => run("+".repeat(limits.tokens + 1)), /tokens/);
  assert.throws(() => run(Array(66).fill("1").join("+")), /nodes/);
  assert.throws(() => run("-".repeat(33) + "1"), /Nesting/);
  assert.throws(() => run("abs(".repeat(33) + "1" + ")".repeat(33)), /Nesting/);
  assert.equal(run("(".repeat(32) + "1" + ")".repeat(32)).value, 1);
});
