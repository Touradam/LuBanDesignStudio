import { useEffect, useRef, useState } from "react";
import { execute, parseShortcut } from "../lib/commands";
import { Geometry, type SceneData } from "../lib/geometry";
import {
  commit, current, decode, dimensions, encode, jump, maxBytes, message, primitives,
  replace, storageKey, zero, type Document, type Part, type Project, type Shape,
} from "../lib/model";
import { blank, sample } from "../lib/sample";

type State = { doc: Document; scene: SceneData };
export type Tool = "select" | "translate" | "rotate";
export type Editor = ReturnType<typeof useEditor>;
const initial = sample();

export function useEditor() {
  const geometry = useRef<Geometry | null>(null);
  const locked = useRef(false);
  const [state, setState] = useState<State>({ doc: initial, scene: new Map() });
  const [preview, setPreview] = useState<State>();
  const [selected, setSelected] = useState("lid");
  const [isolated, isolate] = useState(false);
  const [tool, setTool] = useState<Tool>("select");
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [frame, setFrame] = useState(0);
  const [units, setUnits] = useState<"mm" | "in">("mm");
  const [snap, setSnap] = useState(false);
  const factor = units === "mm" ? 1 : 25.4;
  const display = preview ?? state;
  const project = current(display.doc);
  const part = project.parts.find(p => p.id === selected);

  function save(doc: Document) {
    try {
      localStorage.setItem(storageKey, encode(doc));
      setSaved(true);
    } catch {
      setSaved(false);
      setError("Local save unavailable. Download a .luban backup before leaving.");
    }
  }
  useEffect(() => {
    const engine = geometry.current = new Geometry();
    let active = true;
    async function load() {
      let doc = initial;
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(storageKey);
        if (raw) doc = decode(raw);
      } catch {
        setError("Local document unavailable or invalid. Showing the sample. Editing will replace the local save.");
      }
      try {
        const scene = await engine.build(current(doc));
        if (!active) return;
        setState({ doc, scene });
        setSelected(current(doc).parts.find(p => p.id === "lid")?.id ?? current(doc).parts[0]?.id ?? "");
        setSaved(Boolean(raw && doc !== initial));
        setFrame(f => f + 1);
      } catch (err) {
        if (active) {
          setState({ doc, scene: new Map() });
          setError(`CAD startup failed: ${message(err)}. Use a recent browser or reload.`);
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    void load();
    return () => { active = false; engine.dispose(); };
  }, []);

  function select(id: string) {
    if (preview || locked.current) return;
    setSelected(id);
    if (!id) { isolate(false); setTool("select"); }
  }
  function apply(next: State) {
    setState(next);
    setPreview(undefined);
    save(next.doc);
  }
  async function transact(make: () => Document, options: { id?: string; fit?: boolean; propose?: boolean } = {}) {
    if (locked.current || busy || preview || !geometry.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const doc = make();
      encode(doc);
      const scene = await geometry.current.build(current(doc));
      if (options.propose) {
        setPreview({ doc, scene });
        setTool("select");
      } else {
        apply({ doc, scene });
        const nextId = options.id ?? selected;
        const next = current(doc).parts.find(p => p.id === nextId);
        setSelected(next?.id ?? "");
        if (!next?.visible || options.fit) { isolate(false); setTool("select"); }
        if (options.fit) setFrame(f => f + 1);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function update(p: Part, label: string) {
    return transact(() => commit(state.doc, label, replace(project, p)));
  }
  function add(kind: Shape["kind"], source?: Part) {
    const id = crypto.randomUUID();
    const shape = source?.shape ?? primitives[kind];
    const [w, , h] = dimensions(shape);
    const top = Math.max(0, ...project.parts.filter(p => p.visible).map(p => p.position[2] + dimensions(p.shape)[2] / 2));
    const item: Part = source
      ? { ...source, id, visible: true, name: `${source.name.slice(0, 59)} copy`,
          position: [source.position[0] + w + 5, source.position[1], source.position[2]] }
      : { id, name: `${kind} ${project.parts.length + 1}`, group: "Bodies", visible: true,
          position: [0, 0, top + h / 2], rotation: zero, shape, material: "Aluminum" };
    return transact(() => commit(state.doc, source ? "Duplicate" : `Add ${kind}`, {
      ...project, parts: [...project.parts, item],
    }), { id, fit: true });
  }
  function archive(p: Part) {
    // Non-destructive, including after the undo history rolls over.
    return update({ ...p, group: "Archive", visible: false }, "Archive");
  }
  function propose(text: string) {
    return transact(() => {
      if (!part) throw Error("Select a body first.");
      const next = execute(part, parseShortcut(text));
      if (JSON.stringify(next) === JSON.stringify(part)) throw Error("This body already has those settings.");
      return commit(state.doc, text.trim().slice(0, 64), replace(project, next));
    }, { propose: true });
  }
  function download() {
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([encode(state.doc)], { type: "application/json" }));
      link.download = `${current(state.doc).name.replace(/[^\p{L}\p{N} _-]/gu, "_")}.luban`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (err) { setError(message(err)); }
  }
  function open(doc: Document) {
    if (!window.confirm("Replace this browser’s current project? Download a .luban backup first if you want to keep it.")) return;
    return transact(() => doc, { id: current(doc).parts[0]?.id, fit: true });
  }
  async function importFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".luban") || file.size > maxBytes)
      return setError("Choose a .luban project up to 2 MB.");
    try { await open(decode(await file.text())); }
    catch (err) { setError(`Cannot open project: ${message(err)}`); }
  }

  return {
    project, doc: state.doc, scene: display.scene, part, busy, saved, frame, error, setError,
    select, isolated, isolate, tool, setTool, snap, setSnap, units, setUnits, factor,
    preview, propose, approve: () => preview && apply(preview), cancel: () => setPreview(undefined),
    add, archive, update, download, importFile, save: () => save(state.doc),
    reset: (example: boolean) => open(example ? sample() : blank()),
    go: (index: number) => transact(() => jump(state.doc, index), { fit: true }),
    edit: (next: Project, label: string) => transact(() => commit(state.doc, label, next)),
    fit: () => setFrame(f => f + 1),
  };
}
