import { settle, type Candidate } from "./sketch-transaction";
import { solve, SolveError } from "./solver";
import { message } from "./model";

self.onmessage = ({ data }: MessageEvent<{ token: number; candidate: Candidate; preview?: boolean }>) => {
  const { token, candidate, preview } = data;
  try {
    if (preview) {
      const { sketch, drives } = candidate;
      const { entities } = solve(sketch.entities, sketch.constraints, drives, true);
      self.postMessage({ token, entities });
    } else self.postMessage({ token, result: settle(candidate) });
  } catch (err) {
    self.postMessage({ token, error: message(err), implicated: err instanceof SolveError ? err.implicated : [] });
  }
};
