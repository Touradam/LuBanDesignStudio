import { memo, useEffect, useEffectEvent, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import { Mesh, Vector3 } from "three";
import type { Solid } from "../lib/kernel";
import { pick, type Pick as Hit } from "../lib/picking";
import type { Element } from "../lib/topology";
import type { Editor } from "./use-editor";

type SelectionContext = Pick<Editor, "mode" | "busy" | "preview" | "scene" | "pick">;
export function Picking({ editor, hover }: { editor: SelectionContext; hover: (item?: Hit) => void }) {
  const { camera, scene, gl } = useThree();
  const scan = useEffectEvent((event: PointerEvent, select: boolean) => {
    const { mode } = editor;
    if (mode === "body" || editor.busy || editor.preview) return;
    const bounds = gl.domElement.getBoundingClientRect();
    const meshes: Mesh[] = [];
    scene.traverseVisible(obj => { if (obj instanceof Mesh && obj.userData.body) meshes.push(obj); });
    const hit = pick(mode, camera, meshes, editor.scene, event.clientX - bounds.left, event.clientY - bounds.top,
      bounds.width, bounds.height, event.pointerType === "touch" ? 14 : 8);
    if (select) {
      hover();
      editor.pick(hit, event.shiftKey || event.metaKey || event.ctrlKey);
    } else hover(hit);
  });
  // Hover changes can rerender the tool between pointerdown and pointerup.
  // Keep the active gesture alive while still calling the latest handler.
  const resetHover = useEffectEvent(() => hover());
  useEffect(() => {
    const canvas = gl.domElement;
    let down: PointerEvent | undefined, frame = 0;
    function clear() { cancelAnimationFrame(frame); resetHover(); }
    function start(e: PointerEvent) {
      clear();
      down = e.isPrimary && e.button === 0 ? e : undefined;
    }
    function move(e: PointerEvent) {
      if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) >= 4) down = undefined;
      if (e.buttons || e.pointerType === "touch") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => scan(e, false));
    }
    function finish(e: PointerEvent) {
      if (down?.pointerId === e.pointerId && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 4)
        scan(e, true);
      down = undefined;
    }
    function cancel() { down = undefined; clear(); }
    canvas.addEventListener("pointerdown", start);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", finish);
    canvas.addEventListener("pointercancel", cancel);
    canvas.addEventListener("pointerleave", cancel);
    canvas.addEventListener("wheel", clear);
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", start);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", finish);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("pointerleave", cancel);
      canvas.removeEventListener("wheel", clear);
    };
  }, [gl]);
  return null;
}

// Draw only the face's own triangles, including the exact trim of the
// display mesh. Avoid uploading the entire body again for every selection.
const ignore = () => null;
export const Highlight = memo(function Highlight({ solid, element: e, hover = false, reveal = false }:
  { solid: Solid; element: Element; hover?: boolean; reveal?: boolean }) {
  const color = hover ? "#087fac" : "#ff641e";
  const points = useMemo(() => {
    if (e.kind !== "edge") return [];
    const result: Vector3[] = [];
    for (let i = e.offset; i < e.offset + e.count; i += 3)
      result.push(new Vector3().fromArray(solid.topology.lines, i));
    return result;
  }, [solid, e]);
  const positions = useMemo(() => {
    if (e.kind !== "face") return;
    const result = new Float32Array(e.count * 3);
    for (let i = 0; i < e.count; i++) {
      const p = 3 * solid.indices[e.offset + i];
      for (let j = 0; j < 3; j++) result[3 * i + j] = solid.positions[p + j];
    }
    return result;
  }, [solid, e]);
  if (e.kind === "edge") return <Line points={points} lineWidth={hover ? 3 : 5} color={color}
    depthWrite={false} depthTest={!reveal} renderOrder={5} raycast={ignore} />;
  if (e.kind === "vertex") return <points renderOrder={6} raycast={ignore}>
    <bufferGeometry><bufferAttribute attach="attributes-position" args={[new Float32Array(e.point), 3]} /></bufferGeometry>
    <pointsMaterial color={color} size={hover ? 9 : 13} sizeAttenuation={false} depthWrite={false} />
  </points>;
  return <mesh renderOrder={4} raycast={ignore}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[positions!, 3]} />
    </bufferGeometry>
    <meshBasicMaterial color={color} transparent opacity={hover ? 0.43 : 0.7}
      polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-2} depthWrite={false} />
  </mesh>;
});
