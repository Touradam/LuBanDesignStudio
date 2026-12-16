import { profiles } from "./profiles";
import type { Entity } from "./sketch";

self.onmessage = ({ data }: MessageEvent<{ token: number; entities: Entity[] }>) => {
  self.postMessage({ token: data.token, report: profiles(data.entities) });
};
