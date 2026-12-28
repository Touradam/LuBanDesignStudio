"use client";

import { Component, useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { applyProps, Canvas, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, Outlines, TransformControls } from "@react-three/drei";
import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { finishes, type Part, type Vector } from "../lib/model";
import { placedBounds } from "../lib/placement";
import { displayed } from "../lib/features";
import type { SceneData } from "../lib/geometry";
import type { Solid } from "../lib/kernel";
import type { Editor } from "./use-editor";
import { WorldSketch } from "./sketch/world";
import { DatumGuides } from "./datum-guides";
import type { Resolved } from "../lib/construction";
import { samples } from "../lib/drawing";
import { world, type Sketch } from "../lib/sketch";
import { Highlight, Picking } from "./selection";
import { samePick, type Pick } from "../lib/picking";

const directions: Record<string, Vector> = {
  Perspective: [0.68, -1, 0.78], Isometric: [1, -1, 1],
  Front: [0, -1, 0], Back: [0, 1, 0], Left: [-1, 0, 0], Right: [1, 0, 0],
  Top: [0, 0, 1], Bottom: [0, 0, -1],
};
export const views = Object.keys(directions);
const radians = (v: Vector) => v.map(T.MathUtils.degToRad) as Vector;
const tuple = (v: number[]) => v.map(n => +n.toFixed(6)) as Vector;

function bounds(parts: Part[], sketches: Sketch[], scene: SceneData, guides:Resolved[]) {
  const box = new T.Box3();
  for (const part of parts) {
    const solid = scene.get(part.id);
    if (solid) box.union(placedBounds(part, solid));
  }
  const point = new T.Vector3();
  for (const g of guides) {
    if (g.kind==="plane") {
      for (const x of [-50,50]) for (const y of [-40,40]) box.expandByPoint(point.set(...world(g.frame,[x,y])));
    } else if (g.kind==="axis") {
      for (const length of [-70,70]) box.expandByPoint(point.set(...g.point).addScaledVector(new T.Vector3(...g.direction),length));
    } else box.expandByPoint(point.set(...g.point));
  }
  for (const sketch of sketches) for (const entity of sketch.entities) {
    for (const p of samples(entity)) box.expandByPoint(point.set(...world(scene.basis(sketch), p)));
  }
  const size = box.getSize(new T.Vector3());
  return { center: box.getCenter(new T.Vector3()), span: size.length() || 160 };
}

function StudioLight() {
  const { scene, gl, invalidate } = useThree();
  useLayoutEffect(() => {
    const generator = new T.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, 0.04);
    applyProps(scene, { environment: target.texture, environmentIntensity: 0.65 });
    invalidate();
    return () => {
      applyProps(scene, { environment: null });
      target.dispose();
      generator.dispose();
      room.dispose();
    };
  }, [scene, gl, invalidate]);
  return <>
    <hemisphereLight args={["#ffffff", "#c5d1e2", 0.68]} />
    <directionalLight position={[-90, -120, 240]} intensity={1.65} castShadow
      shadow-mapSize={[2048, 2048]} shadow-bias={-0.00035} shadow-normalBias={0.18}
      shadow-camera-left={-175} shadow-camera-right={175} shadow-camera-top={175} shadow-camera-bottom={-175} />
    <directionalLight position={[100, 90, 80]} intensity={0.55} />
  </>;
}

function Body({ part, solid, editor, over }: { part: Part; solid: Solid; editor: Editor; over?: Pick }) {
  const [hover, setHover] = useState(false);
  const mesh = useRef<T.Mesh>(null!);
  const selected = editor.part?.id === part.id;
  const bodyMode = editor.mode === "body" && part.group !== "Archive";
  const hot = bodyMode && hover;
  const picked = editor.picks.filter(p => p.body === part.id);
  const geometry = useMemo(() => {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(solid.positions, 3));
    geo.setAttribute("normal", new T.BufferAttribute(solid.normals, 3));
    geo.setIndex(new T.BufferAttribute(solid.indices, 1));
    return geo;
  }, [solid]);
  useLayoutEffect(() => () => geometry.dispose(), [geometry]);
  const metallic = ["Aluminum", "Copper", "Titanium"].includes(part.material);
  function finish() {
    const node = mesh.current;
    const position = tuple(node.position.toArray());
    const rotation = tuple([node.rotation.x, node.rotation.y, node.rotation.z].map(T.MathUtils.radToDeg));
    node.position.set(...part.position);
    node.rotation.set(...radians(part.rotation));
    if (position.some((n, i) => n !== part.position[i]) || rotation.some((n, i) => n !== part.rotation[i]))
      void editor.update({ ...part, position, rotation }, editor.tool === "rotate" ? "Rotate" : "Move");
  }
  return <>
    <mesh ref={mesh} position={part.position} rotation={radians(part.rotation)} geometry={geometry}
      userData={{ body: part.group === "Archive" ? undefined : part.id }}
      castShadow receiveShadow onPointerOver={e => { e.stopPropagation(); setHover(bodyMode); }}
      onPointerOut={() => setHover(false)}
      onClick={e => { e.stopPropagation(); if (bodyMode && e.delta < 4) editor.select(part.id); }}>
      <meshStandardMaterial color={finishes[part.material]} metalness={metallic ? 0.57 : 0.13}
        roughness={metallic ? 0.39 : 0.54} emissive={hot ? "#171006" : "#000000"} />
      {bodyMode && (selected || hot) && <Outlines thickness={selected ? 2 : 1.3} color={selected ? "#ff671d" : "#788596"} />}
      {picked.map(({ element }) => <Highlight key={`${element.kind}:${element.id}`} solid={solid} element={element} />)}
      {over?.body === part.id && !picked.some(p => samePick(p, over)) &&
        <Highlight solid={solid} element={over.element} hover />}
    </mesh>
    {selected && editor.tool !== "select" && !editor.preview &&
      <TransformControls object={mesh} mode={editor.tool} size={0.82} onMouseUp={finish}
        translationSnap={editor.snap ? 1 : null} rotationSnap={editor.snap ? Math.PI / 12 : null} />}
  </>;
}

// Mounted on explicit framing only. Editing a dimension should never reset the orbit.
export type ViewMemory = { view: string; frame: number; position: T.Vector3; target: T.Vector3; zoom: number };
type Bookmark = { memory: RefObject<ViewMemory | null> };
function Rig({ view, parts, sketches, scene, orient, memory, frame, guides }: Bookmark & {
  guides: Resolved[];
  view: string; frame: number; parts: Part[]; sketches: Sketch[]; scene: SceneData; orient: (q: T.Quaternion) => void;
}) {
  const [{ center, span }] = useState(() => bounds(parts, sketches, scene, guides));
  const { camera, size, invalidate } = useThree();
  const orbit = useRef<ComponentRef<typeof OrbitControls>>(null);
  const flat = !["Perspective", "Isometric"].includes(view);
  useLayoutEffect(() => {
    const previous = memory.current;
    const restore = previous?.view === view && previous.frame === frame;
    const controls = orbit.current;
    if (restore) {
      center.copy(previous.target);
      controls?.target.copy(center);
    }
    const direction = new T.Vector3(...directions[view]).normalize();
    const available = Math.min(size.width, size.height < 600 ? size.height * 0.9 : size.height);
    const ratio = size.height / available;
    if (restore) camera.position.copy(previous.position);
    else camera.position.copy(center).addScaledVector(direction, span * 2.08 * ratio);
    if (camera instanceof T.OrthographicCamera)
      applyProps(camera, { zoom: restore ? previous.zoom : available / (span * 1.25) });
    // Keep the lower silhouette clear of the floating toolbar on short screens.
    camera.setViewOffset(size.width, size.height, 0, 31, size.width, size.height);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    orient(camera.quaternion.clone());
    invalidate();
    return () => {
      const target = controls?.target ?? center;
      memory.current = { view, frame, target: target.clone(), position: camera.position.clone(), zoom: camera.zoom };
    };
  }, [camera, center, span, view, size.width, size.height, orient, invalidate, memory, frame]);
  return <OrbitControls ref={orbit} makeDefault target={center} enableDamping={false} enableRotate={!flat}
    minDistance={span * 0.04} maxDistance={span * 50} zoomToCursor
    mouseButtons={{ LEFT: flat ? T.MOUSE.PAN : T.MOUSE.ROTATE, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.PAN }}
    onChange={() => orient(camera.quaternion.clone())} />;
}

function Compass({ rotation, choose }: { rotation: T.Quaternion; choose: (view: string) => void }) {
  const inverse = rotation.clone().invert();
  const vector = (v: Vector) => new T.Vector3(...v).applyQuaternion(inverse);
  return <svg viewBox="-55 -55 110 110" className="compass" aria-label="View cube">
    {views.slice(2).map(face => {
      const n = vector(directions[face]);
      if (n.z < 0.015) return null;
      const up = face === "Top" ? vector([0, 1, 0]) : face === "Bottom" ? vector([0, -1, 0]) : vector([0, 0, 1]);
      const right = up.clone().cross(n);
      return <g key={face} onClick={() => choose(face)}
        transform={`matrix(${right.x} ${-right.y} ${-up.x} ${up.y} ${n.x * 27} ${-n.y * 27})`}>
        <rect x="-27" y="-27" width="54" height="54" fill={face === "Top" ? "#fff" : face === "Right" ? "#d6dce3" : "#edf0f4"}
          stroke="#8b97a5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <text textAnchor="middle" y="3" fontSize="10" fontWeight="600" fill="#485363">{face.toUpperCase()}</text>
      </g>;
    })}
  </svg>;
}

export class GraphicsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p className="canvas-error">Viewport unavailable. Check WebGL 2 and hardware acceleration, then reload. Your project can still be downloaded.</p> : this.props.children;
  }
}

type Props = Bookmark & { editor: Editor; view: string; choose: (view: string) => void; grid: boolean; axes: boolean; guides:boolean };
export default function Viewport({ editor, view, choose, grid, axes, guides, memory }: Props) {
  const [rotation, orient] = useState(() => new T.Quaternion());
  const [hovered, setHover] = useState<Pick>();
  const hover = useCallback((item?: Pick) => setHover(old => samePick(old, item) ? old : item), []);
  const parts = editor.project.parts.filter(p => displayed(editor.project.features, p) && (!editor.isolated || editor.part?.id === p.id));
  const owner = hovered && parts.find(p => p.id === hovered.body);
  const over = owner && hovered && hovered.element.kind === editor.mode &&
    editor.scene.get(owner.id)?.topology[hovered.element.kind][hovered.element.id] === hovered.element ? hovered : undefined;
  const sketches = editor.isolated ? [] : editor.project.sketches.filter(s => s.visible && !s.archived);
  const visible = guides && !editor.isolated ? editor.project.features.flatMap(f=>{
    const value = f.kind==="datum" && f.visible && editor.scene.datums.get(f.target);
    return value ? [{id:f.target,value}] : [];
  }) : [];
  const up: Vector = view === "Top" ? [0, 1, 0] : view === "Bottom" ? [0, -1, 0] : [0, 0, 1];
  const gridRotation: Vector = ["Left", "Right"].includes(view) ? [0, 0, Math.PI / 2]
    : ["Front", "Back"].includes(view) ? [0, 0, 0] : [Math.PI / 2, 0, 0];
  return <GraphicsBoundary>
    <Canvas key={view} orthographic={view !== "Perspective"} shadows="percentage" frameloop="demand" dpr={[1, 2]}
      camera={{ up, fov: 35, near: 0.01, far: 1000000, position: [140, -200, 160] }}
      gl={{ antialias: true, alpha: true, logarithmicDepthBuffer: true }}
      onPointerMissed={() => { if (editor.mode === "body") editor.select(""); }}>
      {editor.mode !== "body" && <Picking editor={editor} hover={hover} />}
      <Rig key={editor.frame} frame={editor.frame} memory={memory} view={view} parts={parts} sketches={sketches} scene={editor.scene} orient={orient} guides={visible.map(g=>g.value)} />
      <StudioLight />
      {grid && <Grid infiniteGrid rotation={gridRotation} cellSize={10} sectionSize={50}
        cellColor="#bcc5ce" sectionColor="#abb7c3" cellThickness={0.55} sectionThickness={0.85}
        fadeDistance={650} fadeStrength={1.4} side={T.DoubleSide} />}
      {axes && <axesHelper args={[115]} />}
      {visible.map(({id,value})=><DatumGuides key={id} value={value} />)}
      {["Perspective", "Isometric"].includes(view) &&
        <mesh receiveShadow position={[0, 0, -0.12]} raycast={() => null}>
          <planeGeometry args={[600, 600]} />
          <shadowMaterial transparent opacity={0.18} depthWrite={false} />
        </mesh>}
      {sketches.map(s => <WorldSketch key={`sketch:${s.id}`} sketch={s} plane={editor.scene.basis(s)} />)}
      {parts.map(p => {
        const solid = editor.scene.get(p.id);
        return solid && <Body key={p.id} part={p} solid={solid} editor={editor} over={over} />;
      })}
    </Canvas>
    <Compass rotation={rotation} choose={choose} />
    <div className="pick-tools" inert={editor.busy || !!editor.preview}>
      <select aria-label="Selection mode" value={editor.mode}
        onChange={event => { hover(); editor.changeMode(event.target.value as Editor["mode"]); event.target.blur(); }}>
        <option value="body">Body · 1</option><option value="face">Face · 2</option>
        <option value="edge">Edge · 3</option><option value="vertex">Vertex · 4</option>
      </select>
      {editor.mode !== "body" && <button aria-pressed={editor.multi}
        title="Toggle multiple selection (Shift or Ctrl)" onClick={() => editor.setMulti(!editor.multi)}>Multi</button>}
    </div>
    {editor.mode !== "body" && <div className="pick-status" role="status">
      {over ? `Hover: ${owner?.name} · ${over.element.kind}` : editor.lost ||
        (editor.picks.length ? `${editor.picks.length} selected · ${editor.part?.name}` : `Pick a ${editor.mode}`)}
    </div>}
  </GraphicsBoundary>;
}
