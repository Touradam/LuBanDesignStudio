import { useEffect, useMemo, useState } from "react";
import { Check, CircleDot, Box } from "lucide-react";
import { Vector3 } from "three";
import { latestState, type Machining } from "../lib/features";
import { holeAxes, holeSchema, transition, type Hole } from "../lib/hole";
import { message, putMachining } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { captureReference } from "../lib/references";
import { planarSchema } from "../lib/reference-schema";
import { EvaluatedScene } from "../lib/support";
import type { Face } from "../lib/topology";
import { Surface, usePreview } from "./extrude/preview";
import { View } from "./finish/views";
import { useCandidate } from "./patterns";
import { Highlight, Picking } from "./selection";
import { Button } from "./ui/button";
import type { Editor } from "./use-editor";
import "./finish/studio.css";

const labels = { thickness: "Wall thickness", u: "Position U", v: "Position V", diameter: "Hole diameter",
  depth: "Blind depth", opening: "Opening diameter", recess: "Counterbore depth", angle: "Included angle" };
type Key = keyof typeof labels;
const scale = (key: Key, factor: number) => key === "angle" ? Math.PI/180 : factor;
const format = (v: number) => +v.toPrecision(10);
function faceName(face: Face) {
  const n = face.normal!, axis = n.findIndex(v => Math.abs(v) > 0.999999);
  const label = axis < 0 ? "Plane" : (n[axis] > 0 ? ["Right","Back","Top"] : ["Left","Front","Bottom"])[axis];
  return `${label} · ${face.role}`;
}

export default function MachiningStudio({ editor: e, kind, existing, close }: {
  editor: Editor; kind: Machining["kind"]; existing?: Machining; close: (success: boolean) => void;
}) {
  const { project, factor, busy } = e;
  const shell = kind === "shell", title = shell ? "Shell" : "Hole";
  const parts = project.parts.filter(p => p.group !== "Archive" || p.id === existing?.body);
  const [body, choose] = useState(existing?.body ?? (parts.find(p => p.id === e.part?.id) ?? parts[0]).id);
  const part = parts.find(p => p.id === body)!;
  const [target] = useState(() => existing?.target ?? crypto.randomUUID());
  const input = existing?.inputs[0] ?? latestState(project.features, body);
  const prior = usePreview(existing ? e.scene.programs.get(input) : undefined, true);
  const stock = existing ? prior?.solid : e.scene.get(body);
  const scene = useMemo(() => new EvaluatedScene(stock ? [[body,stock]] : []), [stock,body]);
  const options = useMemo(() => stock?.topology.face.flatMap(face => {
    if (face.type !== "plane" || !face.normal || !face.role) return [];
    const ref = planarSchema.safeParse(captureReference(project, body, stock.topology, face));
    return ref.success ? [{ face, ref: ref.data }] : [];
  }) ?? [], [project, body, stock]);
  const [selection, select] = useState<string[]>(() => existing?.faces.map(r => r.roles[0]) ??
    e.picks.flatMap(p => p.body === body && p.element.kind === "face" && p.element.role &&
      options.some(o => o.face === p.element) ? [p.element.role] : []).slice(0, shell ? 32 : 1));
  const [hover, highlight] = useState<Face>();
  const [warning, warn] = useState("");
  const [name, rename] = useState(existing?.name ?? `${title} ${1 + project.features.filter(f => f.kind === kind).length}`);
  const [direction, setDirection] = useState(existing?.kind === "shell" ? existing.direction : "inward");
  const original = existing?.kind === "hole" ? existing.sizes : undefined;
  const [type, setType] = useState<Hole["type"]>(original?.type ?? "simple");
  const [mode, setMode] = useState<Hole["mode"]>(original?.mode ?? "through");
  const prefix = `${kind}:${target}:`;
  const [links, bind] = useState<Record<string,string>>(() => Object.fromEntries(project.bindings
    .filter(b => b.target.startsWith(prefix)).map(b => [b.target.slice(prefix.length), b.parameter])));
  const [values, enter] = useState<Record<string,string>>(() => {
    const defaults = { thickness: 3, u: 0, v: 0, diameter: 6, depth: 8, opening: 10, recess: 4, angle: Math.PI/2,
      ...existing?.sizes };
    return Object.fromEntries(Object.entries(defaults).filter(([,value]) => typeof value === "number")
      .map(([key,v]) => [key, String(Number(v)/scale(key as Key, factor))]));
  });
  const graph = useMemo(() => evaluate(project.parameters), [project]);
  const keys = useMemo<Key[]>(() => {
    if (shell) return ["thickness"];
    const list: Key[] = ["u", "v", "diameter"];
    if (mode === "blind") list.push("depth");
    if (type !== "simple") list.push("opening", type === "counterbore" ? "recess" : "angle");
    return list;
  }, [shell, mode, type]);
  const draft = useMemo(() => {
    try {
      if (!selection.length || !options.length) return {};
      const faces = selection.map(role => {
        const item = options.find(o => o.face.role === role);
        if (!item) throw Error("Missing planar face. Reselect on the source solid.");
        return item.ref;
      });
      const linksForFeature = keys.flatMap(k => links[k] ? [{ target: prefix+k, parameter: links[k] }] : []);
      const sizes = Object.fromEntries(keys.map(key => {
        if (!links[key] && !values[key].trim()) throw Error(`Enter ${labels[key].toLowerCase()}.`);
        const v = links[key] ? graph.value(links[key], key === "angle" ? "angle" : "length")
          : Number(values[key])*scale(key,factor);
        return [key, v];
      }));
      const common = { body, target, name };
      if (!name.trim()) throw Error("Enter a feature name.");
      if (shell && sizes.thickness < 0.001) throw Error("Wall thickness must be at least 0.001 mm.");
      const feature: Machining = shell ? { ...common, inputs: [input], kind: "shell", operation: "shell",
        direction, faces, sizes: { thickness: sizes.thickness } } : { ...common, inputs: [input], kind: "hole",
        operation: "cut", faces: [faces[0]], sizes: holeSchema.parse({ type, mode, ...sizes }) };
      return { project: putMachining(project, feature, linksForFeature), feature };
    } catch (err) { return { error: message(err) }; }
  }, [project, options, selection, keys, links, prefix, graph, values, factor, body, target, name, input, shell, direction, type, mode]);
  const preview = useCandidate(draft.project);
  const result = preview?.scene?.get(body);
  const error = warning || prior?.error || draft.error || preview?.error || e.error ||
    (stock && !options.length ? "No unique planar faces. Choose a different body or an earlier operation." : "");
  const selected = options.filter(o => selection.includes(o.ref.roles[0]));
  const axes = !shell && selected.length ? holeAxes(new Vector3(...selected[0].face.normal!)) : undefined;
  function clear() { warn(""); e.setError(""); }
  function toggle(face: Face) {
    clear();
    const role = face.role;
    if (!role || !options.some(o => o.face === face)) return warn("Select a planar face with a unique reference.");
    select(selection.includes(role) ? selection.filter(s => s !== role) : shell ? [...selection,role] : [role]);
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) close(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [busy, close]);
  const Icon = shell ? Box : CircleDot;
  const caption = error ? "Original · Check inputs" : result ? "Validated result" :
    selection.length ? "Evaluating…" : "Select a planar face";
  return <main className="finish-mode">
    <header><Icon size={22} color="#e45b1c" /><strong>{existing ? "Edit " : ""}{title}</strong>
      <span className="plane-tag">{part.name}</span><span className="grow" />
      <Button disabled={busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={busy || !!error || !result} onClick={async () => {
        if (draft.project && result && await e.applyFeature(draft.project, name, body)) close(true);
      }}><Check size={16} />Apply {kind}</Button>
    </header>
    <div className="workspace" inert={busy}>
      {stock ? <div className="finish-views">
        <View title={shell ? "Remove faces" : "Entry face"} caption={`${selection.length} selected · Click to toggle`} part={part}>
          <Surface data={stock} body={body} />
          <Picking editor={{ mode: "face", busy: false, preview: undefined, scene,
            pick: hit => { if (hit?.element.kind === "face") toggle(hit.element); } }}
            hover={hit => highlight(hit?.element.kind === "face" ? hit.element : undefined)} />
          {selected.map(o => <Highlight key={o.face.id} solid={stock} element={o.face} />)}
          {hover && stock.topology.face[hover.id] === hover && <Highlight solid={stock} element={hover} hover />}
        </View>
        <View title="Preview" part={part} caption={caption}>
          <Surface key={result ? "candidate" : "original"} data={result ?? stock} />
        </View>
      </div> : <div className="grow p-5">Loading predecessor…</div>}
      <aside className="finish-options" onChange={clear}><div className="panel-scroll">
        <div className="section">
          <label>Target body<select className="control" aria-label="Target body" disabled={!!existing}
            value={body} onChange={ev => { choose(ev.target.value); select([]); highlight(undefined); }}>
            {parts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <label>Feature name<input className="control" value={name} maxLength={64} onChange={ev => rename(ev.target.value)} /></label>
          <label>{shell ? "Add or remove opening" : "Entry face"}<select aria-label="Planar face" className="control"
            value={shell ? "" : selection[0] ?? ""} onChange={ev => toggle(options.find(o => o.ref.roles[0] === ev.target.value)!.face)}>
            <option value="" disabled>Choose a planar face</option>
            {options.map(({ face }) => <option key={face.id} value={face.role}>{faceName(face)}</option>)}
          </select></label>
          {shell && selected.map(({ face }) => <button className="finish-edge" key={face.id} aria-pressed="true"
            onClick={() => toggle(face)}>{faceName(face)} <span>×</span></button>)}
          {shell ? <label>Direction<select aria-label="Shell direction" className="control" value={direction}
            onChange={ev => setDirection(ev.target.value === "inward" ? "inward" : "outward")}>
            <option value="inward">Inward</option><option value="outward">Outward</option>
          </select></label> : <>
            <label>Hole type<select className="control" aria-label="Hole type" value={type}
              onChange={ev => setType(ev.target.value as Hole["type"])}>
              <option value="simple">Simple</option><option value="counterbore">Counterbore</option>
              <option value="countersink">Countersink</option></select></label>
            <label>Extent<select className="control" aria-label="Hole extent" value={mode}
              onChange={ev => setMode(ev.target.value === "blind" ? "blind" : "through")}>
              <option value="through">Through All</option><option value="blind">Blind · flat bottom</option>
            </select></label>
            {axes && <p className="hint mt-3">From projected body origin. Local U ({axes.u.toArray().map(format).join(", ")}),
              V ({axes.v.toArray().map(format).join(", ")}). Depth from entry face.</p>}
          </>}
          {keys.map(key => {
            const angle = key === "angle", dimension = angle ? "angle" : "length", link = links[key];
            const allowed = project.parameters.filter(p => p.dimension === dimension);
            const value = link ? String(graph.value(link, dimension)/scale(key,factor)) : values[key];
            return <div key={key} className="mt-3"><label>{labels[key]} ({angle ? "°" : e.units})
              <input className="control" type="number" step="any" aria-label={labels[key]} disabled={!!link}
                value={value} onChange={ev => enter({ ...values, [key]: ev.target.value })} /></label>
              {!!allowed.length && <select className="control" aria-label={`${labels[key]} parameter`} value={link ?? ""}
                onChange={ev => { enter({ ...values, [key]: value }); bind({ ...links, [key]: ev.target.value }); }}>
                <option value="">{link ? "Unlink · keep value" : "Independent value"}</option>
                {allowed.map(p => <option key={p.id} value={p.id}>Linked · {p.name}</option>)}
              </select>}
            </div>;
          })}
        </div>
        <div className="section" aria-live="polite">
          {error ? <p role="alert">{error}</p> : result ? <>
            <h3>Validated preview</h3><p>Volume: {format(result.volume/factor**3)} {e.units}³</p>
            {draft.feature?.kind === "hole" && draft.feature.sizes.type === "countersink" &&
              <p>Transition depth: {format(transition(draft.feature.sizes)/factor)} {e.units}</p>}
          </> : <p className="hint">{caption}</p>}
        </div>
      </div></aside>
    </div>
  </main>;
}
