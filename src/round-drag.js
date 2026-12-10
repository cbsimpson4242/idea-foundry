import { SNAP_PIXELS, snapLength, snapStep } from './drag-snap.js';

// How a drag of a Fillet / Chamfer handle (round-gizmo.js) turns pointer travel into a size. Pure: no DOM.
//
// Why not the plain zoom-adaptive snapping every other length handle uses (drag-snap.js)? A round is small next to the part it
// sits on: zoomed out on a 300 mm flange one pixel covers about 0.9 mm, so drag-snap picks a 10 mm step and a 6 px drag gives a
// 10 mm fillet on a 40 mm counterbore, which the kernel refuses. Rounds are wanted in single millimetres at any zoom, so:
//
//   - the step is drag-snap's choice (decided at the press, kept for the drag, 0.1 / 0.2 / 0.5 mm when zoomed in close) but never
//     coarser than ROUND_MAX_STEP (1 mm);
//   - each step takes at least SNAP_PIXELS (8 px) of pointer travel, so zoomed out the size grows slower than the pointer moves
//     (the handle is still drawn at its size, so it falls behind the pointer); zoomed in, where a step already spans 8 px or more,
//     the size follows the pointer as before;
//   - the first value off zero is ROUND_FIRST_SIZE (1 mm), then on by the step (1, 1.1, 1.2 ... or 1, 2, 3 ...): sizes below 1 mm
//     are typed, not dragged;
//   - the value is signed, as the original one-handle gizmo's was: positive a fillet, negative a chamfer, zero neither. The ladder
//     is the same on both sides, so a drag goes ... -2, -1, 0, 1, 2 ... through zero without sticking there.
//
// A drag from an existing size continues from it (no jump on press); a size off the rungs (typed, or a new round's start size
// made smaller for a thin wall, round-start.js) stays as it is until the pointer has gone far enough to reach the next rung either
// way, so the first move never jumps. Alt gives free values (three decimals) at the same rate.
export const ROUND_MAX_STEP = 1;
export const ROUND_FIRST_SIZE = 1;

// { step, rate } for a round handle whose size changes by `perPixel` mm per screen pixel along it (drag-snap.js handlePerPixel).
// `rate` is mm of size per pixel of pointer travel along the handle; `previous` is the handle's step in its last drag.
export function roundDragScale(perPixel, previous = 0) {
  const step = Math.min(snapStep(perPixel, SNAP_PIXELS, previous), ROUND_MAX_STEP);
  const along = Number.isFinite(perPixel) && perPixel > 0 ? perPixel : Infinity;
  return { step, rate: Math.min(along, step / SNAP_PIXELS) };
}

// The ladder: `position` (mm along a straight scale on which one step is one rung) to a size. Rung 0 is zero, rung ±1 is
// ±ROUND_FIRST_SIZE, every further rung one step more.
export function ladderValue(position, step) {
  const rung = Math.round(Math.abs(position) / step + 1e-9);
  if (!rung) return 0;
  return snapLength(Math.sign(position) * (ROUND_FIRST_SIZE + (rung - 1) * step), step);
}
// Where a size sits on that scale (the inverse of ladderValue on the rungs). A size between zero and the first rung (typed, say
// 0.5 mm) sits proportionally between rungs 0 and 1, so a drag from it reaches 1 mm or zero within one step either way.
export function ladderPosition(value, step) {
  if (!Number.isFinite(value) || value === 0) return 0;
  const size = Math.abs(value);
  return Math.sign(value) * (size >= ROUND_FIRST_SIZE ? size - ROUND_FIRST_SIZE + step : (size / ROUND_FIRST_SIZE) * step);
}

// The signed size a drag from `start` gives after `travel` pixels of pointer travel along the handle (negative: back towards and
// past zero). No travel gives `start` back untouched, so pressing a handle never moves a typed size; a start between two rungs
// holds until the pointer reaches one of them (rather than snapping to the nearest rung on the first pixel), and each rung after
// it comes a whole step further on.
export function roundDragValue(start, travel, { step, rate }, free = false) {
  const from = Number.isFinite(start) ? start : 0;
  if (!travel || !Number.isFinite(travel)) return from;
  if (free) return Math.round((from + travel * rate) * 1000) / 1000 + 0;
  const origin = ladderPosition(from, step);
  const position = origin + travel * rate;
  if (Math.ceil(origin / step - 1e-9) === Math.floor(origin / step + 1e-9)) return ladderValue(position, step);
  // Off the rungs: each rung is taken when the pointer reaches it, so the start holds until then and the rungs after it come a
  // whole step apart.
  const rung = travel > 0 ? Math.floor(position / step + 1e-9) : Math.ceil(position / step - 1e-9);
  if (travel > 0 ? rung * step <= origin : rung * step >= origin) return from;
  return ladderValue(rung * step, step);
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
