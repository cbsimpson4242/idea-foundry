# Core solid analyses

Section Analysis, Interference and Center of Mass share the Analysis store and a separate lazy OCCT worker. The model's features, history and modeling-worker caches remain untouched. Cancel terminates only the read-only worker; new work recreates it. Requests snapshot the document and parameters, queue only the newest request, and fence obsolete replies by document and request generation.

## Section Analysis

Choose an origin plane or construction plane in the panel, or pick a flat face. Offset and two angles rotate about the support's local axes; Flip reverses the retained halfspace. Keep points satisfying dot(point − origin, normal) ≤ 0. Fields and the three drag handles preview without committing. OK adds or edits a Browser item; Cancel restores the previously retained view.

**Moving the plane is immediate.** Every change (a handle drag, a typed or stepped Offset or Angle, Flip) hands the new planes to the viewport in the same task, so the model is clipped at the new place in the next frame. Until the exact caps for those planes arrive, the viewport fills the cut itself from the displayed model on the GPU (stencil caps: per plane, the shown solid bodies clipped by that plane count back faces up and front faces down in the stencil buffer; a square on the plane in the section's colour and hatch is drawn where the count is not zero, clipped by the other planes). The area then reads *updating…*, never the previous plane's number. The exact caps, outlines and area replace that picture when they come. While the plane keeps moving, a newer plane supersedes the waiting one (at most one older calculation finishes privately); the analysis worker and the exact bodies it holds are kept.

**Snapping.** Dragging ↕ moves the Offset in whole millimetres, the two angle handles in whole degrees: the resulting value is snapped, so a typed −81.317 dragged lands on −81, −82, … **Alt** drags freely (three decimals), as every other handle drag does. In the Offset and Angle fields, Arrow Up / Down go to the next whole millimetre or degree; typed decimals are kept exactly as typed (the fields accept any value).

**OK keeps the exact cut.** OK can be pressed while the exact caps are still being computed: the panel says *Finishing the section…*, waits for them, then keeps the section; nothing provisional is saved.

Multiple visible section items clip together. OCCT computes their actual cap faces, outlines and areas, preserving holes and oblique cuts: for each plane, the common of each solid with one flat face on that plane, trimmed to the other planes' kept sides, and only those faces are meshed (`src/solid-analysis.js`). A body whose bounding box lies wholly on one side of a plane is not cut there (`src/section-rules.js` `boundsSide`); where a plane lies on one of a body's own flat faces, that face counts only where the body is on the kept side, as the clipped solid has it. The areas equal those of the whole solid clipped by a half-space (`tests/solid-analysis.test.js` compares the two); on a large assembly of 33 bodies a cut took 37–300 ms instead of 0.6–3.6 s. Empty caps after full exclusion are authoritative. Hatch and color are display controls; the section area reports the sum over all active planes and bodies. Original B-rep geometry is never replaced with a display cut.

Every solid face, edge, vertex, depth, body and navigation-pivot ray honors clipping. Caps occlude geometry and can identify a body, but are not original model faces and cannot be measured as such. Reference origin and construction planes remain usable. Section-display triangles are excluded from the model triangle counter.

Origin references stay symbolic. Construction references follow their resolved feature. Until persistent B-rep naming exists, a picked flat face conservatively retains its whole source document revision: any document edit makes that reference stale. Nothing is rebound by face index or nearest plane. Undo restores the original reference, or Edit allows selecting a new plane.

## Interference

Select at least two bodies from the canvas, Browser or panel. Compute enumerates unique pairs, reporting actual progress. Positive-volume results use exact OCCT common volumes and display the actual overlap mesh in red. Optional coincident face contacts are separate zero-volume results with exact shared-face area; isolated edge/point contact is not a face contact. Sort by volume or body names; selection follows stable body-pair identity. Cancel clears temporary results and stops the worker without restarting modeling.

There is a 25,000-pair budget. This tool does not remove model volume or create history features.

## Center of Mass

Select solid bodies to display their exact volume-weighted center. The app has no material-density model, so results explicitly assume uniform density and return no physical mass. Overlapping separate bodies each contribute their own volume.

OK retains the marker in Analysis. Its world coordinates can be copied. The marker is a named Measure snap point even inside a solid, while it is visible and current. Hiding/deleting/updating the analysis removes obsolete Measure selections and snaps. Missing bodies mark the item stale; Undo restores its original references.

## Browser and editing

Retained items offer eye, Edit (name button or context menu) and Delete. They live outside modeling Undo/Redo. Their references remain immutable until the user explicitly edits the analysis. Changes drop obsolete results, recompute visible current items, and suppress overlays during pending modeling previews.

These items are retained only in this browser session. There is no save/export format in the application.

## Implementation and verification

- `solid-analysis.js`: exact geometry queries; `analysis-geometry.js`: frame and reference rules.
- `analysis-client.js`: isolated lazy worker, snapshots, newest-only queue and cancellation.
- `solid-analysis-ui.js`: dialog lifecycle, read-only picks, batching, retained updates.
- `analysis-view.js` and viewport integration: clipping, exact caps, hatch shader, overlap meshes, center markers and disposal.
- `npm test`: geometry, workers, retained state, clipping rays, resource disposal and modeling regressions.
- `npm run test:browser:analysis`: real mouse/keyboard development and production core flow.
- The same flow runs in the regression gate (`npm run test:browser:all`, suite `analysis`).

Full Fusion Inspect is not yet complete. Surface analyses, manufacturing checks and assembly/mesh/component-dependent tools are subsequent work; no placeholders are counted as implemented.
