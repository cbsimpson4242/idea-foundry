import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conicPoint, dot, orderFaces, scale, sectionConic, setbackFactor, sub, unit, wedgeAngle } from '../src/round-section.js';

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const angled = (degrees) => { const r = degrees * Math.PI / 180; return [[1, 0, 0], [Math.cos(r), Math.sin(r), 0]]; };
const same = (a, b, tolerance = 1e-9) => a.forEach((value, axis) => near(value, b[axis], tolerance));

test('equal setbacks in a right-angle wedge are exactly a circle of that radius', () => {
  const [u1, u2] = angled(90);
  const conic = sectionConic(u1, u2, 3, 3);
  assert.ok(conic.circular);
  near(conic.a, 3);
  near(conic.b, 3);
  same(conic.centre, [3, 3, 0]);
  near(conic.area, 9 - Math.PI * 9 / 4, 1e-4);
});

test('equal setbacks in any wedge reproduce the circle of the classic fillet', () => {
  for (const degrees of [30, 60, 75, 110, 135, 160]) {
    const [u1, u2] = angled(degrees);
    const radius = 2;
    const setback = radius * setbackFactor(u1, u2);
    const conic = sectionConic(u1, u2, setback, setback);
    assert.ok(conic.circular, `${degrees}° is a circle`);
    near(conic.a, radius, 1e-7);
    near(conic.b, radius, 1e-7);
  }
});

test('unequal setbacks give an ellipse that touches both faces tangentially, at the right places', () => {
  for (const degrees of [45, 90, 120]) {
    const [u1, u2] = angled(degrees);
    const conic = sectionConic(u1, u2, 4, 1.5);
    assert.ok(!conic.circular);
    assert.ok(conic.a > conic.b);
    same(conicPoint(conic, conic.start), scale(u1, 4), 1e-9);
    same(conicPoint(conic, conic.end), scale(u2, 1.5), 1e-9);
    near(dot(conic.major, conic.minor), 0, 1e-9);
    // Tangent to face 1 at T1 and to face 2 at T2: the numerical derivative runs along the face.
    const h = 1e-6;
    const d1 = unit(sub(conicPoint(conic, conic.start + h), conicPoint(conic, conic.start)));
    const d2 = unit(sub(conicPoint(conic, conic.end), conicPoint(conic, conic.end - h)));
    near(Math.abs(dot(d1, u1)), 1, 1e-6);
    near(Math.abs(dot(d2, u2)), 1, 1e-6);
  }
});

test('the removed area matches the elliptic quadrant at 90° and shrinks with the setbacks', () => {
  const [u1, u2] = angled(90);
  const conic = sectionConic(u1, u2, 4, 2);
  near(conic.area, 4 * 2 - Math.PI * 4 * 2 / 4, 1e-4);
  assert.ok(sectionConic(u1, u2, 2, 1).area < conic.area);
});

test('a flat or missing wedge is refused', () => {
  assert.throws(() => sectionConic([1, 0, 0], [-1, 0, 0], 1, 1), /angle/);
  assert.throws(() => sectionConic([1, 0, 0], [0, 1, 0], 0, 1), /angle/);
});

test('face A is the one leaving the edge more horizontally, whichever order they arrive in', () => {
  assert.equal(orderFaces([-1, 0, 0], [0, 0, -1]), true);
  assert.equal(orderFaces([0, 0, -1], [-1, 0, 0]), false);
  // Two vertical-wall faces: a stable tie-break that does not depend on the order.
  const x = [1, 0, 0];
  const y = [0, 1, 0];
  assert.notEqual(orderFaces(x, y), orderFaces(y, x));
  // The same face runs first at every corner of a box: the one running along x, whichever way it points.
  assert.equal(orderFaces([-1, 0, 0], [0, 1, 0]), true);
  assert.equal(orderFaces([0, -1, 0], [1, 0, 0]), false);
  assert.equal(orderFaces([1, 0, 0], [0, -1, 0]), true);
  near(wedgeAngle(x, y), Math.PI / 2);
  near(setbackFactor(x, y), 1);
});
