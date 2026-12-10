// Zoom-adaptive snapping for every handle drag that changes a length: a new primitive's height, diameter and corner arrows,
// the Move gizmo's arrows and plane squares (Move/Copy and a new primitive's position), the face gizmo's push arrow (Press Pull,
// face Extrude, a construction plane's offset), a profile Extrude's arrow, the Offset Face and Shell handles, a Hole's depth, a
// sketch circle's radius and a pattern's spacing. The Fillet / Chamfer handle is the exception: it follows the pointer 1:1 in
// 0.1 mm (round-drag.js), as in Plasticity, using handlePerPixel below for the rate. Pure: no DOM; the viewport is only asked how
// far a pixel is.
//
// Why: a fixed 0.1 mm step means nothing when one screen pixel covers half a millimetre (zoomed out on a 100 mm mug every pixel of
// pointer motion lands on a different, awkward value such as 81.9), and a step taken from the camera's distance to its orbit
// target (the visible grid's) ignores where the handle actually is and how the drag direction is foreshortened. So the step comes
// from how much the dragged VALUE changes per screen pixel of pointer travel at the handle, measured when the drag starts:
//
//   step = the smallest of SNAP_STEPS that spans at least SNAP_PIXELS screen pixels.
//
// The ladder is the 1-2-5 sequence from 0.1 mm (the finest a drag ever gives; type a value for anything finer) to 100 mm. With a
// 1-5 ladder alone (0.1, 0.5, 1, 5, ...) a step would be anywhere from 8 to 40 px on screen, the jump from 1 to 5 mm coming
// abruptly; 1-2-5 keeps every step between 8 and 20 px, so a drag feels the same at every zoom, and every snapped value is still a
// round number (a multiple of 0.1, 0.2, 0.5, 1, 2, 5, ...). 8 px: comfortably more than the 2-3 px a hand wobbles when it means to
// hold still, so no step is skipped or reached by accident, yet small enough that 0.1 mm is reachable once 1 mm spans 80 px
// (zoomed in on a small detail); in the default view of a small part (about 0.17 mm per pixel) a length drag moves in 2 mm.
//
// The step is decided once, at the press, and kept for the whole drag (`data-snap-step` on the handle or its gizmo says which):
// the zoom cannot change while a handle is held and the depth of the handle barely does, so re-deciding on every move would only
// let the step flicker between two rungs (and the value with it) as the handle crosses a threshold. From one drag to the next the
// same handle keeps its previous step while that step still spans HOLD_PIXELS (6 to 25 px; a fresh choice spans 8 to 20), so two
// drags at the same zoom use the same step even when the handle has moved a little nearer or farther between them: a body dragged
// away and back returns exactly to where it was, rather than one step off. Alt is free (no snapping,
// three decimals) everywhere. Rotations keep their own 5° snapping; the sketch grid and its point snapping follow the visible grid.
export const SNAP_STEPS = Object.freeze([0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100]);
export const SNAP_PIXELS = 8;
// A handle seen nearly end-on moves its value a long way per pixel; its step is never coarser than this many times the step it
// would have seen square to the view, so a foreshortened arrow gives a coarser step, not a 100 mm one.
export const MAX_FORESHORTENING = 3;
// The screen span (pixels) within which a handle's previous step is kept for its next drag.
export const HOLD_PIXELS = Object.freeze([6, 25]);

// The snap step for a drag whose value changes by `perPixel` (value units, mm) per screen pixel of pointer travel. `previous` (the
// same handle's step in its last drag) is kept while it spans HOLD_PIXELS at this scale.
export function snapStep(perPixel, pixels = SNAP_PIXELS, previous = 0) {
  if (Number.isNaN(perPixel) || !(perPixel > 0)) return SNAP_STEPS[0];
  if (SNAP_STEPS.includes(previous)) {
    const span = previous / perPixel;
    if (span >= HOLD_PIXELS[0] && span <= HOLD_PIXELS[1]) return previous;
  }
  const wanted = perPixel * pixels;
  return SNAP_STEPS.find((step) => step >= wanted * (1 - 1e-9)) ?? SNAP_STEPS.at(-1);
}

// Decimals a value on a multiple of `step` needs (0.1, 0.2, 0.5: one; 1 and above: none).
const decimalsOf = (step) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));

// `value` on the nearest multiple of `step`, written without floating-point dust (80, not 80.00000000001), halves rounded away
// from zero so a signed length snaps the same either side of zero. A step that is not positive leaves the value as it is.
export function snapLength(value, step) {
  if (!(step > 0) || !Number.isFinite(value)) return value;
  const snapped = Math.sign(value) * Math.round(Math.abs(value) / step) * step;
  return Number(snapped.toFixed(decimalsOf(step))) + 0; // +0: no negative zero
}

// The value a drag gives: snapped to `step`, or (Alt, `free`) to three decimals.
export const snapDrag = (value, step, free = false) => (free ? Math.round(value * 1000) / 1000 + 0 : snapLength(value, step));
// The value a drag from `start` by `delta` gives. No movement gives the start back untouched, so pressing a handle (a press is
// often followed by a move to the same pixel) never jumps a typed 12.3 onto the step before the pointer has moved.
export const snapFrom = (start, delta, step, free = false) => (delta === 0 ? start : snapDrag(start + delta, step, free));

// Value units per screen pixel of pointer travel along a handle. `screen` is the handle's screen vector, pixels per unit of the
// value (viewport.screenVector, or a gizmo's own); `square` is the value per pixel the handle would have square to the view,
// which bounds a foreshortened handle (MAX_FORESHORTENING). Infinity when neither says anything.
export function valuePerPixel(screen, square = Infinity) {
  const length = Math.hypot(screen?.x ?? 0, screen?.y ?? 0);
  const along = length > 1e-12 ? 1 / length : Infinity;
  return Math.min(along, square * MAX_FORESHORTENING);
}

// The snap step for a handle at world `point` whose value grows by one unit as the handle moves by the world vector `dir` (a unit
// vector for a length measured along it; a radial direction halved for a diameter). Asks the viewport for the perspective-correct
// pixel size at the handle's own depth (unitsPerPixel) and the drag direction's screen projection (screenVector). A zero `dir`
// says nothing about the rate: the pixel size alone decides.
export function handlePerPixel(viewport, point, dir) {
  const reach = Math.hypot(...dir);
  const pixel = viewport.unitsPerPixel(point);
  return reach > 1e-12 ? valuePerPixel(viewport.screenVector(point, dir), pixel / reach) : pixel;
}
// The step for that handle; `previous` is its step in the last drag (see snapStep).
export const handleSnapStep = (viewport, point, dir, previous = 0) => snapStep(handlePerPixel(viewport, point, dir), SNAP_PIXELS, previous);
