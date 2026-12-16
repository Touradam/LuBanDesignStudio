import { useEffect, useRef, useState } from "react";
import type { Candidate, Settled } from "../../lib/sketch-transaction";
import type { Constraint } from "../../lib/constraint-schema";
import type { Entity, Sketch, XY } from "../../lib/sketch";
import { translate } from "../../lib/drawing";

function start() {
  return new Worker(new URL("../../lib/profiles.worker.ts", import.meta.url), { type: "module" });
}
export function useSolver() {
  const worker = useRef<Worker | null>(null);
  const seq = useRef(0), timer = useRef<number>(0);
  const [busy, pending] = useState(false);
  const [error, setError] = useState("");
  const [implicated, flag] = useState<Constraint[]>([]);
  const [latest, show] = useState<Settled>();
  function warn(text: string, rules: Constraint[] = []) { setError(text); flag(rules); }
  function stop() {
    ++seq.current;
    window.clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => stop, []);
  function request(candidate: Candidate, accept?: (next: Sketch) => Sketch) {
    const instance = worker.current ??= start();
    const token = ++seq.current;
    window.clearTimeout(timer.current);
    if (accept) pending(true);
    function failed(reason: string, rules?: Constraint[]) {
      if (token !== seq.current) return;
      stop(); pending(false); warn(reason, rules);
    }
    timer.current = window.setTimeout(() => failed("Solve timed out. Simplify the connected group and retry."), 5000);
    instance.onerror = () => failed("Sketch worker unavailable. Retry this edit.");
    instance.onmessage = ({ data }) => {
      if (data.token !== token || token !== seq.current) return;
      window.clearTimeout(timer.current);
      pending(false);
      if (data.error) { warn(data.error, data.implicated); return; }
      const result: Settled = data.result;
      try {
        show({ ...result, sketch: accept ? accept(result.sketch) : candidate.sketch });
        warn("");
      } catch { failed("The result failed validation. Previous geometry retained."); }
    };
    instance.postMessage({ token, candidate });
  }
  return { request, busy, latest, error, warn, implicated, cancel() { stop(); pending(false); } };
}

// One in-flight preview, one replaceable destination. Never queue a pointer trail.
export function useMovement(sketch: Sketch, picked: string[], dx: number, dy: number, enabled: boolean) {
  const channel = useRef<{ send: (p: XY) => void } | null>(null);
  const [preview, show] = useState<{ sketch: Sketch; picked: string[]; delta: XY; items?: Entity[] }>();
  useEffect(() => {
    if (!enabled) return;
    const worker = start();
    let pending: XY | undefined, next: XY | undefined, token = 0, timer = 0;
    const stop = () => {
      window.clearTimeout(timer);
      worker.terminate();
      channel.current = null;
    };
    const fail = () => {
      const delta = next ?? pending;
      if (delta) show({ sketch, picked, delta });
      stop();
    };
    worker.onerror = fail;
    const send = (p: XY) => {
      if (pending) { next = p; return; }
      pending = p;
      timer = window.setTimeout(fail, 5000);
      const drives = sketch.entities.filter(e => picked.includes(e.id)).map(e => translate(e, p));
      worker.postMessage({ token: ++token, preview: true, candidate: { sketch, drives } });
    };
    channel.current = { send };
    worker.onmessage = ({ data }) => {
      if (!pending || token !== data.token) return;
      window.clearTimeout(timer);
      const delta = pending;
      pending = undefined;
      if (next) { const p = next; next = undefined; send(p); return; }
      const items = (data.entities as Entity[] | undefined)?.filter((e, i) =>
        JSON.stringify(e) !== JSON.stringify(sketch.entities[i]));
      show({ sketch, picked, delta, items });
    };
    return stop;
  }, [sketch, picked, enabled]);
  useEffect(() => { if (enabled) channel.current?.send([dx, dy]); }, [sketch, picked, enabled, dx, dy]);
  return enabled && preview?.sketch === sketch && preview.picked === picked &&
    preview.delta[0] === dx && preview.delta[1] === dy ? preview : undefined;
}
