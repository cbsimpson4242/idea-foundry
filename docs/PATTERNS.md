# Fusion-style patterns — acceptance inventory

## Scope

Solid-body and modeling-feature Rectangular Pattern, Circular Pattern and Pattern on Path, plus Rectangular and Circular Pattern inside sketches. This is not a claim of complete Autodesk Fusion parity.

## Shared interaction acceptance

- [x] Fusion-style menu/ribbon entry, proper contextual sketch entry.
- [x] Explicit multi-object selection; editable selection fields and clear/remove affordances.
- [x] Real OCCT solid previews, coalesced asynchronous updates, no stale replies after cancellation or another session.
- [x] Exact typed values and synchronized on-canvas drag controls; no camera movement during owned drags.
- [x] Per-instance suppression checkboxes, stable identity through edits, original instance preserved.
- [x] Enter/OK accepts exactly one history step; click-away, Tab, Fit/orbit and drag release do not accept.
- [x] Escape/Cancel restores previous accepted geometry and releases command guards.
- [x] Timeline icon and re-edit for solid patterns; editable pattern glyph in sketches.
- [x] Upstream source edits update instances and downstream features; topology/reference loss refuses atomically.
- [x] Invalid quantities, coincident copies, nonfinite values, zero spacing, missing selections/references and unreasonable counts produce retryable diagnostics.
- [x] Desktop and compact panels, handles and checkboxes are visible, hittable and not overlapping navigation controls.
- [x] Existing primitive, Move, face Extrude, profile Extrude, Fillet/Chamfer, Combine, construction, sketch and navigation workflows retain their gates.

## Solid Rectangular Pattern

- [x] Bodies and modeling features are separate modes; selected timeline features are not replaced by their owning entire body.
- [x] One or two selectable directions, including non-world-axis directions; each direction has independent quantity and distance.
- [x] Spacing versus overall Extent; one-direction versus Symmetric; signed distance/reversal behavior matches the selected controls.
- [x] Grouped selections, actual cuts/joins and downstream modeling on generated bodies.

## Solid Circular Pattern

- [x] Origin/linear axis, selected straight geometry, circular rims/cylindrical geometry and sketch references resolve the actual world axis (not an assumed origin axis).
- [x] Quantity, Full/Partial/Symmetric distribution, signed angle and nonduplicated full-circle seam.
- [x] Off-origin and tilted support geometry qualified through real picks.
- [x] Bodies and modeling features, including repeated cuts/joins.
- [x] Reported speaker-baffle case (`tests/pattern-feature-pick-browser.js`, `tests/face-provenance.test.js`): a Ø209 × 10 mm disk with one hole near its rim, made by Create > Hole, by a Cylinder with operation Cut or by a sketch circle extruded as Cut. Object Type = Features, a click on the hole's wall selects the hole's feature, the disk's cylindrical face is the axis, Quantity 8 over Full 360° gives 8 exact through-holes in the one disk (checked by exact volume, and in the kernel test by the 8 cylindrical walls 92 mm from the disk's axis), at the origin and off-origin on a tilted plane.

## Picking features on the canvas (Object Type = Features)

As in Fusion, with Object Type = Features and the Objects field armed, a click on any face of the model selects the feature that made that face; a second click on one of its faces removes it again. Timeline clicks keep working. The Objects chips name the features as the timeline does (`Hole 1`, `Cylinder 2`, `Extrude 1`), the timeline shows each chosen step pressed, and the viewport tints every face of the chosen features. Hovering tints the faces of the feature a click would pick and names it in the prompt and the pointer tooltip (`Feature: Hole 1 (click to select)`). The Objects field is armed when Pattern opens with nothing selected (with a preselection the next reference field is armed, as before). Changing Kind keeps Objects and Object Type; changing Object Type empties Objects (bodies and features are different objects) and arms it.

How a face's feature is found (`faceFeature` in `src/kernel.js`, geometry in `src/face-provenance-kernel.js`): exact OCCT geometry only, never the display tessellation or the older flat-face `ref` matching.

- The history before the pattern is replayed once and, per body, what each step made is recorded as exact shapes in world space: the exact operation tools of New, Join and Intersect primitives, face and profile extrudes, revolves, sweeps, lofts and pipes; for every other step that changes material (Cut primitives and extrudes, Hole, fillets and chamfers, face edits, Shell, Thread, Features patterns, ...) its exact material delta, the Boolean difference of the bodies before and after it (a Cut or Hole only the removed part); a body a step creates out of nothing (a New body, a Mirror or Bodies-pattern copy, a Move's copy) as a whole. A cut's pieces and bodies merged by a Join inherit what their sources had. Combine makes no surface of its own: the faces it leaves resolve to the steps that made its target and tool bodies. A Move or joint carries a body's records with it (its exact rigid motion, from the body's pose).
- A face belongs to the latest step of its body whose shapes hold every one of up to five exact sample points of the face: points of the face's own surface, each checked to lie inside the face's trimmed boundary by an exact distance query, matched within 1e-4 mm.
- So hole walls, counterbore and countersink faces, drill-point cones and hole floors resolve to their Hole; the wall and floor of a Cut cylinder or an Extrude Cut to that cut; the faces of a Join or New boss to the boss; the base disk's own faces to the disk's primitive (selecting it is allowed, as in Fusion). Faces of a body copied by a pattern, and holes a Features pattern made, resolve to the pattern; the seed keeps its own steps.
- A face no single step made says so instead of guessing: a face the kernel merged from two steps' surfaces (two flush boxes' common top) answers "made by more than one feature (Box 1, Box 2)", a face of an imported mesh body has no exact faces, and a face made by a pattern or a Move's copy names that step and why it cannot be a feature object here. Each asks for the intended feature in the timeline.

Cost and caching: nothing is added to ordinary evaluations or previews (the mesh is unchanged). The first question about a document (asked when Object Type becomes Features, then on hover and click) replays that document once on the modeling worker with what each step made; later questions about it read the cached answers (the faces of a body are classified together, once). Measured in Node on one development machine: the baffle (2 steps) 48–55 ms for the first question against 222–257 ms for a cold evaluation; a disk with 24 cuts and bosses (25 steps, 35 faces) about 1.2 s for the first question, the same as its cold evaluation; every later question under 0.5 ms. One document is kept (the last asked); the panel keeps answers per input model.

Limits: the match is coincidence of surfaces within 1e-4 mm, so a later step whose own tool boundary exactly covers an earlier face (for example a Join tool sitting exactly on an existing face) is taken as the step that made it (the latest wins), and two steps whose surfaces exactly coincide over a whole face cannot be told apart beyond "latest". While the first question replays a long history, a preview asked at the same moment waits for it. A Features pattern selecting a pattern feature or a Move is still not supported; such a pick explains why.
- [x] Axis selector (reported cup-and-pin case, `tests/pattern-axis-browser.js`): a cylindrical, conical or toroidal face of any body, a circular or arc edge, a straight edge, a sketch line/circle/arc, a construction axis and the origin axes. The Axis field stays armed until another field is clicked (clicking its Select button never disarms it), so clicks on a body pick the axis and never add the body to Objects; hover highlights the face or edge and draws the axis it gives; the chip names the pick with a clear (×); OK without an axis says what to select and arms the field.
- [x] Face and edge axes are parametric (stored as the face centre / edge coordinates plus the guarded topology of the `face-axis` / `edge` LineRefs of `src/move-refs.js`, resolved by `src/move-kernel.js` for Pattern, Revolve, Move and joints): the pattern follows the referenced body through resize and move (primitive position or a Move before the pattern), Undo/Redo, timeline re-edit and Save/Open; a face that disappears is a repairable timeline error. 25 copies about the cup wall preview in about 1 s (Bodies; Features as new bodies) and 3.5 s (Features joined into the cup) in the development browser.

## Booleans of a Features pattern and Speed Up Pattern

- [x] A new Features pattern combines its Booleans (one Boolean per changed body); the Booleans row still offers One per instance. Existing steps and files keep one Boolean per instance (an absent choice), building exactly as before.
- [x] Combined is offered and stored only where it applies (steps all Cut or all Join, and not refused by the kernel on the shown preview): a new pattern of a Fillet or a new body stores no choice and keeps the file version.
- [x] Speed Up Pattern on a Features pattern's timeline menu, and Speed Up Patterns (Modify menu, command palette) for every eligible step: the document is built with the step combined and compared exactly with the document as it is (bodies, volumes, areas, bounding boxes, centres of mass, faces as a set, validity; every later step building; sketch projections, joints, face appearances). Only steps that pass change, together, as one Undo step; the others are named with the reason.
- [x] A later step that names a renumbered face by its number refuses the conversion (it would fail, or a body would change); one that finds its face another way (a plane, a primitive face) lets it through.
- [x] The check can be cancelled (the note's Cancel, or Esc with no command open): nothing changes, and an edit waiting behind it goes first. An engine replaced during a check ends it with a note; it is never started over silently.
- [x] One quiet, dismissible hint per document per session when opening or rebuilding spends 3 s or more in an eligible pattern.
- Fusion has no counterpart: its Optimized compute is a different thing (this tool offers Identical only). The name says what the command does. Contract: [PATTERN_CONTRACT.md](PATTERN_CONTRACT.md#speeding-up-existing-patterns).

## Solid Pattern on Path

- [x] Select existing sketch or body-edge geometry; connected line/arc/circle paths use real arc length, not index-based sampled point spacing.
- [x] Quantity, Spacing/Extent, start-point percentage offset, One Direction/Symmetric and reverse direction.
- [x] Identical orientation versus Path Direction; tangent changes and closed-path seam behavior have explicit geometric tests.
- [x] Source-to-path offset is retained; path selection does not consume or modify the reference body/sketch.
- [x] Body and feature modes, source/path edits and downstream modeling are qualified.

## Sketch Rectangular/Circular Patterns

- [x] Existing line, circle and arc selections, including multi-entity closed loops and construction flags.
- [x] Rectangular: one/two directions, counts, distances, Spacing/Extent and One Direction/Symmetric.
- [x] Circular: selectable center, quantity and Full/Angle/Symmetric.
- [x] Materialized editable sketch geometry remains linked to its pattern recipe, not loose one-shot duplicates.
- [x] Source dimensions, point movement and radius changes propagate to copies. Constraint conflicts are refused without changing the accepted draft.
- [x] Stable surviving entity IDs through count/suppression edits; deletion has explicit cascade/refusal semantics.
- [x] Draft Undo/Redo, pattern reopen/edit/delete, Finish/Cancel and document Undo/Redo are separate and correct.
- [x] Repeated closed loops produce selectable profiles and exact downstream Extrude; upstream pattern-only edits rebuild them.
- [x] Origin, offset and tilted-plane sketches behave consistently.

## Agreed exclusions

Face-pattern object mode, component patterns, construction-geometry object mode, every Fusion compute mode (Optimized/Identical/Adjust), and a new sketch-only Pattern on Path variant are outside this tool's scope. Do not expose unsupported controls as working, but do not use these exclusions to narrow bodies/features/path/sketch acceptance above. Unsupported existing sketch-profile intersections stay diagnosed; this tool is not permission to invent polygonal replacement geometry.

## Status

All five command families are implemented and exercised in development and
production builds. Checked items are supported by combined backend and real-pointer
tests, not a separate browser fixture for every Cartesian combination. The dedicated
pattern browser runner (`npm run test:browser:pattern`), the browser smoke runner
and the sketch browser runner cover them, together with the unit tests in `npm test`.

### Open numerical equivalence gate (not silently waived)

- [ ] Exact Autodesk symmetric quantity/extent parity from a trusted numeric Fusion
  fixture. Current solid total/seed-first and sketch per-side semantics are explicit
  in the UI/contracts. Even solid counts are not centered. Candidate controls/formulas
  are exercised; exact Fusion numeric equivalence is not claimed.

Identical compute only. Feature-face picks resolve exactly (see "Picking features on the canvas"); faces no single feature made ask for a timeline selection;
exact body references refuse after geometry loss rather than drifting.

Reference: Autodesk Fusion Pattern reference,
https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-REF-PATTERN.htm .
Reference descriptions are not proof of exact candidate parity.
