import test from 'node:test';
import assert from 'node:assert/strict';
import { ShapeUtils, Vector2 } from 'three';
import { drawingStyle, mergeChunks, parseColor, profileTriangles, sketchChunk } from '../src/sketch-drawing.js';

const triangulate = (contour, holes) => ShapeUtils.triangulateShape(contour.map(([u, v]) => new Vector2(u, v)), holes.map((ring) => ring.map(([u, v]) => new Vector2(u, v))));

test('CSS colours parse to bytes and alpha', () => {
  assert.deepEqual(parseColor('rgb(110, 196, 255)'), [110, 196, 255, 1]);
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
  assert.deepEqual(parseColor('#edb85a'), [0xed, 0xb8, 0x5a, 1]);
  assert.equal(parseColor('none'), null);
  assert.equal(parseColor(''), null);
});

test('computed styles become fill, stroke, width and dashes', () => {
  const curve = drawingStyle({ fill: 'none', fillOpacity: '1', stroke: 'rgb(237, 184, 90)', strokeOpacity: '1', strokeWidth: '2px', strokeDasharray: '7px, 5px', opacity: '1' });
  assert.equal(curve.fill, null);
  assert.deepEqual(curve.stroke, [237, 184, 90, 1]);
  assert.equal(curve.width, 2);
  assert.deepEqual(curve.dash, [7, 5]);
  const profile = drawingStyle({ fill: 'rgb(99, 180, 226)', fillOpacity: '0.12', stroke: 'none', strokeOpacity: '1', strokeWidth: '1px', strokeDasharray: 'none', opacity: '1' });
  assert.deepEqual(profile.fill, [99, 180, 226, 0.12]);
  assert.equal(profile.stroke, null);
  assert.equal(profile.dash, null);
  // An odd dash list repeats; a zero-only list is solid.
  assert.deepEqual(drawingStyle({ stroke: 'red', strokeDasharray: '4px', strokeWidth: '1' }).dash, [4, 4]);
  assert.equal(drawingStyle({ stroke: '#ff0000', strokeDasharray: '0', strokeWidth: '1' }).dash, null);
});

test('a profile with a hole is triangulated over its own points', () => {
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const hole = [[4, 4], [6, 4], [6, 6], [4, 6]];
  const { points, triangles } = profileTriangles([outer, hole], triangulate);
  assert.equal(points.length, 8, 'the closing point is dropped');
  let area = 0;
  for (const [a, b, c] of triangles) {
    const [p, q, r] = [points[a], points[b], points[c]];
    area += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
  }
  assert.ok(Math.abs(area - 96) < 1e-9, `area ${area}`);
  assert.deepEqual(profileTriangles([[[0, 0], [1, 0]]], triangulate), { points: [], triangles: [] });
});

test('curves become one quad per segment, with the distance along the curve for dashes', () => {
  const points = [0, 0, 0, 3, 0, 0, 3, 4, 0];
  const chunk = sketchChunk([{ kind: 'line', points, close: false, color: [1, 2, 3, 1], width: 2, dash: [7, 5] }]);
  assert.equal(chunk.vertices, 8);
  assert.equal(chunk.index.length, 12);
  // Second segment: starts 3 along, ends 7 along; its far end's "other" is its near end.
  assert.deepEqual([...chunk.dash.slice(4 * 3, 4 * 3 + 3)], [3, 7, 5]);
  assert.deepEqual([...chunk.dash.slice(6 * 3, 6 * 3 + 3)], [7, 7, 5]);
  assert.deepEqual([...chunk.other.slice(6 * 3, 6 * 3 + 3)], [3, 0, 0]);
  assert.deepEqual([...chunk.shape.slice(6 * 4, 6 * 4 + 4)], [1, -1, 1, 2]);
  assert.deepEqual([...chunk.color.slice(0, 4)], [1, 2, 3, 255]);
  // A closed square: four segments; zero-length segments are skipped.
  const closed = sketchChunk([{ kind: 'line', points: [0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], close: true, color: [1, 1, 1, 1], width: 2 }]);
  assert.equal(closed.vertices, 16);
  // Nothing drawn without a colour or a width.
  assert.equal(sketchChunk([{ kind: 'line', points, color: null, width: 2 }, { kind: 'line', points, color: [1, 1, 1, 1], width: 0 }]).vertices, 0);
});

test('fills and marks keep their order and alpha', () => {
  const chunk = sketchChunk([
    { kind: 'fill', points: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [[0, 1, 2]], color: [99, 180, 226, 0.12] },
    { kind: 'mark', point: [5, 5, 5], radius: 3, color: [110, 196, 255, 1], width: 2 },
  ]);
  assert.equal(chunk.vertices, 7);
  assert.deepEqual([...chunk.index.slice(0, 3)], [0, 1, 2]);
  assert.equal(chunk.color[3], Math.round(0.12 * 255));
  assert.deepEqual([...chunk.shape.slice(3 * 4, 3 * 4 + 4)], [2, -1, -1, 2]);
  assert.deepEqual([...chunk.other.slice(3 * 3, 3 * 3 + 3)], [3, 0, 0]);
});

test('chunks merge in order with their indices offset', () => {
  const a = sketchChunk([{ kind: 'fill', points: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [[0, 1, 2]], color: [1, 1, 1, 1] }]);
  const b = sketchChunk([{ kind: 'line', points: [0, 0, 0, 1, 0, 0], color: [2, 2, 2, 1], width: 1 }]);
  const merged = mergeChunks([a, b]);
  assert.equal(merged.vertices, 7);
  assert.ok(merged.index instanceof Uint16Array);
  assert.deepEqual([...merged.index], [0, 1, 2, 3, 4, 5, 5, 4, 6]);
  assert.deepEqual([...merged.position.slice(3 * 3, 3 * 3 + 3)], [0, 0, 0]);
  assert.equal(merged.color[3 * 4], 2);
  assert.equal(mergeChunks([]), null);
  assert.equal(mergeChunks([sketchChunk([])]), null);
});
