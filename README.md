# Lu Ban Design Studio

Phase 2.6E: single-user parametric CAD with shared construction planes, axes and points, associative sketches and offsets, named expressions, extrusion, revolution, Sweep, Loft, Shell, advanced Hole, Mirror, Linear Pattern, Circular Pattern, editable body Booleans, selective Fillet and Chamfer, and topology inspection. Documents are local to your browser unless you download them.

## Run locally

Use Node 22.13+ (tested with Node 24), npm and a recent WebGL 2 browser with WASM SIMD, exceptions and tail calls. Run `npm ci` in a fresh checkout, then `npm run dev` and open `http://127.0.0.1:3000`. For a production preview run `npm run build` then `npm start`. Both servers bind to loopback. No API key, database or external asset server is required. The WASM binary is large on first load.

## First edit

1. In **Field Hub**, select **Top cover**. Set **Vent slots** to 6 and press Enter. The body regenerates and the inspector reports the new OCCT volume.
2. Hide the cover and perimeter seal with the explorer eyes. Select the lower housing to inspect its pocket. The rim sets the inset and the floor sets the remaining stock. A zero floor creates a through opening. Boxes can have a pocket or a slot pattern, not both. To remove a pocket set floor to zero, then rim to zero.
3. In **Commands**, try `Make it 20% smaller` or `Use ABS`. Inspect the preview before applying it. These are exact offline shortcuts, not an LLM. Other examples: `Set 6 slots`, `Fillet 2 mm`, `Bore 4 mm` (cylinders). Placement stays fixed. Adjacent bodies do not adapt automatically.
4. Choose **2D** for a top projection or use the camera list. Drag to orbit in 3D, right-drag to pan, scroll to zoom, and use **F** to frame visible bodies. **V/M/R** select, move and rotate. Enable the magnet for 1 mm or 15° gizmo snapping. Grid spacing is always 10 mm. **G** toggles the grid. Tablet users can reopen either panel from the viewport.
5. Use the menu next to the project name for a new design or the sample. Add boxes, cylinders or spheres with the toolbar. Use **Ctrl+D** to duplicate, **Delete** to move a body into the hidden Archive group, or change group and visibility to restore it. **Ctrl+Z/Y** or the timeline restores a revision. Editing at an earlier step replaces its redo tail.

## Try a precise sketch

1. Set units to **mm**. Choose **Create Sketch** and select **XY**, **XZ** or **YZ**. The sketch view looks along the plane normal toward the origin. The faint solid projection is a visual reference only. The layers button hides it.
2. On XY, choose **Rectangle**. In Precision input enter X = -50, Y = -30, Width = 100, Height = 60. Click **Add rectangle**. Alternatively pick two corners. Center rectangle uses the full width and height around a given center.
3. Choose **Circle**, leave the center at 0, 0, set Radius to 15, and click **Add circle**. Look for **2 closed**. This counts boundaries, not material regions or assigned holes.
4. Choose **Line**, then **Construction**. Click near two opposite rectangle corners. The endpoint hint confirms snapping. The dashed diagonal does not split either profile. Switch construction off. Draw a separate line for an open chain, or cross a boundary to see an invalid intersection. Green is closed, blue is open, red is invalid and orange is selection or a preview. Incomplete sketches can be saved.
5. Press **Esc** to discard a pending pick or end a polyline. Choose **Finish Sketch**. In 3D the blue lines and dashed guides display through solids at their actual plane coordinates. Open the explorer's **Sketches** section and click the name to edit. The name at the top of the sketch inspector is editable. The eye toggles visibility; archive and restore retain IDs.
6. Choose **Select**, then click a stroke or use **Show entity list**. Edit a coordinate, radius or line length. Use Shift-click or Multi-select and **Move** to pick a base and destination or enter signed offsets. **Delete** removes selected entities from the draft. Undo/redo applies to the draft until Finish writes one document revision. **Cancel** discards the whole draft, including renames. Drafts are not autosaved.
7. **Download** a `.luban` file. Use **Open** or drag it into the modeling workspace. Reopen the sketch to verify its dimensions. **Regeneration order** in the explorer shows current features; the bottom timeline restores entire document snapshots.

Sketch shortcuts: V select, D dimension, P point, L line, W polyline, R rectangle, B center rectangle, C circle, A arc (start, through, end), X construction, M move, H pan, G grid, Ctrl+Z/Y undo/redo. Scroll to zoom, right-drag to pan. The inspector and zoom controls also support touch. Hide the inspector using the top-right panel button when space is limited. Alt temporarily bypasses snapping. Snapping and axis inference do not create persistent constraints.

## Drive a rectangle

1. Create a new XY sketch in mm. Leave **Auto constraints** on. Choose **Rectangle**, X = 0, Y = 0, Width = 100, Height = 60. Add it. The four edges have shared corners and horizontal/vertical rules, leaving 4 degrees of freedom (DoF). Precision inputs set initial sizes, not driving dimensions.
2. Choose **Select** and pick the bottom edge (or **Show entity list** > **1. line**). Choose **Fixed point**, **Start (A)**, then **Apply constraint**. This pins the current start at the origin. Expect 2 DoF.
3. With the bottom edge selected, choose **Dimension**. Keep **Line length** at 100, click **Place dimension**, then click below the edge. Repeat for the right edge (**2. line**) with 60. Expect **Fully constrained · 0 DoF**.
4. Double-click the 100 mm label, type 150 and **Update dimension**. Use **Fit sketch** if the right edge moves off screen. The profile remains closed at 150 × 60 mm (9,000 mm²). Drag a label to reposition it without moving the geometry. On touch screens use **Edit** under Attached. Undo/redo and finish, then download and reopen the project.
5. For a live measurement, dimension the bottom edge again using **Horizontal distance** and **Reference only**. Parenthesized labels follow edits without locking geometry. Try an incompatible driving length instead: the old geometry remains, affected entities are highlighted, and you can revise the value or press Esc.

To constrain a circle, select it, fix its center, then dimension its radius or diameter. Select two entities in order using Shift or Multi-select for pairs. Anchor menus distinguish A, B, point and circle center. Horizontal/vertical distances are signed second minus first; single-edge distances use A to B. Drawing angles start at local horizontal; dimension angles go from the first directed line to the second, counterclockwise positive, ±180°. **Move** attempts the exact requested translation of selected entities and adapts connected geometry or refuses the move. Remove an attached rule with its × button. Removing an entity with attached rules requires confirmation.

Automatic rules apply only to newly created rectangles and consecutive polyline segments. Center rectangles additionally lock the picked center. Disable **Auto constraints** before drawing for independent geometry. Solid dark endpoint dots distinguish fully constrained entities; dashed magenta highlights a failed constraint group. Boundary colors still describe profiles, not remaining freedom. Large sketches open with symbols hidden above 150 relationships or labels hidden above 100 dimensions. Restore them in the inspector. Supported relations, tolerances and solver limits are in `docs/architecture.md`.

## Extrude a profile

1. Finish the constrained 100 × 60 mm rectangle from step 3 above. Press **E** or choose **Extrude**. Pick a sketch and one filled region on the map or in the list. Open or intersecting non-construction edges must be repaired first. Zero DoF is not required.
2. Set **One-sided**, normal +Z, total depth 20 mm. Orbit the preview. Expect 6,000 mm² and 120,000 mm³. **Apply extrusion** creates a new body and hides its sketch. Reverse flips the normal; **Symmetric** splits total depth equally. Allowed depth: 0.001 to 10,000 mm.
3. Select the output and **Edit source sketch**. Change the driving 100 to 150, then Finish. Expect 180,000 mm³. **Edit extrusion** and set depth to 30 for 270,000 mm³. A material or placement change does not reshape the body. Duplicates share the sketch but have separate depths and placements.
4. To make a perforated plate, include a circle at (50, 30), radius 15, inside the original rectangle before extrusion. A 20 mm plate has about 105,862.83306 mm³ of material. Nested boundaries alternate material and void. Extrude separate islands one at a time.
5. If a dependent profile changes identity, repair the draft or use **Review profiles** to choose each replacement explicitly. Nothing commits until every dependent solid succeeds. Cancel leaves the previous project intact. Hide a consumed sketch instead of archiving it.

## Inspect a face, edge or vertex

Use the viewport list or keys **1** through **4** for Body, Face, Edge and Vertex. Body selection is unchanged. In the other modes, click visible geometry. Shift, Ctrl or **Multi** toggles additional items. Click empty space or press Esc to clear. Dragging the camera does not select. Hidden, archived and isolated-away bodies are not selectable. Selection is not a project revision.

The inspector reports kernel area, length, radius, centroid and a sample normal. Planar faces show one normal. Curved faces show the normal only at a point that lies on the trimmed face. Closed circles omit start and end. Coordinates are shown in the body frame and after the body’s placement. Lengths and areas follow mm or inches with the correct power. Two vertices report world distance. Two straight edges or two planar faces report the smaller unoriented angle, from 0° to 90°. Other pairs say they are unsupported.

Supported persistent roles include extrusion caps, side faces tied to one source edge, plain box faces, cylinder barrels and bores, spheres and unique boolean descendants. Seams, poles, primitive fillets, slots and split faces stay runtime-only. If a role disappears or matches more than one element, the selection is cleared and the inspector says so. Triangle numbers are never saved.

## Sketch on a face

1. Finish the constrained 100 × 60 mm XY rectangle above. Extrude it 20 mm as a **New Body**. Use **2** for Face selection and click the top cap. Check the inspector for `Role: end`.
2. Choose **Create Sketch on Face** in the inspector, or use **Create Sketch** and pick the selected face instead of an origin plane. On tablets the latter works with the inspector closed.
3. Dashed teal lines are the face boundaries, including holes. They are read-only, not editable or projected entities. The layers control hides the background solids. Draw anywhere on the infinite U/V plane, even beyond the trim. On this cap U/V correspond to X/Y.
4. Choose **Circle**, enter Center U = 20, Center V = 15 and Radius = 10 mm. Add it, optionally fix the center and place a radius dimension, then **Finish Sketch**. Reopen the sketch from the explorer to edit its local dimensions.
5. Extrude this sketch by 15 mm. The separate cylinder occupies Z = 20 to 35 mm and has volume 4,712.38898 mm³. Edit the first extrusion to 50 mm. The cylinder now occupies Z = 50 to 65 mm with the same volume. Undo and redo restore the whole chain.

Supported: all six faces of plain boxes, extrusion start/end caps (including holes), straight-edge walls and unique planar descendants, including boss tops and pocket floors. Curved surfaces, built-in rim/slot/fillet faces and unresolved roles are not sketch supports. Hiding the parent is safe; archiving a required parent is blocked. Restore the original profile or cancel if a face disappears, its profile changes identity or its normal reverses. There is no automatic reassignment.

## Add a boss and drill a through hole

1. Start with the 100 × 60 × 20 mm New Body plate above, lower corner at (0, 0). Sketch a radius 10 mm circle at U = 50, V = 30 on the top cap. Finish and choose **Extrude → Join**. Confirm the target is the plate. Set 15 mm outward (+N). Check **Original**, **Changes** and **Result** before applying. Expect one body, 124,712.389 mm³.
2. Pick the new boss top. Sketch a radius 4 mm circle at the same U/V. Choose **Extrude → Cut → Through All**. The default is inward (−N). The removed volume is 1,759.292 mm³; the result is 122,953.097 mm³. Increase the original plate depth to 50 mm. The opening still crosses both the boss and the plate.
3. For a pocket, choose **Cut → Blind**. On a fresh 20 mm plate a centered 40 × 20 mm rectangle cut 8 mm leaves 12 mm of stock and 113,600 mm³. **Symmetric** uses half the total distance on each side. Reverse is explicit; no automatic retry flips the direction.
4. The explorer groups steps below their target. Edit the sketch, name, depth or extent there. The inspector lists OCCT volumes and dependents. An edited step previews its immediate result. Apply also rebuilds every dependent step before saving one revision. Cancel or a rejected edit keeps the previous solid and autosave. Undo and redo operate on accepted revisions.

Face sketches suggest their support as target. Origin sketches with several bodies require a selection. Check the target name, group and preview. Retargeting is available only for a final operation with no dependents and a compatible earlier target state. It does not move the sketch. A disconnected Join needs a different profile, greater reach or **New Body**. Cuts must leave exactly one solid. One filled region per step can include inner loops. A split, missing or ambiguous support blocks dependent regeneration.

## Combine independent solids

1. Start a new project in mm. Add two plain boxes. In Dimensions and Position set A to 100 × 60 × 20 at (0, 0, 0) and B to 40 × 40 × 20 at (50, 0, 0). Select A and choose **Combine**. Confirm A as Target, then pick B as Tool in the viewport, body explorer or list. **Swap** reverses the order before creation.
2. Check **Inputs**, **Changes**, **Common** and **Result**. Drag to orbit, right-drag to pan and scroll to zoom. The shared volume is 16,000 mm³. Expect 136,000 for Union, 104,000 for Subtract and 16,000 for Intersect. Swapping before Subtract gives 16,000. Measurements come from OCCT, not triangles. Cancel or Esc discards the preview.
3. Choose **Subtract** and **Apply Combine**. The target keeps its name, placement and material. With **Keep Tool** off, B is hidden, not deleted. Select B in the explorer and change Width to 50. The target should now measure 100,000 mm³. Undo, redo, download and reopen to check the relationship.
4. Edit the Combine entry under **Body history** to rename it, change operation, select another earlier tool or change retention. The target and predecessor stay fixed. Keep Tool respects ordinary visibility. Any unchecked use hides a shared tool. **Restore tool** shows it and enables Keep Tool for every use in one revision.

The feature uses the two recorded input states. Editing those states or their placements regenerates the result. Later features on the tool do not change the earlier input. Use **Inputs** to see the actual operands, which may differ from the latest bodies. Apply validates descendants too. If an edit loses a supporting face, correct it or cancel. A valid result must be one solid. Union must add material, Subtract must remove some but not all, and Intersect must retain positive volume. Face-only contact can join but cannot cut or intersect. Containment and identical solids are valid intersections.

## Construction geometry

Choose **Construct** beside **Parameters**. Select the method, choose its references and check the orange preview. Blue planes, teal axes and purple points are guides, not material. Select references by name in the explorer or the tool's reference lists. Guides let clicks pass through to the solid. A selected compatible edge or face can supply the initial reference.

- **Plane:** offset an origin plane, another construction plane or a supported planar face. Or choose a midplane between distinct parallel planes, three ordered points, a rotation about an axis or a plane perpendicular to a sketch line or arc at a construction point on that segment. Signed offsets follow the source normal. Reverse changes the offset or rotation sign; for other plane methods it flips the normal.
- **Axis:** choose two points, a straight edge, a cylindrical face, two intersecting planes, or a plane and point for a normal. Revolve requires the whole axis to lie in the sketch plane. Circular Pattern uses its position and direction. Linear Pattern uses its direction only.
- **Point:** enter XYZ, bisect two points or a straight edge, use the center of a circular edge, or intersect an axis with a plane. Distances and coordinates can link to named lengths. Rotations can link to named angles.

**Apply** adds one revision, including downstream regeneration. **Cancel** leaves the accepted document unchanged. In **Construction Geometry**, select a name to edit, the link icon for dependencies, or the eye to toggle an item. The heading eye hides all guides without changing individual settings. Hidden references still drive features.

Use **Create Sketch** or a plane's pencil button to draw in its local U/V frame. Several sketches can share the plane. Extrude, Revolve, Sweep and Loft use the resulting sketch placement. Mirror can use the plane directly. For a single origin sketch the older **Plane offset** field remains available.

The editable examples in `Archive/phase26e/` are `LuBan-Parametric-Reducer-V1.luban` and `LuBan-Offset-Mounting-Plate-V1.luban`. Change **Length** to move both the outlet and middle section. Change **AxisX** or **AxisY** to move the entire bolt circle. The seed is explicitly linked to those dimensions; changing only a pattern axis does not reposition its seed. Run `node --import tsx tests/construction.bench.ts --export` once with the prior examples available, then omit `--export` for repeat measurements. `node --import tsx tests/construction.browser.ts 3000` exercises the running workspace and captures both layouts.

## Sweep and Loft

**Sweep a pipe or rod.** Draw a circle of radius 5 mm centered at the XY origin. In a separate XZ sketch draw a 100 mm line at 90° from the origin. Finish the open sketch, choose **Sweep**, select the profile and path, and check the blue path overlay. The expected volume is 7,853.982 mm³. A concentric inner circle makes a pipe. Paths can contain lines and three-point arcs joined end to end with matching tangents. Construction geometry is ignored.

- **Normal to path** places the sketch origin at the chosen path start, keeping local profile offsets. **As sketched** requires the profile centroid at that endpoint and the plane perpendicular to the tangent. Reversing the path may therefore require repositioning the sketch.
- **Loft a transition.** Create two closed XY sketches. In the second, choose **Select**, clear the selection and enter **Plane offset** in sketch properties. Press Enter before drawing. Positive offsets follow +Z on XY, −Y on XZ and +X on YZ. Link a named length under **Parameters** after finishing. No temporary body is needed.
- Choose **Loft**, check the colored sections and use **Add section**, the order arrows or **Reverse order**. Ruled joins neighboring sections linearly. Smooth can interpolate three or more parallel sections of the same type. Use convex polygons with matching vertex counts or circles. Use Automatic for the seam unless corresponding polygon corners need an explicit start. Invalid or twisting correspondences block Apply.

Both tools support **New Body**, **Join** and **Cut**. Choose the target before applying. Use **Body history** to edit a feature or its sketches. Join and Cut can switch on the same target. New Body ownership is fixed. Cancel discards the preview. A failed regeneration keeps the accepted model and autosave intact.

Run `node --import tsx tests/forms.bench.ts --export` once to write `LuBan-Pipe-Elbow-V1.luban` and `LuBan-Transition-Duct-V1.luban` under `Archive/phase26d/`. The duct uses a second, subtractive loft. The 2 mm dimension is an end-section inset, not constant wall thickness. Omit `--export` for repeat timings. The compatibility pass needs the earlier local examples. Run `node --import tsx tests/forms.browser.ts 3000` with both examples and the server available for desktop and tablet workflows.

## Shell and advanced holes

Choose **Shell** or **Hole**, select a target and click a planar face in the source view or use the face list. The second view shows the result including dependent operations. Apply commits one revision. Cancel discards the draft. Reopen the operation in **Body history** to edit its inputs. Select a compatible named parameter under a field to link it, or unlink to keep the evaluated value.

- **Shell:** toggle one or more openings. Inward retains the outside dimensions. Outward grows the outside while retaining the original inner surfaces. Use a positive uniform thickness. Start with planar or cylindrical walls. Reduce the thickness if an offset collapses a corner or splits a wall. Shell before adding holes and complex finishes.
- **Hole:** set U and V from the body origin projected onto the entry plane. The panel shows both local directions. Depth is measured inward from the entry face, including any recess. Use **Through All** or a flat-bottom **Blind** depth. A counterbore needs a larger opening and a recess depth. A countersink takes the opening diameter and included angle in degrees. A 10 mm opening over a 6 mm hole at 90° gives a 2 mm transition. Keep the entire opening clear of edges. Split bores, physical threads and standard fastener lookup are not supported.

Run `node --import tsx tests/machining.bench.ts --export` once to generate the editable V3 enclosure and V2 flange in `Archive/phase26c/`. The compatibility pass also needs the earlier local engineering examples. Omit `--export` to measure again. With the examples present and the app running, `node --import tsx tests/machining.browser.ts 3000` tests both layouts and captures screenshots.

## Mirror and pattern

Open **Patterns**. Select a whole solid for separate associative bodies, or choose a Hole or an extrusion/revolution Join or Cut under **Generating features** to repeat its tool on the original target. Use **Body history** to edit the result. The seed and output mode are pinned when applied.

- **Mirror** across XY, XZ, YZ or an unambiguous planar face. Offset the plane along the positive world axis or face normal. A body mirror may join the source if the result is a single solid with added volume.
- **Linear Pattern** uses world axes or straight edges. Enable **Second direction** for perpendicular rows. Spacing is the distance between neighbors, not the total span.
- **Circular Pattern** uses a world axis, straight edge or cylindrical face. Eight instances at 360° use 45° steps. Five at 180° use 45° steps including both endpoints.

Counts include the seed, with 2 to 64 instances per pattern including all rows. Bind whole scalar counts, length spacings and offsets, or an angle in **Parameters** or the tool. Unlink to retain the current value. Inspect the full preview, then Apply or Cancel. If an edit invalidates a dependent edge or removes its instance, adjust the dependent operation first.

Run `node --import tsx tests/patterns.bench.ts --export` once to create `LuBan-Mounting-Flange-V1.luban` and `LuBan-Mounting-Plate-V1.luban` under `Archive/phase26b/`. Omit `--export` to rerun measurements without writing examples. With both examples present and the server running, `node --import tsx tests/patterns.browser.ts 3000` checks desktop and tablet workflows.

## Revolve a profile

1. Create an XY sketch. Draw a **Center rectangle** at X = 15, Y = 20 with width 10 and height 40 mm. Finish the sketch.
2. Choose **Revolve**, select the region and use the vertical axis. At 360° the result is a 40 mm long bushing with a 40 mm outside diameter and 20 mm bore. Try 90° and compare forward, reverse and symmetric previews. Apply **New Body**.
3. To drive the angle, define an angle input in **Parameters** or an angle expression such as `360 deg / 4`. Link it to the revolution. Unlink to keep the current angle as a literal.
4. For a flange or retaining groove, draw a second closed section on the same plane. Choose **Join** or **Cut** and the shaft as target. Check the preview before applying. Edit the feature or its source sketch from the body history.

The horizontal and vertical axes pass through the sketch origin. A straight segment uses its infinite directed line. For a separate axis, draw a construction line so it does not become a profile edge. The region may meet the axis but cannot straddle it. Use a total angle greater than 0° and at most 360°. Symmetric spans half the angle on either side of the sketch.

An existing Join can become a Cut or vice versa when the resulting solid remains valid. New Body retains its output identity. A partial turn can remove full circular edges needed by later finishes. If Apply reports a missing edge, restore the full angle or edit the earlier revision before those finishes.

For the [editable drive shaft and measurements](docs/architecture.md#revolve-engineering-checks), run `node --import tsx tests/shaft.bench.ts --export` once. Open `Archive/phase26a/LuBan-Drive-Shaft-V1.luban` in the workspace. With the server running, `node --import tsx tests/revolve.browser.ts 3000` exercises desktop and tablet Chrome and saves captures under that same ignored directory.

## Round or bevel selected edges

1. On a plain 100 × 60 × 20 mm box, choose **Fillet**, choose the box and click a long edge in **Select edges**. Alternatively select in Edge mode before opening the tool. **Browse edges** identifies the top front edge by `Y- / Z+`. Hover or focus a row to locate it. Toggle edges, remove a row or use **Clear** to change the set.
2. Enter a **Radius** of 5 mm. Compare the sharp input with the highlighted result. The expected volume is 119,463.49541 mm³. Check the affected contour: Open CASCADE continues through tangent edges automatically. **Apply Fillet** commits one revision. **Cancel** discards the preview.
3. Choose **Chamfer** on the opposite `Y+ / Z-` edge. **Distance** is the setback on each face, not the bevel width. At a square corner 2 mm produces a 2.82843 mm wide face and removes another 200 mm³ along this edge.
4. Reopen Fillet in Body history. The input shows the original sharp edges. Rename it, change the set or try 8 mm. The preview shows this step; Apply rebuilds the later chamfer too. If a downstream reference fails, correct the draft or cancel. Undo and redo move through accepted edits only.

Use up to 64 distinct straight edges or complete circular rims from **one** body per feature. Plain boxes, cylinders, straight-sided extrusions, pockets, bosses, holes and Boolean descendants need two unique, named adjacent faces. A visible edge need not be reusable: seams, partial arcs, ambiguous splits and unclassified boundaries are rejected. Some unique planar chamfer faces also support sketches. Concave finishes can add material. The tool never reduces your value to force a fit. The older `Fillet 2 mm` command still edits a primitive box, not a selective feature.

## Drive dimensions with parameters

Open **Parameters** beside **Create Sketch**. Create an input such as `Width` with a value of 120 mm, or an expression such as `Width - 6 mm`. Choose matching driving dimensions or feature inputs to link. **Preview** checks the proposed model without saving it. **Apply** accepts the complete edit as one revision. **Cancel** leaves the accepted model intact.

Use the same panel to change a driver or unlink it, keeping the current numeric value. Linked dimensions are identified by parameter name. Lengths, signed offsets, circle radii and diameters, angles, extrusion and blind Join/Cut depths, fillet radii and chamfer distances are supported. Reference measurements and Through All extents are not numeric drivers. See [grammar, limits and CAD bindings](docs/architecture.md#named-parameters-and-expressions).

The [parametric enclosure V2 examination](docs/phase-2.5f-enclosure-validation.md) documents the editable example, three variants, geometry checks, local export commands and 100-edit stress run.

## Keep work safe

One document autosaves after accepted edits in this browser, profile and origin, including the port. Use one tab on a trusted device. There is no account isolation, encryption layer, cross-tab locking or cloud recovery. **Download** a native `.luban` backup before switching projects, sites or browsers. Open or drop the file to restore it. The editor validates all revisions, checks historical dependencies and modified bodies, and regenerates the requested scene.

`luban/15` stores construction definitions and references, sweep paths, ordered loft sections, sketch offsets, Shell openings and Hole profiles, named parameters, CAD links, editable recipes, pattern sources and slots, revolution axes, ordered feature inputs, tool retention, extents, semantic face supports and edge sets, sketches, constraints, dimensions, label positions, output IDs, placement, appearance and up to 32 snapshots. `luban/1` through `luban/14` migrate without inferred bindings or operations. Earlier browser slots remain intact. **Older releases cannot open v15 files.** Keep an original download when switching versions. Use **Recover original** for rejected local data. If storage is full or another tab changed the save, download your current work before reloading. Rejected v15 bytes must be copied to `luban:recovery:<uuid>` before replacing the damaged slot.

Limits: 80 bodies, 32 sketches including archives, 500 entities and 2,000 relationships per sketch, 80 draft states, 6 MB per native file including history. Browser quotas can be lower. Primitive sizes: 0.1 to 10,000 mm. Positions and sketch point coordinates: ±50,000 mm. Display units do not change stored millimetres. Volume is per solid, not an interference-corrected assembly volume.

## Milestones and verification

- Planning: `docs/architecture.md` records the baseline, CAD and licensing comparison, contracts, security gates, risks and six-phase roadmap. `prisma/schema.prisma` defines the proposed PostgreSQL model. Prisma validation passed using `npm run schema:check` with a local placeholder `DATABASE_URL`. No migration, live database or authorization test was run.
- Geometry: `lib/model.ts`, `sample.ts`, `commands.ts`, `kernel.ts`, `geometry.ts` and `geometry.worker.ts` define the document, starter, allowlisted edits and OCCT adapter. Worker output is disposable tessellation, topology metadata and mass properties. Live kernel handles stay in the worker. `scripts/notices.mjs` publishes kernel notices and source references at `/kernel-notices.txt` on build or dev startup. Check distribution obligations in the architecture plan before publishing.
- Editor: `app/`, `components/` and the root Next.js, Tailwind and TypeScript configuration implement the workspace, responsive panels, project controls and browser persistence. The 20-body starter is an editable concept, not a functional electronic design or a rated seal.
- Verification: `npm test` covers the real WASM kernel, data evolution, dependencies, drawing math, profiles, history and recovery. `npm run check` checks types and ESLint. `npm run build` checks production packaging. With a local server running, `npm run test:browser -- 3000` runs `tests/workspace.browser.ts` against that port. It uses the dev-only `playwright-core` driver with an existing Chrome installation, isolated browser contexts and a real download passed back into the file input. The test does not interact with the user's browser profile. Native OS picker interaction, physical touch devices and other browsers remain untested.

## Scope

**2D** is an inspection view; **Create Sketch** enters drawing mode. Up to 32 total Join, Cut, Combine, Fillet and Chamfer steps per project. One target and one tool per Combine. Modified bodies cannot be duplicated. No suppression, feature reordering, multi-solid results, variable radii, asymmetric or angled chamfers. Manufacturing validation and exchange formats are outside this release. Material presets are visual only. See `docs/architecture.md` for reference limits, mathematical checks and measurements. Run `npx tsx tests/finish.bench.ts` for finishing, `npx tsx tests/combine.bench.ts` for body operations, `npx tsx tests/modifications.bench.ts` for sequential modeling, `npx tsx tests/support.bench.ts` for the face workflow and `npx tsx tests/extrusion.bench.ts` for extrusion.
