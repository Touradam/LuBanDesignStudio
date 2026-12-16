# Lu Ban Design Studio

Phase 1: standalone, single-user solid modeling workspace. The platform described in the supplied `design-studio.md` was not present in this checkout. Nothing here updates the original site, a cloud account, BOM or quotation.

## Run locally

Use Node 22.13+ (tested with Node 24), npm and a recent WebGL 2 browser with WASM SIMD, exceptions and tail calls. Run `npm ci` in a fresh checkout, then `npm run dev` and open `http://127.0.0.1:3000`. For a production preview run `npm run build` then `npm start`. Both servers bind to loopback. No API key, database or external asset server is required. The WASM binary is large on first load.

## First edit

1. In **Field Hub**, select **Top cover**. Set **Vent slots** to 6 and press Enter. The body regenerates and the inspector reports the new OCCT volume.
2. Hide the cover and perimeter seal with the explorer eyes. Select the lower housing to inspect its pocket. The rim sets the inset and the floor sets the remaining stock. A zero floor creates a through opening. Boxes can have a pocket or a slot pattern, not both. To remove a pocket set floor to zero, then rim to zero.
3. In **Commands**, try `Make it 20% smaller` or `Use ABS`. Inspect the preview before applying it. These are exact offline shortcuts, not an LLM. Other examples: `Set 6 slots`, `Fillet 2 mm`, `Bore 4 mm` (cylinders). Placement stays fixed. Adjacent bodies do not adapt automatically.
4. Choose **2D** for a top projection or use the camera list. Drag to orbit in 3D, right-drag to pan, scroll to zoom, and use **F** to frame visible bodies. **V/M/R** select, move and rotate. Enable the magnet for 1 mm or 15° gizmo snapping. Grid spacing is always 10 mm. **G** toggles the grid. Tablet users can reopen either panel from the viewport.
5. Use the menu next to the project name for a new design or the sample. Add boxes, cylinders or spheres with the toolbar. Use **Ctrl+D** to duplicate, **Delete** to move a body into the hidden Archive group, or change group and visibility to restore it. **Ctrl+Z/Y** or the timeline restores a revision. Editing at an earlier step replaces its redo tail.

## Keep work safe

One document autosaves after accepted edits in this browser, profile and origin, including the port. Use one tab on a trusted device. There is no account isolation, encryption layer, cross-tab locking or cloud recovery. **Download** a native `.luban` backup before switching projects, sites or browsers. Open or drop the file to restore it. The editor validates the document structure and regenerates the requested revision. Other revisions are regenerated when visited.

`luban/1` is a JSON document of editable recipes, placements, appearance and up to 32 snapshots, not a manufacturing interchange file. Limits: 80 bodies including archived parts, 2 MB per document, 0.1 to 10,000 mm primitive dimensions, ±50,000 mm positions. Display units do not change stored millimetres. Volume is per solid, not an interference-corrected assembly volume.

## Milestones and verification

- Planning: `docs/architecture.md` records the baseline, CAD and licensing comparison, contracts, security gates, risks and six-phase roadmap. `prisma/schema.prisma` defines the proposed PostgreSQL model. Prisma validation passed using `npm run schema:check` with a local placeholder `DATABASE_URL`. No migration, live database or authorization test was run.
- Geometry: `lib/model.ts`, `sample.ts`, `commands.ts`, `kernel.ts`, `geometry.ts` and `geometry.worker.ts` define the document, starter, allowlisted edits and OCCT adapter. Worker output is disposable tessellation and mass properties. `scripts/notices.mjs` publishes kernel notices and source references at `/kernel-notices.txt` on build or dev startup. Check distribution obligations in the architecture plan before publishing.
- Editor: `app/`, `components/` and the root Next.js, Tailwind and TypeScript configuration implement the workspace, responsive panels, project controls and browser persistence. The 20-body starter is an editable concept, not a functional electronic design or a rated seal.
- Verification: `npm test` runs `tests/kernel.test.ts` and `tests/model.test.ts` using the real WASM kernel. Ten tests cover analytic volumes, through cuts, blind pockets, validity, handle cleanup, failed inputs, native encode/decode, command rejection and undo branching. `npm run check` checks types and ESLint. Both and `npm run build` passed. Browser checks covered desktop and short-screen rendering, projection, slot editing, local reload and undo, preview/cancel, primitive creation and move handles. Native serialization was tested programmatically, not the OS file chooser. Physical touch devices and other browsers remain untested.

## Next milestone

Add plane-based sketches, dimensions and constraints, extrusion/revolve, general booleans and feature references. The current 2D mode is orthographic inspection, not sketching or drawing generation. Body selection is not face/edge selection. The initial history is snapshot-based, not a feature solver. Material presets are visual only. No STEP, STL, DXF or other exchange support is claimed. Hosted identity, project permissions, LLM calls, manufacturing validation and collaboration are future work.
