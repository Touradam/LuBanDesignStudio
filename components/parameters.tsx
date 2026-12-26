import { useEffect, useMemo, useRef, useState } from "react";
import { FunctionSquare, Link2, Plus, Variable, X } from "lucide-react";
import { affectedConsumers, consumers, linkedName } from "../lib/bindings";
import { current, message, type Project } from "../lib/model";
import { preview, type Changes } from "../lib/parameters/edit";
import { evaluate } from "../lib/parameters/graph";
import { inUnit } from "../lib/parameters/math";
import { units, unitDimension, type Dimension, type Parameter, type Unit } from "../lib/parameters/schema";
import { Button } from "./ui/button";
import type { Editor } from "./use-editor";
import css from "./parameters.module.css";

function draftFor(project: Project, p?: Parameter) {
  const id = p?.id ?? crypto.randomUUID(), input = p?.definition.kind === "input" ? p.definition : undefined;
  return {
    id, name: p?.name ?? "", description: p?.description ?? "", dimension: p?.dimension ?? "length",
    kind: p?.definition.kind ?? "input", unit: input?.unit ?? (p?.dimension === "angle" ? "deg" : "mm"),
    display: p?.displayUnit ?? "", value: input ? String(input.value) : "",
    expression: p ? evaluate(project.parameters).formula(id) ?? "" : "",
    targets: project.bindings.filter(b => b.parameter === id).map(b => b.target),
  };
}
type Draft = ReturnType<typeof draftFor>;
function proposed(project: Project, d: Draft, existing: boolean) {
  if (!d.name) return { error: "Enter a parameter name." };
  if (d.kind === "input" && !d.value.trim()) return { error: "Enter a numeric value." };
  if (d.kind === "expression" && !d.expression.trim()) return { error: "Enter a formula with explicit units for physical quantities." };
  try {
    const item = {
      id: d.id, name: d.name, description: d.description || undefined, dimension: d.dimension,
      displayUnit: (d.display || undefined) as Unit | undefined,
      definition: d.kind === "expression" ? d.expression : {
        kind: "input" as const, value: Number(d.value), unit: d.dimension === "scalar" ? undefined : d.unit,
      },
    };
    const changes: Changes = existing ? { edit: [item] } : { create: [item] };
    const plan = preview(project.parameters, changes);
    // Keep surviving links in their original order. A value-only edit should
    // have the same native representation as the equivalent API transaction.
    const added = new Set(d.targets);
    const retained = project.bindings.filter(b => b.parameter !== d.id || added.delete(b.target));
    const bindings = [...retained, ...[...added].map(target => ({ target, parameter: d.id }))];
    const candidate = { ...project, parameters: plan.parameters, bindings };
    const names = new Map(plan.parameters.map(p => [p.id, p.name]));
    return { changes, bindings, candidate, plan, dependencies: plan.dependencies(d.id).map(id => names.get(id)),
      dependents: plan.usedBy(d.id).map(id => names.get(id)), affected: affectedConsumers(candidate, d.id) };
  } catch (err) { return { error: message(err) }; }
}

function result(project: Project, p: Parameter) {
  const value = evaluate(project.parameters).value(p.id, p.dimension);
  const display = p.displayUnit ?? (p.definition.kind === "input" ? p.definition.unit : undefined) ??
    (p.dimension === "length" ? "mm" : p.dimension === "angle" ? "rad" : undefined);
  const number = display ? inUnit({ value, dimension: p.dimension }, display) : value;
  return `${+number.toPrecision(10)}${display ? ` ${display}` : ""}`;
}

export default function Parameters({ editor: e, close }: { editor: Editor; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), scroll = useRef<HTMLDivElement>(null);
  const project = current(e.doc), list = project.parameters;
  const [draft, setDraft] = useState(() => draftFor(project, list[0]));
  const [search, setSearch] = useState(""), [filter, setFilter] = useState("");
  const [removing, setRemoving] = useState(false);
  const original = list.find(p => p.id === draft.id);
  const plan = evaluate(list);
  const computed = useMemo(() => proposed(project, draft, !!original), [project, draft, original]);
  const targets = useMemo(() => consumers(project), [project]);
  const visible = useMemo(() => {
    const owned = new Set(project.bindings.filter(b => b.parameter === draft.id).map(b => b.target));
    return targets.filter(c => c.dimension === draft.dimension && c.label.toLowerCase().includes(filter.toLowerCase()))
      .sort((a, b) => Number(owned.has(b.target)) - Number(owned.has(a.target)));
  }, [draft.dimension, draft.id, filter, project, targets]);
  const matched = list.filter(p => `${p.name} ${p.description ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const compatible = units.filter(u => unitDimension(u) === draft.dimension);
  const used = original && (plan.usedBy(original.id).length || project.bindings.some(b => b.parameter === original.id));
  const issue = e.error || computed.error;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function change(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch });
    setRemoving(false);
    e.setError("");
  }
  function select(p?: Parameter) {
    change(draftFor(project, p));
    setFilter("");
    scroll.current?.scrollTo(0, 0);
  }
  function cancel() {
    e.cancel();
    e.setError("");
    close();
  }
  async function submit(review: boolean) {
    if (e.busy) return;
    if (e.preview) { e.approve(); close(); return; }
    if (removing && !used) {
      if (await e.applyParameters({ remove: [draft.id] }, project.bindings)) close();
    } else if (computed.changes) {
      if (review) await e.previewParameters(computed.changes, computed.bindings);
      else if (await e.applyParameters(computed.changes, computed.bindings)) close();
    }
  }
  const evaluated = computed.candidate?.parameters.find(p => p.id === draft.id);
  return <dialog ref={dialog} aria-label="Parameters" className={`${css.panel} ${e.preview ? css.review : ""}`}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <div className={css.top}><Variable size={22} />Parameters <small>{list.length} defined</small>
      <span className={css.spacer} /><Button aria-label="Close parameters" size="icon" onClick={cancel}><X size={18} /></Button>
    </div>
    {!e.preview && <div className={css.layout}>
      <div className={css.side} inert={e.busy}>
        <input type="search" aria-label="Search parameters" placeholder="Search parameters" value={search}
          onChange={ev => setSearch(ev.target.value)} />
        <Button variant="outline" onClick={() => select()}><Plus size={16} />New parameter</Button>
        <div className={css.list}>
          {!matched.length && <p className={css.muted}>{list.length ? "No matching parameters." : "Add an input or expression to this project."}</p>}
          {matched.map(p => {
            const Icon = p.definition.kind === "input" ? Variable : FunctionSquare;
            return <button key={p.id} className={css.entry} onClick={() => select(p)} aria-pressed={draft.id === p.id}
              aria-label={`Edit ${p.name}`} title={plan.formula(p.id) ?? p.description ?? p.name}>
              <Icon size={17} /><span>{p.name}<small>{result(project, p)}</small></span>
              {project.bindings.some(b => b.parameter === p.id) && <Link2 className="ml-auto" size={14} />}
            </button>;
          })}
        </div>
      </div>
      <div className={css.edit} ref={scroll}>
        <fieldset disabled={e.busy || removing}>
          <div className={css.row}>
            <label>Parameter name<input value={draft.name} placeholder="WallThickness" maxLength={64}
              onChange={ev => change({ name: ev.target.value })} /></label>
            <label>Parameter type<select aria-label="Parameter type" value={draft.kind} onChange={ev => change({ kind: ev.target.value as Draft["kind"] })}>
              <option value="input">Input</option><option value="expression">Expression</option>
            </select></label>
            <label>Quantity<select aria-label="Quantity" value={draft.dimension} disabled={!!draft.targets.length} onChange={ev => {
              const dimension = ev.target.value as Dimension;
              change({ dimension, display: "", unit: dimension === "angle" ? "deg" : "mm" });
            }}>
              <option value="length">Length</option><option value="angle">Angle</option><option value="scalar">Scalar</option>
            </select></label>
          </div>
          <div className={css.row}>
            {draft.kind === "expression"
              ? <label>Expression<input className={css.formula} value={draft.expression} placeholder="Width - 2 * Wall"
                spellCheck={false} onChange={ev => change({ expression: ev.target.value })} /></label>
              : <><label>Value<input type="number" step="any" value={draft.value} onChange={ev => change({ value: ev.target.value })} /></label>
                {!!compatible.length && <label>Input unit<select aria-label="Input unit" value={draft.unit} onChange={ev => change({ unit: ev.target.value as Unit })}>
                  {compatible.map(u => <option key={u}>{u}</option>)}</select></label>}</>}
            {!!compatible.length && <label>Display unit<select aria-label="Display unit" value={draft.display} onChange={ev => change({ display: ev.target.value })}>
              <option value="">Automatic</option>{compatible.map(u => <option key={u}>{u}</option>)}</select></label>}
          </div>
          {draft.kind === "expression" && <small>Use parameter names, units, +, −, *, /, abs, min or max. Bare numbers are scalars.</small>}
          <div className={css.result}>Evaluated result<strong>{evaluated ? result(computed.candidate!, evaluated) : "Pending"}</strong></div>
          <label>Description<input maxLength={256} value={draft.description} placeholder="Optional design notes"
            onChange={ev => change({ description: ev.target.value })} /></label>
          {computed.plan && <div className={css.info}>
            <div>Depends on: {computed.dependencies.join(", ") || "None"}</div>
            <div>Used by: {computed.dependents.join(", ") || "No other parameters"}</div>
            {!!computed.affected.length && <details><summary>Affected CAD inputs and features ({computed.affected.length})</summary>
              {computed.affected.join(", ")}</details>}
          </div>}
          <div className={css.group}><Link2 size={16} />CAD links <small>{draft.targets.length} selected</small></div>
          {draft.dimension === "scalar" && <small>Pattern counts require whole numbers including the seed.</small>}
            <input type="search" aria-label="Search CAD inputs" placeholder="Find a dimension or feature" value={filter}
              onChange={ev => setFilter(ev.target.value)} />
            <div className={css.targets}>
              {!visible.length && <p className="p-3">No matching driving dimensions or feature inputs.</p>}
              {visible.map(c => {
                const checked = draft.targets.includes(c.target);
                const driver = linkedName(project, c.target);
                const other = driver && driver !== original?.name;
                return <label key={c.target} className={css.target} title={c.target}>
                  <input type="checkbox" aria-label={`Link ${c.label}`} checked={checked} disabled={!!other}
                    onChange={() => change({ targets: checked ? draft.targets.filter(t => t !== c.target) : [...draft.targets, c.target] })} />
                  <span>{c.label}</span><small>{other ? `Linked to ${driver}` : `${+c.value.toPrecision(8)} ${c.dimension === "angle" ? "rad" : c.dimension === "scalar" ? "" : "mm"}`}</small>
                </label>;
              })}
            </div>
            <small>Clear a link to keep its last value. Unlink an existing driver before assigning another.</small>
        </fieldset>
      </div>
    </div>}
    {issue && !removing && !e.preview && (draft.name || e.error || original) && <div className={css.alert} role="alert">{issue}</div>}
    {removing && <div className={css.alert}>Remove {original?.name} from this revision? Apply to confirm.</div>}
    <div className={css.actions}>
      {e.preview ? <strong>Preview only · {draft.name} {evaluated && result(computed.candidate!, evaluated)}</strong>
        : original && <Button disabled={!!used || e.busy} title={used ? "Unlink CAD inputs and dependent formulas first." : "Remove parameter"}
          onClick={() => setRemoving(!removing)}>{removing ? "Keep" : "Remove"}</Button>}
      <span className={css.spacer} />
      <Button onClick={cancel}>Cancel</Button>
      {e.preview ? <Button variant="outline" onClick={e.cancel}>Back to edit</Button> :
        <Button variant="outline" disabled={e.busy || !computed.plan || removing} onClick={() => void submit(true)}>Preview</Button>}
      <Button variant="default" disabled={e.busy || (!computed.plan && !removing)} onClick={() => void submit(false)}>
        {e.busy ? "Building…" : "Apply"}</Button>
    </div>
  </dialog>;
}
