import { useEffect, useRef, useState } from "react";
import { featureId, type ProfileFeature } from "../../lib/features";
import type { Sketch } from "../../lib/sketch";
import { Button } from "../ui/button";
import type { Editor } from "../use-editor";
import { format, holeCount, useRegions } from "./picker";

export function Review({ editor: e, draft, features, close }: {
  editor: Editor; draft: Sketch; features: ProfileFeature[]; close: (finished: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRegions(draft);
  const [choices, choose] = useState(new Map<string, string>());
  const missing = features.filter(f => !result?.items?.some(r => r.ref === f.profile));
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function finish() {
    if (await e.saveSketch(draft, "Reselect profiles", true, choices)) close(true);
  }
  return <dialog ref={dialog} aria-label="Review dependent profiles" onCancel={ev => {
    ev.preventDefault(); if (!e.busy) close(false);
  }}>
    <div className="panel-head">Review dependent profiles</div>
    <div className="section">
      {!result ? "Checking profiles…" : result.error ? <p className="issue">{result.error}</p>
        : !missing.length ? "All selected profiles still match. Check the feature dimensions or repair the sketch."
        : <p>Topology changed. Confirm each replacement and its hole count. This will finish the sketch and rebuild the bodies together.</p>}
      {result?.items && missing.map(f => <label key={featureId(f)} className="block my-3">
        {"name" in f ? f.name : e.project.parts.find(p => p.id === f.output)?.name} · Previously {holeCount(f.profile.split("|").length - 1)}
        <select className="control w-full" aria-label={`Replacement for ${f.target}`} value={choices.get(featureId(f)) ?? ""}
          onChange={ev => { choose(new Map(choices).set(featureId(f), ev.target.value)); e.setError(""); }}>
          <option value="" disabled>Choose replacement</option>
          {result.items!.map((r, i) => <option key={r.ref} value={r.ref}>Region {i + 1} · {holeCount(r.holes.length)} · {format(r.area / e.factor ** 2)} {e.units}² · {r.outer.edges[0].id.slice(0, 6)}</option>)}
        </select>
      </label>)}
      {e.error && <p role="alert" className="issue">{e.error}</p>}
      <div className="flex justify-end gap-2 mt-3">
        <Button disabled={e.busy} onClick={() => close(false)}>Back to sketch</Button>
        <Button disabled={e.busy || !missing.length || choices.size !== missing.length} variant="default" onClick={finish}>
          Confirm and finish
        </Button>
      </div>
    </div>
  </dialog>;
}
