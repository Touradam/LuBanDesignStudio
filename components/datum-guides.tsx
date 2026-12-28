import { Line, ScreenSizer } from "@react-three/drei";
import { DoubleSide, Matrix4, Quaternion, Vector3 } from "three";
import type { Resolved } from "../lib/construction";

// These guides are overlays, never pick targets or depth occluders.
const ignore = () => null;
const overlay = { depthTest: false, depthWrite: false, transparent: true, toneMapped: false };
const outline: [number, number, number][] = [
  [-50, -40, 0], [50, -40, 0], [50, 40, 0], [-50, 40, 0], [-50, -40, 0],
];

export function DatumGuides({ value, active = false }: { value: Resolved; active?: boolean }) {
  const color = active ? "#e55917" : value.kind === "plane" ? "#2076b6" : value.kind === "axis" ? "#007d75" : "#7642b3";
  const origin = value.kind === "plane" ? value.frame.origin : value.point;
  const rotation = new Quaternion();
  if (value.kind === "plane") {
    const { u, v, normal } = value.frame;
    rotation.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...u), new Vector3(...v), new Vector3(...normal)));
  } else if (value.kind === "axis") {
    rotation.setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...value.direction).normalize());
  }
  const axis = value.kind === "axis", tip = axis ? 70 : 26;
  const radius = value.kind === "point" ? 5 : 3;
  return <group position={origin} quaternion={rotation}>
    {value.kind === "plane" && <>
      <mesh raycast={ignore} renderOrder={2}>
        <planeGeometry args={[100, 80]} />
        <meshBasicMaterial {...overlay} color={color} side={DoubleSide} opacity={active ? 0.17 : 0.09} />
      </mesh>
      <Line points={outline} {...overlay} raycast={ignore} renderOrder={3}
        color={color} lineWidth={active ? 2 : 1.4} opacity={active ? 1 : 0.78} />
    </>}
    {value.kind !== "point" && <>
      <Line points={[[0, 0, axis ? -70 : 0], [0, 0, tip - 5]]} {...overlay} raycast={ignore}
        renderOrder={4} lineWidth={active ? 2.5 : 2} color={color} dashed={axis} dashSize={7} gapSize={2} />
      <mesh rotation-x={Math.PI / 2} position-z={tip - 3} renderOrder={5} raycast={ignore}>
        <coneGeometry args={[2.2, 6, 16]} />
        <meshBasicMaterial {...overlay} color={color} />
      </mesh>
    </>}
    <ScreenSizer>
      <mesh renderOrder={6} raycast={ignore}>
        <sphereGeometry args={[radius + 1.5, 16, 12]} />
        <meshBasicMaterial {...overlay} color="white" />
      </mesh>
      <mesh renderOrder={7} raycast={ignore}>
        <sphereGeometry args={[radius, 16, 12]} />
        <meshBasicMaterial {...overlay} color={color} />
      </mesh>
    </ScreenSizer>
  </group>;
}
