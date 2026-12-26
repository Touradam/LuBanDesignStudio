# Phase 2.5F.3: parametric enclosure V2

26 December 2026. Local Windows x64, Node 24, `occt-wasm` 5.28.0 and Chrome. This extends the [V1 examination](phase-2.5-engineering-assessment.md). The [binding contract](architecture.md#cad-binding-boundary) is generic. Only the test fixture knows this enclosure's IDs, dimensions or formulas.

## Editable example

The exporter reads `Archive/phase25e-validation/LuBan-Electronic-Enclosure-V1.luban`, validates the old history and adds a link revision and project name revision under a new project ID. It checks the original bytes after export. The local result `Archive/phase25f/LuBan-Parametric-Enclosure-V2.luban` has 25 snapshots, 18 sketches, 17 face supports and 43 feature nodes. The baseline is 485,289 bytes. The files are intentionally ignored, not repository fixtures.

The nine length inputs are width 120, depth 80, base height 32, wall 3, floor 3, lid thickness 3, external radius 5, boss diameter 8 and bore diameter 3 mm. The eight derived definitions include cavity width and depth, pocket depth, internal radius, lid width, depth and radius, and assembled height. Twenty stable links drive six rectangle dimensions, eight mounting diameters, three depths and three fillets.

Assembled height is an evaluated check, not a positioning constraint. The lid outline was already supported on the base rim in V1. That support establishes its elevation; the width, depth and corner links now maintain its footprint. Mount centers remain fixed at (±46, ±26) mm. The 8 mm boss height, 6 mm blind bore depth, 0.5 mm entry chamfer, 4 mm connector cut and six vent profiles are still literal. Vent extents remain Through All. Larger walls may obstruct the connector, and narrowing the box can crowd the mounts. This is not a general clearance solver or a manufacturing qualification.

## Independent OCCT examinations

Each case starts from the same baseline. `tests/parametric-enclosure.test.ts` reconstructs V1 through the normal CAD operations so the suite works without archived files. The exporter and browser runner use the actual local document. The tests check the solved project and the resulting B-reps, not just formula values.

- A: width 140 mm gave a 134 mm cavity, 140 mm lid and 3 mm walls on both sides.
- B: base height 42 mm gave a 39 mm pocket. The floor was at Z3, the lid started at Z42 and ended at Z45.
- C: external radius 6 mm produced internal radius 3 mm and lid radius 6 mm. All four outer and inner quarter cylinders had matching XY centers, preserving the 3 mm radial wall.
- D: wall 4 mm gave a 112 × 72 mm cavity, 1 mm internal radius and 4 mm straight and rounded walls.
- E: diameter 3.5 mm gave four 1.75 mm bore radii, four conical entries with 2.25 mm mouth radii and unchanged 4 mm boss radii.
- F: negative derived radius, oversized fillet, negative pocket depth, destroyed floor, missing driver and indirect cycle were rejected. Failed candidates did not replace the accepted document.
- G: three variants below were made solely by changing independent inputs. Each retained 43 base faces, 34 lid faces, four hole entries and six through vents. All had positive boss-to-wall and chamfer-to-boss clearance.

The independent solid-volume check uses rounded footprint area `A(w,d,r) = w*d - (4-π)*r²`. The base is the outer prism minus the rounded cavity, plus four bosses, less the four bores, their incremental chamfer frustums and the 10 × 4 mm port through the wall. The lid is its rounded footprint less six 30 × 2 mm vent areas, times thickness. Plane separations, face bounds, quadrant extents, cylinder areas and radii, hole axes, cone edges and matching support references are checked separately. Identity placements and matching Z bounds establish lid contact without positive-volume overlap.

Volumes in mm³, rounded for reporting, followed by minimum boss-to-cavity clearance:

- Baseline: base 63,282.463, lid 27,655.619, clearance 7 mm.
- `-Wide`: 150 × 90 mm, radius 7 mm, wall 3.5 mm. Base 88,051.580, lid 39,293.814, clearance 11.5 mm.
- `-Tall`: base height 48 mm, floor and lid 4 mm, boss diameter 10 mm and bore diameter 4 mm. Base 90,821.865, lid 36,874.159, clearance 6 mm.
- `-Compact`: 116 × 76 mm, base height 28 mm, radius 4 mm, wall and lid 2.5 mm. Base 50,820.332, lid 21,105.664, clearance 5.5 mm.

## Reproduction and performance

1. Run `npm test`, `npm run check` and `npm run build`. For a fresh checkout without the V1 example, `node --import tsx tests/enclosure.export.ts` creates an equivalent source using the current native writer.
2. Run `node --import tsx tests/parametric-enclosure.bench.ts` to validate and export V2 and variants. Exclusive file creation refuses to overwrite existing examples. Run `node --import tsx tests/parametric-enclosure.bench.ts --stress` against the saved V2.
3. Start a local production preview with `npm start -- --port 3289`. Run `npm run test:browser -- 3289`, `node --import tsx tests/enclosure.browser.ts 3289`, `node --import tsx tests/bindings.browser.ts 3289` and `node --import tsx tests/parametric-enclosure.browser.ts 3289`. The V2 runner creates an ignored `Archive/phase25f/views-*` directory in a fresh browser context and checks the saved revision against the API result.

Five fresh geometry-cache opens including decode, retained-history replay and regeneration took a median 1,421 ms with OCCT already initialized. One hundred distinct, successive external radius edits from 5.01 through 6.00 mm changed both rounded bodies. Median/p95 times in ms: candidate resolution and validation 27.62/36.17, regeneration including encoding 570.34/626.74, total 597.87/662.07. These are local measurements, not latency guarantees.

Every iteration checked both volumes, topology, links, feature references and zero live kernel shapes. An invalid floor edit after each block of twenty verified rollback and continued operation. History stabilized at 32 revisions (1,363,067 bytes); the cache peaked at its existing 96-solid limit and cleared on disposal.

In the recorded Chrome run, native import took 1,585 ms on desktop and 1,582 ms in the touch viewport. Previewing the 120 to 140 mm width edit took 1,418 and 1,390 ms respectively. The browser checked unchanged autosave during preview and after an invalid edit, one accepted revision, volume, undo, redo and native download. The desktop sketch showed 140 mm and zero remaining degrees of freedom. Tablet measurements use an emulated 820 × 1024 touch viewport, not physical tablet hardware.
