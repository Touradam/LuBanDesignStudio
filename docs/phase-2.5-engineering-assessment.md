# Phase 2.5E: Lu Ban Electronic Enclosure V1

26 December 2026. Local examination against Phase 2.5D `f8c657f`, Node 24, occt-wasm 5.28.0 and Chrome 159. The question was whether an engineer could build, inspect, edit and recover a real two-body product with the existing tools. The desktop workflow succeeded from a blank project. It is possible to preserve valid solids while losing design intent: an upstream change can leave a mismatched lid or a thick floor.

## Reproduce

- `npm test` includes `tests/enclosure.test.ts`. `node --import tsx tests/enclosure.bench.ts` runs the longer stress and timing examination.
- `node --import tsx tests/enclosure.export.ts` builds the native example with the normal solver, profile, document, reference and OCCT adapter APIs. It verifies history and writes `Archive/phase25e-validation/LuBan-Electronic-Enclosure-V1.luban` exclusively, suffixing later exports. No meshes or kernel handles are serialized. No changes to Field Hub.
- Run `npm run build`, then `npm start -- --port 3285`. In a second terminal run `npm run test:browser -- 3285` for the existing suite and `node --import tsx tests/enclosure.browser.ts 3285` for the control-only build and lifecycle. To inspect the exported file instead, set `$env:ENCLOSURE_VIEWS='1'` in PowerShell and append its path to the latter command. Each capture run creates a unique ignored `views-*` directory. The scripts use isolated Chrome contexts, not the user's project storage.

## Model and mathematical acceptance

All dimensions in mm, volumes in mm³. Right-handed centered XY footprint, Z up. ABS base and Graphite lid are visual presets. This is not a validated material, thread, connector, seal, thermal, structural or assembly specification. No fasteners or locating features are implied.

The design used the predicted 18 sketches (10 centered rectangles, 8 circles), 17 face supports, 16 selected edge references, 2 New Body extrusions and 20 modification steps: 4 Joins, 12 Cuts, 3 fillets and 1 chamfer. All sketches have zero remaining degrees of freedom, 126 relationships including 28 driving dimensions. The 43 graph nodes include three origin planes and the sketches. Faces use actual predecessor states. Each circle has its own fixed center, not a cross-sketch concentric constraint.

Acceptance uses OCCT mass properties, precise bounds, analytic surface types, radius, boundaries, centroids and adjacency, not rendered triangles. The existing kernel adapter checks validity and one positive-volume solid per body. Numeric comparison uses max(5e-7 absolute in corresponding units, 1e-9 relative). Results:

- Centered 120 × 80 stock extruded to Z32: 307,200. A 114 × 74 top-face pocket cut inward 29 removes 244,644, leaving 62,556. Measured wall offsets and floor thickness are 3.
- At (−46,−26), (46,−26), (46,26), (−46,26), Ø8 bosses join the floor from Z3 to Z11. Added 512π = 1,608.49544. Four concentric Ø3 blind cuts remove 54π = 169.64600, stopping at Z5 with 2 above the floor.
- On Y = −40 the front generating line gives U=X, V=Z and inward direction +Y. A 10 × 4 cut centered at (0,16) travels 4 but removes only 120. The opening spans Y −40 to −37 and Z14 to Z18; rear area unchanged.
- The R5 exterior removes 32 × 25 × (4 − π) = 686.72588. The R2 interior adds 29 × 4 × (4 − π) = 99.57525. Corner centers coincide at (±55,±35). Four 0.5 equal setbacks expand the upper rims from R1.5 to R2, leaving cylinders below Z10.5. Additional removal is 4π × (1.5 × 0.5² + 0.5³/3) = 5.23599. Final base: **63,282.46282**, 43 faces, 92 edges, 60 vertices.
- The top rim supports an independently dimensioned 120 × 80 New Body, Z32 to Z35, also R5. Six separate Through All cuts at X0 and Y −15, −9, −3, 3, 9, 15 remove 6 × 30 × 2 × 3 = 1,080. Both caps have seven boundaries. Final lid: **27,655.61945**, 34 faces, 96 edges, 64 vertices. With identity placements, the base maximum and lid minimum coincide at Z32. This separating plane excludes positive-volume overlap, not a guarantee of fit.

## Independent changes and recovery

Each test starts from the unchanged baseline. No compensating edits were made.

- **A, width 120 to 140:** outer limits become ±70, cavity stays ±57. X walls become 13, Y walls stay 3. The port, bosses and 120-wide lid stay put. R5 and R2 remain valid, but no longer concentric at the corners. The lid is 10 short on each side.
- **B, height 32 to 42:** blind depth stays 29, so the floor moves to Z13. Boss tops move to Z21, bore bottoms to Z15 and lid to Z42–45. Port remains at Z16. Base volume 159,067.86099. The floor is not thickness-driven.
- **C/D:** changing one boss to Ø10 adds 226.19467. Its hole stays centered because both local centers are fixed at the same coordinates. Changing one bore to Ø3.5 instead removes another 15.51161 including its regenerated R2.25 entry. Other mounts retain their sizes.
- **E:** R6 outside does not change R2 inside or R5 on the lid. Measured arc centers differ by √2; the diagonal wall falls from 3 to 6 − 2 − √2 = **2.58579**.
- **F:** 5 mm lid reaches Z37, all vents remain open, lid volume 46,092.69908. Base unchanged.
- **G:** 28 mm base height destroys the 29 mm pocket floor. Apply identifies the first boss sketch's missing support. Cancel, download and reload preserve the complete accepted document. No partial revision.

## Workflow and persistence

The UI build started with New project. Precision input plus constraints and placed driving dimensions defined each sketch. Top and Front views, face picks, the inspector, extrusion controls, Browse edges, four Shift-selected exposed hole rims, material selection and history editing were exercised without storage injection. No geometry required a fixture-only shortcut. Each repeated region needs a separate operation: four boss Joins, four blind Cuts, six vent sketches and six Through All Cuts. A single finishing feature can handle four corners or four rims. Orbit, pan, zoom, visibility, isolation and measurement were checked separately on the exported document.

Both workflows exercised native download, switching projects, reopening, rejection of an impossible edit, reload, 120 to 140 driving edit, undo/redo, modified download and fresh-context reopen. Downloaded definitions, identifiers, placements, materials, downstream pins and history were compared, and both volumes checked. A truncated file was rejected without replacing the valid project. The existing browser suite separately exercises earlier formats and exact recovery of rejected browser data.

The delivered file uses one revision per solid operation plus the initial state: 23 snapshots, 399,447 bytes. The current snapshot alone needs 38,218 bytes, so 361,229 bytes are history overhead. Remaining budget: 5,600,553 of 6,000,000 bytes. The control-only build saves sketches separately and includes renames and material edits: 1,188,973 bytes with the last 32 snapshots, not the entire undo timeline. The feature graph remains editable even after old snapshots roll off. There are 14 spare sketch and 12 spare modification slots. Do not raise limits for this product. The history cursor, not file size, is the first constraint encountered.

## Performance and reliability

Local observations, not deadlines. Node OCCT initialization took 76 ms once. With initialized WASM, five fresh-cache medians: full scene 1,203 ms, decode plus historical replay and regeneration 1,795 ms, finished base adapter alone 177 ms. With 20 warm samples, cached scene median 1.37 ms (zero builds); encoding median 11.64 ms. Face supports require intermediate states, so cold scene cost exceeds a single final program.

100 successive distinct exterior radii from 5.01 to 6.00 with rolling history: commit, encode and regeneration median 191 ms, p95 246 ms. Included medians: Boolean replay 80 ms, finishing 34 ms, edge resolution 1.17 ms, topology 10 ms, tessellation 19 ms. All volumes matched the analytic change. Four outside arcs, four cones, the original edge inputs, 17 attachments and unchanged lid volume survived. Five invalid floor removals were rejected. A superseded preview was rejected, the original volume restored exactly, cache peaked at 96 entries, live OCCT shape count returned to zero. This measures adapter handles, not a browser heap leak proof.

Representative Chrome timings include Playwright polling, debounce and scheduling. Startup to workspace about 1.6 to 2.2 s, file input to loaded example 1.6 to 1.85 s, warm UI-built reopen 166 to 180 ms, modified fresh reopen 2.1 to 2.7 s. Face selection through sketch entry about 0.2 to 0.35 s. Boss and hole preview plus Apply about 0.85 to 1.56 s each; four rim picks including view change 315 ms; base rounds and chamfers about 1.5 s per set. Width edit to displayed volume 0.82 to 0.83 s, undo/redo 59 to 80 ms, local save click 17 to 21 ms, download through last byte 95 to 111 ms. Worker transport and final GPU latency were not isolated.

## Findings and release gates

Baseline: 103/103 tests, check, production build and existing Chrome suite (134 s) passed. Final: 115/115 including 12 enclosure tests, check and production build passed. Both checks reported the existing `app/page.tsx` logo `<img>` warning only. On the final local build the full Chrome suite (142 s), separate blank-project workflow (66 s) and exported-file inspection plus recovery (41 s) passed. No test was skipped. Durations include test overhead and some concurrent runs.

- **P0/P1:** none reproduced within this examination. No kernel, reference or schema changes were needed. Passing one product does not guarantee all Boolean histories or near-degenerate configurations.
- **P2 corrected:** the explorer reported two visible bodies with the lid isolated. The browser assertion failed on the original build. The footer now applies the viewport isolation filter and the regression checks one visible on entry and two on exit.
- **P2 outstanding:** Browse edges lists both ends of the four blind holes with identical circumference, and generated role IDs are hard to read. Top view and direct multi-selection made the exposed rims accessible. Show feature names and locations alongside the existing hover highlight. The dark front opening is difficult to distinguish without selecting its face. Improve edge contrast and discovery of orthographic views.
- **P2 outstanding:** teach the difference between a blind depth and remaining stock, and make independent dimensions explicit before upstream edits. Prioritize design-intent and dependency feedback, then reduce repetitive setup for separate regions. Consider cross-sketch parameters and repeated features separately, not as hidden behavior. Profile history replay and storage duplication before raising limits.
- **P3:** long sketch names truncate to indistinguishable prefixes, the body history sits below 18 sketch rows and the tablet title is clipped. Make the hierarchy easier to scan. The dimension controls worked, but initial numeric input alone is not a driving dimension.

Desktop construction was exercised at 1600 × 1000. Tablet-sized 820 × 1024 Chrome loaded and displayed the full enclosure and accepted touch controls; the complete blank-to-finished sequence was desktop only. No physical tablet, other browser engine, native OS picker, production deployment or human usability study was tested.

The bounded graph is adequate for this case. Recommend a consolidated Phase 2.5 release candidate and supervised external pilot with downloaded backups. Before broad release, validate on physical touch hardware and other browsers, observe independent designers and test larger histories. Phase 2.6 planning can use this model as a regression gate. Do not treat this examination as production or manufacturing sign-off.
