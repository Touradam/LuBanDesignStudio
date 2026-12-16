import type { Solid } from "./kernel";
import { current, encode, type Document, type Project, type Shape } from "./model";
import { orderFeatures } from "./features";

export type SceneData = Map<string, Solid>;
export async function regenerate(doc: Document, engine: Pick<Geometry, "build">) {
  const text = encode(doc);
  const scene = await engine.build(current(doc));
  return { doc, scene, text };
}

// One transaction in flight. The editor keeps the previous scene until every
// missing recipe has been successfully evaluated by the same worker.
export class Geometry {
  private cache = new Map<string, Solid>();
  private worker?: Worker;
  private cancel?: (error: Error) => void;

  dispose() {
    this.cancel?.(new Error("Cancelled"));
    this.worker?.terminate();
    this.worker = undefined;
  }

  private async compute(shapes: Shape[]) {
    const worker = this.worker ??= new Worker(new URL("./geometry.worker.ts", import.meta.url), { type: "module" });
    let timer: number | undefined;
    try {
      return await new Promise<Solid[]>((resolve, reject) => {
        this.cancel = reject;
        timer = window.setTimeout(() => reject(Error("Geometry timed out. Try a simpler shape.")), 45000);
        worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.solids);
        worker.onerror = e => reject(Error(e.message || "Unable to load the CAD worker."));
        worker.postMessage(shapes);
      });
    } catch (error) {
      worker.terminate();
      this.worker = undefined;
      throw error;
    } finally {
      clearTimeout(timer);
      this.cancel = undefined;
    }
  }

  async build(project: Project): Promise<SceneData> {
    if (this.cancel) throw Error("An operation is still running.");
    const missing = new Map<string, Shape>();
    const bodies = new Map(project.parts.map(p => [p.id, p]));
    const entries = orderFeatures(project.features).filter(f => f.kind === "body").map(f => {
      const p = bodies.get(f.target);
      if (!p) throw Error(`Missing body: ${f.target}`);
      const key = JSON.stringify(p.shape);
      if (!this.cache.has(key)) missing.set(key, p.shape);
      return { id: p.id, key };
    });
    if (missing.size) {
      const results = await this.compute([...missing.values()]);
      [...missing.keys()].forEach((key, i) => this.cache.set(key, results[i]));
    }
    const scene = new Map(entries.map(({ id, key }) => [id, this.cache.get(key)!]));
    while (this.cache.size > 96) this.cache.delete(this.cache.keys().next().value!);
    return scene;
  }
}
