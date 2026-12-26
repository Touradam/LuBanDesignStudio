import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { applyProps, Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, Edges } from "@react-three/drei";
import { Vector3 } from "three";
import { Geometry } from "../../lib/geometry";
import type { Prism } from "../../lib/extrusion";
import { extent } from "../../lib/extrusion";
import type { Solid } from "../../lib/kernel";
import { message } from "../../lib/model";
import { frameOf, local, world } from "../../lib/sketch";
import { GraphicsBoundary } from "../viewport";

// Serial tail plus a short debounce. A superseded request cannot publish its
// mesh, and an obsolete request still waiting behind the active one is skipped.
export function usePreview(recipe?: Prism) {
  const [engine] = useState(() => new Geometry());
  const tail = useRef(Promise.resolve());
  const [latest, show] = useState<{ recipe: Prism; solid?: Solid; error?: string }>();
  useEffect(() => () => engine.dispose(), [engine]);
  useEffect(() => {
    if (!recipe) return;
    let active = true;
    const timer = window.setTimeout(() => {
      tail.current = tail.current.then(async () => {
        if (!active) return;
        try {
          const solid = await engine.preview(recipe);
          if (active) show({ recipe, solid });
        } catch (err) { if (active) show({ recipe, error: message(err) }); }
      });
    }, 90);
    return () => { active = false; window.clearTimeout(timer); };
  }, [recipe, engine]);
  return latest?.recipe === recipe ? latest : undefined;
}

function Model({ solid, recipe }: { solid: Solid; recipe: Prism }) {
  const { camera, size, invalidate } = useThree();
  const { bounds: b } = solid;
  const center = useMemo(() =>
    new Vector3(b.xmax + b.xmin, b.ymax + b.ymin, b.zmax + b.zmin).multiplyScalar(0.5), [b]);
  const span = Math.hypot(b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin);
  const { plane, parameters } = recipe;
  const { signed } = extent(plane, parameters);
  const [u, v] = local(plane, [center.x, center.y, center.z]);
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
  const both = parameters.mode === "symmetric";
  return <>
    <hemisphereLight intensity={1.65} />
    <directionalLight intensity={2} position={[4, -3, 7]} />
    <directionalLight intensity={1.3} position={[-4, 1, -3]} />
    <mesh key={`${recipe.region.ref}:${parameters.mode}:${signed}`}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[solid.positions, 3]} />
        <bufferAttribute attach="attributes-normal" args={[solid.normals, 3]} />
        <bufferAttribute attach="index" args={[solid.indices, 1]} />
      </bufferGeometry>
      <meshStandardMaterial color="#91aec2" roughness={0.55} metalness={0.18} />
      <Edges threshold={24} color="#2d5068" />
    </mesh>
    {(both ? [1, -1] : [Math.sign(signed)]).map(sign => <arrowHelper key={sign}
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

export function Preview({ solid, recipe }: { solid?: Solid; recipe?: Prism }) {
  return <div className="prism-preview" aria-label="Solid preview">
    <GraphicsBoundary>
      <Canvas frameloop="demand" camera={{ fov: 35, up: [0, 0, 1] }} dpr={[1, 2]}>
        {solid && recipe && <Model solid={solid} recipe={recipe} />}
      </Canvas>
    </GraphicsBoundary>
    <span className="preview-caption">{solid ? "Preview only · Drag to orbit" : "No accepted preview"}</span>
  </div>;
}
