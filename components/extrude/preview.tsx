import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { applyProps, Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, Edges, Line } from "@react-three/drei";
import { Vector3 } from "three";
import { Geometry } from "../../lib/geometry";
import type { Prism } from "../../lib/extrusion";
import type { Revolution } from "../../lib/revolve";
import type { Chain } from "../../lib/boolean";
import type { DisplayMesh, Recipe, Solid } from "../../lib/kernel";
import { message } from "../../lib/model";
import { frameOf, local, world } from "../../lib/sketch";
import { GraphicsBoundary } from "../viewport";

// Serial tail plus a short debounce. A superseded request cannot publish its
// mesh, and an obsolete request still waiting behind the active one is skipped.
type Program = Prism | Chain | Revolution;
export function usePreview(recipe?: Recipe, upstream = false) {
  const [engine] = useState(() => new Geometry());
  const tail = useRef(Promise.resolve());
  const [latest, show] = useState<{ recipe: Recipe; solid?: Solid; error?: string }>();
  useEffect(() => () => engine.dispose(), [engine]);
  useEffect(() => {
    if (!recipe) return;
    let active = true;
    const timer = window.setTimeout(() => {
      tail.current = tail.current.then(async () => {
        if (!active) return;
        try {
          const solid = await engine.preview(recipe, upstream);
          if (active) show({ recipe, solid });
        } catch (err) { if (active) show({ recipe, error: message(err) }); }
      });
    }, 90);
    return () => { active = false; window.clearTimeout(timer); };
  }, [recipe, engine, upstream]);
  return latest?.recipe === recipe ? latest : undefined;
}

export function Surface({ data, accent, body }: { data: DisplayMesh; accent?: string; body?: string }) {
  return <mesh userData={{ body }}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[data.positions, 3]} />
      <bufferAttribute attach="attributes-normal" args={[data.normals, 3]} />
      <bufferAttribute attach="index" args={[data.indices, 1]} />
    </bufferGeometry>
    <meshStandardMaterial color={accent ?? "#91aec2"} roughness={0.55} metalness={0.18}
      transparent={!!accent} opacity={accent ? 0.74 : 1} polygonOffset={!!accent} polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    <Edges threshold={24} color={accent ? "#273341" : "#2d5068"} />
  </mesh>;
}
type View = "Changes" | "Original" | "Result";
function Model({ solid, recipe, view }: { solid: Solid; recipe: Program; view: View }) {
  const { camera, size, invalidate } = useThree();
  const { bounds: b } = solid;
  const center = useMemo(() =>
    new Vector3(b.xmax + b.xmin, b.ymax + b.ymin, b.zmax + b.zmin).multiplyScalar(0.5), [b]);
  const span = Math.hypot(b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin);
  const step = recipe.kind === "Chain" ? recipe.steps.at(-1)! : recipe;
  if (!("plane" in step)) throw Error("Select a sketch feature for this preview.");
  const { plane } = step;
  const parameters = "parameters" in step ? step.parameters : undefined;
  const depth = parameters?.mode === "through" ? solid.changes!.at(-1)!.depth : parameters?.depth ?? 0;
  const signed = parameters?.direction === "negative" ? -depth : depth;
  const [u, v] = local(plane, solid.toolCenter ?? [center.x, center.y, center.z]);
  const origin = new Vector3(...world(plane, [u, v]));
  const previous = useRef<Vector3 | null>(null);
  useLayoutEffect(() => {
    const direction = previous.current ? camera.position.clone().sub(previous.current).normalize()
      : new Vector3(0.75, -1, 0.8).normalize();
    previous.current = center;
    camera.position.copy(center).addScaledVector(direction, span * 2.2 * Math.max(1, size.height / size.width));
    applyProps(camera, { near: span * 0.001, far: span * 1000 });
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, center, span, size, invalidate]);
  const both = parameters?.mode === "symmetric";
  const axis = "axis" in step ? step.axis.map(point => new Vector3(...world(plane, point))) : undefined;
  const along = axis && axis[1].clone().sub(axis[0]).normalize();
  const mid = along && axis && axis[0].clone().addScaledVector(along, center.clone().sub(axis[0]).dot(along));
  return <>
    <hemisphereLight intensity={1.65} />
    <directionalLight intensity={2} position={[4, -3, 7]} />
    <directionalLight intensity={1.3} position={[-4, 1, -3]} />
    <Surface key={`${view}:${solid.volume}`} data={view === "Original" && solid.original ? solid.original : solid} />
    {view === "Changes" && solid.delta && "operation" in step &&
      <Surface data={solid.delta} accent={step.operation === "join" ? "#168b5b" : "#dc5429"} />}
    {view === "Changes" && along && mid && <Line
      points={[mid.clone().addScaledVector(along, -span * 0.63), mid.clone().addScaledVector(along, span * 0.63)]}
      color="#ef641b" dashed dashSize={span / 28} gapSize={span / 80} lineWidth={2} depthTest={false} renderOrder={10} />}
    {view === "Changes" && parameters && (both ? [1, -1] : [Math.sign(signed)]).map(sign => <arrowHelper key={sign}
      onUpdate={arrow => {
        for (const child of [arrow.line, arrow.cone]) {
          child.renderOrder = 10;
          if (!Array.isArray(child.material)) child.material.depthTest = false;
        }
      }}
      args={[new Vector3(...frameOf(plane).normal).multiplyScalar(sign), origin,
        Math.abs(signed) / (both ? 2 : 1) + span * 0.14, 0xf46120, span * 0.09, span * 0.055]} />)}
    <OrbitControls makeDefault enableDamping={false} target={center} minDistance={span * 0.02} maxDistance={span * 50} />
  </>;
}

export function Preview({ solid, recipe }: { solid?: Solid; recipe?: Program }) {
  const [view, setView] = useState<View>("Changes");
  const operation = recipe?.kind === "Chain" && recipe.steps.at(-1)?.operation;
  return <div className="prism-preview" aria-label="Solid preview">
    <GraphicsBoundary>
      <Canvas frameloop="demand" camera={{ fov: 35, up: [0, 0, 1] }} dpr={[1, 2]}>
        {solid && recipe && <Model solid={solid} recipe={recipe}
          view={operation ? view : "Changes"} />}
      </Canvas>
    </GraphicsBoundary>
    {operation && <div className="comparison" role="group" aria-label="Preview display">
      {(["Original", "Changes", "Result"] as const).map(v => <button key={v} aria-pressed={v === view}
        onClick={() => setView(v)}>{v}</button>)}
    </div>}
    <span className="preview-caption">{!solid ? "No accepted preview" : operation && view === "Changes"
      ? operation === "join" ? "Added material · Drag to orbit" : "Removed material · Drag to orbit"
      : "Preview only · Drag to orbit"}</span>
  </div>;
}
