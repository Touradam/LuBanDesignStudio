import { useEffect, useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { linkedName } from "../../lib/bindings";
import { bodySteps, featureId, latestState, type Finish } from "../../lib/features";
import { message } from "../../lib/model";
import { edgeKey, edgeLimit, type EdgeRef } from "../../lib/reference-schema";
import { finishingEdge, resolveReference } from "../../lib/references";
import type { Edge } from "../../lib/topology";
import type { Editor } from "../use-editor";
import { ParameterLink } from "../panels";
import { usePreview } from "../extrude/preview";
import { stateName } from "../combine/details";
import { Button } from "../ui/button";
import { finishModes, FinishMetrics } from "./details";
import { FinishViews } from "./views";
import "./studio.css";

type Props = {
  editor: Editor; operation: Finish["operation"]; existing?: Finish;
  initial: EdgeRef[]; close: (applied: boolean) => void;
};

export default function FinishStudio({ editor: e, operation, existing, initial, close }: Props) {
  const { title, label, Icon } = finishModes[operation];
  const { features, parts } = e.project;
  const bodies = parts.filter(p => p.group !== "Archive" || p.id === existing?.body);
  const [target, choose] = useState(existing?.body ?? initial[0]?.body ??
    bodies.find(p => p.id === e.part?.id)?.id ?? (bodies.length === 1 ? bodies[0].id : ""));
  const part = bodies.find(p => p.id === target);
  const input = existing?.inputs[0] ?? latestState(features, target);
  const prior = usePreview(existing ? e.scene.programs.get(input) : undefined, true);
  const stock = existing ? prior?.solid : e.scene.get(target);
  const [id] = useState(() => existing?.target ?? crypto.randomUUID());
  const [name, rename] = useState(existing?.name ??
    `${title} ${1 + bodySteps(features).filter(f => f.operation === operation).length}`);
  const start = existing?.size ?? (operation === "fillet" ? 2 : 1);
  const parameter = existing && linkedName(e.project, featureId(existing));
  const [value, enter] = useState(String(start / e.factor));
  const size = parameter || Number(value) === start / e.factor ? start : Number(value) * e.factor;
  const [edges, select] = useState(existing?.edges ?? initial);
  const [hover, highlight] = useState<Edge>();
  const [warning, warn] = useState("");
  const selected = useMemo(() => {
    if (!stock) return [];
    const scene = new Map([[target, stock]]);
    return edges.flatMap(ref => {
      const match = resolveReference(ref, e.project, scene);
      return match.status === "resolved" && match.element.kind === "edge" ? [match.element] : [];
    });
  }, [stock, target, edges, e.project]);
  const invalid = !Number.isFinite(size) || size < 0.001 || size > 10000;
  const mismatch = stock && selected.length !== edges.length;
  const draft = useMemo(() => {
    if (!stock || !edges.length || invalid || mismatch) return;
    const feature: Finish = { kind: "finish", operation, target: id, body: target, name: title,
      inputs: [input], edges, propagation: "tangent", size };
    return { feature, recipe: e.scene.finish(feature) };
  }, [e.scene, id, edges, operation, target, title, input, size, invalid, mismatch, stock]);
  const preview = usePreview(draft?.recipe);
  const result = preview?.solid, change = result?.finishes?.at(-1);
  const error = warning || prior?.error || (invalid ? `${label} must be between 0.001 and 10,000 mm.` :
    mismatch ? "An edge is missing or ambiguous. Clear the set and reselect on the upstream body." : preview?.error) || e.error;
  function clear() { warn(""); e.setError(""); }
  function toggle(edge: Edge) {
    if (!stock) return;
    clear();
    try {
      const ref = finishingEdge(e.project, target, stock.topology, edge);
      const key = edgeKey(ref);
      if (edges.some(r => edgeKey(r) === key)) select(edges.filter(r => edgeKey(r) !== key));
      else if (edges.length >= edgeLimit) warn(`Select at most ${edgeLimit} edges.`);
      else select([...edges, ref]);
    } catch (err) { warn(message(err)); }
  }
  async function apply() {
    if (!draft || !change || !name.trim() || e.busy || warning) return;
    if (await e.finish({ ...draft.feature, name: name.trim() })) close(true);
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !e.busy) close(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [e.busy, close]);
  const status = result ? `${label} ${value} ${e.units} · Finished surfaces` :
    error ? "Original · Preview unavailable" : draft ? "Evaluating…" : "Original · Select edges";
  const describe = (edge: Edge) => `${edge.closed ? "Circle" : edge.type} · ${+(edge.length / e.factor).toPrecision(7)} ${e.units}`;
  return <main className="finish-mode">
    <header><Icon size={21} color="#e45b1c" /><strong>{existing ? "Edit " : ""}{title}</strong>
      <span className="plane-tag">{operation === "fillet" ? "Constant radius" : "Equal distance"}</span>
      <span className="grow" />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={!change || !name.trim() || !!warning || e.busy} onClick={apply}>
        <Check size={16} />{e.busy ? "Building…" : `Apply ${title}`}</Button>
    </header>
    <div className="workspace" inert={e.busy}>
      {stock && part ? <FinishViews key={target} part={part} stock={stock} result={result} selected={selected}
        hover={hover} highlight={highlight} toggle={toggle} caption={status} />
        : <div className="m-auto">{part ? prior?.error || "Loading upstream body…" : "Choose a target body."}</div>}
      <aside className="finish-options"><div className="panel-scroll">
        <div className="section">
          <label>Target body<select className="control" disabled={!!existing} value={target}
            onChange={ev => { clear(); choose(ev.target.value); select([]); highlight(undefined); }}>
            <option value="" disabled>Choose a body</option>
            {bodies.map(p => <option key={p.id} value={p.id}>{p.name}{bodies.some(q =>
              q.id !== p.id && q.name === p.name) ? ` · ${p.id}` : ""}</option>)}
          </select></label>
          {part && <p className="hint" title={input}>Input: {stateName(e.project, input)}</p>}
          <label>Feature name<input className="control" value={name} maxLength={64} onChange={ev => rename(ev.target.value)} /></label>
          <label>{label}<span className="numeric"><input type="number" aria-label={label} value={value} disabled={!!parameter}
            min={0.001 / e.factor} max={10000 / e.factor} step="any" onChange={ev => { clear(); enter(ev.target.value); }} />
            {e.units}</span></label>
          <ParameterLink name={parameter} hint />
          <p className="hint">{operation === "fillet" ? "One radius for all selected edges." : "Equal setback on both adjacent faces."}
            {" "}Tangent edges may continue automatically.</p>
        </div>
        <div className="section" aria-live="polite">
          {error && <p role="alert">{error}</p>}
          {change ? <><h3>Solid preview</h3>
            {change.affected > edges.length && <p className="propagation">Tangent propagation: {edges.length} selected, {change.affected} affected.</p>}
            <FinishMetrics change={change} units={e.units} /></> : !error && <p role="status">{status}</p>}
        </div>
        <div className="section">
          <h3>Selected edges ({edges.length})<Button className="ml-auto" size="sm" disabled={!edges.length}
            onClick={() => { clear(); select([]); highlight(undefined); }}>Clear</Button></h3>
          {edges.map((r, i) => <button key={edgeKey(r)} className="finish-edge" aria-label={`Remove ${r.roles.join(" / ")}`}
            onMouseEnter={() => highlight(selected[i])} onMouseLeave={() => highlight(undefined)}
            onFocus={() => highlight(selected[i])} onBlur={() => highlight(undefined)}
            onClick={() => { clear(); highlight(undefined); select(edges.filter(item => item !== r)); }}>
            <span>{selected[i] && describe(selected[i])}<small>{r.roles.join(" / ")}</small></span><X size={16} /></button>)}
          {stock && <details><summary>Browse edges</summary>
            {stock.topology.edge.filter(e => !e.seam && !e.degenerate).map(edge => {
              const names = edge.faces.map(i => stock.topology.face[i].role ?? "Unclassified").sort().join(" / ");
              return <button key={edge.id} className="finish-edge" aria-pressed={selected.includes(edge)}
                onMouseEnter={() => highlight(edge)} onMouseLeave={() => highlight(undefined)}
                onFocus={() => highlight(edge)} onBlur={() => highlight(undefined)} onClick={() => toggle(edge)}>
                <span>{describe(edge)}<small>{names}</small></span>{selected.includes(edge) && <Check size={16} />}</button>;
            })}</details>}
        </div>
      </div></aside>
    </div>
  </main>;
}
