import { useEffect, useMemo, useState } from "react";
import { Check, RotateCw } from "lucide-react";
import { datumType } from "../lib/construction";
import { bodySteps, canRetarget, featureId, latestState, orderFeatures, stepLimit, type RevolveFeature, type Turn } from "../lib/features";
import { message, zero, type Part } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { inUnit } from "../lib/parameters/math";
import { checkRevolution, resolveAxis, revolution, type Revolve } from "../lib/revolve";
import { tau, type Sketch } from "../lib/sketch";
import { supportLabel } from "../lib/support";
import { Picker, format, holeCount, useRegions } from "./extrude/picker";
import { Preview, usePreview } from "./extrude/preview";
import { Button } from "./ui/button";
import type { Editor } from "./use-editor";

type Props = { editor: Editor; initial: Sketch; existing?: RevolveFeature | Turn; close: (applied: boolean) => void };
const modes = { new: "New Body", join: "Join", cut: "Cut" };
type Mode = keyof typeof modes;
const axisKey = (a: Revolve["axis"]) => typeof a === "string" ? a : "datum" in a ? `datum:${a.datum}` : `line:${a.line}`;

function validated<T>(build: () => T): T | { error: string; feature?: never; recipe?: never } {
  try { return build(); }
  catch (err) { return { error: message(err) }; }
}

export default function RevolveStudio({ editor: e, initial, existing, close }: Props) {
  const [source, choose] = useState(initial);
  const [selection, select] = useState(existing?.profile);
  const [axis, setAxis] = useState<Revolve["axis"]>(existing?.parameters.axis ?? "vertical");
  const [direction, setDirection] = useState<Revolve["direction"]>(existing?.parameters.direction ?? "forward");
  const [link, bind] = useState(existing ? e.project.bindings.find(b => b.target === featureId(existing))?.parameter : undefined);
  const [literal, enter] = useState<number | string>(existing?.parameters.angle ?? tau);
  const angle = link ? evaluate(e.project.parameters).value(link, "angle")
    : typeof literal === "number" ? literal : Number(literal) * (Math.PI / 180);
  const driver = link && e.project.parameters.find(p => p.id === link);
  const radians = driver && (driver.displayUnit ?? (driver.definition.kind === "input" && driver.definition.unit)) === "rad";
  const edit = existing?.kind === "turn" ? existing : undefined;
  const [operation, switchTo] = useState<Mode>(edit?.operation ?? "new");
  const [id] = useState(() => existing?.target ?? crypto.randomUUID());
  const [body] = useState<Part>(() => existing?.kind === "revolve" ? e.project.parts.find(p => p.id === existing.output)! : {
    id: crypto.randomUUID(), shape: { kind: "Revolution" }, group: "Bodies", visible: true, material: "Aluminum",
    position: zero, rotation: zero, name: `Revolve ${1 + e.project.features.filter(f => f.kind === "revolve").length}`,
  });
  const [name, rename] = useState(edit?.name ?? body.name);
  const targets = e.project.parts.filter(p => p.id === edit?.body ||
    (p.group !== "Archive" && (!edit || canRetarget(e.project.features, edit, p.id))));
  const [targetId, setTarget] = useState(edit?.body ?? (initial.plane === "UV" ? initial.support.reference.body
    : targets.length === 1 ? targets[0].id : e.part?.id ?? ""));
  const result = useRegions(source);
  const items = result?.items ?? [];
  const region = selection ? items.find(r => r.ref === selection) : items.length === 1 ? items[0] : undefined;
  const guide = useMemo(() => validated(() => resolveAxis(source, axis, e.scene.datums, e.scene.basis(source))),
    [source, axis, e.scene]);
  const draft = useMemo(() => validated(() => {
    if (!region) return;
    const parameters = { axis, direction, angle };
    const input = `sketch:${source.id}`, profile = region.ref;
    const datum = typeof axis === "object" && "datum" in axis ? axisKey(axis) : undefined;
    // A later construction axis can be independent or depend on this very solid.
    if (existing && datum) orderFeatures(e.project.features.map(f => {
      if (featureId(f) !== featureId(existing)) return f;
      return existing.kind === "revolve" ? { ...existing, inputs: [input, datum] }
        : { ...existing, inputs: [input, existing.inputs[1], datum] };
    }));
    const recipe = revolution(e.scene.basis(source), source, region, parameters, e.scene.datums);
    checkRevolution(recipe);
    if (operation === "new") {
      const feature: RevolveFeature = { kind: "revolve", target: id, profile, parameters, output: body.id,
        inputs: datum ? [input, datum] : [input] };
      return { recipe, feature, error: undefined };
    }
    const target = e.project.parts.find(p => p.id === targetId);
    if (!target || target.group === "Archive") throw Error("Select an active target body for the revolution.");
    if (!edit && bodySteps(e.project.features).length >= stepLimit)
      throw Error(`The project already has ${stepLimit} modification steps. Choose New Body.`);
    const predecessor = edit?.body === target.id ? edit.inputs[1] : latestState(e.project.features, target.id);
    const feature: Turn = { kind: "turn", operation, name: modes[operation], target: id, profile, parameters,
      body: target.id, inputs: datum ? [input, predecessor, datum] : [input, predecessor] };
    return { recipe: e.scene.extend(target, source, region, feature), feature, error: undefined };
  }), [region, axis, direction, angle, operation, id, body.id, targetId, edit, existing, source, e.project.parts, e.project.features, e.scene]);
  const preview = usePreview(draft?.recipe);
  const solid = preview?.solid;
  const change = solid?.turns?.at(-1);
  const error = result?.error || ("error" in guide && guide.error) || draft?.error || preview?.error || e.error;
  const volume = (v: number) => `${format(v / e.factor ** 3)} ${e.units}³`;
  async function apply() {
    const feature = draft?.feature;
    if (!solid || !feature || !name.trim() || e.busy) return;
    const accepted = feature.kind === "revolve"
      ? await e.revolve(feature, { ...body, name: name.trim() }, link)
      : await e.revolve({ ...feature, name: name.trim() }, undefined, link);
    if (accepted) close(true);
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === "Escape" && !e.busy) close(false); }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, e.busy]);
  function pick(ref: string) { select(ref); e.setError(""); }
  return <main className="extrusion-mode">
    <header>
      <RotateCw size={22} color="#e45b1c" /><strong>{existing ? "Edit revolve" : "Revolve"}</strong>
      <span className="plane-tag">{modes[operation]}</span><span className="grow" />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={!solid || !name.trim() || e.busy} onClick={apply}>
        <Check size={16} />{e.busy ? "Building…" : "Apply revolve"}
      </Button>
    </header>
    <div className="workspace" inert={e.busy}>
      <div className="extrusion-views">
        <section>
          <div className="panel-head">Profile and axis <small>{supportLabel(e.project, source)}</small></div>
          <Picker sketch={source} items={items} selected={region?.ref} select={pick} invalid={!!result?.error}
            axis={"error" in guide ? undefined : guide} />
        </section>
        <section>
          <div className="panel-head">Solid preview <small>{operation === "new" ? "Before placement" : "Target local"}</small></div>
          <Preview key={operation} solid={solid} recipe={draft?.recipe} />
        </section>
      </div>
      <aside className="extrusion-options" onChange={() => e.setError("")}>
        <div className="panel-scroll">
          <div className="section">
            <div className="extent-mode operation" role="group" aria-label="Operation">
              {(["new", "join", "cut"] as const).map(mode => <Button key={mode}
                aria-pressed={operation === mode} variant={operation === mode ? "active" : "outline"}
                disabled={existing ? (edit ? mode === "new" : mode !== "new") : mode !== "new" && !targets.length}
                onClick={() => {
                  switchTo(mode); e.setError("");
                  if (!existing) rename(mode === "new" ? body.name : `Revolve ${modes[mode]} ${e.project.features.filter(f => f.kind === "turn").length + 1}`);
                }}>{modes[mode]}</Button>)}
            </div>
            {operation !== "new" && <label>Target body<select aria-label="Target body" className="control"
              value={targetId} onChange={ev => setTarget(ev.target.value)}>
              <option disabled value="">Choose a body</option>
              {targets.map(p => <option key={p.id} value={p.id}>{p.name} · {p.group}</option>)}
            </select></label>}
            <label>Feature name<input aria-label="Feature name" className="control" value={name} maxLength={64}
              onChange={ev => rename(ev.target.value)} /></label>
            <label>Source sketch<select className="control" aria-label="Source sketch" value={source.id}
              onChange={ev => {
                choose(e.project.sketches.find(s => s.id === ev.target.value)!);
                select(undefined); setAxis("vertical");
              }}>
              {e.project.sketches.filter(s => !s.archived).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
            <label>Profile<select aria-label="Profile" className="control" value={region?.ref ?? ""} onChange={ev => pick(ev.target.value)}>
              <option value="" disabled>Choose a closed region</option>
              {items.map((r, i) => <option value={r.ref} key={r.ref}>Region {i + 1} · {holeCount(r.holes.length)}</option>)}
            </select></label>
            <label>Axis<select className="control" aria-label="Revolve axis" value={axisKey(axis)}
              onChange={ev => {
                const key = ev.target.value;
                setAxis(key === "vertical" || key === "horizontal" ? key :
                  key.startsWith("datum:") ? { datum: key.slice(6) } : { line: key.slice(5) });
              }}>
              <option value="horizontal">Horizontal axis</option><option value="vertical">Vertical axis</option>
              {e.project.features.map(f => f.kind === "datum" && datumType(f.spec) === "axis" &&
                <option key={featureId(f)} value={featureId(f)}>{f.name} · Construction axis</option>)}
              {source.entities.map((line, i) => line.kind === "line" && <option key={line.id} value={`line:${line.id}`}>
                {line.construction ? "Centerline" : "Line"} {i + 1} · {format(line.a[0] / e.factor)}, {format(line.a[1] / e.factor)}
              </option>)}
            </select></label>
            <label>Direction<select className="control" value={direction} onChange={ev => setDirection(ev.target.value as Revolve["direction"])}>
              <option value="forward">Forward</option><option value="reverse">Reverse</option><option value="symmetric">Symmetric</option>
            </select></label>
            <label>Total angle ({radians ? "rad" : "°"})<input className="control" aria-label="Revolve angle" type="number" step="any" max={radians ? tau : 360}
              disabled={!!link} value={link || typeof literal === "number"
                ? +inUnit({ dimension: "angle", value: angle }, radians ? "rad" : "deg").toPrecision(12) : literal}
              onChange={ev => enter(ev.target.value)} /></label>
            <label>Angle parameter<select className="control" aria-label="Angle parameter" value={link ?? ""}
              onChange={ev => { enter(angle); bind(ev.target.value || undefined); }}>
              <option value="">{link ? "Unlink · keep angle" : "Independent angle"}</option>
              {e.project.parameters.filter(p => p.dimension === "angle").map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          </div>
          <div className="section" aria-live="polite">
            {error ? <p className="issue" role="alert">{error}</p> : solid ? <>
              <h3>Validated preview <small>1 solid</small></h3>
              <p><strong>Volume: {volume(solid.volume)}</strong></p>
              {change && <p>{operation === "join" ? "Added" : "Removed"}: {volume(Math.abs(change.after - change.before))}</p>}
              <p className="hint">{solid.topology.face.length} faces · {solid.topology.edge.length} edges</p>
            </> : <p className="hint">{!result ? "Checking boundaries…" : !region ? "Select a filled region." : "Building preview…"}</p>}
          </div>
        </div>
      </aside>
    </div>
  </main>;
}
