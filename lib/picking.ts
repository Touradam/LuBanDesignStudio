import { Matrix4, Raycaster, Vector2, Vector3, type Camera, type Mesh } from "three";
import type { SceneData } from "./geometry";
import { triangleFace, type Element } from "./topology";

export type Pick = { body: string; element: Element };
export type Mode = "body" | Element["kind"];
export const samePick = (a?: Pick, b?: Pick) => a?.body === b?.body && a?.element === b?.element;

// CSS pixels, not drawing units or device pixels. Occlusion is checked at
// the closest projected candidate, not at an offset click outside a silhouette.
export function pick(mode: Element["kind"], camera: Camera, bodies: Mesh[], scene: SceneData,
  x: number, y: number, width: number, height: number, tolerance: number): Pick | undefined {
  const ray = new Raycaster(), ndc = new Vector2();
  const cast = (u: number, v: number) => {
    ray.setFromCamera(ndc.set(2 * u / width - 1, 1 - 2 * v / height), camera);
    return ray.intersectObjects(bodies, false)[0];
  };
  if (mode === "face") {
    const hit = cast(x, y);
    if (!hit || hit.faceIndex == null) return;
    const body: string = hit.object.userData.body;
    const element = triangleFace(scene.get(body)!.topology, hit.faceIndex);
    if (element) return { body, element };
    return;
  }
  const candidates: (Pick & { x: number; y: number; z: number; distance: number })[] = [];
  const matrix = new Matrix4(), a = new Vector3(), b = new Vector3();
  function screen(v: Vector3) {
    v.applyMatrix4(matrix);
    v.set((v.x + 1) * width / 2, (1 - v.y) * height / 2, v.z);
  }
  for (const mesh of bodies) {
    const body: string = mesh.userData.body;
    const t = scene.get(body)!.topology;
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    function consider(element: Element, u: number, v: number, z: number) {
      if (z < -1 || z > 1) return;
      const distance = (u - x) ** 2 + (v - y) ** 2;
      if (distance <= tolerance ** 2) candidates.push({ body, element, x: u, y: v, z, distance });
    }
    if (mode === "vertex") {
      for (const v of t.vertex) {
        screen(a.fromArray(v.point));
        consider(v, a.x, a.y, a.z);
      }
    } else for (const e of t.edge) {
      if (e.degenerate || e.seam) continue;
      screen(a.fromArray(t.lines, e.offset));
      for (let i = e.offset + 3; i < e.offset + e.count; i += 3) {
        screen(b.fromArray(t.lines, i));
        const dx = b.x - a.x, dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        if (l2 > 1e-8) {
          const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
          consider(e, a.x + dx * f, a.y + dy * f, a.z + (b.z - a.z) * f);
        }
        a.copy(b);
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.z - b.z || a.element.id - b.element.id);
  for (const c of candidates) {
    const hit = cast(c.x, c.y);
    const target = a.set(ndc.x, ndc.y, c.z).unproject(camera);
    const epsilon = Math.max(1e-6, 2e-7 * target.length());
    if (!hit || hit.distance + epsilon >= target.distanceTo(ray.ray.origin))
      return { body: c.body, element: c.element };
  }
}
