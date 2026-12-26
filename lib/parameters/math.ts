import { limits, unitDimension, type Dimension, type Quantity, type Unit } from "./schema";
import type { Node } from "./parser";

const factors: Record<Unit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, rad: 1, deg: Math.PI / 180 };

function checked(value: number, dimension: Dimension): Quantity {
  if (!Number.isFinite(value) || Math.abs(value) > limits.magnitude)
    throw Error(`Non-finite result or magnitude exceeds ${limits.magnitude}.`);
  return Object.freeze({ value: value === 0 ? 0 : value, dimension });
}

function scaled(value: number, factor: number, dimension: Dimension, divide = false) {
  const result = divide ? value / factor : value * factor;
  if (result === 0 && value !== 0 && factor !== 0) throw Error("Numeric underflow.");
  return checked(result, dimension);
}

export function literal(value: number, unit?: Unit): Quantity {
  const dimension = unitDimension(unit);
  const raw = checked(value, dimension);
  return unit ? scaled(value, factors[unit], dimension) : raw;
}

export function inUnit(q: Quantity, unit: Unit): number {
  if (q.dimension !== unitDimension(unit)) throw Error(`Cannot display ${q.dimension} in ${unit}.`);
  return q.value / factors[unit];
}

function same(a: Quantity, b: Quantity) {
  if (a.dimension !== b.dimension) throw Error(`Incompatible dimensions: ${a.dimension} and ${b.dimension}.`);
}

function binary(op: "+" | "-" | "*" | "/", a: Quantity, b: Quantity) {
  const x = a.value, y = b.value;
  if (op === "+" || op === "-") {
    same(a, b);
    return checked(op === "+" ? x + y : x - y, a.dimension);
  }
  if (op === "*") {
    if (a.dimension !== "scalar" && b.dimension !== "scalar")
      throw Error(`Unsupported product: ${a.dimension} * ${b.dimension}.`);
    return scaled(x, y, a.dimension === "scalar" ? b.dimension : a.dimension);
  }
  if (y === 0) throw Error("Division by zero.");
  if (b.dimension !== "scalar") same(a, b);
  return scaled(x, y, b.dimension === "scalar" ? a.dimension : "scalar", true);
}

// Only accepts the parser's postorder output, never user-supplied executable code.
export function calculate(nodes: readonly Node[], values: ReadonlyMap<string, Quantity>): Quantity {
  const stack: Quantity[] = [];
  for (const node of nodes) {
    if ("ref" in node) {
      const q = values.get(node.ref);
      if (!q) throw Error(`Missing value for parameter ${node.ref}.`);
      stack.push(q);
    } else if ("decimal" in node) stack.push(literal(Number(node.decimal), node.unit));
    else if ("unary" in node) {
      const a = stack.pop()!;
      stack.push(node.unary === "-" ? checked(-a.value, a.dimension) : a);
    } else if ("binary" in node) {
      const right = stack.pop()!;
      stack.push(binary(node.binary, stack.pop()!, right));
    } else {
      const args = stack.splice(-node.count);
      for (const arg of args) same(args[0], arg);
      const extreme = node.call === "min" ? Math.min : Math.max;
      const value = node.call === "abs" ? Math.abs(args[0].value) : extreme(...args.map(q => q.value));
      stack.push(checked(value, args[0].dimension));
    }
  }
  return stack[0];
}
