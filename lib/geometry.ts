import { revolution } from "./revolve";
import type { Recipe, Solid } from "./kernel";
import { current, encode, message, type Document, type Project } from "./model";
import { featureId, latestState, orderFeatures, sketchInput, sourceId } from "./features";
import { resolveRegion, type Region } from "./regions";
import { frameOf, type Entity } from "./sketch";
import { datumReference, resolveDatum, type DatumSources } from "./construction";
import { boundaryPaths, EvaluatedScene, resolveSupport, toolFrame } from "./support";
import type { FormRecipe } from "./boolean";
import { Matrix4, Vector3 } from "three";
import { datums, instanceId, instances } from "./patterns";
import { edgeState } from "./reference-schema";
import { resolveReference } from "./references";
import { placement, rows } from "./placement";
import type { RepeatStep } from "./repetition";
import type { Pattern } from "./features";

export type SceneData = EvaluatedScene;
export async function regenerate(doc: Document, engine: Pick<Geometry, "build">) {
  const text = encode(doc);
  const scene = await engine.build(current(doc));
  return { doc, scene, text };
}

// One transaction in flight. The editor keeps the previous scene until every
// missing recipe has been successfully evaluated by the same worker.
export type Job = { recipe: Recipe; name: string };
interface Backend {
  analyze(entities: Entity[]): Promise<Region[]>;
  build(jobs: Job[]): Promise<Solid[]>;
  dispose(): void;
}
class CadWorker implements Backend {
  private worker?: Worker;
  private cancel?: (error: Error) => void;
  private sequence = 0;

  dispose() {
    this.sequence++;
    this.cancel?.(new Error("Cancelled"));
    this.worker?.terminate();
    this.worker = undefined;
  }

  analyze(entities: Entity[]) { return this.compute<Region[]>({ entities }); }
  build(jobs: Job[]) { return this.compute<Solid[]>({ jobs }); }
  private async compute<T>(query: { entities: Entity[] } | { jobs: Job[] }) {
    if (this.cancel) throw Error("An operation is still running.");
    const worker = this.worker ??= new Worker(new URL("./geometry.worker.ts", import.meta.url), { type: "module" });
    const token = ++this.sequence;
    let timer: number | undefined;
    try {
      return await new Promise<T>((resolve, reject) => {
        this.cancel = reject;
        timer = window.setTimeout(() => reject(Error("Geometry timed out. Try a simpler shape.")), 45000);
        worker.onmessage = ({ data }) => {
          if (data.token !== token || token !== this.sequence) return;
          if (data.error) reject(Error(data.error)); else resolve(data.result);
        };
        worker.onerror = e => reject(Error(e.message || "Unable to load the CAD worker."));
        worker.postMessage({ ...query, token });
      });
    } catch (error) {
      worker.terminate();
      if (worker === this.worker) this.worker = undefined;
      throw error;
    } finally {
      clearTimeout(timer);
      this.cancel = undefined;
    }
  }
}

export class Geometry {
  private cache = new Map<string, Solid>();
  private topology = new Map<string, Region[]>();
  private generation = 0;
  constructor(private backend: Backend = new CadWorker()) {}

  dispose() {
    this.generation++;
    this.backend.dispose();
    this.cache.clear();
    this.topology.clear();
  }
  get cacheSize() { return this.cache.size; }
  async preview(recipe: Recipe, upstream = false) {
    const generation = ++this.generation;
    const last = recipe.kind === "Chain" ? recipe.steps.at(-1) : undefined;
    const name = upstream ? "Upstream body" : last && "edges" in last ? "Finish preview"
      : last && "tool" in last ? "Combine preview"
      : recipe.kind === "Revolution" || last && "axis" in last ? "Revolve preview" : "Extrusion preview";
    const [solid] = await this.backend.build([{ recipe: recipe.kind === "Chain" && !upstream
      ? { ...recipe, preview: true } : recipe, name }]);
    this.check(generation);
    if (!solid) throw Error("Missing preview solid.");
    return solid;
  }
  private check(generation: number) {
    if (generation !== this.generation) throw Error("Cancelled geometry request.");
  }
  async analyze(entities: Entity[]) {
    const relevant = entities.filter(e => !e.construction && e.kind !== "point");
    const key = JSON.stringify(relevant);
    const cached = this.topology.get(key);
    if (cached) return cached;
    const generation = this.generation;
    const items = await this.backend.analyze(relevant);
    this.check(generation);
    this.topology.set(key, items);
    if (this.topology.size > 32) this.topology.delete(this.topology.keys().next().value!);
    return items;
  }

  // During import, check boundary membership (including holes) in undo/redo
  // snapshots too. Replay modified solids even without downstream sketches.
  async verifyHistory(doc: Document) {
    const generation = ++this.generation;
    for (const [index, revision] of doc.revisions.entries()) {
      if (index === doc.index) continue;
      try {
        // A linked pad can itself be a terminal output. Check all outputs of
        // bound snapshots, including those beyond the undo cursor.
        await this.evaluate(revision.project, generation, !revision.project.bindings.length &&
          !revision.project.features.some(f => f.kind === "pattern" || f.kind === "form" || f.kind==="datum"));
        this.check(generation);
      } catch (err) { throw Error(`Revision ${index + 1}: ${message(err)}`); }
    }
  }
  async build(project: Project): Promise<SceneData> {
    return this.evaluate(project, ++this.generation, false);
  }
  private async evaluate(project: Project, generation: number, history: boolean) {
    const scene = new EvaluatedScene();
    const jobs = new Map<string, Job>();
    const bodies = new Map(project.parts.map(p => [p.id, p]));
    const sketches = new Map(project.sketches.map(s => [s.id, s]));
    const states = new Map<string, Solid>();
    const required = new Set(project.sketches.filter(s => s.plane === "UV").map(sketchInput));
    for (const f of project.features) if (f.kind === "pattern")
      for (const ref of datums(f.spec)) required.add(edgeState(ref));
    for (const f of project.features) if (f.kind==="datum") {
      const ref = datumReference(f.spec);
      if (ref) required.add(edgeState(ref));
    }
    const sources:DatumSources = {
      path(id,edge) {
        const s = sketches.get(id), entity = s?.entities.find(e=>e.id===edge);
        if (!s || s.archived || !entity) throw Error("Missing sketch path segment.");
        return {frame:frameOf(scene.basis(s)),entity};
      },
      face(support) {
        const ref = support.reference;
        const parent = states.get(edgeState(ref));
        if (!parent) throw Error("Missing planar support state.");
        return resolveSupport(project,new Map([[ref.body,parent]]),ref,scene.attachments,support,scene.datums).world;
      },
      geometry(ref) {
        const parent = states.get(edgeState(ref)), part = bodies.get(ref.body);
        if (!parent || !part) throw Error("Missing construction support.");
        const match = resolveReference(ref,project,new Map([[ref.body,parent]]));
        if (match.status!=="resolved") throw Error(`Construction support is ${match.status}. Reselect it.`);
        const e = match.element, matrix = placement(part);
        if (e.kind==="face" && e.type==="cylinder" && e.axis) return {
          point:new Vector3(...e.axis.point).applyMatrix4(matrix).toArray(),
          direction:new Vector3(...e.axis.direction).transformDirection(matrix).toArray(),
        };
        if (e.kind==="edge" && e.type==="circle" && e.center)
          return {point:new Vector3(...e.center).applyMatrix4(matrix).toArray()};
        if (e.kind==="edge" && e.type==="line" && e.start && e.end) {
          const a = new Vector3(...e.start), b = new Vector3(...e.end);
          // Orient intersections by the ordered semantic faces, not OCCT's wire traversal.
          const [first,second] = ref.roles.map(role=>e.faces.map(i=>parent.topology.face[i]).find(f=>f.role===role));
          if (first?.type==="plane" && second?.type==="plane" && first.normal && second.normal &&
            new Vector3(...first.normal).cross(new Vector3(...second.normal)).dot(b.clone().sub(a))<0) {
            return {point:b.applyMatrix4(matrix).toArray(),end:a.applyMatrix4(matrix).toArray()};
          }
          return {point:a.applyMatrix4(matrix).toArray(),end:b.applyMatrix4(matrix).toArray()};
        }
        throw Error("Select a supported straight edge, circular edge or cylindrical face.");
      },
    };
    const tips = new Map(project.parts.map(p => [p.id, latestState(project.features, p.id)]));
    for (const tip of tips.values()) if (!history || /^(modify|combine|finish|revolve|turn|shell|hole):/.test(tip)) required.add(tip);
    const analyzed = new Map<string, Region[]>();
    for (const f of orderFeatures(project.features)) {
      if (f.kind==="datum") {
        try {
          const ref = datumReference(f.spec);
          if (ref && !states.has(edgeState(ref))) await this.flush(jobs,states,generation);
          this.check(generation);
          scene.datums.set(f.target,resolveDatum(f.spec,scene.datums,sources));
        } catch (err) { throw Error(`${f.name}: ${message(err)}`); }
        continue;
      }
      if (f.kind === "sketch") {
        const s = sketches.get(f.target);
        if (s?.plane !== "UV") continue;
        const ref = s.support.reference;
        try {
          // A face is an evaluation barrier: never resolve against a prior scene.
          const state = sketchInput(s);
          if (!states.has(state)) await this.flush(jobs, states, generation);
          this.check(generation);
          const parent = states.get(state);
          if (!parent) throw Error("Missing supporting body state.");
          const attachment = resolveSupport(project, new Map([[ref.body, parent]]), ref, scene.attachments, s.support,scene.datums);
          attachment.paths = boundaryPaths(attachment, parent);
          scene.attachments.set(s.id, attachment);
        } catch (err) {
          throw Error(`${s.name} on ${bodies.get(ref.body)?.name ?? ref.body}: ${message(err)}`);
        }
        continue;
      }
      if (f.kind === "pattern") {
        if (datums(f.spec).some(r => !states.has(edgeState(r)))) await this.flush(jobs, states, generation);
        this.check(generation);
        try { planPattern(project, scene, states, f); }
        catch (err) { throw Error(`${f.name}: ${message(err)}`); }
        const id = featureId(f);
        if ("body" in f && required.has(id)) jobs.set(id, { recipe: scene.programs.get(id)!, name: f.name });
        continue;
      }
      if (f.kind !== "body" && !("output" in f) && !("body" in f)) continue;
      const p = bodies.get("output" in f ? f.output : "body" in f ? f.body : f.target);
      if (!p) throw Error(`Missing body for ${f.target}`);
      let recipe: Recipe;
      const name = "name" in f ? `${p.name} / ${f.name}` : p.name;
      if (f.kind === "form") {
        try {
          const basis = (id: string) => {
            const s = sketches.get(id)!;
            return "body" in f ? toolFrame(p,s,scene.attachments,scene.datums) : scene.basis(s);
          };
          const section = async ({ sketch,profile }: { sketch:string; profile:string }) => {
            const items = analyzed.get(sketch) ?? await this.analyze(sketches.get(sketch)!.entities);
            this.check(generation);
            analyzed.set(sketch,items);
            return { plane:basis(sketch), region:resolveRegion(items,profile) };
          };
          const spec = f.spec;
          let form: FormRecipe;
          if (spec.kind === "sweep") {
            const edges = new Map(sketches.get(spec.path)!.entities.map(e => [`${e.kind}:${e.id}`,e]));
            form = { kind:"Sweep", ...await section(spec.section), pathPlane:basis(spec.path),
              path:spec.edges.map(key => edges.get(key)!), reverse:spec.reverse, orientation:spec.orientation };
          } else {
            const sections = [];
            for (const s of spec.sections) sections.push({ ...await section(s), seam:s.seam });
            form = { kind:"Loft", ruled:spec.ruled, sections };
          }
          if (f.operation === "new") recipe = form;
          else {
            const input = f.inputs[0], prior = scene.programs.get(input);
            if (!prior) throw Error("Missing target state.");
            const step = { input, form, operation:f.operation, target:f.target };
            recipe = prior.kind === "Chain" ? { ...prior, steps:[...prior.steps,step] }
              : { kind:"Chain", root:input, base:prior, steps:[step] };
          }
        } catch (err) { throw Error(`${name}: ${message(err)}`); }
      } else if ("faces" in f) {
        const input = f.inputs[0], prior = scene.programs.get(input);
        if (!prior) throw Error(`${name}: missing machining predecessor.`);
        const step = f.kind === "hole" ? { input, target: f.target, operation: f.operation, hole: f.sizes, face: f.faces[0].roles[0] }
          : { input, target: f.target, operation: f.operation, direction: f.direction,
          thickness: f.sizes.thickness, openings: f.faces.map(r => r.roles[0]) };
        recipe = prior.kind === "Chain" ? { ...prior, steps: [...prior.steps, step] }
          : { kind: "Chain", root: input, base: prior, steps: [step] };
      } else if (f.kind === "finish") {
        recipe = scene.finish(f);
      } else if (f.kind === "combine") {
        const tool = bodies.get(f.tool);
        if (!tool) throw Error(`${name}: missing tool body.`);
        recipe = scene.combine(p, tool, f);
      } else if ("profile" in f) {
        try {
          const source = sketches.get(sourceId(f));
          if (!source || source.archived || ("output" in f &&
            p.shape.kind !== (f.kind === "extrude" ? "Extrusion" : "Revolution")))
            throw Error("Invalid profile dependency.");
          const items = analyzed.get(source.id) ?? await this.analyze(source.entities);
          this.check(generation);
          analyzed.set(source.id, items);
          const region = resolveRegion(items, f.profile);
          recipe = "body" in f ? scene.extend(p, source, region, f)
            : f.kind === "revolve" ? revolution(scene.basis(source), source, region, f.parameters,scene.datums,scene.basis(source))
            : { kind: "Prism", parameters: f.parameters, plane: scene.basis(source), region };
        } catch (err) { throw Error(`${name}: ${message(err)}`); }
      } else if (p.shape.kind === "Instance") {
        const output = scene.programs.get(featureId(f));
        if (!output) throw Error(`${p.name}: missing pattern output.`);
        recipe = output;
      } else {
        if (p.shape.kind === "Extrusion" || p.shape.kind === "Revolution" || p.shape.kind === "Form") throw Error(`Missing feature for ${p.name}.`);
        recipe = p.shape;
      }
      const state = featureId(f);
      scene.programs.set(state, recipe);
      if (required.has(state)) jobs.set(state, { recipe, name });
    }
    await this.flush(jobs, states, generation);
    this.check(generation);
    for (const [body, tip] of tips) {
      const solid = states.get(tip);
      if (solid) scene.set(body, solid);
      else if (!history) throw Error(`Missing final state for ${body}.`);
    }
    return scene;
  }
  private async flush(jobs: Map<string, Job>, scene: Map<string, Solid>, generation: number) {
    if (!jobs.size) return;
    const missing = new Map<string, Job>();
    const entries = new Map<string, string>();
    this.check(generation);
    for (const [id, job] of jobs) {
      const key = JSON.stringify(job.recipe);
      if (!this.cache.has(key)) missing.set(key, job);
      entries.set(id, key);
    }
    if (missing.size) {
      const results = await this.backend.build([...missing.values()]);
      this.check(generation);
      if (results.length !== missing.size) throw Error("Incomplete CAD worker result.");
      [...missing.keys()].forEach((key, i) => this.cache.set(key, results[i]));
    }
    jobs.clear();
    for (const [id, key] of entries) {
      const solid = this.cache.get(key)!;
      scene.set(id, solid);
      this.cache.delete(key);
      this.cache.set(key, solid);
    }
    let bytes = 0;
    for (const [key, solid] of [...this.cache].reverse()) {
      bytes += solid.positions.byteLength + solid.normals.byteLength + solid.indices.byteLength + 2 * key.length;
      const { lines, face, edge, vertex } = solid.topology;
      bytes += lines.byteLength + 1024 * (face.length + edge.length) + 512 * vertex.length;
      if (bytes > 96 * 1024 * 1024) this.cache.delete(key);
    }
    while (this.cache.size > 96) this.cache.delete(this.cache.keys().next().value!);
  }
}

function planPattern(project: Project, scene: EvaluatedScene, states: Map<string, Solid>, f: Pattern) {
  const input = f.inputs[0], prior = scene.programs.get(input);
  if (!prior) throw Error("Missing pattern input.");
  const source = placement(project.parts.find(p => p.id === ("seed" in f ? f.seed : f.body))!);
  const list = instances(f.spec, source, "seed" in f ? new Matrix4() : source, (ref, kind) => {
    const solid = states.get(edgeState(ref));
    if (!solid) throw Error("Missing historical datum.");
    const result = resolveReference(ref, project, new Map([[ref.body, solid]]));
    if (result.status !== "resolved") throw Error(`Reference is ${result.status}. Reselect it.`);
    const e = result.element, matrix = placement(project.parts.find(p => p.id === ref.body)!);
    const point = new Vector3(), direction = new Vector3();
    if (kind === "plane" && e.kind === "face" && e.type === "plane" && e.normal) {
      point.fromArray(e.centroid);
      direction.fromArray(e.normal);
    } else if (kind === "axis" && e.kind === "face" && e.axis) {
      point.fromArray(e.axis.point);
      direction.fromArray(e.axis.direction);
    } else if (kind !== "plane" && e.kind === "edge" && e.type === "line" && e.start && e.end) {
      point.fromArray(e.start);
      direction.fromArray(e.end).sub(point);
    } else throw Error("Select a supported plane, straight edge or cylindrical axis.");
    if (direction.length() < 1e-8) throw Error("Degenerate direction.");
    if (kind !== "plane" && direction.toArray().find(x => Math.abs(x) > 1e-9)! < 0) direction.negate();
    return { point: point.applyMatrix4(matrix), direction: direction.transformDirection(matrix) };
  },scene.datums);
  const append = (key: string, step: RepeatStep) => scene.programs.set(key, prior.kind === "Chain" ?
    { ...prior, steps: [...prior.steps, step] } : { kind: "Chain", root: input, base: prior, steps: [step] });
  if (f.operation === "copies") for (const { slot } of list) {
    const target = instanceId(f.target, slot);
    append(`body:${target}`, { input, target, operation: "copy", slot, placement: rows(source), instances: list });
  } else append(featureId(f), { input, target: f.target, operation: f.operation, generator: f.generator, instances: list });
}
