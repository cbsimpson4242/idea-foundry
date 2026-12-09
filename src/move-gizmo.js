import { PLANE_BASIS, angleAround, angleDelta, closestOnAxis, intersectPlane } from './move-math.js';
import { GIZMO, arrowParts, arrowShowing, facing, guideLine, pickHandle, ringArc, splitRuns, sweepAngles, usable } from './move-gizmo-layout.js';
import { SNAP_PIXELS, handlePerPixel, snapStep } from './drag-snap.js';

// Fusion-style Move/Rotate manipulator drawn as an SVG overlay over the viewport, in Plasticity's colours (X red, Y green, Z
// blue): inside, three axis arrows (translate) and three plane squares (translate in the plane, coloured by its normal, so a
// square lies in the plane of the ring of its colour) around a white pivot ring; outside, three rotation rings, each the half of
// its circle facing the camera, so together they read as the outline of a ball. It keeps a constant screen size, stays aligned
// to `axes`, and reports drags as values relative to the press (so nothing jumps): { type: 'axis', axis, distance },
// { type: 'plane', axis, delta } and { type: 'rotate', axis, degrees }. It owns no document state. `onEnd(handle,
// { cancelled })` says whether the drag ended with the button released (a press without a drag ends too) or was cancelled.
// `spot(id)` and `obstacles()` tell the typed field (gizmo-field.js) where a handle is drawn and what of the gizmo it must keep
// clear of.
// Picking (move-gizmo-layout.js): the pointer takes the nearest usable handle within a tolerance, highlighted (`data-hover`)
// before the press, and a handle seen end-on or edge-on is faded (`data-faded`) and never taken. While a handle is dragged
// the others are hidden and a guide line (an arrow or a plane square) or the swept wedge (a ring) shows the drag.
// Distances snap to a step chosen at the press from how far a pixel is at the pivot (drag-snap.js: 0.1 mm close in, 5 or 10 mm
// zoomed out; a plane square takes the coarser of its two axes so neither direction is finer than a pixel), shown as the
// host's `data-snap-step`; angles snap to 5°; Alt snaps neither. A translation also carries `raw`, the unsnapped distance (an
// arrow) or world vector (a square), for a caller whose own snapping (a face centre) must follow the pointer, not the step.
const SVG = 'http://www.w3.org/2000/svg';
const ROTATION_SNAP = 5;
const AXIS_NAMES = ['X', 'Y', 'Z'];
const UNIT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
// The handles run along `axes` (Set Pivot can turn them onto an edge or a face normal); the world axes by default. The plane basis
// of axis i is (axes[i+1], axes[i+2]), right-handed about it, which is PLANE_BASIS for the world axes.
const basisOf = (axes, axis) => (axes === UNIT ? PLANE_BASIS[axis] : [axes[(axis + 1) % 3], axes[(axis + 2) % 3]]);
const dotOf = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angleIn = (basis, centre, point) => { const offset = point.map((value, axis) => value - centre[axis]); return Math.atan2(dotOf(offset, basis[1]), dotOf(offset, basis[0])) * 180 / Math.PI; };
const add = (a, b, scale = 1) => a.map((value, axis) => value + b[axis] * scale);
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
const unitOf = (vector) => { const length = Math.hypot(...vector) || 1; return vector.map((value) => value / length); };

export function createGizmo(host, viewport, { onStart = () => true, onChange = () => {}, onEnd = () => {} } = {}) {
  const make = (name, attributes = {}, parent = host) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  };
  const handles = {};
  const group = (id, label, axis) => {
    const element = make('g', { class: 'gz-handle', 'data-handle': id, 'data-axis': axis, role: 'button', 'aria-label': label });
    handles[id] = { element };
    return element;
  };
  // Drawn under the handles: the guide lines along the dragged axis (or a dragged square's two axes) and a ring's swept wedge.
  const dragLayer = make('g', { class: 'gz-drag-layer' });
  const guides = [0, 1, 2].map((axis) => make('line', { class: 'gz-guide', 'data-axis': axis, hidden: '' }, dragLayer));
  const wedge = make('path', { class: 'gz-wedge', hidden: '' }, dragLayer);
  // Rings at the bottom, then the plane squares, the arrows (drawn over a square they cross, as picking ranks them) and the pivot.
  const parts = { arrows: [], planes: [], rings: [] };
  for (let axis = 0; axis < 3; axis++) {
    const g = group(`rotate-${axis}`, `Rotate about ${AXIS_NAMES[axis]}`, axis);
    parts.rings.push({ g, hit: make('path', { class: 'gz-hit', 'stroke-width': GIZMO.tolerance.rotate * 2 }, g), faint: make('path', { class: 'gz-arc-faint' }, g),
      halo: make('path', { class: 'gz-halo gz-halo-arc' }, g), arc: make('path', { class: 'gz-arc' }, g) });
  }
  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = PLANE_BASIS[axis].map((vector) => AXIS_NAMES[vector.indexOf(1)]);
    const g = group(`plane-${axis}`, `Move in the ${u}${v} plane`, axis);
    parts.planes.push({ g, hit: make('polygon', { class: 'gz-hit', 'stroke-width': GIZMO.tolerance.plane * 2 }, g), halo: make('polygon', { class: 'gz-halo gz-halo-plane' }, g),
      shape: make('polygon', { class: 'gz-shape gz-fill' }, g) });
  }
  for (let axis = 0; axis < 3; axis++) {
    const g = group(`axis-${axis}`, `Move along ${AXIS_NAMES[axis]}`, axis);
    parts.arrows.push({ g, hit: make('line', { class: 'gz-hit', 'stroke-width': GIZMO.tolerance.axis * 2 }, g), halo: make('line', { class: 'gz-halo' }, g),
      shaft: make('line', { class: 'gz-line' }, g), head: make('polygon', { class: 'gz-shape' }, g) });
  }
  const centre = make('circle', { class: 'gz-centre', r: GIZMO.pivot, 'data-handle': 'centre' });
  // The ball the rings lie on, its outline faint behind them (no handle of its own).
  const ball = make('circle', { class: 'gz-ball', r: GIZMO.ring });
  host.insertBefore(ball, dragLayer.nextSibling);

  let state = { center: null, mode: 'free', pivotMode: false, disabled: false, axes: UNIT };
  let drag = null;
  // The step of the last length drag, kept for the next one while it still suits the zoom (drag-snap.js).
  let lastStep = 0;
  // Where each shown handle is drawn ({ x, y, away }: its outer end and the screen direction away from the centre) and boxes
  // around everything that can be grabbed, both in host pixels; rebuilt by every update.
  let spots = {};
  let boxes = [];
  // What the pointer can take (move-gizmo-layout.js pickHandle), the pivot on screen and the radius of the translate zone.
  let pickable = [];
  let origin = null;
  let inner = GIZMO.inner;
  let hover = null;
  let pointer = null;
  const px = (point) => viewport.project(point);
  const points = (list) => list.map((point) => `${round(point.x, 2)},${round(point.y, 2)}`).join(' ');
  const pathOf = (list, close = false) => `M${points(list).replaceAll(' ', 'L')}${close ? 'Z' : ''}`;
  const pathOfRuns = (runs) => runs.map((run) => pathOf(run)).join('');
  const setLine = (line, a, b) => { line.setAttribute('x1', round(a.x, 2)); line.setAttribute('y1', round(a.y, 2)); line.setAttribute('x2', round(b.x, 2)); line.setAttribute('y2', round(b.y, 2)); };
  const pickAt = (point) => (point && origin && !state.disabled && state.center ? pickHandle(point, origin, pickable, inner) : null);
  function setHover(id) {
    if (hover === id) return;
    if (hover) delete handles[hover].element.dataset.hover;
    hover = id;
    if (id) handles[id].element.dataset.hover = 'true';
  }

  function update(next = {}) {
    state = { ...state, ...next };
    if (!state.axes) state.axes = UNIT;
    const { center, mode, pivotMode, disabled, axes } = state;
    host.toggleAttribute('hidden', !center);
    host.dataset.mode = pivotMode ? 'pivot' : mode;
    host.toggleAttribute('data-disabled', disabled);
    spots = {};
    boxes = [];
    pickable = [];
    origin = null;
    if (!center) { setHover(null); return; }
    const scale = viewport.unitsPerPixel(center);
    const at = (...terms) => terms.reduce((point, [vector, pixels]) => add(point, vector, pixels * scale), center);
    origin = px(center);
    // The camera's line of sight through the pivot (eye to pivot; an orthographic camera's forward direction).
    const area = host.getBoundingClientRect();
    const view = unitOf(viewport.ray(area.left + origin.x, area.top + origin.y).direction);
    centre.setAttribute('cx', round(origin.x, 2));
    centre.setAttribute('cy', round(origin.y, 2));
    centre.setAttribute('r', pivotMode ? GIZMO.pivot + 2 : GIZMO.pivot);
    const reach = (list, pad = 8) => {
      for (const p of list) boxes.push({ left: p.x - pad, top: p.y - pad, width: pad * 2, height: pad * 2 });
    };
    const awayFrom = (p) => { const length = Math.hypot(p.x - origin.x, p.y - origin.y); return length > 1e-6 ? { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length } : { x: 1, y: 0 }; };
    const screenDir = (vector) => awayFrom(px(at([vector, GIZMO.arrow])));
    reach([origin], 10);
    // Set Pivot always shows the translate handles; Translate/Rotate types show only theirs.
    const translating = pivotMode || mode !== 'rotate';
    const rotating = !pivotMode && mode !== 'translate';
    ball.toggleAttribute('hidden', !rotating || Boolean(drag));
    ball.setAttribute('cx', round(origin.x, 2));
    ball.setAttribute('cy', round(origin.y, 2));
    // Inside is move, outside is rotate; with no translate handles the rings are taken anywhere along them.
    inner = translating ? GIZMO.inner : 0;
    const dragged = drag ? `${drag.type}-${drag.axis}` : null;
    // Usable from this view (the handle being dragged always is: the camera does not move during a drag).
    const mark = (g, id, ok) => { g.toggleAttribute('data-faded', !ok && dragged !== id); return ok || dragged === id; };
    parts.arrows.forEach(({ g, hit, halo, shaft, head }, axis) => {
      const id = `axis-${axis}`;
      g.toggleAttribute('hidden', !translating);
      if (!translating) return;
      const tip = px(at([axes[axis], GIZMO.arrow]));
      const arrow = arrowParts(origin, tip);
      const ok = mark(g, id, usable('axis', arrowShowing(origin, tip)));
      setLine(halo, arrow.start, arrow.base);
      setLine(shaft, arrow.start, arrow.base);
      setLine(hit, ...arrow.grip);
      head.setAttribute('points', points(arrow.head));
      spots[id] = { x: tip.x, y: tip.y, away: awayFrom(tip) };
      if (!ok) return;
      pickable.push({ id, kind: 'axis', grip: arrow.grip });
      reach([0.25, 0.5, 0.75, 1].map((f) => ({ x: origin.x + (tip.x - origin.x) * f, y: origin.y + (tip.y - origin.y) * f })), 9);
    });
    parts.planes.forEach(({ g, hit, halo, shape }, axis) => {
      const id = `plane-${axis}`;
      g.toggleAttribute('hidden', !translating);
      if (!translating) return;
      const [u, v] = basisOf(axes, axis);
      const corner = (a, b) => px(at([u, a], [v, b]));
      const [near, far] = GIZMO.plane;
      const square = [corner(near, near), corner(far, near), corner(far, far), corner(near, far)];
      const ok = mark(g, id, usable('plane', facing(axes[axis], view)));
      for (const polygon of [shape, halo, hit]) polygon.setAttribute('points', points(square));
      spots[id] = { x: square[2].x, y: square[2].y, away: awayFrom(square[2]) };
      if (!ok) return;
      pickable.push({ id, kind: 'plane', polygon: square });
      reach([...square, corner((near + far) / 2, (near + far) / 2)], 6);
    });
    parts.rings.forEach(({ g, hit, faint, halo, arc }, axis) => {
      const id = `rotate-${axis}`;
      g.toggleAttribute('hidden', !rotating);
      if (!rotating) return;
      const [u, v] = basisOf(axes, axis);
      // The whole circle while it is dragged (the pointer may sweep round behind), else the half facing the camera.
      const { from, to } = dragged === id ? { from: 0, to: 360 } : ringArc(axes[axis], [u, v], view);
      const onRing = (degrees) => at([u, Math.cos(degrees * Math.PI / 180) * GIZMO.ring], [v, Math.sin(degrees * Math.PI / 180) * GIZMO.ring]);
      const sample = sweepAngles(from, to, 4).map((degrees) => px(onRing(degrees)));
      const { outer, inside } = splitRuns(sample, origin, dragged === id ? 0 : inner);
      const ok = mark(g, id, usable('rotate', facing(axes[axis], view)));
      const d = pathOfRuns(outer);
      arc.setAttribute('d', d);
      halo.setAttribute('d', d);
      // A faded ring keeps only its outer ends, the hint of it on the ball's outline, nothing across the arrows.
      faint.setAttribute('d', ok ? pathOfRuns(inside) : '');
      hit.setAttribute('d', ok ? d : '');
      // The pill sits just outside the middle of the longest outer run (the middle of the arc if none is outside), so it goes
      // out beyond the ball rather than in over the handles and the swept wedge.
      const longest = outer.reduce((best, run) => (run.length > (best?.length ?? 0) ? run : best), null);
      const middle = longest ? longest[Math.floor(longest.length / 2)] : sample[Math.floor(sample.length / 2)];
      const away = awayFrom(middle);
      spots[id] = { x: middle.x + away.x * 10, y: middle.y + away.y * 10, away };
      if (!ok) return;
      pickable.push({ id, kind: 'rotate', runs: outer });
      for (const run of outer) reach(run.filter((_, index) => index % 3 === 0 || index === run.length - 1), 8);
    });

    // While dragging: a guide line through the pivot along the dragged axis (a plane square: its two axes), or the wedge a ring
    // has swept, from where it was pressed through the angle reported.
    const lit = new Set();
    if (drag?.type === 'axis') lit.add(drag.axis);
    if (drag?.type === 'plane') { lit.add((drag.axis + 1) % 3); lit.add((drag.axis + 2) % 3); }
    guides.forEach((line, axis) => {
      line.toggleAttribute('hidden', !lit.has(axis));
      if (lit.has(axis)) setLine(line, ...guideLine(origin, screenDir(axes[axis])));
    });
    const sweeping = drag?.type === 'rotate' && Number.isFinite(drag.origin);
    wedge.toggleAttribute('hidden', !sweeping);
    if (sweeping) {
      const [u, v] = basisOf(axes, drag.axis);
      const swept = Math.max(-360, Math.min(360, drag.degrees ?? 0));
      const rim = sweepAngles(drag.origin, drag.origin + swept, 3).map((degrees) => px(at([u, Math.cos(degrees * Math.PI / 180) * GIZMO.ring], [v, Math.sin(degrees * Math.PI / 180) * GIZMO.ring])));
      wedge.setAttribute('d', pathOf([origin, ...rim], true));
      wedge.dataset.axis = drag.axis;
      wedge.dataset.degrees = String(swept);
    }
    // The handle under a resting pointer can change as the gizmo moves (after a drag, or a typed value).
    setHover(drag ? null : pickAt(pointer));
  }

  // ---- Drags ------------------------------------------------------------------
  const snap = (value, step, free) => free ? round(value, 3) : round(Math.round(value / step) * step, 6);
  const local = (event) => { const area = host.getBoundingClientRect(); return { x: event.clientX - area.left, y: event.clientY - area.top }; };
  function press(event) {
    if (event.button !== 0 || drag || state.disabled || !state.center) return;
    // The nearest usable handle to the press, which is the one highlighted under the pointer, not whichever is drawn on top.
    pointer = local(event);
    const id = pickAt(pointer);
    if (!id) return;
    const element = handles[id].element;
    const [type, axisText] = id.split('-');
    const axis = Number(axisText);
    const center = [...state.center];
    const ray = viewport.ray(event.clientX, event.clientY);
    const axes = state.axes;
    const info = { element, type, axis, center, axes, pointerId: event.pointerId };
    if (type === 'axis') {
      info.origin = closestOnAxis(ray, center, axes[axis]);
      info.step = snapStep(handlePerPixel(viewport, center, axes[axis]), SNAP_PIXELS, lastStep);
    } else if (type === 'plane') {
      info.origin = intersectPlane(ray, center, axes[axis]);
      info.step = snapStep(Math.max(...basisOf(axes, axis).map((direction) => handlePerPixel(viewport, center, direction))), SNAP_PIXELS, lastStep);
    } else {
      const hit = intersectPlane(ray, center, axes[axis]);
      info.origin = hit && (axes === UNIT ? angleAround(axis, center, hit) : angleIn(basisOf(axes, axis), center, hit));
      info.last = info.origin;
      info.total = 0;
      info.degrees = 0;
    }
    if (info.origin === null || !onStart({ type, axis })) return;
    event.preventDefault();
    event.stopPropagation();
    drag = info;
    setHover(null);
    element.setPointerCapture(event.pointerId);
    element.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    if (info.step) { lastStep = info.step; host.dataset.snapStep = String(info.step); }
    update();
  }
  function move(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { type, axis, center, origin: start, axes, step } = drag;
    const free = event.altKey;
    const ray = viewport.ray(event.clientX, event.clientY);
    if (type === 'axis') {
      const here = closestOnAxis(ray, center, axes[axis]);
      if (here !== null) onChange({ type, axis }, { type, axis, distance: snap(here - start, step, free), raw: here - start, free });
    } else if (type === 'plane') {
      const here = intersectPlane(ray, center, axes[axis]);
      if (!here) return;
      if (axes === UNIT) {
        const delta = here.map((value, index) => snap(value - start[index], step, free));
        const inPlane = (value, index) => (PLANE_BASIS[axis].some((vector) => vector[index] === 1) ? value : 0);
        onChange({ type, axis }, { type, axis, delta: delta.map(inPlane), raw: here.map((value, index) => inPlane(value - start[index], index)), free });
      } else {
        // Snapped along the two turned in-plane axes, reported as a world-space vector.
        const offset = here.map((value, index) => value - start[index]);
        const [u, v] = basisOf(axes, axis);
        const a = snap(dotOf(offset, u), step, free), b = snap(dotOf(offset, v), step, free);
        const along = [dotOf(offset, u), dotOf(offset, v)];
        onChange({ type, axis }, { type, axis, delta: u.map((value, index) => round(value * a + v[index] * b, 6)), raw: u.map((value, index) => value * along[0] + v[index] * along[1]), free });
      }
    } else {
      const hit = intersectPlane(ray, center, axes[axis]);
      if (!hit) return;
      const angle = axes === UNIT ? angleAround(axis, center, hit) : angleIn(basisOf(axes, axis), center, hit);
      drag.total += angleDelta(drag.last, angle);
      drag.last = angle;
      drag.degrees = snap(drag.total, ROTATION_SNAP, free);
      onChange({ type, axis }, { type, axis, degrees: drag.degrees });
      // The wedge follows at once, whether or not the caller redraws.
      if (drag) update();
    }
  }
  function release(event) {
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    const { element, pointerId, type, axis } = drag;
    drag = null;
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    delete element.dataset.dragging;
    delete host.dataset.dragging;
    if (state.center) update();
    onEnd({ type, axis }, { cancelled: event?.type !== 'pointerup' });
  }
  // The handles' events reach the host: a press anywhere on a handle's hit area is decided by pickHandle, as is the highlight.
  host.addEventListener('pointerdown', press);
  host.addEventListener('pointermove', (event) => {
    if (drag) { move(event); return; }
    pointer = local(event);
    setHover(pickAt(pointer));
  });
  host.addEventListener('pointerout', (event) => {
    if (drag || (event.relatedTarget && host.contains(event.relatedTarget))) return;
    pointer = null;
    setHover(null);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) host.addEventListener(name, release);
  return {
    update,
    get dragging() { return Boolean(drag); },
    // The handle being dragged ({ type, axis }), or null.
    get dragged() { return drag ? { type: drag.type, axis: drag.axis } : null; },
    // The handle the pointer would take now (highlighted), or null.
    get hovered() { return hover; },
    spot: (id) => spots[id] ?? null,
    obstacles: () => boxes,
    cancelDrag() { release(); },
    dispose() { host.replaceChildren(); },
  };
}
