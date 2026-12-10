// How a drag of a Fillet / Chamfer handle (round-gizmo.js) turns pointer travel into a size. Pure: no DOM.
//
// Pointer-true, as in Plasticity: the size follows the pointer 1:1 along the handle's line, so the handle stays under the pointer
// at every zoom. `perPixel` is how many millimetres of size one screen pixel of pointer travel along the handle is worth at the
// handle (drag-snap.js handlePerPixel: perspective-correct at the handle's depth, and bounded for a handle seen nearly end-on).
// The value is rounded to ROUND_DRAG_STEP (0.1 mm) so the numbers stay tidy; Ctrl rounds to whole millimetres (ROUND_WHOLE_STEP);
// Alt, as everywhere in the app, gives free values (three decimals). There is no minimum first value and no rate limit: a size
// that is too large for the geometry is held at the largest one that fits (round-limit.js) instead of being kept from the drag.
// The value is signed: positive a fillet, negative a chamfer, zero neither, so a drag runs through zero from one to the other.
export const ROUND_DRAG_STEP = 0.1;
export const ROUND_WHOLE_STEP = 1;

// The rounding a drag uses with these modifier keys: { step, decimals } (the gizmo publishes `step` as data-snap-step).
export function roundDragRounding({ whole = false, free = false } = {}) {
  if (free) return { step: 0.001, decimals: 3 };
  return whole ? { step: ROUND_WHOLE_STEP, decimals: 0 } : { step: ROUND_DRAG_STEP, decimals: 1 };
}

// The signed size a drag from `start` gives after `travel` pixels of pointer travel along the handle (negative: back towards and
// past zero). No travel gives `start` back untouched, so pressing a handle never moves a typed size such as 2.37, and a start off
// the step (typed, or a smaller start for a thin wall, round-start.js) never moves against the pointer: it holds until the rounded
// size passes it the way the pointer goes.
export function roundDragValue(start, travel, perPixel, { whole = false, free = false } = {}) {
  const from = Number.isFinite(start) ? start : 0;
  if (!travel || !Number.isFinite(travel) || !(perPixel > 0) || !Number.isFinite(perPixel)) return from;
  const { step, decimals } = roundDragRounding({ whole, free });
  const value = from + travel * perPixel;
  // Halves rounded away from zero, so a signed size rounds the same either side of zero; no negative zero.
  const rounded = Math.sign(value) * Math.round(Math.abs(value) / step + 1e-9) * step;
  const result = Number(rounded.toFixed(decimals)) + 0;
  return (travel > 0 ? result < from : result > from) ? from : result;
}

// A handle dragged through zero turns the round into the other `kind`, as the panel's Type buttons do, keeping what it can.
// `session` is { kind, chamferType, radiusType } now; `start` the same at the press plus `equal` (every set's two sizes were the
// same there, or B was not shown); `dragged` is 'a' or 'b'. Returns the new { kind, chamferType, radiusType } and `follow`: B
// follows A again (its text becomes A's and it is no longer set on its own).
//   to a chamfer: handle B dragged, or sizes that differed at the press, give Two Distances (both sizes kept); equal sizes give
//     Equal Distance, or Distance and Angle again if that is what this session's chamfer was; a drag that began on a chamfer gets
//     its own chamfer type back. Only Two Distances has a size B of its own.
//   to a fillet: the radius type is the session's (a chamfer never changes it; Constant when B is the handle dragged, as only a
//     Constant fillet has a size B); after Two Distances both sizes stay, after Equal Distance or Distance and Angle B follows A.
export function roundKindSwitch(session, start, kind, dragged) {
  if (kind === session.kind) return { kind, chamferType: session.chamferType, radiusType: session.radiusType, follow: false };
  if (kind === 'chamfer') {
    const chamferType = dragged === 'b' ? 'two'
      : start.kind === 'chamfer' ? start.chamferType
        : !start.equal ? 'two' : session.chamferType === 'angle' ? 'angle' : 'equal';
    return { kind, chamferType, radiusType: session.radiusType, follow: chamferType !== 'two' };
  }
  const two = session.chamferType === 'two';
  return { kind, chamferType: session.chamferType, radiusType: two && dragged === 'b' ? 'constant' : session.radiusType, follow: !two };
}

// Follow mode, as in Plasticity's Fillet: D (fillet distance) or C (chamfer distance) makes the size follow the pointer with no
// button held, from where the pointer was when the key was pressed, until a click fixes it. The size runs from the one it had
// (`start`, either sign: only its magnitude is kept) by the pointer's travel along the handle's line, pointer-true and rounded as
// a drag is (roundDragValue): D grows outwards and gives a fillet, C grows back through the edge and gives a chamfer. The key
// chooses the kind, so the value never crosses zero into the other one; it stops at zero. -> the signed value (> 0 fillet,
// < 0 chamfer, 0 none).
export function roundFollowValue(start, travel, perPixel, mode, keys = {}) {
  const sign = mode === 'chamfer' ? -1 : 1;
  const magnitude = roundDragValue(Math.abs(Number.isFinite(start) ? start : 0), sign * (Number.isFinite(travel) ? travel : 0), perPixel, keys);
  return sign * Math.max(0, magnitude) + 0;
}

// The A key (chamfer angle), as in Plasticity: the angle follows the pointer turning about the handle's anchor on screen, from the
// angle it had (`start`, degrees) by the turn (`turn`, radians, counter-clockwise positive), until a click fixes it. Whole degrees;
// Ctrl rounds to 5°, Alt is free (0.1°). Kept strictly between 0° and 90°, as a Distance and Angle chamfer needs.
export const ROUND_ANGLE_MIN = 1;
export const ROUND_ANGLE_MAX = 89;
export function roundFollowAngle(start, turn, { whole = false, free = false } = {}) {
  const from = Number.isFinite(start) ? start : 45;
  const step = free ? 0.1 : whole ? 5 : 1;
  const value = from + (Number.isFinite(turn) ? turn : 0) * 180 / Math.PI;
  const rounded = Number((Math.round(value / step) * step).toFixed(1));
  return Math.min(ROUND_ANGLE_MAX, Math.max(ROUND_ANGLE_MIN, rounded)) + 0;
}
