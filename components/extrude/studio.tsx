import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, Check, Layers3, RotateCcw, SquareMinus, SquarePlus } from "lucide-react";
import { extrusionSchema, type Extrusion, type Extent, type Prism } from "../../lib/extrusion";
import { linkedName } from "../../lib/bindings";
import { bodySteps, canRetarget, displayed, featureId, latestState, sourceId, stepLimit, type Modification, type Sweep } from "../../lib/features";
import { zero, type Part } from "../../lib/model";
import { extents } from "../../lib/placement";
import type { Basis, Sketch } from "../../lib/sketch";
import { supportLabel } from "../../lib/support";
import type { Editor } from "../use-editor";
import { ParameterLink } from "../panels";
import { Button } from "../ui/button";
import { Picker, format, holeCount, useRegions } from "./picker";
import { Preview, usePreview } from "./preview";

type Props = {
  editor: Editor;
  initial: Sketch;
  existing?: Sweep;
  close: (applied: boolean) => void;
};
const initialSettings: Extrusion = { depth: 20, mode: "one-sided", direction: "positive" };
const operations = { new: "New Body", join: "Join", cut: "Cut" } as const;
type Operation = keyof typeof operations;
function orientation(plane: Basis, mode: Extent["mode"], reverse: boolean) {
  if (typeof plane !== "string") return mode === "symmetric" ? "±N" : reverse ? "−N" : "+N";
  const sign = mode === "symmetric" ? "±" : reverse !== (plane === "XZ") ? "−" : "+";
  return sign + ({ XY: "Z", XZ: "Y", YZ: "X" })[plane];
}

export default function ExtrudeStudio({ editor: e, initial, existing, close }: Props) {
  const [source, choose] = useState(initial);
  const edit = existing?.kind === "modify" ? existing : undefined;
  const [operation, setOperation] = useState<Operation>(edit?.operation ?? "new");
  const [body] = useState<Part>(() => existing?.kind === "extrude" ? e.project.parts.find(p => p.id === existing.output)! : {
    id: crypto.randomUUID(), shape: { kind: "Extrusion" }, group: "Bodies", visible: true,
    name: `Extrusion ${1 + e.project.features.filter(f => f.kind === "extrude").length}`,
    position: zero, rotation: zero, material: "Aluminum",
  });
  const [id] = useState(() => existing?.target ?? crypto.randomUUID());
  const targets = e.project.parts.filter(p => p.id === edit?.body ||
    (p.group !== "Archive" && (!edit || canRetarget(e.project.features, edit, p.id))));
  const suggested = (s: Sketch) => s.plane === "UV" ? s.support.reference.body : targets.length === 1 ? targets[0].id : "";
  const [targetId, setTarget] = useState(() => edit?.body ?? suggested(initial));
  const target = targets.find(p => p.id === targetId);
  const steps = bodySteps(e.project.features);
  const [name, rename] = useState(edit?.name ?? body.name);
  const settings = existing?.parameters ?? initialSettings;
  const parameter = existing && linkedName(e.project, featureId(existing));
  const initialDepth = settings.mode === "through" ? initialSettings.depth : settings.depth;
  const [mode, setMode] = useState(settings.mode);
  const [reverse, flip] = useState(settings.direction === "negative");
  const [value, enter] = useState(String(initialDepth / e.factor));
  const [selection, select] = useState(existing?.profile);
  const result = useRegions(source);
  const items = result?.items ?? [];
  const region = selection ? items.find(r => r.ref === selection) : items.length === 1 ? items[0] : undefined;
  const depth = parameter || Number(value) === initialDepth / e.factor ? initialDepth : Number(value) * e.factor;
  const plane = e.scene.basis(source);
  const draft = useMemo(() => {
    if (!region) return;
    const direction = reverse && mode !== "symmetric" ? "negative" : "positive";
    const blind = extrusionSchema.safeParse({ depth, mode, direction }).data;
    if (operation === "new") {
      if (!blind) return;
      const recipe: Prism = { kind: "Prism", region, plane, parameters: blind };
      return { recipe };
    }
    if (!target) return;
    const common = { kind: "modify" as const, target: id, body: target.id,
      inputs: [`sketch:${source.id}`, edit?.body === target.id ? edit.inputs[1] : latestState(e.project.features, target.id)] as [string, string],
      profile: region.ref };
    const step = operation === "cut" && mode === "through"
      ? { ...common, operation, parameters: { mode, direction } } as const
      : blind && { ...common, operation, parameters: blind };
    if (!step) return;
    const feature: Modification = { ...step, name: operations[operation] };
    return { recipe: e.scene.extend(target, source, region, feature), feature };
  }, [depth, mode, reverse, region, plane, operation, target, id, source, edit, e.project.features, e.scene]);
  const recipe = draft?.recipe;
  const preview = usePreview(recipe);
  const solid = preview?.solid;
  const change = solid?.changes?.at(-1);
  const error = result?.error || (operation !== "new" && !target ? "Choose the target body to modify." : "")
    || (region && !recipe ? "Enter a positive total depth from 0.001 to 10,000 mm." : "")
    || preview?.error || e.error;
  const normal = orientation(plane, mode, reverse);
  function switchTo(op: Operation) {
    if (op === operation) return;
    setOperation(op); flip(op === "cut"); setMode("one-sided"); e.setError("");
    rename(op === "new" ? body.name : `${operations[op]} ${1 + steps.filter(f => f.operation === op).length}`);
  }
  async function apply() {
    if (!recipe || !solid || !name.trim() || e.busy) return;
    if (draft.feature) {
      if (await e.modify({ ...draft.feature, name: name.trim() })) close(true);
      return;
    }
    if (recipe.kind !== "Prism") return;
    const feature: Sweep = { kind: "extrude", target: id, inputs: [`sketch:${source.id}`],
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
      <span className="plane-tag">{operations[operation]}{operation !== "new" && target ? ` · ${target.name}` : ""}</span>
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
          <div className="panel-head">Solid preview <small>{normal} · {operation === "new" ? "Before placement" : "Target local"}</small></div>
          <Preview key={operation} solid={solid} recipe={recipe} />
        </section>
      </div>
      <aside className="extrusion-options">
        <div className="panel-scroll">
          <div className="section">
            <div className="extent-mode operation" role="group" aria-label="Operation">
              {(["new", "join", "cut"] as const).map(op => {
                const Icon = op === "new" ? Layers3 : op === "join" ? SquarePlus : SquareMinus;
                return <Button key={op} aria-pressed={op === operation} variant={op === operation ? "active" : "outline"}
                  disabled={existing ? op !== operation : op !== "new" && (!targets.length || steps.length >= stepLimit)}
                  onClick={() => switchTo(op)}><Icon size={16} />{operations[op]}</Button>;
              })}
            </div>
            {operation !== "new" && <label>Target body<select className="control" aria-label="Target body" disabled={!!edit && targets.length === 1}
              value={targetId} onChange={ev => { setTarget(ev.target.value); e.setError(""); }}>
              <option value="" disabled>Choose a body</option>
              {targets.map(p => <option key={p.id} value={p.id}>{p.name} · {p.group}
                {targets.filter(t => t.name === p.name).length > 1 ? ` · ${p.id}` : ""}{displayed(e.project.features, p) ? "" : " (hidden)"}</option>)}
            </select></label>}
            {edit && targetId !== edit.body && <p className="hint mb-3">Apply restores the previous target and moves this feature to {target?.name}. The sketch stays on its original support.</p>}
            <label>Feature name<input aria-label="Feature name" className="control" value={name} maxLength={64}
              onChange={ev => rename(ev.target.value)} /></label>
            <label>Source sketch<select className="control" aria-label="Source sketch" value={source.id}
              onChange={ev => {
                const sketch = e.project.sketches.find(s => s.id === ev.target.value)!;
                choose(sketch); e.setError(""); if (!edit) setTarget(suggested(sketch));
                select(existing && sourceId(existing) === sketch.id ? existing.profile : undefined);
              }}>
              {e.project.sketches.filter(s => !s.archived).map(s => <option key={s.id} value={s.id}>{s.name} · {supportLabel(e.project, s)}</option>)}
            </select></label>
            {!!items.length && <label>Material region<select aria-label="Material region" className="control"
              value={region?.ref ?? ""} onChange={ev => pick(ev.target.value)}>
              <option value="" disabled>Pick a region</option>
              {items.map((r, i) => <option key={r.ref} value={r.ref}>Region {i + 1} · {holeCount(r.holes.length)} · {format(r.area / e.factor ** 2)} {e.units}²</option>)}
            </select></label>}
            {operation === "new" ? <p className="hint">Pick one filled area. Empty interiors pass through the body. Dashed construction lines are ignored.</p>
              : <p className="hint">{source.plane === "UV" && target?.id === source.support.reference.body
                ? mode === "symmetric" ? "Both sides of the support" : reverse ? "Into the supporting face" : "Out from the supporting face"
                : `Along ${normal} of the source sketch`}. Confirm the target before applying.</p>}
          </div>
          <div className="section">
            <h3><ArrowDownUp />Extent <small>Normal {normal}</small></h3>
            <div className="extent-mode">
              {(["one-sided", "symmetric", "through"] as const).map(m => (m !== "through" || operation === "cut") && <Button key={m} aria-pressed={mode === m}
                disabled={!!parameter && m !== mode}
                variant={mode === m ? "active" : "outline"} onClick={() => { setMode(m); e.setError(""); }}>
                {m === "through" ? "Through All" : m === "symmetric" ? "Symmetric" : operation === "cut" ? "Blind" : "One-sided"}</Button>)}
            </div>
            {mode !== "through" && <><label>Total depth ({e.units})
              <input type="number" step="any" className="control" aria-label="Extrusion depth" value={value} disabled={!!parameter}
                onChange={ev => { enter(ev.target.value); e.setError(""); }} />
              <ParameterLink name={parameter} hint />
            </label>
            <input aria-label="Adjust depth in millimeters" type="range" min="0.1" disabled={!!parameter}
              max={Math.min(10000, Math.max(100, initialDepth * 2, depth || 0))}
              step="0.1" value={Math.max(0.1, depth || 0)} onChange={ev => {
                enter(String(ev.target.valueAsNumber / e.factor)); e.setError("");
              }} /></>}
            {mode !== "symmetric" ? <Button variant={reverse ? "active" : "outline"} aria-pressed={reverse}
              className="w-full" onClick={() => { flip(!reverse); e.setError(""); }}>
              <RotateCcw size={14} />Reverse direction</Button> :
              <p className="hint">Half of the total depth on each side of the sketch.</p>}
          </div>
          <div className="section" aria-live="polite">
            {error ? <p className="issue" role="alert">{error}</p> : !solid ?
              <span role="status">{!result ? "Checking profiles…" : !region ? "Choose a region to preview." : "Building preview…"}</span> :
              <><h3>Validated preview <small>1 solid</small></h3>
                <p>Area <strong>{format(region!.area / e.factor ** 2)} {e.units}²</strong></p>
                {change && <><p>Original {format(change.before / e.factor ** 3)} {e.units}³</p>
                  <p>{operation === "join" ? "Added" : "Removed"} <strong>{format(Math.abs(change.after - change.before) / e.factor ** 3)} {e.units}³</strong></p></>}
                <p>Volume <strong>{format(solid.volume / e.factor ** 3)} {e.units}³</strong></p>
                <p className="hint mt-2">XYZ · {extents(solid).map(v => format(v / e.factor)).join(" × ")} {e.units}</p>
              </>}
          </div>
        </div>
      </aside>
    </div>
  </main>;
}
