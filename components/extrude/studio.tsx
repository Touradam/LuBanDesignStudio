import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, Check, Layers3, RotateCcw } from "lucide-react";
import { extrusionSchema, type Extrusion, type Prism } from "../../lib/extrusion";
import { sourceId, type ExtrudeFeature } from "../../lib/features";
import { zero, type Part } from "../../lib/model";
import { extents } from "../../lib/placement";
import type { Basis, Sketch } from "../../lib/sketch";
import { supportLabel } from "../../lib/support";
import type { Editor } from "../use-editor";
import { Button } from "../ui/button";
import { Picker, format, holeCount, useRegions } from "./picker";
import { Preview, usePreview } from "./preview";

type Props = {
  editor: Editor;
  initial: Sketch;
  existing?: ExtrudeFeature;
  close: (applied: boolean) => void;
};
const initialSettings: Extrusion = { depth: 20, mode: "one-sided", direction: "positive" };
function orientation(plane: Basis, mode: Extrusion["mode"], reverse: boolean) {
  if (typeof plane !== "string") return mode === "symmetric" ? "±N" : reverse ? "−N" : "+N";
  const sign = mode === "symmetric" ? "±" : reverse !== (plane === "XZ") ? "−" : "+";
  return sign + ({ XY: "Z", XZ: "Y", YZ: "X" })[plane];
}

export default function ExtrudeStudio({ editor: e, initial, existing, close }: Props) {
  const [source, choose] = useState(initial);
  const [body] = useState<Part>(() => existing ? e.project.parts.find(p => p.id === existing.output)! : {
    id: crypto.randomUUID(), shape: { kind: "Extrusion" }, group: "Bodies", visible: true,
    name: `Extrusion ${1 + e.project.features.filter(f => f.kind === "extrude").length}`,
    position: zero, rotation: zero, material: "Aluminum",
  });
  const [id] = useState(() => existing?.target ?? crypto.randomUUID());
  const [name, rename] = useState(body.name);
  const settings = existing?.parameters ?? initialSettings;
  const [mode, setMode] = useState(settings.mode);
  const [reverse, flip] = useState(settings.direction === "negative");
  const [value, enter] = useState(String(settings.depth / e.factor));
  const [selection, select] = useState(existing?.profile);
  const result = useRegions(source);
  const items = result?.items ?? [];
  const region = selection ? items.find(r => r.ref === selection) : items.length === 1 ? items[0] : undefined;
  const depth = Number(value) === settings.depth / e.factor ? settings.depth : Number(value) * e.factor;
  const plane = e.scene.basis(source);
  const recipe = useMemo((): Prism | undefined => {
    const parameters = extrusionSchema.safeParse({ depth, mode,
      direction: reverse && mode === "one-sided" ? "negative" : "positive" });
    if (region && parameters.success) return { kind: "Prism", region, plane, parameters: parameters.data };
  }, [depth, mode, reverse, region, plane]);
  const preview = usePreview(recipe);
  const solid = preview?.solid;
  const error = result?.error || (region && !recipe ? "Enter a positive total depth from 0.001 to 10,000 mm." : "")
    || preview?.error || e.error;
  const normal = orientation(plane, mode, reverse);
  async function apply() {
    if (!recipe || !solid || !name.trim() || e.busy) return;
    const feature: ExtrudeFeature = { kind: "extrude", target: id, inputs: [`sketch:${source.id}`],
      profile: recipe.region.ref, output: body.id, parameters: recipe.parameters };
    if (await e.extrude(feature, { ...body, name: name.trim() })) close(true);
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === "Escape" && !e.busy) close(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, e.busy]);
  function pick(ref: string) { select(ref); e.setError(""); }
  return <main className="extrusion-mode">
    <header>
      <Layers3 size={22} color="#e45b1c" /><strong>{existing ? "Edit extrusion" : "Extrude"}</strong>
      <span className="plane-tag">New Body</span>
      <span className="grow" />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={!solid || e.busy || !name.trim()} onClick={apply}>
        <Check size={16} />{e.busy ? "Building…" : "Apply extrusion"}
      </Button>
    </header>
    <div className="workspace" inert={e.busy}>
      <div className="extrusion-views">
        <section>
          <div className="panel-head">Profile selection <small className="truncate">{supportLabel(e.project, source)}</small></div>
          <Picker sketch={source} items={items} selected={region?.ref} select={pick} invalid={!!result?.error} />
        </section>
        <section>
          <div className="panel-head">Solid preview <small>{normal} · Before placement</small></div>
          <Preview solid={solid} recipe={recipe} />
        </section>
      </div>
      <aside className="extrusion-options">
        <div className="panel-scroll">
          <div className="section">
            <label>Feature name<input aria-label="Feature name" className="control" value={name} maxLength={64}
              onChange={ev => rename(ev.target.value)} /></label>
            <label>Source sketch<select className="control" aria-label="Source sketch" value={source.id}
              onChange={ev => {
                const sketch = e.project.sketches.find(s => s.id === ev.target.value)!;
                choose(sketch); e.setError("");
                select(existing && sourceId(existing) === sketch.id ? existing.profile : undefined);
              }}>
              {e.project.sketches.filter(s => !s.archived).map(s => <option key={s.id} value={s.id}>{s.name} · {supportLabel(e.project, s)}</option>)}
            </select></label>
            {!!items.length && <label>Material region<select aria-label="Material region" className="control"
              value={region?.ref ?? ""} onChange={ev => pick(ev.target.value)}>
              <option value="" disabled>Pick a region</option>
              {items.map((r, i) => <option key={r.ref} value={r.ref}>Region {i + 1} · {holeCount(r.holes.length)} · {format(r.area / e.factor ** 2)} {e.units}²</option>)}
            </select></label>}
            <p className="hint">Pick one filled area. Empty interiors pass through the body. Dashed construction lines are ignored.</p>
          </div>
          <div className="section">
            <h3><ArrowDownUp />Extent <small>Normal {normal}</small></h3>
            <div className="extent-mode">
              {(["one-sided", "symmetric"] as const).map(m => <Button key={m} aria-pressed={mode === m}
                variant={mode === m ? "active" : "outline"} onClick={() => { setMode(m); e.setError(""); }}>
                {m === "one-sided" ? "One-sided" : "Symmetric"}</Button>)}
            </div>
            <label>Total depth ({e.units})
              <input type="number" step="any" className="control" aria-label="Extrusion depth" value={value}
                onChange={ev => { enter(ev.target.value); e.setError(""); }} />
            </label>
            <input aria-label="Adjust depth in millimeters" type="range" min="0.1"
              max={Math.min(10000, Math.max(100, settings.depth * 2, depth || 0))}
              step="0.1" value={Math.max(0.1, depth || 0)} onChange={ev => {
                enter(String(ev.target.valueAsNumber / e.factor)); e.setError("");
              }} />
            {mode === "one-sided" ? <Button variant={reverse ? "active" : "outline"} aria-pressed={reverse}
              className="w-full" onClick={() => { flip(!reverse); e.setError(""); }}>
              <RotateCcw size={14} />Reverse direction</Button> :
              <p className="hint">Half of the total depth on each side of the sketch.</p>}
          </div>
          <div className="section" aria-live="polite">
            {error ? <p className="issue" role="alert">{error}</p> : !solid ?
              <span role="status">{!result ? "Checking profiles…" : !region ? "Choose a region to preview." : "Building preview…"}</span> :
              <><h3>Validated preview <small>1 solid</small></h3>
                <p>Area <strong>{format(solid.profileArea! / e.factor ** 2)} {e.units}²</strong></p>
                <p>Volume <strong>{format(solid.volume / e.factor ** 3)} {e.units}³</strong></p>
                <p className="hint mt-2">XYZ · {extents(solid).map(v => format(v / e.factor)).join(" × ")} {e.units}</p>
              </>}
          </div>
        </div>
      </aside>
    </div>
  </main>;
}
