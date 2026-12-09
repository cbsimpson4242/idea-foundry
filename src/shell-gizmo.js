import { handleSnapStep, snapFrom } from './drag-snap.js';

const SVG = 'http://www.w3.org/2000/svg';
// A handle rides this many pixels off its anchor when its thickness is zero, so it never hides the face it belongs to; the offset is
// constant, so dragging never makes it jump.
const OFFSET_PX = 26;
const SEPARATE_PX = 24;
const MIN_APART_PX = 22;
const SIDES = ['inside', 'outside'];
const LETTERS = { inside: 'I', outside: 'O' };

// The Shell thickness handles, an SVG overlay like the Fillet / Chamfer one. Inside and Outside each get a handle that stands on
// the picked face (or the body's main face) and runs along the face normal, a model direction, so what a drag means never depends
// on how the camera is turned. Dragging measures from the press along that line, snapped to a step chosen at the press from how far
// a pixel is at the handle (drag-snap.js: 0.1 mm close in, coarser zoomed out; the host's `data-snap-step`); Alt turns the snapping
// off. It owns no state.
//   update({ handles: [{ id: 'inside' | 'outside', anchor, dir, value, label }], disabled })
//       dir is the world displacement of one mm of thickness; no anchor or dir hides the handle
//   onStart(id) -> boolean   whether a drag may begin (the caller starts its session there)
//   onChange(id, value)      the thickness, snapped; may be below the minimum (the caller clamps)
//   onEnd(id, { cancelled })  cancelled: the drag did not end with the button released
//   update({ fieldAt: id }) hides that handle's label while the typed field (gizmo-field.js) shows its value; spot(id) and
//   obstacles() say where the handle is drawn and what the field keeps clear of
export function createShellGizmo(host, viewport, { onStart = () => true, onChange = () => {}, onEnd = () => {} } = {}) {
  const make = (name, attributes = {}, parent = host) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  };
  const parts = new Map();
  let drag = null;
  // The step of the last drag, kept for the next one while it still suits the zoom (drag-snap.js).
  let lastStep = 0;
  // Where each shown handle's disc is ({ x, y, away }: away is the drag direction on screen) and boxes around what is drawn, in
  // host pixels, for the typed field (gizmo-field.js); rebuilt by every update.
  let spots = {};
  let boxes = [];
  let state = { handles: [], disabled: false };

  function part(id) {
    if (parts.has(id)) return parts.get(id);
    const guide = make('line', { class: `sg-guide sg-${id}` });
    const anchorDot = make('circle', { class: `sg-anchor sg-${id}`, r: 3.5 });
    const handle = make('g', { class: `sg-handle sg-${id}`, 'data-handle': `shell-${id}`, role: 'slider', 'aria-label': `Drag to set the ${id} thickness` });
    const hit = make('circle', { class: 'sg-hit', r: 17 }, handle);
    const disc = make('circle', { class: 'sg-disc', r: 9 }, handle);
    const arrows = make('path', { class: 'sg-arrows' }, handle);
    const letter = make('text', { class: 'sg-letter', 'text-anchor': 'middle' }, handle);
    letter.textContent = LETTERS[id];
    const text = make('text', { class: `sg-label sg-${id}` });
    const entry = { id, guide, anchorDot, handle, hit, disc, arrows, letter, text };
    handle.addEventListener('pointerdown', (event) => press(entry, event));
    handle.addEventListener('pointermove', move);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, release);
    parts.set(id, entry);
    return entry;
  }

  const live = (id) => state.handles.find((handle) => handle.id === id);
  // Pixels per mm of thickness along its direction at the anchor, as a screen vector.
  function scaleOf({ anchor, dir }) {
    let vector = viewport.screenVector(anchor, dir);
    if (Math.hypot(vector.x, vector.y) < 1e-3) vector = { x: 0, y: -1 / Math.max(viewport.unitsPerPixel(anchor) / Math.max(Math.hypot(...dir), 1e-9), 1e-9) };
    return vector;
  }
  const usable = (handle) => Boolean(handle?.anchor && handle?.dir);

  function update(next = {}) {
    state = { ...state, ...next };
    const shown = state.handles.filter(usable);
    host.toggleAttribute('hidden', !shown.length);
    host.toggleAttribute('data-disabled', state.disabled);
    const placed = new Map();
    spots = {};
    boxes = [];
    for (const handle of shown) {
      const origin = viewport.project(handle.anchor);
      const vector = scaleOf(handle);
      const length = Math.hypot(vector.x, vector.y) || 1;
      const unit = { x: vector.x / length, y: vector.y / length };
      const value = Number.isFinite(handle.value) ? handle.value : 0;
      placed.set(handle.id, { origin, unit, at: { x: origin.x + vector.x * value + unit.x * OFFSET_PX, y: origin.y + vector.y * value + unit.y * OFFSET_PX } });
    }
    // Handles that would sit on top of each other (the face seen edge-on) are pulled apart sideways.
    const ids = [...placed.keys()];
    for (let first = 0; first < ids.length; first++) {
      for (let second = first + 1; second < ids.length; second++) {
        const a = placed.get(ids[first]);
        const b = placed.get(ids[second]);
        if (Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) < MIN_APART_PX) b.at = { x: b.at.x - b.unit.y * SEPARATE_PX, y: b.at.y + b.unit.x * SEPARATE_PX };
      }
    }
    for (const [id, entry] of parts) {
      const handle = live(id);
      const spot = placed.get(id);
      for (const element of [entry.guide, entry.anchorDot, entry.handle, entry.text]) element.toggleAttribute('hidden', !spot);
      if (!spot) continue;
      const { origin, unit, at } = spot;
      entry.handle.dataset.size = String(handle.value ?? 0);
      entry.guide.setAttribute('x1', origin.x); entry.guide.setAttribute('y1', origin.y);
      entry.guide.setAttribute('x2', at.x); entry.guide.setAttribute('y2', at.y);
      entry.anchorDot.setAttribute('cx', origin.x); entry.anchorDot.setAttribute('cy', origin.y);
      for (const circle of [entry.hit, entry.disc]) { circle.setAttribute('cx', at.x); circle.setAttribute('cy', at.y); }
      entry.letter.setAttribute('x', at.x);
      entry.letter.setAttribute('y', at.y + 3.5);
      const tip = (sign, offset) => ({ x: at.x + unit.x * sign * offset, y: at.y + unit.y * sign * offset });
      const wing = (centre, sign) => {
        const back = { x: centre.x - unit.x * sign * 3.2, y: centre.y - unit.y * sign * 3.2 };
        return `M${(back.x - unit.y * 3.2).toFixed(1)},${(back.y + unit.x * 3.2).toFixed(1)}L${centre.x.toFixed(1)},${centre.y.toFixed(1)}L${(back.x + unit.y * 3.2).toFixed(1)},${(back.y - unit.x * 3.2).toFixed(1)}`;
      };
      entry.arrows.setAttribute('d', wing(tip(1, 13), 1) + wing(tip(-1, 13), -1));
      entry.text.textContent = handle.label ?? '';
      entry.text.setAttribute('x', at.x + 16);
      entry.text.setAttribute('y', at.y + 4);
      // The typed field at this handle shows its value instead of the label (`fieldAt`).
      const labelled = Boolean(handle.label) && state.fieldAt !== id;
      entry.text.toggleAttribute('hidden', !labelled);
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
    drag = { id: entry.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: Number.isFinite(current.value) ? current.value : 0, vector: scaleOf(current), step: handleSnapStep(viewport, current.anchor, current.dir, lastStep), entry };
    entry.handle.setPointerCapture(event.pointerId);
    entry.handle.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    lastStep = drag.step;
    host.dataset.snapStep = String(drag.step);
  }
  function move(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { vector, x, y, start, id, step } = drag;
    const squared = vector.x ** 2 + vector.y ** 2;
    if (squared < 1e-9) return;
    const delta = ((event.clientX - x) * vector.x + (event.clientY - y) * vector.y) / squared;
    onChange(id, snapFrom(start, delta, step, event.altKey));
  }
  function release(event) {
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    const { pointerId, id, entry } = drag;
    drag = null;
    if (entry.handle.hasPointerCapture(pointerId)) entry.handle.releasePointerCapture(pointerId);
    delete entry.handle.dataset.dragging;
    delete host.dataset.dragging;
    onEnd(id, { cancelled: event?.type !== 'pointerup' });
  }
  // Both handles exist from the start, so a caller can find them before the first drag.
  for (const side of SIDES) part(side);
  return {
    update,
    get dragging() { return Boolean(drag); },
    spot: (id) => spots[id] ?? null,
    obstacles: () => boxes,
    cancelDrag() { release(); },
    dispose() { host.replaceChildren(); parts.clear(); },
  };
}
