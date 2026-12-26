import type { BodyChange } from "../../lib/boolean";
import type { Combine } from "../../lib/features";
import type { Project } from "../../lib/model";

export const operations = { union: "Union", subtract: "Subtract", intersect: "Intersect" } as const;

export function stateName(project: Project, id: string) {
  const f = project.features.find(f => `${f.kind}:${f.target}` === id);
  if (!f) return id;
  if ("name" in f) return f.name;
  const body = project.parts.find(p => p.id === (f.kind === "extrude" ? f.output : f.target));
  return `${body?.name} · ${f.kind === "extrude" ? "New Body" : body?.shape.kind}`;
}

export function Volumes({ change, operation, units }: {
  change: BodyChange; operation: Combine["operation"]; units: "mm" | "in";
}) {
  const factor = units === "mm" ? 1 : 25.4 ** 3;
  const rows = [["Target input", change.before], ["Tool input", change.toolVolume], ["Common", change.overlap],
    [operation === "union" ? "Added" : "Removed", Math.abs(change.after - change.before)], ["Result", change.after]] as const;
  return <dl className="combine-volumes">{rows.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{(value / factor).toLocaleString("en", { maximumSignificantDigits: 9 })} {units}³</dd></div>)}</dl>;
}
