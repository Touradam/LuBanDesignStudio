import { Ruler } from "lucide-react";
import { ownerOf, sourceId } from "../lib/features";
import { coordinates, measure, quantity } from "../lib/inspection";
import type { Vector } from "../lib/model";
import type { Editor } from "./use-editor";
import { canSketch, unsupported } from "../lib/support";
import { Button } from "./ui/button";
import type { OpenFinish } from "./finish/details";
import { edgeSchema } from "../lib/reference-schema";

export function Inspection({ editor, onFace, finish }: { editor: Editor; onFace: () => void; finish: OpenFinish }) {
  const { project, picks, factor, units } = editor;
  const items = picks.map(p => ({ ...p, part: project.parts.find(b => b.id === p.body)! }));
  const last = items.at(-1);
  if (!last) return editor.lost ? <p className="section" role="alert">{editor.lost}</p> : null;
  const { part, element: e, ref } = last;
  const feature = ownerOf(project.features, part.id);
  const source = feature && project.sketches.find(s => s.id === sourceId(feature));
  const pair = items.length === 2 && measure(items[0], items[1]);
  function vector(label: string, v?: Vector, direction = false) {
    if (!v) return null;
    const text = (p: Vector) => p.map(n => +(n / (direction ? 1 : factor)).toFixed(7)).join(", ");
    return <>
      <dt>{label} · Local</dt><dd>{text(v)}</dd>
      <dt>{label} · World</dt><dd>{text(coordinates(part, v, direction))}</dd>
    </>;
  }
  const length = (value: number) => quantity(value, units);
  const type = e.kind === "vertex" ? "point" : e.kind === "edge" && e.type === "circle" && !e.closed ? "arc" : e.type;
  return <section className="section inspection" aria-label="Geometry inspection">
    <h3><Ruler />Geometry <small>{items.length} selected</small></h3>
    {items.length > 1 && <div className="pair-reading">
      {items.map(p => `${p.part.name} · ${p.element.kind}`).join(" + ")}
      <strong>{pair ? pair.kind === "distance" ? `World distance: ${length(pair.value)}`
        : `Smaller angle: ${+pair.value.toFixed(7)}°` : "Select two vertices, straight edges or planar faces to measure."}</strong>
    </div>}
    <p className="font-semibold capitalize">{type} · {e.kind}</p>
    <p>{part.name} · {source ? `${part.shape.kind} from ${source.name}` : part.shape.kind}</p>
    <p className="hint">{ref ? `Role: ${ref.roles.join(" + ")}` : "Runtime only · no unique persistent role"}</p>
    {e.kind === "edge" && (items.every(i => i.body === part.id && edgeSchema.safeParse(i.ref).success)
      ? <div className="flex gap-2 mt-2">
        <Button size="sm" variant="outline" onClick={() => finish("fillet")}>Fillet selection</Button>
        <Button size="sm" variant="outline" onClick={() => finish("chamfer")}>Chamfer selection</Button>
      </div> : <p className="hint">Finishing requires uniquely identified straight edges or full rims on one body.</p>)}
    {items.length === 1 && e.kind === "face" && (canSketch(ref)
      ? <Button className="mt-3 w-full" variant="default" disabled={!!editor.preview} onClick={onFace}>Create Sketch on Face</Button>
      : <p className="hint mt-2">{unsupported}</p>)}
    <dl>
      {e.kind === "face" && <>
        <dt>Area</dt><dd>{quantity(e.area, units, 2)}</dd>
        {e.majorRadius !== undefined && e.minorRadius !== undefined && <>
          <dt>Major radius</dt><dd>{length(e.majorRadius)}</dd>
          <dt>Minor radius</dt><dd>{length(e.minorRadius)}</dd>
        </>}
        <dt>Boundaries</dt><dd>{e.boundaries}</dd>
        <dt>Adjacent faces</dt><dd>{e.adjacent.length}</dd>
        <dt>Boundary edges</dt><dd>{e.edges.filter(i => {
          const edge = editor.scene.get(part.id)!.topology.edge[i];
          return !edge.seam && !edge.degenerate;
        }).length}</dd>
      </>}
      {e.kind === "edge" && <>
        <dt>Length</dt><dd>{length(e.length)}</dd>
        <dt>Extent</dt><dd>{e.closed ? "Closed" : "Trimmed"}</dd>
        <dt>Adjacent faces</dt><dd>{e.faces.length}</dd>
      </>}
      {e.kind !== "vertex" && e.radius !== undefined && <>
        <dt>Radius</dt><dd>{length(e.radius)}</dd>
        <dt>Diameter</dt><dd>{length(2 * e.radius)}</dd>
      </>}
      {e.kind === "vertex" && <>
        <dt>Connected edges</dt><dd>{e.edges.length}</dd>
        <dt>Adjacent faces</dt><dd>{e.faces.length}</dd>
      </>}
    </dl>
    <p className="hint">XYZ in {units} · normals are unit vectors</p>
    <dl>
      {e.kind === "vertex" ? vector("Point", e.point) : e.kind === "edge" ? <>
        {vector("Center", e.center)}{vector("Start", e.start)}{vector("End", e.end)}
      </> : <>
        {vector("Centroid", e.centroid)}
        {e.type !== "plane" && vector("Sample", e.point)}
        {e.normal ? vector(e.type === "plane" ? "Normal" : "At sample", e.normal, true)
          : <><dt>Normal</dt><dd>Unavailable</dd></>}
      </>}
    </dl>
  </section>;
}
