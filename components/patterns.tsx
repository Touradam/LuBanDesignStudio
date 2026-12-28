import { useEffect, useMemo, useRef, useState } from "react";
import { Bounds, OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { Check, LayoutGrid } from "lucide-react";
import type { Binding } from "../lib/bindings";
import { datumType } from "../lib/construction";
import { displayed, featureId, type Pattern } from "../lib/features";
import { Geometry, type SceneData } from "../lib/geometry";
import { message, putPattern, type Project } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { datums, patternSchema, slots, type PatternSpec } from "../lib/patterns";
import { placement } from "../lib/placement";
import { captureReference, type Reference } from "../lib/references";
import { edgeState } from "../lib/reference-schema";
import { Surface } from "./extrude/preview";
import { Button } from "./ui/button";
import type { Editor } from "./use-editor";
import { GraphicsBoundary } from "./viewport";

const names = { mirror: "Mirror", linear: "Linear Pattern", circular: "Circular Pattern" };
const fields = {
  offset: ["Plane offset", "length"],
  count: ["Instance count", "scalar"], spacing: ["Spacing", "length"], rows: ["Row count", "scalar"],
  pitch: ["Row spacing", "length"], angle: ["Total angle", "angle"],
} as const;
type Key = keyof typeof fields;
type Kind = keyof typeof names;
const keyOf = (v: string | Reference | { datum: string }) =>
  typeof v === "string" ? v : "datum" in v ? `datum:${v.datum}` : JSON.stringify(v);

export function useCandidate(project?: Project) {
  const [engine] = useState(() => new Geometry());
  const tail = useRef(Promise.resolve());
  const [result, show] = useState<{ project: Project; scene?: SceneData; error?: string }>();
  useEffect(() => () => engine.dispose(), [engine]);
  useEffect(() => {
    if (!project) return;
    let active = true;
    const timer = window.setTimeout(() => {
      tail.current = tail.current.then(async () => {
        if (!active) return;
        try {
          const scene = await engine.build(project);
          if (active) show({ project, scene });
        } catch (err) { if (active) show({ project, error: message(err) }); }
      });
    }, 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [engine, project]);
  return result?.project === project ? result : undefined;
}

function Preview({ scene, project, body, target }: { scene: SceneData; project: Project; body: string; target: string }) {
  return <GraphicsBoundary>
    <Canvas frameloop="demand" camera={{ fov: 35, up: [0, 0, 1], position: [90, -128, 150] }} dpr={[1, 2]}>
      <hemisphereLight intensity={1.65} />
      <directionalLight intensity={2} position={[4, -3, 7]} />
      <directionalLight intensity={1.3} position={[-4, 1, -3]} />
      <OrbitControls makeDefault enableDamping={false} />
      <Bounds key={JSON.stringify([...scene.values()].map(s => [s.bounds, s.volume]))}
        fit clip observe margin={1.55} maxDuration={0.08}>
        {project.parts.map(p => {
          const copy = p.shape.kind === "Instance" && p.shape.pattern === target;
          if (p.id !== body && !copy && !displayed(project.features, p)) return null;
          return <group key={p.id} matrix={placement(p)} matrixAutoUpdate={false}>
            <Surface body={p.id} data={scene.get(p.id)!} accent={copy ? "#209988" : undefined} />
          </group>;
        })}
      </Bounds>
    </Canvas>
  </GraphicsBoundary>;
}

export default function PatternStudio({ editor: e, existing, close }: {
  editor: Editor; existing?: Pattern; close: (applied: boolean) => void;
}) {
  const { project, scene } = e, s = existing?.spec;
  const prior = useMemo(() => existing
    ? project.features.slice(0, project.features.findIndex(f => featureId(f) === featureId(existing)))
    : project.features, [project, existing]);
  const bodies = project.parts.filter(p => p.group !== "Archive" && p.shape.kind !== "Instance" &&
    prior.some(f => f.kind === "body" ? f.target === p.id : "output" in f && f.output === p.id));
  const tools = prior.filter(f => (f.kind === "modify" || f.kind === "turn" || f.kind === "hole") && bodies.some(p => p.id === f.body));
  const [target] = useState(() => existing?.target ?? crypto.randomUUID());
  const [kind, choose] = useState<Kind>(s?.kind ?? "mirror");
  const [name, rename] = useState(existing?.name ?? names.mirror);
  const [source, select] = useState(existing ? ("generator" in existing && existing.generator) ||
    `body:${"seed" in existing ? existing.seed : existing.body}` : `body:${(bodies.find(p => p.id === e.part?.id) ?? bodies[0]).id}`);
  const [join, setJoin] = useState(existing?.operation === "join");
  const [plane, setPlane] = useState(keyOf(s?.kind === "mirror" ? s.plane : "XY"));
  const [axis, setAxis] = useState(keyOf(s && "axis" in s ? s.axis : "X"));
  const second = s?.kind === "linear" ? s.second : undefined;
  const [rect, setRect] = useState(!!second);
  const [cross, setCross] = useState(keyOf(second?.axis ?? "Y"));
  const [reverse, setReverse] = useState(!!s && "reverse" in s && s.reverse);
  const [back, setBack] = useState(second?.reverse ?? false);
  const [values, enter] = useState<Record<Key, string>>({
    offset: String((s?.kind === "mirror" ? s.offset ?? 0 : 0) / e.factor),
    count: String(s && "count" in s ? s.count : 4), spacing: String((s?.kind === "linear" ? s.spacing : 75) / e.factor),
    angle: String(s?.kind === "circular" ? s.angle * 180 / Math.PI : 360),
    rows: String(second?.count ?? 2), pitch: String((second?.spacing ?? 60) / e.factor),
  });
  const [links, bind] = useState<Record<string, string>>(() => Object.fromEntries(project.bindings
    .filter(b => b.target.startsWith(`pattern:${target}:`)).map(b => [b.target.split(":")[2], b.parameter])));
  const graph = useMemo(() => evaluate(project.parameters), [project]);
  const refs = useMemo(() => {
    const result = new Map<string, Reference>();
    if (s) for (const ref of datums(s)) result.set(keyOf(ref), ref);
    for (const p of project.parts) {
      if (p.group === "Archive") continue;
      const t = scene.get(p.id)!.topology;
      for (const el of [...t.face, ...t.edge]) {
        if (!["line", "plane", "cylinder"].includes(el.type)) continue;
        const ref = captureReference(project, p.id, t, el);
        if (ref && prior.some(f => featureId(f) === edgeState(ref))) result.set(keyOf(ref), ref);
      }
    }
    return result;
  }, [project, scene, prior, s]);
  const tool = useMemo(() => prior.find(f => (f.kind === "modify" || f.kind === "turn" || f.kind === "hole") &&
    featureId(f) === source), [prior, source]);
  const body = tool && "body" in tool ? tool.body : source.slice(5);
  const candidate = useMemo(() => {
    try {
      const bindings: Binding[] = [];
      const read = (key: Key) => {
        const dimension = fields[key][1], parameter = links[key];
        if (parameter) {
          bindings.push({ target: `pattern:${target}:${key}`, parameter });
          return graph.value(parameter, dimension);
        }
        if (!values[key].trim()) throw Error(`Enter a value for ${fields[key][0]}.`);
        const v = Number(values[key]);
        return dimension === "angle" ? v * Math.PI / 180 : dimension === "length" ? v * e.factor : v;
      };
      const selected = (key: string) => key.startsWith("datum:") ? { datum: key.slice(6) } : refs.get(key) ?? key;
      const spec: PatternSpec = patternSchema.parse(kind === "mirror" ? { kind, plane: selected(plane), offset: read("offset") }
        : { kind, count: read("count"), axis: selected(axis), reverse,
          ...kind === "circular" ? { angle: read("angle") } : { spacing: read("spacing"), ...(rect && {
            second: { axis: selected(cross), count: read("rows"), spacing: read("pitch"), reverse: back },
          }) } });
      const common = { kind: "pattern" as const, target, inputs: [], name, spec };
      const feature: Pattern = tool && (tool.kind === "modify" || tool.kind === "turn" || tool.kind === "hole")
        ? { ...common, body, generator: featureId(tool), operation: tool.operation }
        : kind === "mirror" && join ? { ...common, body, operation: "join" }
        : { ...common, seed: body, operation: "copies" };
      return { project: putPattern(project, feature, bindings), feature };
    } catch (err) { return { error: message(err) }; }
  }, [project, graph, refs, target, kind, plane, axis, cross, reverse, rect, back, links, values, e.factor, tool, body, name, join]);
  const result = useCandidate(candidate.project);
  const error = candidate.error || result?.error || e.error;
  useEffect(() => {
    function escape(ev: KeyboardEvent) { if (ev.key === "Escape" && !e.busy) close(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, e.busy]);
  function field(key: Key) {
    const [label, dimension] = fields[key];
    const allowed = project.parameters.filter(p => p.dimension === dimension);
    const link = links[key], scale = dimension === "length" ? e.factor : dimension === "angle" ? Math.PI / 180 : 1;
    const value = link ? String(graph.value(link, dimension) / scale) : values[key];
    return <div className="mb-3">
      <label style={{ marginBottom: 4 }}>{label}{dimension === "length" ? ` (${e.units})` : key === "angle" ? " (°)" : ""}
        <input aria-label={label} className="control" type="number" step={dimension === "scalar" ? 1 : "any"}
          disabled={!!link} value={value} onChange={ev => enter({ ...values, [key]: ev.target.value })} /></label>
      {!!allowed.length && <select aria-label={`${label} parameter`} className="control" value={link ?? ""}
        onChange={ev => { enter({ ...values, [key]: value }); bind({ ...links, [key]: ev.target.value }); }}>
        <option value="">{link ? "Unlink · keep value" : "Independent value"}</option>
        {allowed.map(p => <option key={p.id} value={p.id}>Linked · {p.name}</option>)}
      </select>}
    </div>;
  }
  function reference(label: string, value: string, set: (key: string) => void) {
    const plane = kind === "mirror";
    return <label>{label}<select className="control" aria-label={label} value={value} onChange={ev => set(ev.target.value)}>
      {(plane ? ["XY", "XZ", "YZ"] : ["X", "Y", "Z"]).map(k => <option key={k} value={k}>{k} {plane ? "plane" : "axis"}</option>)}
      {project.features.map(f => f.kind === "datum" && datumType(f.spec) === (plane ? "plane" : "axis") &&
        <option key={featureId(f)} value={featureId(f)}>{f.name} · Construction {plane ? "plane" : "axis"}</option>)}
      {[...refs].map(([key, ref]) => (plane ? ref.type === "plane" : ref.type === "line" ||
        (kind === "circular" && ref.type === "cylinder")) && <option key={key} value={key}>
          {project.parts.find(p => p.id === ref.body)?.name} · {ref.type} · {ref.roles.join(" / ")}
        </option>)}
    </select></label>;
  }
  const count = candidate.feature && slots(candidate.feature.spec).length + 1;
  return <main className="extrusion-mode">
    <header><LayoutGrid size={22} color="#e45b1c" /><strong>{existing ? "Edit pattern" : names[kind]}</strong>
      <span className="plane-tag">{tool && "operation" in tool ? `Replay ${tool.operation}` :
        join && kind === "mirror" ? "Join" : "Independent bodies"}</span><span className="grow" />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={!result?.scene || e.busy} onClick={async () => {
        if (candidate.project && result?.scene && await e.applyFeature(candidate.project, name, body)) close(true);
      }}><Check size={16} />Apply pattern</Button>
    </header>
    <div className="workspace" inert={e.busy}>
      <section className="prism-preview min-w-0 max-[660px]:min-h-72" aria-label="Pattern preview">
        <Preview scene={result?.scene ?? scene} project={result?.project && result.scene ? result.project : project} body={body} target={target} />
        <span className="preview-caption" aria-live="polite">{error ? "Original geometry" : result?.scene ?
          `Validated preview · ${count} instances including seed` : "Building preview…"}</span>
      </section>
      <aside className="extrusion-options" onChange={() => e.setError("")}>
        <div className="panel-scroll">
          <div className="section">
            <label>Tool<select aria-label="Pattern tool" className="control" value={kind} disabled={!!existing} onChange={ev => {
              const next = ev.target.value as Kind;
              choose(next); rename(names[next]); setAxis(next === "circular" ? "Z" : "X");
              setJoin(false); setReverse(false);
            }}>{Object.entries(names).map(([id, text]) => <option value={id} key={id}>{text}</option>)}</select></label>
            <label>Feature name<input className="control" value={name} maxLength={64} onChange={ev => rename(ev.target.value)} /></label>
            <label>Source<select aria-label="Pattern source" className="control" value={source} disabled={!!existing}
              onChange={ev => { select(ev.target.value); setJoin(false); }}>
              <optgroup label="Solid bodies">{bodies.map(p => <option key={p.id} value={`body:${p.id}`}>{p.name}</option>)}</optgroup>
              <optgroup label="Generating features">{tools.map(f => "body" in f && <option key={featureId(f)} value={featureId(f)}>
                {f.name} · {f.operation} on {project.parts.find(p => p.id === f.body)?.name}</option>)}</optgroup>
            </select></label>
            {kind === "mirror" ? <>
              {reference("Mirror plane", plane, setPlane)}
              {field("offset")}
              <p className="hint mb-3">Positive offsets follow the selected plane or face normal, or the positive world axis.</p>
              {!tool && <label>Result<select className="control" disabled={!!existing} value={join ? "join" : "copies"}
                onChange={ev => setJoin(ev.target.value === "join")}>
                <option value="copies">Independent body</option><option value="join">Join to source</option>
              </select></label>}
            </> : <>
              {reference(kind === "linear" ? "Direction" : "Rotation axis", axis, setAxis)}
              <label className="!flex items-center"><input type="checkbox" checked={reverse}
                onChange={ev => setReverse(ev.target.checked)} />Reverse direction</label>
              {field("count")}
              {kind === "linear" ? <>
                {field("spacing")}
                <label className="!flex items-center"><input type="checkbox" checked={rect}
                  onChange={ev => setRect(ev.target.checked)} />Second direction</label>
                {rect && <>{reference("Row direction", cross, setCross)}
                  <label className="!flex items-center"><input type="checkbox" checked={back}
                    onChange={ev => setBack(ev.target.checked)} />Reverse rows</label>
                  {field("rows")}{field("pitch")}</>}
              </> : field("angle")}
              <p className="hint">Counts include the seed. Maximum 64 instances.
                {kind === "circular" && " Full circles exclude the repeated endpoint. Partial arcs include both ends."}</p>
            </>}
          </div>
          {error && <div className="section"><p className="issue" role="alert">{error}</p></div>}
          {result?.scene && <div className="section"><h3>Validated preview</h3>
            <p>{tool || (kind === "mirror" && join) ? "Result" : "Seed"} volume: {
              +(result.scene.get(body)!.volume / e.factor ** 3).toPrecision(9)} {e.units}³</p>
          </div>}
        </div>
      </aside>
    </div>
  </main>;
}
