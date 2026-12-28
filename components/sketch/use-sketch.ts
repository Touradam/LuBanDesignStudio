import { useEffect, useEffectEvent, useMemo, useState } from "react";
import {
  active, anchors, draw, record, references, translate, travel, type DrawTool, type SketchTool,
} from "../../lib/drawing";
import { linkedName } from "../../lib/bindings";
import { message, type Project } from "../../lib/model";
import type { Constraint, Dimension } from "../../lib/constraint-schema";
import { automatic } from "../../lib/relations";
import { useSolver } from "./use-solver";
import { distance, EPS, subtract, type Entity, type Sketch, type XY } from "../../lib/sketch";

export const shortcuts = {
  v: "select", d: "dimension", p: "point", l: "line", w: "polyline", r: "rectangle", b: "center",
  c: "circle", a: "arc", m: "move", h: "pan",
} satisfies Record<string, SketchTool>;
export const isDrawing = (tool: SketchTool): tool is DrawTool =>
  tool !== "select" && tool !== "move" && tool !== "pan" && tool !== "dimension";
export type Session = ReturnType<typeof useSketch>;

export function useSketch(original: Sketch, project: Project) {
  const [history, setHistory] = useState({ steps: [original], index: 0 });
  const sketch = active(history);
  const links = useMemo(() => {
    const names = new Map<string, string>();
    for (const c of original.constraints) {
      if (!("value" in c)) continue;
      const name = linkedName(project, `sketch:${original.id}:${c.id}`);
      if (name) names.set(c.id, name);
    }
    return names;
  }, [original, project]);
  const [tool, setTool] = useState<SketchTool>("select");
  const [picked, select] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);
  const [construction, setConstruction] = useState(false);
  const [grid, setGrid] = useState(true);
  const [snapping, setSnapping] = useState(true);
  const [gridSnap, setGridSnap] = useState(true);
  const [pins, setPins] = useState<XY[]>([]);
  const [auto, setAuto] = useState(true);
  const [symbols, setSymbols] = useState(original.constraints.length <= 150);
  const [dimensions, setDimensions] = useState(original.constraints.filter(c => "value" in c).length <= 100);
  const [placing, setPlacing] = useState<Dimension>();
  const [editing, setEditing] = useState<Dimension>();
  const [chain, setChain] = useState<Entity>();
  const solver = useSolver();
  const { error, warn, busy, request } = solver;
  const latest = solver.latest?.sketch === sketch ? solver.latest : undefined;
  const inspect = useEffectEvent(() => request({ sketch: original, preserve: true }));
  useEffect(() => { inspect(); }, [original]);
  const selected = picked.map(id => sketch.entities.find(e => e.id === id)!);
  const linkedSelection = sketch.constraints.find(c => links.has(c.id) && c.refs.some(r => picked.includes(r.entity)));
  const targets = useMemo(() => references(sketch.entities), [sketch.entities]);
  function change(next: Sketch, options: { drives?: Entity[]; rigid?: boolean; preserve?: boolean } = {}, done?: () => void) {
    if (busy) return;
    request({ sketch: next, ...options }, valid => {
      const next = record(history, valid);
      setHistory(next);
      done?.();
      return active(next);
    });
  }
  function attempt(work: () => void) {
    try { work(); } catch (err) { warn(message(err)); }
  }
  function choose(next: SketchTool) {
    if (next === "move" && !picked.length) { warn("Select one or more entities to move."); return; }
    setTool(next);
    setPins([]);
    setPlacing(undefined);
    setChain(undefined);
    if (isDrawing(next)) select([]);
    warn("");
  }
  function revise(delta: number) {
    if (busy) return;
    const next = travel(history, delta);
    setHistory(next);
    request({ sketch: active(next), preserve: true });
    setEditing(undefined);
    select([]);
    choose("select");
  }
  function edit(id: string, transform: (item: Entity) => Entity) {
    attempt(() => change(sketch, { drives: [transform(sketch.entities.find(e => e.id === id)!)] }));
  }
  function remove() {
    if (!picked.length) return;
    if (linkedSelection) {
      warn(`Unlink ${links.get(linkedSelection.id)} in the workspace Parameters panel before removing this geometry.`);
      return;
    }
    const constraints = sketch.constraints.filter(c => !c.refs.some(r => picked.includes(r.entity)));
    const count = sketch.constraints.length - constraints.length;
    if (count && !window.confirm(`Remove the selection and ${count} attached constraints or dimensions?`)) return;
    change({ ...sketch, constraints, entities: sketch.entities.filter(e => !picked.includes(e.id)) },
      { preserve: true }, () => { select([]); choose("select"); });
  }
  function toggleConstruction() {
    if (!picked.length || isDrawing(tool)) { setConstruction(!construction); return; }
    const value = !selected.every(e => e.construction);
    change({ ...sketch, entities: sketch.entities.map(e => picked.includes(e.id) ? { ...e, construction: value } : e) }, { preserve: true });
  }
  function move(delta: XY) {
    attempt(() => {
      if (Math.hypot(...delta) <= EPS) throw Error("Specify a non-zero displacement.");
      change(sketch, { drives: selected.map(e => translate(e, delta)), rigid: true }, () => choose("select"));
    });
  }
  function create(mode: DrawTool, points: XY[]) {
    attempt(() => {
      const entities = draw(mode, points, construction, () => crypto.randomUUID());
      const rules = auto ? automatic(mode, entities, points[0], chain) : [];
      change({ ...sketch, entities: [...sketch.entities, ...entities], constraints: [...sketch.constraints, ...rules] },
        { preserve: true }, () => {
          setPins(mode === "polyline" ? [points[1]] : []);
          setChain(mode === "polyline" ? entities[0] : undefined);
        });
    });
  }
  function selectItem(hit?: string, extend = false) {
    setPlacing(undefined);
    if (!hit) select([]);
    else if (!(multi || extend)) select([hit]);
    else select(picked.includes(hit) ? picked.filter(id => id !== hit) : [...picked, hit]);
    warn("");
  }
  function applyRule(rule: Constraint, label?: XY) {
    if (links.has(rule.id) && !label) return;
    const constraints = sketch.constraints.some(c => c.id === rule.id)
      ? sketch.constraints.map(c => c.id !== rule.id ? c : label && "value" in c ? { ...c, label } : rule)
      : [...sketch.constraints, rule];
    change({ ...sketch, constraints }, { preserve: !!label || ("value" in rule && rule.value === null) },
      () => { setEditing(undefined); setPlacing(undefined); if (tool === "dimension") choose("select"); });
  }
  function removeRule(id: string) {
    if (links.has(id)) return;
    change({ ...sketch, constraints: sketch.constraints.filter(c => c.id !== id) }, { preserve: true });
  }
  function highlight(c: Constraint) {
    choose("select");
    select([...new Set(c.refs.map(r => r.entity))]);
  }
  function place(point: XY, hit?: string, extend = false) {
    if (placing) applyRule({ ...placing, label: point });
    else if (tool === "select" || tool === "dimension") selectItem(hit, extend);
    else if (tool === "move") {
      if (pins.length) move(subtract(point, pins[0]));
      else setPins([point]);
    } else if (isDrawing(tool)) {
      if (tool === "arc" && pins.length === 1 && distance(pins[0], point) <= EPS) {
        warn("Choose a distinct point on the arc."); return;
      }
      const next = [...pins, point];
      if (next.length === anchors(tool)) create(tool, next);
      else { setPins(next); warn(""); }
    }
  }
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if ((event.target as Element)?.closest("dialog")) return;
      if (busy) {
        if (event.key === "Escape") solver.cancel();
        return;
      }
      if (editing) return;
      if (event.key === "Escape") {
        if (pins.length) { setPins([]); setChain(undefined); warn(""); }
        else { choose("select"); select([]); }
        if (event.target instanceof HTMLInputElement) event.target.blur();
        return;
      }
      if ((event.target as Element)?.closest("input,select,textarea")) return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (key === "z" || key === "y") {
          event.preventDefault();
          revise(key === "y" || event.shiftKey ? 1 : -1);
        }
      } else if (key === "delete" || key === "backspace") {
        event.preventDefault(); remove();
      } else if (key === "g") setGrid(!grid);
      else if (key === "x") toggleConstruction();
      else if (Object.hasOwn(shortcuts, key)) choose(shortcuts[key as keyof typeof shortcuts]);
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  return {
    sketch, history, report: latest?.report ?? (error ? null : undefined), analysis: latest?.analysis, tool, pins, picked, selected, targets, multi, setMulti, choose, revise, remove,
    busy, auto, setAuto, symbols, setSymbols, dimensions, setDimensions, placing, setPlacing, editing, setEditing,
    applyRule, removeRule, links, linkedSelection, highlight, implicated: solver.implicated,
    error, warn, grid, setGrid, snapping, setSnapping, gridSnap, setGridSnap, construction, toggleConstruction,
    setOffset: (offset: number) => {
      if (sketch.plane !== "UV" && sketch.plane !== "Datum") attempt(() => change({ ...sketch, offset }, { preserve: true }));
    },
    place, selectItem, create, edit, move, rename: (name: string) => attempt(() => change({ ...sketch, name }, { preserve: true })),
  };
}
