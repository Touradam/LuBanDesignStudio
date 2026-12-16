# Lu Ban Studio | Engineering plan

## Baseline and scope

The original checkout contained only the supplied `design-studio.md`. Its references to `index.html`, `js/design-studio.js`, `css/dashboard.css`, `LuBan.studio`, consultation, BOM and feasibility services are descriptions, not available dependencies. The standalone App Router entry can later mount at `/studio/[projectId]`. The demo, BOM and quotations do not read this application.

First release: single-user, local documents. Prove a complete edit, regenerate, inspect, undo and reopen loop on real solids. No public project endpoint, cloud save, certification or asynchronous AI writes.

## Geometry decision

Use [Open CASCADE Technology](https://dev.opencascade.org/license) through [occt-wasm](https://www.npmjs.com/package/occt-wasm) 5.28.0. It exposes typed shape handles, B-rep booleans, validity, mass properties and tessellation, plus a path to STEP and shape evolution. Compared with [OpenCascade.js](https://www.npmjs.com/package/opencascade.js) and [replicad-opencascadejs](https://www.npmjs.com/package/replicad-opencascadejs), this wrapper provides a smaller documented compressed payload and direct typed operations without maintaining our own Embind build. Both alternatives also bundle LGPL code. Re-evaluate a native OCCT service for large assemblies, unsupported WebAssembly engines or IGES (not linked in this build). Three.js and React Three Fiber (MIT) are a renderer and scene binding, not a geometric kernel. Mesh-only CSG would lose analytic surfaces and exact volume.

The wrapper is MIT or Apache-2.0; the binary is LGPL-2.1-only with OCCT-exception-1.0, not MIT. Commercial use is possible subject to compliance. Keep the WASM independently replaceable, publish the license, exception, RapidJSON credits and matching source/build references alongside it. Before public distribution, have counsel confirm corresponding-source availability, notices, replacement/relinking and reverse-engineering rights, including any modified kernel and CDN packaging. Consider commercial terms if those conditions conflict with distribution. Check licenses again on every kernel upgrade.

## Contract and coordinates

- Next.js App Router, TypeScript, React, Tailwind and small shadcn-style controls. One client editor owns the document, not the scene graph. Session selection, camera, tool and inspection state are separate. Immutable, ordered revisions allow atomic undo and redo. A branched edit replaces the redo tail. A bounded session timeline is not a durable audit trail.
- Native versioned JSON stores primitive definitions, stable component IDs, materials, visibility, transforms, sketches, feature inputs and revisions. Millimetres, Z up, right handed, origin at the body centre. Angles are XYZ Euler degrees. Units are display conversions only. Transforms are assembly placements, never mutations of vertices. A scale edit resizes parameters. Reject unknown versions, invalid numbers and excessive payloads before kernel execution.
- A dedicated module worker owns OCCT. Regenerate from canonical parameters, validate topology and positive volume, then return only display buffers and solid properties. Never serialize a shape handle, persist a mesh as source, or use tessellation for measured volume. Release temporary handles even on failure. Cache equivalent recipes; exclude placement and appearance from the mesh key. Reject stale or failed results without promoting a partial revision. Budget latency and memory on tablets. WebGL2 and modern WASM exceptions, SIMD and tail calls are prerequisites.
- No engineering guarantees follow from a valid solid. Interference, fits, minimum wall, load, tolerances, material grade and process constraints require independent checks. Face indices are not stable across regeneration: before face edits, store semantic selectors, track evolution, and fail on ambiguous remaps.

## Phase 2.0: document and regeneration

`lib/model.ts` decodes the declared version, strictly validates every revision, migrates legacy documents in memory, and emits only `luban/2`. A v1 import gets one new project ID, the same revision cursor, labels, part IDs, placements, materials and recipes, empty sketches and source features for every revision. Unrecognized fields or formats fail instead of being stripped. Legacy data is not down-converted. Larger files and quota failures are explicit errors.

`lib/features.ts` gives each source an address within the project: `plane:XY`, `body:<partId>` or `sketch:<sketchId>`. Each Phase 1 part remains a component instance owning one primitive body. Groups are organizational labels, not assembly constraints. A parameter such as `body:base/width` reads the actual recipe field, not a copied value or a formula. A sketch entity is addressed by sketch ID and entity ID. Copies get distinct IDs. Renaming, moving, editing or archiving keeps existing IDs. Multiple bodies per component, shared instances, named expressions and custom planes are not yet modeled.

Each revision contains its own feature list. Input-first depth-first traversal uses declared order to break ties and detects cycles, duplicate or missing nodes, unsupported inputs and sketch-to-plane mismatches. Origin planes and primitive bodies are roots. Sketch features depend on their specific plane. Only implemented kinds are accepted. Adding a consuming feature later requires a versioned schema, typed inputs and output identity, a kernel evaluator and failure tests. There is no arbitrary code execution.

The explorer shows the resulting regeneration order. The timeline instead selects immutable document snapshots. `lib/geometry.ts` validates and serializes a candidate, then evaluates its ordered primitive recipes through the existing cache and OCCT worker. The editor promotes a candidate only after success. Local storage failure is distinct from geometry failure: the accepted state stays downloadable, marked unsaved. Sketch drafting has independent history, does not mutate the project until Finish, and does not serialize preview meshes, inferred references, undo gestures or profile caches.

`lib/persistence.ts` reads the v2 slot first, otherwise the v1 slot. A valid v1 load is copied to v2 after successful regeneration. The old key remains. Rejected bytes can be downloaded from the current recovery session. Before any replacement of invalid v2 data a unique recovery key must be written successfully. Changes from other tabs detected by comparing the original storage string block the save. This is not atomic cross-tab locking. Site-data removal or browser eviction can still remove all local copies.

## Phase 2.1: analytic sketches

The plane frame maps local `(u, v, w)` to world `uU + vV + wN`, with `N = U × V`. XY uses X/Y/+Z, XZ uses X/Z/-Y, YZ uses Y/Z/+X. Inverse coordinates are dot products against the same orthonormal basis. Plane geometry uses `w = 0`. The orthographic solid reference camera uses the same center, zoom and axes as the SVG drawing surface. The 3D viewport batches disposable world-space samples of analytic entities, drawn through solids for visibility. Projected solids are not snap sources.

Points, finite line segments, center/radius circles and three-point arcs are authoritative. Rectangles expand into four independently editable lines. Polylines are successive lines. The arc circumcenter is calculated relative to its first point and signed sweep passes through the middle pick. The inspector edits coordinates, line lengths and circle radii. Snapping first searches exact origin, point, endpoint, midpoint and center references within 9 screen pixels. Adaptive grid and horizontal/vertical inference follow. No persistent constraints or solver are implied.

`lib/profiles.worker.ts` classifies committed draft entities away from the pointer loop. Stale responses are ignored. `lib/profiles.ts` filters points and construction geometry, matches endpoints within 0.000001 mm, checks line/line, line/curve and curve/curve contacts analytically, and walks connected components. Degree-two cycles and isolated circles are closed boundaries. Degree-one chains are open. Branches, interior contacts, overlaps, duplicates and crossings are flagged. Zero-length lines, invalid radii and collinear arcs are rejected at entry. Completeness is not required to save. Results are boundary diagnostics, not OCCT faces, exact-arithmetic proofs or manufacturability guarantees. No nesting classification, hole assignment, intersection splitting or automatic repair. Near-coincident or near-tangent cases at tolerance require review.

The installed occt-wasm 5.28.0 declarations expose `makeLineEdge`, `makeCircleEdge`, `makeArcEdge` and `makeWire`. This release does not create wires or extrusions. Later solid features must build and validate kernel geometry from analytic inputs in the worker, never from drawn paths.

## Verification snapshot

On Node 24, the original 10 tests, TypeScript/ESLint and production build passed before edits. The expanded suite passed 23 tests. Chrome 158 ran `tests/workspace.browser.ts` on the optimized build at 1440 × 900 and touch-emulated 820 × 1024 and 960 × 640, including legacy load, sketch creation on three planes, editing, recovery, a real download and file-input round trip. No physical tablet, non-Chromium browser or live database was tested.

The same six-snapshot starter serialized to 8,727 bytes in v1 and 11,409 bytes in v2. A local loop of 300 validated encode/decode pairs took 96.4 ms before and 146.9 ms after (about 0.32 vs 0.49 ms per pair). The extra feature data and validation have a measurable cost. A 500-line chain averaged 11.35 ms per classification in ten standalone runs, excluding worker messaging. Classification is quadratic, capped at 500 entities per sketch and not performed on cursor movement. These measurements describe local runs, not guaranteed latency.

## Command boundary

Treat all input, including LLM output and native files, as untrusted data. Manual edits and assisted proposals resolve into the same typed document. Initially expose only bounded operations (for example `{"operation":"scale","factor":0.8}`) against a selected component. Bind the target ID and base revision in the host. Reject unknown keys, missing targets, invalid dimensions, unsupported operations and stale approvals. Resolve via an explicit operation registry, rebuild a candidate, show assumptions and before/after values, and require approval to create a single undoable revision. Never evaluate text, accept executable code or expose kernel handles. Local command shortcuts are not an LLM.

For phase 3 route minimal authorized context (requirements, selected references, units, parameters, constraints and recent operations) to server-side OpenAI structured outputs. Revalidate on the server and client. Log proposal, actor, model, validation result and approval against the resulting version; redact sensitive inputs. Do not transmit designs without consent. Recheck ownership and expected revision in the commit transaction. A rejected proposal is not a design edit.

## Hosted data and security (planned)

`prisma/schema.prisma` defines the PostgreSQL target. A Clerk subject maps to a user. Project membership controls owner, editor and viewer access. Store immutable revision manifests in private object storage, with content hash, key, revision number and actor in SQL. Component/feature rows index each version's model, not a second writable geometry source. Store uploaded references, native B-reps and exchange files outside SQL. Update the project revision with compare-and-swap in the same transaction as version creation and audit insertion. Archive, do not hard-delete. Never map browser-supplied paths to storage keys.

Before enabling server routes: verify Clerk session and project membership on every read/write, scope nested resources through project, rate-limit by user and project, enforce payload and compute budgets, scan uploads in quarantine, use short-lived signed URLs, encrypt storage and test denial across projects. No secrets in client bundles. Local browser storage has no user isolation; it is for a trusted device only. Use native backups before clearing site data.

## Release gates

1. Interactive foundation: verify primitive dimensions and exact volumes, invalid inputs and failed regeneration, transforms, picking, projection, camera, undo branching, save and native round trips. Verify keyboard and touch reachability and failure messages.
2. CAD foundation: 2.0 document evolution and 2.1 plane sketches implemented. 2.2 constraints and dimensions requires separate approval. Remaining gates: extrusion and replay, topology selection, general booleans, fillet/chamfer, revolve, integration and performance. Test analytic fixtures, degenerate cases, topology remapping and tolerance regressions.
3. Product Architect: authenticated structured text-to-CAD, context, preview and approval. Test malicious/ambiguous instructions, stale selections, rate limits, access and audit persistence on real PostgreSQL.
4. Professional: assemblies, mates, sections, drawings, dimensions and exchange. Prioritize STEP solid round trips (units, validity, volume, placement), STL/3MF mesh integrity and DXF profiles. Evaluate OBJ/glTF for display, IGES via native service, SVG/PDF drawings separately. No support claims from a kernel API alone.
5. Manufacturing: versioned materials, BOM, process-specific rules, uncertainty and review reports. Compare with engineer-reviewed fixtures before quotations.
6. Collaboration: teams, approvals, sharing and comments, conflict resolution and version comparisons. Test concurrent writers, membership revocation, signed URL expiry and backup restoration.
