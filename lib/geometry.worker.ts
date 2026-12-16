import { createKernel } from "./kernel";
import { message, type Shape } from "./model";

let kernel: ReturnType<typeof createKernel> | undefined;
self.onmessage = async ({ data }: MessageEvent<Shape[]>) => {
  try {
    const engine = await (kernel ??= createKernel());
    const solids = data.map(shape => engine.build(shape));
    const transfer = solids.flatMap(s => [s.positions.buffer, s.normals.buffer, s.indices.buffer]);
    self.postMessage({ solids }, { transfer });
  } catch (error) {
    self.postMessage({ error: message(error) });
  }
};
