import { createKernel } from "./kernel";
import { message } from "./model";
import type { Job } from "./geometry";
import type { Entity } from "./sketch";
import { regions } from "./regions";

let kernel: ReturnType<typeof createKernel> | undefined;
self.onmessage = async ({ data }: MessageEvent<{ token: number } & ({ jobs: Job[] } | { entities: Entity[] })>) => {
  const { token } = data;
  try {
    if ("entities" in data) {
      self.postMessage({ token, result: regions(data.entities) });
      return;
    }
    const engine = await (kernel ??= createKernel());
    const solids = data.jobs.map(({ recipe, name }) => {
      try { return engine.build(recipe); }
      catch (err) { throw Error(`${name}: ${message(err)} Check profile spacing and dimensions.`); }
    });
    const transfer = solids.flatMap(s => [s.topology.lines.buffer, ...[s, s.delta, s.original, s.toolMesh, s.commonMesh].flatMap(m =>
      m ? [m.positions.buffer, m.normals.buffer, m.indices.buffer] : [])]);
    self.postMessage({ token, result: solids }, { transfer });
  } catch (error) {
    self.postMessage({ token, error: message(error) });
  }
};
