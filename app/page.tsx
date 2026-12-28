"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  Axis3D, Blend, Box, BoxSelect, Check, ChevronDown, ChevronRight, CircleHelp, Download, FilePlus2, LayoutGrid,
  FolderOpen, Grid2X2, History, House, Layers, Layers3, LoaderCircle, Magnet, Maximize, MousePointer2, Variable,
  Move3D, PanelLeft, PanelRight, PenLine, Redo2, Rotate3D, RotateCw, Save, Undo2, X, CircleDot, Spline, Cone, DraftingCompass, MoveDiagonal, Crosshair,
} from "lucide-react";
import { Explorer, IconButton, icons, Inspector, TextField } from "../components/panels";
import { Button } from "../components/ui/button";
import Parameters from "../components/parameters";
import { useEditor, type Editor, type Tool } from "../components/use-editor";
import { message, primitives, type Shape } from "../lib/model";
import { planes, type Sketch } from "../lib/sketch";
import { bodySteps, displayed, stepLimit, type Combine, type Finish, type ProfileFeature, type Sweep, type RevolveFeature, type Turn } from "../lib/features";
import { finishingEdge } from "../lib/references";
import { edgeLimit, type EdgeRef } from "../lib/reference-schema";
import { finishModes } from "../components/finish/details";
import { canSketch, resolveSupport, unsupported } from "../lib/support";
import type { ViewMemory } from "../components/viewport";
import type { Form, Machining, Pattern } from "../lib/features";
import { datumType, type Construction, type Resolved } from "../lib/construction";

const Viewport = dynamic(() => import("../components/viewport"), { ssr: false });
const SketchStudio = dynamic(() => import("../components/sketch/studio"), { ssr: false });
const ExtrudeStudio = dynamic(() => import("../components/extrude/studio"), { ssr: false });
const RevolveStudio = dynamic(() => import("../components/revolve"), { ssr: false });
const PatternStudio = dynamic(() => import("../components/patterns"), { ssr: false });
const MachiningStudio = dynamic(() => import("../components/machining"), { ssr: false });
const FormStudio = dynamic(() => import("../components/forms"), { ssr: false });
const Construct = dynamic(() => import("../components/construct"), { ssr: false });
const CombineStudio = dynamic(() => import("../components/combine/studio"), { ssr: false });
const FinishStudio = dynamic(() => import("../components/finish/studio"), { ssr: false });
const tools = [
  ["select", "Select", MousePointer2, "V"], ["translate", "Move", Move3D, "M"], ["rotate", "Rotate", Rotate3D, "R"],
] as const;
const views = ["Perspective", "Isometric", "Front", "Back", "Left", "Right", "Top", "Bottom"];

function Logo() {
  return <div className="brand">
    <img src="/lu-ban-logo.png" alt="" width={39} height={36} />
    <strong>Lu Ban</strong>
  </div>;
}

function Timeline({ editor: e }: { editor: Editor }) {
  const [collapsed, collapse] = useState(false);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [e.doc, collapsed]);
  return <footer className={collapsed ? "collapsed" : ""}>
    <button className="timeline-title" onClick={() => collapse(!collapsed)} title="Toggle history">
      <History size={17} />Design history <ChevronDown size={14} /></button>
    {!collapsed && <div className="steps">
      {e.doc.revisions.map((r, i) => {
        const selected = e.doc.index === i;
        const Icon = i === 0 ? FilePlus2 : r.label === "Move" ? Move3D : r.label === "Rotate" ? Rotate3D : Box;
        return <div className="step" key={i}>
          {i !== 0 && <ChevronRight size={13} />}
          <button ref={selected ? active : null} aria-current={selected} title={`Restore ${r.label}`}
            disabled={!!e.preview || e.busy} data-future={i > e.doc.index} onClick={() => void e.go(i)}>
            <Icon size={16} />{r.label}
          </button>
        </div>;
      })}
    </div>}
    <span className="counter">{e.doc.index + 1} / {e.doc.revisions.length}</span>
  </footer>;
}

export default function Studio() {
  const e = useEditor();
  const [view, setView] = useState("Perspective");
  const [grid, setGrid] = useState(true);
  const [axes, setAxes] = useState(false);
  const [left, setLeft] = useState(true);
  const [right, setRight] = useState(true);
  const [drag, setDrag] = useState(false);
  const [menu, setMenu] = useState(false);
  const [parameters, setParameters] = useState(false);
  const [constructing,setConstructing] = useState<{kind:Resolved["kind"];existing?:Construction}>();
  const [constructMenu,showConstruct] = useState(false);
  const [guides,setGuides] = useState(true);
  const datums = e.project.features.filter(f=>f.kind==="datum");
  const stations = datums.filter(f=>datumType(f.spec)==="plane");
  function construct(item:Construction | Resolved["kind"]) {
    if (locked) return;
    showConstruct(false); e.setError("");
    setConstructing(typeof item==="string" ? {kind:item} : {kind:datumType(item.spec),existing:item});
  }
  function onPlane(item:Construction) {
    picker.current?.close();
    editSketch({id:crypto.randomUUID(),name:`Sketch ${e.project.sketches.length+1}`,plane:"Datum",datum:item.target,
      entities:[],constraints:[],visible:true,archived:false});
  }
  const upload = useRef<HTMLInputElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const [sketch, setSketch] = useState<Sketch>();
  const camera = useRef<ViewMemory | null>(null);
  const face = e.picks.length === 1 && e.picks[0].element.kind === "face" ? e.picks[0] : undefined;
  function onFace() {
    if (locked || !face) return;
    try {
      const { support } = resolveSupport(e.project, e.scene, face.ref, e.scene.attachments);
      picker.current?.close();
      editSketch({ id: crypto.randomUUID(), name: `Sketch ${e.project.sketches.length + 1}`,
        plane: "UV", support, visible: true, archived: false, entities: [], constraints: [] });
    } catch (error) {
      picker.current?.close();
      e.setError(error instanceof Error ? error.message : unsupported);
    }
  }
  const [extrusion, setExtrusion] = useState<{ initial: Sketch; existing?: Sweep }>();
  const [revolution, setRevolution] = useState<{ initial: Sketch; existing?: RevolveFeature | Turn }>();
  const [combining, setCombining] = useState<{ existing?: Combine }>();
  const [patterning, setPatterning] = useState<{ existing?: Pattern }>();
  const [machining, setMachining] = useState<{ kind: Machining["kind"]; existing?: Machining }>();
  const [forming, setForming] = useState<{ kind: Form["spec"]["kind"]; existing?: Form }>();
  function form(action: Form | Form["spec"]["kind"]) {
    if (locked) return;
    if (e.project.sketches.filter(s => !s.archived).length < 2)
      return e.setError("Create two sketches first: a closed profile and open path for Sweep, or closed profiles on separate planes for Loft.");
    e.setError(""); setMenu(false);
    setForming(typeof action === "string" ? { kind:action } : { kind:action.spec.kind, existing:action });
  }
  function machine(action: Machining | Machining["kind"]) {
    if (locked) return;
    if (!e.project.parts.some(p => p.group !== "Archive")) return e.setError("Create a solid first.");
    e.setError(""); setMenu(false);
    setMachining(typeof action === "string" ? { kind: action } : { kind: action.kind, existing: action });
  }
  function pattern(existing?: Pattern) {
    if (locked) return;
    if (!e.project.parts.some(p => p.group !== "Archive" && p.shape.kind !== "Instance"))
      return e.setError("Create a solid before using Mirror or Pattern.");
    e.setError(""); setMenu(false); setPatterning({ existing });
  }
  const [finishing, setFinishing] = useState<{ operation: Finish["operation"]; existing?: Finish; initial: EdgeRef[] }>();
  const flat = !["Perspective", "Isometric"].includes(view);
  const locked = e.busy || !!e.preview || parameters;
  function finish(operation: Finish["operation"], existing?: Finish) {
    if (locked) return;
    if (!existing && !e.project.parts.some(p => p.group !== "Archive")) return e.setError("Create a solid first.");
    if (!existing && bodySteps(e.project.features).length >= stepLimit)
      return e.setError(`This project already has ${stepLimit} modification steps.`);
    const picks = existing ? [] : e.picks.filter(p => p.element.kind === "edge");
    if (new Set(picks.map(p => p.body)).size > 1) return e.setError("Select edges on one target body only.");
    if (picks.length > edgeLimit) return e.setError(`Select at most ${edgeLimit} edges.`);
    try {
      const initial = picks.map(p => finishingEdge(e.project, p.body, e.scene.get(p.body)!.topology, p.element));
      e.setError(""); setMenu(false); setFinishing({ operation, existing, initial });
    } catch (err) { e.setError(message(err)); }
  }
  function combine(existing?: Combine) {
    if (locked) return;
    if (!existing && e.project.parts.filter(p => p.group !== "Archive").length < 2)
      return e.setError("Combine needs two independent bodies. Add a body or extrude a sketch as New Body.");
    if (!existing && bodySteps(e.project.features).length >= stepLimit)
      return e.setError(`This project already has ${stepLimit} modification steps.`);
    e.setError(""); setMenu(false); setCombining({ existing });
  }
  function start(initial = e.project.sketches.findLast(s => !s.archived), existing?: ProfileFeature | "revolve") {
    if (locked) return;
    if (!initial) { e.setError("Create or restore a sketch with a closed boundary first."); return; }
    e.setError(""); setMenu(false);
    if (existing === "revolve" || existing?.kind === "revolve" || existing?.kind === "turn") {
      setRevolution({ initial, existing: existing === "revolve" ? undefined : existing });
      return;
    }
    setExtrusion({ initial, existing });
  }
  function editSketch(item?: Sketch) {
    if (locked) return;
    e.setError("");
    if (item) setSketch(item);
    else picker.current?.showModal();
  }
  useEffect(() => {
    const media = matchMedia("(max-width: 1000px)");
    function resize() { setLeft(!media.matches); setRight(!media.matches); }
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  function panel(side: "left" | "right") {
    if (side === "left") setLeft(!left);
    else setRight(!right);
    if (window.innerWidth <= 1000) {
      if (side === "left") setRight(false);
      else setLeft(false);
    }
  }
  function choose(view: string) { setView(view); e.fit(); }
  function tool(mode: Tool) {
    if (mode === "select" || (e.part && displayed(e.project.features, e.part))) e.setTool(mode);
    else e.setError("Select a visible body first.");
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (constructing) return;
      if (constructMenu) { if (event.key==="Escape") showConstruct(false); return; }
      if (parameters || sketch || extrusion || revolution || combining || finishing || patterning || machining || forming || picker.current?.open || help.current?.open || (event.target as Element)?.closest("input,select,textarea")) return;
      const key = event.key.toLowerCase();
      if (key === "escape") {
        setMenu(false); e.setError("");
        if (e.preview) e.cancel();
        else if (e.tool !== "select") e.setTool("select");
        else e.select("");
        return;
      }
      if (locked) return;
      if (event.metaKey || event.ctrlKey) {
        if (!["z", "y", "s", "d"].includes(key)) return;
        event.preventDefault();
        if (key === "s") e.save();
        else if (key === "d") { if (e.part) void e.add(e.part.shape.kind, e.part); }
        else void e.go(e.doc.index + (key === "y" || event.shiftKey ? 1 : -1));
      } else if (key === "f") e.fit();
      else if (/^[1-4]$/.test(key) && !event.altKey)
        e.changeMode((["body", "face", "edge", "vertex"] as const)[Number(key) - 1]);
      else if (key === "e" && !event.altKey) start();
      else if (key === "g") setGrid(v => !v);
      else if (key === "delete" && e.part) void e.archive(e.part);
      else {
        const match = tools.find(t => t[3].toLowerCase() === key);
        if (match) tool(match[0]);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  if (constructing) return <Construct editor={e} {...constructing} close={applied=>{
    setConstructing(undefined); e.setError("");
    if (applied) {
      if (!constructing.existing) setGuides(true);
      if (window.innerWidth<=1000) { setLeft(false); setRight(false); }
    }
  }} />;
  if (forming) return <FormStudio editor={e} {...forming} close={applied => {
    setForming(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (machining) return <MachiningStudio editor={e} {...machining} close={applied => {
    setMachining(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (patterning) return <PatternStudio editor={e} {...patterning} close={applied => {
    setPatterning(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (finishing) return <FinishStudio editor={e} {...finishing} close={applied => {
    setFinishing(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (combining) return <CombineStudio editor={e} {...combining} close={applied => {
    setCombining(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (revolution) return <RevolveStudio editor={e} {...revolution} close={applied => {
    setRevolution(undefined);
    if (applied) {
      e.changeMode("body"); setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (extrusion) return <ExtrudeStudio editor={e} {...extrusion} close={applied => {
    setExtrusion(undefined);
    if (applied) {
      setView("Perspective");
      setLeft(window.innerWidth > 1000); setRight(window.innerWidth > 1000);
    } else e.setError("");
  }} />;
  if (sketch) return <SketchStudio editor={e} initial={sketch} close={finished => {
    setSketch(undefined);
    if (finished) {
      if (sketch.plane !== "UV") setView("Perspective");
      else e.select("");
      if (window.innerWidth <= 1000) { setLeft(false); setRight(false); }
    }
    else e.setError("");
  }} />;
  return <main onDragOver={event => { event.preventDefault(); if (!locked) setDrag(true); }}
    onDrop={event => {
      event.preventDefault(); setDrag(false);
      const file = event.dataTransfer.files[0];
      if (file && !locked) void e.importFile(file);
    }}>
    <header>
      <Logo />
      <div className="divider" />
      <div className="project-title">
        <TextField label="project" value={e.project.name} save={name => void e.edit({ ...e.project, name }, "Rename project")} />
        <Button title="Project menu" size="tiny" onClick={() => setMenu(!menu)}><ChevronDown size={15} /></Button>
        {menu && <>
          <div className="dismiss" onClick={() => setMenu(false)} />
          <div className="menu" onClick={() => setMenu(false)}>
            <Button disabled={locked} onClick={() => void e.reset(false)}><FilePlus2 />New project</Button>
            <Button disabled={locked} onClick={() => void e.reset(true)}><Layers />Open sample</Button>
            <Button disabled={locked} onClick={() => upload.current?.click()}><FolderOpen />Open .luban</Button>
            <Button disabled={locked} onClick={e.save}><Save />Save locally</Button>
            {e.recover && <Button onClick={e.recover}><Download />Recover original</Button>}
            <Button onClick={e.download}><Download />Download .luban</Button>
          </div>
        </>}
      </div>
      <button className="status" onClick={e.save} disabled={locked} title="Save to this browser (Ctrl+S)">
        {e.saved ? <Check size={14} /> : <Save size={14} />}{e.saved ? "Saved locally" : "Save locally"}
      </button>
      <div className="grow" />
      <IconButton icon={Undo2} title="Undo (Ctrl+Z)" disabled={locked || !e.doc.index} click={() => void e.go(e.doc.index - 1)} />
      <IconButton icon={Redo2} title="Redo (Ctrl+Y)" disabled={locked || e.doc.index === e.doc.revisions.length - 1}
        click={() => void e.go(e.doc.index + 1)} />
      <div className="divider" />
      <select className="units" aria-label="Display units" value={e.units} onChange={ev => e.setUnits(ev.target.value as "mm" | "in")}>
        <option>mm</option><option>in</option>
      </select>
      <IconButton icon={CircleHelp} title="Studio guide" click={() => help.current?.showModal()} />
      <input type="file" ref={upload} hidden accept=".luban" onChange={ev => {
        const file = ev.target.files?.[0];
        if (file) void e.importFile(file);
        ev.target.value = "";
      }} />
      <Button className="open-btn" variant="outline" onClick={() => upload.current?.click()} title="Open .luban project" disabled={locked}>
        <FolderOpen size={16} /><span>Open</span></Button>
      <Button className="download-btn" variant="default" onClick={e.download} title="Download native .luban project" disabled={locked}>
        <Download size={16} /><span>Download</span></Button>
    </header>
    <div className="workspace">
      {left && <aside className="left" inert={locked}><Explorer editor={e} close={() => panel("left")} editSketch={editSketch} start={start} combine={combine} finish={finish} pattern={pattern} machine={machine} form={form}
        construct={construct} onPlane={onPlane} guides={guides} toggleGuides={()=>setGuides(v=>!v)} /></aside>}
      <section className="viewport" aria-label="Model viewport">
        <Viewport editor={e} view={view} choose={choose} grid={grid} axes={axes} guides={guides} memory={camera} />
        <div className="rail">
          {!left && <IconButton icon={PanelLeft} title="Open explorer" click={() => panel("left")} />}
          <div className="segmented">
            <button data-active={!flat} onClick={() => choose("Perspective")}>3D</button>
            <button data-active={flat} onClick={() => choose("Top")}>2D</button>
          </div>
          <select aria-label="Camera view" value={view} onChange={ev => choose(ev.target.value)}>
            {views.map(v => <option key={v}>{v}</option>)}
          </select>
          <Button size="sm" variant="outline" className="create-sketch" aria-label="Create Sketch"
            disabled={locked} onClick={() => editSketch()}><PenLine size={15} /><span>Create Sketch</span></Button>
          <Button size="sm" variant="outline" className="create-sketch" aria-label="Parameters" title="Parameters"
            disabled={locked} onClick={() => { e.setError(""); setParameters(true); }}>
            <Variable size={16} /><span>Parameters</span></Button>
          <div className="relative">
            <Button size="sm" variant="outline" className="create-sketch" aria-label="Construct" title="Construct"
              disabled={locked} aria-expanded={constructMenu} onClick={()=>showConstruct(!constructMenu)}>
              <DraftingCompass size={16}/><span>Construct</span><ChevronDown size={13}/>
            </Button>
            {constructMenu && <>
              <div className="dismiss" onClick={()=>showConstruct(false)} />
              <div className="menu" style={{left:"auto",right:0,width:155}}>
                <Button onClick={()=>construct("plane")}><Layers/>Plane</Button>
                <Button onClick={()=>construct("axis")}><MoveDiagonal/>Axis</Button>
                <Button onClick={()=>construct("point")}><Crosshair/>Point</Button>
              </div>
            </>}
          </div>
        </div>
        {!right && <div className="right-toggle"><IconButton title="Open inspector" icon={PanelRight} click={() => panel("right")} /></div>}
        <div className="tools" inert={locked}>
          {tools.map(([mode, name, Icon, key]) => <button key={name} title={`${name} (${key})`}
            data-active={e.tool === mode} onClick={() => tool(mode)}><Icon />{name}</button>)}
          <div className="divider" />
          <button title="Extrude (E)" onClick={() => start()}><Layers3 />Extrude</button>
          <button title="Revolve a sketch" onClick={() => start(undefined, "revolve")}><RotateCw />Revolve</button>
          <div className="machining-tools" role="group" aria-label="Sweep and loft">
            <button title="Sweep along an open path" onClick={() => form("sweep")}><Spline />Sweep</button>
            <button title="Loft through sections" onClick={() => form("loft")}><Cone />Loft</button>
          </div>
          <div className="machining-tools" role="group" aria-label="Shell and advanced holes">
            <button title="Shell a solid" onClick={() => machine("shell")}><BoxSelect />Shell</button>
            <button title="Simple hole, counterbore or countersink" onClick={() => machine("hole")}><CircleDot />Hole</button>
          </div>
          <button title="Mirror, Linear Pattern or Circular Pattern" onClick={() => pattern()}><LayoutGrid />Patterns</button>
          <button title="Combine bodies" onClick={() => combine()}><Blend />Combine</button>
          {(["fillet", "chamfer"] as const).map(op => {
            const { title, Icon } = finishModes[op];
            return <button key={op} title={`${title} selected edges`} onClick={() => finish(op)}><Icon />{title}</button>;
          })}
          {(Object.keys(primitives) as Shape["kind"][]).map(kind => {
            const Icon = icons[kind];
            return <button key={kind} title={`Add ${kind}`} onClick={() => void e.add(kind)}><Icon />{kind}</button>;
          })}
        </div>
        <div className="view-tools">
          <IconButton icon={House} title="Home view" click={() => choose("Perspective")} />
          <IconButton icon={Maximize} title="Fit assembly (F)" click={e.fit} />
          <IconButton icon={Grid2X2} title="Toggle 10 mm grid (G)" active={grid} click={() => setGrid(!grid)} />
          <IconButton icon={Axis3D} title="Toggle axes" active={axes} click={() => setAxes(!axes)} />
          <IconButton icon={Magnet} title="Snap gizmo to 1 mm / 15°" active={e.snap} click={() => e.setSnap(!e.snap)} />
        </div>
        <div className="view-caption"><span />{flat ? "Drag to pan" : "Drag to orbit"} · Scroll to zoom</div>
        {e.busy && <div className="loading"><LoaderCircle className="animate-spin" size={16} />Building solids</div>}
        {!e.busy && !e.project.parts.length && !e.project.sketches.length && !datums.length && <div className="empty"><BoxSelect size={30} />Choose a solid or create a sketch</div>}
        {e.preview && !parameters && <div className="preview-bar">Preview only
          <Button size="sm" variant="default" onClick={e.approve}>Apply</Button>
          <Button size="sm" onClick={e.cancel}>Cancel</Button></div>}
      </section>
      {right && <aside className="right" inert={e.busy}><Inspector editor={e} close={() => panel("right")} start={start} editSketch={editSketch} onFace={onFace} combine={combine} finish={finish} pattern={pattern} machine={machine} form={form} /></aside>}
    </div>
    <Timeline editor={e} />
    {parameters && <Parameters editor={e} close={() => setParameters(false)} />}
    {!parameters && e.error && <div className="notice" role="alert">{e.error}
      {e.recover && <Button variant="default" onClick={e.recover}>Recover original</Button>}
      <IconButton icon={X} title="Dismiss" click={() => e.setError("")} /></div>}
    {drag && <div className="drop" onDragLeave={() => setDrag(false)}>Drop a .luban project here</div>}
    <dialog ref={picker} aria-label="Select sketch plane">
      <div className="panel-head">Create Sketch<IconButton icon={X} title="Cancel" click={() => picker.current?.close()} /></div>
      <div className="section">
        {face && (canSketch(face.ref)
          ? <Button variant="default" className="w-full mb-3" onClick={onFace}>Create Sketch on Face · {e.part?.name}</Button>
          : <p className="issue">{unsupported}</p>)}
        <p className="hint">Choose an origin plane. The camera will align to its normal.</p>
        <div className="plane-options">{planes.map((plane, i) => <button key={plane} onClick={() => {
          picker.current?.close();
          editSketch({ id: crypto.randomUUID(), name: `Sketch ${e.project.sketches.length + 1}`,
            plane, visible: true, archived: false, entities: [], constraints: [] });
        }}>
          <svg width="58" height="53" viewBox="0 0 58 53" aria-hidden>
            <path fill="none" stroke="#adb8c3" d="M29 3 54 15V39L29 51 4 39V15ZM4 15 29 27 54 15M29 27V51" />
            <path fill="#ffdbc5" stroke="#f46120" d={["M29 3 54 15 29 27 4 15Z", "M4 15 29 27V51L4 39Z", "M29 27 54 15V39L29 51Z"][i]} />
          </svg>
          {plane}<small>{["Top", "Front", "Right"][i]}</small>
        </button>)}</div>
        {!!stations.length && <div className="mt-4">
          <h3>Construction planes</h3>
          <div className="max-h-56 overflow-auto">{stations.map(f=>
            <Button className="w-full justify-start" key={f.target} onClick={()=>onPlane(f)}>
              <Layers size={16}/><span className="truncate">{f.name}</span>
            </Button>)}</div>
        </div>}
      </div>
    </dialog>
    <dialog ref={help}>
      <div className="panel-head">Studio guide<IconButton icon={X} title="Close" click={() => help.current?.close()} /></div>
      <div className="section space-y-3">
        <p>Select the top cover and edit Width or Vent slots. Press Enter. Use the history strip to revisit a step. Editing there starts a new branch and discards later steps.</p>
        <p>Drag to orbit, right-drag to pan and scroll to zoom. In 2D, drag to pan. The grid is 10 mm. The magnet snaps gizmos to 1 mm and 15°.</p>
        <p>V select · M move · R rotate · E extrude · F fit · G grid · Ctrl+D duplicate · Delete archive · Ctrl+Z undo · Ctrl+Y redo.</p>
        <p>One project autosaves in this browser with up to 32 steps. Download a .luban file for backups. Commands are local shortcuts. Materials are visual presets, not engineering specifications.</p>
        <a href="/kernel-notices.txt" target="_blank" rel="noreferrer" className="underline">Open CASCADE Technology licenses and source</a>
      </div>
    </dialog>
  </main>;
}
