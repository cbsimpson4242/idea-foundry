import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACE_GIZMO, handleAxes, pickFaceHandle, pushUsable, taperGrip, tiltAngles, tiltBasis, tiltUsable, worldAxisOf } from '../src/face-gizmo-layout.js';
import { GIZMO, arrowParts, polylineDistance, segmentDistance } from '../src/move-gizmo-layout.js';
import { frameOf } from '../src/frames.js';

const near = (actual, expected, tolerance = 1e-9, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} vs ${expected}`);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const RAD = Math.PI / 180;
// `vector` turned by `degrees` about the unit `axis` (Rodrigues).
const turn = (vector, axis, degrees) => {
  const c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD), k = cross(axis, vector), d = dot(axis, vector);
  return vector.map((value, i) => value * c + k[i] * s + axis[i] * d * (1 - c));
};
const TOP = frameOf({ axis: 'z', sign: 1, offset: 25 });

// An orthographic camera looking along `view` (Z up unless looking straight up or down), the face centre drawn at (400, 300): the
// same decisions face-gizmo.js makes, without the DOM. -> { origin, tip, arcs, handles (pickable), faded: Set, pick(p) }.
function layoutFrom(view, frame = TOP, { pushOnly = false, taper = false } = {}) {
  view = unit(view);
  const up0 = Math.abs(view[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const right = unit(cross(view, up0));
  const up = cross(right, view);
  const origin = { x: 400, y: 300 };
  const px = (w) => ({ x: origin.x + dot(w, right), y: origin.y - dot(w, up) });
  const handles = [];
  const faded = new Set();
  const tip = px(frame.normal.map((c) => c * FACE_GIZMO.arrow));
  const parts = arrowParts(origin, tip);
  if (pushUsable(origin, tip)) handles.push({ id: 'push', kind: 'push', grip: parts.grip }); else faded.add('push');
  const arcs = {};
  if (taper) handles.push({ id: 'taper', kind: 'taper', polygon: taperGrip(tip, parts.dir).diamond });
  tiltBasis(frame).forEach(({ axis, u, v }, index) => {
    if (pushOnly) return;
    const id = `tilt-${index}`;
    const sample = tiltAngles(index).angles.map((d) => px(u.map((c, i) => (c * Math.cos(d * RAD) + v[i] * Math.sin(d * RAD)) * FACE_GIZMO.tilt)));
    arcs[id] = sample;
    if (tiltUsable(axis, view)) handles.push({ id, kind: 'tilt', runs: [sample] }); else faded.add(id);
  });
  return { origin, tip, parts, arcs, handles, faded, pick: (p) => pickFaceHandle(p, origin, handles) };
}
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const crosses = (a, b, c, d) => {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};

test('the face gizmo matches the Move gizmo: arrow tip, head and the tilt arcs on the ring radius, outside the arrow', () => {
  assert.equal(FACE_GIZMO.arrow, 86);
  assert.equal(GIZMO.head, 16);
  assert.equal(GIZMO.headHalf * 2, 14);
  assert.equal(FACE_GIZMO.tilt, 118);
  assert.ok(FACE_GIZMO.tilt > FACE_GIZMO.arrow + GIZMO.tolerance.axis, 'the arcs lie outside the arrow and its picking reach');
  assert.equal(FACE_GIZMO.parallel, 1);
});

test('worldAxisOf: the world axis a direction is parallel to, either sense, within 1°; none otherwise', () => {
  assert.equal(worldAxisOf([1, 0, 0]), 0);
  assert.equal(worldAxisOf([0, -1, 0]), 1);
  assert.equal(worldAxisOf([0, 0, 1]), 2);
  assert.equal(worldAxisOf([0, 0, -3]), 2, 'any length');
  assert.equal(worldAxisOf(turn([0, 0, 1], [1, 0, 0], 0.9)), 2, '0.9° off Z is still Z');
  assert.equal(worldAxisOf(turn([0, 0, 1], [1, 0, 0], 1.1)), null, '1.1° off Z is none');
  assert.equal(worldAxisOf(turn([-1, 0, 0], [0, 1, 0], 0.99)), 0);
  assert.equal(worldAxisOf(unit([1, 1, 0])), null);
  assert.equal(worldAxisOf(unit([1, 1, 1])), null);
  assert.equal(worldAxisOf([0, 0, 0]), null);
  assert.equal(worldAxisOf(null), null);
  assert.equal(worldAxisOf([1, 0, 0], 0), 0, 'exactly on the axis at zero tolerance');
});

test('handleAxes: a top face is a blue arrow with a red and a green arc; a side face is coloured by its own axes', () => {
  assert.deepEqual(handleAxes(TOP), { push: 2, tilt: [0, 1] });
  assert.deepEqual(handleAxes(frameOf({ axis: 'z', sign: -1, offset: 0 })).push, 2, 'the bottom face: blue too');
  for (const [axis, index] of [['x', 0], ['y', 1]]) {
    for (const sign of [1, -1]) {
      const frame = frameOf({ axis, sign, offset: 10 });
      const colours = handleAxes(frame);
      assert.equal(colours.push, index, `${sign > 0 ? '+' : '-'}${axis} face arrow`);
      // The arcs turn about the face's right and up, the two other world axes.
      assert.deepEqual([...colours.tilt].sort(), [0, 1, 2].filter((a) => a !== index), `${sign > 0 ? '+' : '-'}${axis} face arcs`);
      assert.deepEqual(colours.tilt, [worldAxisOf(frame.right), worldAxisOf(frame.up)]);
    }
  }
  // A face tilted 30° about X: its arrow and its vertical arc are parallel to no axis (white); the arc about X stays red.
  const up = turn([0, 1, 0], [1, 0, 0], 30);
  const tilted = { right: [1, 0, 0], up, normal: cross([1, 0, 0], up) };
  assert.deepEqual(handleAxes(tilted), { push: null, tilt: [0, null] });
  // Within 1° still counts: a face tilted half a degree keeps its colours.
  const slight = turn([0, 1, 0], [1, 0, 0], 0.5);
  assert.deepEqual(handleAxes({ right: [1, 0, 0], up: slight, normal: cross([1, 0, 0], slight) }), { push: 2, tilt: [0, 1] });
});

test('fading: the arrow by its screen length (the Move arrows\' 0.3), an arc by how edge-on its plane is (0.2)', () => {
  const o = { x: 0, y: 0 };
  assert.equal(pushUsable(o, { x: 86, y: 0 }), true);
  assert.equal(pushUsable(o, { x: 0, y: 0.3 * 86 + 0.01 }), true);
  assert.equal(pushUsable(o, { x: 0, y: 0.3 * 86 - 0.01 }), false);
  assert.equal(pushUsable(o, o), false, 'straight at the camera');
  assert.equal(tiltUsable([1, 0, 0], [1, 0, 0]), true, 'face-on');
  assert.equal(tiltUsable([1, 0, 0], unit([0.21, 1, 0]).map((c) => c)), true);
  assert.equal(tiltUsable([1, 0, 0], [0.19, Math.sqrt(1 - 0.19 ** 2), 0]), false);
  assert.equal(tiltUsable([1, 0, 0], [0, 0, -1]), false, 'edge-on');
});

test('tiltAngles: a 50° arc in 16 steps, its grip in the middle; a start overrides the first angle', () => {
  const first = tiltAngles(0);
  assert.equal(first.angles.length, 17);
  near(first.angles[0], 110); near(first.angles.at(-1), 160); near(first.grip, 135);
  const second = tiltAngles(1);
  near(second.angles[0], 20); near(second.angles.at(-1), 70); near(second.grip, 45);
  const plane = tiltAngles(0, 20);
  near(plane.angles[0], 20); near(plane.grip, 45);
  assert.equal(tiltAngles(0, null).angles[0], 110);
});

test('taperGrip: beside the tip on the side facing left (up for a horizontal shaft), back from the tip', () => {
  const up = taperGrip({ x: 100, y: 100 }, { x: 0, y: -1 });
  assert.deepEqual(up.side, { x: -1, y: 0 });
  assert.deepEqual(up.at, { x: 70, y: 106 });
  assert.equal(up.diamond.length, 4);
  const right = taperGrip({ x: 100, y: 100 }, { x: 1, y: 0 });
  assert.deepEqual(right.side, { x: 0, y: -1 });
  assert.deepEqual(right.at, { x: 94, y: 70 });
  const left = taperGrip({ x: 100, y: 100 }, { x: -1, y: 0 });
  assert.deepEqual(left.side, { x: 0, y: -1 });
});

test('picking: the nearest handle within its tolerance; nothing at the centre or far away', () => {
  const layout = layoutFrom([1, -1.4, 1].map((c) => -c));
  assert.deepEqual([...layout.faded], [], 'nothing faded in the isometric view');
  const { origin, tip, arcs, pick } = layout;
  assert.equal(pick(lerp(origin, tip, 0.6)), 'push', 'on the arrow');
  assert.equal(pick(tip), 'push', 'at its tip');
  const along = { x: (tip.x - origin.x) / Math.hypot(tip.x - origin.x, tip.y - origin.y), y: (tip.y - origin.y) / Math.hypot(tip.x - origin.x, tip.y - origin.y) };
  const mid = lerp(origin, tip, 0.6);
  const arrowOnly = [layout.handles.find((h) => h.id === 'push')];
  assert.equal(pickFaceHandle({ x: mid.x - along.y * 12, y: mid.y + along.x * 12 }, origin, arrowOnly), 'push', '12 px beside the arrow');
  assert.equal(pickFaceHandle({ x: mid.x - along.y * 14, y: mid.y + along.x * 14 }, origin, arrowOnly), null, '14 px beside it: out of reach');
  assert.equal(pick(origin), null, 'the centre takes nothing');
  for (const id of ['tilt-0', 'tilt-1']) {
    const arc = arcs[id];
    assert.equal(pick(arc[8]), id, `on ${id}`);
    assert.equal(pick(arc[0]), id, `at the start of ${id}`);
  }
  assert.equal(pick({ x: origin.x + 300, y: origin.y + 300 }), null, 'far from the gizmo');
  // Off an arc towards the centre, still nearer the arc than the arrow: the arc.
  const mid0 = arcs['tilt-0'][8];
  const inward = { x: mid0.x + (origin.x - mid0.x) / Math.hypot(origin.x - mid0.x, origin.y - mid0.y) * 5, y: mid0.y + (origin.y - mid0.y) / Math.hypot(origin.x - mid0.x, origin.y - mid0.y) * 5 };
  assert.ok(polylineDistance(inward, arcs['tilt-0']) < segmentDistance(inward, ...layout.parts.grip), 'the probe is nearer the arc');
  assert.equal(pick(inward), 'tilt-0', '5 px inside the red arc');
});

test('picking with a taper grip: the grip is taken on itself, the arrow beside it', () => {
  const layout = layoutFrom([1, -1.4, 1].map((c) => -c), TOP, { pushOnly: true, taper: true });
  const grip = taperGrip(layout.tip, layout.parts.dir);
  assert.equal(layout.pick(grip.at), 'taper');
  assert.equal(layout.pick({ x: grip.at.x + 10, y: grip.at.y }), 'taper', 'within reach of the diamond');
  assert.equal(layout.pick(lerp(layout.origin, layout.tip, 0.7)), 'push');
  assert.equal(layout.handles.some((h) => h.kind === 'tilt'), false, 'Extrude has no arcs');
});

test('the hard views: from Top a top face fades everything, from Front its arrow and the arc about X stay', () => {
  const top = layoutFrom([0, 0, -1]);
  assert.deepEqual([...top.faded].sort(), ['push', 'tilt-0', 'tilt-1'], 'Top: the arrow points at the camera, both arcs edge-on');
  assert.equal(top.pick(top.origin), null);
  const front = layoutFrom([0, 1, 0]);
  // Looking along +Y: the arrow (Z) is square to the view; the arc about X turns in the YZ plane, which Front sees edge-on; the
  // arc about Y turns in XZ, face-on.
  assert.deepEqual([...front.faded].sort(), ['tilt-0']);
  assert.equal(front.pick(lerp(front.origin, front.tip, 0.6)), 'push');
  assert.equal(front.pick(front.arcs['tilt-1'][8]), 'tilt-1');
  // A side (+X) face from the Right view: its arrow points at the camera.
  const side = layoutFrom([-1, 0, 0], frameOf({ axis: 'x', sign: 1, offset: 30 }));
  assert.equal(side.faded.has('push'), true);
});

test('the tilt arcs never cross the arrow, from any view where they can be used', () => {
  const frames = [TOP, frameOf({ axis: 'x', sign: 1, offset: 0 }), frameOf({ axis: 'y', sign: -1, offset: 0 })];
  const up = turn([0, 1, 0], [1, 0, 0], 35);
  frames.push({ right: [1, 0, 0], up, normal: cross([1, 0, 0], up) });
  let checked = 0;
  let worst = Infinity;
  for (const frame of frames) {
    for (let azimuth = 0; azimuth < 360; azimuth += 15) {
      for (let elevation = -80; elevation <= 80; elevation += 10) {
        const view = [-Math.cos(elevation * RAD) * Math.cos(azimuth * RAD), -Math.cos(elevation * RAD) * Math.sin(azimuth * RAD), -Math.sin(elevation * RAD)];
        const layout = layoutFrom(view, frame);
        if (layout.faded.has('push')) continue;
        for (const id of ['tilt-0', 'tilt-1']) {
          if (layout.faded.has(id)) continue;
          const arc = layout.arcs[id];
          for (let i = 1; i < arc.length; i++) {
            assert.equal(crosses(layout.origin, layout.tip, arc[i - 1], arc[i]), false, `${id} crosses the arrow (az ${azimuth}, el ${elevation})`);
          }
          // And keeps clear of it: never touching the shaft.
          const clearance = Math.min(...arc.map((p) => segmentDistance(p, layout.origin, layout.tip)));
          assert.ok(clearance > 3, `${id} clear of the arrow by ${clearance} px (az ${azimuth}, el ${elevation})`);
          worst = Math.min(worst, clearance);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 500, `views checked: ${checked}`);
  console.log(`tilt arcs vs arrow: ${checked} usable arcs checked, nearest ${worst.toFixed(1)} px`);
});
