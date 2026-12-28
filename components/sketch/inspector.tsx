import { useEffect, useRef, useState, type FormEvent } from "react";
import { Move, Ruler, Trash2 } from "lucide-react";
import { lineLength, preciseEnd } from "../../lib/drawing";
import { message } from "../../lib/model";
import { arc, distance, type Entity, type XY } from "../../lib/sketch";
import { NumberField, TextField } from "../panels";
import { Button } from "../ui/button";
import type { Editor } from "../use-editor";
import { isDrawing, type Session } from "./use-sketch";
import { Constraints } from "./constraints";
import { supportLabel } from "../../lib/support";
import { linkedName } from "../../lib/bindings";

type Props = { session: Session; editor: Editor };
function Placement({ session: s, editor: e }: Props) {
  const mode = s.tool;
  const [u, v] = s.sketch.plane === "Datum" ? "UV" : s.sketch.plane;
  const sizes = mode === "rectangle" || mode === "center" ? ["Width", "Height"]
    : mode === "line" || mode === "polyline" ? ["Length", "Angle"]
    : mode === "circle" ? ["Radius"] : [];
  const origin = s.pins[0] ?? [0, 0];
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const data = new FormData(ev.currentTarget);
    const number = (key: string) => Number(data.get(key)) * (key === "Angle" ? 1 : e.factor);
    const start: XY = [number(u), number(v)];
    try {
      if (mode === "move") s.move(start);
      else if (!sizes.length) s.place(start);
      else if (isDrawing(mode)) {
        const end = preciseEnd(mode, start, number(sizes[0]), number(sizes[1]));
        s.create(mode, [start, end]);
      }
    } catch (err) { s.warn(message(err)); }
  }
  const anchor = mode !== "arc" && mode !== "move";
  return <form className="section precision" onSubmit={submit}>
    <h3><Ruler />{mode === "move" ? "Displacement" : "Precision input"}<small>{e.units}</small></h3>
    <div className="entry-fields">
      {[u, v, ...sizes].map((label, i) => {
        const title = i >= 2 ? label : `${mode === "move" ? "Δ" : mode === "circle" || mode === "center" ? "Center " : ""}${label}`;
        return <label key={i < 2 ? `${label}:${s.pins.join()}` : label}>{title}{label === "Angle" ? " (°)" : ""}
          <input name={label} aria-label={title} type="number" required step="any"
            defaultValue={i < 2 ? (anchor ? origin[i] / e.factor : 0) : label === "Angle" ? 0 : undefined} />
        </label>;
      })}
    </div>
    <Button type="submit" variant="default" className="w-full mt-3">
      {mode === "move" ? "Apply move" : mode === "arc" ? "Place arc point" : `Add ${mode === "center" ? "center rectangle" : mode}`}
    </Button>
  </form>;
}

function Parameters({ session: s, editor: e, item }: Props & { item: Entity }) {
  const [u, v] = s.sketch.plane === "Datum" ? "UV" : s.sketch.plane;
  const size = s.sketch.constraints.find(c => s.links.has(c.id) && c.refs.every(r => r.entity === item.id) &&
    (c.type === "length" || c.type === "distance" || c.type === "radius" || c.type === "diameter"));
  const linked = size && s.links.get(size.id);
  const field = (label: string, value: number, apply: (n: number) => Entity, parameter?: string) =>
    <NumberField key={label} label={label} unit={e.units} value={value / e.factor} linked={parameter}
      save={n => s.edit(item.id, () => apply(n * e.factor))} />;
  function position(key: string, p: XY) {
    return [u, v].map((axis, i) => field(`${key} ${axis}`, p[i], n => {
      const point: XY = [...p];
      point[i] = n;
      return { ...item, [key]: point };
    }));
  }
  return <div className="entity-fields">
    {item.kind === "point" ? position("at", item.at) : item.kind === "circle" ? <>
      {field("Radius", item.radius, radius => ({ ...item, radius }), linked)}
      {position("center", item.center)}
    </> : <>
      {item.kind === "line" && field("Length", distance(item.a, item.b), n => lineLength(item, n), linked)}
      {position("a", item.a)}
      {item.kind === "arc" && position("through", item.through)}
      {position("b", item.b)}
      {item.kind === "arc" && <small>Radius {+(arc(item.a, item.through, item.b).radius / e.factor).toFixed(5)} {e.units}</small>}
    </>}
  </div>;
}

export function SketchInspector({ session: s, editor: e }: Props) {
  const [showList, toggleList] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.scrollTo(0, 0); }, [s.tool, s.picked]);
  const entity = s.selected.length === 1 ? s.selected[0] : undefined;
  return <aside className="sketch-inspector">
    <div className="panel-head">
      <TextField label="sketch" value={s.sketch.name} save={s.rename} />
      <span className="plane-tag">{s.sketch.plane}</span>
    </div>
    <div className="panel-scroll" ref={panel}>
      {s.sketch.plane === "Datum" && <div className="section">
        <h3>Construction plane</h3>
        <p className="break-words">{supportLabel(e.project,s.sketch)}</p>
        <p className="hint">Draw in local U/V coordinates. Edit the shared plane in Construction Geometry.</p>
      </div>}
      {s.sketch.plane !== "Datum" && s.sketch.plane !== "UV" && s.tool === "select" && !s.picked.length && <div className="section">
        <NumberField label="Plane offset" unit={e.units} value={(s.sketch.offset ?? 0)/e.factor}
          linked={linkedName(e.project,`offset:${s.sketch.id}`)} save={n => s.setOffset(n*e.factor)} />
        <p className="hint">Along {({ XY:"+Z", XZ:"−Y", YZ:"+X" })[s.sketch.plane]}. Link in Parameters after finishing.</p>
      </div>}
      {s.sketch.plane === "UV" && <div className="section">
        <h3>Support <small>Read only</small></h3>
        <p className="break-words">{supportLabel(e.project, s.sketch)}</p>
        <p className="hint mt-1">Dashed teal edges mark the face. Draw anywhere on its U/V plane.</p>
      </div>}
      {(isDrawing(s.tool) || s.tool === "move") && <Placement key={`${s.tool}:${e.units}`} session={s} editor={e} />}
      <Constraints s={s} e={e} />
      {s.selected.length > 0 && <div className="section">
        <h3>{entity ? `Selected ${entity.kind}` : `${s.selected.length} selected`}</h3>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => s.choose("move")}><Move size={14} />Move</Button>
          <Button variant="outline" size="sm" disabled={!!s.linkedSelection} onClick={s.remove}><Trash2 size={14} />Remove</Button>
        </div>
        {entity && <Parameters session={s} editor={e} item={entity} />}
        <p className="hint mt-2">{s.linkedSelection
          ? "Unlink attached dimensions in the workspace Parameters panel to edit their values or remove this geometry."
          : "Connected geometry follows edits. Edit a driving dimension to change a locked size."}</p>
      </div>}
      <div className="section profile-status" aria-live="polite">
        <h3>Profiles<small>{s.sketch.entities.length} entities</small></h3>
        {s.report ? <>
          <div className="counts"><span>{s.report.closed.length} closed</span>
            <span>{s.report.open.length} open</span><span>{s.report.invalid.length} invalid</span></div>
          {s.report.issues.map(issue => <p className="issue" key={issue}>{issue}</p>)}
          {s.report.invalid.length > 0 ? <p className="hint">Save as a sketch now. Repair flagged edges before using these profiles for solids.</p>
            : s.report.open.length > 0 && <p className="hint">Open lines and tangent arcs can form a Sweep path. Close the boundary to use it as a solid profile.</p>}
          {!s.report.issues.length && <p className="hint">Green boundaries are closed. Solid endpoint dots indicate fully constrained entities. Dashed guides and points are excluded.</p>}
        </> : s.report === null ? <p className="issue">Analysis unavailable. Reopen the sketch to retry.</p> : "Checking boundaries…"}
      </div>
      <div className="section">
        <h3>Snapping</h3>
        <label><input type="checkbox" checked={s.snapping} onChange={() => s.setSnapping(!s.snapping)} /> References and alignment</label>
        <label><input type="checkbox" checked={s.gridSnap} disabled={!s.snapping} onChange={() => s.setGridSnap(!s.gridSnap)} /> Grid points</label>
        <p className="hint mt-2">Snaps guide placement only. Hold Alt to bypass them.</p>
      </div>
      {!!s.sketch.entities.length && <div className="section">
        <Button size="sm" variant="outline" onClick={() => toggleList(!showList)}>{showList ? "Hide" : "Show"} entity list</Button>
        {showList && s.sketch.entities.map((item, i) => <button key={item.id} className="entity-entry"
          aria-pressed={s.picked.includes(item.id)} onClick={ev => {
            if (s.tool !== "select" && s.tool !== "dimension") s.choose("select");
            s.selectItem(item.id, ev.shiftKey);
          }}>{i + 1}. {item.kind}{item.construction ? " · construction" : ""}</button>)}
      </div>}
    </div>
  </aside>;
}
