import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Bounds, Line, OrbitControls } from "@react-three/drei";
import { ArrowDown, ArrowUp, Check, Cone, Plus, Spline, X } from "lucide-react";
import { linkedName } from "../lib/bindings";
import { samples } from "../lib/drawing";
import type { Form } from "../lib/features";
import { message, putForm, zero, type Part } from "../lib/model";
import { placement } from "../lib/placement";
import { profiles } from "../lib/profiles";
import { regions } from "../lib/regions";
import { world, type Sketch } from "../lib/sketch";
import { supportLabel } from "../lib/support";
import { Surface } from "./extrude/preview";
import { useCandidate } from "./patterns";
import { Button } from "./ui/button";
import { GraphicsBoundary } from "./viewport";
import type { Editor } from "./use-editor";

type Spec = Form["spec"];
type Station = Extract<Spec,{ kind:"loft" }>["sections"][number];
const key = (s: Pick<Station,"sketch"|"profile">) => `${s.sketch}/${s.profile}`;
const railKey = (path:string, edges:string[]) => `${path}/${[...edges].sort().join(",")}`;
const colors = ["#0064cd","#008370","#b34813","#794abd"];

function choices(sketches: Sketch[]) {
  const sections: (Station & { label:string; corners:number })[] = [];
  const paths: { path:string; edges:string[]; label:string }[] = [];
  for (const s of sketches) {
    if (s.archived) continue;
    const active = s.entities.filter(e => e.kind !== "point" && !e.construction);
    const report = profiles(active);
    if (report.invalid.length) continue;
    if (report.closed.length && !report.open.length) {
      try {
        regions(active).forEach((r,i) => sections.push({ sketch:s.id, profile:r.ref, seam:0,
          corners:r.outer.edges.length, label:`${s.name}${report.closed.length > 1 ? ` · Region ${i+1}` : ""}` }));
      } catch { continue; }
    }
    report.open.forEach((ids,i) => {
      const edges = active.filter(e => ids.includes(e.id)).map(e => `${e.kind}:${e.id}`);
      paths.push({ path:s.id, edges, label:`${s.name}${report.open.length>1 ? ` · Path ${i+1}` : ""} · ${edges.length} ${edges.length===1?"edge":"edges"}` });
    });
  }
  return { sections,paths };
}

export default function FormStudio({ editor:e, kind, existing, close }: {
  editor:Editor; kind:Spec["kind"]; existing?:Form; close:(applied:boolean)=>void;
}) {
  const { project, busy } = e, sweep = kind === "sweep";
  const title = sweep ? "Sweep" : "Loft", Icon = sweep ? Spline : Cone;
  const { sections,paths } = useMemo(() => choices(project.sketches),[project]);
  const initial = existing?.spec;
  const [target] = useState(() => existing?.target ?? crypto.randomUUID());
  const [output] = useState(() => existing?.operation === "new" ? existing.output : crypto.randomUUID());
  const [name,rename] = useState(existing?.name ?? `${title} ${project.features.filter(f => f.kind === "form" && f.spec.kind === kind).length+1}`);
  const [operation,setOperation] = useState<Form["operation"]>(existing?.operation ?? "new");
  const targets = project.parts.filter(p => p.group !== "Archive" || existing && "body" in existing && p.id === existing.body);
  const [body,setBody] = useState(existing && "body" in existing ? existing.body : targets.find(p => p.id === e.part?.id)?.id ?? targets[0]?.id ?? "");
  const [rail,selectRail] = useState(() => initial?.kind === "sweep" ? railKey(initial.path,initial.edges) :
    paths.length ? railKey(paths[0].path,paths[0].edges) : "");
  const [reverse,flip] = useState(initial?.kind === "sweep" && initial.reverse);
  const [aligned,align] = useState(initial?.kind === "sweep" && initial.orientation === "aligned");
  const [ruled,rule] = useState(initial?.kind !== "loft" || initial.ruled);
  const [list,setList] = useState<Station[]>(() => initial?.kind === "loft" ? initial.sections :
    initial?.kind === "sweep" ? [{ ...initial.section,seam:0 }] :
    sections.filter((s,i) => sections.findIndex(r => r.sketch === s.sketch) === i).slice(0,sweep?1:2));
  const [guides,show] = useState(true);
  const path = paths.find(p => railKey(p.path,p.edges) === rail);
  const next = sections.find(s => !list.some(row => row.sketch === s.sketch));
  const id = operation === "new" ? output : body;
  const candidate = useMemo(() => {
    try {
      if (!name.trim()) throw Error("Enter a feature name.");
      if (!list.length) throw Error("Draw a closed profile on its own sketch first.");
      if (list.some(s => !sections.some(r => key(s) === key(r)))) throw Error("Reselect the changed boundary.");
      let spec:Spec;
      if (kind === "sweep") {
        if (!path) throw Error("Draw a separate open path with lines or tangent arcs. Mark unused geometry as construction.");
        const { sketch,profile } = list[0];
        spec = { kind, section:{ sketch,profile }, path:path.path, edges:path.edges, reverse,
          orientation:aligned ? "aligned" : "normal" };
      } else {
        if (list.length<2) throw Error("Add a second closed sketch. Set Plane offset in its sketch properties.");
        spec = { kind, ruled, sections:list.map(({ sketch,profile,seam }) => ({ sketch,profile,seam })) };
      }
      const common = { kind:"form",target,name,spec } as const;
      const part:Part = { id:output, name, group:"Bodies", material:"Aluminum", visible:true,
        position:zero, rotation:zero, shape:{ kind:"Form" } };
      const planned = operation === "new" ? putForm(project,{ ...common, inputs:[], operation,output },part)
        : putForm(project,{ ...common, inputs:[], operation,body });
      return { planned };
    } catch (error) { return { error:message(error) }; }
  },[project,kind,list,sections,path,reverse,aligned,ruled,operation,body,output,name,target]);
  const preview = useCandidate(candidate.planned);
  const result = preview?.scene?.get(id);
  const part = candidate.planned?.parts.find(p => p.id === id);
  const error = candidate.error || preview?.error || e.error;
  const traces = useMemo(() => {
    const sources = sweep ? (path ? [{ id:path.path, keys:path.edges }] : []) :
      list.map(s => ({ id:s.sketch, keys:s.profile.split(/[,|]/) }));
    return sources.flatMap(({id,keys},i) => {
      const s = project.sketches.find(s => s.id === id)!;
      const plane = e.scene.basis(s);
      return s.entities.flatMap(edge => edge.kind === "point" || !keys.includes(`${edge.kind}:${edge.id}`) ? [] :
        [{ id:`${s.id}:${edge.id}`, color:colors[i%colors.length], points:samples(edge).map(p => world(plane,p)) }]);
    });
  },[project,e.scene,path,list,sweep]);
  useEffect(() => {
    const esc = (ev:KeyboardEvent) => { if (!busy && ev.key === "Escape") close(false); };
    window.addEventListener("keydown",esc);
    return () => window.removeEventListener("keydown",esc);
  },[busy,close]);
  function reorder(i:number,j:number) {
    const rows = list.slice();
    [rows[i],rows[j]] = [rows[j],rows[i]];
    setList(rows);
  }
  return <main className="extrusion-mode">
    <header><Icon size={22} color="#e45b1c" /><strong>{existing ? "Edit " : ""}{title}</strong>
      <span className="grow" />
      <Button disabled={busy} onClick={() => close(false)}>Cancel</Button>
      <Button variant="default" disabled={busy || !!error || !result} onClick={async () => {
        if (candidate.planned && result && await e.applyFeature(candidate.planned,name,id)) close(true);
      }}><Check size={16} />Apply {kind}</Button>
    </header>
    <div className="workspace" inert={busy}>
      <section className="prism-preview min-w-0" aria-label={`${title} preview`}>
        <GraphicsBoundary><Canvas frameloop="demand" camera={{ position:[150,-200,125], up:[0,0,1], fov:38 }} dpr={[1,2]}>
          <hemisphereLight intensity={1.65} /><directionalLight intensity={2} position={[4,-3,7]} />
          <directionalLight intensity={1.2} position={[-4,1,-3]} />
          <OrbitControls makeDefault enableDamping={false} />
          <Bounds fit clip observe margin={1.6} maxDuration={0.1} key={JSON.stringify([result?.bounds,rail,list])}>
            {part && result && <group matrix={placement(part)} matrixAutoUpdate={false}><Surface data={result} /></group>}
            {(guides || !result) && <group matrix={part && operation==="new" ? placement(part) : undefined}
              matrixAutoUpdate={!part || operation!=="new"}>
              {traces.map(t => <Line key={t.id} points={t.points} color={t.color} lineWidth={2.5}
                depthTest={false} transparent renderOrder={5} />)}
            </group>}
          </Bounds>
        </Canvas></GraphicsBoundary>
        <span className="preview-caption">{error ? "Check inputs" : result ? "Validated result" : "Evaluating…"}</span>
      </section>
      <aside className="extrusion-options" onChange={() => e.setError("")}><div className="panel-scroll">
        <div className="section">
          <label>Feature name<input className="control" value={name} maxLength={64} onChange={ev => rename(ev.target.value)} /></label>
          <label>Operation<select className="control" aria-label="Operation" value={operation}
            disabled={existing?.operation === "new"} onChange={ev => setOperation(ev.target.value as Form["operation"])}>
            <option value="new" disabled={!!existing}>New Body</option>
            <option value="join" disabled={!targets.length}>Join</option><option value="cut" disabled={!targets.length}>Cut</option>
          </select></label>
          {operation !== "new" && <label>Target body<select className="control" aria-label="Target body" value={body}
            disabled={!!existing} onChange={ev => setBody(ev.target.value)}>
            {targets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        </div>
        {list.map((row,i) => {
          const s = project.sketches.find(s => s.id === row.sketch)!;
          const chosen = sections.find(r => key(r) === key(row));
          const link = linkedName(project,`offset:${row.sketch}`);
          const label = sweep ? "Profile" : `Section ${i+1}`;
          return <div className="section" key={i}>
            <div className="flex items-center gap-1 mb-2">
              <strong className="grow" style={{ color:sweep ? undefined : colors[i%colors.length] }}>{label}</strong>
              {!sweep && <>
                <Button size="icon" aria-label={`Move ${label} up`} disabled={!i} onClick={() => reorder(i,i-1)}><ArrowUp size={16} /></Button>
                <Button size="icon" aria-label={`Move ${label} down`} disabled={i===list.length-1} onClick={() => reorder(i,i+1)}><ArrowDown size={16} /></Button>
                <Button size="icon" aria-label={`Remove ${label}`} disabled={list.length<=2}
                  onClick={() => setList(list.filter((_,j) => i!==j))}><X size={16} /></Button>
              </>}
            </div>
            <select className="control w-full" aria-label={label} value={key(row)} onChange={ev =>
              setList(list.map((r,j) => i===j ? sections.find(v => key(v)===ev.target.value)! : r))}>
              {sections.map(v => <option key={key(v)} value={key(v)} disabled={list.some((r,j) => i!==j && r.sketch===v.sketch)}>{v.label}</option>)}
            </select>
            <p className="hint mt-2">{supportLabel(project,s)}{link && ` · Linked to ${link}`}</p>
            {!sweep && chosen && chosen.corners>1 && <label>Seam<select className="control" aria-label={`Seam ${i+1}`}
              value={row.seam} onChange={ev => setList(list.map((r,j) => i===j ? { ...r,seam:Number(ev.target.value) } : r))}>
              {Array.from({ length:chosen.corners },(_,j) => <option key={j} value={j}>{j ? `Vertex ${j+1}` : "Automatic"}</option>)}
            </select></label>}
          </div>;
        })}
        <div className="section">
          {sweep ? <>
            <label>Open path<select className="control" aria-label="Open path" value={rail} onChange={ev => selectRail(ev.target.value)}>
              {paths.map(p => <option key={railKey(p.path,p.edges)} value={railKey(p.path,p.edges)}>{p.label}</option>)}
            </select></label>
            <label>Orientation<select className="control" aria-label="Orientation" value={aligned?"aligned":"normal"}
              onChange={ev => align(ev.target.value==="aligned")}>
              <option value="normal">Normal to path</option><option value="aligned">As sketched</option>
            </select></label>
            <p className="hint">{aligned ? "Center the profile on the start, normal to the first tangent." :
              "Places the sketch origin at the path start. Profile offsets from that origin are retained."}</p>
            <label className="!flex items-center mt-3"><input type="checkbox" checked={reverse} onChange={ev => flip(ev.target.checked)} />Reverse path</label>
          </> : <>
            <div className="flex flex-wrap gap-2 mb-3">
              <Button variant="outline" size="sm" disabled={!next} onClick={() => next && setList([...list,next])}><Plus size={14} />Add section</Button>
              <Button size="sm" onClick={() => setList(list.slice().reverse())}>Reverse order</Button>
            </div>
            <label>Transition<select className="control" aria-label="Transition" value={ruled?"ruled":"smooth"}
              onChange={ev => rule(ev.target.value==="ruled")}><option value="ruled">Ruled</option><option value="smooth">Smooth</option></select></label>
          </>}
          <label className="!flex items-center"><input type="checkbox" checked={guides} onChange={ev => show(ev.target.checked)} />
            Show {sweep ? "path" : "sections"}</label>
        </div>
        <div className="section" aria-live="polite">
          {error ? <p role="alert">{error}</p> : result && <p>Volume: {+(result.volume/e.factor**3).toPrecision(10)} {e.units}³</p>}
        </div>
      </div></aside>
    </div>
  </main>;
}
