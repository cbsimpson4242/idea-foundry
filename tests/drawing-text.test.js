// Drawings beside sketch text: file versions 19 (sketch text) and 20 (drawing sheets) chosen by what a document holds, both
// reopened intact, and a drawing view of a block engraved with sketch text computed by the real kernel.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { EMPTY_DRAWINGS, addSheet, addView, withDrawings } from '../src/drawing-sheet.js';
import { orientationFrame, viewRequest } from '../src/drawing-views.js';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const now = new Date(2026, 0, 2);
const fixture = async () => parseProject(await readFile(fileURLToPath(new URL('./fixtures/sketch-text-v19.foundry.json', import.meta.url)), 'utf8'));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5 };
function sheets() {
  const { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'third', now });
  return addView(drawings, id, { kind: 'base', orientation: 'top', scale: 1, at: [150, 150], bodies: { mode: 'visible' } }).drawings;
}
const save = (project, metadata) => serializeProject({ name: project.name, features: project.features, metadata, timelinePosition: project.timelinePosition }, { now });
const texts = (features) => features.flatMap((feature) => (feature.entities ?? []).filter((entity) => entity.kind === 'text').map((entity) => entity.text));

test('sketch text only is saved as version 19 and reopens with its text', async () => {
  const project = await fixture();
  const text = save(project, {});
  assert.equal(JSON.parse(text).version, 19);
  const opened = parseProject(text);
  assert.deepEqual(texts(opened.features), ['ID 42', 'rev\nB']);
  assert.equal(opened.metadata.drawings, undefined);
});

test('drawing sheets only are saved as version 20; a document with neither keeps its lowest version', () => {
  const drawings = sheets();
  const text = save({ name: 'Plate', features: [box], timelinePosition: 1 }, withDrawings({}, drawings));
  assert.equal(JSON.parse(text).version, 20);
  assert.deepEqual(parseProject(text).metadata.drawings, drawings);
  assert.equal(JSON.parse(save({ name: 'Plate', features: [box], timelinePosition: 1 }, {})).version, 1);
});

test('sketch text and drawing sheets together are saved as version 20 and reopen with both intact', async () => {
  const project = await fixture();
  const drawings = sheets();
  const metadata = withDrawings(project.metadata, drawings);
  assert.equal(projectVersionFor(project.features, metadata), 20);
  const text = save(project, metadata);
  assert.equal(JSON.parse(text).version, 20);
  const opened = parseProject(text);
  assert.deepEqual(texts(opened.features), ['ID 42', 'rev\nB']);
  assert.deepEqual(opened.features, project.features);
  assert.deepEqual(opened.metadata.drawings, drawings);
  // Without its sheets the same document goes back to 19.
  assert.equal(JSON.parse(save(opened, {})).version, 19);
});

test('a drawing view of a block engraved with sketch text computes: the letters are drawn as exact lines of the one body', async () => {
  const project = await fixture();
  const evaluator = createDocumentEvaluator();
  try {
    const features = resolveFeatures(project.features);
    // The fixture's text is engraved 2 mm into the block's bottom face (its sketch is on XY, the block's base).
    const bottom = evaluator.analyze(features, viewRequest(orientationFrame('bottom'), null));
    const visible = bottom.curves.filter((curve) => curve.c === 'visible');
    // The block's outline is 4 lines; the engraved letters (two texts) add many more, all edges of the one body.
    assert.ok(visible.length > 40, `${visible.length} visible lines`);
    assert.equal(new Set(bottom.curves.map((curve) => curve.s.b)).size, 1);
    assert.deepEqual(bottom.skipped ?? [], []);
    assert.deepEqual(bottom.missing ?? [], []);
    // From the top the same letters are hidden lines under the top face, and the two views line up.
    const top = evaluator.analyze(features, viewRequest(orientationFrame('top'), null));
    assert.equal(top.curves.filter((curve) => curve.c === 'visible').length, 4);
    assert.ok(top.curves.filter((curve) => curve.c === 'hidden').length > 40, 'the engraving is hidden from the top');
    assert.ok(Math.abs((top.extent.max[0] - top.extent.min[0]) - (bottom.extent.max[0] - bottom.extent.min[0])) < 1e-6, 'the views line up');
  } finally { evaluator.dispose(); }
});
