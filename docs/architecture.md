# Lu Ban Studio | Engineering plan

## Baseline and scope

This checkout contains only the supplied `design-studio.md`. Its references to `index.html`, `js/design-studio.js`, `css/dashboard.css`, `LuBan.studio`, consultation, BOM and feasibility services are descriptions, not available dependencies. No platform source, credentials, database or repository history is present. Preserve the demo. Build a standalone App Router entry that can later mount at `/studio/[projectId]`. Do not imply that the demo, BOM or quotations read this application.

First release: single-user, local documents. Prove a complete edit, regenerate, inspect, undo and reopen loop on real solids. No public project endpoint, cloud save, certification or asynchronous AI writes.

## Geometry decision

Use [Open CASCADE Technology](https://dev.opencascade.org/license) through [occt-wasm](https://www.npmjs.com/package/occt-wasm) 5.28.0. It exposes typed shape handles, B-rep booleans, validity, mass properties and tessellation, plus a path to STEP and shape evolution. Compared with [OpenCascade.js](https://www.npmjs.com/package/opencascade.js) and [replicad-opencascadejs](https://www.npmjs.com/package/replicad-opencascadejs), this wrapper provides a smaller documented compressed payload and direct typed operations without maintaining our own Embind build. Both alternatives also bundle LGPL code. Re-evaluate a native OCCT service for large assemblies, unsupported WebAssembly engines or IGES (not linked in this build). Three.js and React Three Fiber (MIT) are a renderer and scene binding, not a geometric kernel. Mesh-only CSG would lose analytic surfaces and exact volume.

The wrapper is MIT or Apache-2.0; the binary is LGPL-2.1-only with OCCT-exception-1.0, not MIT. Commercial use is possible subject to compliance. Keep the WASM independently replaceable, publish the license, exception, RapidJSON credits and matching source/build references alongside it. Before public distribution, have counsel confirm corresponding-source availability, notices, replacement/relinking and reverse-engineering rights, including any modified kernel and CDN packaging. Consider commercial terms if those conditions conflict with distribution. Check licenses again on every kernel upgrade.

## Contract and coordinates

- Next.js App Router, TypeScript, React, Tailwind and small shadcn-style controls. One client editor owns the document, not the scene graph. Session selection, camera, tool and inspection state are separate. Immutable, ordered revisions allow atomic undo and redo. A branched edit replaces the redo tail. A bounded session timeline is not a durable audit trail.
- Native versioned JSON stores primitive definitions, stable component IDs, materials, visibility, transforms and revisions. Millimetres, Z up, right handed, origin at the body centre. Angles are XYZ Euler degrees. Units are display conversions only. Transforms are assembly placements, never mutations of vertices. A scale edit resizes parameters. Future constrained sketches and an ordered feature dependency graph will supersede primitive recipes via explicit migrations. Reject unknown versions, invalid numbers and excessive payloads before kernel execution.
- A dedicated module worker owns OCCT. Regenerate from canonical parameters, validate topology and positive volume, then return only display buffers and solid properties. Never serialize a shape handle, persist a mesh as source, or use tessellation for measured volume. Release temporary handles even on failure. Cache equivalent recipes; exclude placement and appearance from the mesh key. Reject stale or failed results without promoting a partial revision. Budget latency and memory on tablets. WebGL2 and modern WASM exceptions, SIMD and tail calls are prerequisites.
- No engineering guarantees follow from a valid solid. Interference, fits, minimum wall, load, tolerances, material grade and process constraints require independent checks. Face indices are not stable across regeneration: before face edits, store semantic selectors, track evolution, and fail on ambiguous remaps.

## Command boundary

Treat all input, including LLM output and native files, as untrusted data. Manual edits and assisted proposals resolve into the same typed document. Initially expose only bounded operations (for example `{"operation":"scale","factor":0.8}`) against a selected component. Bind the target ID and base revision in the host. Reject unknown keys, missing targets, invalid dimensions, unsupported operations and stale approvals. Resolve via an explicit operation registry, rebuild a candidate, show assumptions and before/after values, and require approval to create a single undoable revision. Never evaluate text, accept executable code or expose kernel handles. Local command shortcuts are not an LLM.

For phase 3 route minimal authorized context (requirements, selected references, units, parameters, constraints and recent operations) to server-side OpenAI structured outputs. Revalidate on the server and client. Log proposal, actor, model, validation result and approval against the resulting version; redact sensitive inputs. Do not transmit designs without consent. Recheck ownership and expected revision in the commit transaction. A rejected proposal is not a design edit.

## Hosted data and security (planned)

`prisma/schema.prisma` defines the PostgreSQL target. A Clerk subject maps to a user. Project membership controls owner, editor and viewer access. Store immutable revision manifests in private object storage, with content hash, key, revision number and actor in SQL. Component/feature rows index each version's model, not a second writable geometry source. Store uploaded references, native B-reps and exchange files outside SQL. Update the project revision with compare-and-swap in the same transaction as version creation and audit insertion. Archive, do not hard-delete. Never map browser-supplied paths to storage keys.

Before enabling server routes: verify Clerk session and project membership on every read/write, scope nested resources through project, rate-limit by user and project, enforce payload and compute budgets, scan uploads in quarantine, use short-lived signed URLs, encrypt storage and test denial across projects. No secrets in client bundles. Local browser storage has no user isolation; it is for a trusted device only. Use native backups before clearing site data.

## Release gates

1. Interactive foundation: verify primitive dimensions and exact volumes, invalid inputs and failed regeneration, transforms, picking, projection, camera, undo branching, save and native round trips. Verify keyboard and touch reachability and failure messages.
2. CAD foundation: add plane-bound sketches, constraints and dimensions, extrusion, revolve, general boolean tools, fillet/chamfer, hierarchy and feature replay. Gate on analytic fixtures, degenerate cases, topology remapping and tolerance regressions.
3. Product Architect: authenticated structured text-to-CAD, context, preview and approval. Test malicious/ambiguous instructions, stale selections, rate limits, access and audit persistence on real PostgreSQL.
4. Professional: assemblies, mates, sections, drawings, dimensions and exchange. Prioritize STEP solid round trips (units, validity, volume, placement), STL/3MF mesh integrity and DXF profiles. Evaluate OBJ/glTF for display, IGES via native service, SVG/PDF drawings separately. No support claims from a kernel API alone.
5. Manufacturing: versioned materials, BOM, process-specific rules, uncertainty and review reports. Compare with engineer-reviewed fixtures before quotations.
6. Collaboration: teams, approvals, sharing and comments, conflict resolution and version comparisons. Test concurrent writers, membership revocation, signed URL expiry and backup restoration.
