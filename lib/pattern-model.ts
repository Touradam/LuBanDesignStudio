import { featureId, type Feature, type Pattern } from "./features";
import type { Part, Project } from "./model";
import { instanceId, patternSchema, slots } from "./patterns";

// Materialize only the output identities. Never save generated B-reps or
// expand the graph into one copy of the upstream feature history per slot.
export function syncInstances(project: Project): Project {
  const outputs = new Map(project.parts.filter(p => p.shape.kind === "Instance").map(p => [p.id, p]));
  const parts = project.parts.filter(p => !outputs.has(p.id));
  const features: Feature[] = [];
  for (const f of project.features) {
    if (f.kind === "body" && outputs.has(f.target)) continue;
    features.push(f);
    if (f.kind !== "pattern" || f.operation !== "copies") continue;
    const seed = parts.find(p => p.id === f.seed);
    if (!seed) throw Error(`${f.name}: missing source.`);
    for (const slot of slots(patternSchema.parse(f.spec))) {
      const id = instanceId(f.target, slot);
      const part: Part = outputs.get(id) ?? {
        id, name: `${f.name.slice(0, 54)} ${slot}`, group: seed.group, visible: true, material: seed.material,
        shape: { kind: "Instance", pattern: f.target, slot }, position: [0, 0, 0], rotation: [0, 0, 0],
      };
      parts.push(part);
      features.push({ kind: "body", target: id, inputs: [featureId(f)] });
    }
  }
  return { ...project, parts, features };
}

export function setPatternValues(f: Pattern, values: Map<string, number>): Pattern {
  const read = (key: string, fallback: number) => values.get(`${featureId(f)}:${key}`) ?? fallback;
  const s = f.spec;
  if (s.kind === "mirror") {
    const offset = values.get(`${featureId(f)}:offset`);
    return offset === undefined ? f : { ...f, spec: patternSchema.parse({ ...s, offset }) };
  }
  const count = read("count", s.count);
  const spec = s.kind === "circular" ? { ...s, count, angle: read("angle", s.angle) }
    : { ...s, count, spacing: read("spacing", s.spacing), ...(s.second && {
      second: { ...s.second, count: read("rows", s.second.count), spacing: read("pitch", s.second.spacing) },
    }) };
  const parsed = patternSchema.safeParse(spec);
  if (!parsed.success) throw Error(`${f.name}: ${parsed.error.issues[0].message}`);
  return { ...f, spec: parsed.data };
}
