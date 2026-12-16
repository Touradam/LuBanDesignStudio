import assert from "node:assert/strict";
import type { Constraint } from "../lib/constraint-schema";
import type { Entity, XY } from "../lib/sketch";
import { solve } from "../lib/solver";

// Equal-size changes on separated oblique segments versus a fully dimensioned
// staircase. In the staircase a change to the first step moves every successor.
export function fixture(count: number, connected: boolean, resized = true) {
  const entities: Entity[] = [], constraints: Constraint[] = [];
  let start: XY = [0, 0];
  for (let i = 0; i < count; i++) {
    const entity = String(i), vertical = i % 2 !== 0;
    const [x, y] = start;
    const b: XY = !connected ? [x + 3, y + 4] : vertical ? [x, y + 5] : [x + 5, y];
    entities.push({ id: entity, kind: "line", a: start, b, construction: false });
    if (connected) {
      constraints.push({ version: 1, id: `axis${i}`, type: vertical ? "vertical" : "horizontal", refs: [{ entity }] });
      if (i) constraints.push({ version: 1, id: `join${i}`, type: "coincident",
        refs: [{ entity: String(i - 1), anchor: "b" }, { entity, anchor: "a" }] });
      else constraints.push({ version: 1, id: "origin", type: "fixed", refs: [{ entity, anchor: "a" }], target: [0, 0] });
    }
    constraints.push({ version: 1, id: `length${i}`, type: "length", refs: [{ entity }],
      value: !resized || i && connected ? 5 : 7, label: [x, y + 10] });
    start = connected ? b : [x + 10, y];
  }
  return { entities, constraints };
}

if (import.meta.main) for (const count of [10, 50, 100, 250, 500]) for (const connected of [false, true]) {
  const { entities, constraints } = fixture(count, connected);
  const samples: number[] = [];
  let maxSteps = 0;
  for (let run = -5; run < 30; run++) {
    const start = performance.now();
    const result = solve(entities, constraints);
    if (run >= 0) samples.push(performance.now() - start);
    maxSteps = Math.max(maxSteps, result.iterations);
    assert.equal(result.dof, connected ? 0 : 3 * count);
    const end = result.entities.at(-1);
    if (connected) assert.ok(end?.kind === "line" && end.b[0] === 5 * count / 2 + 2);
  }
  samples.sort((a, b) => a - b);
  console.log(`${count} ${connected ? "chain" : "simple"}: median ${samples[14].toFixed(2)} ms, p95 ${samples[28].toFixed(2)} ms, max iterations ${maxSteps}`);
}
