import { handlePerPixel, handleSnapStep, snapFrom } from './drag-snap.js';
import { roundDragRounding, roundDragValue, roundFollowAngle, roundFollowValue } from './round-drag.js';
import { roundHandleReach } from './round-handle.js';

const SVG = 'http://www.w3.org/2000/svg';
// A handle rides at least this many pixels off the edge when its size is zero, so it never hides the edge it belongs to.
const OFFSET_PX = 26;
// ...and further out along its line where that line is seen close to the edge, until its disc's centre is CLEAR_PX from the
// edge's line (its hit disc, radius 17, then stays clear of the edge), but no more than MAX_OFFSET_PX (round-handle.js
// roundHandleReach). The offset depends only on the view, so dragging never makes the handle jump.
const CLEAR_PX = 26;
const MAX_OFFSET_PX = 80;
// Two handles whose discs would touch are pulled apart sideways by this much.
const SEPARATE_PX = 24;
const MIN_APART_PX = 22;

// The fillet/chamfer handles, an SVG overlay like the Move gizmo (also Offset Face's distance handle, modify-ui.js). Each handle
// sits by an edge on a line that is a model direction (round-handle.js: the one handle on the line bisecting the two faces,
// pointing out of the material; A and B along each face), so what a drag means never depends on how the camera is turned;
// dragging it along that line, measured from the press, sets its value as a signed number: outwards (positive) a fillet, back
// past the edge (negative) a chamfer, as in Plasticity.
// `snapping`: 'pointer' (Fillet / Chamfer, round-drag.js): the value follows the pointer 1:1 so the handle stays under it, rounded
// to 0.1 mm; Ctrl (or Cmd) rounds to whole millimetres. 'adaptive' (Offset Face): drag-snap.js's zoom-adaptive step. Alt is free
// (three decimals) either way. The host's `data-snap-step` is the rounding in use. It owns no state.
//   update({ handles: [{ id, anchor, dir, along, value, label, single, held }], disabled, kind })
//       dir is the world displacement of one unit of the value; along (optional) the edge's direction at the anchor, which the
//       handle keeps clear of; value is signed (a chamfer's is negative and its handle is drawn on
//       the far side of the edge); no anchor or dir hides the handle. `single`: the one Fillet / Chamfer handle (no letter);
//       `held`: the value is held at the largest size that fits (data-held on the handle)
//   onStart(id) -> boolean   whether a drag may begin (the caller starts its session there)
//   onChange(id, value)      the signed value: > 0 fillet, < 0 chamfer, 0 neither (the caller switches the kind)
//   onEnd(id, { cancelled, follow })  cancelled: the drag did not end with the button released (or a follow did not end with a
//                            click or endFollow); follow: it was a follow (key) rather than a drag
//   update({ fieldAt: id }) hides that handle's label while the typed field (gizmo-field.js) shows its value; spot(id) and
//   obstacles() say where the handle is drawn and what the field keeps clear of
// Follow mode (Plasticity's D, C and A keys): follow(id, { x, y, mode, angle }) starts a drag with no button held, from the pointer
// at (x, y) (client pixels), through the same onStart / onChange / onEnd; 'fillet' and 'chamfer' set the size (round-drag.js
// roundFollowValue), 'angle' the chamfer angle, turning about the handle's anchor from `angle` degrees (onAngle(id, degrees)).
// A left click anywhere fixes the value (the click selects nothing); endFollow() does the same from a key. The host carries
// data-follow while it lasts.
export function createRoundGizmo(host, viewport, { onStart = () => true, onChange = () => {}, onAngle = () => {}, onEnd = () => {}, snapping = 'pointer' } = {}) {
  const make = (name, attributes = {}, parent = host) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  };
  const parts = new Map();
  let drag = null;
  // The adaptive step of the last drag, kept for the next one while it still suits the zoom (drag-snap.js).
  let lastStep = 0;
  // Where each shown handle's disc is ({ x, y, away }: away is the drag direction on screen) and boxes around what is drawn, in
  // host pixels, for the typed field (gizmo-field.js); rebuilt by every update.
  let spots = {};
  let boxes = [];
  let state = { handles: [], disabled: false, kind: 'fillet' };

  function part(id) {
    if (parts.has(id)) return parts.get(id);
    const guide = make('line', { class: `rg-guide rg-${id}` });
    const anchorDot = make('circle', { class: `rg-anchor rg-${id}`, r: 3.5 });
    const handle = make('g', { class: `gz-handle rg-handle rg-${id}`, 'data-handle': `round-${id}`, role: 'slider', 'aria-label': `Drag to size side ${id.toUpperCase()}; back past the edge for a chamfer` });
    const hit = make('circle', { class: 'rg-hit', r: 17 }, handle);
    const disc = make('circle', { class: 'rg-disc', r: 9 }, handle);
    const arrows = make('path', { class: 'rg-arrows' }, handle);
    const letter = make('text', { class: 'rg-letter', 'text-anchor': 'middle' }, handle);
    letter.textContent = id.toUpperCase();
    const text = make('text', { class: `rg-label rg-${id}` });
    const entry = { id, guide, anchorDot, handle, hit, disc, arrows, letter, text };
    handle.addEventListener('pointerdown', (event) => press(entry, event));
    handle.addEventListener('pointermove', (event) => { if (!drag?.follow) move(event); });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, release);
    parts.set(id, entry);
    return entry;
  }

  const live = (id) => state.handles.find((handle) => handle.id === id);
  // Pixels per unit of the size along its direction at the anchor, as a screen vector.
  function scaleOf({ anchor, dir }) {
    let vector = viewport.screenVector(anchor, dir);
    if (Math.hypot(vector.x, vector.y) < 1e-3) vector = { x: 0, y: -1 / Math.max(viewport.unitsPerPixel(anchor) / Math.max(Math.hypot(...dir), 1e-9), 1e-9) };
    return vector;
  }
  const usable = (handle) => Boolean(handle?.anchor && handle?.dir);

  // Drag frames re-place the same SVG every frame: write an attribute, flag or text only when it changes, so unchanged parts
  // do not dirty style and layout.
  const attr = (element, name, value) => { const text = String(value); if (element.getAttribute(name) !== text) element.setAttribute(name, text); };
  const flag = (element, name, on) => { if (element.hasAttribute(name) !== on) element.toggleAttribute(name, on); };
  const data = (element, key, value) => { if (element.dataset[key] !== value) element.dataset[key] = value; };
  const words = (element, value) => { if (element.textContent !== value) element.textContent = value; };
  function update(next = {}) {
    state = { ...state, ...next };
    const shown = state.handles.filter(usable);
    flag(host, 'hidden', !shown.length);
    flag(host, 'data-disabled', Boolean(state.disabled));
    data(host, 'kind', String(state.kind));
    const placed = new Map();
    spots = {};
    boxes = [];
    for (const handle of shown) {
      const origin = viewport.project(handle.anchor);
      const vector = scaleOf(handle);
      const length = Math.hypot(vector.x, vector.y) || 1;
      const unit = { x: vector.x / length, y: vector.y / length };
      const value = Number.isFinite(handle.value) ? handle.value : 0;
      const offset = roundHandleReach(unit, handle.along ? viewport.screenVector(handle.anchor, handle.along) : null, { min: OFFSET_PX, clear: CLEAR_PX, max: MAX_OFFSET_PX });
      placed.set(handle.id, { origin, unit, at: { x: origin.x + vector.x * value + unit.x * offset, y: origin.y + vector.y * value + unit.y * offset } });
    }
    // Handles that would sit on top of each other (the faces seen edge-on) are pulled apart sideways.
    const ids = [...placed.keys()];
    for (let first = 0; first < ids.length; first++) {
      for (let second = first + 1; second < ids.length; second++) {
        const a = placed.get(ids[first]);
        const b = placed.get(ids[second]);
        if (Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) < MIN_APART_PX) {
          b.at = { x: b.at.x - b.unit.y * SEPARATE_PX, y: b.at.y + b.unit.x * SEPARATE_PX };
        }
      }
    }
    for (const handle of shown) part(handle.id);
    for (const [id, entry] of parts) {
      const handle = live(id);
      const spot = placed.get(id);
      for (const element of [entry.guide, entry.anchorDot, entry.handle, entry.text]) flag(element, 'hidden', !spot);
      if (!spot) continue;
      const { origin, unit, at } = spot;
      data(entry.handle, 'size', String(handle.value ?? 0));
      // Read-only hooks: the handle's anchor on its edge and its line (world), so a test can measure the pointer-true scale there.
      data(entry.handle, 'anchor', JSON.stringify(handle.anchor));
      data(entry.handle, 'dir', JSON.stringify(handle.dir));
      flag(entry.handle, 'data-single', Boolean(handle.single));
      flag(entry.handle, 'data-held', Boolean(handle.held));
      words(entry.letter, handle.single ? '' : id.toUpperCase());
      attr(entry.handle, 'aria-label', handle.single ? 'Drag out for a fillet, back past the edge for a chamfer' : `Drag to size side ${id.toUpperCase()}; back past the edge for a chamfer`);
      attr(entry.guide, 'x1', origin.x); attr(entry.guide, 'y1', origin.y);
      attr(entry.guide, 'x2', at.x); attr(entry.guide, 'y2', at.y);
      attr(entry.anchorDot, 'cx', origin.x); attr(entry.anchorDot, 'cy', origin.y);
      for (const circle of [entry.hit, entry.disc]) { attr(circle, 'cx', at.x); attr(circle, 'cy', at.y); }
      attr(entry.letter, 'x', at.x);
      attr(entry.letter, 'y', at.y + 3.5);
      // Two small chevrons beside the disc, pointing along the line both ways.
      const tip = (sign, offset) => ({ x: at.x + unit.x * sign * offset, y: at.y + unit.y * sign * offset });
      const wing = (centre, sign) => {
        const back = { x: centre.x - unit.x * sign * 3.2, y: centre.y - unit.y * sign * 3.2 };
        return `M${(back.x - unit.y * 3.2).toFixed(1)},${(back.y + unit.x * 3.2).toFixed(1)}L${centre.x.toFixed(1)},${centre.y.toFixed(1)}L${(back.x + unit.y * 3.2).toFixed(1)},${(back.y - unit.x * 3.2).toFixed(1)}`;
      };
      attr(entry.arrows, 'd', wing(tip(1, 13), 1) + wing(tip(-1, 13), -1));
      words(entry.text, String(handle.label ?? ''));
      attr(entry.text, 'x', at.x + 16);
      attr(entry.text, 'y', at.y + 4);
      // The typed field at this handle shows its value instead of the label (`fieldAt`).
      const labelled = Boolean(handle.label) && state.fieldAt !== id;
      flag(entry.text, 'hidden', !labelled);
      spots[id] = { x: at.x, y: at.y, away: unit };
      boxes.push({ left: at.x - 18, top: at.y - 18, width: 36, height: 36 }, { left: origin.x - 6, top: origin.y - 6, width: 12, height: 12 });
      for (const f of [0.33, 0.66]) boxes.push({ left: origin.x + (at.x - origin.x) * f - 5, top: origin.y + (at.y - origin.y) * f - 5, width: 10, height: 10 });
      if (labelled) boxes.push({ left: at.x + 14, top: at.y - 10, width: String(handle.label).length * 7 + 4, height: 18 });
    }
  }

  function press(entry, event) {
    const handle = live(entry.id);
    if (event.button !== 0 || drag || state.disabled || !usable(handle)) return;
    if (!onStart(entry.id)) return;
    event.preventDefault();
    event.stopPropagation();
    const current = live(entry.id) ?? handle;
    const vector = scaleOf(current);
    const length = Math.hypot(vector.x, vector.y) || 1;
    // Value per pixel of pointer travel along the handle's line, at the handle (perspective-correct, bounded end-on).
    const perPixel = handlePerPixel(viewport, current.anchor, current.dir);
    const step = snapping === 'adaptive' ? handleSnapStep(viewport, current.anchor, current.dir, lastStep) : roundDragRounding().step;
    drag = { id: entry.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: Number.isFinite(current.value) ? current.value : 0, unit: { x: vector.x / length, y: vector.y / length }, perPixel, step, entry };
    entry.handle.setPointerCapture(event.pointerId);
    entry.handle.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    if (snapping === 'adaptive') lastStep = step;
    host.dataset.snapStep = String(step);
  }
  function move(event) {
    if (!drag || (drag.follow ? event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen' : drag.pointerId !== event.pointerId)) return;
    const { unit, x, y, start, id, perPixel, step } = drag;
    // Pixels of pointer travel along the handle's line, measured from the press.
    const travel = (event.clientX - x) * unit.x + (event.clientY - y) * unit.y;
    if (drag.follow) {
      const keys = { whole: event.ctrlKey || event.metaKey, free: event.altKey };
      if (drag.follow === 'angle') {
        // Counter-clockwise on screen (y grows downwards) turns the angle up.
        const turn = -(Math.atan2(event.clientY - drag.centre.y, event.clientX - drag.centre.x) - drag.from);
        onAngle(id, roundFollowAngle(drag.angle, Math.atan2(Math.sin(turn), Math.cos(turn)), keys));
        return;
      }
      host.dataset.snapStep = String(roundDragRounding(keys).step);
      onChange(id, roundFollowValue(start, travel, perPixel, drag.follow, keys));
      return;
    }
    if (snapping === 'adaptive') { onChange(id, snapFrom(start, travel * perPixel, step, event.altKey)); return; }
    const keys = { whole: event.ctrlKey || event.metaKey, free: event.altKey };
    host.dataset.snapStep = String(roundDragRounding(keys).step);
    onChange(id, roundDragValue(start, travel, perPixel, keys));
  }
  function release(event) {
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    const { pointerId, id, entry, follow } = drag;
    drag = null;
    if (follow) stopFollowing();
    else if (entry.handle.hasPointerCapture(pointerId)) entry.handle.releasePointerCapture(pointerId);
    delete entry.handle.dataset.dragging;
    delete host.dataset.dragging;
    onEnd(id, { cancelled: follow ? event?.type !== 'fix' : event?.type !== 'pointerup', follow: Boolean(follow) });
  }
  // Follow mode's own listeners, on the window and ahead of everything (capture): pointer moves anywhere move the value, and the
  // left click that fixes it is swallowed whole (press, release and click), so it neither selects nor orbits.
  let swallowClick = false;
  const followMove = (event) => { if (drag?.follow) move(event); };
  const followDown = (event) => {
    if (!drag?.follow || event.button !== 0) return;
    // A press on a control (the panel's OK, a field) fixes the value and then does what it does.
    if (event.target?.closest?.('button, input, select, textarea, label, a, [role="menuitem"]')) { release({ type: 'fix', pointerId: null }); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    move(event);
    swallowClick = true;
  };
  const followUp = (event) => {
    if (event.button !== 0 || !swallowClick) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (drag?.follow) release({ type: 'fix', pointerId: drag.pointerId });
    // The click that follows this release is swallowed; one that never comes must not take the next one.
    setTimeout(() => { swallowClick = false; }, 0);
  };
  const followClick = (event) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('pointerdown', followDown, true);
  window.addEventListener('pointerup', followUp, true);
  window.addEventListener('click', followClick, true);
  function stopFollowing() {
    window.removeEventListener('pointermove', followMove, true);
    delete host.dataset.follow;
  }
  function follow(id, { x, y, mode, angle = 45 } = {}) {
    const handle = live(id);
    if (drag || state.disabled || !usable(handle) || !['fillet', 'chamfer', 'angle'].includes(mode)) return false;
    if (!onStart(id)) return false;
    const current = live(id) ?? handle;
    const entry = part(id);
    const vector = scaleOf(current);
    const length = Math.hypot(vector.x, vector.y) || 1;
    const box = host.getBoundingClientRect();
    const origin = viewport.project(current.anchor);
    const centre = { x: box.left + origin.x, y: box.top + origin.y };
    drag = {
      id, pointerId: null, follow: mode, x, y, start: Number.isFinite(current.value) ? current.value : 0, unit: { x: vector.x / length, y: vector.y / length },
      perPixel: handlePerPixel(viewport, current.anchor, current.dir), step: roundDragRounding().step, entry,
      centre, from: Math.atan2(y - centre.y, x - centre.x), angle,
    };
    entry.handle.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    host.dataset.follow = mode;
    host.dataset.snapStep = String(drag.step);
    window.addEventListener('pointermove', followMove, true);
    // The key alone already gives the key's kind at the size it had (C on a fillet: a chamfer of the same size).
    if (mode !== 'angle') onChange(id, roundFollowValue(drag.start, 0, drag.perPixel, mode));
    return true;
  }
  // Both handles exist from the start, so a caller can find them before the first drag.
  part('a');
  part('b');
  return {
    update,
    get dragging() { return Boolean(drag); },
    get following() { return drag?.follow ?? null; },
    follow,
    endFollow() { if (drag?.follow) release({ type: 'fix', pointerId: null }); },
    spot: (id) => spots[id] ?? null,
    obstacles: () => boxes,
    cancelDrag() { release(); },
    dispose() {
      stopFollowing();
      window.removeEventListener('pointerdown', followDown, true);
      window.removeEventListener('pointerup', followUp, true);
      window.removeEventListener('click', followClick, true);
      host.replaceChildren();
      parts.clear();
    },
  };
}
