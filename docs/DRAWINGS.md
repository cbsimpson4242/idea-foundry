# 2D drawings (stage 1)

Drawing sheets with projected views of the model, exported as PDF, SVG and DXF. Autodesk Fusion's Drawing workspace is the UX
reference; OpenCascade's exact hidden-line removal draws every line. Dimensions and annotations are stage 2: the data a sheet stores
and the links every drawn line keeps to the model are already shaped for them (see *Stage 2* below).

## Design choices

- **Sheets live inside the project.** A design's drawing is `metadata.drawings = { sheets: [...] }` in the document metadata
  (`src/drawing-sheet.js`). It stores what the user chose (paper, projection, title block fields, views and their settings), never
  line work: views are computed from the model in the same project whenever it changes, so a drawing is never out of step with a
  saved model.
- **Project format version 20** (`src/project.js`; 19 is sketch text). A project with at least one sheet is written as version
  20; one without sheets is written exactly as before (no `drawings` key, the lowest version that describes it: 19 when it has
  sketch text). A project with sheets is 20 whatever else up to version 20 it uses, sketch text included, and reopens with its
  text and its sheets (`tests/drawing-text.test.js`); an Extrude of sketch profiles and faces together
  makes any project 21, and a stored face or edge name marked `full` makes it 22 (`docs/TOPOLOGY_NAMING.md`). An older app opening a version 20
  file refuses it as newer, as for every version bump. Views of bodies made from sketch text (engraved or embossed letters) are
  drawn like any other exact body: the letters' edges are projected from the kernel's BREP.
- **The timeline stays the model's.** Sheets are not timeline steps and do not change the model's geometry token. Every sheet edit
  (new, rename, duplicate, delete, settings, a view placed, moved, edited or deleted) is one Undo step of the metadata
  (`editor.setMetadata`), in the same history as model steps: Undo in the Drawing workspace undoes the last step, whichever it was.
- **A command panel is an edit session**, as every modeling command is. New Drawing, Sheet Settings, Base View, Projected View and
  Edit View keep the changes made in them (a list of edits), shown applied to the sheets as they are; OK applies exactly those
  edits to the sheets as they are then, as one Undo step, and Cancel or Esc drops them. Undo and Redo (toolbar and keys) are not
  available while a panel is open or a view is being dragged.
- **Entry and exit.** The workspace switcher (the DESIGN ▾ button at the left of the ribbon) offers Design, Drawing, New Drawing
  and Open Drawing; the palette finds New Drawing and Open Drawing (and every Drawing command) by name, so everything works with the
  ribbon hidden. Sheets are listed in the Browser under **Drawings**; clicking one opens it. Finish Drawing, or Design in the switcher,
  returns to the model, its camera and display untouched (the selection is cleared on entering). Showing another document tab
  leaves the workspace.
- **Line work is exact and computed in a worker.** Each view is projected by `HLRBRep_Algo` with an orthographic
  `HLRAlgo_Projector` on the exact bodies, in a drawing worker of its own (`kernel-client.js drawView`: an analysis client that
  takes the modeling engine's exact bodies by hand-over), never from the display mesh. Views are computed one at a time, with
  progress in the status line, and can be stopped (Esc or Stop Updating). Results are cached by the document (its editor history:
  `historyId`, which changes when a project is opened in a tab's place), the model's geometry token (hashed) and the view's request,
  so a view is computed once per model state, Undo and Redo find earlier results again, a document tab shown again draws its views
  from its own results at once, and settings that only change how lines are drawn (hidden lines, tangent edges, centre marks,
  position, sheet) never recompute. The cache is bounded by count (200) and by an estimate of the results' size in memory (64 MB),
  least recently used first; a document's results are released when its tab closes or another project is opened in its place.
  Engine > Rebuild From Scratch also lets go of the drawing worker's copy of the bodies and of the document's view results (their
  keys do not change with a rebuild), so every view is computed again from the rebuilt model.
  Results that are needed together are held out of eviction (`drawing-compute.js hold`): the views of the sheet on screen while it
  is shown, and every view an export writes until the export has collected them (taken their results into the sheets it plots,
  before it writes any file; the hold ends there, and the plots keep what they took), so a sheet or an export with more views than the cache
  keeps, or whose results pass 64 MB, still has all of them (the bounds apply again when the hold ends; tested with the bound
  lowered to two results, `?drawing-results=2`).
  While views compute, the sheet is redrawn only when a view's state or result changes, and the progress words in the status line
  are rewritten in place at most every 400 ms (no full render of the app), so panning and zooming stay smooth. *Measured* (the
  browser runner, a generated assembly of 40 bodies in 8 components on an A1 sheet with ten views, five of them hidden-line views
  and three pictorial; `npm run test:browser:drawing` prints the numbers as a TIMING line, and the Browser gate repeats it in its
  job log): the time from opening the sheet until every view is current; the frame times (one `requestAnimationFrame` to the
  next) while the sheet is zoomed by the wheel every other frame and panned with the middle button during that computation; the
  same zoom with nothing computing (this machine's own frame time for the sheet); and main-thread tasks over 50 ms. On a desktop
  machine the ten views take about 1.6 s, frames while computing have a median of 16.6 ms (p95 about 21 ms) against 16.7 ms idle,
  and no task over 50 ms; on a CI runner (software rendering) 7.3 s, a median frame of 154 ms while computing against 148 ms idle,
  and no task over 50 ms. The check compares with the same machine's idle frames rather than a fixed time: a median frame while
  computing of at most 1.5 times the idle median (or 25 ms), and no task of 500 ms or more. It takes three samples (the
  computation in three fresh tabs of the project), each with its own idle zoom in the same tab right after the views are done, since
  a shared runner's frame time drifts by several times from one moment to the next; the frame check passes when the best of the
  three samples holds against its own idle median, and the stall check takes the sample with the shortest longest task, so one slow
  moment of a shared runner does not fail them. The TIMING line lists every sample.
- **Out of date until recomputed.** A view whose model state has no result yet keeps showing its last line work, faded, with an
  orange dashed frame and *Out of date*; while its sheet is open it is recomputed automatically. Stop leaves the views out of date
  until Update Views (or the next model change). An export always waits for every view it writes and refuses to write a view that is
  out of date or failed. Lines that are not the result for a view's current inputs (out of date, waiting, computing or failed) are
  always drawn faded and marked, never at full strength. A view keeps its last lines only in its own slot: document, sheet id and
  view id, where sheet and view ids are never handed out twice while a document is open (deleting the last view and placing another,
  or Undo and placing again, gives a new id), and a tab switch forgets every slot, so a view never shows another view's lines.
- **Refuse, never approximate silently.** A body without exact geometry (an imported mesh) is left out of the view, and the view
  says so in a note under it naming the bodies (*Not drawn (mesh bodies have no exact edges): …*), as it does for bodies it was given
  that are no longer in the model; curves fitted within 1e-4 mm are counted in the same note. The note is part of the sheet, not
  only of the screen: the plot (`drawing-plot.js`) writes it under the view as small text (2.5 mm, wrapped to the view's width,
  at least 70 mm; a name too long for a line is cut short with an ellipsis), so the PDF, the SVG (group `notes`) and the DXF
  (layer NOTES) carry it too. A view whose every body is gone draws no lines but still has its note, under its position; a view
  with no body to draw at all (none of the visible bodies showing, the timeline at its start) has the note *No bodies to draw*,
  the same words on screen (where it has no other label) and in every export. A note
  stays inside the border and off the title block: when there is no room under the view it is written above it. The notes are the
  sheet's content, not messages: the status line only counts the views that have one, and the message after an export says how many
  notes the drawing carries. A view whose projection fails is marked *Failed* (the failure in its tooltip) and the canvas notice says
  why, naming the view, and that Update Views tries again; no line is ever taken from the display mesh.

- **Which model a sheet draws.** Views draw the model as the timeline shows it, as the canvas does: the views' bodies are picked
  from that model (visible bodies, chosen bodies, a component's bodies), and its body list is known only once it is built. This
  is not always the complete model that STEP and the mesh exports write, so the sheet says when it differs, in a note at its top
  left (3 mm text inside the border) that every export carries: *Drawn with the timeline rolled back to <step>: the n steps after
  it are not shown.* when the marker is not at the end, and *<step> failed and is not shown.* (or *<steps> failed and are not
  shown.*) for steps that failed. The status line does not repeat them: a failed step is said by the canvas notice, as in the Design
  workspace (its Edit returns to Design and opens the step), and a rolled-back timeline by the status line's usual "rolled back to
  step n of m". Suppressed steps are left out on purpose and get no note.

## Sheets

- Sizes A4, A3, A2, A1, A0 (ISO 216) and ANSI A, B, C, D (ASME Y14.1, exact inch sizes), landscape or portrait.
- Projection angle per sheet: first angle (the ISO default, A sheets) or third angle (the ASME default, ANSI sheets), shown by the
  ISO 5456-2 projection symbol in the title block.
- A border 10 mm inside the paper edge and a title block (180 × 36 mm, lower right) with the fields Title, Part number, Material,
  Scale, Date, Drawn by and Sheet *n of m*. Title, Material and Scale are automatic while left empty: the project's name, the
  Physical Material of the drawn bodies (*Various* when they differ), and the scale of the sheet's first base view. Date defaults to
  the day the sheet was made. Text is set in Helvetica, shrunk to fit its cell when it is long.
- New Sheet (same size as the open one), Rename Sheet, Duplicate Sheet (with its views), Delete Sheet, Sheet Settings (size,
  orientation, projection, name and title block fields, previewed live; OK or Enter commits, Esc cancels). At most 100 sheets.

## Views

- **Base View**: Front, Back, Top, Bottom, Left, Right (the ViewCube's faces, Z up), four isometric corners, or the current model
  orientation (the camera's direction and up when the view is placed). Scale from the ISO 5455 list (10:1 … 1:100) or typed
  (`1:2.5`, `3:1`, `0.4`); a new base view starts at the largest standard scale that leaves room for projected views around it,
  chosen from its exact extent. Bodies: all visible bodies (following component and body visibility), chosen bodies, or one
  component (with its sub-components). Placed with a click on the sheet; OK places it.
- **Projected View**: from a parent view, click or drag out to a side. Beside, above or below gives an orthographic view in the
  sheet's projection angle (third angle: the view on the right shows the right side; first angle: the left side), aligned to its
  parent — a view to the side keeps the parent's height on the sheet, one above or below its horizontal position, and it stays on
  its side when dragged. A diagonal position gives an isometric view from that corner. Projected views take the base view's scale
  and bodies; several are placed in one command, as one Undo step.
- **Isometric View** places an isometric base view. Isometric views start with hidden lines off, tangent edges thin and no centre
  marks, as Fusion's do.
- Views are **moved** by dragging (views projected from a moved view move with it; aligned views stay aligned), **edited** by
  double-click or Edit View (orientation, scale, bodies, and per view: hidden lines dashed or off, tangent edges off, thin or full,
  centre marks on or off; a new scale moves the aligned projected views to keep their distance in proportion) and **deleted** with
  Delete or Delete View (with the views projected from them). At most 60 views per sheet.

## Line work

Line classes from `HLRBRep_HLRToShape`: sharp edges visible (`VCompound`) and hidden (`HCompound`); tangent edges, between faces
that meet with G1 continuity, visible and hidden (`Rg1LineVCompound`, `Rg1LineHCompound`); silhouettes of curved faces visible and
hidden (`OutLineVCompound`, `OutLineHCompound`). Seam lines (`RgN`) and isolines are not drawn. Every class is computed at once, so
display settings never recompute.

Line widths follow ISO 128-20 line group 0.5: visible edges and silhouettes 0.5 mm, hidden lines 0.25 mm dashed (3 mm dash,
0.75 mm gap), tangent edges and centre lines 0.18 mm (centre lines long-dash dot: 6, 1, 0.5, 1), the border 0.7 mm, the title block
0.35 and 0.18 mm. *Full* tangent edges are drawn as visible edges. On screen a line is never thinner than about one pixel.

Clean-up of HLR output, all exact: a circle seen edge-on (which HLR returns as a flat B-spline) becomes its straight span; a hidden
line or arc lying wholly on a visible one is dropped (a back edge exactly behind a front edge); every edge appears once.

Curve types: lines, circles and ellipses are exact (conics keep centre, axes and sweep). A B-spline or Bezier piece of degree 3 or
less is converted to its exact cubic Bezier spans. Anything else (rational or higher-degree splines, offset curves, OpenCascade's own
approximated silhouettes of B-spline surfaces) is fitted by cubic Bezier spans within 1e-4 mm of the exact curve and counted in the
view's `stats.approximated` — never silently.

**Centre marks and centrelines** are automatic per view and switchable: a centre mark (two crossing thin long-dash dot lines,
2 mm beyond the circle) for every circle seen along its axis whose drawn arcs cover at least half of it; a centreline along the axis
of every cylinder seen from the side, 2 mm beyond its ends. Marks and lines that coincide are merged.

### Links to the model

Every drawn curve keeps the model edge or face it came from (`source` in `drawing-kernel.js`): `{ b: body, e: edge index, n?: edge
name }` for edges and tangent edges, `{ b, f: face index, n?: face names }` for silhouettes, and centre marks and lines the circle or
cylinder they belong to. HLR does not report which 3D edge an output edge came from, so the link is found geometrically: the output
curve's samples are matched against every model edge projected into the view (a polyline prefilter, then Newton on the exact edge),
choosing the nearest edge to the viewer for a visible line and the farthest for a hidden one; `alt` counts other edges that project
onto the same place. Silhouettes are matched to the curved face they lie on by exact distance (`BRepExtrema_DistShapeShape`). Names
are the persistent topology names of docs/TOPOLOGY_NAMING.md where the body has them (`n`); otherwise the geometric index is the
fallback. `stats.unlinked` counts curves no edge could be found for (none are expected).

## Sheet editor

The sheet is drawn in 2D (SVG) over the canvas: white paper on the dark workspace background, the border and title block, and per
view one `<path>` per line class, positioned by a transform, so moving a view, panning and zooming change attributes only and a
sheet of many views of a large assembly stays smooth. Drag the paper (or with the middle or right button) to pan, the wheel zooms
about the pointer, F or Fit fits the sheet. Click selects a view (Ctrl/Shift adds), Esc clears; the frame of a view shows its state:
blue selected, orange dashed for one being placed or out of date, red and marked *Failed* for one that failed.

### Messages

Where the workspace's messages show follows `docs/MESSAGES.md`. The status line is information only: what the open panel expects, the
sheet's views and counts, progress, a finished export. A problem with the open panel's input (the last body of a view unticked, the
current model orientation not known, a sheet edit the editor refused) is that panel's own line (`#drawing-error`, above OK / Cancel)
and nowhere else; it clears with the next change in the panel and with the panel. A command that cannot run now (*Select one view
first.*, *The model is updating; wait for it to finish.*) says why when its button is pressed, in the open panel's line or, with no
panel open, in the status line, until the next action. A refused action with no panel open (a view drag the sheets no longer take, a
panel cancelled because its sheet went away) is the canvas notice, shown above the sheet, until the next press or key. The notice
keeps clear of an open panel (beside it, or above it when the panel spans the bottom of a narrow window), so the panel's line and OK
stay visible; the project store's and the linked parts' bars also show above the sheet, with their actions, and keep clear of an open panel in the same way. OK with nothing to change
(edits that cancel each other out) closes the panel with no message. Views of the
open sheet that failed are one canvas notice (the first by name, how many more), with Dismiss. An export or print that writes nothing
(a view failed or out of date, the file could not be written) is a file failure of the document it was started in: the canvas notice
(*Could not export the drawing as PDF: … Nothing was exported.*), kept for that document until one of its exports works, Dismiss or
its tab closing.

## Export and print

All three writers draw the same plot (`drawing-plot.js`: strokes and texts in sheet millimetres, y up), so they cannot disagree.

- **PDF** (`drawing-pdf.js`, written by the app, no library): PDF 1.4, one page per sheet at its exact paper size (MediaBox in points,
  25.4 mm = 72 pt), every stroke a vector path in millimetres under one `cm` scale, lines as `l`, conic arcs as cubic Beziers of at
  most 45° (error below 5e-6 of the radius) and Bezier curves as `c`; ISO widths and dash patterns; text in the standard Helvetica and
  Helvetica-Bold fonts (WinAnsi encoding; not embedded, every reader has them). Print prints this PDF through the browser.
- **SVG** (`drawing-svg.js`): the open sheet, `width`/`height` in mm and a millimetre `viewBox`, one group per layer, lines as `L`,
  conic arcs as exact elliptical arcs (`A`), Beziers as `C`.
- **DXF** (`drawing-dxf.js`): the open sheet as ASCII AutoCAD 2000 (AC1015) in millimetres (`$INSUNITS` 4) at 1:1, layers VISIBLE,
  HIDDEN, CENTER, TANGENT, BORDER, TITLE and NOTES with line types CONTINUOUS, DASHED and CENTER and ISO line weights; LINE, CIRCLE, ARC,
  ELLIPSE, one-span cubic SPLINE and TEXT entities, with handles, tables, blocks and objects. The app's own Insert DXF reads it back
  (tests).

Every export carries the sheet's notes: what a view leaves out, under it, and how the model drawn differs from the complete one
(timeline rolled back, failed steps), at the sheet's top left. In the SVG they are the group `notes`; in the DXF, TEXT on layer
NOTES.

An export waits for every view it writes (their results held out of the cache's eviction until the export has collected them,
just before it writes the files); a view that failed or is out of date
stops the export, and the canvas notice says so (see Messages). PDF (and Print)
writes every sheet; an SVG or DXF file holds one sheet, so Export SVG and Export DXF write the open sheet, and say so in their names
(*Export SVG (Open Sheet)*), in the save dialog's file type and in the message after the export.

## Stage 2: dimensions and annotations

Planned on what stage 1 stores: a dimension or note will be another list on the sheet (`sheet.annotations`), each referring to
views by id and to model geometry through the `source` links of the drawn curves (topology names where they exist, so a dimension
follows its edge through rebuilds); values will be measured on the exact model, not the drawing. The plot already carries `view` and
`source` on every stroke, and the writers already draw text, so dimensions will reach all three formats through the same plot.

## Modules

| Module | Role |
| --- | --- |
| `drawing-sheet.js` | sheet and view recipes, validation, the edit operations (pure) |
| `drawing-views.js` | view frames, projected frames in first and third angle, alignment, scales, kernel requests (pure) |
| `drawing-kernel.js` | exact HLR projection of one view, curve conversion, model links, centre marks (worker) |
| `drawing-compute.js` | the queue of view computations, result cache, states and progress text (pure) |
| `drawing-plot.js` | border, title block, projection symbol and placed line work as strokes and texts (pure) |
| `drawing-paths.js` | conic arcs as Beziers and principal axes, number formatting (pure) |
| `drawing-pdf.js`, `drawing-svg.js`, `drawing-dxf.js` | the writers (pure) |
| `drawing-context.js` | bodies, visibility, components and materials of the model for the workspace (pure) |
| `drawing-ui.js`, `drawing.css` | the workspace: switcher, ribbon, Browser rows, sheet editor, command panels, export |

Tests: `tests/drawing-sheet.test.js`, `tests/drawing-kernel.test.js` (real OCCT: a box, a cylinder, a body with a hole, visible
against hidden, bodies hiding each other), `tests/drawing-writers.test.js` (PDF, SVG and DXF structure and coordinates; DXF and SVG
read back through the app's importers; notes in all three), `tests/drawing-compute.test.js` (queue, cache bounds, holds, release of a
document), `tests/drawing-text.test.js` (file versions 19 and 20 together, a view of engraved sketch text), and the browser
runners `npm run test:browser:drawing` (placing views with the pointer, Undo and panels, ids never reused, first angle, exports,
save and open through a file, two document tabs, recovery after a reload, ten views of a 40-body assembly timed with pan and zoom
while they compute, Stop, notes of a gone body, a failed step and a rolled-back timeline on screen and in the PDF, SVG and DXF, an
export of eight views with room for two results, and where the messages show: a blocked command with and without a panel open, a
refused panel change, a failed export) and `npm run test:browser:drawing-store` (save to and open from the project store, a linked part updated
by Get Latest).
