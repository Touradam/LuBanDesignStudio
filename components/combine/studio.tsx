import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Blend, Box, Check, Combine as Union, MinusSquare, Scan } from "lucide-react";
import { Canvas } from "@react-three/fiber";
import { Bounds, OrbitControls } from "@react-three/drei";
import { displayed, featureId, latestState, type Combine } from "../../lib/features";
import type { Part } from "../../lib/model";
import { placement } from "../../lib/placement";
import type { Solid } from "../../lib/kernel";
import { Surface, usePreview } from "../extrude/preview";
import type { Editor } from "../use-editor";
import { Button } from "../ui/button";
import { GraphicsBoundary } from "../viewport";
import { operations, stateName, Volumes } from "./details";
import "./studio.css";

const modes = ["union", "subtract", "intersect"] as const;
const icons = { union: Union, subtract: MinusSquare, intersect: Scan };
const hints = { union: "Join touching or overlapping solids.", subtract: "Remove the tool’s overlap from the target.",
  intersect: "Keep only the volume shared by both bodies." };
const views = ["Bodies", "Inputs", "Changes", "Common", "Result"] as const;
type View = typeof views[number];
type Role = "Target" | "Tool";
type Props = { editor: Editor; existing?: Combine; close: (applied: boolean) => void };

function Result({ view, solid, op }: { view: View; solid: Solid; op: Combine["operation"] }) {
  if (view === "Inputs") return <><Surface data={solid.original!} /><Surface data={solid.toolMesh!} accent="#8759b7" /></>;
  if (view === "Common") return <Surface data={solid.commonMesh ?? solid.delta!} accent="#376fa2" />;
  if (view === "Result") return <Surface data={solid} />;
  return <>
    {op !== "intersect" && <Surface data={solid} />}
    <Surface data={solid.delta!} accent={op === "union" ? "#138458" : op === "subtract" ? "#cc4d22" : "#376fa2"} />
  </>;
}

export default function CombineStudio({ editor: e, existing, close }: Props) {
  const { parts, features } = e.project;
  const available = parts.filter(p => p.group !== "Archive" || p.id === existing?.body);
  const picked = [...new Set(e.picks.map(hit => hit.body))];
  const current = available.find(p => p.id === e.part?.id);
  const [id] = useState(() => existing?.target ?? crypto.randomUUID());
  const [op, setOp] = useState<Combine["operation"]>(existing?.operation ?? "union");
  const [name, rename] = useState(existing?.name ?? `Combine ${features.filter(f => f.kind === "combine").length + 1}`);
  const [keep, setKeep] = useState(existing?.keepTool ?? false);
  const [a, setA] = useState(existing?.body ?? (picked.length === 2 ? picked[0] : current?.id ?? ""));
  const [b, setB] = useState(existing?.tool ?? (picked.length === 2 ? picked[1] : ""));
  const [role, setRole] = useState<Role>(a ? "Tool" : "Target");
  const [view, show] = useState<View>(a && b ? "Changes" : "Bodies");
  const target = available.find(p => p.id === a), tool = available.find(p => p.id === b);
  const prior = existing ? features.slice(0, features.indexOf(existing)) : features;
  const targetState = existing?.inputs[0] ?? latestState(features, a);
  const toolState = existing?.tool === b ? existing.inputs[1] : latestState(prior, b);
  const draft = useMemo(() => {
    if (!target || !tool || target === tool) return;
    const f: Combine = { kind: "combine", target: id, body: target.id, tool: tool.id, operation: op,
      inputs: [targetState, toolState], name: operations[op], keepTool: false };
    return { f, recipe: e.scene.combine(target, tool, f) };
  }, [e.scene, id, target, tool, targetState, toolState, op]);
  const preview = usePreview(draft?.recipe);
  const solid = preview?.solid;
  const change = solid?.pairs?.at(-1);
  const error = preview?.error || e.error;
  const active = solid && target && (view !== "Common" || change?.overlap) ? view : "Bodies";
  const otherUse = features.some(f => f.kind === "combine" && f.target !== id && f.tool === b && !f.keepTool);
  const suffix = (p: Part) => available.some(other => other.id !== p.id && other.name === p.name) ? ` · ${p.id}` : "";
  function allowed(p: Part, slot: Role) {
    if (slot === "Target") return !existing && p.id !== b;
    return p.id !== a && p.group !== "Archive" && prior.some(f => featureId(f) === latestState(prior, p.id));
  }
  function choose(slot: Role, p: Part) {
    if (!allowed(p, slot)) return;
    if (slot === "Target") { setA(p.id); setRole("Tool"); }
    else { setB(p.id); if (!a) setRole("Target"); }
    e.setError("");
    show((slot === "Target" ? b : a) ? "Changes" : "Bodies");
  }
  function select(slot: Role) {
    const value = slot === "Target" ? a : b;
    return <div className="combine-field">
      <Button size="sm" variant={active === "Bodies" && role === slot ? "active" : "outline"}
        aria-label={`Pick ${slot.toLowerCase()} in viewport`} disabled={slot === "Target" && !!existing}
        onClick={() => { setRole(slot); show("Bodies"); }}>{slot}</Button>
      <select className="control" aria-label={`${slot} body`} value={value} disabled={slot === "Target" && !!existing}
        onChange={ev => choose(slot, available.find(p => p.id === ev.target.value)!)}>
        <option value="" disabled>Choose a body</option>
        {available.map(p => <option key={p.id} value={p.id} disabled={!allowed(p, slot)}>
          {p.name}{suffix(p)}{displayed(features, p) ? "" : " (hidden)"}</option>)}
      </select>
    </div>;
  }
  async function apply() {
    if (!draft || !change || !name.trim() || e.busy) return;
    if (await e.combine({ ...draft.f, keepTool: keep, name: name.trim() })) close(true);
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !e.busy) close(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [e.busy, close]);
  const caption = active === "Bodies" ? `Pick ${role.toLowerCase()} in the viewport or explorer`
    : active === "Inputs" ? `Target: ${target?.name} · Tool: ${tool?.name}`
    : active === "Changes" ? (op === "union" ? "Added material" : op === "subtract" ? "Removed material" : "Retained material")
    : active === "Common" ? "Shared volume" : `Result: ${target?.name}`;
  return <main className="combine-mode">
    <header><Blend size={21} color="#e45b1c" /><strong>{existing ? "Edit Combine" : "Combine"}</strong>
      <span className="plane-tag">{operations[op]}</span><span className="grow" />
      <Button disabled={e.busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={!change || !name.trim() || e.busy} onClick={apply}><Check size={16} />
        {e.busy ? "Building…" : "Apply Combine"}</Button>
    </header>
    <div className="workspace" inert={e.busy}>
      <section className="prism-preview" aria-label="Combine preview">
        <GraphicsBoundary>
          <Canvas frameloop="demand" camera={{ position: [135, -185, 140], fov: 38, up: [0, 0, 1] }} dpr={[1, 2]}>
            <hemisphereLight intensity={1.65} />
            <directionalLight intensity={2} position={[4, -3, 7]} />
            <directionalLight intensity={1.3} position={[-4, 1, -3]} />
            <OrbitControls makeDefault enableDamping={false} />
            <Bounds fit clip observe margin={1.35} key={`${active}:${a}:${b}:${op}`}>
              {active === "Bodies" ? available.map(p => displayed(features, p) && <group key={p.id} matrix={placement(p)}
                matrixAutoUpdate={false} onClick={event => {
                  if (event.delta < 4 && allowed(p, role)) { event.stopPropagation(); choose(role, p); }
                }}>
                <Surface data={e.scene.get(p.id)!} accent={p.id === a ? "#397dae" : p.id === b ? "#8759b7" : undefined} />
              </group>) : solid && target && <group matrix={placement(target)} matrixAutoUpdate={false}>
                <Result view={active} solid={solid} op={op} />
              </group>}
            </Bounds>
          </Canvas>
        </GraphicsBoundary>
        <div className="comparison" role="group" aria-label="Combine display">
          {views.map(v => <button key={v} aria-pressed={active === v} disabled={v !== "Bodies" && (!solid || (v === "Common" && !change?.overlap))}
            onClick={() => show(v)}>{v}</button>)}
        </div>
        <span className="preview-caption">{caption}</span>
      </section>
      <aside className="combine-options"><div className="panel-scroll">
        <div className="section">
          <h3>Operation</h3>
          <div className="extent-mode operation">{modes.map(mode => {
            const Icon = icons[mode];
            return <Button key={mode} variant={mode === op ? "active" : "outline"} aria-pressed={mode === op}
              onClick={() => { e.setError(""); setOp(mode); show("Changes"); }}><Icon size={17} />{operations[mode]}</Button>;
          })}</div>
          <p className="hint">{hints[op]}</p>
          <label className="block mt-3">Feature name<input className="control w-full mt-1" value={name} maxLength={64}
            onChange={ev => rename(ev.target.value)} /></label>
        </div>
        <div className="section">
          <h3>Input bodies<Button size="sm" className="ml-auto" disabled={!!existing || !target || !tool}
            onClick={() => { setA(b); setB(a); e.setError(""); show("Changes"); }}><ArrowLeftRight size={14} />Swap</Button></h3>
          {select("Target")}{select("Tool")}
          {target && <p className="hint">Modifies {target.name} only.</p>}
          {existing && <p className="hint">Input states: {stateName(e.project, targetState)} / {stateName(e.project, toolState)}</p>}
          <label className="flex items-center gap-2 mt-3 mb-1 font-medium"><input type="checkbox" checked={keep}
            onChange={ev => setKeep(ev.target.checked)} />Keep Tool</label>
          <p className="hint">{!keep ? "Hide the tool after Apply. It stays editable in the explorer."
            : otherUse ? "Another Combine still hides this tool." : "Respect the tool’s normal visibility."}</p>
        </div>
        <div className="section" aria-live="polite">
          {error && <p role="alert" className="issue">{error}</p>}
          {change ? <><h3>Volume balance <small>1 solid</small></h3><Volumes operation={op} change={change} units={e.units} /></>
            : !error && <span role="status">{draft ? "Evaluating solids…" : "Select a target and a separate tool."}</span>}
        </div>
        <div className="section combine-list">
          <h3>Body explorer <small>Pick {role.toLowerCase()}</small></h3>
          {available.map(p => <button key={p.id} disabled={!allowed(p, role)} title={p.id} onClick={() => choose(role, p)}>
            <Box size={15} /><span>{p.name}{suffix(p)}</span><small>{p.id === a ? "Target" : p.id === b ? "Tool" :
              displayed(features, p) ? p.group : "Hidden"}</small></button>)}
        </div>
      </div></aside>
    </div>
  </main>;
}
