import { useEffect, useMemo, useRef, useState } from "react";
import {
  active, anchors, draw, record, references, translate, travel, type DrawTool, type SketchTool,
} from "../../lib/drawing";
import { message } from "../../lib/model";
import type { ProfileReport } from "../../lib/profiles";
import { distance, EPS, subtract, type Entity, type Sketch, type XY } from "../../lib/sketch";

function useProfiles(entities: Entity[]) {
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const [latest, setLatest] = useState<{ source: Entity[]; report?: ProfileReport }>();
  useEffect(() => {
    const instance = new Worker(new URL("../../lib/profiles.worker.ts", import.meta.url), { type: "module" });
    worker.current = instance;
    return () => instance.terminate();
  }, []);
  useEffect(() => {
    const instance = worker.current!;
    const token = ++sequence.current;
    instance.onmessage = ({ data }) => {
      if (token === data.token) setLatest({ source: entities, report: data.report });
    };
    instance.onerror = () => setLatest({ source: entities });
    instance.postMessage({ token, entities });
  }, [entities]);
  return latest?.source === entities ? latest.report ?? null : undefined;
}

export const shortcuts = {
  v: "select", p: "point", l: "line", w: "polyline", r: "rectangle", b: "center",
  c: "circle", a: "arc", m: "move", h: "pan",
} satisfies Record<string, SketchTool>;
export const isDrawing = (tool: SketchTool): tool is DrawTool =>
  tool !== "select" && tool !== "move" && tool !== "pan";
export type Session = ReturnType<typeof useSketch>;

export function useSketch(original: Sketch) {
  const [history, setHistory] = useState({ steps: [original], index: 0 });
  const sketch = active(history);
  const [tool, setTool] = useState<SketchTool>("select");
  const [picked, select] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);
  const [construction, setConstruction] = useState(false);
  const [grid, setGrid] = useState(true);
  const [snapping, setSnapping] = useState(true);
  const [gridSnap, setGridSnap] = useState(true);
  const [pins, setPins] = useState<XY[]>([]);
  const [error, warn] = useState("");
  const selected = sketch.entities.filter(e => picked.includes(e.id));
  const targets = useMemo(() => references(sketch.entities), [sketch.entities]);
  const report = useProfiles(sketch.entities);

  function change(next: Sketch) {
    setHistory(record(history, next));
    warn("");
  }
  function attempt(work: () => void) {
    try { work(); } catch (err) { warn(message(err)); }
  }
  function choose(next: SketchTool) {
    if (next === "move" && !picked.length) { warn("Select one or more entities to move."); return; }
    setTool(next);
    setPins([]);
    if (isDrawing(next)) select([]);
    warn("");
  }
  function revise(delta: number) {
    setHistory(travel(history, delta));
    select([]);
    choose("select");
  }
  function edit(id: string, transform: (item: Entity) => Entity) {
    attempt(() => change({ ...sketch, entities: sketch.entities.map(e => e.id === id ? transform(e) : e) }));
  }
  function remove() {
    if (!picked.length) return;
    change({ ...sketch, entities: sketch.entities.filter(e => !picked.includes(e.id)) });
    select([]);
    choose("select");
  }
  function toggleConstruction() {
    if (!picked.length || isDrawing(tool)) { setConstruction(!construction); return; }
    const value = !selected.every(e => e.construction);
    change({ ...sketch, entities: sketch.entities.map(e => picked.includes(e.id) ? { ...e, construction: value } : e) });
  }
  function move(delta: XY) {
    attempt(() => {
      if (Math.hypot(...delta) <= EPS) throw Error("Specify a non-zero displacement.");
      change({ ...sketch, entities: sketch.entities.map(e => picked.includes(e.id) ? translate(e, delta) : e) });
      choose("select");
    });
  }
  function create(mode: DrawTool, points: XY[]) {
    attempt(() => {
      const entities = draw(mode, points, construction, () => crypto.randomUUID());
      change({ ...sketch, entities: [...sketch.entities, ...entities] });
      setPins(mode === "polyline" ? [points[1]] : []);
    });
  }
  function selectItem(hit?: string, extend = false) {
    if (!hit) select([]);
    else if (!(multi || extend)) select([hit]);
    else select(picked.includes(hit) ? picked.filter(id => id !== hit) : [...picked, hit]);
    warn("");
  }
  function place(point: XY, hit?: string, extend = false) {
    if (tool === "select") selectItem(hit, extend);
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
      if (event.key === "Escape") {
        if (pins.length) { setPins([]); warn(""); }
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
    sketch, history, report, tool, pins, picked, selected, targets, multi, setMulti, choose, revise, remove,
    error, warn, grid, setGrid, snapping, setSnapping, gridSnap, setGridSnap, construction, toggleConstruction,
    place, selectItem, create, edit, move, rename: (name: string) => attempt(() => change({ ...sketch, name })),
  };
}
