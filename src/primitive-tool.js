import { DEFAULT_HEIGHT } from './box-params.js';
import { NAMED_PLANES } from './frames.js';
import { supportCenter } from './face-center.js';
import { PRIMITIVES } from './primitives.js';

// The creation command for any primitive, as a pure state machine: choose a support
// (origin plane or flat face), click the anchor (a box's first corner, a cylinder's
// centre), size the footprint (pointer or typed values), then hand over to the edit
// session (height, handles, the panel). What "anchor" and "size" mean comes from the
// primitive's `sketch` descriptor. It owns no DOM, kernel or history.
//
// A support is `{ plane, placement }`: the concrete plane to draw on and the symbolic
// placement stored in the feature. A bare origin-plane name is accepted for both.
const PROMPTS = { plane: 'Select a plane or face' };

export function toSupport(candidate) {
  if (typeof candidate === 'string') {
    return Object.hasOwn(NAMED_PLANES, candidate) ? { plane: candidate, placement: { origin: candidate } } : null;
  }
  return candidate && candidate.plane && candidate.placement ? { ...candidate } : null;
}

export function createPrimitiveTool(type) {
  const { sketch: spec } = PRIMITIVES[type];
  let phase = 'idle';
  let hover = null;
  let support = null;
  let corner = null;
  let size = [...spec.initialSize];
  let typed = false;

  const reset = () => { hover = null; support = null; corner = null; size = [...spec.initialSize]; typed = false; };
  const snapshot = () => ({
    phase, hover: hover && { ...hover }, plane: support?.plane ?? null, placement: support?.placement ?? null,
    support: support && { ...support }, faceCenter: supportCenter(support), corner: corner && [...corner], size: [...size], typed,
    prompt: PROMPTS[phase] || spec.prompts[phase] || '',
  });

  return {
    get state() { return snapshot(); },
    start() { reset(); phase = 'plane'; },
    cancel() { reset(); phase = 'idle'; },
    hoverPlane(candidate) { if (phase === 'plane') hover = toSupport(candidate); },
    choosePlane(candidate) {
      const chosen = toSupport(candidate);
      if (phase !== 'plane' || !chosen) return false;
      support = chosen; hover = null; phase = 'corner';
      return true;
    },
    // Placement "×": forget the support and sketch but stay in the command.
    clearPlane() {
      if (phase === 'idle') return;
      reset(); phase = 'plane';
    },
    move(point) {
      if (phase === 'size' && !typed) size = spec.sizeFrom(corner, point);
    },
    // Returns 'corner' when the anchor was placed, 'rectangle' when sizing finished.
    click(point) {
      if (phase === 'corner') {
        corner = [...point]; size = [...spec.initialSize]; typed = false; phase = 'size';
        return 'corner';
      }
      if (phase === 'size') {
        if (!typed) size = spec.sizeFrom(corner, point);
        if (!spec.valid(size)) return false;
        phase = 'edit';
        return 'rectangle';
      }
      return false;
    },
    // Typed sizes replace pointer sizing until the command ends; NaN keeps the old value.
    type(...values) {
      if (phase !== 'size') return false;
      typed = true;
      size = size.map((current, index) => (Number.isFinite(values[index]) ? values[index] : current));
      return true;
    },
    commitTyped() {
      if (phase !== 'size' || !spec.valid(size)) return false;
      phase = 'edit';
      return true;
    },
    // The footprint on the support plane, e.g. { plane, u, v, length, width }.
    sketch() {
      return support && corner ? { plane: support.plane, u: corner[0], v: corner[1], ...spec.fields(size) } : null;
    },
    // A new-body feature (without an id) once the footprint is sized.
    toFeature(height = DEFAULT_HEIGHT) {
      const extra = PRIMITIVES[type].extra ? PRIMITIVES[type].extra(size, height) : { height };
      return phase === 'edit'
        ? { type, operation: 'new', placement: support.placement, u: corner[0], v: corner[1], ...spec.fields(size), ...extra }
        : null;
    },
  };
}
