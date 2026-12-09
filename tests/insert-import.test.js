import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { parseSvg, pathCurves, parseTransform } from '../src/svg-import.js';
import { bsplineToBeziers, parseDxf } from '../src/dxf-import.js';
import { drawingToSketch, finishConic, placementMatrix, transformCurve, TAU } from '../src/drawing.js';
import { emptySketch } from '../src/sketch-model.js';
import { validateSketch } from '../src/sketch-solver.js';
import { splineModel } from '../src/sketch-curves.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { calibrate, decalTexel, imageCorners, pixelToPlane, planeToPixel, validateDisplayFeature, defaultCanvas, defaultDecal, MAX_IMAGE_BYTES } from '../src/display-features.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';

// Insert SVG and DXF: exact geometry from hand-written files (every entity and transform), the sketch they become, canvas
// calibration maths and the project file format.
const near = (actual, expected, tolerance = 1e-9, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const nearPoint = (actual, expected, tolerance = 1e-9, message = '') => { assert.equal(actual.length, expected.length, message); actual.forEach((value, i) => near(value, expected[i], tolerance, `${message}[${i}]`)); };
const svg = (body, attrs = 'width="100mm" height="100mm" viewBox="0 0 100 100"') => `<?xml version="1.0"?>\n<!-- test --><svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const finished = (curves) => curves.map((curve) => (curve.kind === 'conic' ? finishConic(curve) : curve));
const sketchOf = (curves) => { const sketch = { ...emptySketch({ origin: 'XY' }), id: 'f1' }; const report = drawingToSketch(sketch, curves); validateSketch(sketch); return { sketch, report }; };

test('SVG units and viewBox: millimetres, inches, pixels, preserveAspectRatio, and y up', () => {
  const a = parseSvg(svg('<line x1="0" y1="0" x2="200" y2="100"/>', 'width="100mm" height="50mm" viewBox="0 0 200 100"'));
  nearPoint(a.curves[0].a, [0, 0]); nearPoint(a.curves[0].b, [100, -50]);
  const inch = parseSvg(svg('<line x1="0" y1="0" x2="1" y2="0"/>', 'width="2in" height="2in" viewBox="0 0 2 2"'));
  nearPoint(inch.curves[0].b, [25.4, 0]);
  const px = parseSvg(svg('<line x1="0" y1="0" x2="96" y2="0"/>', ''));
  nearPoint(px.curves[0].b, [25.4, 0], 1e-12, '96 px is an inch');
  // A 200 x 100 viewBox in a 100 mm square, xMidYMid meet: uniform 0.5 and centred vertically (25 mm down).
  const meet = parseSvg(svg('<line x1="0" y1="0" x2="200" y2="0"/>', 'width="100mm" height="100mm" viewBox="0 0 200 100"'));
  nearPoint(meet.curves[0].a, [0, -25]); nearPoint(meet.curves[0].b, [100, -25]);
  const stretch = parseSvg(svg('<line x1="0" y1="100" x2="200" y2="100"/>', 'width="100mm" height="100mm" viewBox="0 0 200 100" preserveAspectRatio="none"'));
  nearPoint(stretch.curves[0].a, [0, -100]); nearPoint(stretch.curves[0].b, [100, -100]);
});

test('SVG transforms compose down nested groups: translate, rotate about a point, scale, matrix, skew', () => {
  const r = parseSvg(svg('<g transform="translate(10,20)"><g transform="rotate(90)"><line x1="0" y1="0" x2="10" y2="0"/></g></g>'));
  nearPoint(r.curves[0].a, [10, -20]); nearPoint(r.curves[0].b, [10, -30]);
  nearPoint(parseTransform('rotate(90 5 5)'), [0, 1, -1, 0, 10, 0]);
  nearPoint(parseTransform('matrix(1 2 3 4 5 6) scale(2)'), [2, 4, 6, 8, 5, 6]);
  nearPoint(parseTransform('skewX(45)'), [1, 0, 1, 1, 0, 0]);
  const skewed = parseSvg(svg('<line x1="0" y1="10" x2="0" y2="20" transform="skewX(45)"/>'));
  nearPoint(skewed.curves[0].a, [10, -10]); nearPoint(skewed.curves[0].b, [20, -20]);
  // A circle under a non-uniform scale is an exact ellipse; under a rotation it stays a circle.
  const [ellipse] = finished(parseSvg(svg('<circle cx="0" cy="0" r="10" transform="scale(2,1)"/>')).curves);
  assert.equal(ellipse.kind, 'ellipse');
  near(Math.hypot(ellipse.m[0], ellipse.m[1]), 20); near(ellipse.r, 10);
  const [round] = finished(parseSvg(svg('<circle cx="30" cy="40" r="5" transform="rotate(33)"/>')).curves);
  assert.equal(round.kind, 'circle'); near(round.r, 5);
  const [turned] = finished(parseSvg(svg('<ellipse cx="0" cy="0" rx="20" ry="10" transform="rotate(30)"/>')).curves);
  assert.equal(turned.kind, 'ellipse'); near(turned.r, 10, 1e-9);
  near(Math.atan2(turned.m[1], turned.m[0]) * 180 / Math.PI % 180, -30, 1e-9, 'the major axis turned -30° once y points up');
});

test('SVG path data: every command, absolute and relative, implicit repeats and packed arc flags', () => {
  const curves = pathCurves('M10 10 L20 10 H30 V20 l-5 5 h-5 v-5 C 0 0 0 0 10 10 S 20 20 30 30 Q 40 40 50 30 T 70 30 A 5 5 0 0 1 80 30 a5 5 0 105 5 z');
  assert.deepEqual(curves.map((c) => c.kind), ['line', 'line', 'line', 'line', 'line', 'line', 'bezier', 'bezier', 'bezier', 'bezier', 'conic', 'conic', 'line']);
  nearPoint(curves[7].p[1], [20, 20], 0, 'S reflects the previous control point');
  nearPoint(curves[9].p[0], [50, 30], 0);
  // T reflects Q's control (40, 40) about (50, 30) -> (60, 20); its cubic's first control is 2/3 of the way there.
  nearPoint(curves[9].p[1], [50 + (60 - 50) * 2 / 3, 30 + (20 - 30) * 2 / 3]);
  nearPoint(curves.at(-1).b, [10, 10], 0, 'Z closes to the subpath start');
  const implicit = pathCurves('m 0 0 10 0 0 10');
  assert.equal(implicit.length, 2, 'pairs after m are line-tos');
  nearPoint(implicit[1].b, [10, 10]);
  assert.throws(() => pathCurves('L 1 2'), /must start with a move/);
});

test('SVG arcs: the center parameterisation, the sweep flag and out-of-range radii', () => {
  // Sweep 1 from (0,0) to (20,0) about (10,0) passes (10,-10) on screen; with y up that is (10, 10): clockwise.
  const [arc] = finished(parseSvg(svg('<path d="M 0 0 A 10 10 0 0 1 20 0"/>')).curves);
  assert.equal(arc.kind, 'arc'); nearPoint(arc.c, [10, 0], 1e-12); assert.equal(arc.ccw, false);
  nearPoint(arc.s, [0, 0], 0); nearPoint(arc.e, [20, 0], 0);
  // Radii too small for the end points are scaled up (F.6.6): a half circle of radius 10.
  const [scaled] = finished(parseSvg(svg('<path d="M 0 0 A 1 1 0 0 0 20 0"/>')).curves);
  near(Math.hypot(scaled.s[0] - scaled.c[0], scaled.s[1] - scaled.c[1]), 10, 1e-12);
  const [ellipseArc] = finished(parseSvg(svg('<path d="M 0 0 A 20 10 0 0 1 40 0"/>')).curves);
  assert.equal(ellipseArc.kind, 'ellipseArc'); near(ellipseArc.r, 10, 1e-12); nearPoint(ellipseArc.c, [20, 0], 1e-12);
  assert.equal(finished(parseSvg(svg('<path d="M 0 0 A 0 5 0 0 1 10 0"/>')).curves)[0].kind, 'line', 'a zero radius is a line');
});

test('SVG basic shapes: rect (sharp and rounded), circle, ellipse, line, polyline, polygon, use of a symbol; text, images and CSS are skipped', () => {
  const r = parseSvg(svg(`<style>.a{fill:red}</style><defs><symbol id="s"><rect x="0" y="0" width="4" height="2"/></symbol></defs>
    <rect x="10" y="10" width="40" height="20"/><rect x="0" y="50" width="20" height="10" rx="3"/>
    <polyline points="0,0 10,0 10,10"/><polygon points="0,0 10,0 10,10"/><use href="#s" x="80" y="80"/>
    <text x="0" y="0">label</text><image href="a.png" width="10" height="10"/>`));
  assert.deepEqual(r.skipped, { 'CSS style sheets': 1, text: 1, images: 1 });
  assert.match(r.warnings.join(' '), /CSS/);
  const kinds = finished(r.curves).map((c) => c.kind);
  assert.deepEqual(kinds.slice(0, 4), ['line', 'line', 'line', 'line']);
  assert.deepEqual(kinds.slice(4, 12), ['line', 'arc', 'line', 'arc', 'line', 'arc', 'line', 'arc']);
  assert.equal(kinds.length, 4 + 8 + 2 + 3 + 4);
  const used = r.curves.slice(-4);
  nearPoint(used[0].a, [80, -80], 0, 'the symbol at x, y');
});

test('Insert SVG makes exact extrudable sketch profiles: a rounded rectangle, a circle, a parabolic segment and a cubic-Bezier loop', () => {
  const r = parseSvg(svg('<rect x="0" y="0" width="40" height="20" rx="5"/><circle cx="70" cy="10" r="8"/><path d="M0 60 Q10 80 20 60 Z"/><path d="M40 60 C40 80 60 80 60 60 Z"/>'));
  const { sketch, report } = sketchOf(r.curves);
  assert.deepEqual(report.entities, { line: 6, arc: 4, circle: 1, ellipse: 0, ellipseArc: 0, spline: 2, point: 0 });
  const analysis = analyzeSketch(sketch);
  assert.equal(analysis.error, null);
  assert.equal(analysis.profiles.length, 4, 'four closed regions');
  // Every Bezier is reproduced exactly by its two-point spline (same span control points).
  const spline = sketch.entities.find((e) => e.kind === 'spline');
  const pts = spline.points.map((id) => sketch.points.find((p) => p.id === id)).map((p) => [p.u, p.v]);
  const model = splineModel({ points: pts, closed: false, tangents: spline.tangents });
  const original = r.curves.find((c) => c.kind === 'bezier');
  model.spans[0].b.forEach((point, k) => nearPoint(point, original.p[k], 1e-12, `control ${k}`));
});

test('DXF entities: LINE, CIRCLE, ARC, ELLIPSE, LWPOLYLINE and POLYLINE with bulges, POINT, OCS mirroring, layers and skipped text', async () => {
  const text = await readFile(new URL('./fixtures/insert-entities.dxf', import.meta.url), 'utf8');
  const r = parseDxf(text);
  assert.deepEqual(r.units, { code: 4, name: 'mm', mm: 1 });
  assert.deepEqual(r.layers, ['0', 'Holes', 'Outline']);
  assert.deepEqual(r.skipped, { TEXT: 1 });
  const curves = finished(r.curves);
  const by = (layer) => curves.filter((c, i) => r.curves[i].layer === layer);
  const outline = by('Outline');
  // The slot: 20 x 10 with two semicircular ends of radius 5 (bulge 1).
  assert.deepEqual(outline.map((c) => c.kind), ['line', 'arc', 'line', 'arc']);
  nearPoint(outline[1].c, [20, 5], 1e-12); assert.equal(outline[1].ccw, true);
  const holes = by('Holes');
  assert.deepEqual(holes.map((c) => c.kind), ['circle', 'circle']);
  nearPoint(holes[0].c, [5, 5]); near(holes[0].r, 2);
  nearPoint(holes[1].c, [-15, 5], 1e-12, 'extrusion -Z mirrors the OCS x');
  const zero = by('0');
  const arc = zero.find((c) => c.kind === 'arc');
  nearPoint(arc.c, [50, 0]); nearPoint(arc.s, [60, 0], 1e-12); nearPoint(arc.e, [50, 10], 1e-12); assert.equal(arc.ccw, true);
  const ellipse = zero.find((c) => c.kind === 'ellipseArc');
  near(ellipse.r, 5, 1e-12); nearPoint(ellipse.c, [80, 0]); nearPoint(ellipse.s, [90, 0], 1e-12); nearPoint(ellipse.e, [80, 5], 1e-12);
  assert.ok(zero.some((c) => c.kind === 'point'));
  const poly = zero.filter((c) => c.kind === 'arc' && Math.abs(c.c[0] - 105) < 1e-9);
  assert.equal(poly.length, 1, 'the POLYLINE vertex bulge');
  const { sketch } = sketchOf(r.curves.filter((c) => c.layer === 'Outline' || c.layer === 'Holes'));
  assert.equal(analyzeSketch(sketch).profiles.length, 3, 'the slot (with its hole), the hole itself and the mirrored circle');
  assert.throws(() => parseDxf('AutoCAD Binary DXF\r\n\u001a\u0000'), /binary DXF/);
  assert.throws(() => parseDxf('0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n'), /no ENTITIES/);
});

test('DXF INSERT of blocks: base point, insertion, scale, rotation, arrays and nesting; units from $INSUNITS', async () => {
  const text = await readFile(new URL('./fixtures/insert-blocks.dxf', import.meta.url), 'utf8');
  const r = parseDxf(text);
  assert.deepEqual(r.units, { code: 1, name: 'in', mm: 25.4 });
  const lines = r.curves.filter((c) => c.kind === 'line');
  // Block "TICK": a line (1,0)-(3,0) with base (1,0); inserted at (100,0), scale 2, rotated 90°: (100,0)-(100,4).
  nearPoint(lines[0].a, [100, 0], 1e-12); nearPoint(lines[0].b, [100, 4], 1e-12);
  // A 2 x 1 array with column spacing 10 along the insert's (unrotated) x.
  nearPoint(lines[1].a, [0, 50], 1e-12); nearPoint(lines[2].a, [10, 50], 1e-12);
  // "PAIR" nests TICK at (0, 5) inside, inserted at (200, 0): the inner line lands at (200, 5)-(202, 5).
  nearPoint(lines[3].a, [200, 5], 1e-12); nearPoint(lines[3].b, [202, 5], 1e-12);
  // A circle in a block scaled non-uniformly is an exact ellipse.
  const ellipse = finished(r.curves).find((c) => c.kind === 'ellipse');
  near(ellipse.r, 1, 1e-12);
  near(Math.hypot(ellipse.m[0] - ellipse.c[0], ellipse.m[1] - ellipse.c[1]), 3, 1e-12);
});

test('DXF SPLINE: cubic and quadratic B-splines become their exact Bezier spans; rational and fit-point splines are refused', async () => {
  // One clamped cubic span is the Bezier of its control points.
  const one = bsplineToBeziers(3, [0, 0, 0, 0, 1, 1, 1, 1], [[0, 0], [1, 2], [3, 2], [4, 0]]);
  assert.equal(one.length, 1);
  one[0].p.forEach((p, k) => nearPoint(p, [[0, 0], [1, 2], [3, 2], [4, 0]][k], 1e-12));
  // Two spans (knot at 0.5): the Bezier joint is (P1 + P2) / 2 ... of the inserted control polygon; check against de Boor directly.
  const P = [[0, 0], [2, 4], [4, -2], [6, 4], [8, 0]];
  const U = [0, 0, 0, 0, 0.5, 1, 1, 1, 1];
  const two = bsplineToBeziers(3, U, P);
  assert.equal(two.length, 2);
  nearPoint(two[0].p[3], two[1].p[0], 0, 'the spans share their joint');
  // Boehm: inserting 0.5 twice into this knot vector gives the joint ((P1 + 2 P2 + P3) / 4 style); compute it numerically.
  const bez = (b, t) => b.p.reduce((sum, p, k) => [sum[0] + p[0] * [1, 3, 3, 1][k] * (1 - t) ** (3 - k) * t ** k, sum[1] + p[1] * [1, 3, 3, 1][k] * (1 - t) ** (3 - k) * t ** k], [0, 0]);
  const deBoor = (u) => { // reference evaluation by the Cox-de Boor basis
    const N = (i, p, x) => { if (p === 0) return (U[i] <= x && x < U[i + 1]) || (x === 1 && U[i + 1] === 1 && U[i] < 1) ? 1 : 0; const a = U[i + p] - U[i] ? (x - U[i]) / (U[i + p] - U[i]) * N(i, p - 1, x) : 0; const b = U[i + p + 1] - U[i + 1] ? (U[i + p + 1] - x) / (U[i + p + 1] - U[i + 1]) * N(i + 1, p - 1, x) : 0; return a + b; };
    return P.reduce((sum, p, i) => [sum[0] + p[0] * N(i, 3, u), sum[1] + p[1] * N(i, 3, u)], [0, 0]);
  };
  for (const u of [0, 0.1, 0.25, 0.4, 0.5]) nearPoint(bez(two[0], u / 0.5), deBoor(u), 1e-12, `u=${u}`);
  for (const u of [0.6, 0.75, 0.9, 1]) nearPoint(bez(two[1], (u - 0.5) / 0.5), deBoor(u), 1e-12, `u=${u}`);
  const quad = bsplineToBeziers(2, [0, 0, 0, 1, 1, 1], [[0, 0], [5, 10], [10, 0]]);
  nearPoint(quad[0].p[1], [10 / 3, 20 / 3], 1e-12, 'degree elevation');
  const text = await readFile(new URL('./fixtures/insert-splines.dxf', import.meta.url), 'utf8');
  const r = parseDxf(text);
  assert.deepEqual(r.skipped, { 'rational splines (not exact as Bezier spans)': 1, 'splines given only by fit points': 1 });
  assert.equal(r.curves.filter((c) => c.kind === 'bezier').length, 2);
});

test('placement: position, rotation, scale and flips are one exact affine map', () => {
  const m = placementMatrix({ x: 10, y: 5, angle: 90, scale: 2, flipH: true });
  const moved = transformCurve({ kind: 'line', a: [0, 0], b: [1, 0] }, m);
  nearPoint(moved.a, [10, 5]); nearPoint(moved.b, [10, 3], 1e-12, 'flipped, doubled, then turned a quarter');
  const quarter = { kind: 'conic', c: [0, 0], u: [1, 0], v: [0, 1], sweep: TAU / 4 };
  const [arc] = finished([transformCurve(quarter, placementMatrix({ flipV: true }))]);
  assert.equal(arc.kind, 'arc'); assert.equal(arc.ccw, false, 'a mirror reverses the direction of travel');
  nearPoint(arc.e, [0, -1], 1e-12);
});

test('canvas maths: pixels to plane and back, corners, and Calibrate by two points and a distance', () => {
  const image = { data: 'data:image/png;base64,AAAA', mime: 'image/png', width: 200, height: 100, file: 'a.png' };
  const canvas = { ...defaultCanvas({ id: 'f2', support: { origin: 'XY' }, image, u: 10, v: 20 }), angle: 30, scale: [2, 1.5], flipH: true };
  validateDisplayFeature(canvas);
  for (const pixel of [[0, 0], [200, 100], [37.5, 81.25]]) nearPoint(planeToPixel(canvas, pixelToPlane(canvas, pixel)), pixel, 1e-9);
  nearPoint(pixelToPlane(canvas, [100, 50]), [10, 20], 1e-12, 'the image centre is (u, v)');
  const corners = imageCorners({ ...canvas, angle: 0, flipH: false });
  nearPoint(corners[0], [10 - 20, 20 + 7.5]); nearPoint(corners[2], [10 + 20, 20 - 7.5]);
  // Two points 100 px apart horizontally; with scale 2 that is 20 mm. Calibrate them to 50 mm.
  const done = calibrate(canvas, [[50, 50], [150, 50]], 50);
  const [a, b] = [[50, 50], [150, 50]].map((p) => pixelToPlane(done, p));
  near(Math.hypot(b[0] - a[0], b[1] - a[1]), 50, 1e-12);
  nearPoint(done.scale, [5, 3.75], 1e-12, 'both axes scale by the same factor');
  nearPoint(a, pixelToPlane(canvas, [50, 50]), 1e-12, 'the first point stays put');
  assert.deepEqual(done.calibration, { points: [[50, 50], [150, 50]], distance: 50 });
  assert.throws(() => calibrate(canvas, [[1, 1], [1, 1]], 5), /coincide/);
  assert.throws(() => calibrate(canvas, [[1, 1], [9, 1]], 0), /positive/);
  assert.throws(() => validateDisplayFeature({ ...canvas, image: { ...image, data: 'x'.repeat(MAX_IMAGE_BYTES * 2) } }), /data URL|larger/);
  // A decal on a flat face maps its centre to the image centre; on a cylinder u is the arc length round it.
  const decal = resolveFeatures([{ ...defaultDecal({ id: 'f1', target: { plane: { origin: 'XY' }, body: 'f0', index: 0, center: [0, 0, 0] }, image, u: 5, v: 5 }) }])[0];
  nearPoint(decalTexel(decal, [5, 5, 0]), [0.5, 0.5], 1e-12);
  const wrapped = { ...decal, plane: undefined, cylinder: { point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0], radius: 10 }, u: Math.PI * 5, v: 3 };
  nearPoint(decalTexel(wrapped, [0, 10, 3]), [0.5, 0.5], 1e-12, 'a quarter turn round a radius-10 cylinder is 5 pi mm');
});

test('project files: axes, points, canvases and decals are version 8 and reopen exactly; a version-6 file opens unchanged', async () => {
  const image = { data: 'data:image/png;base64,iVBORw0KGgo=', mime: 'image/png', width: 4, height: 2, file: 'tiny.png' };
  const features = [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 },
    { id: 'f2', type: 'axis', method: 'axisEdge', edge: { edge: { feature: 'f1', faces: ['+x', '+y'] } } },
    { id: 'f3', type: 'point', method: 'pointPath', path: { edge: { feature: 'f1', faces: ['+x', '+y'] } }, along: 'distance', distance: 4 },
    { ...defaultCanvas({ id: 'f4', support: { origin: 'XZ' }, image }), name: 'Sketch photo' },
    defaultDecal({ id: 'f5', target: { plane: { face: { feature: 'f1', normal: '+z' } }, body: 'f1', index: 5, center: [5, 5, 10] }, image }),
  ];
  assert.equal(projectVersionFor(features.slice(0, 1)), 1);
  for (const feature of features.slice(1)) assert.equal(projectVersionFor([features[0], feature]), 8, feature.type);
  const text = serializeProject({ name: 'Axes', features });
  assert.equal(JSON.parse(text).version, 8);
  const reopened = parseProject(text);
  assert.deepEqual(reopened.features, features);
  assert.deepEqual(resolveFeatures(reopened.features).map((f) => f.line ?? f.xyz ?? f.plane ?? null).slice(1, 4), [
    { point: [10, 10, 0], dir: [0, 0, 1] }, [10, 10, 4], { axis: 'y', sign: -1, offset: 0 }]);
  const legacy = await readFile(new URL('./fixtures/pre-axes-v6.foundry.json', import.meta.url), 'utf8');
  const old = parseProject(legacy);
  assert.equal(JSON.parse(legacy).version, 6);
  assert.equal(projectVersionFor(old.features), 6, 'saving it again keeps version 6');
  assert.equal(JSON.parse(serializeProject({ name: 'Legacy', features: old.features, timelinePosition: old.timelinePosition })).version, 6);
  const resolved = resolveFeatures(old.features);
  assert.deepEqual(resolved.find((f) => f.id === 'f2').plane, { axis: 'z', sign: 1, offset: 25 }, 'the offset plane rebuilds where it was');
  assert.deepEqual(resolved.find((f) => f.id === 'f3').plane, { axis: 'z', sign: 1, offset: 25 }, 'the sketch sits on it');
});
