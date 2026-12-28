import { addBody, box, commit, current, cylinder, zero, type Document, type Material, type Part, type Shape, type Vector } from "./model";
import { sourceFeatures } from "./features";

export function blank(name = "Untitled design"): Document {
  const sources = { name, parts: [], sketches: [] };
  const project = { ...sources, parameters: Object.freeze([]), bindings: Object.freeze([]), features: sourceFeatures(sources) };
  return { format: "luban/13", projectId: crypto.randomUUID(), revisions: [{ label: "New project", project }], index: 0 };
}

// The starter is built from exactly the same editable recipes as user geometry.
export function sample(): Document {
  let doc = blank("Field Hub");
  let group = "Housing";
  let parts: Part[] = [];
  const add = (id: string, name: string, shape: Shape, position: Vector, material: Material, rotation = zero) =>
    parts.push({ id, name, group, shape, position, rotation, material, visible: true });
  function stage(label: string) {
    const project = current(doc);
    doc = commit(doc, label, parts.reduce(addBody, project));
    parts = [];
  }
  add("base", "Lower housing", box(164, 106, 34, 7, 0, { rim: 10, floor: 4 }), [0, 0, 21], "Graphite");
  stage("Base body");
  add("seal", "Perimeter seal", box(156, 98, 2.8, 1.2, 0, { rim: 6, floor: 0 }), [0, 0, 39.4], "Safety orange");
  stage("Seal");
  add("lid", "Top cover", box(164, 106, 14, 6, 10), [0, 0, 47.8], "Aluminum");
  stage("Vented cover");

  group = "Interface";
  const front: Vector = [90, 0, 0];
  add("plate", "Interface plate", box(120, 19, 3, 1.4), [0, -54.5, 21], "ABS", front);
  add("rim", "Power collar", cylinder(15, 5, 10), [-45, -58.5, 21], "Safety orange", front);
  add("jack", "DC socket", cylinder(10, 4, 6), [-45, -58, 21], "Titanium", front);
  for (const x of [-17, 6]) {
    add(`trim${x}`, "Port bezel", box(16, 8, 1.6, 0.7), [x, -56.8, 21], "Aluminum", front);
    add(`port${x}`, "Port insert", box(13, 5, 1, 0.4), [x, -58.1, 21], "ABS", front);
  }
  add("light", "Status light", cylinder(4, 1.2), [30, -56.6, 21], "Teal", front);
  add("switch", "Power button", cylinder(10, 3), [46, -57.5, 21], "Safety orange", front);
  stage("Front I/O");

  group = "Hardware";
  let index = 0;
  for (const x of [-68, 68]) for (const y of [-39, 39]) {
    index++;
    add(`cap${index}`, `Socket cap ${index}`, cylinder(8, 1.6, 3.5), [x, y, 55.6], "Graphite");
    add(`foot${index}`, `Rubber foot ${index}`, cylinder(14, 4), [x, y, 2], "ABS");
  }
  stage("Hardware");
  return doc;
}
