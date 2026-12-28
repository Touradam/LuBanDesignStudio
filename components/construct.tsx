import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Bounds, Line, OrbitControls } from "@react-three/drei";
import { Check, Crosshair, Layers, MoveDiagonal } from "lucide-react";
import type { Binding } from "../lib/bindings";
import { constructionSchema, datumReference, datumType, type Construction, type ConstructionSpec, type Resolved } from "../lib/construction";
import { samples } from "../lib/drawing";
import { displayed, featureId, orderFeatures } from "../lib/features";
import type { SceneData } from "../lib/geometry";
import { message, putDatum, type Project } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { placement } from "../lib/placement";
import { edgeState } from "../lib/reference-schema";
import { captureReference, resolveReference, type Reference } from "../lib/references";
import { frames, planes, world, type XYZ } from "../lib/sketch";
import { canSketch, resolveSupport } from "../lib/support";
import { DatumGuides } from "./datum-guides";
import { Surface } from "./extrude/preview";
import { useCandidate } from "./patterns";
import { Highlight } from "./selection";
import { Button } from "./ui/button";
import type { Editor } from "./use-editor";
import { GraphicsBoundary } from "./viewport";

type Kind = Resolved["kind"];
type Method = ConstructionSpec["type"];
type Source = Kind | "support" | "line" | "circle" | "cylinder" | "path";
type Input = [key: "plane" | "axis" | "point" | "a" | "b" | "c" | "ref" | "path", source: Source, label: string];
const fields = { x: "X", y: "Y", z: "Z", distance: "Distance", angle: "Angle" };
type Field = keyof typeof fields;
const titles = { plane: "Plane", axis: "Axis", point: "Point" };
const methods: Record<Kind, Method[]> = {
  plane: ["offset", "midplane", "three", "angled", "perpendicular"],
  axis: ["through", "edge", "cylinder", "intersection", "normal"],
  point: ["xyz", "midpoint", "edgeMid", "center", "pierce"],
};
const plane: Input = ["plane", "plane", "Reference plane"], axis: Input = ["axis", "axis", "Reference axis"];
const point: Input = ["point", "point", "Reference point"], edge: Input = ["ref", "line", "Straight edge"];
const twoPlanes: Input[] = [["a", "plane", "First plane"], ["b", "plane", "Second plane"]];
const twoPoints: Input[] = [["a", "point", "First point"], ["b", "point", "Second point"]];
const definitions: Record<Method, { label: string; inputs: Input[]; dimensions?: Field[] }> = {
  offset: { label: "Offset from plane or face", inputs: [["plane", "support", "Plane or planar face"]], dimensions: ["distance"] },
  midplane: { label: "Midplane", inputs: twoPlanes },
  three: { label: "Through three points", inputs: [...twoPoints, ["c", "point", "Third point"]] },
  angled: { label: "Angle about axis", inputs: [plane, axis], dimensions: ["angle"] },
  perpendicular: { label: "Perpendicular to path", inputs: [["path", "path", "Sketch line or arc"], ["point", "point", "Point on path"]] },
  through: { label: "Through two points", inputs: twoPoints },
  edge: { label: "Along straight edge", inputs: [edge] },
  cylinder: { label: "Cylinder axis", inputs: [["ref", "cylinder", "Cylindrical face"]] },
  intersection: { label: "Intersection of planes", inputs: twoPlanes },
  normal: { label: "Normal to plane at point", inputs: [plane, point] },
  xyz: { label: "XYZ coordinates", inputs: [], dimensions: ["x", "y", "z"] },
  midpoint: { label: "Midpoint of two points", inputs: twoPoints },
  edgeMid: { label: "Midpoint of edge", inputs: [edge] },
  center: { label: "Center of circle or arc", inputs: [["ref", "circle", "Circular edge"]] },
  pierce: { label: "Axis and plane intersection", inputs: [axis, plane] },
};
const missing: Record<Source, string> = {
  point: "Create a construction point first.", path: "Draw a sketch line or arc first.",
  line: "Choose a body with a uniquely identifiable straight edge.",
  cylinder: "A uniquely identifiable cylindrical face is required.",
  circle: "A uniquely identifiable circular edge or arc is required.",
  plane: "Select a plane.", axis: "Select an axis.", support: "Select a plane or planar face.",
};
const scale = (key: Field, factor: number) => key === "angle" ? Math.PI / 180 : factor;
const keyOf = (ref: string | Reference) => typeof ref === "string" ? ref : JSON.stringify(ref);
const xyz = (v: XYZ, factor = 1) => v.map(n => +((n / factor).toFixed(6))).join(", ");
type Option = {
  id: string; label: string; guide?: Resolved; ref?: Reference; path?: { sketch: string; edge: string };
};

function options(project: Project, scene: SceneData, existing?: Construction) {
  // A later independent point may replace an earlier input. Exclude only
  // the edited feature and its transitive dependents, not the whole suffix.
  const blocked = new Set(existing ? [featureId(existing)] : []);
  if (existing) for (const f of orderFeatures(project.features))
    if (f.inputs.some(id=>blocked.has(id))) blocked.add(featureId(f));
  const prior = project.features.filter(f=>!blocked.has(featureId(f)));
  const ids = new Set(prior.map(featureId));
  const list: Record<Source, Option[]> = {
    plane: planes.map(id => ({ id: `plane:${id}`, label: `${id} plane`, guide: { kind: "plane", frame: frames[id] } })),
    axis: ["X", "Y", "Z"].map((id, i) => ({ id: `axis:${id}`, label: `${id} axis`,
      guide: { kind: "axis", point: [0, 0, 0], direction: [+(i === 0), +(i === 1), +(i === 2)] } })),
    point: [], support: [], path: [], line: [], cylinder: [], circle: [],
  };
  for (const f of prior) if (f.kind === "datum") {
    list[datumType(f.spec)].push({ id: featureId(f), label: f.name, guide: scene.datums.get(f.target) });
  }
  list.support = [...list.plane];
  for (const s of project.sketches) {
    if (s.archived || !ids.has(`sketch:${s.id}`)) continue;
    s.entities.forEach((entity, i) => {
      if (entity.kind === "line" || entity.kind === "arc") list.path.push({
        id: `${s.id}:${entity.id}`, label: `${s.name} · ${entity.kind} ${i + 1}`,
        path: { sketch: s.id, edge: entity.id },
      });
    });
  }

  // A later body operation can hide the original topology. Keep its exact
  // versioned reference, never substitute a similarly named face on the tip.
  const pinned = existing && datumReference(existing.spec);
  function add(ref: Reference, historical = false) {
    const source = ref.type === "plane" ? "support" : ref.type === "line" ? "line" :
      ref.type === "cylinder" ? "cylinder" : "circle";
    const body = project.parts.find(p => p.id === ref.body)?.name ?? ref.body;
    const roles = ref.roles.map(r => r.replace(/[\w-]{24,}/g, id => id.slice(0, 6))).join(" / ");
    list[source].push({ id: keyOf(ref), ref, label: `${historical ? "Pinned · " : ""}${body} · ${roles}` });
  }
  for (const p of project.parts) {
    if (p.group === "Archive") continue;
    const topology = scene.get(p.id)?.topology;
    if (!topology) continue;
    for (const el of [...topology.face, ...topology.edge]) {
      if (el.kind === "face" ? !["plane", "cylinder"].includes(el.type) : !["line", "circle"].includes(el.type)) continue;
      const ref = captureReference(project, p.id, topology, el);
      if (ref && ids.has(edgeState(ref)) && (ref.type!=="plane" || canSketch(ref))) add(ref);
    }
  }
  if (pinned && !Object.values(list).some(items => items.some(o => o.id === keyOf(pinned)))) add(pinned, true);
  return list;
}

function initialInputs(method: Method, list: ReturnType<typeof options>, initial?: ConstructionSpec, pick?: Reference) {
  return definitions[method].inputs.map(([key, source]) => {
    if (initial?.type === method) {
      if (key === "path" && initial.type === "perpendicular") return `${initial.sketch}:${initial.edge}`;
      if (key === "ref" && "ref" in initial) return keyOf(initial.ref);
      if (key === "plane" && "plane" in initial) return keyOf(typeof initial.plane==="string" ? initial.plane : initial.plane.reference);
      if (key === "axis" && "axis" in initial) return initial.axis;
      if (key === "point" && "point" in initial) return initial.point;
      if ((key === "a" || key === "b") && "a" in initial) return initial[key];
      if (key === "c" && "c" in initial) return initial.c;
    }
    if (pick && list[source].some(o => o.id === keyOf(pick))) return keyOf(pick);
    if (method === "pierce" && key === "axis") return "axis:Z";
    if (method === "midplane" && key === "b") return list.plane[3]?.id ?? "";
    return list[source][key === "c" ? 2 : key === "b" ? 1 : 0]?.id ?? "";
  });
}

function ReferenceGuide({ option, project, scene }: { option: Option; project: Project; scene: SceneData }) {
  if (option.guide) return <DatumGuides value={option.guide} />;
  if (option.path) {
    const sketch = project.sketches.find(s => s.id === option.path!.sketch);
    const entity = sketch?.entities.find(e => e.id === option.path!.edge);
    if (!sketch || !entity) return null;
    const frame = scene.basis(sketch);
    return <Line points={samples(entity).map(p => world(frame, p))} lineWidth={3} color="#007d75"
      depthWrite={false} depthTest={false} transparent raycast={() => null} renderOrder={3} />;
  }
  if (!option.ref) return null;
  const ref = option.ref, match = resolveReference(ref, project, scene);
  const part = project.parts.find(p => p.id === ref.body), solid = scene.get(ref.body);
  if (!part || !solid || match.status !== "resolved") return null;
  return <group matrix={placement(part)} matrixAutoUpdate={false}>
    <Highlight solid={solid} element={match.element} hover reveal />
  </group>;
}

export default function Construct({ editor: e, kind, existing, close }: {
  editor: Editor; kind: Kind; existing?: Construction; close: (applied: boolean) => void;
}) {
  const { project, scene, factor, busy } = e, initial = existing?.spec;
  const title = titles[kind], Icon = kind === "plane" ? Layers : kind === "axis" ? MoveDiagonal : Crosshair;
  const [target] = useState(() => existing?.target ?? crypto.randomUUID());
  const [name, rename] = useState(() => existing?.name ??
    `${title} ${1 + project.features.filter(f => f.kind === "datum" && datumType(f.spec) === kind).length}`);
  const list = useMemo(() => options(project, scene, existing), [project, scene, existing]);
  const pick = e.picks.at(-1)?.ref;
  const [method, choose] = useState<Method>(() => {
    if (initial) return initial.type;
    if (kind === "plane") return "offset";
    if (kind === "point") return pick?.type === "line" ? "edgeMid" : pick?.type.endsWith("circle") ? "center" : "xyz";
    if (pick?.type === "line" || pick?.type === "cylinder") return pick.type === "line" ? "edge" : "cylinder";
    return list.point.length >= 2 ? "through" : "intersection";
  });
  const [choices, select] = useState<Partial<Record<Method, string[]>>>({});
  const [reverse, flip] = useState(initial?.reverse ?? false);
  const [bodies, showBodies] = useState(true);
  const [references, showReferences] = useState(true);
  const prefix = `datum:${target}:`;
  const [links, bind] = useState<Record<string, string>>(() => Object.fromEntries(project.bindings
    .filter(b => b.target.startsWith(prefix)).map(b => [b.target.slice(prefix.length), b.parameter])));
  const [values, enter] = useState(() => {
    const coords = initial?.type === "xyz" ? initial : { x: 0, y: 0, z: 0 };
    return {
      x: String(coords.x / factor), y: String(coords.y / factor), z: String(coords.z / factor),
      distance: String((initial?.type === "offset" ? initial.distance : 10) / factor),
      angle: String(initial?.type === "angled" ? initial.angle / scale("angle", factor) : 45),
    };
  });
  const graph = useMemo(() => evaluate(project.parameters), [project]);
  const definition = definitions[method];
  const selected = useMemo(() => choices[method] ?? initialInputs(method, list, initial, pick),
    [choices, method, list, initial, pick]);
  const inputs = useMemo(() => definition.inputs.map(([, source], i) => list[source].find(o => o.id === selected[i])),
    [definition, list, selected]);
  const draft = useMemo(() => {
    try {
      if (!name.trim()) throw Error("Enter a feature name.");
      const bindings: Binding[] = [];
      const spec: Record<string, unknown> = { type: method, reverse };
      definition.inputs.forEach(([key, source, label], i) => {
        const option = inputs[i];
        if (!option) {
          if (selected[i]) throw Error(`${label} is unavailable. Reselect the reference.`);
          if (!list[source].length) throw Error(missing[source]);
          throw Error(`Choose ${label.toLowerCase()}.`);
        }
        if (option.path) Object.assign(spec, option.path);
        else if (key==="plane" && option.ref) {
          const pinned = initial?.type==="offset" && typeof initial.plane!=="string" ? initial.plane : undefined;
          spec.plane = pinned && keyOf(pinned.reference)===option.id ? pinned :
            resolveSupport(project,scene,option.ref,scene.attachments).support;
        }
        else spec[key] = option.ref ?? option.id;
      });
      for (const key of definition.dimensions ?? []) {
        const parameter = links[key];
        if (parameter) {
          bindings.push({ target: prefix + key, parameter });
          spec[key] = graph.value(parameter, key === "angle" ? "angle" : "length");
        } else {
          if (!values[key].trim()) throw Error(`Enter a value for ${fields[key]}.`);
          spec[key] = Number(values[key]) * scale(key, factor);
        }
      }
      const feature = constructionSchema.parse({ kind: "datum", target, name, visible: existing?.visible ?? true, inputs: [], spec });
      return { planned: putDatum(project, feature, bindings) };
    } catch (error) { return { error: message(error) }; }
  }, [project, scene, initial, name, target, existing, method, reverse, definition, inputs, selected, list, prefix, links, graph, values, factor]);
  const preview = useCandidate(draft.planned);
  const result = preview?.scene?.datums.get(target);
  const error = draft.error || preview?.error || e.error || (preview?.scene && !result ? "Construction did not resolve." : "");
  const context = preview?.scene ?? scene, model = preview?.scene && draft.planned ? draft.planned : project;
  const status = error ? "Check inputs" : result ? "Validated preview" : "Evaluating…";
  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === "Escape" && !busy) close(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, busy]);

  function field(key: Field) {
    const label = fields[key], dimension = key === "angle" ? "angle" : "length";
    const allowed = project.parameters.filter(p => p.dimension === dimension);
    const link = links[key], linked = allowed.some(p => p.id === link);
    const value = linked ? String(graph.value(link, dimension) / scale(key, factor)) : values[key];
    return <div key={key} className="mb-3">
      <label style={{ marginBottom: 4 }}>{label} ({key === "angle" ? "°" : e.units})
        <input className="control" aria-label={label} type="number" step="any" disabled={!!link}
          value={value} onChange={ev => enter({ ...values, [key]: ev.target.value })} />
      </label>
      {(!!allowed.length || !!link) && <select className="control" aria-label={`${label} parameter`} value={link ?? ""}
        onChange={ev => { enter({ ...values, [key]: value }); bind({ ...links, [key]: ev.target.value }); }}>
        <option value="">{link ? "Unlink · keep value" : "Independent value"}</option>
        {link && !linked && <option value={link} disabled>Unavailable parameter</option>}
        {allowed.map(p => <option key={p.id} value={p.id}>Linked · {p.name}</option>)}
      </select>}
    </div>;
  }

  return <main className="extrusion-mode">
    <header><Icon size={22} color="#e45b1c" /><strong>{existing ? "Edit " : ""}{title}</strong>
      <span className="grow" />
      <Button disabled={busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={busy || !!error || !result} onClick={async () => {
        if (draft.planned && result && await e.applyFeature(draft.planned, name.trim(), e.part?.id ?? "")) close(true);
      }}><Check size={16} />Apply {kind}</Button>
    </header>
    <div className="workspace" inert={busy}>
      <section className="prism-preview min-w-0 max-[660px]:min-h-72!" aria-label={`${title} preview`}>
        <GraphicsBoundary><Canvas frameloop="demand" camera={{ position: [150, -200, 125], up: [0, 0, 1], fov: 38 }} dpr={[1, 2]}>
          <hemisphereLight intensity={1.65} /><directionalLight intensity={2} position={[4, -3, 7]} />
          <directionalLight intensity={1.2} position={[-4, 1, -3]} />
          <OrbitControls makeDefault enableDamping={false} />
          <Bounds fit clip observe margin={1.6} maxDuration={0.1} key={JSON.stringify([result, bodies, references, selected])}>
            {bodies && model.parts.map(p => {
              const solid = context.get(p.id);
              if (!solid || p.group === "Archive" || !displayed(model.features, p)) return null;
              return <group key={p.id} matrix={placement(p)} matrixAutoUpdate={false}><Surface data={solid} /></group>;
            })}
            {references && inputs.map((item, i) => item &&
              <ReferenceGuide key={i} option={item} project={model} scene={context} />)}
            {references && method === "xyz" && <>
              {(["#bd4949", "#378659", "#3576bd"]).map((color, i) =>
                <Line key={color} points={[[0, 0, 0], [i===0?25:0, i===1?25:0, i===2?25:0]]} color={color} lineWidth={1.5} />)}
              {result?.kind === "point" && result.point.some(n => n !== 0) &&
                <Line points={[[0, 0, 0], result.point]} color="#748293" dashed dashSize={2} gapSize={1} />}
            </>}
            {result && <DatumGuides value={result} active />}
          </Bounds>
        </Canvas></GraphicsBoundary>
        <span className="preview-caption">{status} · Drag to orbit</span>
      </section>
      <aside className="extrusion-options" onChange={() => e.setError("")}><div className="panel-scroll">
        <div className="section">
          <label>Feature name<input className="control" maxLength={64} value={name} onChange={ev => rename(ev.target.value)} /></label>
          <label>Construction method<select className="control" aria-label="Construction method" value={method}
            onChange={ev => choose(ev.target.value as Method)}>
            {methods[kind].map(m => <option key={m} value={m}>{definitions[m].label}</option>)}
          </select></label>
        </div>
        <div className="section">
          {definition.inputs.map(([key, source, label], i) =>
            <label key={key}>{label}<select className="control" aria-label={label} value={selected[i]}
              disabled={!list[source].length} title={inputs[i]?.label}
              onChange={ev => select({ ...choices, [method]: selected.map((id, j) => i === j ? ev.target.value : id) })}>
              {!inputs[i] && <option value={selected[i]} disabled>{selected[i] ? "Unavailable reference" :
                list[source].length ? "Choose reference" : "No compatible references"}</option>}
              {list[source].map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></label>)}
          {definition.dimensions?.map(field)}
          {kind !== "point" && <label className="!flex items-center"><input type="checkbox" checked={reverse}
            onChange={ev => flip(ev.target.checked)} />Reverse direction</label>}
        </div>
        <div className="section">
          <h3>Preview</h3>
          <label className="!flex items-center"><input type="checkbox" checked={bodies}
            onChange={ev => showBodies(ev.target.checked)} />Show bodies</label>
          <label className="!flex items-center"><input type="checkbox" checked={references}
            onChange={ev => showReferences(ev.target.checked)} />Show references</label>
          <div aria-live="polite">
            {error ? <p role="alert" className="text-red-800">{error}</p> : result ? <>
              <p>{result.kind === "point" ? "Position" : "Origin"} ({e.units}): {xyz(result.kind === "plane" ? result.frame.origin : result.point, factor)}</p>
              {result.kind === "plane" && <p>Normal: {xyz(result.frame.normal)}</p>}
              {result.kind === "axis" && <p>Direction: {xyz(result.direction)}</p>}
            </> : <p className="hint">{status}</p>}
          </div>
        </div>
      </div></aside>
    </div>
  </main>;
}
