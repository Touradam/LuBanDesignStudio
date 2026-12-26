import { Radius, Slice } from "lucide-react";
import type { Finish } from "../../lib/features";
import type { FinishChange } from "../../lib/finish-kernel";

export const finishModes = {
  fillet: { title: "Fillet", label: "Radius", Icon: Radius },
  chamfer: { title: "Chamfer", label: "Distance", Icon: Slice },
};
export type OpenFinish = (operation: Finish["operation"], existing?: Finish) => void;

export function FinishMetrics({ change, units }: { change: FinishChange; units: "mm" | "in" }) {
  const factor = units === "mm" ? 1 : 25.4 ** 3;
  const volume = (v: number) => `${(v / factor).toLocaleString("en", { maximumSignificantDigits: 10 })} ${units}³`;
  const delta = change.after - change.before;
  return <>
    <dl className="combine-volumes">
      <div><dt>Original</dt><dd>{volume(change.before)}</dd></div>
      <div><dt>Change</dt><dd>{delta > 0 ? "+" : ""}{volume(delta)}</dd></div>
      <div><dt>Result</dt><dd>{volume(change.after)}</dd></div>
    </dl>
    <p className="hint">Affected edges: {change.affected} · Surfaces: {[...new Set(change.surfaces)].join(", ")}</p>
  </>;
}
