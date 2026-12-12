// Dimensions measured on a view result's model table (drawing-measure.js) and laid out on paper (drawing-dimensions.js), on tables
// made by hand (no kernel): the sector an angle is measured in, and that the arc drawn is in it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView } from '../src/drawing-sheet.js';
import { measureSheet } from '../src/drawing-measure.js';
import { annotationGraphics } from '../src/drawing-dimensions.js';
import { styleOf } from '../src/drawing-annotations.js';

const now = new Date(2026, 0, 2);
const rad = (degrees) => degrees * Math.PI / 180;
const TAU = Math.PI * 2;
// A sheet with a top view (v1, x right and y up on the paper) at 1:1.
function sheetOf() {
  const { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now });
  return { drawings: addView(drawings, id, { kind: 'base', orientation: 'top', scale: 1, at: [200, 150], bodies: { mode: 'visible' } }).drawings, id };
}
const lineEdge = (a, b) => ({ a, m: a.map((value, i) => (value + b[i]) / 2), b, k: 'line' });
// Two straight edges from the origin, one along +x and one at `degrees`, as a view result with its model table (anchor at the origin).
function twoLines(degrees) {
  const edges = [lineEdge([0, 0, 0], [10, 0, 0]), lineEdge([0, 0, 0], [10 * Math.cos(rad(degrees)), 10 * Math.sin(rad(degrees)), 0])];
  return { curves: [], centres: [], model: { f1: { edges, faces: [] } }, anchor: [0, 0], extent: { min: [-10, -10], max: [10, 10] }, skipped: [], missing: [], stats: {} };
}
const refOf = (result, e) => ({ b: 'f1', e, g: structuredClone(result.model.f1.edges[e]) });
// Where on the arc (its angle from the arc's start) a direction is, in [0, 2π).
function arcAngle(arc, direction) {
  const u = arc.u.map((value) => value / Math.hypot(...arc.u)), v = arc.v.map((value) => value / Math.hypot(...arc.v));
  const t = Math.atan2(direction[0] * v[0] + direction[1] * v[1], direction[0] * u[0] + direction[1] * u[1]);
  return t < 0 ? t + TAU : t;
}

for (const opening of [120, 150]) {
  test(`an angle of two lines ${opening}° apart is the angle of the sector its label is in, and its arc sweeps through the label`, () => {
    const result = twoLines(opening);
    const small = 180 - opening;
    // The four sectors, counter-clockwise from +x: [+d1, +d2], [+d2, -d1], [-d1, -d2], [-d2, +d1], with their angles.
    const sectors = [[0, opening, opening], [opening, 180, small], [180, 180 + opening, opening], [180 + opening, 360, small]];
    for (const [from, to, angle] of sectors) {
      // Near each edge of the sector (3° in) and on its bisector.
      for (const at of [from + 3, (from + to) / 2, to - 3]) {
        const label = [25 * Math.cos(rad(at)), 25 * Math.sin(rad(at))];
        const { drawings, id } = sheetOf();
        const sheet = addAnnotation(drawings, id, { kind: 'angle', view: 'v1', refs: [refOf(result, 0), refOf(result, 1)], at: label }).drawings.sheets[0];
        const measured = measureSheet(sheet, new Map([['v1', { result, state: 'current' }]])).get('a1');
        const what = `label at ${at}° between lines at 0° and ${opening}°`;
        assert.equal(measured.state, 'ok', what);
        assert.ok(Math.abs(measured.value - angle) < 1e-9, `${what}: ${measured.value} vs ${angle}`);
        assert.equal(measured.text, `${angle}°`, what);
        const graphics = annotationGraphics(measured, styleOf(sheet), sheet.views[0]);
        const arc = graphics.strokes.find((stroke) => stroke.curve.kind === 'conic').curve;
        assert.ok(Math.abs(arc.sweep - rad(angle)) < 1e-9, `${what}: the arc's sweep`);
        assert.ok(arcAngle(arc, label) <= arc.sweep + 1e-9, `${what}: the arc sweeps through the label's direction`);
        // The value is written on the label's side: its text's middle is in the same sector, seen from the vertex.
        const text = graphics.texts.find((item) => item.text === measured.text);
        const vertex = measured.place(measured.anchor);
        const middle = [text.at[0] + graphics.hit.boxes[0][1][0] / 2 - graphics.hit.boxes[0][0][0] / 2 - vertex[0], text.at[1] - vertex[1]];
        assert.ok(arcAngle(arc, middle) <= arc.sweep + rad(20), `${what}: the text is beside the arc`);
      }
    }
  });
}
