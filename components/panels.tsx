import { useState, type FormEvent } from "react";
import {
  Archive, Box, Boxes, Check, ChevronDown, ChevronRight, CircleDot, Command, Copy, Crosshair,
  Cylinder, Eye, EyeOff, Folder, FolderOpen, Focus, Layers3, Link2, Move3D, Plus, Rotate3D, RotateCw, Ruler,
  ArchiveRestore, PenLine, Scan, Settings2, X, SquarePlus, SquareMinus, Blend, Layers, MoveDiagonal, type LucideIcon,
} from "lucide-react";
import { bodyParameters, current, dimensions, finishes, type Material, type Part, type Shape, type Vector } from "../lib/model";
import { linkedName } from "../lib/bindings";
import { datumType, type Construction } from "../lib/construction";
import { formOwner, type Form, type Machining, type Pattern } from "../lib/features";
import { slots } from "../lib/patterns";
import type { Editor } from "./use-editor";
import { Button } from "./ui/button";
import type { Sketch } from "../lib/sketch";
import { bodySteps, consumed, displayed, featureId, orderFeatures, ownerOf, sourceId, type Combine, type ProfileFeature } from "../lib/features";
import { operations, stateName, Volumes } from "./combine/details";
import { finishModes, FinishMetrics, type OpenFinish } from "./finish/details";
import { extents } from "../lib/placement";
import { Inspection } from "./inspection";

import { supportLabel } from "../lib/support";

export const icons = { Box, Cylinder, Sphere: CircleDot, Extrusion: Layers3, Revolution: RotateCw, Instance: Copy, Form:Layers3 };
export function IconButton({ icon: Icon, title, click, active, disabled }: {
  icon: LucideIcon; title: string; click: () => void; active?: boolean; disabled?: boolean;
}) {
  return <Button title={title} aria-label={title} variant={active ? "active" : "ghost"} size="icon"
    onClick={click} disabled={disabled}><Icon size={17} /></Button>;
}

export function TextField({ value, label, save }: { value: string; label: string; save: (value: string) => void }) {
  function commit(input: HTMLInputElement) {
    const name = input.value.trim();
    input.value = value;
    if (name && name !== value) save(name);
  }
  return <input key={value} aria-label={label} title={`Rename ${label}`} defaultValue={value} maxLength={64}
    className="text-edit" onFocus={e => e.target.select()} onBlur={e => commit(e.currentTarget)} onKeyDown={e => {
      if (e.key === "Enter") commit(e.currentTarget);
      if (e.key === "Escape") e.currentTarget.value = value;
      if (["Escape", "Enter"].includes(e.key)) e.currentTarget.blur();
    }} />;
}

function PartGroup({ editor: e, group, parts }: { editor: Editor; group: string; parts: Part[] }) {
  const [expanded, expand] = useState(group === "Housing" || group === "Bodies");
  const visible = parts.some(p => displayed(e.project.features, p));
  const FolderIcon = expanded ? FolderOpen : Folder;
  function toggle() {
    void e.edit({ ...e.project, parts: e.project.parts.map(p =>
      p.group === group ? { ...p, visible: !visible } : p) }, `${visible ? "Hide" : "Show"} group`);
  }
  return <>
    <div className="tree-row group-row">
      <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
        {expanded ? <ChevronDown /> : <ChevronRight />}<FolderIcon /><span>{group}</span><small>{parts.length}</small>
      </button>
      <IconButton icon={visible ? Eye : EyeOff} title={`Toggle ${group}`} click={toggle} />
    </div>
    {expanded && parts.map(p => {
      const Icon = icons[p.shape.kind];
      const hiddenTool = consumed(e.project.features, p.id);
      return <div key={p.id} className={`tree-row child ${p.id === e.part?.id || e.picks.some(hit => hit.body === p.id) ? "picked" : ""} ${p.visible && !hiddenTool ? "" : "hidden-body"}`}>
        <button onClick={() => e.select(p.id)} title={p.name}><Icon /><span>{p.name}</span></button>
        {hiddenTool ? <IconButton icon={EyeOff} title={`Restore tool ${p.name}`} click={() => void e.restoreTool(p)} />
          : <IconButton icon={p.visible ? Eye : EyeOff} title={`${p.visible ? "Hide" : "Show"} ${p.name}`}
            click={() => void e.update({ ...p, visible: !p.visible }, p.visible ? "Hide body" : "Show body")} />}
      </div>;
    })}
  </>;
}

type FeatureActions = { editSketch: (s?: Sketch) => void; start: (s?: Sketch, f?: ProfileFeature | "revolve") => void;
  machine?: (f: Machining) => void;
  form?: (f: Form) => void;
  combine: (f?: Combine) => void; finish: OpenFinish; pattern?: (f: Pattern) => void };
type ConstructionActions = {
  construct:(item:Construction)=>void; onPlane:(item:Construction)=>void;
  guides:boolean; toggleGuides:()=>void;
};
function ConstructionTree({editor:e,construct,onPlane,guides,toggleGuides}:ConstructionActions & {editor:Editor}) {
  const items = e.project.features.filter(f=>f.kind==="datum");
  const [details,inspect] = useState("");
  if (!items.length) return null;
  const title = (id:string) => id.startsWith("plane:") ? id.slice(6) :
    id.startsWith("sketch:") ? e.project.sketches.find(s=>s.id===id.slice(7))?.name : stateName(e.project,id);
  return <>
    <div className="sketch-heading text-xs">Construction Geometry
      <IconButton icon={guides ? Eye : EyeOff} title={`${guides?"Hide":"Show"} construction geometry`} click={toggleGuides} />
    </div>
    {items.map(f=>{
      const kind = datumType(f.spec), id = featureId(f);
      const Icon = kind==="plane" ? Layers : kind==="axis" ? MoveDiagonal : Crosshair;
      const toggle = () => void e.edit({...e.project,features:e.project.features.map(item=>
        item===f ? {...item,visible:!f.visible} : item)},"Reference visibility");
      return <div key={id}>
        <div className="sketch-row">
          <button aria-label={`Edit ${kind} ${f.name}`} title={`Edit ${f.name}`} onClick={()=>construct(f)}>
            <Icon size={15}/><span>{f.name}</span>
          </button>
          {kind==="plane" && <IconButton icon={PenLine} title={`Sketch on ${f.name}`} click={()=>onPlane(f)} />}
          <IconButton icon={Link2} active={details===id} title={`Dependencies of ${f.name}`} click={()=>inspect(details===id?"":id)} />
          <IconButton icon={f.visible?Eye:EyeOff} title={`${f.visible?"Hide":"Show"} ${f.name}`} click={toggle} />
        </div>
        {details===id && <div className="hint px-3 pb-2 break-words">
          <p>Inputs: {[...f.inputs.map(title),...e.project.bindings.filter(b=>b.target.startsWith(`${id}:`))
            .map(b=>linkedName(e.project,b.target))].join(", ") || "Independent"}</p>
          <p>Used by: {e.project.features.filter(other=>other.inputs.includes(id)).map(other=>title(featureId(other))).join(", ") || "None"}</p>
        </div>}
      </div>;
    })}
  </>;
}
export function Explorer({ editor: e, close, editSketch, start, combine, finish, pattern, machine, form, ...actions }: FeatureActions & ConstructionActions & { editor: Editor; close: () => void }) {
  const [expanded, expand] = useState(true);
  const groups = [...new Set(e.project.parts.map(p => p.group))];
  const visible = e.project.parts.filter(p =>
    displayed(e.project.features, p) && (!e.isolated || e.part?.id === p.id));
  return <>
    <div className="panel-head"><span>Design explorer</span><IconButton title="Collapse explorer" icon={X} click={close} /></div>
    <div className="panel-scroll tree">
      <button className="assembly" onClick={() => expand(!expanded)} aria-expanded={expanded}>
        {expanded ? <ChevronDown /> : <ChevronRight />}<Boxes size={18} /><span>{e.project.name}</span>
      </button>
      {expanded && groups.map(group => <PartGroup key={group} editor={e} group={group}
        parts={e.project.parts.filter(p => p.group === group)} />)}
      {!groups.length && <p className="hint px-3">Choose a solid from the toolbar to start your assembly.</p>}
      {e.isolated && <Button className="mt-3 w-full" variant="outline" onClick={() => e.isolate(false)}>Exit isolation</Button>}
      <ConstructionTree editor={e} {...actions} />
      <div className="sketch-heading">Sketches
        <IconButton icon={Plus} title="New sketch" click={() => editSketch()} />
      </div>
      {!e.project.sketches.length && <button className="hint px-3" onClick={() => editSketch()}>Create a sketch on a plane</button>}
      {e.project.sketches.map(s => <div key={s.id} className={`sketch-row ${s.archived ? "archived" : ""}`}>
        <button disabled={s.archived} aria-label={`Edit ${s.name}`} title={`Edit ${s.name} · ${supportLabel(e.project, s)}`} onClick={() => editSketch(s)}>
          <PenLine size={15} /><span>{s.name}</span><small className="truncate max-w-24">{s.archived ? "Archive" : supportLabel(e.project, s)}</small>
        </button>
        {!s.archived && <IconButton icon={Layers3} title={`Extrude ${s.name}`} click={() => start(s)} />}
        {!s.archived && <IconButton icon={RotateCw} title={`Revolve ${s.name}`} click={() => start(s, "revolve")} />}
        {!s.archived && <IconButton icon={s.visible ? Eye : EyeOff} title={`${s.visible ? "Hide" : "Show"} ${s.name}`}
          click={() => void e.saveSketch({ ...s, visible: !s.visible }, "Sketch visibility")} />}
        <IconButton icon={s.archived ? ArchiveRestore : Archive} title={`${s.archived ? "Restore" : "Archive"} ${s.name}`}
          click={() => void e.saveSketch({ ...s, archived: !s.archived }, s.archived ? "Restore sketch" : "Archive sketch")} />
      </div>)}
      {e.project.features.some(f => "output" in f || "body" in f || f.kind === "pattern") && <div className="extrusion-tree">
        <div className="sketch-heading">Body history</div>
        {e.project.parts.map(body => {
          const owner = ownerOf(e.project.features, body.id);
          const generated = formOwner(e.project.features,body.id);
          const OwnerIcon = owner?.kind === "revolve" ? RotateCw : Layers3;
          const steps = e.project.features.filter(f => ("body" in f && f.body === body.id) || ("seed" in f && f.seed === body.id));
          if (!steps.length && !owner && !generated) return null;
          return <div key={body.id}>
            <div className="sketch-row">
              {generated ? <button aria-label={`Edit ${generated.spec.kind} ${body.name}`} onClick={() => form?.(generated)}>
                <Layers3 size={15} /><span>{body.name}<small>{generated.spec.kind} · New Body</small></span>
              </button> : owner ? <button aria-label={`Edit ${owner.kind === "revolve" ? "revolve" : "extrusion"} ${body.name}`} onClick={() =>
                start(e.project.sketches.find(s => s.id === sourceId(owner)), owner)}>
                <OwnerIcon size={15} /><span>{body.name}<small>{e.project.sketches.find(s => s.id === sourceId(owner))?.name} → {body.name}</small></span>
              </button> : <button onClick={() => e.select(body.id)}><Box size={15} />{body.name}</button>}
              <IconButton icon={Crosshair} title={`Select output ${body.name}`} click={() => e.select(body.id)}
                active={body.id === e.part?.id || e.picks.some(hit => hit.body === body.id)} />
            </div>
            {steps.map(f => {
              if (f.kind === "pattern") return <div className="sketch-row ml-4" key={featureId(f)}>
                <button aria-label={`Edit pattern ${f.name}`} onClick={() => pattern?.(f)}>
                  <Copy size={15} /><span>{f.name}<small>{f.spec.kind} · {slots(f.spec).length + 1} including seed</small></span>
                </button>
              </div>;
              if (!("body" in f)) return null;
              if (f.kind === "form") return <div className="sketch-row ml-4" key={featureId(f)}>
                <button aria-label={`Edit ${f.spec.kind} ${f.name}`} onClick={() => form?.(f)}>
                  <Layers3 size={15} /><span>{f.name}<small>{f.spec.kind} · {f.operation}</small></span>
                </button>
              </div>;
              if ("faces" in f) return <div className="sketch-row ml-4" key={featureId(f)}>
                <button aria-label={`Edit ${f.kind} ${f.name}`} onClick={() => machine?.(f)}>
                  <Settings2 size={15} /><span>{f.name}<small>{f.kind} · {f.faces.length} face(s)</small></span>
                </button>
              </div>;
              if (f.kind === "finish") {
                const { Icon, title } = finishModes[f.operation];
                return <div className="sketch-row ml-4" key={featureId(f)}>
                  <button aria-label={`Edit finish ${f.name}`} onClick={() => finish(f.operation, f)}>
                    <Icon size={15} /><span>{f.name}<small>{title} · {+(f.size / e.factor).toPrecision(8)} {e.units}</small></span>
                  </button>
                </div>;
              }
              if (f.kind === "combine") {
                const tool = e.project.parts.find(p => p.id === f.tool)!;
                return <div className="sketch-row ml-4" key={featureId(f)}>
                  <button aria-label={`Edit Combine ${f.name}`} onClick={() => combine(f)}>
                    <Blend size={15} /><span>{f.name}<small>{operations[f.operation]} · Tool: {tool.name}</small></span>
                  </button>
                  <IconButton icon={Crosshair} title={`Select tool of ${f.name}`} click={() => e.select(tool.id)} />
                </div>;
              }
              const source = e.project.sketches.find(s => s.id === sourceId(f))!;
              const Icon = f.operation === "join" ? SquarePlus : SquareMinus;
              return <div className="sketch-row ml-4" key={featureId(f)}>
                <button aria-label={`Edit feature ${f.name}`} onClick={() => start(source, f)}>
                  <Icon size={15} /><span>{f.name}<small>{source.name} · {f.operation}</small></span>
                </button>
                <IconButton title={`Edit source of ${f.name}`} icon={PenLine} click={() => editSketch(source)} />
              </div>;
            })}
          </div>;
        })}
      </div>}
      <details className="feature-order">
        <summary>Regeneration order</summary>
        <ol>
          {orderFeatures(e.project.features).map(f => {
            const name = f.kind === "plane" ? `${f.target} plane`
              : f.kind === "datum" ? `${datumType(f.spec)} · ${f.name}`
              : "faces" in f ? `${f.kind} · ${f.name}` : "spec" in f ? `${f.spec.kind} · ${f.name}`
              : f.kind === "combine" ? `${operations[f.operation]} · ${f.name}`
              : f.kind === "modify" || f.kind === "finish" || f.kind === "turn" ? `${f.operation} · ${f.name}`
              : "output" in f ? `${f.kind === "revolve" ? "Revolve" : "Extrude"} · ${e.project.parts.find(p => p.id === f.output)?.name}`
              : f.kind === "body" ? e.project.parts.find(p => p.id === f.target)?.name
              : e.project.sketches.find(s => s.id === f.target)?.name;
            return <li key={featureId(f)} title={featureId(f)}>
              {name}{f.inputs.length > 0 && <small> · {f.inputs.join(", ")}</small>}
            </li>;
          })}
        </ol>
      </details>
    </div>
    <div className="panel-foot"><Layers3 size={15} />{e.project.parts.length} bodies
      <span className="ml-auto">{visible.length} visible</span></div>
  </>;
}

export function ParameterLink({ name, hint = false }: { name?: string; hint?: boolean }) {
  if (!name) return null;
  return <span className="block [overflow-wrap:anywhere]">
    <strong className="text-[#2565bc]"><Link2 size={15} className="inline align-middle" /> Linked to {name}</strong>
    {hint && <span className="hint block">Unlink in the workspace Parameters panel to edit.</span>}
  </span>;
}

export function NumberField({ label, value, unit, save, axis, linked }: {
  label: string; value: number; unit: string; save: (n: number) => void; axis?: string; linked?: string;
}) {
  const display = String(+value.toFixed(6));
  function commit(input: HTMLInputElement) {
    const n = input.valueAsNumber;
    input.value = display;
    if (Number.isFinite(n) && n !== Number(display)) save(n);
  }
  return <label className={`number-field ${axis ? "axis-field" : ""}`}>
    <span data-axis={axis}>{axis || label}</span>
    <span className="numeric">
      <input key={display} type="number" step="any" defaultValue={display} aria-label={label} disabled={!!linked}
        title={linked && `Linked to ${linked}. Unlink in the workspace Parameters panel to edit.`}
        onFocus={ev => ev.target.select()} onBlur={ev => commit(ev.currentTarget)} onKeyDown={ev => {
          if (ev.key === "Enter") commit(ev.currentTarget);
          if (ev.key === "Escape") ev.currentTarget.value = display;
          if (["Escape", "Enter"].includes(ev.key)) ev.currentTarget.blur();
        }} /><small>{unit}</small>
    </span>
  </label>;
}

function Placement({ editor: e, part, field }: { editor: Editor; part: Part; field: "position" | "rotation" }) {
  const rotating = field === "rotation";
  const factor = rotating ? 1 : e.factor;
  return <div className="section">
    <h3>{rotating ? <Rotate3D /> : <Move3D />}{rotating ? "Rotation" : "Position"}<small>{rotating ? "deg" : e.units}</small></h3>
    <div className="axis-row">{["X", "Y", "Z"].map((axis, i) =>
      <NumberField key={axis} axis={axis} label={`${field} ${axis}`} unit="" value={part[field][i] / factor} save={value => {
        const next: Vector = [...part[field]];
        next[i] = value * factor;
        void e.update({ ...part, [field]: next }, rotating ? "Rotate" : "Move");
      }} />)}</div>
  </div>;
}

function Properties({ editor: e, part: p, start, editSketch, combine, finish, pattern, machine, form }: FeatureActions & { editor: Editor; part: Part }) {
  const Icon = icons[p.shape.kind];
  const volume = e.scene.get(p.id)?.volume;
  const solid = e.scene.get(p.id);
  const feature = ownerOf(e.project.features, p.id);
  const generated = formOwner(e.project.features,p.id);
  const steps = bodySteps(e.project.features, p.id);
  const source = feature && e.project.sketches.find(s => s.id === sourceId(feature));
  const groupOptions = [...new Set(e.project.parts.map(p => p.group))];
  return <>
    <div className="section">
      <div className="selected-name"><i><Icon size={19} /></i><div>
        <TextField label="component" value={p.name} save={name => void e.update({ ...p, name }, feature?.kind === "extrude" ? "Rename extrusion" : "Rename body")} />
        <small>{generated?.spec.kind ?? p.shape.kind} · Solid body</small>
      </div></div>
      <div className="flex items-center gap-1 mt-3">
        <select aria-label="Change group" className="control min-w-0 flex-1" value={p.group}
          onChange={ev => void e.update({ ...p, group: ev.target.value }, "Change group")}>
          {groupOptions.map(g => <option key={g}>{g}</option>)}
        </select>
        <IconButton icon={Plus} title="New group for this body" click={() => {
          const group = prompt("Group name")?.trim();
          if (group) void e.update({ ...p, group }, "New group");
        }} />
        <IconButton icon={Focus} title="Isolate body" active={e.isolated} disabled={!displayed(e.project.features, p)} click={() => e.isolate(!e.isolated)} />
        <IconButton icon={Copy} title="Duplicate (Ctrl+D)" disabled={!!steps.length || p.shape.kind === "Instance"} click={() => void e.add(p.shape.kind, p)} />
        <IconButton icon={Archive} title="Archive body" disabled={p.group === "Archive"} click={() => void e.archive(p)} />
      </div>
    </div>
    {feature && source && solid && <div className="section feature-properties">
      <h3><Icon />{feature.kind === "revolve" ? "Revolve" : "Extrusion"} <small>New Body</small></h3>
      <p>{source.name} · {supportLabel(e.project, source)}</p>
      <p title={feature.profile}>Profile: {feature.profile.split(/[,|]/)[0]} · {feature.profile.split("|").length - 1} holes</p>
      {feature.kind === "revolve" ? <p>{+(feature.parameters.angle * 180 / Math.PI).toPrecision(9)}° · {feature.parameters.direction} · {
        typeof feature.parameters.axis === "string" ? feature.parameters.axis : "sketch line"}</p> : <>
        <p>{feature.parameters.mode === "symmetric" ? "Symmetric" : `One-sided · ${feature.parameters.direction}`}</p>
        <p>Depth: {+(feature.parameters.depth / e.factor).toPrecision(9)} {e.units}</p>
      </>}
      <ParameterLink name={linkedName(e.project, featureId(feature))} />
      <p>Profile area: {+(solid.profileArea! / e.factor ** 2).toPrecision(9)} {e.units}²</p>
      <div className="flex flex-wrap gap-2 mt-3">
        <Button variant="default" size="sm" onClick={() => start(source, feature)}>Edit {feature.kind === "revolve" ? "revolve" : "extrusion"}</Button>
        <Button variant="outline" size="sm" onClick={() => editSketch(source)}>Edit source sketch</Button>
      </div>
    </div>}
    {consumed(e.project.features, p.id) && <div className="section">
      <p className="hint mb-2">Hidden by Combine. Restoring enables Keep Tool on every use.</p>
      <Button variant="outline" onClick={() => void e.restoreTool(p)}>Restore tool</Button>
    </div>}
    {e.project.features.map(f => f.kind === "pattern" && "seed" in f &&
      (f.seed === p.id || (p.shape.kind === "Instance" && p.shape.pattern === f.target)) &&
      <div className="section" key={featureId(f)}>
        <Button variant="outline" onClick={() => pattern?.(f)}>Edit {f.name}</Button>
      </div>)}
    {(generated ? [generated,...steps] : steps).map(f => {
      if (f.kind === "form") return <div key={featureId(f)} className="section feature-properties">
        <h3><Layers3 />{f.name}<small>{f.operation === "new" ? "New Body" : f.operation}</small></h3>
        <p>{f.spec.kind === "loft" ? `${f.spec.ruled ? "Ruled" : "Smooth"} loft` : `Sweep · ${f.spec.orientation}`}</p>
        {f.inputs.filter(i => i.startsWith("sketch:")).map(i => {
          const s = e.project.sketches.find(s => s.id === i.slice(7))!;
          return <button key={i} className="hint block text-left hover:underline" onClick={() => editSketch(s)}>
            {s.name} · {supportLabel(e.project,s)}</button>;
        })}
        <Button variant="outline" size="sm" onClick={() => form?.(f)}>Edit {f.spec.kind}</Button>
      </div>;
      if ("faces" in f) return <div key={featureId(f)} className="section feature-properties">
        <h3><Settings2 />{f.name}<small>{f.kind}</small></h3>
        {Object.entries(f.sizes).map(([key, v]) => typeof v === "number" && <div key={key}>
          <p>{key}: {key === "angle" ? `${+(v*180/Math.PI).toPrecision(8)}°` : `${+(v/e.factor).toPrecision(8)} ${e.units}`}</p>
          <ParameterLink name={linkedName(e.project, `${featureId(f)}:${key}`)} />
        </div>)}
        <Button variant="outline" size="sm" onClick={() => machine?.(f)}>Edit {f.name}</Button>
      </div>;
      if (f.kind === "pattern") return <div key={featureId(f)} className="section feature-properties">
        <h3><Copy />{f.name}<small>{f.operation}</small></h3>
        <p>{slots(f.spec).length + 1} instances including seed</p>
        <ParameterLink name={linkedName(e.project, `${featureId(f)}:count`)} />
        <Button variant="outline" size="sm" onClick={() => pattern?.(f)}>Edit {f.name}</Button>
      </div>;
      if (f.kind === "finish") {
        const { Icon, title, label } = finishModes[f.operation];
        const change = solid?.finishes?.find(c => c.id === f.target);
        return <div key={featureId(f)} className="section feature-properties">
          <h3><Icon />{f.name}<small>{title}</small></h3>
          <p>{p.name} · {label}: {+(f.size / e.factor).toPrecision(8)} {e.units}</p>
          <ParameterLink name={linkedName(e.project, featureId(f))} />
          <p className="hint" title={f.inputs[0]}>Input: {stateName(e.project, f.inputs[0])}</p>
          <details><summary>Selected edges ({f.edges.length})</summary>
            {f.edges.map(r => <p key={r.roles.join("|")}>{r.roles.join(" / ")}</p>)}</details>
          {change && <FinishMetrics change={change} units={e.units} />}
          <Button className="mt-2" variant="outline" size="sm" onClick={() => finish(f.operation, f)}>Edit {title}</Button>
        </div>;
      }
      if (f.kind === "combine") {
        const tool = e.project.parts.find(t => t.id === f.tool)!;
        const change = solid?.pairs?.find(c => c.id === f.target);
        return <div key={featureId(f)} className="section feature-properties">
          <h3><Blend />{f.name}<small>{operations[f.operation]}</small></h3>
          <p>Target: {p.name} · Tool: {tool.name}</p>
          <p className="hint" title={f.inputs.join(", ")}>Inputs: {f.inputs.map(id => stateName(e.project, id)).join(" / ")}</p>
          {change && <Volumes change={change} operation={f.operation} units={e.units} />}
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="outline" onClick={() => combine(f)}>Edit operation</Button>
            <Button size="sm" variant="outline" onClick={() => e.select(tool.id)}>Select tool</Button>
          </div>
        </div>;
      }
      const sketch = e.project.sketches.find(s => s.id === sourceId(f))!;
      const change = (f.kind === "turn" ? solid?.turns : solid?.changes)?.find(c => c.id === f.target);
      const format = (v: number) => `${+(v / e.factor ** 3).toPrecision(9)} ${e.units}³`;
      const next = e.project.features.filter(node => node.inputs.includes(featureId(f))).map(node =>
        "name" in node ? node.name : e.project.sketches.find(s => s.id === node.target)?.name);
      return <div key={featureId(f)} className="section feature-properties">
        <h3>{f.operation === "join" ? <SquarePlus /> : <SquareMinus />}{f.name}<small>{f.operation}</small></h3>
        <p>{sketch.name} → {p.name}</p>
        {f.kind === "turn" ? <p>Revolve · {+(f.parameters.angle * 180 / Math.PI).toPrecision(9)}° · {f.parameters.direction}</p>
          : <p>{f.parameters.mode === "through" ? "Through All" : `${+(f.parameters.depth / e.factor).toPrecision(9)} ${e.units}`}
            {" · "}{f.parameters.mode === "symmetric" ? "Symmetric" : f.parameters.direction}</p>}
        <ParameterLink name={linkedName(e.project, featureId(f))} />
        {change && <><p>{format(change.before)} → {format(change.after)}</p>
          <p>{f.operation === "join" ? "Added" : "Removed"}: {format(Math.abs(change.after - change.before))}</p></>}
        {!!next.length && <p>Used by: {next.join(", ")}</p>}
        <Button variant="outline" size="sm" onClick={() => start(sketch, f)}>Edit {f.name}</Button>
      </div>;
    })}
    <div className="section">
      <h3><Ruler />Dimensions</h3>
      {(feature || generated || p.shape.kind === "Instance") && solid && <p className="hint">XYZ before placement: {extents(solid).map(n => +(n / e.factor).toPrecision(8)).join(" × ")} {e.units}</p>}
      {bodyParameters(p).map(({ key, value, unit }) => {
        if (p.shape.kind === "Box") {
          if (p.shape.rim && key === "slots") return null;
          if (!p.shape.rim && key === "floor") return null;
          if (p.shape.slots && key === "rim") return null;
        }
        const title = key === "slots" ? "Vent slots" : key[0].toUpperCase() + key.slice(1);
        const factor = unit === "count" ? 1 : e.factor;
        return <NumberField label={title} key={key} value={value / factor} unit={unit === "count" ? "" : e.units}
          save={n => void e.update({ ...p, shape: { ...p.shape, [key]: n * factor } as Shape }, `Edit ${key}`)} />;
      })}
      {p.shape.kind === "Box" && !p.shape.slots && <p className="hint mt-2">
        Set a rim for a pocket. A zero floor cuts all the way through.
      </p>}
    </div>
    <Placement editor={e} part={p} field="position" />
    <Placement editor={e} part={p} field="rotation" />
    <div className="section">
      <h3><Layers3 />Material</h3>
      <div className="material control"><i style={{ background: finishes[p.material] }} />
        <select aria-label="Material" value={p.material}
          onChange={ev => void e.update({ ...p, material: ev.target.value as Material }, "Material")}>
          {Object.keys(finishes).map(m => <option key={m}>{m}</option>)}
        </select>
      </div>
    </div>
    <div className="section"><h3><Scan />Solid properties</h3>
      <div className="flex justify-between">Volume <strong>{volume ? (volume / e.factor ** 3).toLocaleString("en", { maximumSignificantDigits: 8 }) : "N/A"} {e.units}³</strong></div>
    </div>
  </>;
}

function Commands({ editor: e, part }: { editor: Editor; part: Part }) {
  const [text, setText] = useState("");
  const examples = ["Use ABS", "Use Aluminum"];
  if (part.shape.kind !== "Extrusion" && part.shape.kind !== "Revolution" && part.shape.kind !== "Instance" && part.shape.kind !== "Form") examples.unshift("Make it 20% smaller");
  if (part.shape.kind === "Box" && !part.shape.rim) examples.push("Set 6 slots", "Fillet 2 mm");
  if (part.shape.kind === "Cylinder") examples.push("Bore 4 mm");
  function submit(ev: FormEvent) { ev.preventDefault(); void e.propose(text); }
  return <div className="section commands">
    <h3><Crosshair />{part.name}</h3>
    <p className="hint">Local shortcuts, no AI connection. Edit the examples to preview a change to this body only. Check fit with adjacent parts.</p>
    {e.preview ? <>
      <h3>Preview</h3>
      <p>{e.preview.doc.revisions[e.preview.doc.index].label}</p>
      {[current(e.doc).parts.find(p => p.id === part.id)!, part].map((p, i) =>
        <p key={i} className="hint">{i ? "After" : "Before"}: {p.shape.kind === "Extrusion" || p.shape.kind === "Revolution" || p.shape.kind === "Instance" || p.shape.kind === "Form" ? p.shape.kind : `${dimensions(p.shape).map(n => +n.toFixed(4)).join(" × ")} mm`} · {p.material}
          {p.shape.kind === "Box" && ` · R${+p.shape.fillet.toFixed(4)} mm`}
          {p.shape.kind === "Box" && (p.shape.rim
            ? ` · Rim ${+p.shape.rim.toFixed(4)} mm · Floor ${+p.shape.floor.toFixed(4)} mm`
            : ` · ${p.shape.slots} slots`)}
          {p.shape.kind === "Cylinder" && ` · Bore Ø${+p.shape.bore.toFixed(4)} mm`}</p>)}
      <div className="flex gap-2"><Button variant="default" onClick={e.approve}><Check size={16} />Apply</Button>
        <Button variant="outline" onClick={e.cancel}>Cancel</Button></div>
    </> : <>
      <form onSubmit={submit}>
        <input className="control w-full" placeholder={examples[0]} value={text} aria-label="Local command"
          maxLength={64} onChange={ev => setText(ev.target.value)} />
        <Button className="w-full mt-2" type="submit" variant="default" disabled={!text.trim()}>Preview change</Button>
      </form>
      {examples.map(t => <Button key={t} variant="outline" size="sm" onClick={() => setText(t)}>{t}</Button>)}
    </>}
  </div>;
}

export function Inspector({ editor: e, close, start, editSketch, onFace, combine, finish, pattern, machine, form }: FeatureActions & {
  editor: Editor; close: () => void; onFace: () => void;
}) {
  const [commands, toggle] = useState(false);
  return <>
    <div className="panel-head tabs">
      <button disabled={!!e.preview} data-active={!commands} onClick={() => toggle(false)}><Settings2 />Properties</button>
      <button data-active={commands} onClick={() => toggle(true)}><Command />Commands</button>
      <IconButton title="Collapse inspector" icon={X} click={close} />
    </div>
    <div className="panel-scroll" key={`${e.part?.id}:${e.picks.at(-1)?.element.kind ?? "body"}`}>
      <Inspection editor={e} onFace={onFace} finish={finish} />
      {!e.part ? <div className="hint p-5">Select a body in the viewport or explorer to inspect and edit it.</div>
        : commands ? <Commands editor={e} part={e.part} /> : <Properties editor={e} part={e.part} start={start} editSketch={editSketch} combine={combine} finish={finish} pattern={pattern} machine={machine} form={form} />}
    </div>
  </>;
}
