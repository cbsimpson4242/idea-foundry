# Inspect — Measure, solid, surface and manufacturing analyses

The Inspect menu implements **Measure**, **Section Analysis**, **Interference**, **Center of Mass**, **Curvature Comb Analysis**, **Curvature Map Analysis**, **Environment Map Analysis**, **Isocurve Analysis**, **Zebra Analysis**, **Draft Analysis**, **Accessibility Analysis**, **Minimum Radius Analysis** and **Design Advice**. All query accepted OCCT geometry without editing model history. Analyses are session-only, like the rest of this application.

See [SOLID_ANALYSIS.md](SOLID_ANALYSIS.md) for the core analyses' contract and limits. Surface tools are documented in [SURFACE_ANALYSIS.md](SURFACE_ANALYSIS.md). Manufacturing tools and the Design Advice thresholds are documented in [MANUFACTURING_ANALYSIS.md](MANUFACTURING_ANALYSIS.md).

Sources (Autodesk Fusion help, read when this was written):
- <https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-MEASURE.htm>
- <https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-D070A3CB-729F-410F-9DA4-D9DF7F4D55B5.htm>
- <https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-INSPECT-TOOLS.htm>

## Analysis foundation (`src/analysis.js`, tests in `tests/analysis.test.js`)

- **Registry** (`ANALYSIS_COMMANDS`): the explicit list of analysis commands this build implements. Eighteen actual commands are registered (Display Component Colors, Display Mesh Face Groups, Fastener Stack Analysis and Find Similar Components are described in [COMPONENT_INSPECT.md](COMPONENT_INSPECT.md); the first two are `view` toggles, not analyses; Bill of Materials, the last, in [BOM.md](BOM.md)). Measure has shortcut **I**; Measure, Interference, Design Advice and Bill of Materials are transient, and ten commands retain session analyses. A tool that is not implemented is simply absent: no planned entries, no disabled placeholders, no
  fake panels. `src/main.js` builds the Inspect menu items and `src/keyboard-shortcuts.js` handles the shortcut, both from the registry, so adding a command touches one list.
- **Transient vs retained.** A *transient* command (Measure, Interference or Design Advice) shows its results while it is open and keeps nothing. A *retained* command
  keeps its results as items in the analysis store and the Browser's **Analysis** folder. `store.create` refuses a transient command.
- **Store** (`createAnalysisStore`), separate from modeling features and from editor history (so Undo/Redo never touches it):
  stable ids (`analysis-N`, never reused), `show` / `hide` / `toggle`, `edit`, `remove`, `subscribe` + a `revision` counter, and immutable
  **original references** per item (`refs`) next to the last good `resolved` references.
  - `reconcile(documentToken, resolveReference)` after any document change: every item re-resolves its *original* references. All resolve ->
    `current`; one missing -> `stale`; one matching several things -> `ambiguous` (nothing is guessed; a missing reference outranks an
    ambiguous one). Results are dropped when the document revision or their references change. Because originals are never rewritten, an **Undo that brings the
    geometry back makes the item `current` again without re-picking** (unit-tested).
  - **Latest-only results**: `begin(id)` -> token, `complete(token, result)` applies only if no newer `begin`, `edit`, `reconcile`,
    `cancelRequests` / `cancelAll` or `remove` has happened since.
- **Browser > Analysis folder** is always shown. With no retained items it is empty: no rows, no text and no caret. It lists retained items (eye, name, delete, stale/ambiguous state) via `analysisFolderModel`; **Section, Center of Mass, the five surface tools and the three manufacturing maps retain session items; Measure, Interference and Design Advice are transient.**
- **Command-start guard**: `runningCommands()` / `canStartCommand({ skip, bodies })` in `command-flow-ui.js` tracks commands that own the canvas, including Measure and the shared Inspect coordinator. Measure, Plane, Combine, Pattern and Move starts use it with their existing exclusions. An active shared Inspect dialog blocks conflicting starts. Passive Design Advice review releases that ownership, so modeling can continue; Reanalyze is available when a command can safely start.

## Using Measure

- **Open** from the ribbon (INSPECT group), **INSPECT ▾ > Measure**, or **I** (ignored while typing in any field). **Close** with **Esc**,
  the panel's × or Close, the Measure button again, or the **Select** tool. Focus moves into the panel on open and returns to what opened
  it (ribbon button or Inspect menu button) on close; the Inspect menu supports Up/Down/Home/End/Esc/Tab and opens with Down.
- Measure never interrupts: while an operation is pending it is unavailable, and while a command is open it is unavailable except over
  the parameter edit of a primitive (below). While it is open, Undo/Redo and every other command are disabled. It needs a solid **or a
  shown finished sketch with content** - sketch-only documents work.

### Measure during a primitive edit

While a **Box, Cylinder, Sphere, Torus or Coil** is being created (its size typed or dragged, before OK) or a step of one is reopened
(timeline tile, Browser **Edit Feature**), the Measure button, **INSPECT ▾ > Measure** and **I** (when no field has the focus; in a field
**I** is typed) open Measure **on top of the edit** (`src/measure-overlay.js` rules, `src/measure-overlay-ui.js` DOM side):

- The edit is **paused, never applied or cancelled**: its panel is inert and dimmed, its handles, dimension labels and typed handle fields
  are put away, other commands cannot start (they say *Finish or cancel Measure first*), and **Enter** does not apply it. The draft, the
  text typed in its fields (valid or not, with its `aria-invalid` mark), the editor's selection and the history are left untouched; Measure
  adds no Undo step.
- The panel's **Model** row names the model measured, and that model is the one drawn and picked while Measure is open, so a pick, the
  worker's answer and the picture always agree:
  - **Edit preview**: the exact OCCT preview of the edit (*Measuring the preview of Cylinder 1 (not applied yet).*). It can be chosen only
    while that preview is the result of the current values: built, not superseded, without an error and with no field holding text that
    is not a valid value. The worker rebuilds it from the active steps with the draft in place, and Measure refuses it (*could not be
    rebuilt exactly*) rather than measure a model whose bodies differ from the ones on screen.
  - **Committed**: the accepted model the edit started from (*Measuring the committed model: Cylinder 1 is not included.*, plus why the
    preview is not available). Not offered when the committed model has nothing to measure (the first body of a document).
  - Switching models clears the measurement: a pick of one model never carries over to the other. Measure opens on the preview when it is
    valid, else on the committed model; a new primitive whose preview is still being built and whose document is otherwise empty has
    nothing to measure yet.
- **Esc**, Close, × or the Measure button close Measure and return to the edit: its panel is live again and the field that had the focus
  (or was used last) is focused with its text selection as it was. Switching document tabs closes Measure first and then leaves the edit
  as any open command.
- **Limits**: only primitive edits take part. Other commands (Extrude, Fillet, Shell, Move, Pattern, sketches…) have their own canvas
  picks, gizmos and keys that Measure cannot pause safely, so Measure stays unavailable during them, as before. The existing editor
  selection is not handed over as a first measurement over an edit. Instant (proxy) pictures of the edit are not measured: they are not
  exact geometry.
- **Selection Filter**: *Faces, Edges and Vertices* (the **most specific visible** thing under the pointer: vertex, then edge, then face - a
  sketch profile is a face; never a body), *Bodies* (whole solids only) or *Components* (the exact compound of a component's solid bodies,
  picked from the canvas or the Browser; see [COMPONENT_INSPECT.md](COMPONENT_INSPECT.md)).
- **Existing selection**: when Measure opens, the editor's selected face(s) / edge(s) / body(ies) become the first measurement **only if
  each maps to exactly one exact reference** (a face that is several B-rep pieces, or an edge the worker matches twice, is left out and
  counted in a notice). Up to two are used; bodies alone open Bodies mode. The editor selection itself is never changed and is back,
  untouched, after Measure closes.
- Click a selected thing again to deselect it. Up to three **vertices** give the angle at the second one; a fourth starts a new
  measurement; a pick past two of anything else starts over with that pick. **Clear Selection** empties it. Each selection section has an × button to remove just that item.
- **Results** and **Selection 1 / 2 / 3** are separate sections. Each selection keeps its own exact properties (Type, Length, Area, **Loop
  Length**, Radius, Diameter, per-axis **Position X/Y/Z** and **Center X/Y/Z**, Centroid...) even when paired; Results holds what relates them.
- **Hover or keyboard-focus any numeric result** to see it on the model: the minimum-distance segment is the default overlay; Center
  Distance / Maximum Distance / Delta X-Y-Z / Angle draw their own segment or arc in the focus style, and a property of one selection tints
  or strokes that selection. **Click, Enter or Space copies** the value (clipboard, with an `execCommand` fallback) and focus stays on it.
- **Display** (remembered in `localStorage` key `idea-foundry.measure`):
  - *Precision*: All Decimals (every digit JavaScript holds - the shortest round-trip decimal, never an exponent; this is **not** a claim
    of infinite precision) or 0-6 fixed decimals. Default 3.
  - *Secondary Units*: None, in, ft, cm, m - shown under each length, area and volume. The document and the primary readout stay **mm**;
    nothing is rescaled. Angles never convert.
  - *XYZ Delta*: None or Global (no components). Only for a **pair of points** (vertices, snap points, sketch points, the origin); it adds
    Delta X/Y/Z rows and draws the X, then Y, then Z axis legs (zero-length legs are skipped).
  - Old stored `{ precision, inches }` preferences migrate: `inches: true` becomes secondary `in`.
- **Show Snap Points** adds edge midpoints, arc/circle centres and flat-face centres as pickable points (Geometry mode only; the world
  origin is pickable while the origin is shown). **Hold Ctrl/Cmd** to lock hover snapping to the solid or sketch that was under the pointer
  when it was pressed (a locked set picks only from that set, with a wider reach); **hold Shift** to hide the extra snap points (real
  vertices stay). Middle/right-button navigation never picks, and the placement tools' Alt bypass is untouched.
- In the viewport, faces are tinted, edges and sketch profiles drawn over the model, the measured segment/points/angle arc and one
  label follow orbit, pan and zoom; everything is `pointer-events: none`, drawn on demand only (no animation loop), and the label avoids
  the ViewCube and the panel. The panel's header and footer stay reachable at short sizes and the middle scrolls.
- Accessibility: labelled controls, `role="group"` sections with headings, buttons named "Area 600.000 mm². Click to copy", and a polite
  live summary of the hint and leading results.

## What is measured

Numeric results use OCCT geometry and analytic calculations; display tessellation and picking polylines never supply a measurement.

| Selection | Rows |
| --- | --- |
| Vertex / snap point / sketch point / origin | Position X, Y, Z |
| Edge or sketch line | Type, exact Length; circle/arc: Radius, Diameter, Center X/Y/Z |
| Face | Type, exact Area, **Loop Length** (seam lines excluded); cylinder/sphere: Radius, Diameter (+ sphere Center); circular planar disk: Radius, Diameter, Center |
| Sketch profile | "Sketch profile", exact Area and Loop Length of the real region (holes cut out) |
| Body | Volume, Surface Area, Centroid X/Y/Z, face count, and *Mass: not available - no material density*. **Marked in the panel as an Idea Foundry addition, not part of Fusion Measure** |
| Two things | **Minimum Distance** (exact `BRepExtrema_DistShapeShape` on the bounded shapes), Angle where one exists |
| Two circular edges, or circular planar disks | add **Center Distance** (arcs use their circle's centre) and **Maximum Distance** (complete circles only; bounded analytic search, its error bound is shown as a tooltip when non-zero) |
| Two points | Minimum Distance, optional global Delta X/Y/Z |
| Three points | Angle at the second point (with arc), the two leg distances |

Zero distances say whether the shapes touch/intersect or one lies inside the other; several equal closest pairs say the pair is not unique
(the value is exact, one pair is drawn). When the kernel cannot answer, the row reads **"Not available: <reason>"** and no number is shown.
Angle is the acute angle (0-90°) between two straight edges, two flat faces, or an edge and a flat face; curves and curved faces have none.

## Finished sketches

The worker (`kernel.inspect(..., { op: 'topology' })`, read-only) returns exact, **query-only** OCCT shapes for each finished sketch's
points, lines/arcs/circles and closed profiles (ids `inspect:<sketch>:<kind>:<key>`). They never enter editor features, the mesh or
history. The UI:
- filters them with the Browser's real sketch eye (`sketchUI.isHidden`): a hidden sketch is not drawn, picked, snapped to, measured or
  reported (its profile diagnostics are hidden too); hiding a sketch drops it from the selection; showing it again restores picking;
- picks profiles with the pointer ray against the profile's own plane and its real outline with holes (`pickProfile`), in front of the
  solid only (`viewport.pickDepth` decides; a sketch behind a body is not picked through it);
- names them "Sketch N · Profile / Line / Circle / Arc / Point / End point";
- shows sketch profile diagnostics from the worker (e.g. an ambiguous profile) as notices in the panel.

## Waiting for an analysis (Section, Center of Mass, Interference, surface and manufacturing maps)

These analyses run in their own worker (`src/analysis-client.js`), so the model keeps previewing while they compute. That worker
needs the exact bodies of the model on screen. The modeling engine already holds them, so it **hands them over**: it writes each
body as OCCT binary B-rep (`src/brep-transfer.js`, lossless: every coordinate bit for bit, faces and edges in the same order), and
the analysis worker reads them. It does not rebuild the timeline. On a large assembly this took the first section from 96.5 s (a
full single-threaded rebuild, with no progress shown) to about 4 s, nearly all of it the cut. Only when the modeling engine does not hold that document does the
analysis worker rebuild it, and then it reports each step.

- **Opening a panel starts the preparation.** The analysis engine starts and takes the model while you choose a plane or bodies.
- **The panel says what it is waiting for** (`src/analysis-progress.js`): *Step 1 of 3 · Starting the analysis engine*, *Step 2 of 3 ·
  Copying the exact model from the modeling engine* (or *Rebuilding the model for analysis: step 120 of 300*), then *Step 3 of 3 ·
  Cutting bodies: 12 of 30* (or the analysis's own count). *Finishing an earlier calculation first* means an older request is
  still running; the worker runs one at a time.
- **Later changes reuse the prepared model.** Offset, Angle, Flip, OK and reopening the panel use the bodies the worker already
  holds, so they wait only for the cut itself. For Section that wait is not seen: the viewport cuts and fills at the new plane at
  once and the exact caps and area follow, typically within a few tenths of a second (SOLID_ANALYSIS.md). **Cancel computation** stops running work by replacing the analysis worker (the
  modeling engine is untouched); closing a panel that is not computing keeps the worker and its prepared model.
- **Failures are said in words.** An engine that does not start within a minute, a step that fails to rebuild, or a worker that
  stops ends the wait with a message in the panel; the model on screen is unchanged.
- **Section cuts only the bodies that are shown.** A hidden body or component gets no cap; showing it brings its cap back. The other
  analyses still include hidden components (COMPONENT_INSPECT.md).

## Latest-only replies

Every selection change, Clear, Close and document change invalidates what is in flight (`createLatestRunner`), so only the newest reply
is applied - including the topology request. Kernel loss or a pending model edit closes Measure. A replaced accepted document clears the measurement and reloads its topology; obsolete replies are discarded.

## Files

- `src/analysis.js` - registry, store, Browser folder model. `tests/analysis.test.js`.
- `src/inspect.js` - pure rules: selection, modes, preselection mapping, sketch visibility filter, profile picking, snap candidates,
  angles/arc, formatting/units/prefs, result model, overlay + hover emphasis, latest-only gate/runner. `tests/inspect.test.js`.
- `src/inspect-ui.js` - panel, picking, overlay, keys. `index.html`, `src/style.css` (panel, overlays, Analysis folder).
- `src/viewport.js` - `pickInspectPoint`, `pickInspectEdge` (now also without a solid mesh), `pickDepth`, `setInspectHighlight`.
- `src/sketch-ui.js` - `isHidden(id)` and a `visibilityChanged` callback (the only changes there).
- `src/main.js` - wiring, registry-driven Inspect menu, menu keyboard navigation; `src/keyboard-shortcuts.js` - the shortcut; `src/command-flow-ui.js` - command-start guard; `src/browser-folders.js` - Analysis folder.
- Exact read-only backend: `src/kernel.js`, `src/kernel-client.js`, `src/kernel.worker.js`, `src/inspect-kernel.js`,
  `src/inspect-circles.js` and their tests.
- Browser regressions: `tests/inspect-browser.js` (`exerciseInspect`, `exerciseInspectSketches`), `tests/inspect-browser-runner.js`,
  registered in the `inspect` suite of `tests/browser-all.js`.

## Verification commands

```
npm test                              # all unit + exact-OCCT tests (includes tests/inspect.test.js and tests/analysis.test.js)
npm run test:browser:inspect          # Measure on its own (dev + production); INSPECT_DEV_ONLY=1 for dev only
npm run test:browser:surface          # surface tools, development and production
npm run test:browser:manufacturing    # manufacturing tools + Design Advice thresholds, both modes
npm run test:browser:analysis         # core solid analyses, development and production
npm run test:browser:section-wait     # Section on a model that takes a while to build: hand-over, progress, Cancel, Offset, OK
npm run test:browser:section-live     # Section follows the pointer: instant plane and fill, whole-mm drags, bursts, OK, Cancel
npm run test:browser:all -- inspect   # the same Measure suite through the regression gate
```

## Limits

- Remaining Inspect stages include Validate and assembly/mesh/component-dependent tools. Components, joints, physical mass/inertia and document persistence remain absent. Measure, Interference and Design Advice are transient; other implemented analyses retain session items.
- Origin planes and construction planes are not measurable; only the world origin point is.
- Cone and torus faces show type, area and Loop Length only (no radius); a sphere shows radius and centre.
- Circular measurements need two circular edges or two circular planar disks; **Maximum Distance needs two complete circles** (arcs report
  "Not available") and can report "did not converge" if the bounded search cannot reach its tolerance.
- XYZ Delta has no component/local mode; it never applies to non-point pairs.
- Snap points are limited to edge midpoints, circle/arc centres and flat-face centres (plus real vertices and the origin). The Ctrl lock
  is per solid or sketch, not per face or edge.
- The 3-point angle arc is drawn for three points only (not for edge/face angles).
- A profile or edge is "visible" if its sketch is shown; an edge hidden behind a solid is not pickable, a sketch profile behind a solid is
  not pickable through it.
- Large documents: a topology request replays the document if the worker has no identical cached evaluation; it blocks the single worker
  while it runs like any other kernel call.

## With the editable timeline

Measure and every other Inspect query run against the model on screen (the features before the timeline marker that are unsuppressed and built), not the
complete feature list; see "With the editable modeling timeline" in COMPONENT_INSPECT.md. Rolling the marker back removes later bodies and sketches from picking
and results; Measure, Section, Center of Mass and the other commands are unavailable (and the timeline is locked) while one of them is running.
