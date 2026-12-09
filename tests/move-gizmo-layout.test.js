import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GIZMO, arrowParts, arrowShowing, facing, guideLine, handleDistance, pickHandle, polygonDistance, ringArc, segmentDistance, splitRuns,
  sweepAngles, usable,
} from '../src/move-gizmo-layout.js';
import { PLANE_BASIS, rotationMatrix, transformVector } from '../src/move-math.js';

const near = (actual, expected, tolerance = 1e-9, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} vs ${expected}`);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const UNIT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const basisOf = (axes, axis) => [axes[(axis + 1) % 3], axes[(axis + 2) % 3]];
const RAD = Math.PI / 180;

// An orthographic camera looking along `view` (Z up unless looking straight up or down), the pivot drawn at (400, 300): the same
// decisions move-gizmo.js makes, without the DOM. -> { origin, handles (pickable, as pickHandle reads them), faded: Set, at(id) }.
function layoutFrom(view, axes = UNIT, { translating = true, rotating = true } = {}) {
  view = unit(view);
  const up0 = Math.abs(view[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const right = unit(cross(view, up0));
  const up = cross(right, view);
  const origin = { x: 400, y: 300 };
  const px = (w) => ({ x: origin.x + dot(w, right), y: origin.y - dot(w, up) });
  const handles = [];
  const faded = new Set();
  const shown = {};
  const inner = translating ? GIZMO.inner : 0;
  for (let axis = 0; axis < 3 && translating; axis++) {
    const tip = px(axes[axis].map((c) => c * GIZMO.arrow));
    const parts = arrowParts(origin, tip);
    shown[`axis-${axis}`] = { tip, parts };
    if (usable('axis', arrowShowing(origin, tip))) handles.push({ id: `axis-${axis}`, kind: 'axis', grip: parts.grip }); else faded.add(`axis-${axis}`);
  }
  for (let axis = 0; axis < 3 && translating; axis++) {
    const [u, v] = basisOf(axes, axis);
    const [a, b] = GIZMO.plane;
    const corner = (s, t) => px(u.map((c, i) => c * s + v[i] * t));
    const polygon = [corner(a, a), corner(b, a), corner(b, b), corner(a, b)];
    shown[`plane-${axis}`] = { polygon };
    if (usable('plane', facing(axes[axis], view))) handles.push({ id: `plane-${axis}`, kind: 'plane', polygon }); else faded.add(`plane-${axis}`);
  }
  for (let axis = 0; axis < 3 && rotating; axis++) {
    const [u, v] = basisOf(axes, axis);
    const { from, to } = ringArc(axes[axis], [u, v], view);
    const sample = sweepAngles(from, to).map((d) => px(u.map((c, i) => (c * Math.cos(d * RAD) + v[i] * Math.sin(d * RAD)) * GIZMO.ring)));
    const { outer } = splitRuns(sample, origin, inner);
    shown[`rotate-${axis}`] = { outer, from, to };
    if (usable('rotate', facing(axes[axis], view))) handles.push({ id: `rotate-${axis}`, kind: 'rotate', runs: outer }); else faded.add(`rotate-${axis}`);
  }
  return { origin, handles, faded, shown, px, pick: (p) => pickHandle(p, origin, handles, inner) };
}
const mid = (a, b, t = 0.5) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const centroid = (list) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });
// Every pickable handle can be taken: some point on it picks it and nothing else.
function assertReachable(layout, label) {
  for (const handle of layout.handles) {
    let at;
    if (handle.kind === 'axis') at = mid(...handle.grip, 0.7);
    else if (handle.kind === 'plane') at = centroid(handle.polygon);
    else { const run = handle.runs.reduce((best, r) => (r.length > best.length ? r : best)); at = run[Math.floor(run.length / 2)]; }
    assert.equal(layout.pick(at), handle.id, `${label}: ${handle.id} is taken on itself`);
  }
}

test('a ring is drawn as the half of its circle nearest the eye', () => {
  const iso = unit([-1, -1, -1]); // the eye up at +X +Y +Z, looking at the pivot
  for (let axis = 0; axis < 3; axis++) {
    const { from, to } = ringArc(UNIT[axis], PLANE_BASIS[axis], iso);
    near(to - from, 180, 1e-9, 'a half');
    near((from + to) / 2, 45, 1e-9, 'centred between the two positive in-plane axes, which face the eye');
    // Every point of the drawn half is on the eye's side of the pivot.
    for (const d of sweepAngles(from, to)) {
      const [u, v] = PLANE_BASIS[axis];
      const p = u.map((c, i) => c * Math.cos(d * RAD) + v[i] * Math.sin(d * RAD));
      assert.ok(dot(p, iso) <= 1e-9, `axis ${axis} at ${d}°`);
    }
  }
  // Looking down Z: the X ring's drawn half is the top one (towards +Z, at 90° in its Y-Z basis).
  const down = ringArc(UNIT[0], PLANE_BASIS[0], [0, 0, -1]);
  near((down.from + down.to) / 2, 90, 1e-9);
  // Seen from below the same ring shows its bottom half.
  const up = ringArc(UNIT[0], PLANE_BASIS[0], [0, 0, 1]);
  near((up.from + up.to) / 2, -90, 1e-9);
});

test('a ring turning face-on widens to the whole circle', () => {
  const at = (along) => { const { from, to } = ringArc([0, 0, 1], PLANE_BASIS[2], [Math.sqrt(1 - along * along), 0, -along]); return to - from; };
  near(at(0.5), 180);
  near(at(GIZMO.full[0]), 180);
  near(at((GIZMO.full[0] + GIZMO.full[1]) / 2), 270);
  near(at(GIZMO.full[1]), 360);
  near(at(1), 360);
});

test('handles fade below their thresholds and only then', () => {
  assert.equal(usable('axis', 0.29), false);
  assert.equal(usable('axis', 0.3), true);
  assert.equal(usable('plane', 0.24), false);
  assert.equal(usable('plane', 0.25), true);
  assert.equal(usable('rotate', 0.19), false);
  assert.equal(usable('rotate', 0.2), true);
  near(facing([0, 0, 1], unit([0, -1, -1])), Math.SQRT1_2);
  near(arrowShowing({ x: 0, y: 0 }, { x: GIZMO.arrow / 2, y: 0 }), 0.5);
});

test('an arrow starts clear of the pivot and its grip leaves the pivot itself unpicked', () => {
  const parts = arrowParts({ x: 0, y: 0 }, { x: 84, y: 0 });
  assert.deepEqual(parts.start, { x: GIZMO.arrowStart, y: 0 });
  assert.deepEqual(parts.base, { x: 84 - GIZMO.head, y: 0 });
  assert.deepEqual(parts.head[0], { x: 84, y: 0 });
  assert.deepEqual(parts.grip[0], { x: GIZMO.arrowStart + GIZMO.tolerance.axis, y: 0 });
  assert.ok(segmentDistance({ x: 0, y: 0 }, ...parts.grip) > GIZMO.tolerance.axis, 'the pivot is out of the arrow\'s reach');
  // A stub of an arrow pointing at the camera keeps its parts in order.
  const stub = arrowParts({ x: 0, y: 0 }, { x: 0, y: 4 });
  assert.ok(stub.start.y <= stub.base.y && stub.base.y <= 4);
});

test('distances: inside a square is 0, outside it is to its outline; a polyline is its nearest segment', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(polygonDistance({ x: 5, y: 5 }, square), 0);
  near(polygonDistance({ x: 13, y: 5 }, square), 3);
  near(polygonDistance({ x: 13, y: 14 }, square), 5);
  near(handleDistance({ x: 5, y: 3 }, { kind: 'rotate', runs: [[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 10 }, { x: 10, y: 10 }]] }), 3);
  assert.equal(handleDistance({ x: 5, y: 3 }, { kind: 'rotate', runs: [] }), Infinity);
});

test('splitRuns cuts a polyline where it crosses the inner circle', () => {
  const centre = { x: 0, y: 0 };
  const points = [-100, -50, 0, 50, 100].map((x) => ({ x, y: 20 }));
  const { outer, inside } = splitRuns(points, centre, 60);
  assert.equal(outer.length, 2);
  assert.equal(inside.length, 1);
  for (const run of [...outer, ...inside]) assert.ok(run.length >= 2);
  // The cuts lie on the circle (linear in radius between close samples: within a pixel here) and the runs meet there.
  const cut = outer[0][outer[0].length - 1];
  near(Math.hypot(cut.x, cut.y), 60, 1.5);
  assert.deepEqual(inside[0][0], cut);
  assert.deepEqual(splitRuns(points, centre, 10).inside, []);
});

test('nearest handle within tolerance; translation inside the inner radius, rotation outside', () => {
  const centre = { x: 0, y: 0 };
  const arrow = { id: 'axis-0', kind: 'axis', grip: [{ x: 22, y: 0 }, { x: 84, y: 0 }] };
  const square = { id: 'plane-2', kind: 'plane', polygon: [{ x: 28, y: 28 }, { x: 46, y: 28 }, { x: 46, y: 46 }, { x: 28, y: 46 }] };
  const ring = { id: 'rotate-2', kind: 'rotate', runs: [[{ x: 118, y: -60 }, { x: 118, y: 60 }]] };
  const handles = [arrow, square, ring];
  assert.equal(pickHandle({ x: 60, y: 5 }, centre, handles), 'axis-0');
  assert.equal(pickHandle({ x: 60, y: 14 }, centre, handles), null, 'beyond the arrow\'s tolerance');
  assert.equal(pickHandle({ x: 35, y: 35 }, centre, handles), 'plane-2', 'inside the square');
  assert.equal(pickHandle({ x: 40, y: 22 }, centre, handles), 'plane-2', 'nearer the square than the arrow');
  assert.equal(pickHandle({ x: 40, y: 12 }, centre, handles), 'axis-0', 'nearer the arrow than the square');
  assert.equal(pickHandle({ x: 110, y: 30 }, centre, handles), 'rotate-2');
  assert.equal(pickHandle({ x: 2, y: 2 }, centre, handles), null, 'the pivot itself takes nothing');
  // A ring reaching into the translate zone is not taken there, but is anywhere when no translate handles are shown.
  const dipping = { id: 'rotate-0', kind: 'rotate', runs: [[{ x: -60, y: -60 }, { x: -60, y: 60 }]] };
  assert.equal(pickHandle({ x: -60, y: 0 }, centre, [dipping]), null);
  assert.equal(pickHandle({ x: -60, y: 0 }, centre, [dipping], 0), 'rotate-0');
  // A tie: the arrow's tip and a ring equally near. Inside the inner radius the arrow wins, outside the ring.
  const tip = { id: 'axis-1', kind: 'axis', grip: [{ x: 0, y: 22 }, { x: 0, y: 100 }] };
  const across = { id: 'rotate-1', kind: 'rotate', runs: [[{ x: 10, y: -200 }, { x: 10, y: 200 }]] };
  assert.equal(pickHandle({ x: 5, y: 90 }, centre, [across, tip]), 'axis-1');
  assert.equal(pickHandle({ x: 5, y: 99 }, centre, [tip, across]), 'rotate-1');
  // An arrow seen steeply crosses a square: on the drawn arrow the arrow is taken, elsewhere in the square the square.
  const crossing = { id: 'axis-1', kind: 'axis', grip: [{ x: 22, y: 22 }, { x: 50, y: 50 }] };
  assert.equal(pickHandle({ x: 37, y: 38 }, centre, [square, crossing]), 'axis-1');
  assert.equal(pickHandle({ x: 30, y: 44 }, centre, [square, crossing]), 'plane-2');
});

test('the guide line runs through the point along the direction, both ways', () => {
  const [a, b] = guideLine({ x: 10, y: 20 }, { x: 1, y: 0 }, 100);
  assert.deepEqual([a, b], [{ x: -90, y: 20 }, { x: 110, y: 20 }]);
});

test('isometric view: every handle is shown and each can be taken on itself', () => {
  const layout = layoutFrom([-1, -1, -1]);
  assert.equal(layout.faded.size, 0);
  assert.equal(layout.handles.length, 9);
  assertReachable(layout, 'iso');
  // Each ring's dip towards the pivot is inside the translate zone and does not take the pointer there.
  for (let axis = 0; axis < 3; axis++) assert.ok(layout.shown[`rotate-${axis}`].outer.length >= 1);
});

test('Front, Top and Right: the axis facing the camera, the two edge-on squares and the two edge-on rings are faded', () => {
  for (const [label, view, facingAxis] of [['Front', [0, 1, 0], 1], ['Back', [0, -1, 0], 1], ['Top', [0, 0, -1], 2], ['Right', [-1, 0, 0], 0]]) {
    const layout = layoutFrom(view);
    const others = [0, 1, 2].filter((axis) => axis !== facingAxis);
    assert.deepEqual([...layout.faded].sort(), [`axis-${facingAxis}`, ...others.map((a) => `plane-${a}`), ...others.map((a) => `rotate-${a}`)].sort(), label);
    assert.deepEqual(layout.handles.map((h) => h.id).sort(), [...others.map((a) => `axis-${a}`), `plane-${facingAxis}`, `rotate-${facingAxis}`].sort(), label);
    // The facing ring is the whole circle, all of it outside the translate zone.
    const ring = layout.shown[`rotate-${facingAxis}`];
    near(ring.to - ring.from, 360, 1e-9, label);
    assertReachable(layout, label);
    // The stub of the camera-facing arrow at the pivot takes nothing.
    assert.equal(layout.pick(layout.shown[`axis-${facingAxis}`].tip), null, `${label}: the end-on arrow is not taken`);
  }
});

test('a few degrees off Front and a low grazing view keep the degenerate handles out, the rest reachable', () => {
  const off = layoutFrom([Math.sin(5 * RAD), Math.cos(5 * RAD), -Math.sin(4 * RAD)]);
  assert.ok(off.faded.has('axis-1') && off.faded.has('rotate-0') && off.faded.has('rotate-2') && off.faded.has('plane-0') && off.faded.has('plane-2'));
  assertReachable(off, '5° off Front');
  // Eye 6° above the ground, 30° round: the XY square and the Z ring are edge-on.
  const graze = layoutFrom([-Math.cos(6 * RAD) * Math.cos(30 * RAD), -Math.cos(6 * RAD) * Math.sin(30 * RAD), -Math.sin(6 * RAD)]);
  assert.ok(graze.faded.has('plane-2') && graze.faded.has('rotate-2'));
  assert.ok(!graze.faded.has('axis-2') && !graze.faded.has('rotate-0') && !graze.faded.has('rotate-1'));
  assertReachable(graze, 'grazing');
});

test('turned pivot axes and the single-purpose modes', () => {
  const m = rotationMatrix([20, 0, 30]);
  const axes = UNIT.map((a) => transformVector(m, a));
  for (const view of [[-1, -1, -1], [0, 1, 0], [0, 0, -1], [0.3, 1, -0.2]]) assertReachable(layoutFrom(view, axes), `turned, view ${view}`);
  // Rotate only: no translate zone, so the whole drawn half of each ring takes the pointer.
  const rotate = layoutFrom([-1, -1, -1], UNIT, { translating: false });
  for (let axis = 0; axis < 3; axis++) {
    const { outer } = rotate.shown[`rotate-${axis}`];
    assert.equal(outer.length, 1, 'one unbroken run');
    const dip = outer[0][Math.floor(outer[0].length / 2)];
    assert.equal(rotate.pick(dip), `rotate-${axis}`, 'taken at its point nearest the pivot');
  }
  const translate = layoutFrom([-1, -1, -1], UNIT, { rotating: false });
  assert.ok(translate.handles.every((h) => h.kind !== 'rotate'));
  assertReachable(translate, 'translate only');
});
