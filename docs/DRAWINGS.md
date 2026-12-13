# 2D drawings (stage 2: sheets, views, dimensions and notes)

Drawing sheets with projected views of the model, dimensions and notes, exported as PDF, SVG and DXF. Autodesk Fusion's Drawing
workspace is the UX reference; OpenCascade's exact hidden-line removal draws every line. Stage 1 made the sheets, the views and their
line work; stage 2 adds dimensions measured on the exact model and notes (*Dimensions and notes* below), which follow the model
through its edits by the persistent topology names of the edges and faces they measure.

## Design choices

- **Sheets live inside the project.** A design's drawing is `metadata.drawings = { sheets: [...] }` in the document metadata
  (`src/drawing-sheet.js`). It stores what the user chose (paper, projection, title block fields, views and their settings), never
  line work: views are computed from the model in the same project whenever it changes, so a drawing is never out of step with a
  saved model.
- **Project format version 20** (`src/project.js`; 19 is sketch text). A project with at least one sheet is written as version
  20; one without sheets is written exactly as before (no `drawings` key, the lowest version that describes it: 19 when it has
  sketch text). A project with sheets is 20 whatever else up to version 20 it uses, sketch text included, and reopens with its
  text and its sheets (`tests/drawing-text.test.js`); an Extrude of sketch profiles and faces together
  makes any project 21, a stored face or edge name marked `full` makes it 22 and one marked `full: 23` (a pick on a pattern's or a
  Mirror's copy) 23 (`docs/TOPOLOGY_NAMING.md`). A sheet with dimensions or notes makes it 24 (*File format* under *Dimensions and
  notes*). An older app opening a version 20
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
2 mm beyond the circle) for every circle seen along its axis whose drawn arcs cover at least half of it (the union of their spans
about the centre on the paper: a round's top and bottom quarter arcs, drawn one over the other, are a quarter, and get no mark); a
centreline along the axis
of every cylinder seen from the side that covers at least half a turn about its axis where the face is (the body's pieces of the
cylinder together, the model table's `t`: a hole, a shaft, a boss, a hole of two half faces, a slot's half-round end), 2 mm beyond its
ends; a fillet's face (a quarter turn) seen from the side gets none, as it gets no centre mark seen along its axis: an axis no one
works to would only clutter the view. Marks and lines that coincide are merged.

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
open sheet that failed are one canvas notice (the first by name, how many more), with Dismiss; with none failed, the dimensions and
notes of the open sheet whose geometry is gone are one canvas notice in the same way (*Dimensions and notes*, Lost geometry). An export or print that writes nothing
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
  HIDDEN, CENTER, TANGENT, BORDER, TITLE and NOTES (and DIMENSIONS on a sheet with dimensions or notes) with line types CONTINUOUS,
  DASHED and CENTER and ISO line weights; LINE, CIRCLE, ARC,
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

## Dimensions and notes

Stage 2, carried out on what stage 1 stored: a sheet's dimensions and notes are another list on the sheet, each referring to a view by
id and to the model's edges and faces through the `source` links of the drawn curves it was picked on; values are measured on the
exact model, not on the drawing; the plot carries them, so every writer draws them with no case of its own beyond what the plot
needs (filled arrowheads and turned text).

### Data

`sheet.annotations` (`drawing-annotations.js`), left out of a sheet that has none, and `sheet.dimStyle`, left out while it is the
default, so a sheet without them is written byte for byte as stage 1 wrote it (`tests/fixtures/drawing-sheets-v20.foundry.json` was
written by the stage 1 code and is written again identically).

```
annotation: { id: 'a<n>', kind, view: view id, refs: [ref], at: [x, y], orient? (distance), sector? (angle), text? (note) }
ref:        { b: body id, e: edge index | f: face index, n?: persistent name, p?: 'a' | 'b' | 'c', u?: 0..1, g: geometry }
dimStyle:   { text: 3.5, arrow: 3, decimals: 2, units: 'mm' }   (the defaults; only changed settings are stored)
```

- **References.** A pick takes the drawn curve's source link (`drawing-kernel.js`: body and edge or face) and the view result's
  *model table*: every edge and face of each drawn body as exact kernel geometry (an edge's ends, middle, kind, a circle's centre,
  axis, radius and sweep; a face's box centre and size, its surface's kind, a cylinder's axis, radius, the turn it covers and where
  that turn starts and its extent along the axis, which side of it the material is on, a plane's normal and a point of it; the
  turn that decides Ø or R, below) with its persistent topology names in the
  form the mesh's records carry them (`name`; where the release names the item otherwise, `priorName`; where version 22 does (a
  pattern's or a Mirror's copy, nested copies included), `mainName`: `topology-names.js edgeRecordNames`, `face-names.js
  faceRecordNames`, the helpers `kernel.js meshBodies` uses for the mesh). The reference stores the name exactly as every other picker
  stores it (an edge's record name, a face's through `storedFaceName`), with its mark: `full` where the item's names differ from the
  release's, `full: 23` where they differ from version 22's (`docs/TOPOLOGY_NAMING.md`, *Which names a reference was stored against*), the
  index and the geometry (`g`): the name finds it again after the model changes, the geometry is the fallback, and it also gives the
  value a dimension had when its geometry is gone. The table's names are the mesh records' names as far as the name sets go; a name's
  order among items of the same names (`index` and `of` along `axis`) is counted in the table's own lists and can differ from the
  mesh's for the same item: faces are ordered by the centres of their boxes (the mesh's by OpenCascade's centre of each face), and the
  edges are every edge of the body between two faces (the mesh's only the roundable ones). A drawing reference is only ever made from
  the table (`drawing-measure.js refFromSource`, `refreshedRef`) and resolved on a table (`resolveRef`), so its stored order is always
  counted in the same kind of list it was stored from; it is never resolved on the mesh's records, nor a mesh pick's on the table.
  The drawing code depends on the naming scheme in four places only, which a change to the names extends: `topology-names.js
  edgeRecordNames` and `face-names.js faceRecordNames` (the table's names) and `topology-names.js edgeResolver` / `resolveEdgeIn` and
  `face-names.js faceRecordIndex` (resolving on it). The kernel's internal marks never reach the table, a reference or a file
  (`tests/naming-marks.test.js`). `p` is a point of an edge (its start, its end, a circle's
  centre); `u` a note leader's place along a straight edge. ids are unique on their sheet and never reused while a document is open.
- **Positions** are sheet millimetres, so they keep their size on paper: a dimension's label (`at`) from the point it is placed
  about (the middle of what it measures, a circle's centre, an angle's vertex), a note's text from its view's position. Moving or
  rescaling the view, or the model changing, carries them with what they measure.
- **Edits** (`drawing-sheet.js` addAnnotation, updateAnnotation, deleteAnnotations, updateDimStyle) are validated with the sheet:
  a dimension on a view not on its sheet, the wrong number or kind of references, an unknown key, a name that is not a valid stored
  name, an empty note are refused. Deleting a view deletes the views projected from it and the dimensions and notes on any of them,
  in one edit and one Undo step (`drawing-sheet.js deleteViews`); what goes is said before (Delete View's tooltip and the status line
  while views are selected: *1 view and 2 views projected from them with 2 dimensions and 1 note on them (one Undo brings them all
  back)*, `deleteViewsPlan` and `deleteViewsText`) and after (the message: *… deleted with … · Undo brings them all back*);
  Duplicate Sheet copies them.

### Kinds

| Kind | Picks | Value |
| --- | --- | --- |
| Length | a straight edge (label along it) | the edge's true length (TL where it is drawn foreshortened) |
| Horizontal / Vertical / Aligned distance | two points: edge ends, the centres of circles and arcs (a picked circle or arc stands for its centre); or one straight edge with the label dragged beside it | the distance in the view's plane, along the sheet's x, y or the line between them, chosen by where the label is as the sketch's Dimension tool chooses (`sketch-dimension.js orientFor`) |
| Distance between parallel edges | two straight edges parallel in the view | their distance in the view's plane |
| Diameter (Ø) | a circle or an arc seen along its axis, or a silhouette of a cylinder seen from the side (the pair's distance), whose circle or cylinder covers some direction about its axis together with its opposite, so it can be measured across (the Ø / R rule below): a whole hole or shaft, a shaft with a keyway, a pocket wall of 200°, a double-D shaft's lands, a shaft milled square's corner lands, a hole made of two half faces (as some STEP files and Booleans give one) from either half or either semicircle | 2 r of the exact circle or cylinder |
| Radius (R) | an arc seen along its axis, or a silhouette of a part of a cylinder seen from the side, that covers no direction together with its opposite (a fillet's face, a slot's half-round end), counted as for Ø (two adjacent coaxial quarter faces of one radius, a bar end rounded by two quarter rounds, are half a turn with nothing opposite: R) | r (from the axis to the silhouette on the face's side) |
| Angle | two straight edges not parallel in the view, meeting within 100 widths of the paper from the view (nearly parallel edges that meet further away are refused: *These edges are so nearly parallel that they meet too far off the sheet to show their angle.*) | the angle between the drawn lines, in the sector of the two lines the label is in (the arc, its extension lines and the value all in that sector). The sector is stored with the angle when it is placed or dragged (`sector`: its half-lines' signs along the stored edges' directions), and decides while the label is on the vertex, where it has no direction: so an edge rebuilt the other way round never turns the angle into its supplement (a drag that brings the references up to date turns each stored sign with its edge's stored direction) |
| Note | an optional leader target (a line or a point), then where the text goes | one line of text, at most 500 characters |

### Measuring rules

- **On the exact model.** Every value comes from the model table, which the kernel fills from the exact BREP (the same OpenCascade
  geometry the Measure tool reads), never from the drawn lines or the display mesh. A dimension shows the model's size in the
  document's millimetres (or the sheet's units) at any view scale (`tests/drawing-dimensions.test.js` places one at 1:2 to 5:1).
  Dimensions are driven only: nothing on a sheet changes the model.
- **In the view's plane.** Horizontal, Vertical and Aligned distances, distances between parallel edges and angles are measured
  between the model points and lines projected into the view's plane: what the paper shows, at full size. In a pictorial or inclined
  view (one not looking along a model axis: an isometric view, a diagonal projected view, a view of the current model orientation;
  `drawing-measure.js isPrincipalView`) such a value is a projected size wherever its geometry is not parallel to the view's plane, and
  it says so: it is marked **PROJ** (*24.49 PROJ*, *60° PROJ*; its tooltip on screen: *measured in this view's plane, a projected
  size, not the model's true size*). A distance between two points at the same depth, two parallel edges at one depth, an angle
  between edges both parallel to the view is the true size there and gets no mark, so a mark never claims a size is true. In a view
  along a model axis nothing is marked PROJ: a principal view's distances are read as such. Dimension true sizes in a view where they
  lie in its plane.
- **A length is the edge's true length.** A length dimension states the size of the edge it names, so on an edge that is not parallel
  to the view's plane (drawn foreshortened, as in an isometric view) it shows the edge's true length and marks it *TL*, so the number
  never silently disagrees with the line it is drawn along; the projected length is the Aligned distance between its two ends (marked
  PROJ in a pictorial view). TL wins over PROJ: a length states its true size. (This
  follows drafting practice: a size is stated true and a foreshortened feature is normally dimensioned in a view that shows it true;
  where a value cannot be read off the paper the drawing says so.)
- **Circles and cylinders.** A diameter or radius needs the circle seen along its axis (drawn as a circle) or the cylinder seen from
  the side (two parallel silhouettes); a circle seen at a slant (an ellipse on paper) is refused when picked, and a dimension whose
  circle turns to a slant after an edit is marked as lost with why.
- **The Ø / R rule.** As drafting practice has it (ISO 129-1, ASME Y14.5: diameters for circles and arcs of more than 180°, radii
  for arcs of 180° or less; and a feature that can be measured across, such as a shaft with two flats, by its diameter), a pick on a
  circle, an arc or a cylinder's silhouette gives a **diameter when the directions the circle or cylinder covers about its axis include
  some direction together with its opposite**, and a radius otherwise. Exactly: with U the directions covered, a diameter where U and U
  turned by half a turn overlap by more than 1e-5 rad (the overlap's length, `q` in the model table; `drawing-dimension-tool.js
  ACROSS`). This contains the earlier rule: a union of more than half a turn, π + e, always holds such pairs (an arc of π + e overlaps
  by 2e), and an arc of exactly half a turn meets its opposite only at its two ends (R). The tolerance keeps a half round whose ends are
  off by up to 1e-6 rad each, as imported geometry can give one (π + 1e-7, or π + 2e-6: an overlap of 4e-6 at most), a radius, and an
  arc a hair over half a turn by up to 5e-6 rad; two lands facing each other over 1e-4 rad or more (an overlap of 2e-4) are a diameter.
  The directions count the body's pieces of one circle (the same centre, axis line and radius) or of one cylinder (the same axis line
  and radius, and the material on the same side: a hole's wall and a boss of one radius on one axis are different surfaces) together,
  connected or not, as the *union* of their angular spans about the axis, never their sum: two pieces over the same half are half a
  turn with nothing opposite, and pieces whose spans meet end to end (within 1e-9 of a turn), or a closed face's span from 0 to 2π, are
  a whole turn. A circle's pieces lie in one plane. A cylinder's lie at places along its axis, and a face is a diameter where the
  cylinder covers a direction and its opposite at some place along the axis within the face's own extent (a band thinner than 1e-6 mm,
  or than 1e-12 of the largest coordinate of the pieces' points on the axis where that is more, is no band): a shaft's face beside a
  keyway is a whole turn where it closes (and the keyway band more than half one: Ø either way, as a machinist measures across it), every band of a shaft between ring grooves is Ø, a double-D shaft (Ø10 with flats 7 apart: two lands
  of about 89°, 178° together) is Ø, as is a shaft milled square with four corner lands, two half holes facing each other on one axis
  at different heights are half a turn each with nothing opposite at any place (R), a fillet a quarter (R), a bar end rounded by two
  quarter rounds half a turn with nothing opposite (R). A face's extent is its parameter range along the axis (`drawing-kernel.js
  modelTable`, from OpenCascade's UV bounds). The rule is for diameters and radii only; centre marks keep their own (above). The kind is
  chosen when the dimension is placed (or re-attached) and stored with it (`kind`), so a dimension already on a sheet keeps the Ø or R
  it was placed with; only a new pick, or Re-attach Dimension, takes the rule. **Diameter / Radius** (ANNOTATE menu and palette, one
  selected diameter or radius) overrides it: it switches the stored `kind` (`drawing-annotations.js switchedRadialKind`; both kinds
  take the same references, so nothing else changes) as one Undo step, so the user's choice is saved with the dimension and kept when
  the file is opened again, and no new file version is needed.
- **Formatting.** The value is rounded to the sheet's precision (two decimals by default), trailing zeros dropped (ISO 129-1: 9.9996
  at three places is 10), with Ø, R or ° as its kind needs; *Dimensions in millimetres* (or the sheet's units) is written once, in small
  text (2.5 mm, grey on screen), in the first of these places that is clear of the views' line work, the views' and the sheet's notes
  and every dimension (with 1 mm to spare) and inside the border off the title block: just above the title block at its left, at its
  right, left of it along the bottom border, the lower left corner, the upper right corner; where none is clear, just above the title
  block (`drawing-plot.js unitsText`, `unitsOccupied`). The screen places it with the same function from the same boxes, so it is
  where every export writes it. Units are a display conversion of the millimetre values, as the Measure tool's are. A tie is rounded half away
  from zero as the value is written, after the converted value is first taken to a number of significant figures (on purpose: it absorbs
  the last bits of a conversion or of the kernel's arithmetic just below a tie): 0.35 mm in centimetres is 0.04 (its binary product is
  0.034999999999999996), a kernel's 1.0049999999999997 mm is 1.01, 0.2667 mm at three places of an inch 0.011. That first rounding
  keeps at least three figures past the last place shown (twelve figures at least, fifteen at most), so rounding twice never moves a
  value whose dropped part is further than 1e-3 of a last-place unit from a half (341535.74803149607 mm at six places is
  341535.748031, 19157.48031496063 at five 19157.48031), and no place the precision asks for is lost (123456789.12345 mm at four
  places is 123456789.1235). Past 15 significant figures a double has no more digits: where the whole figures and the places come to
  13 or more (a value of a million or more at six places, ten million at five, and so on) the guard shrinks to two figures at 13, one
  at 14 and none at 15, so such a value whose dropped part is within about 5e-3 (two figures) or 5e-2 (one) of a last-place unit of a half may round the other way
  from its written digits (at 15 it is rounded once, from its binary value). The rounding
  is done on the decimal digits: no value is written with an exponent, and none as -0.

### Following the model

- After a model edit the views are computed again (as in stage 1), and each view's dimensions and notes are resolved against its new
  result in one pass. Per body of a result, the first reference to it indexes the body's edges by face name (`topology-names.js
  edgeResolver`: every name in the list a stored name may be matched against, whole with all of its copy and instance prefixes, and as
  `byName` compares it with a plain stored name, its copy prefix taken off) and its faces by name (`face-names.js faceRecordIndex`:
  the three lists of names a stored name may be matched against), and every annotation of every view on that result uses that index; an edge reference then
  looks only at the edges that share a face name with it, not at every edge of the body. The resolutions are kept per result and per
  reference list (`drawing-measure.js measureSheet`, `memo`), so dragging a dimension or moving a view resolves nothing again.
  *Measured* (`node tests/drawing-measure-benchmark.js`: 200 length dimensions on one body of 5000 named edges, a new result each
  time): a median of about 1.6 s per new result when each reference looked at every edge name of its body (the cost grew as
  references times edges), about 15 ms with the index (median of 15 runs, Node, one CPU core of the test machine).
- **By name first,** by the shared path every step uses, with no drawing-specific logic: an edge by `topology-names.js resolveEdgeIn`
  (`resolveEdge` on the table's records: the stored names among the edges' names, the stored order among edges of the same names),
  a face by `face-names.js faceCandidates` and `pickCandidate` (with its stored centre as the guard). The stored name's mark chooses
  the names it is matched against, as for every reference (`topology-names.js viewOf`, `faceCandidates`), under all three readings:
  one marked `full: 23` against all of each item's names (a copy's, `p1#1,0:b2:+n`, and a nested copy's, `m1#1:p1#1,0:b2:+n`), one
  marked `full: true` against the names version 22 gives (a record's `mainName` where it has one), any other against the names the
  release gives (a record's `priorName` where it has one). So a dimension picked on a pattern's copy, a Mirror's image or a nested
  copy follows that copy through the count, the spacing, the direction and upstream edits and is lost where the copy is gone, never
  moved to another instance, also where another instance now stands where it stood; and a reference stored with version 22's names
  resolves as that version resolves it (`tests/drawing-dimensions.test.js`). When naming adds names, the shared helpers that fill the
  table and resolve on it are the ones that change.
- **Never silently on other geometry.** Where the shared resolver finds an edge only as the clearly nearest of several edges with its
  name (the edge split in two by a cut, one piece nearer to where it was), a Fillet takes it, but a dimension's meaning would have
  changed: the dimension is **lost** (*its edge was split or changed*) and the user re-attaches it. Found counts only a name that is
  unique, a name with its stored order, or the exact geometry.
- **Then the fallback**: an edge whose ends and middle match the stored ones exactly, on the same kind of curve (a circle with the
  same centre, axis and radius), unique among the edges of the same body (`round.js edgeMatches`; the stored edge index is not used
  to find it); or a face whose box centre is the stored one **on the same surface**: the same kind (plane, cylinder or other), a
  cylinder with the same radius and axis line, a plane with the same normal and offset, and any face but a cylinder with the same box
  size (every face reference stores its surface's kind and box size; validation refuses one without them). Its stored index first;
  then, only for a reference stored without a name, any one such face. A centre alone does not tell
  faces apart: a tube's outer wall and its bore (coaxial cylinders of one length) share their box centre, and so do a disc and the
  ring around it in one plane; so a Ø of a tube's outer wall whose sketch circle becomes a hexagon is lost, never moved to the bore
  (`tests/drawing-fallback.test.js`, also on an imported tube and for a note's leader to the disc). The three points of an edge fix
  its curve except where they do not: a full circle's ends are one point (two circles of one diameter in different planes pass
  through the same points), and a straight edge's points lie on other curves too; hence the curve check. A face reference stores its
  surface for this (`g.k`, `g.s`, a cylinder's `g.y`, a plane's `g.pl`); one stored before those were tells only a cylinder (the same
  one) from any other face. Never the nearest edge: a reference neither finds is **lost**. So on a body whose faces have no
  names (an imported solid, a body made by a step that names nothing), a dimension is found only while its edge stays exactly where it
  was: any edit that moves or resizes that edge makes the dimension lost, to be re-attached.
- A point keeps the end it was picked on when the edge comes back the other way round (the stored chord's direction decides).
- When the user drags a dimension, its references are brought up to date with where they are found now (index, name, geometry), in
  the same Undo step, as a round's edge references are when the round is edited.
- **Lost geometry** (its edge or face gone, its body not drawn in the view any more, or the dimension no longer measurable in that view:
  edges no longer parallel, a circle now at a slant, an angle's edges now so nearly parallel that they meet more than 100 widths of
  the paper from the view, *its lines meet too far off the sheet*, where it is not drawn at all if its stored geometry does too): the dimension is kept, drawn where it was from its stored geometry, in the
  warning colour with its last value struck through (the number it measured last in this session, written with the sheet's precision
  and units as they are now, else the value of its stored geometry; its tooltip says which: *the last one it measured in this session
  (not saved: after reopening, the value of its saved geometry is shown)* or *that of its saved geometry*; `measureSheet` gives
  `valueFrom: 'session' | 'stored'`), and listed in one canvas notice: *Dims: 1 dimension lost its geometry (radius R5 on the top view: its edge is gone from
  the model). Select it to re-attach or delete it.* (with several, how many and the first). Its tooltip says the same. **Re-attach
  Dimension** (the selected dimension) opens the Dimension tool: the new picks replace its references (and maybe its kind and view),
  as one Undo step; Delete removes it. It is never attached to other geometry by itself, and never dropped. A lost dimension goes into
  exports struck through, and the message after an export counts it.
- **A view that draws no bodies** (every body it draws deleted or hidden, a view of only mesh bodies, the timeline rolled back to
  its start): its dimensions and notes with a leader are lost for the reason *its view draws no bodies now*, drawn from their stored
  geometry (placed about the centre of that geometry, as the view has no bodies to centre on) in the lost style, counted in the notice
  and in the message after an export; a note without a leader is drawn as always, from its view's position. When the bodies come back
  they are found again. **A view that failed and has no result** to show (after a document tab switch or a reload) treats its
  dimensions and leaders the same, for the reason *its view could not be drawn*: drawn in the lost style from their stored geometry
  and counted, until the view is drawn again. Only while a view's result is still being computed (or not asked for yet) are its
  dimensions *waiting* and not drawn; a note without a leader is drawn meanwhile.
- **Never stopped by one annotation.** Each annotation is measured on its own: one that cannot be measured or drawn (data no validation
  lets in) is lost with why, and the others, the sheet and every export are drawn as usual. Validation already refuses a stored
  geometry with a zero axis or radius, a straight edge of no length, or a coordinate that is not finite or beyond 1e9 mm.
- Tested on real solids (`tests/drawing-dimensions.test.js`): a box with a hole, a filleted plate, a cylinder, an angled cut (a
  chamfer of two distances), every kind's value; a resize; a step inserted upstream that renumbers the edges (found by name); a
  pattern's count lowered (the copy's dimension is lost, kept with its value, and found again when the count is raised); an edge
  rounded away (lost, struck through) and re-attached.

### Sheet editor

- **ANNOTATE** group: **Dimension**, **Note** (ribbon buttons and menu), **Edit Note**, **Diameter / Radius**, **Re-attach
  Dimension**, **Delete Dimension or Note**; the palette finds them all.
- **Dimension tool**: hover highlights what a click picks (an end or a centre point within a few pixels, else the nearest drawn
  line: visible lines, silhouettes, and hidden or tangent lines where the view draws them); one or two picks, then a click places the
  dimension where the label goes, its preview following the pointer. With one pick, a click on another line or point of the same view
  is the second pick when the two can be measured together, else it places. The tool stays open and every dimension placed is one
  Undo step (Undo and Redo work while it holds no picks); Esc drops the picks, then closes the tool, as Close or Enter does.
- **Note tool**: click a line or a point for the leader arrow (or the paper for a note without one), then where the text goes; type
  the text in the field on the sheet; Enter (or a click elsewhere) keeps it as one Undo step, Esc drops it. A click elsewhere on the
  sheet only keeps the note: it does not also start another note where it was clicked (the next click does). Text being typed when
  another document tab is shown is kept in the document and on the sheet it was typed on, before that tab goes. Double-click a note,
  or Enter with one note selected, to edit its text.
- **Select, move, delete**: a click selects a dimension or note (Ctrl/Shift adds), a drag moves its dimension line and text, Delete
  removes the selected ones; each is one Undo step. Esc clears the selection.
- **Sheet Settings** has the sheet's dimension style: text height (1.5 to 20 mm), arrow size (1 to 20 mm), precision (0 to 6
  decimals) and units (millimetres, centimetres, metres, inches).
- **On screen** a dimension is drawn from the same layout the plot uses: black on the paper, blue when hovered or selected, orange and
  dashed with its value struck through when lost, faded with its view while that view is not current.
- **Performance.** Nothing here asks for a view to be computed: dimensions are measured from the view's existing result, and each is
  one SVG group made again only when what it shows changed (`root.dataset.drawCount`, a read-only test hook, counts the views
  computed). *Measured* (`npm run test:browser:drawing` prints a TIMING line): a sheet with 200 dimensions redrawn while one of them is
  dragged takes a median of 3 to 9 ms per redraw (at most about 20 ms) across runs on a machine with software rendering, in the development
  server and the production build (3.3 and 3.6 ms in the last full run); no view is computed during the drag.

### On paper and in the exports

- **Layout** (`drawing-dimensions.js`): dimension, extension and leader lines are thin (0.25 mm, ISO 128-20 line group 0.5);
  extension lines start 1 mm from the feature and run 2 mm past the dimension line; arrowheads are filled, as long as the sheet's
  arrow size and a third of it wide, inside the extension lines when there is room for both (twice the arrow size and 1 mm), else
  turned outside with the dimension line carried past them; the text sits 1 mm above the dimension line along it, turned so it reads
  from the bottom or from the right (never upside down), and the dimension line runs on under text dragged outside the extension
  lines. A diameter or radius whose label is outside the circle is a leader through the centre with a short horizontal shoulder under
  the text; inside, a line across the circle (or from its centre). A diameter of a circle that is not drawn whole (an arc, or arcs,
  of it: the body's pieces of that circle together, `drawing-measure.js circleSpans`) where only one of the two sides the line meets is
  drawn has a single arrow to the side that is there and its line carried just past the centre (3 mm, at most half the radius) instead
  of to an arrow at nothing (ISO 129-1, `drawing-dimensions.js singleArrowSide`); with the label beyond the side that is not drawn, the
  line runs on to the label. A diameter of a part of a cylinder seen from the side that reaches only one silhouette (a fillet's face
  given Ø) is likewise one extension line, one arrow and a line shortened just past the axis (`shape.half`). A whole circle or
  cylinder, and both sides drawn, keep two arrows. An angle is an arc about the vertex at the label's distance, with
  extension lines where the arc is past the drawn edges. A note's leader runs from the nearer end of its text to the target (on a
  circle, along the radius towards the text) with an arrow.
- **The plot** gains `fills` (closed filled polygons: the arrowheads), texts with an `angle`, and the layer `dimension`; a sheet
  without dimensions plots exactly as before (no fills, no DIMENSIONS layer).
- **PDF**: arrowheads as filled paths (`f`), turned text with a text matrix (`Tm`). **SVG**: a group `dimension` with the lines and a
  filled path of the arrowheads, and a text group `dimensions` (turned text by `rotate`). **DXF**: a layer DIMENSIONS (colour 3) with
  LINE and ARC entities, SOLID arrowheads and TEXT (rotation in group 50; a note's `%` written `%%%`, `^` as `^ ` and `\` as `\U+005C`
  so that no typed text is read as a control code, characters beyond ASCII as `\U+XXXX`); the app's own Insert DXF reads the lines and reports the
  arrowheads and text as skipped. True DXF DIMENSION entities (associative dimensions with a DIMSTYLE) are not written (see *Left out*).

### File format

Project version **24** (`src/project.js`): a project whose sheets have `annotations` or a `dimStyle` is written as 24, whatever
names its references and steps store (a name marked `full: 23`, version 23's, included); any other project keeps the version it has
(20 to 23). Why a new version: the released validation refuses a sheet with a key it does not know
(`src/drawing-sheet.js` `validateSheet`: `only(sheet, ['id', 'name', 'size', 'orientation', 'projection', 'title', 'views'], what)`,
which throws *Sheet 1 has an unknown setting annotations.*), and `src/project.js` `validateProjectDocument` turns that into *The
drawings are invalid: …*, refusing the whole file with a message that does not say a newer app wrote it. With 24 an older build
refuses the file by its version check first (*This project was saved by a newer Idea Foundry (file version 24; this one reads up to
22). Update the app to open it.*), and this build reads every version up to 24 and refuses 25 the same way (*…; this one reads up to
24).*). (Inside the app, `drawingsOf` of the release would read
such metadata as no sheets at all; the version check keeps such a file from ever reaching it.)

### Drawing decisions

Choices made where drafting practice leaves room, each described in full above and tested in `tests/drawing-choices.test.js` and
`tests/drawing-choices-browser.js`:

- **Projected sizes say so.** In a pictorial or inclined view a distance or an angle measured in the view's plane on geometry not
  parallel to it is marked PROJ; a true size is never marked, and a foreshortened length keeps its true length marked TL (*Measuring
  rules*). Views along a model axis, in first and third angle alike, are not marked.
- **The units line is unobtrusive and never overlaps.** *Dimensions in millimetres* is small text near the title block, in the first
  place clear of the sheet's content, the same on screen and in the PDF, SVG and DXF (*Measuring rules*, *Formatting*).
- **Deleting a view is one step with its consequences stated.** Its projected views and every dimension and note on them go with it,
  as one Undo step; the tooltip and the status line say beforehand what goes, the message after what went (*Data*, *Edits*). No
  confirmation dialog: Undo brings it all back, as for every drawing edit.
- **A lost value is the session's, never the file's.** A lost dimension shows the last value it measured in this session, struck
  through in the lost style; nothing of it is saved, so after a reopen the value of its saved geometry is shown, and the tooltip says
  which (*Following the model*). Storing it would put a number in the file the model no longer has.
- **Partial arcs get one arrow.** A diameter of an arc or of a part of a cylinder drawn on one side only is a single arrow to that side
  with its line shortened just past the centre (*On paper and in the exports*). **Diameter / Radius** overrides the Ø / R rule by
  switching the stored kind, saved with the dimension: a reopened file keeps its R or Ø (*The Ø / R rule*); no new file version.
- **No centre lines on fillets.** A fillet's face seen from the side gets no automatic centre line, as it gets no centre mark seen along
  its axis (*Centre marks and centrelines*): they would only clutter the view.

### Left out (for a later stage)

- True DXF DIMENSION entities and DIMSTYLE records: a DXF carries a dimension as lines, SOLID arrowheads and TEXT on DIMENSIONS.
- Point-to-line distances, baseline, chain and ordinate dimensions, arc lengths, chamfer and hole callouts, tolerances and limits,
  GD&T frames, datums, surface finish symbols, balloons and parts lists; dimensions on ellipses and splines.
- Notes are one line; no rich text, no multi-line notes, no leader with several segments or to several targets.
- Text is placed above the dimension line and aligned with it (ISO); there is no unidirectional (ASME horizontal text) option, and
  dimensions are not arranged or kept clear of each other automatically.
- PDF text is in the standard fonts' WinAnsi encoding: a character of a note outside it (most non-Latin scripts, many symbols) is
  written as `?` in the PDF (the SVG and the DXF keep it).
- The last value a lost dimension measured is kept for the session only, on purpose (*Drawing decisions*): after a reopen it shows
  the value of its stored geometry (the geometry it had when it was placed, last dragged or re-attached).

## Modules

| Module | Role |
| --- | --- |
| `drawing-sheet.js` | sheet and view recipes, validation, the edit operations (pure) |
| `drawing-views.js` | view frames, projected frames in first and third angle, alignment, scales, kernel requests (pure) |
| `drawing-kernel.js` | exact HLR projection of one view, curve conversion, model links, centre marks, the model table (worker) |
| `drawing-compute.js` | the queue of view computations, result cache, states and progress text (pure) |
| `drawing-plot.js` | border, title block, projection symbol and placed line work as strokes and texts, and the dimensions and notes (pure) |
| `drawing-annotations.js` | dimensions and notes: data, validation, edits, the dimension style and value text (pure) |
| `drawing-measure.js` | references resolved in a view result's model table (by name, then the fallback) and measured on it (pure) |
| `drawing-dimensions.js` | the layout of a dimension or note on paper: lines, arrowheads, upright text, leaders (pure) |
| `drawing-dimension-tool.js` | the Dimension and Note tools: what is under the pointer, and the dimension the picks make (pure) |
| `drawing-paths.js` | conic arcs as Beziers and principal axes, number formatting (pure) |
| `drawing-pdf.js`, `drawing-svg.js`, `drawing-dxf.js` | the writers (pure) |
| `drawing-context.js` | bodies, visibility, components and materials of the model for the workspace (pure) |
| `drawing-ui.js`, `drawing.css` | the workspace: switcher, ribbon, Browser rows, sheet editor, command panels, export |

Tests: `tests/drawing-sheet.test.js`, `tests/drawing-kernel.test.js` (real OCCT: a box, a cylinder, a body with a hole, visible
against hidden, bodies hiding each other), `tests/drawing-writers.test.js` (PDF, SVG and DXF structure and coordinates; DXF and SVG
read back through the app's importers; notes in all three), `tests/drawing-compute.test.js` (queue, cache bounds, holds, release of a
document), `tests/drawing-text.test.js` (file versions 19 and 20 together, a view of engraved sketch text),
`tests/drawing-annotations.test.js` (dimension data, validation, edits, Undo and Redo through the editor, file version 24 and a stage 1
file written byte for byte, the dimension's lines, arrowheads and text in the PDF, SVG and DXF), `tests/drawing-dimensions.test.js`
(real OCCT: each kind's value on known solids, scale, following the model, lost and re-attached, the tools' picks, views that draw no
bodies, a fillet's face given R, an edge split by a cut lost, names stored and resolved as the other pickers', dimensions on a
pattern's copy, a Mirror's image and a nested copy followed through their edits, references stored with version 22's names, file
versions 23 and 24 together), `tests/drawing-measure.test.js`
(the sector of an angle with its arc, kept through references brought up to date with an edge reversed, views that draw no bodies in the plot and the three writers, malformed annotations, a refreshed
reference keeping its name, the fallback's curve and surface checks on tables made by hand), `tests/drawing-fallback.test.js` (real
OCCT: a tube's wall lost, not moved to its bore, named and imported; a note's leader to a disc not moved to the ring around it; a hole
of two half faces and two opposite quarter faces given Ø; the pieces grouped by radius and place as comparing them all groups them),
`tests/drawing-turns.test.js` (real OCCT: the Ø / R rule on a shaft with a keyway and ring grooves, a fillet, a slot's half-round
ends, a 200° pocket wall, a hole wall and a boss of one radius on one axis, two half holes at different heights, a double-D shaft, a
shaft milled square, a bar end rounded by two quarter rounds; a dimension already placed keeps its kind; no centre mark on a round
seen from the top; the union of spans and what of it is opposite itself, against sampled directions; the tolerance between R and Ø on
both sides; the grouping at 1e3, 1e6 and 1e8 mm and across radius buckets, a piece with a coordinate that is not a finite number
grouped with nothing), `tests/drawing-choices.test.js` (the *Drawing decisions*: PROJ in isometric and diagonal views and none in principal ones, in
first and third angle, on paper and in the PDF, SVG and DXF; true sizes unmarked, TL kept; the units line moved clear of a view and its
note, at the same place in every writer; a view deleted with its projected views, dimensions and notes, the words before and after, one
Undo; a lost dimension's session value and stored value, never written into the sheet; a quarter arc and a fillet's face given Ø with one
arrow and a shortened line, a whole hole with two; Ø switched to R and kept through the file; no centre line on a fillet's face seen
from the side), `tests/drawing-frames.test.js` (records made by hand: a
cylinder's or circle's pieces described with either axis direction, a left-handed frame, any X reference, any point on the axis and
any direction of the whole, brought into one frame: opposite halves, the same half twice, a double-D's lands, bands along the axis),
`tests/naming-marks.test.js` (no
internal mark, `INSTANCE_ONLY` included, in a view's model table, a pick on it or a file), `tests/record-names.test.js` (the shared
helpers give the mesh's records; the edge resolver's index finds what a walk finds, on the naming models of patterns, Mirror and
nested copies too), and the browser
runners `npm run test:browser:drawing` (placing views with the pointer, Undo and panels, ids never reused, first angle, exports,
save and open through a file, two document tabs, recovery after a reload, ten views of a 40-body assembly timed with pan and zoom
while they compute, Stop, notes of a gone body, a failed step and a rolled-back timeline on screen and in the PDF, SVG and DXF, an
export of eight views with room for two results, and where the messages show: a blocked command with and without a panel open, a
refused panel change, a failed export; dimensions of every kind placed with the pointer, a note typed and edited, a dimension dragged,
deleted and undone, the box made longer and the values following, the exports, a dimension whose edge is gone marked and re-attached,
and 200 dimensions redrawn while one is dragged; views that draw no bodies on screen and in the exports, a click away from a note
being typed, a note typed when another tab is shown; in first and third angle, a distance picked in an isometric view marked PROJ on
screen and in the SVG, the units line on screen where the SVG writes it, Ø switched to R and back by Undo, Delete View's tooltip naming
the dimension it takes and one Undo bringing both back: `tests/drawing-choices-browser.js`) and `npm run test:browser:drawing-store` (save to and open from the project store, a linked part updated
by Get Latest).
