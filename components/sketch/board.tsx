import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Focus, Grid2X2, Layers, Magnet, Minus, Plus } from "lucide-react";
import { draw, samples, snap } from "../../lib/drawing";
import { arc, distance, subtract, type Entity, type XY } from "../../lib/sketch";
import { IconButton } from "../panels";
import type { Editor } from "../use-editor";
import { GraphicsBoundary } from "../viewport";
import { isDrawing, type Session } from "./use-sketch";
import { ProjectionLayer } from "./world";
import { Annotations } from "./annotations";
import { useMovement } from "./use-solver";
import { boundaryPaths, type Attachment } from "../../lib/support";

function path(e: Exclude<Entity, { kind: "circle" | "point" }>) {
  if (e.kind === "line") return `M${e.a} L${e.b}`;
  const { radius, sweep } = arc(e.a, e.through, e.b);
  return `M${e.a} A${radius},${radius} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${sweep > 0 ? 1 : 0} ${e.b}`;
}
const Ink = memo(function Ink({ item: e, zoom, state }: { item: Entity; zoom: number; state: string }) {
  const shape = e.kind === "point" ? <circle cx={e.at[0]} cy={e.at[1]} r={3 / zoom} />
    : e.kind === "circle" ? <circle cx={e.center[0]} cy={e.center[1]} r={e.radius} /> : <path d={path(e)} />;
  const marks = e.kind === "circle" ? [e.center] : e.kind === "point" ? [] : [e.a, e.b];
  return <g data-entity={e.id} className={`ink ${e.kind} ${e.construction ? "guide" : ""} ${state}`}>
    <g className="hit-target">{shape}</g><g className="stroke">{shape}</g>
    {marks.map(([x, y], i) => <circle className="endpoint" key={i} cx={x} cy={y} r={2.6 / zoom} />)}
  </g>;
});
function preview(s: Session, p: XY): Entity[] {
  if (!s.pins.length) return [];
  if (!isDrawing(s.tool)) return [];
  let i = 0;
  try {
    return draw(s.tool === "arc" && s.pins.length === 1 ? "line" : s.tool,
      [...s.pins, p], s.construction, () => `preview${i++}`);
  } catch { return []; } // Degenerate at the anchor; placement still validates.
}
export const fmt = (n: number) => Number(n.toFixed(4));
function measure(s: Session, p: XY, factor: number, items: Entity[]) {
  if (!s.pins.length) return "";
  const start = s.pins[0];
  if (s.tool === "rectangle" || s.tool === "center")
    return subtract(p, start).map(n => fmt(Math.abs(n) * (s.tool === "center" ? 2 : 1) / factor)).join(" × ");
  const item = items[0];
  if (item?.kind === "arc") return `R ${fmt(arc(item.a, item.through, item.b).radius / factor)}`;
  return `${s.tool === "circle" ? "R " : ""}${fmt(distance(start, p) / factor)}`;
}
const zero: XY = [0, 0];
type Cursor = { point: XY; label: string };
const idle = { point: zero, label: "" };
export function Board({ session: s, editor: e, attachment }: { session: Session; editor: Editor; attachment?: Attachment }) {
  const root = useRef<HTMLDivElement>(null);
  const pan = useRef<{ start: XY; center: XY } | null>(null);
  const [size, resize] = useState<XY>([0, 0]);
  const [center, recenter] = useState<XY>(zero);
  const [zoom, scale] = useState(3);
  const [ghost, showGhost] = useState(true);
  const [cursor, track] = useState<Cursor>(idle);
  const [width, height] = size;
  const x0 = width / 2 - center[0] * zoom, y0 = height / 2 + center[1] * zoom;
  const step = 10 ** Math.floor(Math.log10(100 / zoom));
  const spacing = step * zoom < 19 ? step * 2 : step;
  const { plane, entities } = s.sketch;
  const parent = attachment?.support.reference.body;
  const [outline] = useState(() => attachment && parent ? boundaryPaths(attachment, e.scene.get(parent)!) : []);
  const paths = useMemo(() => outline.map(points => points.join(" ")), [outline]);
  const initial = useRef(entities);
  const fit = useCallback((items: Entity[], w: number, h: number) => {
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const path of [...outline, ...items.map(samples)]) for (const [x, y] of path) {
      xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
      ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
    }
    recenter(Number.isFinite(xmin) ? [(xmin + xmax) / 2, (ymin + ymax) / 2] : zero);
    const z = Number.isFinite(xmin) ? Math.min(w / Math.max(xmax - xmin, 10), h / Math.max(ymax - ymin, 10)) * 0.7
      : Math.min(w / 270, h / 185);
    scale(Math.min(300, Math.max(0.001, z)));
  }, [outline]);
  useLayoutEffect(() => {
    let first = true;
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      resize([width, height]);
      if (first && width && height) { fit(initial.current, width, height); first = false; }
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, [fit]);
  function zoomBy(factor: number, focus: XY = center) {
    const z = Math.max(0.001, Math.min(300, zoom * factor));
    recenter(focus.map((n, i) => n - (n - center[i]) * zoom / z) as XY);
    scale(z);
  }
  const coords = useCallback((x: number, y: number): XY => {
    const rect = root.current!.getBoundingClientRect();
    return [(x - rect.left - x0) / zoom, (y0 - y + rect.top) / zoom];
  }, [x0, y0, zoom]);
  const screen = useCallback(([x, y]: XY): XY => [x0 + x * zoom, y0 - y * zoom], [x0, y0, zoom]);
  function locate(ev: PointerEvent<SVGSVGElement>) {
    const raw = coords(ev.clientX, ev.clientY);
    return !s.snapping || ev.altKey || s.tool === "select" || s.tool === "pan" || s.tool === "dimension"
      ? { point: raw, label: "" }
      : snap(raw, s.targets, zoom, s.gridSnap ? spacing : 0, s.pins.at(-1));
  }
  function down(ev: PointerEvent<SVGSVGElement>) {
    if (!ev.isPrimary) return;
    if (s.tool === "pan" || ev.button === 1 || ev.button === 2) {
      pan.current = { start: [ev.clientX, ev.clientY], center };
      ev.currentTarget.setPointerCapture(ev.pointerId);
      return;
    }
    const hit = (ev.target as Element).closest("[data-entity]")?.getAttribute("data-entity");
    const next = locate(ev);
    track(next);
    s.place(next.point, hit ?? undefined, ev.shiftKey || ev.ctrlKey || ev.metaKey);
  }
  function motion(ev: PointerEvent<SVGSVGElement>) {
    if (pan.current) {
      const { start, center } = pan.current;
      recenter([center[0] - (ev.clientX - start[0]) / zoom, center[1] + (ev.clientY - start[1]) / zoom]);
    } else track(locate(ev));
  }
  const classification = useMemo(() => {
    const map = new Map<string, string>();
    if (s.report) for (const status of ["closed", "invalid", "open"] as const)
      for (const id of s.report[status].flat()) map.set(id, status);
    return map;
  }, [s.report]);
  const delta = subtract(cursor.point, s.pins[0] ?? zero);
  const movement = useMovement(s.sketch, s.picked, ...delta, s.tool === "move" && !!s.pins.length);
  const items = movement?.items ?? preview(s, cursor.point);
  const hint = movement && !movement.items ? "" : measure(s, cursor.point, e.factor, items);
  const conflict = new Set(s.implicated.flatMap(c => c.refs.map(r => r.entity)));
  const fully = new Set(s.analysis?.fully);
  const [x, y] = cursor.point;
  const sx = x0 + zoom * x, sy = y0 - zoom * y;
  return <div className="drawing-board" ref={root}>
    {ghost && e.project.parts.length > 0 && <GraphicsBoundary>
      <ProjectionLayer editor={e} parent={parent} plane={attachment?.world ?? e.scene.basis(s.sketch)} zoom={zoom} center={center} />
    </GraphicsBoundary>}
    <svg aria-label={`${plane} sketch plane`} className={`sheet ${s.tool}`} onContextMenu={ev => ev.preventDefault()}
      onPointerLeave={() => track({ point: cursor.point, label: "" })}
      onPointerDown={down} onPointerMove={motion} onLostPointerCapture={() => { pan.current = null; }}
      onWheel={ev => zoomBy(Math.exp(-ev.deltaY * 0.0014), coords(ev.clientX, ev.clientY))}>
      <defs>
        <pattern id="grid" patternUnits="userSpaceOnUse" x={x0} y={y0} width={spacing * zoom} height={spacing * zoom}>
          <path d={`M${spacing * zoom},0 H0 V${spacing * zoom}`} fill="none" stroke="#ced7e0" />
        </pattern>
      </defs>
      {s.grid && <rect width="100%" height="100%" fill="url(#grid)" />}
      {attachment && <g aria-label="Supporting face boundaries" pointerEvents="none" fill="none"
        transform={`translate(${x0} ${y0}) scale(${zoom} ${-zoom})`} stroke="#177689" strokeDasharray="7 4" strokeWidth={1.8}>
        {paths.map((points, i) => <polyline key={i} points={points} vectorEffect="non-scaling-stroke" />)}
      </g>}
      <line x1={0} x2={width} y1={y0} y2={y0} stroke="#d77367" />
      <line y1={0} y2={height} x1={x0} x2={x0} stroke="#3f9d83" />
      <circle cx={x0} cy={y0} r={4} fill="#fff" stroke="#47586b" />
      <text x={width - 21} y={y0 - 8} fill="#c25446">{plane[0]}</text>
      <text x={x0 + 8} y={21} fill="#17745e">{plane[1]}</text>
      <g transform={`translate(${x0} ${y0}) scale(${zoom} ${-zoom})`}>
        {entities.map(item => <Ink key={item.id} item={item} zoom={zoom}
          state={[classification.get(item.id), fully.has(item.id) && "locked", s.picked.includes(item.id) && "picked-ink",
            conflict.has(item.id) && "conflicting"].filter(Boolean).join(" ")} />)}
        <g pointerEvents="none">
          {items.map(item => <Ink key={item.id} item={item} zoom={zoom} state="preview-ink" />)}
          {s.pins.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={4 / zoom} fill="#ee651f" />)}
        </g>
      </g>
      <Annotations s={s} e={e} coords={coords} zoom={zoom} cursor={s.placing ? cursor.point : zero} screen={screen} />
      {cursor.label && <rect x={sx - 5} y={sy - 5} width="10" height="10" stroke="#f46120" strokeWidth="2" fill="none" pointerEvents="none" />}
    </svg>
    {(cursor.label || hint || movement && !movement.items) && <div className="snap-hint" style={{ left: Math.max(0, Math.min(width - 150, sx + 14)), top: Math.max(8, sy - 38) }}>
      {movement && !movement.items ? "Move blocked" : [cursor.label, hint && `${hint} ${e.units}`].filter(Boolean).join(" · ")}
    </div>}
    <div className="board-controls">
      <IconButton icon={Minus} title="Zoom out" click={() => zoomBy(0.8)} />
      <IconButton icon={Plus} title="Zoom in" click={() => zoomBy(1.25)} />
      <IconButton icon={Focus} title="Fit sketch" click={() => fit(entities, width, height)} />
      <IconButton icon={Grid2X2} title="Sketch grid (G)" active={s.grid} click={() => s.setGrid(!s.grid)} />
      <IconButton icon={Magnet} title="Snapping and inference" active={s.snapping} click={() => s.setSnapping(!s.snapping)} />
      {e.project.parts.length > 0 && <IconButton icon={Layers} title="Project visible bodies" active={ghost} click={() => showGhost(!ghost)} />}
    </div>
    <div className="coordinates">{plane[0]} {fmt(x / e.factor)} · {plane[1]} {fmt(y / e.factor)} {e.units}
      <span>{s.grid ? `Grid ${fmt(spacing / e.factor)} ${e.units}` : "Grid off"}</span>
    </div>
  </div>;
}
