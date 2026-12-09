// Exact offsets of open line/arc chains for Thin Extrude (thin-chain.js), against closed-form points and areas.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endOf, offsetChain, outlineArea, startOf, wallOutline } from '../src/thin-chain.js';

const close = (a, b, t = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= t), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
const line = (a, b) => ({ kind: 'line', a, b });
const L = [line([0, 0], [20, 0]), line([20, 0], [20, 10])]; // along +X, then a left turn up +Y

test('lines offset to parallel lines and meet at the exact corner', () => {
  const left = offsetChain(L, 2);
  close(startOf(left[0]), [0, 2]); close(endOf(left[0]), [18, 2]); close(startOf(left[1]), [18, 2]); close(endOf(left[1]), [18, 10]);
  const right = offsetChain(L, -2);
  close(endOf(right[0]), [22, -2]); close(startOf(right[1]), [22, -2]); close(endOf(right[1]), [22, 10]);
});
test('a wall outline encloses the exact area of each location', () => {
  assert.ok(Math.abs(Math.abs(outlineArea(wallOutline(L, 0, 2))) - (20 * 2 + 2 * 8)) < 1e-9);
  assert.ok(Math.abs(Math.abs(outlineArea(wallOutline(L, -2, 0))) - (22 * 2 + 2 * 10)) < 1e-9);
  assert.ok(Math.abs(Math.abs(outlineArea(wallOutline(L, -1, 1))) - (21 * 2 + 2 * 9)) < 1e-9);
});
test('arcs offset to concentric arcs; a line and an arc meet exactly', () => {
  const quarter = [{ kind: 'arc', c: [0, 0], r: 10, start: 0, sweep: Math.PI / 2 }];
  // Counter-clockwise travel: left is towards the centre.
  assert.equal(offsetChain(quarter, 1)[0].r, 9);
  assert.equal(offsetChain(quarter, -1)[0].r, 11);
  assert.ok(Math.abs(Math.abs(outlineArea(wallOutline(quarter, -1, 1))) - Math.PI / 4 * (121 - 81)) < 1e-9);
  // A line into a tangent arc (a slot-like J): the offsets stay tangent and meet without trimming.
  const J = [line([0, 0], [10, 0]), { kind: 'arc', c: [10, 5], r: 5, start: -Math.PI / 2, sweep: Math.PI }];
  const out = offsetChain(J, -1);
  close(endOf(out[0]), startOf(out[1]));
  assert.equal(out[1].r, 6);
  // Area of the wall: straight part 10 x 2 plus the half ring between radii 4 and 6.
  assert.ok(Math.abs(Math.abs(outlineArea(wallOutline(J, -1, 1))) - (20 + Math.PI / 2 * (36 - 16))) < 1e-9);
});
test('offsets that would reverse a piece are refused', () => {
  assert.throws(() => offsetChain([line([0, 0], [1, 0]), line([1, 0], [1, 10]), line([1, 10], [10, 10])], 3), /longer|reduce the wall thickness/);
  assert.throws(() => offsetChain([{ kind: 'arc', c: [0, 0], r: 2, start: 0, sweep: 1 }], 3), /thicker than an arc/);
});
