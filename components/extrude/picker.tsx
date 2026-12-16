import { useEffect, useMemo, useState } from "react";
import { Geometry } from "../../lib/geometry";
import { message } from "../../lib/model";
import { samples } from "../../lib/drawing";
import { arc, type Entity, type Sketch } from "../../lib/sketch";
import type { Loop, Region } from "../../lib/regions";

export function useRegions(sketch: Sketch) {
  const [result, show] = useState<{ sketch: Sketch; items?: Region[]; error?: string }>();
  useEffect(() => {
    const engine = new Geometry();
    let active = true;
    engine.analyze(sketch.entities).then(items => {
      if (active) show({ sketch, items });
    }, err => { if (active) show({ sketch, error: message(err) }); });
    return () => { active = false; engine.dispose(); };
  }, [sketch]);
  return result?.sketch === sketch ? result : undefined;
}

function path(e: Entity, first = true): string {
  if (e.kind === "point") return "";
  if (e.kind === "circle") {
    const [x, y] = e.center, r = e.radius;
    return `M${x - r},${y} a${r},${r} 0 1 0 ${2 * r},0 a${r},${r} 0 1 0 ${-2 * r},0`;
  }
  const prefix = first ? `M${e.a}` : "";
  if (e.kind === "line") return `${prefix}L${e.b}`;
  const { radius, sweep } = arc(e.a, e.through, e.b);
  return `${prefix}A${radius},${radius} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${sweep > 0 ? 1 : 0} ${e.b}`;
}
const outline = (loop: Loop) => loop.edges.map((e, i) => path(e, !i)).join(" ") + "Z";
export const holeCount = (n: number) => `${n} hole${n === 1 ? "" : "s"}`;
export const format = (n: number) => n.toLocaleString("en", { maximumSignificantDigits: 9 });

export function Picker({ sketch, items, selected, select, invalid }: {
  sketch: Sketch; items: Region[]; selected?: string; select: (ref: string) => void; invalid: boolean;
}) {
  const [hover, focus] = useState("");
  const box = useMemo(() => {
    let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
    for (const e of sketch.entities) {
      if (e.kind === "point" || e.construction) continue;
      for (const [x, y] of samples(e)) {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.max(top, y); bottom = Math.min(bottom, y);
      }
    }
    if (!Number.isFinite(left)) return "-50 -50 100 100";
    const margin = Math.max(right - left, top - bottom) * 0.16;
    return `${left - margin} ${-top - margin} ${right - left + margin * 2} ${top - bottom + margin * 2}`;
  }, [sketch]);
  const active = items.findIndex(r => r.ref === (hover || selected));
  return <div className="profile-map">
    <svg aria-label={`${sketch.plane} material regions`} viewBox={box}>
      <g transform="scale(1 -1)">
        {items.map((region, i) => <path key={region.ref} role="button" tabIndex={0}
          aria-label={`Pick region ${i + 1}`} aria-pressed={region.ref === selected}
          d={[region.outer, ...region.holes].map(outline).join(" ")} fillRule="evenodd"
          onPointerEnter={() => focus(region.ref)} onPointerLeave={() => focus("")}
          onFocus={() => focus(region.ref)} onBlur={() => focus("")}
          onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") select(region.ref); }}
          onClick={() => select(region.ref)}>
          <title>Region {i + 1} · {holeCount(region.holes.length)}</title>
        </path>)}
        {sketch.entities.filter(e => e.construction || invalid).map(e => <path key={e.id}
          d={path(e)} className={e.construction ? "guide" : "fault"} pointerEvents="none" />)}
      </g>
    </svg>
    <span className="preview-caption">{active < 0 ? invalid ? "Invalid boundaries" : "Select a filled region"
      : `${items[active].ref === selected ? "Selected" : "Hover"} · Region ${active + 1} · ${holeCount(items[active].holes.length)}`}</span>
  </div>;
}
