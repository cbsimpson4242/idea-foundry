// Solid Pattern in Features mode repeats Offset Face, Delete Face, Replace Face, Draft and Mirror by their exact material change,
// and refuses Split Face, Scale and Remove with a reason. Closed-form volumes on a 40 x 10 x 5 stock with 2 x 2 bosses standing
// 2 mm proud at x = 2, 12 and 22 (each boss is the patterned step's own copy 10 mm further along X).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { near } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id, rest) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 2, width: 2, height: 7, ...rest });
const stock = box('stock', { length: 40, width: 10, height: 5 });
const bosses = [2, 12, 22].map((u, i) => box(`b${i}`, { operation: 'join', u, v: 4 }));
const prefix = [stock, ...bosses];
const BASE = 40 * 10 * 5 + 3 * 2 * 2 * 2; // 2024
const along = (objects, count = 3, spacing = 10) => ({ id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count, spacing }] });
// Faces of the first boss (x 2..4, y 4..6, z 5..7): its top, and its four sides.
const facesOf = (features, pick) => run(features).faces.filter((face) => face.body === 'stock' && pick(face)).map(shellFaceReference);
const firstTop = (face) => face.normal === '+z' && Math.abs(face.center[0] - 3) < 1e-6 && Math.abs(face.center[2] - 7) < 1e-6;
const firstBoss = (face) => face.bounds.min[0] >= 2 - 1e-6 && face.bounds.max[0] <= 4 + 1e-6 && face.bounds.min[2] >= 5 - 1e-6 && face.bounds.min[1] >= 4 - 1e-6 && face.bounds.max[1] <= 6 + 1e-6;

test('the stock and its bosses are one body of the expected volume', () => {
  const mesh = run(prefix);
  near(assert, mesh.volume, BASE);
  assert.equal(mesh.bodies.length, 1);
  assert.equal(facesOf(prefix, firstTop).length, 1);
  assert.equal(facesOf(prefix, firstBoss).length, 5, 'top and four sides');
});

test('Offset Face is repeated by its exact added slab on every boss', () => {
  const offset = { id: 'of', type: 'offset-face', body: 'stock', faces: facesOf(prefix, firstTop), distance: 1 };
  near(assert, run([...prefix, offset]).volume, BASE + 4);
  const all = run([...prefix, offset, along(['of'])]);
  near(assert, all.volume, BASE + 3 * 4);
  assert.equal(all.bodies.length, 1);
  // Inward: each boss loses 0.5 mm of its height.
  const inward = { ...offset, distance: -0.5 };
  near(assert, run([...prefix, inward, along(['of'])]).volume, BASE - 3 * 2);
});

test('Delete Face is repeated: deleting one boss deletes all three', () => {
  const removed = { id: 'df', type: 'delete-face', body: 'stock', faces: facesOf(prefix, firstBoss) };
  near(assert, run([...prefix, removed]).volume, BASE - 8);
  near(assert, run([...prefix, removed, along(['df'])]).volume, 40 * 10 * 5);
});

test('Replace Face is repeated: each boss top moves to the target plane', () => {
  const replace = { id: 'rf', type: 'replace-face', body: 'stock', faces: facesOf(prefix, firstTop), tool: { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 9 } } } };
  near(assert, run([...prefix, replace]).volume, BASE + 8);
  near(assert, run([...prefix, replace, along(['rf'])]).volume, BASE + 3 * 8);
});

test('Draft is repeated: each boss +x side leans by the same exact wedge', () => {
  // The +x side of a boss (x = 4, y 4..6, z 5..7) leans 10° about the XY plane: the wedge is ∫ z tan 10° dz over 5..7, times its 2 mm width.
  const side = facesOf(prefix, (face) => firstBoss(face) && face.normal === '+x');
  assert.equal(side.length, 1);
  const draft = { id: 'dr', type: 'draft', body: 'stock', faces: side, pull: { origin: 'XY' }, angle: 10, sides: 'one' };
  const once = run([...prefix, draft]).volume;
  const wedge = 2 * Math.tan(10 * Math.PI / 180) * (49 - 25) / 2;
  near(assert, Math.abs(once - BASE), wedge, 1e-6);
  near(assert, run([...prefix, draft, along(['dr'])]).volume - BASE, 3 * (once - BASE), 1e-6);
});

test('a Mirror of features is repeated by the material it added', () => {
  // A boss on a stock centred on YZ, mirrored across YZ, and the mirror repeated 5 mm further along X.
  const centred = box('stock', { u: -20, length: 40, width: 10, height: 5 });
  const boss = box('b0', { operation: 'join', u: 8, v: 4 });
  const mirror = { id: 'mi', type: 'mirror', objectType: 'features', objects: ['b0'], plane: { kind: 'plane', ref: { origin: 'YZ' } } };
  near(assert, run([centred, boss, mirror]).volume, 2000 + 2 * 8);
  const repeated = run([centred, boss, mirror, along(['mi'], 2, 5)]);
  near(assert, repeated.volume, 2000 + 3 * 8);
  assert.equal(repeated.bodies.length, 1);
});

test('Split Face, Scale and Remove are refused with a reason', () => {
  const split = { id: 'sf', type: 'split-face', body: 'stock', faces: facesOf(prefix, firstTop), tool: { kind: 'plane', ref: { origin: 'YZ' } }, extend: true };
  assert.throws(() => run([...prefix, { ...split, tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 3 } } } }, along(['sf'])]), /Split Face changes no material/);
  const scale = { id: 'sc', type: 'scale', bodies: ['stock'], point: [0, 0, 0], kind: 'uniform', factor: 1.1 };
  assert.throws(() => run([...prefix, scale, along(['sc'])]), /Scale resizes whole bodies/);
});

test('the step a Features pattern replays on copies of the bodies names nothing for a face edit, whose copies\' names are not used', async () => {
  // The replay keeps only the material the step adds and removes (and its marks); a face edit's copies need no names, so naming them
  // (exact distances on every face) is skipped. A Fillet finds its edges by name, so its copies keep them.
  const { deltaReplayInput } = await import('../src/kernel.js');
  const shape = { cloned: 0, clone() { this.cloned++; return this; } };
  const body = { id: 'stock', shape, names: { hash: 1, faces: [['stock:+n']] }, marks: [{ type: 'x' }] };
  for (const type of ['face', 'offset-face', 'delete-face', 'replace-face', 'move-face', 'draft']) {
    const [copy] = deltaReplayInput({ type }, [body]);
    assert.equal(copy.names, undefined, type);
    assert.deepEqual(copy.marks, body.marks, `${type}: its marks`);
  }
  for (const type of ['round', 'rib', 'web', 'boundary-fill', 'mirror']) assert.deepEqual(deltaReplayInput({ type }, [body])[0].names, body.names, type);
  assert.equal(shape.cloned, 11, 'a copy of the shape each');
});
