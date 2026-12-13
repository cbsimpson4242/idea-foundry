# Construction planes

Status: implemented. Inventory of what the
Construct command does against Autodesk Fusion's construction-plane tools
([Construct tools](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-CONSTRUCT-TOOLS.htm)),
what is deliberately not built, and where the code and tests live. This is not a claim of full Fusion
parity: it covers the eight plane methods below on the geometry this build has (boxes, cylinders and
their faces, edges and vertices, the origin and other construction planes). When this inventory was
written there were no sketches, so anything that needed a sketch curve or a multi-edge path was refused, not faked.

## How it behaves

- **Construct ▸** (ribbon `CONSTRUCT` menu, or the Offset Plane button) opens a docked
  **CONSTRUCTION GEOMETRY** panel with a *Type* selector, one chip per reference, a number field where the
  method has one, and OK / Cancel.
- **Picking.** Tool-first: choose a type, then pick each reference in the viewport (hover pre-selects
  it) or in the Browser (other construction planes; origin planes are picked in the viewport). References may arrive in any order;
  click a chip to replace one, `×` clears an optional one. Select-first: a selected flat face, edge or
  construction plane fills the first matching slot when the command starts.
- **Live preview.** Once the required references are in, the plane is drawn live (amber, translucent,
  named) and is a provisional timeline feature. The number can be typed or dragged: an arrow for
  distances and positions along a straight edge, an arc for angles and positions round a circle. Typing
  and dragging stay in sync. Releasing a drag or clicking away does **not** commit.
- **Enter / OK** commits exactly one Undo step. **Esc / Cancel** discards the whole session. A refused
  plane (skew edges, coincident planes, ...) keeps the command open with the reason in the error line;
  the last good plane stays on screen.
- **Browser ▸ Construction** lists the planes. The eye shows or hides one (view setting only; not in
  history, not in Undo). Click a row to select it, or to use it as a reference/support while a command
  wants a plane. The timeline gets an amber plane icon per plane; click it to re-edit.
- **Planes are not bodies.** A plane-only document has no mesh, no body rows, no volume, and Fit frames
  the planes. Planes never become faces for Join/Cut/Move/Extrude.
- **As supports and references.** A plane can be the support of a Box or Cylinder (`placement:
  { construction: id }`) and the reference of later planes. References to untouched primitive geometry
  and other planes are symbolic: edit the source primitive's parameters or the source plane and the
  dependent planes and bodies follow in the same replay. Modified-body references are fixed snapshots
  as detailed below. A reference to a later, missing or circular feature is refused when it is resolved, and the
  edit that caused it is rejected atomically (history and mesh unchanged).

## The eight methods

Zero-angle, sign and orientation conventions are fixed so documents are reproducible.

| Method | References | Number | Behaviour | Not supported / refused |
| --- | --- | --- | --- | --- |
| **Offset Plane** | origin plane, flat face, or construction plane | Distance (mm, signed, zero allowed) | Moves the support along its outward normal. | *Offset To Object*, resizing the patch. |
| **Plane at Angle** | straight edge or origin axis; optional reference plane or face | Angle (deg, signed) | Plane through the axis, turned about it (right-hand rule along the edge's increasing-coordinate direction). Zero is the reference plane; with none given, the plane through the axis closest to horizontal (XZ for a vertical axis). | A reference plane that does not contain the axis. Curved edges. |
| **Midplane** | two planes/faces/construction planes | — | Parallel: halfway between them. Non-parallel: the plane of equal signed distance (the bisector whose normal is *n₁ − n₂*; it contains their line of intersection). | Coincident planes ("the two planes coincide"). |
| **Plane Through Two Edges** | two straight edges or origin axes | — | Plane containing both. | Skew edges; collinear edges. |
| **Plane Through Three Points** | three box vertices or the origin | — | Plane through the points, normal by right-hand order. | Coincident points; collinear points. |
| **Tangent Plane** | a cylinder wall | Angle (deg) | Tangent to the wall at the angle measured from the cylinder's sketch X axis (counter-clockwise about its axis). | Anything but a cylinder wall; cylinders that a Move/face edit/Extrude has carried away (see below). |
| **Plane Perpendicular to Plane** | a plane/face and a straight edge or axis | — | Plane that contains the axis and stands square to the reference plane. | Axis perpendicular to the reference plane (ambiguous). |
| **Plane Along Path** | a straight box edge, or a cylinder cap circle | Position (0–100 %) | Plane perpendicular to the path at that fraction of its length (circle: of its circumference, counter-clockwise from the sketch X axis). | Sketch curves, splines, multi-edge or chained paths; circles on moved cylinders; positions outside 0–100. |

## Symbolic or fixed references

A pick becomes a **symbolic** reference — it follows edits — when an unmoved box or cylinder of the
document owns that face, edge or vertex:

- plane: `{ origin }`, `{ face: { feature, normal } }`, `{ construction: id }`
- box edge: `{ edge: { feature, faces: [a, b] } }`, box vertex: `{ vertex: { feature, faces: [a, b, c] } }`
  (faces are the bounding face keys, so the reference survives resizing)
- `{ circle: { feature, cap } }`, cylinder `{ feature }`

If the body has been moved, face-edited, extruded, rounded or changed by Combine, or the pick is not any unmoved feature's
own geometry (e.g. a cut-made edge), the pick is stored **fixed** at its current position:
`{ frame }`, `{ segment: { a, b } }`, `{ xyz }`. Such planes do not follow later edits of the body. This
mirrors the existing Box/Cylinder placement rule for faces of moved bodies.

## Combine and cached replay integration

- Planes remain in resolved-history cache keys but never enter solid builders. Editing
  an upstream/chained plane invalidates dependent solid and Combine evaluation.
- Combine-modified targets retain fixed face/edge/vertex provenance; untouched kept
  tools retain symbolic ownership. Returned picking metadata cannot mutate cached state.
- A successful plane preview can legitimately produce no solid after a downstream
  all-consuming Cut. That null mesh is authoritative, not a reason to display the
  accepted solid. A terminal plane preview instead explicitly retains the accepted
  mesh without invoking the worker. Cancel and Undo/Redo preserve these distinctions.
- `tests/construction-integration.test.js` checks cached/fresh equivalence, provenance,
  atomic refusal, null results and worker-free terminal previews.
  `tests/construction-combine-browser.js` exercises the supported-body Cut, session
  guards, sibling panels, empty preview, Cancel and history through real UI input;
  it runs in the canonical development and production browser suite.

## Axes, points and new references

Construction axes and points ([FEATURES.md](FEATURES.md), *Construction axes and points*) are features of the same command. Since they were added the
planes also take `{ construction: axisId }` wherever a line is taken, construction, vertex or sketch points wherever a point is
taken (`{ construction }`, `{ sketchPoint: { sketch, point } }`), sketch lines (`{ sketchLine }`), sketch curves and fixed circular
body edges as Plane Along Path paths (`{ sketchCurve }`, `{ curve }`), fixed cylindrical faces of any body for Tangent Plane
(`{ surface }`), and an optional point that Tangent Plane passes through. Older plane recipes are unchanged.

## Known limits

- Persistence: planes are saved with the project file (File menu).
- Planes follow the *parameters* of the feature that made their reference geometry, not later Move /
  face-edit / Extrude / Fillet edits of that body (those picks are fixed).
- Only straight box edges and cylinder cap circles are edge references; fillet-generated or other curved
  edges, and cylinder seam edges, are not selectable.
- Origin axes are picked on the drawn axis lines (short, near the origin), not from the Browser.
- Plane patch size follows the model (at least 40 mm); the patch is not resizable.
- Not built: Offset To Object, two-sided/symmetric options, plane-from-sketch, plane through a point and
  normal, 3-point from arbitrary points, naming/renaming of planes.
- The Midplane bisector choice (*n₁ − n₂*) is fixed; the other bisector is not offered.

## Where it lives

| File | Role |
| --- | --- |
| `src/construction.js` | Pure maths: reference resolution (planes, lines, points, cylinders, circles), the eight methods, validation, description, display anchor and drag handle, picking helpers |
| `src/construction-tool.js` | The command as a pure state machine (method, references, number) |
| `src/document.js` | `type: 'plane'` features: resolve (`resolveFeatures`/`resolvePlacement`), validate, equal, describe, name |
| `src/kernel.js` | Skips plane features; marks mesh faces/edges `moved` |
| `src/editor.js` | Plane previews with no dependent feature skip the worker |
| `src/viewport.js` | Construction layer (draw, pick, fit), `pickAxis/pickVertex/pickPoint` |
| `src/face-gizmo.js` | `only: 'push' | 'tilt'`, `tiltStart` for the plane arrow/arc |
| `src/construction-ui.js`, `src/main.js`, `index.html`, `src/style.css` | Session, panel, Browser folder, labels (`construction-ui.js`), timeline wiring (`main.js`) |
| `src/timeline-icons.js` | Plane glyph |
| `tests/construction.test.js`, `construction-kernel.test.js`, `construction-tool.test.js` | Maths, OCCT bodies on planes, editor atomicity, state machine |
| `tests/construction-browser.js`, `construction-run.js` | Real-pointer browser suite, reference-clear/method-switch regressions, chained preview, compact layout and screenshots (also run by `tests/browser-smoke.js`) |
