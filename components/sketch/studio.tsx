import { useState } from "react";
import {
  Check, Circle, CircleDot, DraftingCompass, Hand, LucideIcon, MousePointer2, MousePointerSquareDashed,
  Move, PanelRight, PenLine, RectangleHorizontal, Redo2, Ruler, Scan, Slash, Spline, SquareDashed, Undo2, X,
} from "lucide-react";
import type { SketchTool } from "../../lib/drawing";
import type { Sketch } from "../../lib/sketch";
import { IconButton } from "../panels";
import { Button } from "../ui/button";
import type { Editor } from "../use-editor";
import { Board } from "./board";
import { SketchInspector } from "./inspector";
import { shortcuts, useSketch } from "./use-sketch";
import { DimensionEditor } from "./constraints";
import { sourceId, type Sweep } from "../../lib/features";
import { Review } from "../extrude/review";
import { resolveSupport, supportLabel } from "../../lib/support";

const tools: Record<SketchTool, [string, LucideIcon, ...string[]]> = {
  select: ["Select", MousePointer2, "Select an entity. Shift-click to add to your selection."],
  dimension: ["Dimension", Ruler, "Select geometry, choose a measurement and place the label."],
  point: ["Point", CircleDot, "Place a point."],
  line: ["Line", Slash, "Pick the start.", "Pick the endpoint."],
  polyline: ["Polyline", Spline, "Pick the start.", "Pick the next endpoint. Esc ends the chain."],
  rectangle: ["Rectangle", RectangleHorizontal, "Pick the first corner.", "Pick the opposite corner."],
  center: ["Center rectangle", Scan, "Pick the center.", "Pick a corner."],
  circle: ["Circle", Circle, "Pick the center.", "Pick a point on the circle."],
  arc: ["3-point arc", DraftingCompass, "Pick the start.", "Pick a point on the arc.", "Pick the endpoint."],
  move: ["Move", Move, "Pick a base point.", "Pick the destination."],
  pan: ["Pan", Hand, "Drag to pan. Scroll or use the zoom buttons to change scale."],
};

export default function SketchStudio({ editor: e, initial, close }: {
  editor: Editor; initial: Sketch; close: (finished: boolean) => void;
}) {
  const s = useSketch(initial, e.project);
  const [attachment] = useState(() => initial.plane === "UV"
    ? e.scene.attachments.get(initial.id) ?? resolveSupport(e.project, e.scene, initial.support.reference,
      e.scene.attachments, initial.support) : undefined);
  const [review, openReview] = useState(false);
  const dependent = e.project.features.filter((f): f is Sweep =>
    (f.kind === "extrude" || f.kind === "modify") && sourceId(f) === initial.id);
  const [inspect, show] = useState(true);
  const existing = e.project.sketches.some(sketch => sketch.id === initial.id);
  async function finish() {
    if (s.placing || (s.pins.length && s.tool !== "polyline")) {
      s.warn("Complete the current operation or press Escape to discard the preview."); return;
    }
    if (await e.saveSketch(s.sketch, existing ? "Edit sketch" : "Create sketch", !attachment)) close(true);
  }
  const [title, , ...instructions] = tools[s.tool];
  return <main className="sketch-mode">
    <header>
      <PenLine size={21} color="#e65a19" /><strong>Sketch</strong>
      <span className="plane-tag truncate max-w-[30vw]">{supportLabel(e.project, initial)}</span>
      <div className="divider" />
      <IconButton icon={Undo2} title="Undo sketch edit" disabled={!s.history.index || e.busy || s.busy} click={() => s.revise(-1)} />
      <IconButton icon={Redo2} title="Redo sketch edit" disabled={s.history.index === s.history.steps.length - 1 || e.busy || s.busy} click={() => s.revise(1)} />
      <span className="grow" />
      <IconButton icon={PanelRight} title="Toggle sketch properties" active={inspect} click={() => show(!inspect)} />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={e.busy || s.busy} onClick={finish}><Check size={16} />Finish Sketch</Button>
    </header>
    <div className="workspace" inert={e.busy || s.busy}>
      <div className="drawing">
        <div className="sketch-tools" role="toolbar" aria-label="Sketch tools">
          {Object.entries(shortcuts).map(([key, tool]) => {
            const [label, Icon] = tools[tool];
            return <button key={tool} onClick={() => { s.choose(tool); if (tool === "dimension") show(true); }} title={`${label} (${key.toUpperCase()})`}
              aria-pressed={s.tool === tool} disabled={tool === "move" && !s.picked.length}>
              <Icon size={18} />{label}
            </button>;
          })}
          <button aria-pressed={s.selected.length ? s.selected.every(item => item.construction) : s.construction}
            title="Construction geometry (X)" onClick={s.toggleConstruction}><SquareDashed size={18} />Construction</button>
          <button aria-pressed={s.multi} title="Toggle multiple selection" onClick={() => { s.setMulti(!s.multi); s.choose("select"); }}>
            <MousePointerSquareDashed size={18} />Multi-select
          </button>
        </div>
        <div className="instruction"><strong>{title}</strong>{s.placing ? "Pick a position for the label. Esc cancels." : instructions[s.pins.length]}
          <span className="solve-state" role="status">{s.busy ? "Solving…" : s.implicated.length ? "Check constraints" :
            !s.analysis ? "Analysis pending" : !s.sketch.entities.length ? "Empty" :
            `${s.analysis.dof ? "Under-constrained" : "Fully constrained"} · ${s.analysis.dof} DoF${s.analysis.redundant.length ? ` · ${s.analysis.redundant.length} dependent` : ""}`}</span>
        </div>
        <Board session={s} editor={e} attachment={attachment} />
      </div>
      {inspect && <SketchInspector session={s} editor={e} />}
    </div>
    {s.editing && <DimensionEditor s={s} e={e} d={s.editing} />}
    {review && <Review editor={e} draft={s.sketch} features={dependent} close={finished => {
      if (finished) close(true); else openReview(false);
    }} />}
    {!review && !s.editing && (s.error || e.error) && <div className="notice" role="alert">{s.error || e.error}
      {!s.error && !!dependent.length && <Button disabled={s.busy || e.busy || !!s.pins.length || !!s.placing} variant="accent"
        onClick={() => { e.setError(""); openReview(true); }}>Review profiles</Button>}
      <IconButton icon={X} title="Dismiss" click={() => { s.warn(""); e.setError(""); }} /></div>}
  </main>;
}
