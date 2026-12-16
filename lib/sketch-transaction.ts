import { checkSolution } from "./equations";
import { profiles } from "./profiles";
import { sketchSchema, type Entity, type Sketch } from "./sketch";
import { solve } from "./solver";

export type Candidate = {
  sketch: Sketch;
  drives?: Entity[];
  rigid?: boolean;
  // Inspections, reference edits and label moves must preserve even sub-tolerance differences.
  preserve?: boolean;
};
export function settle({ sketch, drives, rigid, preserve }: Candidate) {
  const candidate = sketchSchema.parse(sketch);
  const { entities, ...analysis } = solve(candidate.entities, candidate.constraints, drives, rigid);
  if (preserve) checkSolution(candidate.entities, candidate.constraints);
  else candidate.entities = entities;
  return { sketch: candidate, analysis, report: profiles(candidate.entities) };
}
export type Settled = ReturnType<typeof settle>;
