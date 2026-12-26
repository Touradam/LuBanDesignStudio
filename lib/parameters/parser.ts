import { functions, limits, symbols, units, type Token } from "./schema";

export function tokenize(source: string, names: ReadonlyMap<string, string>): readonly Token[] {
  if (source.length > limits.characters) throw Error(`Expression exceeds ${limits.characters} characters.`);
  const result: Token[] = [];
  const scan = /\s+|[A-Za-z][A-Za-z0-9_]*|[0-9]+(?:\.[0-9]*)?|\.[0-9]+|./gy;
  for (const match of source.matchAll(scan)) {
    const word = match[0];
    if (!word.trim()) continue;
    const symbol = symbols.find(s => s === word) ?? functions.find(f => f === word);
    const unit = units.find(u => u === word);
    if (symbol) result.push(symbol);
    else if (unit) {
      const last = result.at(-1);
      if (typeof last !== "object" || !("decimal" in last) || last.unit)
        throw Error(`Unit ${unit} must follow a number.`);
      result[result.length - 1] = { ...last, unit };
    } else if (/^[.0-9]/.test(word) && word !== ".") {
      if (word.length > 32) throw Error("Decimal literal exceeds 32 characters.");
      result.push({ decimal: word });
    } else if (/^[A-Za-z]/.test(word)) {
      const ref = names.get(word);
      if (!ref) throw Error(`Unknown parameter or unit "${word}" at character ${match.index + 1}.`);
      result.push({ ref });
    } else throw Error(`Unexpected "${word}" at character ${match.index + 1}.`);
    if (result.length > limits.tokens) throw Error(`Expression exceeds ${limits.tokens} tokens.`);
  }
  return result;
}

type Op = "+" | "-" | "*" | "/";
export type Node =
  | Exclude<Token, string>
  | { unary: "+" | "-" }
  | { binary: Op }
  | { call: typeof functions[number]; count: number };

// Precedence climbing emits postorder nodes for stack evaluation. Left-associative
// runs iterate; only nested groups, signs, calls and higher precedence recurse.
export function parse(tokens: readonly Token[]): readonly Node[] {
  const nodes: Node[] = [];
  let pos = 0;
  function fail(reason: string): never { throw Error(`${reason} at token ${pos + 1}.`); }
  function close() {
    if (tokens[pos] !== ")") fail("Expected ')'");
    pos++;
  }
  function expression(depth: number, min = 1) {
    if (depth > limits.nesting) fail(`Nesting exceeds ${limits.nesting}`);
    const t = tokens[pos];
    if (t === undefined) fail("Expected a value");
    pos++;
    if (typeof t === "object") nodes.push(t);
    else if (t === "+" || t === "-") {
      expression(depth + 1, 3);
      nodes.push({ unary: t });
    } else if (t === "(") {
      expression(depth + 1);
      close();
    } else if (t === "abs" || t === "min" || t === "max") {
      if (tokens[pos] !== "(") fail(`Expected '(' after ${t}`);
      pos++;
      let count = 0;
      do {
        if (count) pos++;
        expression(depth + 1);
        count++;
      } while (tokens[pos] === ",");
      close();
      if (t === "abs" ? count !== 1 : count < 2) fail(`${t} expects ${t === "abs" ? "one argument" : "at least two arguments"}`);
      nodes.push({ call: t, count });
    } else {
      pos--;
      fail("Expected a value");
    }
    for (;;) {
      const op = tokens[pos];
      if (op !== "+" && op !== "-" && op !== "*" && op !== "/") break;
      const precedence = op === "+" || op === "-" ? 1 : 2;
      if (precedence < min) break;
      pos++;
      expression(depth, precedence + 1);
      nodes.push({ binary: op });
    }
    if (nodes.length > limits.nodes) fail(`Expression exceeds ${limits.nodes} nodes`);
  }
  expression(0);
  if (pos !== tokens.length) fail("Expected an operator or end of expression");
  return nodes;
}

export function format(tokens: readonly Token[], namesById: ReadonlyMap<string, string>) {
  let text = "", unary = false;
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1];
    const prefix = (t === "+" || t === "-") && (!prev || (typeof prev === "string" && prev !== ")"));
    const call = t === "(" && functions.some(f => f === prev);
    if (i && !unary && prev !== "(" && t !== ")" && t !== "," && !call) text += " ";
    if (typeof t === "string") text += t;
    else if ("decimal" in t) text += t.decimal + (t.unit ? ` ${t.unit}` : "");
    else {
      const name = namesById.get(t.ref);
      if (!name) throw Error(`Missing parameter ID: ${t.ref}.`);
      text += name;
    }
    unary = prefix;
  });
  if (text.length > limits.characters) throw Error(`Formatted expression exceeds ${limits.characters} characters.`);
  return text;
}
