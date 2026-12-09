// Boundary Fill (boundary-fill.js, boundary-kernel.js): cells between bodies and planes, filled exactly; closed-form volumes.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { describeFeature, resolveFeatures, validateFeature } from '../src/document.js';
import { projectVersionFor } from '../src/project.js';
import { boxFeature, near } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const block = boxFeature({ id: 'f1', u: 0, v: 0, length: 40, width: 30, height: 20 });
const fill = (rest = {}) => ({ id: 'f3', type: 'boundary-fill', tools: [{ kind: 'body', body: 'f1' }], cells: [], operation: 'new', ...rest });

test('a box divided by a plane: two cells, reported in order, each filled or cut exactly', () => {
  const plane = { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 10 } } };
  const report = run([block, fill({ tools: [{ kind: 'body', body: 'f1' }, plane] })]);
  near(assert, report.volume, 24000, 1e-9);
  const cells = report.boundaryCells.f3;
  assert.deepEqual(cells.map((cell) => Math.round(cell.volume)), [6000, 18000]);
  assert.ok(cells[0].point[0] < 10 && cells[1].point[0] > 10);
  // Cut the thin end off; or make it a new body beside the box.
  const cut = run([block, fill({ tools: [{ kind: 'body', body: 'f1' }, plane], cells: [[5, 15, 10]], operation: 'cut' })]);
  near(assert, cut.volume, 18000, 1e-9);
  const made = run([block, fill({ tools: [{ kind: 'body', body: 'f1' }, plane], cells: [[5, 15, 10]] })]);
  near(assert, made.volume, 30000, 1e-9);
  assert.equal(made.bodies.length, 2);
});

test('a pocket closed by a plane over it is a cell: filled as a body or joined', () => {
  const pocket = boxFeature({ id: 'f2', operation: 'cut', u: 5, v: 5, length: 30, width: 20, height: 15, lift: 5 });
  const lid = { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 20 } } };
  const tools = [{ kind: 'body', body: 'f1' }, lid];
  const report = run([block, pocket, fill({ tools })]).boundaryCells.f3;
  assert.ok(report.some((cell) => Math.abs(cell.volume - 9000) < 1e-6), JSON.stringify(report.map((cell) => cell.volume)));
  const filled = run([block, pocket, fill({ tools, cells: [[20, 15, 12]] })]);
  near(assert, filled.volume, 24000, 1e-9);
  assert.equal(filled.bodies.length, 2);
  const joined = run([block, pocket, fill({ tools, cells: [[20, 15, 12]], operation: 'join' })]);
  near(assert, joined.volume, 24000, 1e-9);
  assert.equal(joined.bodies.length, 1);
});

test('refusals, nothing chosen yet, the tile text and file version 10', () => {
  assert.throws(() => run([block, fill({ cells: [[100, 100, 100]] })]), /no longer exists between the tools/);
  near(assert, run([block, fill()]).volume, 24000, 1e-9);
  assert.throws(() => validateFeature(fill({ tools: [{ kind: 'plane', ref: { origin: 'XY' } }] })), /at least one body/);
  assert.throws(() => validateFeature(fill({ operation: 'merge' })), /Unknown operation/);
  assert.equal(describeFeature(fill({ cells: [[1, 1, 1]] })), 'Boundary Fill · New Body · 1 cell · 1 tool');
  assert.equal(projectVersionFor([block, fill()]), 10);
});
