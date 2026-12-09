import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = { id: 'a', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 20, height: 20 };
const cylinder = { id: 'cyl', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 10, diameter: 10, height: 20 };
const move = { id: 'm', type: 'move', bodies: ['a', 'cyl'], t: [100, -50, 20], r: [25, 17, 33], pivot: [0, 0, 0] };
const run = features => evaluateDocument(resolveFeatures(features));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} versus ${expected}`);

for (const rotated of [false, true]) {
  for (const operation of ['join', 'cut', 'intersect']) {
    test(`Combine ${operation} handles ${rotated ? 'moved and tilted' : 'axis-aligned'} cylinder tools with exact curved volumes`, () => {
      const input = [box, cylinder, ...(rotated ? [move] : [])];
      const expected = operation === 'join' ? 8000 : operation === 'cut' ? 8000 - 500 * Math.PI : 500 * Math.PI;
      for (const keep of [false, true]) {
        const result = run([...input, { id: 'k', type: 'combine', target: 'a', tools: ['cyl'], operation, keep }]);
        assert.deepEqual(result.bodies.map(body => body.id), keep ? ['a', 'cyl'] : ['a']);
        close(result.bodies[0].volume, expected);
        close(result.volume, expected + (keep ? 500 * Math.PI : 0));
        assert.ok(result.triangles.length > 0);
      }
    });
  }
}

test('face editing a combined target replays while retained tools stay unchanged', () => {
  const joined = { id: 'k', type: 'combine', target: 'a', tools: ['cyl'], operation: 'join', keep: true };
  const face = { id: 'f', type: 'face', body: 'a', plane: { axis: 'z', sign: 1, offset: 20 }, pivot: [10, 10, 20], distance: 5, tilt: [0, 0] };
  const result = run([box, cylinder, joined, face]);
  close(result.bodies.find(body => body.id === 'a').volume, 10000);
  close(result.bodies.find(body => body.id === 'cyl').volume, 500 * Math.PI);
});
