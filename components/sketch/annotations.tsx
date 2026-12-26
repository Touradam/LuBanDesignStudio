import { memo, useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { anchorPoint, layout, measureDimension } from "../../lib/equations";
import { add, angle, cross, distance, polar, subtract, type Entity, type XY } from "../../lib/sketch";
import type { Constraint, Dimension } from "../../lib/constraint-schema";
import type { Editor } from "../use-editor";
import { caption, titles } from "./constraints";
import type { Session } from "./use-sketch";

type View = { screen: (p: XY) => XY; coords: (x: number, y: number) => XY; zoom: number };
const glyph = {
  horizontal: "H", vertical: "V", fixed: "F", centered: "C", coincident: "≡", equalLength: "=",
  parallel: "∥", perpendicular: "⊥", concentric: "◎", equalRadius: "=R", midpoint: "M", onLine: "L", onCircle: "O",
};
function middle(a: XY, b: XY): XY { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
function witness(a: XY, b: XY) {
  return <path d={`M${a} L${b}`} opacity=".65" />;
}
function span(a: XY, b: XY, both = true) {
  return <path d={`M${a} L${b}`} markerStart={both ? "url(#arrow)" : undefined} markerEnd="url(#arrow)" />;
}
function leaders(d: Dimension, items: Map<string, Entity>, value: number, view: View) {
  const { screen, zoom } = view;
  const e = items.get(d.refs[0].entity)!;
  const label = screen(d.label);
  if (e.kind === "circle" && (d.type === "radius" || d.type === "diameter")) {
    const center = screen(e.center), theta = angle(center, label), r = e.radius * zoom;
    const end = polar(center, r, theta);
    return <>{witness(end, label)}{span(d.type === "radius" ? center : polar(center, r, theta + Math.PI), end, d.type === "diameter")}</>;
  }
  if (d.type === "angle" && e.kind === "line") {
    const f = items.get(d.refs[1].entity)!;
    if (f.kind !== "line") return null;
    const a = screen(e.a), b = screen(f.a);
    const u = subtract(screen(e.b), a), v = subtract(screen(f.b), b);
    const t = cross(subtract(b, a), v) / cross(u, v);
    const intersection: XY = [a[0] + t * u[0], a[1] + t * u[1]];
    // Remote/parallel lines use a translated direction diagram at the first start.
    const local = !(distance(intersection, label) < 2500);
    const center = local ? a : intersection, radius = Math.max(18, distance(center, label));
    const theta = angle(a, screen(e.b)), p = polar(center, radius, theta), q = polar(center, radius, theta - value);
    return <>{witness(a, p)}{witness(local ? a : b, q)}
      <path d={`M${p} A${radius},${radius} 0 0 ${value < 0 ? 1 : 0} ${q}`} markerStart="url(#arrow)" markerEnd="url(#arrow)" />
      {witness(polar(center, radius, theta - value / 2), label)}</>;
  }
  let a: XY, b: XY;
  if (d.type === "length" && e.kind === "line") { a = screen(e.a); b = screen(e.b); }
  else if (d.type === "distance" || d.type === "dx" || d.type === "dy") {
    a = screen(anchorPoint(e, d.refs[0].anchor));
    b = screen(anchorPoint(items.get(d.refs[1].entity)!, d.refs[1].anchor));
  } else return null;
  const theta = d.type === "dx" ? 0 : d.type === "dy" ? Math.PI / 2 : angle(a, b);
  const dir: XY = [Math.cos(theta), Math.sin(theta)];
  const project = (p: XY) => polar(p, cross(dir, subtract(label, p)), theta + Math.PI / 2);
  const p = project(a), q = project(b);
  return <>{witness(a, p)}{witness(b, q)}{span(p, q)}{witness(middle(p, q), label)}</>;
}

type Props = View & { s: Session; e: Editor; cursor: XY };
export const Annotations = memo(function Annotations({ s, e, cursor, ...view }: Props) {
  const [drag, move] = useState<{ id: string; start: XY; label: XY }>();
  const items = useMemo(() => new Map(s.sketch.entities.map(item => [item.id, item])), [s.sketch.entities]);
  const model = useMemo(() => layout(s.sketch.entities), [s.sketch.entities]);
  const stack = new Map<string, number>();
  const interactive = s.tool === "select" || (s.tool === "dimension" && !s.placing);
  function annotation(c: Constraint) {
    const implicated = s.implicated.some(rule => rule.id === c.id);
    const active = c.refs.some(r => s.picked.includes(r.entity));
    if (!("value" in c)) {
      if (!s.symbols) return null;
      const r = c.refs[0], item = items.get(r.entity)!;
      const point = c.type === "centered" ? c.target : "anchor" in r ? anchorPoint(item, r.anchor)
        : item.kind === "circle" ? item.center : item.kind === "point" ? item.at : middle(item.a, item.b);
      const [x, y] = view.screen(point);
      const key = `${Math.round(x)},${Math.round(y)}`, offset = stack.get(key) ?? 0;
      stack.set(key, offset + 1);
      return <g key={c.id} className={`relation-mark ${active ? "related" : ""} ${implicated ? "implicated" : ""}`}
        transform={`translate(${x + 12 + offset * 19} ${y - 13})`} onPointerDown={ev => {
          ev.stopPropagation(); s.highlight(c);
        }}>
        <title>{titles[c.type]} · {c.id.slice(0, 6)}</title>
        <rect x="-8" y="-8" width="17" height="16" rx="4" /><text y="4">{glyph[c.type]}</text>
      </g>;
    }
    if (!s.dimensions) return null;
    const draft = c === s.placing;
    const d = { ...c, label: draft ? cursor : drag?.id === c.id ? drag.label : c.label };
    const [x, y] = view.screen(d.label);
    const value = measureDimension(d, model);
    const parameter = s.links.get(c.id);
    const measurement = caption(d, draft ? d.value ?? value : value, e);
    const text = parameter ? `${parameter} = ${measurement}` : measurement;
    const w = text.length * 7.6 + (parameter ? 34 : 14);
    return <g key={c.id} className={`dim ${active || draft ? "related" : ""} ${implicated ? "implicated" : ""}`}>
      <g fill="none" stroke="currentColor" pointerEvents="none">{leaders(d, items, value, view)}</g>
      <g className="dim-label" data-dimension={d.type} transform={`translate(${x} ${y})`}
        onPointerDown={ev => {
          ev.stopPropagation();
          ev.currentTarget.setPointerCapture(ev.pointerId);
          move({ id: d.id, start: view.coords(ev.clientX, ev.clientY), label: d.label });
        }}
        onPointerMove={ev => {
          if (drag?.id !== c.id) return;
          const delta = subtract(view.coords(ev.clientX, ev.clientY), drag.start);
          move({ ...drag, label: add(c.label, delta) });
        }}
        onPointerCancel={() => move(undefined)}
        onPointerUp={ev => {
          if (drag?.id !== c.id) return;
          const end = view.coords(ev.clientX, ev.clientY);
          if (distance(end, drag.start) * view.zoom > 3)
            s.applyRule(c, add(c.label, subtract(end, drag.start)));
          move(undefined);
        }}
        onDoubleClick={() => { s.warn(""); s.setEditing(c); }}>
        <title>{titles[d.type]} · {parameter
          ? `Linked to ${parameter} · Drag to move. Unlink in the workspace Parameters panel to edit.`
          : `${d.value === null ? "Reference" : "Driving"} · Drag to move, double-click to edit`}</title>
        <rect x={-w / 2} y="-11" width={w} height="22" rx="4" style={parameter ? { fill: "#edf6fc" } : undefined} />
        {parameter && <Link2 x={6 - w / 2} y={-8} size={16} />}
        <text x={parameter ? 9 : 0} y="4" className={parameter ? "font-mono" : undefined}>{text}</text>
      </g>
    </g>;
  }
  return <g className="annotations" pointerEvents={interactive ? "auto" : "none"}>
    <defs><marker id="arrow" markerWidth="8" markerHeight="7" refX="7" refY="3.5" orient="auto-start-reverse">
      <path d="M0,0 L7,3.5 L0,7 Z" fill="context-stroke" />
    </marker></defs>
    {s.sketch.constraints.map(annotation)}
    {s.placing && annotation(s.placing)}
  </g>;
});
