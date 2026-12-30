# Phase 2.6F: integrated mechanical engineering examination

30 December 2026. Local Windows, Node 24, occt-wasm 5.28, Chrome 159.0.8154.113.
Branch `feature/integrated-cad-validation`, baseline `eeead93`, native `luban/15`.

**PASS for entry into stabilization. Not clearance for production, autonomous commands or manufacture.**
The application produced and reopened the three-body product through its real controls. A separate
fully linked model passed independent solid checks under individual, combined and repeated edits.
No P0 or P1 product failure reproduced. The most consequential problem is opening a long history:
the final 32 snapshots took 10.95 s median to validate and reopen versus 0.35 s for the current
solids alone. Improve replay and feedback before raising capacity or adding command generation.

## What was actually built

Local files under `Archive/phase26f/` are intentionally outside Git:

- `LuBan-Industrial-Flanged-Reducer-V1.luban`: authoritative editable benchmark, produced by
  `tests/industrial.fixture.ts` using ordinary model operations and real OCCT predecessor faces.
  Three independent aluminum bodies, 23 feature nodes, eight sketches, 27 parameters, 23 bindings,
  16 revisions. The body IDs are `inlet`, `taper`, `outlet`. No assembly solver or mesh substitution.
- `ui-1798607306541-7048/ui-reducer.luban`: independent desktop build from **New project**.
  `00-blank.png` through `08-reopened.png` record the process, including sketches, the two loft
  previews and isolation. This version has **one** binding, the outlet station to `ReducerLength`.
  It demonstrates nominal authoring, not manual entry of the entire expression graph.
- `views-dK1zTC/`: desktop and tablet `product`, `rejected`, `preview` and `extended` PNGs
  from importing the fully linked benchmark through the file input. Captures show the running app.
  Neither reducer workflow writes application state through browser automation.

### Independent mechanical checks

All coordinates in mm, volumes in mm³. The tests compare numeric OCCT properties, not pixels.
`lib/kernel.ts` checks validity, a single solid per output and positive finite mass volume.
`tests/industrial.verify.ts` checks each body's six bounds, identity placement, exact surface
classes, bore and hole wall areas, circular sections, centroids, adjacency and semantic drill roles.
Its tolerance for numeric comparisons is the larger of 0.000001 and 1e-8 times expected magnitude.

- **Inlet:** 360° XZ annular Revolve about Z, outside Ø100, bore Ø34, Z -10 to 0,
  external 1 mm equal setback chamfer. Bottom-entry Ø6 through, Ø10 × 4 counterbore,
  one Hole and eight positions at radius 35 with 45° pitch. Expected
  `π[(50² - 17²)10 - 8(3²·6 + 5²·4) - (50 - 1/3)]`. Measured **65,434.139**, 29 faces.
  The last term is the revolved triangular chamfer, not a cylindrical approximation.
- **Reducer:** stations Z 0, 60, 120. Ruled outer Loft Ø40/30/20 and subtractive Loft
  Ø34/24/14. Expected `π·120/3 [(400 + 200 + 100) - (289 + 119 + 49)] = 9,720π`.
  Measured **30,536.281**, four conical patches and two annular ends. Each ring at the three
  stations is closed, centered on Z, and adjacent to two faces. The two inner half-frusta
  share the middle ring; their lateral areas match the analytical slants. No internal cap.
  The radial wall is 3, normal wall `3 / sqrt(1 + (10/120)²)` ≈ **2.98964**, not 3.
- **Outlet:** annular extrusion on the outlet plane, Ø76, bore Ø14, Z 120 to 128.
  One top-entry Hole and six positions at radius 25 with 60° pitch, same drill and seat.
  Expected `π[(38² - 7²)8 - 6(3²·4 + 5²·4)]`. Measured **32,496.634**, 22 faces.

Total **128,467.054**. The Z intervals have disjoint interiors; positive-volume overlap is
impossible within measurement tolerance. At Z0 and Z120 the mating planes have opposing
normals and matching concentric bore radii of 17 and 7. The annular contact areas are
111π and 51π; bolt holes clear these rings. This tests geometric incidence and a continuous
passage, not fits, clearances for hardware, loads, flow, pressure rating or certification.

### Design intent and rollback

The independent inputs were `ReducerLength`, `InletDiameter`, `OutletDiameter`,
`RadialWallThickness`, both `Inlet` and `Outlet` versions of `FlangeDiameter`,
`FlangeThickness`, `BoltCircle`, `HoleCount`, plus `HoleDiameter`, `CounterboreDiameter`
and `CounterboreDepth`. Bore diameters subtract twice the radial wall. Middle diameters
average their endpoints. Half-diameters drive the inlet section and bolt placements.
The negative inlet entry follows inlet thickness. `OutletFlangeZ` drives the shared outlet
plane, and the actual midplane depends on both endpoint planes. `MidplaneZ` and
`OverallLength` are reporting expressions, not extra geometric constraints.

Starting independently from nominal, then together, the tests changed length to 180, inlet
and outlet Ø to 50 and 26, wall to 4, counts to 12 and 8, thicknesses to 14 and 10, bolt
circles to 76 and 54. Only input definitions changed. With all edits the middle station
is Z90, bores Ø42 and Ø18, taper volume 24,480π and overall length 204. Geometry, feature
inputs, bindings, IDs and undo/redo agreed. A separate cumulative sequence varied all
15 inputs in ten cycles. Each of 100 edits regenerated and passed the same geometry checks.

Every fifth edit attempted one failure: 32 inlet holes with overlapping seats, outlet bolt
circle Ø74 breaking out, 16 mm radial wall collapsing the passage, a missing midplane parent,
or an indirect parameter cycle. All 20 failed; accepted bytes and cached solid identities
were unchanged. Node checks do not prove autosave behavior: the Chrome import test separately
verified byte-identical browser storage after breakout and preview, exactly one accepted
revision, and undo/redo. The other four failure modes were checked on the model, not each
through the UI. The invalid cases in this examination are not a general interference solver.

## Capability audit

“Verified” means exercised in the stated domain. It does not mean every OCCT option is exposed.

- **Verified: primitives and analytic sketching.** Boxes, cylinders, spheres, bores and slots;
  points, lines, circles, arcs, construction entities, open chains and closed regions with holes.
  See `kernel`, `sketch`, `regions` and `workspace` tests.
- **Verified: geometric constraints, driving dimensions, named parameters and expressions.**
  Solver rank and conflicts, signed distances, diameter and angle relations, unit and cycle
  rejection, stable rename, multi-consumer bindings and recovery. Numeric placement alone
  does not create a driving constraint.
- **Verified: construction planes, axes and points.** Offset, midpoint, incidence, rotation,
  path tangent, intersection, edge and cylinder references and downstream consumers in
  `construction*` and `datum-consumers`. Guides add no solid.
- **Verified: face-supported sketches on supported planar roles.** Offset, inclined and
  perforated faces, placement edits, lost-support rejection and history replay in `attachments`,
  `support` and `face.browser`. Curved support and arbitrary topology remapping are limited.
- **Verified: Extrude and Revolve.** New solids, cuts, joins, partial and complete turns,
  parameter and history edits. Revolve requires a compatible coplanar axis.
- **Verified: Sweep and Loft within accepted profiles.** Straight, curved and tangent paths,
  annular elbow, ruled sections, selected smooth and tilted transitions, reversal and invalid
  correspondence tests. Arbitrary sharp corners or smooth freeform mapping are not established.
- **Limited: Shell.** Exact box and cylinder offsets, multiple removals, linked floor and
  invalid collapse tested. The application restricts walls to planar/cylindrical surfaces;
  do not infer freeform offsets or uniform thickness for the duct from kernel availability.
- **Verified: advanced Hole, Mirror, Linear Pattern and Circular Pattern.** Through, flat blind,
  counterbore, countersink, mirrored tools, rows, angular copies, count edits, failed entries,
  slot preservation and offset axes. Repeating tools is distinct from duplicating target bodies.
- **Verified: Booleans, Fillet and Chamfer.** Union, subtract, intersect and selective constant
  finishes, tangent propagation, retained tools, failures and replay. No claim for arbitrary
  variable radius or asymmetric finishing.
- **Verified: topology inspection. Partially verified: persistent naming.** Mapped faces,
  edges, vertices, adjacency, seam and pole cases, transformed measurements and drill roles.
  Split, conflicting or unsupported descendants are not guaranteed durable references.
  Ambiguity must lead to reselection, not silent reassignment.
- **Verified: undo, redo, native persistence and local recovery** within bounded history.
  Rejected files, older storage slots and exact rejected-byte recovery were exercised.
  **Not implemented:** assembly mates, physical threads, pressure qualification or general
  AI command execution. No examined core capability classified as defective at P0/P1.

## Regression and compatibility

`npm test`: **240 passed, 0 failed, 0 skipped**, up from 223 (15 reducer and two capacity
cases). `npm run check`: TypeScript and ESLint passed with the existing logo `<img>` warning
in `app/page.tsx`. Optimized `npm run build` passed. The interrupted tests were rerun.
Test harness repairs used OCCT's actual disposal protocol and modeled the absence of a v1
project ID. No production source, native schema, limit or existing assertion was changed.

`tests/integrated-compatibility.ts` read 14 original documents, 186 retained revisions,
20 current bodies. Each was cold-replayed, encoded as v15, decoded and replayed with a
fresh cache. It compared definitions, bindings, feature inputs, placements, support pins,
body keys, bounds, volumes, face types/roles, edge and vertex counts and pattern slots.
Older v1 to v7 and v9 inputs used migration fixtures including undo/redo. Real archives
covered v8 and v10 to v15. No source document was rewritten. Current volumes, rounded:

- Electronic Enclosure V1, Parametric Enclosure V2 and Electronic Enclosure V3:
  base 63,282.463 and lid 27,655.619 each. V2 Wide 88,051.580 / 39,293.814,
  Tall 90,821.865 / 36,874.159, Compact 50,820.332 / 21,105.664.
  These agree with the [V1](phase-2.5-engineering-assessment.md) and
  [linked V2](phase-2.5f-enclosure-validation.md) examinations.
- Drive Shaft V1 106,438.192; Mounting Flange V1 87,607.500 and V2 86,155.037;
  Mounting Plate V1 74,538.053; Offset Mounting Plate V1 189,964.248.
- Pipe Elbow V1 44,340.659; Transition Duct V1 50,505.942; Parametric Reducer V1
  87,964.594. For the duct, analytical end areas and Boolean volume balance, not an
  independent closed-form volume or a uniform wall, were verified.

Chrome passed workspace (including selection, face, modifications, combine, finish, solver
responsiveness and recovery), blank and imported enclosure, bindings, parametric enclosure,
revolve, patterns, machining, forms, construction, industrial and industrial-import suites.
The blank 1800 × 1080 reducer workflow fixed the inlet sketch, placed two dimensions to
reach zero DoF, revolved, drilled, patterned and chamfered, authored three planes and both
lofts, extruded the outlet and edited depth 9 to 8. It exercised visibility, isolation,
undo/redo, download, switching projects and reopening. All three displayed volumes matched
before and after within 0.01 mm³. The chamfer used the first of two equivalent OD rims;
volume alone does not identify which rim. The fully linked fixture explicitly pins the bottom.

## Performance and capacity

Local wall times in ms, **median / nearest-rank p95**. Node uses the real adapter in process;
Chrome includes automation, UI scheduling and worker transfer. Runs overlapped other local
QA, so these are observations, not deadlines. In samples of five or ten p95 is the maximum.
Subtimings overlap; do not add percentiles.

- Ten Node samples: WASM initialization 45.05 / 88.38, cold-cache nominal regeneration
  678.21 / 1,493.65, decode plus retained history and active scene 789.33 / 1,880.34,
  chamfer feature edit and regeneration 216.27 / 357.78. Cold geometry excludes WASM init.
- 100 successive edits: resolution, commit and history size check 15.15 / 20.96;
  incremental geometry 347.89 / 556.84; **combined 364.27 / 577.26**. Within rebuilds:
  topology extraction 13.56 / 21.36, tessellation 55.70 / 84.46. Separate serialization
  14.39 / 20.57. Changed four-edge constrained section solve 0.103 / 0.193 and profile
  detection 0.124 / 0.205, not large-sketch estimates.
- Warm identical scene 0.319 / 0.529 with no new kernel jobs. Cached scene undo
  0.142 / 0.240 and redo 0.102 / 0.214 exclude autosave and paint. Mixed changes issued
  210 jobs. Peak solid cache 96 entries; disposal cleared it. Live OCCT shapes returned
  to zero after every iteration. The 96 MiB estimate and 32 profile entries in `geometry.ts`
  are not bounds on total WASM, GPU or browser memory.
- Five cold runs on the final 32-snapshot history: **10,949.60 / 11,263.11** to reopen,
  **351.03 / 357.19** for active solids alone. A separate first stress run under load
  took 18,462 ms to reopen. Validating many distinct older states, not file bytes alone,
  dominates. The 16-revision export occupies 158,876 bytes vs 15,702 for its active
  snapshot alone. The final rolling history used 503,422 bytes.
- Chrome, five new contexts per layout in one browser. Desktop 1600 × 1000:
  navigation to ready 2,215 / 2,688, file input to accepted 917 / 1,003, length preview
  1,419 / 1,454, approve 44.6 / 56.6, undo 58.6 / 69.7, redo 58.9 / 74.1.
  Touch-emulated 820 × 1024: 2,118 / 2,662, 886 / 1,018, 1,363 / 1,412,
  34.1 / 39.6, 45.7 / 46.0, 42.4 / 49.2 respectively. Preview is measured to the
  approval UI, not GPU completion.
- Chrome `usedJSHeapSize` in decimal MB at startup, after import and after redo:
  desktop 17.65 / 18.28, 27.34 / 27.51, 40.52 / 41.84;
  tablet 17.53 / 18.26, 28.96 / 29.80, 27.67 / 28.46. GC was not forced.
  These samples cannot establish a leak or prove its absence.

`tests/capacity.test.ts` regenerated 32 cuts from 32 sketches with 32 retained snapshots
and separately 64 pattern positions including the seed plus 16 other bodies. The 33rd
sketch, 65th position and 81st body were rejected. `combine-history` checks the step
boundary; `model` tests oversized decode and rolling history. The 32-step rule counts
body modifications and copy parents, not every feature node. This product uses six.
There is also a project-wide generated-instance check. The 6,000,000-byte format ceiling
does not guarantee browser storage quota. History rolled first; do not raise limits on
the basis of simple boxes or this product. Near-limit interactive performance, maximum
complexity at all limits simultaneously and full-quota device behavior were not measured.

## Defects and stabilization priorities

- **P0 data loss / P1 incorrect geometry or blocked essential work:** none reproduced
  after correcting the test harness. A failed edit and a failed storage write are different:
  a valid in-memory change may still require a manual download if storage fails.
- **P2, first:** profile and deduplicate repeated history work while preserving every
  validation gate. Expose revision progress, cancel and recovery during long opens.
  Track cold open and edit tails using the same 32-state case; never trust unchecked redo.
- **P2, second:** make the generating operation, direction and station visible in face/edge
  choices. The two Ø100 rims both read 314.1593 mm. Prehighlight with cap and Z position.
  Show the affected bodies and precise failed field before Apply. The breakout alert gave
  useful clearance advice but exposed `outletSeed` and no allowable radius.
- **P2, third:** reduce repeated authoring and linking. Through reopen the blank script counted
  103 clicks, 69 fills and 31 selects, excluding keyboard presses, dialogs and file picker.
  These are scripted actions, not a minimum. Six similar sketches and repeated section
  ordering dominate setup. Distinguish numeric literals from drivers and keep dependency
  and search results visible beside the preview. Camera fit, isometric, home, hide and
  isolation worked; inspection precision was adequate for these comparisons.
- **P3:** truncated sketch/plane names and raw profile IDs impair scanning. On the tablet
  the last modeling tool is partly outside the horizontal strip and the title is elided.
  Improve overflow cues and names without enlarging the toolbar. Verify on real touch
  hardware and other browser engines. No human study, native OS picker automation,
  physical tablet, production deployment or full blank-to-linked tablet build was tested.

## Structured-command readiness

The CAD core is reusable; the application is **not ready for autonomous model changes**.
`lib/model.ts` provides typed `put*` operations, bounded snapshots and native validation.
`lib/features.ts` checks ordered predecessors. `lib/parameters/graph.ts` exposes stable IDs,
dependencies, affected parameters and dimensional resolution. `lib/geometry.ts` evaluates
numeric jobs, checks generations and replays history. `lib/references.ts` and provenance
separate persistent roles from transient mesh indices. `lib/persistence.ts` checks the last
read slot and protects rejected bytes. These are useful components, not a command service.

`lib/commands.ts` accepts five strict local shortcuts for scale, material, slots, fillet
and bore. It is not a general CAD language. `components/use-editor.ts` still owns locking,
selection, proposal, approval, regeneration, promotion and saving. Errors are largely strings.
The browser UI supplies context implicitly; a client cannot safely infer intended bodies,
faces or units from a label. Single-operation rollback does not prove atomic multi-step
commands or durable cross-tab transactions.

Minimum prerequisites, after the stabilization issues above:

1. Extract the existing transaction boundary for headless reuse. Bind proposals to project
   and revision, reject stale approval, stage a complete batch, validate dependencies and
   solids, then approve once as one undo step. Report persistence failure separately.
2. Define versioned allowlisted operation schemas, units, target IDs and preconditions.
   Provide a bounded read-only view of parameters, bindings, feature dependencies, eligible
   references, limits and measurements. Never use triangle indices or guesses as supports.
3. Return typed errors with feature, field and recovery action, plus a preview diff of
   changed dimensions, bodies and volumes. Test stale proposals, ambiguity, cancellation,
   failed middle steps, quota failure and undo equivalence before connecting any generator.

## Reproduction

Run `npm test`, `npm run check`, `npm run build`. Run `node --import tsx tests/industrial.bench.ts`
for the measurements; append `--export` only for the first local export (exclusive create).
`node --import tsx tests/integrated-compatibility.ts` needs the original local `Archive` files.

Start `npm start -- --port 3298`. In a second PowerShell terminal set `$env:SOLVER_BENCH='1'`
and run `npm run test:browser -- 3298`. Run `node --import tsx tests/NAME.browser.ts 3298`
for `enclosure`, `bindings`, `parametric-enclosure`, `revolve`, `patterns`, `machining`,
`forms`, `construction`, `industrial` and `industrial-import`. Repeat `enclosure` with
`Archive/phase25e-validation/LuBan-Electronic-Enclosure-V1.luban` after the port. Imported
examples and measurements require the local artifacts. Capture directories are unique.
