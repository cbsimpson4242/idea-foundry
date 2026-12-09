import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { roundOutlineSegments } from '../src/round-outline.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10 };
const run = (features) => evaluateDocument(resolveFeatures(features));
const reference = ({ a, m, b, d }) => ({ a, m, b, d });
const round = (mesh, pick, kind, size, size2) => ({ id: 'f2', type: 'round', body: 'f1', edges: [reference(pick)], kind, size, ...(size2 === undefined ? {} : { size2 }) });
const segments = (array) => Array.from({ length: array.length / 6 }, (_, index) => [Array.from(array.slice(index * 6, index * 6 + 3)), Array.from(array.slice(index * 6 + 3, index * 6 + 6))]);
const near = (a, b, tolerance = 1e-5) => Math.abs(a - b) <= tolerance;

test('a body with no rounds has no extra outline', () => {
  assert.equal(roundOutlineSegments(run([box])).length, 0);
  assert.equal(roundOutlineSegments(null).length, 0);
});

test('a filleted cylinder rim is outlined where the blend meets the flat top and the wall, and nowhere else', () => {
  const base = run([cylinder]);
  const mesh = run([cylinder, round(base, base.edges.find((edge) => edge.m[2] === 10), 'fillet', 1)]);
  const lines = segments(roundOutlineSegments(mesh));
  assert.ok(lines.length >= 40, `${lines.length} segments`);
  const radius = ([x, y]) => Math.hypot(x, y);
  let top = 0;
  let wall = 0;
  for (const [from, to] of lines) {
    const onTop = [from, to].every((point) => near(point[2], 10) && near(radius(point), 4));
    const onWall = [from, to].every((point) => near(point[2], 9) && near(radius(point), 5));
    assert.ok(onTop || onWall, `segment ${JSON.stringify([from, to])} is neither on the flat face boundary nor on the wall boundary (a seam would be)`);
    if (onTop) top++; else wall++;
  }
  assert.ok(top > 20 && wall > 20, `both boundaries are drawn (${top} / ${wall})`);
});

test('an elliptical fillet and a two-distance chamfer are outlined too', () => {
  const base = run([box]);
  const edge = base.edges.find((candidate) => candidate.m[0] === 0 && candidate.m[2] === 10 && candidate.a[1] !== candidate.b[1]);
  for (const [kind, size, size2] of [['fillet', 2, 3], ['chamfer', 2, 3]]) {
    const mesh = run([box, round(base, edge, kind, size, size2)]);
    const lines = segments(roundOutlineSegments(mesh));
    assert.ok(lines.length >= 4, `${kind}: ${lines.length} segments`);
    // The border of the flat top where the round starts: x = 2 on z = 10, running the full 10 mm of the edge.
    const alongTop = lines.filter(([from, to]) => near(from[0], 2) && near(to[0], 2) && near(from[2], 10) && near(to[2], 10));
    const length = alongTop.reduce((sum, [from, to]) => sum + Math.abs(from[1] - to[1]), 0);
    assert.ok(near(length, 10, 1e-4), `${kind}: the flat top is outlined along its 10 mm boundary (${length})`);
  }
});
