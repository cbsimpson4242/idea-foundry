// The frame the pieces of one cylinder or circle are brought into before their angular spans are joined (drawing-kernel.js
// cylinderTurns, circleTurns), on records made by hand as the model table makes them (docs/DRAWINGS.md, "Dimensions and notes": the
// Ø / R rule). Real models seldom give two pieces of one cylinder with opposite axis directions, a left-handed frame or another X
// reference, so each piece here is described every way the kernel could describe it: its axis either way, its frame right- or
// left-handed, its X reference turned by any angle, its point anywhere on the axis; and the whole is turned to an arbitrary direction.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circleTurns, cylinderTurns } from '../src/drawing-kernel.js';
import { isDiameter } from '../src/drawing-dimension-tool.js';

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
let seed = 99;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const unit = (v) => { const l = Math.hypot(...v); return v.map((value) => value / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// A rotation taking the z axis to an arbitrary direction (the columns e1, e2, e3), and a turn of the whole about it.
function randomRotation() {
  const e3 = unit([random() - 0.5, random() - 0.5, random() - 0.5]);
  const e1 = unit(cross(e3, Math.abs(e3[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(e3, e1);
  return (v) => [0, 1, 2].map((i) => v[0] * e1[i] + v[1] * e2[i] + v[2] * e3[i]);
}
// The ways a piece can be described: its axis along +z or -z (`up`), its frame direct or not (`n`), its X reference at `alpha`.
const DESCRIPTIONS = [];
for (const up of [1, -1]) for (const n of [1, -1]) DESCRIPTIONS.push({ up, n });
const describe = (k) => ({ ...DESCRIPTIONS[k % 4], alpha: (random() - 0.5) * 4 * TAU });

// A cylinder's face of radius r about the axis through (cx, cy) along z, over the directions from th0 to th1 (radians, counter-clockwise
// seen from +z) and from z0 to z1, as the model table records it with that description (drawing-kernel.js sourceOf: the surface's
// point at (u, v) is p + v x + r (cos u X + sin u Y), Y = n x × X; `a` the direction at uMin, `w` uMax - uMin, `v` [vMin, vMax]).
function face({ th0, th1, z0, z1, r = 5, centre = [3, -2], o = 1 }, { up, n, alpha }, rotate) {
  const x = [0, 0, up];
  const X = [Math.cos(alpha), Math.sin(alpha), 0], Y = cross(x, X).map((value) => n * value);
  // The direction at u turns at alpha + s u about +z.
  const s = up * n;
  const [u0, u1] = s > 0 ? [th0 - alpha, th1 - alpha] : [alpha - th1, alpha - th0];
  const pz = (random() - 0.5) * 200;
  const v = up > 0 ? [z0 - pz, z1 - pz] : [pz - z1, pz - z0];
  const a = [0, 1, 2].map((i) => Math.cos(u0) * X[i] + Math.sin(u0) * Y[i]);
  return { x: rotate(x), p: rotate([centre[0], centre[1], pz]), r, w: u1 - u0, a: rotate(a), n, v, o };
}
// A circle's arc of radius r about (cx, cy, z) over the directions th0 to th1, its axis +z or -z (`up`): it runs right-handed about
// its axis from `a` to `b`.
function arc({ th0, th1, z = 4, r = 5, centre = [3, -2] }, up, rotate) {
  const point = (th) => rotate([centre[0] + r * Math.cos(th), centre[1] + r * Math.sin(th), z]);
  const [a, b] = up > 0 ? [point(th0), point(th1)] : [point(th1), point(th0)];
  return { k: 'circle', c: rotate([centre[0], centre[1], z]), x: rotate([0, 0, up]), r, w: th1 - th0, a, b };
}
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) <= 1e-9, `${what}: ${actual} vs ${expected}`);
// Every description of each piece (all sixteen pairs of descriptions for two pieces), several random turns of the whole.
function eachDescription(count, body) {
  for (let trial = 0; trial < 6; trial++) {
    const rotate = trial === 0 ? (v) => v : randomRotation();
    for (let code = 0; code < 4 ** count; code++) {
      const ways = Array.from({ length: count }, (_, i) => describe(Math.floor(code / 4 ** i)));
      body(ways, rotate, `${ways.map((way) => `${way.up > 0 ? '+' : '-'}x n ${way.n} X at ${(way.alpha / DEG).toFixed(0)}°`).join(', ')} (turn ${trial})`);
    }
  }
}

test('two opposite halves of a cylinder, each described any way: a whole turn', () => {
  eachDescription(2, ([first, second], rotate, what) => {
    const pieces = [face({ th0: 0.3, th1: 0.3 + Math.PI, z0: 0, z1: 10 }, first, rotate), face({ th0: 0.3 + Math.PI, th1: 0.3 + TAU, z0: 0, z1: 10 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, TAU, what); near(piece.q, TAU, what); }
  });
});

test('the same half of a cylinder described twice, any two ways: half a turn, not a whole one', () => {
  eachDescription(2, ([first, second], rotate, what) => {
    const pieces = [face({ th0: 1, th1: 1 + Math.PI, z0: 0, z1: 10 }, first, rotate), face({ th0: 1, th1: 1 + Math.PI, z0: 0, z1: 10 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, Math.PI, what); near(piece.q, 0, what); assert.equal(isDiameter(piece), false, what); }
  });
});

test('the two lands of a double-D, each described any way: facing each other, so measured across', () => {
  const half = Math.asin(0.7);
  eachDescription(2, ([first, second], rotate, what) => {
    const pieces = [face({ th0: -half, th1: half, z0: 0, z1: 10 }, first, rotate), face({ th0: Math.PI - half, th1: Math.PI + half, z0: 0, z1: 10 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, 4 * half, what); near(piece.q, 4 * half, what); assert.equal(isDiameter(piece), true, what); }
    // Two lands not facing each other (the second turned by a quarter): nothing measured across.
    const apart = [face({ th0: -half, th1: half, z0: 0, z1: 10 }, first, rotate), face({ th0: Math.PI / 2 - half, th1: Math.PI / 2 + half, z0: 0, z1: 10 }, second, rotate)];
    cylinderTurns(apart);
    for (const piece of apart) { near(piece.q, 0, `apart: ${what}`); assert.equal(isDiameter(piece), false, what); }
  });
});

test('three pieces of a cylinder, left-handed frames and X references at any angle among them: the union of their spans', () => {
  // 0° to 100°, 80° to 170° and 200° to 260°: together 230°.
  eachDescription(3, (ways, rotate, what) => {
    const pieces = [[0, 100], [80, 170], [200, 260]].map(([a, b], i) => face({ th0: a * DEG, th1: b * DEG, z0: -5, z1: 5 }, ways[i], rotate));
    cylinderTurns(pieces);
    // Held across: 20° to 80° (opposite 200° to 260°) and 200° to 260°.
    for (const piece of pieces) { near(piece.t, 230 * DEG, what); near(piece.q, 120 * DEG, what); }
  });
});

test('pieces of a cylinder at different places along the axis, described any way: bands by each piece\'s own point and axis sense', () => {
  eachDescription(2, ([first, second], rotate, what) => {
    // Opposite halves one above the other, not overlapping: half a turn each.
    let pieces = [face({ th0: 0, th1: Math.PI, z0: 0, z1: 10 }, first, rotate), face({ th0: Math.PI, th1: TAU, z0: 12, z1: 20 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, Math.PI, `apart: ${what}`); near(piece.q, 0, `apart: ${what}`); }
    // Overlapping from 6 to 10: a whole turn there, so for both.
    pieces = [face({ th0: 0, th1: Math.PI, z0: 0, z1: 10 }, first, rotate), face({ th0: Math.PI, th1: TAU, z0: 6, z1: 20 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, TAU, `overlapping: ${what}`); near(piece.q, TAU, `overlapping: ${what}`); }
    // Meeting end to end at 10: no band of both.
    pieces = [face({ th0: 0, th1: Math.PI, z0: 0, z1: 10 }, first, rotate), face({ th0: Math.PI, th1: TAU, z0: 10, z1: 20 }, second, rotate)];
    cylinderTurns(pieces);
    for (const piece of pieces) { near(piece.t, Math.PI, `end to end: ${what}`); near(piece.q, 0, `end to end: ${what}`); }
  });
});

test('arcs of one circle with their axes either way: the union of their spans, starting from the end of an arc against the frame', () => {
  for (let trial = 0; trial < 6; trial++) {
    const rotate = trial === 0 ? (v) => v : randomRotation();
    for (const [up1, up2] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const what = `${up1} ${up2} (turn ${trial})`;
      let edges = [arc({ th0: 0.4, th1: 0.4 + Math.PI }, up1, rotate), arc({ th0: 0.4 + Math.PI, th1: 0.4 + TAU }, up2, rotate)];
      circleTurns(edges);
      for (const edge of edges) { near(edge.t, TAU, `opposite halves ${what}`); near(edge.q, TAU, `opposite halves ${what}`); }
      edges = [arc({ th0: 0.4, th1: 0.4 + Math.PI }, up1, rotate), arc({ th0: 0.4, th1: 0.4 + Math.PI }, up2, rotate)];
      circleTurns(edges);
      for (const edge of edges) { near(edge.t, Math.PI, `the same half ${what}`); near(edge.q, 0, `the same half ${what}`); }
      edges = [arc({ th0: 0, th1: 100 * DEG }, up1, rotate), arc({ th0: 150 * DEG, th1: 200 * DEG }, up2, rotate), arc({ th0: 190 * DEG, th1: 250 * DEG }, -up2, rotate)];
      circleTurns(edges);
      // Held across: 0° to 70° and 180° to 250°.
      for (const edge of edges) { near(edge.t, 200 * DEG, `three arcs ${what}`); near(edge.q, 140 * DEG, `three arcs ${what}`); }
      // A double-D's two arcs, their axes either way: measured across.
      const half = Math.asin(0.7);
      edges = [arc({ th0: -half, th1: half }, up1, rotate), arc({ th0: Math.PI - half, th1: Math.PI + half }, up2, rotate)];
      circleTurns(edges);
      for (const edge of edges) { near(edge.q, 4 * half, `double-D ${what}`); assert.equal(isDiameter(edge), true, what); }
    }
  }
});
