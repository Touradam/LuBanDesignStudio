import assert from "node:assert/strict";
import type { Document } from "../lib/model";

// Remove only the v9 project field. Feature-level parameters are real CAD data.
export function legacyDocument(doc: Document, version: 2 | 3 | 4 | 5 | 6 | 7 | 8) {
  return { ...doc, format: `luban/${version}`, revisions: doc.revisions.map(({ label, project }) => {
    const { parameters, ...original } = project;
    assert.deepEqual(parameters, []);
    return { label, project: original };
  }) };
}
