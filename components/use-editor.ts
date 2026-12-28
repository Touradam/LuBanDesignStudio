import { useEffect, useRef, useState } from "react";
import { execute, parseShortcut } from "../lib/commands";
import { Geometry, regenerate, type SceneData } from "../lib/geometry";
import { ProjectSlot } from "../lib/persistence";
import type { Binding } from "../lib/bindings";
import type { Changes } from "../lib/parameters/edit";
import { formOwner, type RevolveFeature, type Turn } from "../lib/features";
import { bodySteps, displayed, featureId, ownerOf, sourceId, type Combine, type ExtrudeFeature, type Finish, type Modification } from "../lib/features";
import { placedBounds } from "../lib/placement";
import { EvaluatedScene } from "../lib/support";
import { captureReference, resolveReference, type Reference } from "../lib/references";
import { samePick, type Mode, type Pick } from "../lib/picking";
import type { Sketch } from "../lib/sketch";
import {
  commit, commitParameters, current, decode, dimensions, encode, jump, maxBytes, message, primitives,
  addBody, putCombine, putExtrusion, putFinish, putForm, putModification, putRevolve, putSketch, replace, zero, type Document, type Part, type Project,
} from "../lib/model";
import { blank, sample } from "../lib/sample";

type State = { doc: Document; scene: SceneData; text?: string };
export type Tool = "select" | "translate" | "rotate";
export type Editor = ReturnType<typeof useEditor>;
const initial = sample();

function parameterLabel(project: Project, changes: Changes) {
  const id = changes.remove?.[0] ?? changes.edit?.[0]?.id;
  const name = changes.create?.[0]?.name ?? changes.edit?.[0]?.name ?? project.parameters.find(p => p.id === id)?.name;
  const verb = changes.remove?.length ? "Remove" : changes.create?.length ? "Add" : "Edit";
  return `${verb} ${name ?? "parameters"}`.slice(0, 64);
}

function downloadFile(text: string, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = `${name.replace(/[^\p{L}\p{N} _-]/gu, "_")}.luban`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function useEditor() {
  const geometry = useRef<Geometry | null>(null);
  const slot = useRef(new ProjectSlot());
  const [recovery, setRecovery] = useState<string | null>(null);
  const locked = useRef(false);
  const generation = useRef(0);
  const [state, setState] = useState<State>({ doc: initial, scene: new EvaluatedScene() });
  const [preview, setPreview] = useState<State>();
  const [selected, setSelected] = useState("lid");
  const [mode, modeChange] = useState<Mode>("body");
  const [multi, setMulti] = useState(false);
  const [picks, setPicks] = useState<(Pick & { ref?: Reference })[]>([]);
  const [lost, setLost] = useState("");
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

  function save({ doc, text }: State) {
    try {
      slot.current.write(localStorage, text ?? encode(doc));
      setSaved(true);
    } catch (err) {
      setSaved(false);
      setError(`Not saved. Download a .luban backup before leaving. ${message(err)}`);
    }
  }
  useEffect(() => {
    const engine = geometry.current = new Geometry();
    let active = true;
    async function load() {
      const source = slot.current = new ProjectSlot();
      try {
        const doc = source.read(localStorage) ?? initial;
        await engine.verifyHistory(doc);
        if (!active) return;
        const next = await regenerate(doc, engine);
        if (!active) return;
        source.accept();
        setState(next);
        setSelected(current(doc).parts.find(p => p.id === "lid")?.id ?? current(doc).parts[0]?.id ?? "");
        if (source.legacy) save(next);
        else setSaved(doc !== initial);
        setFrame(f => f + 1);
      } catch (err) {
        if (!active) return;
        setRecovery(source.raw);
        setError(`Could not open local project: ${message(err)} Showing the sample. Original data retained.`);
        try {
          const fallback = await regenerate(initial, engine);
          if (active) setState(fallback);
        } catch (failure) {
          if (active) setError(`CAD unavailable: ${message(failure)}. Reload in a recent WebGL 2 browser.`);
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
    setPicks([]); setLost("");
    setSelected(id);
    if (!id) { isolate(false); setTool("select"); }
  }
  function changeMode(value: Mode) {
    modeChange(value); setPicks([]); setLost(""); setTool("select"); setMulti(false);
  }
  function pick(hit?: Pick, extend = false) {
    if (preview || locked.current) return;
    if (!hit) return select("");
    const { body, element } = hit;
    const topology = state.scene.get(body)?.topology;
    if (!topology || topology[element.kind][element.id] !== element) return;
    const item = { body, element, ref: captureReference(project, body, topology, element) };
    const next = !extend && !multi ? [item] : picks.some(p => samePick(p, hit))
      ? picks.filter(p => !samePick(p, hit)) : [...picks, item];
    setPicks(next); setSelected(next.at(-1)?.body ?? body); setLost("");
  }
  function apply(next: State, reset = false) {
    const changed = current(next.doc);
    let reason = "";
    const restored = reset ? [] : picks.flatMap(p => {
      if (!changed.parts.some(b => b.id === p.body && displayed(changed.features, b) && b.group !== "Archive")) return [];
      if (state.scene.get(p.body) === next.scene.get(p.body)) return [p];
      const result = p.ref && resolveReference(p.ref, changed, next.scene);
      if (result?.status === "resolved") return [{ ...p, element: result.element }];
      reason = `Selection ${result?.status ?? "unsupported"} after rebuild. Select again.`;
      return [];
    });
    setLost(reason); setPicks(restored);
    setState(next);
    setPreview(undefined);
    save(next);
  }
  async function transact(make: () => Document, options: { id?: string; fit?: boolean; propose?: boolean; opening?: boolean } = {}) {
    if (locked.current || busy || preview || !geometry.current) return false;
    locked.current = true;
    const request = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const candidate = make();
      if (options.opening) await geometry.current.verifyHistory(candidate);
      const nextState = await regenerate(candidate, geometry.current);
      if (request !== generation.current) return false;
      if (options.propose) {
        setPreview(nextState);
        setTool("select");
      } else {
        apply(nextState, options.opening || (options.id !== undefined && options.id !== selected));
        const nextId = options.id ?? selected;
        const next = current(nextState.doc).parts.find(p => p.id === nextId);
        setSelected(next?.id ?? "");
        if (!next || !displayed(current(nextState.doc).features, next) || options.fit) { isolate(false); setTool("select"); }
        if (options.fit) setFrame(f => f + 1);
      }
      return true;
    } catch (err) {
      if (request === generation.current) setError(message(err));
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function update(p: Part, label: string) {
    return transact(() => commit(state.doc, label, replace(project, p)));
  }
  function add(kind: Part["shape"]["kind"], source?: Part) {
    const id = crypto.randomUUID();
    if (source) return transact(() => {
      if (source.shape.kind === "Instance") throw Error("Edit the parent pattern to add instances.");
      if (bodySteps(project.features, source.id).length)
        throw Error("Duplicating a modified body is not supported. Create a New Body from its sketch.");
      const box = placedBounds(source, state.scene.get(source.id)!);
      const copy: Part = { ...source, id, visible: true, name: `${source.name.slice(0, 59)} copy`,
        position: [source.position[0] + box.max.x - box.min.x + 5, source.position[1], source.position[2]] };
      const owner = ownerOf(project.features, source.id);
      const form = formOwner(project.features,source.id);
      if (form) return commit(state.doc,"Duplicate",putForm(project,
        { ...form, name:copy.name, target:crypto.randomUUID(), output:id },copy));
      if (owner?.kind === "revolve") return commit(state.doc, "Duplicate", putRevolve(project,
        { ...owner, target: crypto.randomUUID(), output: id }, copy,
        project.bindings.find(b => b.target === featureId(owner))?.parameter));
      return commit(state.doc, "Duplicate", owner
        ? putExtrusion(project, { ...owner, target: crypto.randomUUID(), output: id }, copy)
        : addBody(project, copy));
    }, { id, fit: true });
    if (kind === "Extrusion" || kind === "Revolution" || kind === "Instance" || kind === "Form") throw Error("Choose a source feature first.");
    const shape = primitives[kind];
    const [, , h] = dimensions(shape);
    const top = Math.max(0, ...project.parts.filter(p => displayed(project.features, p)).map(p => placedBounds(p, state.scene.get(p.id)!).max.z));
    const item: Part = { id, name: `${kind} ${project.parts.length + 1}`, group: "Bodies", visible: true,
          position: [0, 0, top + h / 2], rotation: zero, shape, material: "Aluminum" };
    return transact(() => commit(state.doc, `Add ${kind}`, addBody(project, item)), { id, fit: true });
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
      downloadFile(state.text ?? encode(state.doc), current(state.doc).name);
    } catch (err) { setError(message(err)); }
  }
  function open(doc: Document) {
    if (!window.confirm("Replace this browser’s current project? Download a .luban backup first if you want to keep it.")) return;
    return transact(() => doc, { id: current(doc).parts[0]?.id, fit: true, opening: true });
  }
  async function importFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".luban") || file.size > maxBytes)
      return setError("Choose a .luban project up to 6 MB.");
    try { await open(decode(await file.text())); }
    catch (err) { setError(`Cannot open project: ${message(err)}`); }
  }

  return {
    project, doc: state.doc, scene: display.scene, part, busy, saved, frame, error, setError,
    select, isolated, isolate: (value: boolean) => {
      if (value) setPicks(items => items.filter(p => p.body === selected));
      isolate(value);
    }, tool, setTool: (value: Tool) => {
      if (value !== "select") changeMode("body");
      setTool(value);
    }, snap, setSnap, units, setUnits, factor,
    mode, changeMode, multi, setMulti, picks: preview ? [] : picks, pick, lost,
    preview, propose, approve: () => preview && apply(preview),
    cancel: () => { generation.current++; setPreview(undefined); },
    previewParameters: (changes: Changes, links: readonly Binding[]) =>
      transact(() => commitParameters(state.doc, parameterLabel(project, changes), changes, links), { propose: true }),
    applyParameters: (changes: Changes, links: readonly Binding[]) =>
      transact(() => commitParameters(state.doc, parameterLabel(project, changes), changes, links)),
    add, archive, update, download, importFile, save: () => save(state),
    recover: recovery === null ? undefined : () => downloadFile(recovery, "Recovered project"),
    saveSketch: (sketch: Sketch, label: string, fit = false, replacements?: Map<string, string>) =>
      transact(() => {
        const features = replacements ? project.features.map(f =>
          "profile" in f && sourceId(f) === sketch.id && replacements.has(featureId(f))
            ? { ...f, profile: replacements.get(featureId(f))! } : f) : project.features;
        return commit(state.doc, label, putSketch({ ...project, features }, sketch));
      }, { fit }),
    revolve: (feature: RevolveFeature | Turn, body?: Part, parameter?: string) =>
      transact(() => commit(state.doc, `Revolve: ${feature.kind === "turn" ? feature.name : body?.name}`.slice(0, 64),
        putRevolve(project, feature, body, parameter)), { id: feature.kind === "turn" ? feature.body : feature.output, fit: true }),
    extrude: (feature: ExtrudeFeature, body: Part) =>
      transact(() => commit(state.doc, ownerOf(project.features, body.id) ? "Edit extrusion" : "Create extrusion",
        putExtrusion(project, feature, body)), { id: body.id, fit: true }),
    modify: (feature: Modification) =>
      transact(() => commit(state.doc, `${feature.operation === "join" ? "Join" : "Cut"}: ${feature.name}`.slice(0, 64),
        putModification(project, feature)), { id: feature.body, fit: true }),
    combine: (feature: Combine) => transact(() => commit(state.doc, `Combine: ${feature.name}`.slice(0, 64),
      putCombine(project, feature)), { id: feature.body, fit: true }),
    finish: (feature: Finish) => transact(() => commit(state.doc, `Finish: ${feature.name}`.slice(0, 64),
      putFinish(project, feature)), { id: feature.body, fit: true }),
    restoreTool: (part: Part) => transact(() => commit(state.doc, "Restore tool", {
      ...replace(project, { ...part, visible: true }),
      features: project.features.map(f => f.kind === "combine" && f.tool === part.id ? { ...f, keepTool: true } : f),
    }), { id: part.id, fit: true }),
    reset: (example: boolean) => open(example ? sample() : blank()),
    go: (index: number) => transact(() => jump(state.doc, index), { fit: true }),
    edit: (next: Project, label: string) => transact(() => commit(state.doc, label, next)),
    applyFeature: (next: Project, label: string, id: string) =>
      transact(() => commit(state.doc, label, next), { id, fit: true }),
    fit: () => setFrame(f => f + 1),
  };
}
