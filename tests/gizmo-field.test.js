import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldWidth, formatFieldValue, parseFieldText, pillOffsets, unitSuffix } from '../src/gizmo-field.js';
import { TAB_HANDLES, componentKey, handleComponents, turnedPose, turnedTexts, worldPose } from '../src/move-session.js';
import { applyMove, rotateAbout, rotationMatrix, transformVector } from '../src/move-math.js';
import { rotateAboutVector } from '../src/move-refs.js';
import { placeLabel } from '../src/overlay-layout.js';

const near = (actual, expected, tolerance = 1e-9, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} vs ${expected}`);
const nearAll = (actual, expected, tolerance = 1e-9, message = '') => expected.forEach((value, index) => near(actual[index], value, tolerance, `${message}[${index}]`));
// A right-handed frame turned 30° about Z, then tilted 20° about the new X (Set Pivot on an edge of a turned body).
const turnedAxes = () => {
  const m = rotationMatrix([20, 0, 30]);
  return [0, 1, 2].map((i) => transformVector(m, [0, 1, 2].map((k) => (k === i ? 1 : 0))));
};

test('a live value reads in millimetres or degrees, rounded as the panel rounds, with no negative zero', () => {
  assert.equal(formatFieldValue(12.34567), '12.346');
  assert.equal(formatFieldValue(-0.0001), '0');
  assert.equal(formatFieldValue(-2.5), '-2.5');
  assert.equal(formatFieldValue(NaN), '');
  assert.equal(unitSuffix('mm'), 'mm');
  assert.equal(unitSuffix('deg'), '°');
  assert.equal(unitSuffix(''), '');
});

test('typed text is a number or an expression in the field unit', () => {
  assert.equal(parseFieldText('20'), 20);
  assert.equal(parseFieldText(' -3.5 '), -3.5);
  assert.equal(parseFieldText('10 + 5'), 15);
  assert.equal(parseFieldText('1 cm'), 10);
  assert.equal(parseFieldText('90', 'deg'), 90);
  assert.ok(Number.isNaN(parseFieldText('')));
  assert.ok(Number.isNaN(parseFieldText('abc')));
  assert.ok(Number.isNaN(parseFieldText('-')));
});

test('a field grows with its text within limits', () => {
  assert.equal(fieldWidth(''), 3);
  assert.equal(fieldWidth('12.5'), 5);
  assert.equal(fieldWidth('123456789012345678'), 14);
});

test('the pill goes straight out along the handle first, its near edge a gap from the handle end, then turns aside', () => {
  const size = { width: 80, height: 24 };
  const [right, ...others] = pillOffsets({ x: 1, y: 0 }, size, 12);
  assert.deepEqual(right, [12, -12], 'to the right of the tip, centred on it');
  const [down] = pillOffsets({ x: 0, y: 1 }, size, 12);
  assert.deepEqual(down, [-40, 12], 'below the tip, centred under it');
  assert.equal(others.length, 7);
  assert.deepEqual(others.at(-1), [-92, -12], 'last: behind the handle end');
  // Every candidate keeps the anchor outside the pill.
  for (const [dx, dy] of pillOffsets({ x: 0.6, y: -0.8 }, size, 12)) assert.ok(dx > 0 || dx + size.width < 0 || dy > 0 || dy + size.height < 0, `${dx},${dy}`);
  // With the first spot taken by the gizmo, placeLabel takes the next free candidate and keeps it inside the canvas.
  const anchor = { x: 300, y: 200 };
  const spot = placeLabel(anchor, pillOffsets({ x: 1, y: 0 }, size), 800, 600, [{ left: 305, top: 170, width: 120, height: 60 }], { size });
  assert.ok(!(spot.left < 425 && spot.left + 80 > 305 && spot.top < 230 && spot.top + 24 > 170), JSON.stringify(spot));
  assert.deepEqual([spot.width, spot.height], [80, 24]);
  const edge = placeLabel({ x: 795, y: 10 }, pillOffsets({ x: 1, y: 0 }, size), 800, 600, [], { size });
  assert.ok(edge.left + 80 <= 800 && edge.left >= 0 && edge.top >= 0, 'clamped inside a narrow canvas');
});

test('each Move handle maps to its panel fields: arrows to distances, plane handles to the two in-plane distances, arcs to angles', () => {
  const keys = (type, axis) => handleComponents({ type, axis }).map(componentKey);
  assert.deepEqual(keys('axis', 0), ['tx']);
  assert.deepEqual(keys('axis', 2), ['tz']);
  assert.deepEqual(keys('plane', 0), ['ty', 'tz'], 'the YZ plane handle');
  assert.deepEqual(keys('plane', 1), ['tx', 'tz'], 'the ZX plane handle, in X, Z order');
  assert.deepEqual(keys('plane', 2), ['tx', 'ty'], 'the XY plane handle');
  assert.deepEqual(keys('rotate', 1), ['ry']);
  assert.deepEqual(keys('centre', 0), []);
  assert.deepEqual(handleComponents(null), []);
  assert.deepEqual(TAB_HANDLES.map(({ type, axis }) => `${type}-${axis}`), ['axis-0', 'axis-1', 'axis-2', 'rotate-0', 'rotate-1', 'rotate-2']);
});

test('along turned pivot axes a pose reads as components along the axes and angles about them, and back', () => {
  const axes = turnedAxes();
  const t = [10, -4, 7];
  const r = [12, -25, 40];
  const turned = turnedPose(t, r, axes);
  t.forEach((_, i) => near(turned.t[i], axes[i].reduce((sum, value, k) => sum + value * t[k], 0), 1e-12));
  const back = worldPose(turned.t, turned.r, axes);
  nearAll(back.t, t, 1e-9, 't');
  nearAll(back.r, r, 1e-6, 'r');
  // World axes: the turned pose is the pose.
  const world = turnedPose(t, r, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  nearAll(world.t, t); nearAll(world.r, r, 1e-6);
  assert.ok(turnedPose(t, [NaN, 0, 0], axes).r.every(Number.isNaN));
});

test('an arc about a turned axis changes only that turned angle, as a world arc changes only its world angle', () => {
  const axes = turnedAxes();
  const start = { t: [1, 2, 3], r: [0, 0, 0], pivot: [0, 0, 0] };
  const after = rotateAboutVector(start, axes[2], 35);
  nearAll(turnedPose(after.t, after.r, axes).r, [0, 0, 35], 1e-6);
  const twice = rotateAboutVector(after, axes[2], 10);
  nearAll(turnedPose(twice.t, twice.r, axes).r, [0, 0, 45], 1e-6);
  const worldZ = rotateAbout({ t: [0, 0, 0], r: [0, 0, 20], pivot: [0, 0, 0] }, 2, 15);
  nearAll(worldZ.r, [0, 0, 35], 1e-9);
});

test('a value typed along a turned axis writes the X/Y/Z fields so the body moves by exactly that along the axis', () => {
  const axes = turnedAxes();
  const base = turnedPose([3, 4, 5], [0, 0, 0], axes);
  const texts = turnedTexts(base, axes, { kind: 't', index: 0 }, base.t[0] + 20, String(base.t[0] + 20));
  assert.deepEqual(Object.keys(texts), ['tx', 'ty', 'tz']);
  const t = ['tx', 'ty', 'tz'].map((key) => Number(texts[key]));
  const moved = t.map((value, k) => value - [3, 4, 5][k]);
  nearAll(moved, axes[0].map((value) => value * 20), 1e-8, 'moved 20 mm along the turned X axis');
  // A typed angle about turned Z: the world angles that make it.
  const angles = turnedTexts(base, axes, { kind: 'r', index: 2 }, 30, '30');
  assert.deepEqual(Object.keys(angles), ['rx', 'ry', 'rz']);
  const r = ['rx', 'ry', 'rz'].map((key) => Number(angles[key]));
  const point = [7, -2, 4];
  nearAll(applyMove({ t: [0, 0, 0], r, pivot: [0, 0, 0] }, point), applyMove(rotateAboutVector({ t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, axes[2], 30), point), 1e-7);
  // Text that is not a number goes, as typed, to each field the component feeds, which refuses it as the panel would.
  assert.deepEqual(turnedTexts(base, axes, { kind: 't', index: 2 }, NaN, 'abc'), { tx: 'abc', ty: 'abc', tz: 'abc' });
  const flat = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
  assert.deepEqual(turnedTexts(turnedPose([0, 0, 0], [0, 0, 0], flat), flat, { kind: 't', index: 0 }, NaN, '-'), { ty: '-' }, 'turned X along world Y feeds only Y');
  assert.deepEqual(turnedTexts(base, axes, { kind: 'r', index: 0 }, NaN, ''), { rx: '', ry: '', rz: '' });
});
