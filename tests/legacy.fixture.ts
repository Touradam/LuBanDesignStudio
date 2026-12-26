import assert from "node:assert/strict";
import type { Document } from "../lib/model";

// Only omit fields absent in this version. Feature parameters are real CAD data.
export function legacyDocument(doc: Document, version: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9) {
  return { ...doc, format: `luban/${version}`, revisions: doc.revisions.map(({ label, project }) => {
    const { bindings, ...unbound } = project;
    assert.deepEqual(bindings, []);
    if (version === 9) return { label, project: unbound };
    const { parameters, ...original } = unbound;
    assert.deepEqual(parameters, []);
    return { label, project: original };
  }) };
}
