import { handlePerPixel } from './drag-snap.js';
import { roundDragScale, roundDragValue } from './round-drag.js';

const SVG = 'http://www.w3.org/2000/svg';
// A handle rides this many pixels off the edge when its size is zero, so it never hides the edge it
// belongs to; the offset is constant, so dragging never makes it jump.
const OFFSET_PX = 26;
// Two handles whose discs would touch are pulled apart sideways by this much.
const SEPARATE_PX = 24;
const MIN_APART_PX = 22;

// The fillet/chamfer handles, an SVG overlay like the Move gizmo. A round has two sizes, one along each
// of the two faces that meet at the edge, and each gets its own handle. A handle sits by the first
// selected edge on the line that runs away from the edge along its face (a model direction, so what a
// drag means never depends on how the camera is turned); dragging it along that line, measured from
// the press, sets that one size as a signed value: along the face (positive) a fillet, back past the edge
// (negative) a chamfer, as the first one-handle gizmo did. The rate is round-drag.js's: a step chosen at the
// press from how far a pixel is at the handle (drag-snap.js), never coarser than 1 mm and never less than
// 8 px of travel, the first value off zero 1 mm (the host's `data-snap-step` is the step). Alt turns the
// snapping off. It owns no state.
//   update({ handles: [{ id, anchor, dir, value, label, color }], disabled, kind })
//       dir is the world displacement of one unit of the size; value is signed (a chamfer's is negative and
//       its handle is drawn on the far side of the edge); no anchor or dir hides the handle
//   onStart(id) -> boolean   whether a drag may begin (the caller starts its session there)
//   onChange(id, value)      the signed size: > 0 fillet, < 0 chamfer, 0 neither (the caller switches the kind)
//   onEnd(id, { cancelled })  cancelled: the drag did not end with the button released
//   update({ fieldAt: id }) hides that handle's label while the typed field (gizmo-field.js) shows its value; spot(id) and
//   obstacles() say where the handle is drawn and what the field keeps clear of
export function createRoundGizmo(host, viewport, { onStart = () => true, onChange = () => {}, onEnd = () => {} } = {}) {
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
    handle.addEventListener('pointermove', move);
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

  function update(next = {}) {
    state = { ...state, ...next };
    const shown = state.handles.filter(usable);
    host.toggleAttribute('hidden', !shown.length);
    host.toggleAttribute('data-disabled', state.disabled);
    host.dataset.kind = state.kind;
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
      // Two small chevrons beside the disc, pointing along the line both ways.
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
    const vector = scaleOf(current);
    const length = Math.hypot(vector.x, vector.y) || 1;
    const scale = roundDragScale(handlePerPixel(viewport, current.anchor, current.dir), lastStep);
    drag = { id: entry.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: Number.isFinite(current.value) ? current.value : 0, unit: { x: vector.x / length, y: vector.y / length }, scale, step: scale.step, entry };
    entry.handle.setPointerCapture(event.pointerId);
    entry.handle.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    lastStep = drag.step;
    host.dataset.snapStep = String(drag.step);
  }
  function move(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { unit, x, y, start, id, scale } = drag;
    // Pixels of pointer travel along the handle's line, measured from the press.
    const travel = (event.clientX - x) * unit.x + (event.clientY - y) * unit.y;
    onChange(id, roundDragValue(start, travel, scale, event.altKey));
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
  part('a');
  part('b');
  return {
    update,
    get dragging() { return Boolean(drag); },
    spot: (id) => spots[id] ?? null,
    obstacles: () => boxes,
    cancelDrag() { release(); },
    dispose() { host.replaceChildren(); parts.clear(); },
  };
}
