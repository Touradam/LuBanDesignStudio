import { useEffect, useRef, useState } from "react";
import { type Anchor, type Constraint, type Dimension, type PointRef } from "../../lib/constraint-schema";
import { anchorPoint, layout, measureDimension } from "../../lib/equations";
import type { Entity } from "../../lib/sketch";
import { ParameterLink } from "../panels";
import { Button } from "../ui/button";
import type { Editor } from "../use-editor";
import type { Session } from "./use-sketch";

export const titles: Record<Constraint["type"], string> = {
  fixed: "Fixed point", centered: "Fixed center", horizontal: "Horizontal", vertical: "Vertical",
  parallel: "Parallel", perpendicular: "Perpendicular", equalLength: "Equal length", equalRadius: "Equal radius",
  coincident: "Coincident", concentric: "Concentric", midpoint: "Midpoint", onLine: "Point on line",
  onCircle: "Point on circle", dx: "Horizontal distance", dy: "Vertical distance", distance: "Aligned distance",
  length: "Line length", radius: "Radius", diameter: "Diameter", angle: "Directed angle",
};
const anchors = (e: Entity): Anchor[] => e.kind === "point" ? ["at"] : e.kind === "circle" ? ["center"] : ["a", "b"];
const whole = (e: Entity) => ({ entity: e.id });
function options(items: Entity[], keys: Anchor[], dimension: boolean) {
  const [a, b] = items;
  const base = { version: 1 as const, id: "candidate" };
  const dim = { ...base, value: null, label: [0, 0] as [number, number] };
  const result: Constraint[] = [];
  const point = (e: Entity, i: number): PointRef => ({ entity: e.id, anchor: keys[i] });
  const p = point(a, 0);
  if (dimension) {
    if (!b && a.kind === "circle") for (const type of ["radius", "diameter"] as const)
      result.push({ ...dim, type, refs: [whole(a)] });
    if (!b && a.kind === "line") result.push({ ...dim, type: "length", refs: [whole(a)] });
    if (b?.kind === "line" && a.kind === "line")
      result.push({ ...dim, type: "angle", refs: [whole(a), whole(b)] });
    if (b || a.kind === "line" || a.kind === "arc") for (const type of ["dx", "dy", "distance"] as const)
      result.push({ ...dim, type, refs: b ? [p, point(b, 1)] : [{ entity: a.id, anchor: "a" }, { entity: a.id, anchor: "b" }] });
  } else if (!b) {
    result.push({ ...base, type: "fixed", refs: [p], target: anchorPoint(a, p.anchor) });
    if (a.kind === "line") for (const type of ["horizontal", "vertical"] as const)
      result.push({ ...base, type, refs: [whole(a)] });
  } else {
    result.push({ ...base, type: "coincident", refs: [p, point(b, 1)] });
    if (a.kind === "line" && b.kind === "line") for (const type of ["parallel", "perpendicular", "equalLength"] as const)
      result.push({ ...base, type, refs: [whole(a), whole(b)] });
    if (a.kind === "circle" && b.kind === "circle") for (const type of ["equalRadius", "concentric"] as const)
      result.push({ ...base, type, refs: [whole(a), whole(b)] });
    if (b.kind === "line") for (const type of ["midpoint", "onLine"] as const)
      result.push({ ...base, type, refs: [p, whole(b)] });
    if (b.kind === "circle") result.push({ ...base, type: "onCircle", refs: [p, whole(b)] });
  }
  return result;
}

type Props = { s: Session; e: Editor };
const unit = (d: Dimension, e: Editor) => d.type === "angle" ? Math.PI / 180 : e.factor;
export function caption(d: Dimension, value: number, e: Editor) {
  const prefix = d.type === "radius" ? "R" : d.type === "diameter" ? "Ø" : "";
  const n = value / unit(d, e);
  const text = `${prefix}${+n.toPrecision(8)}${d.type === "angle" ? "°" : ` ${e.units}`}`;
  return d.value === null ? `(${text})` : text;
}
function Value({ s, e, d, submit, editing = false }: Props & { d: Dimension; submit: (value: Dimension) => void; editing?: boolean }) {
  const [reference, ref] = useState(editing && d.value === null);
  const measured = measureDimension(d, layout(s.sketch.entities));
  const initial = d.value ?? measured;
  return <form className="dimension-fields" onSubmit={ev => {
    ev.preventDefault();
    const n = Number(new FormData(ev.currentTarget).get("value"));
    submit({ ...d, value: reference ? null : n === initial / unit(d, e) ? initial : n * unit(d, e) });
  }}>
    <label><input type="checkbox" checked={reference} onChange={() => ref(!reference)} /> Reference only</label>
    {reference ? <span>{caption({ ...d, value: null }, measured, e)}</span> :
      <label>Target ({d.type === "angle" ? "°" : e.units})
        <input aria-label="Dimension value" name="value" required type="number" step="any" defaultValue={initial / unit(d, e)} />
      </label>}
    <Button variant="default" disabled={s.busy} type="submit">{editing ? "Update dimension" : "Place dimension"}</Button>
  </form>;
}
export function DimensionEditor({ s, e, d }: Props & { d: Dimension }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const parameter = s.links.get(d.id);
  useEffect(() => {
    dialog.current?.showModal();
    const input = dialog.current?.querySelector<HTMLInputElement>("input[type=number]");
    input?.focus(); input?.select();
  }, []);
  return <dialog aria-label={parameter ? "Linked dimension" : "Edit dimension"} ref={dialog} onCancel={ev => {
    ev.preventDefault(); if (!s.busy) { s.setEditing(undefined); s.warn(""); }
  }}>
    <div className="panel-head">{titles[d.type]}
      <Button disabled={s.busy} onClick={() => { s.setEditing(undefined); s.warn(""); }}>Close</Button>
    </div>
    <div className="section">
      {parameter ? <>
        <p>{caption(d, measureDimension(d, layout(s.sketch.entities)), e)}</p>
        <ParameterLink name={parameter} hint />
      </> : <Value s={s} e={e} d={d} editing submit={updated => s.applyRule(updated)} />}
      {s.error && <p role="alert" className="issue mt-2">{s.error}</p>}
    </div>
  </dialog>;
}
function Composer({ s, e }: Props) {
  const [keys, setKeys] = useState(() => s.selected.map(item => anchors(item)[0]));
  const [index, pick] = useState(0);
  const choices = options(s.selected, keys, s.tool === "dimension");
  const c = choices[index];
  if (!c) return <p className="hint">Select a second point, endpoint or center with Shift or Multi-select.</p>;
  return <div className="composer" onChange={() => { if (s.placing) s.setPlacing(undefined); }}>
    <select aria-label="Relationship" value={index} onChange={ev => pick(+ev.target.value)}>
      {choices.map((option, i) => <option key={option.type} value={i}>{titles[option.type]}</option>)}
    </select>
    {c.refs.length === s.selected.length && c.refs.map((r, i) => "anchor" in r && s.selected[i] && <label key={i}>{i + 1}. {s.selected[i].kind}
      <select aria-label={`Anchor ${i + 1}`} value={keys[i]} onChange={ev =>
        setKeys(keys.map((k, j) => j === i ? ev.target.value as Anchor : k))}>
        {anchors(s.selected[i]).map(k => <option key={k} value={k}>{k === "a" ? "Start (A)" : k === "b" ? "End (B)" : k}</option>)}
      </select></label>)}
    {c.type === "angle" && <span className="hint">First to second, CCW positive, ±180°.</span>}
    {(c.type === "dx" || c.type === "dy") && <span className="hint">Signed, second minus first (A to B on a single edge).</span>}
    {"value" in c ? <Value key={`${index}:${keys}`} s={s} e={e} d={c} submit={d => {
      s.setPlacing({ ...d, id: crypto.randomUUID() }); s.setDimensions(true); s.warn("");
    }} /> : <Button variant="default" onClick={() => s.applyRule({ ...c, id: crypto.randomUUID() })}>Apply constraint</Button>}
  </div>;
}

export function Constraints({ s, e }: Props) {
  const { sketch, picked, analysis } = s;
  const [expanded, expand] = useState(false);
  const model = layout(sketch.entities);
  const indices = new Map(sketch.entities.map((item, index) => [item.id, index + 1]));
  const relevant = sketch.constraints.filter(c => !picked.length || c.refs.some(r => picked.includes(r.entity)));
  return <div className="section relations">
    <h3>{s.tool === "dimension" ? "Dimension" : "Constraints"}<small>{sketch.constraints.length} total</small></h3>
    {(s.tool === "dimension" || s.tool === "select") && (picked.length > 0 && picked.length <= 2 ?
      <Composer key={`${s.tool}:${picked.join()}`} s={s} e={e} /> :
      <p className="hint">Select one or two entities in order. Use Shift or Multi-select for pairs.</p>)}
    <label><input type="checkbox" checked={s.auto} onChange={() => s.setAuto(!s.auto)} /> Auto constraints</label>
    <p className="hint">New rectangle edges and connected polylines only. Snaps are temporary.</p>
    <label><input type="checkbox" checked={s.symbols} onChange={() => s.setSymbols(!s.symbols)} /> Constraint symbols</label>
    <label><input type="checkbox" checked={s.dimensions} onChange={() => s.setDimensions(!s.dimensions)} /> Dimension labels</label>
    {!!relevant.length && <details open={!!picked.length || expanded} onToggle={event => {
      if (!picked.length) expand(event.currentTarget.open);
    }}>
      <summary>{picked.length ? "Attached" : "All relationships"} ({relevant.length})</summary>
      {(picked.length > 0 || expanded) && relevant.map(c => {
        const parameter = s.links.get(c.id);
        const action = parameter ? "View" : "Edit";
        return <div key={c.id} className={`rule ${s.implicated.some(r => r.id === c.id) ? "implicated" : ""}`}>
          <button title={`Highlight ${c.type} ${c.id}`} onClick={() => s.highlight(c)}>
            {titles[c.type]} {"value" in c && caption(c, measureDimension(c, model), e)}
            <ParameterLink name={parameter} />
            <small>{c.refs.map(r => `#${indices.get(r.entity)}${"anchor" in r ? `.${r.anchor}` : ""}`).join(" · ")}
              {analysis?.redundant.includes(c.id) && " · dependent"}</small>
          </button>
          {"value" in c && <button aria-label={`${action} ${titles[c.type]}`} onClick={() => { s.warn(""); s.setEditing(c); }}>{action}</button>}
          <button aria-label={`Remove ${titles[c.type]}`} disabled={!!parameter} className="disabled:opacity-35"
            title={parameter ? "Unlink in the workspace Parameters panel to remove." : "Remove relationship"}
            onClick={() => s.removeRule(c.id)}>×</button>
        </div>;
      })}
    </details>}
  </div>;
}
