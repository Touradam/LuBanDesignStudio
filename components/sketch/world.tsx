import { memo, useLayoutEffect, useMemo } from "react";
import { applyProps, Canvas, useThree } from "@react-three/fiber";
import { OrthographicCamera, MathUtils } from "three";
import { samples } from "../../lib/drawing";
import { frameOf, world, type Basis, type Sketch, type XY } from "../../lib/sketch";
import type { Editor } from "../use-editor";
import { displayed } from "../../lib/features";

// Batch display segments per sketch. Never use these buffers for topology.
export const WorldSketch = memo(function WorldSketch({ sketch, plane }: { sketch: Sketch; plane: Basis }) {
  const batches = useMemo(() => {
    const edges: number[] = [], guides: number[] = [], points: number[] = [], distances: number[] = [];
    for (const e of sketch.entities) {
      if (e.kind === "point") { points.push(...world(plane, e.at)); continue; }
      const path = samples(e);
      let length = 0;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        (e.construction ? guides : edges).push(...world(plane, a), ...world(plane, b));
        if (e.construction) {
          distances.push(length);
          length += Math.hypot(b[0] - a[0], b[1] - a[1]);
          distances.push(length);
        }
      }
    }
    return [edges, guides, points, distances].map(data => new Float32Array(data));
  }, [sketch, plane]);
  const [edges, guides, points, distances] = batches;
  return <group>
    {!!edges.length && <lineSegments renderOrder={10}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[edges, 3]} /></bufferGeometry>
      <lineBasicMaterial color="#0064dc" depthTest={false} depthWrite={false} transparent toneMapped={false} />
    </lineSegments>}
    {!!guides.length && <lineSegments renderOrder={11}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[guides, 3]} />
        <bufferAttribute attach="attributes-lineDistance" args={[distances, 1]} />
      </bufferGeometry>
      <lineDashedMaterial color="#8557c8" depthTest={false} depthWrite={false} transparent toneMapped={false} />
    </lineSegments>}
    {!!points.length && <points renderOrder={12}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[points, 3]} /></bufferGeometry>
      <pointsMaterial size={6} sizeAttenuation={false} color="#0064dc" depthTest={false} depthWrite={false} transparent toneMapped={false} />
    </points>}
  </group>;
});

type Projection = { plane: Basis; center: XY; zoom: number };
function Align({ plane, center, zoom }: Projection) {
  const { camera, invalidate, size } = useThree();
  useLayoutEffect(() => {
    if (!(camera instanceof OrthographicCamera)) return;
    camera.position.set(...world(plane, center, 180000));
    camera.up.set(...frameOf(plane).v);
    camera.lookAt(...world(plane, center));
    applyProps(camera, { zoom });
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, center, plane, zoom, invalidate, size]);
  return null;
}

export const ProjectionLayer = memo(function ProjectionLayer({ editor, parent, ...projection }: Projection & { editor: Editor; parent?: string }) {
  return <div className="projection" aria-hidden>
    <Canvas orthographic frameloop="demand" camera={{ near: 0.1, far: 400000 }} gl={{ alpha: true }}>
      <Align {...projection} />
      <hemisphereLight intensity={2.1} />
      <directionalLight intensity={1.7} position={[2, -4, 5]} />
      {editor.project.parts.map(p => {
        const solid = editor.scene.get(p.id);
        if (!displayed(editor.project.features, p) || !solid) return null;
        return <mesh key={p.id} position={p.position}
          rotation={[MathUtils.degToRad(p.rotation[0]), MathUtils.degToRad(p.rotation[1]), MathUtils.degToRad(p.rotation[2])]}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[solid.positions, 3]} />
            <bufferAttribute attach="attributes-normal" args={[solid.normals, 3]} />
            <bufferAttribute attach="index" args={[solid.indices, 1]} />
          </bufferGeometry>
          <meshStandardMaterial color={p.id === parent ? "#39798c" : "#728599"} />
        </mesh>;
      })}
    </Canvas>
  </div>;
});
