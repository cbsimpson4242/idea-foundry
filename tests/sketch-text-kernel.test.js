// Sketch text against the real kernel: text extruded as exact solids, embossed (Join) and engraved (Cut) into a block with volume
// checks against the exact ink area of its letters, an Extrude of the whole text that follows a changed string, one letter
// region on its own, and the version-19 fixture rebuilt.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject } from '../src/project.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { createText, updateText } from '../src/sketch-text-edit.js';
import { emptySketch } from '../src/sketch-model.js';
import { near, rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const block = () => [rectangle(60, 20, { id: 'f1' }), { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 10 }];
function textSketch(spec, id = 'f3') {
  const r = createText({ ...emptySketch({ origin: 'XY' }), id }, { at: [6, 6], font: 'Cantarell', height: 6, ...spec });
  assert.ok(r.ok, r.error);
  return { sketch: r.sketch, text: r.id };
}
// The exact area of the letters of text `id` (its ink regions: outer contours less counters, from the font's own curves).
const inkArea = (sketch, id) => analyzeSketch(sketch).profiles.filter((p) => p.text === id && p.ink).reduce((sum, p) => sum + p.area, 0);
const extrudeText = (sketch, profiles, distance, operation) => ({ id: 'f4', type: 'profile-extrude', sketch: sketch.id, profiles, distance, operation });

test('engraved: an Extrude Cut of the whole text removes exactly its letters times the depth; the cut follows a changed string', () => {
  const { sketch, text } = textSketch({ text: 'AB8 Og' });
  const area = inkArea(sketch, text);
  assert.ok(area > 40, `ink area ${area}`);
  const mesh = run([...block(), sketch, extrudeText(sketch, [`text:${text}`], 2, 'cut')]);
  assert.equal(mesh.bodies.length, 1);
  near(assert, mesh.volume, 12000 - 2 * area, 1e-9);
  // Edit Feature on the sketch: a new string, the same Extrude.
  const changed = updateText(sketch, text, { text: 'HOLA 8' });
  assert.ok(changed.ok, changed.error);
  const changedArea = inkArea(changed.sketch, text);
  assert.ok(Math.abs(changedArea - area) > 1);
  const again = run([...block(), changed.sketch, extrudeText(changed.sketch, [`text:${text}`], 2, 'cut')]);
  near(assert, again.volume, 12000 - 2 * changedArea, 1e-9);
});

test('embossed: an Extrude Join of the whole text adds its letters on the block as one body', () => {
  const { sketch, text } = textSketch({ text: 'AB8', bold: true });
  const area = inkArea(sketch, text);
  const mesh = run([...block(), sketch, extrudeText(sketch, [`text:${text}`], -1.5, 'join')]);
  assert.equal(mesh.bodies.length, 1, 'joined to the block');
  near(assert, mesh.volume, 12000 + 1.5 * area, 1e-9);
});

test('a text alone extrudes as exact solids; one letter region picks on its own; the counters stay open', () => {
  const { sketch, text } = textSketch({ text: 'O8', font: 'B612 Mono', height: 10 });
  const analysis = analyzeSketch(sketch);
  const area = inkArea(sketch, text);
  const whole = run([sketch, extrudeText(sketch, [`text:${text}`], 3, 'new')]);
  near(assert, whole.volume, 3 * area, 1e-9);
  const eight = analysis.profiles.find((p) => p.ink && p.holes.length === 2);
  const one = run([sketch, extrudeText(sketch, [eight.key], 3, 'new')]);
  assert.equal(one.bodies.length, 1);
  near(assert, one.volume, 3 * eight.area, 1e-9);
  // A counter of the "8" is a region of its own (Fusion picks it too).
  const counter = analysis.profiles.find((p) => p.text === text && !p.ink);
  near(assert, run([sketch, extrudeText(sketch, [counter.key], 1, 'new')]).volume, counter.area, 1e-9);
});

test('a key of a text that is gone is refused, not guessed', () => {
  const { sketch } = textSketch({ text: 'X' });
  assert.throws(() => run([...block(), sketch, extrudeText(sketch, ['text:e99'], 2, 'cut')]), /profile|text:e99/i);
});

test('the version-19 fixture rebuilds: a block engraved with two texts (bold Cantarell, two lines of B612 Mono)', async () => {
  const project = parseProject(await readFile(fileURLToPath(new URL('./fixtures/sketch-text-v19.foundry.json', import.meta.url)), 'utf8'));
  const sketch = project.features.find((f) => f.id === 'f3');
  const texts = sketch.entities.filter((e) => e.kind === 'text');
  assert.deepEqual(texts.map((t) => t.text), ['ID 42', 'rev\nB']);
  const area = texts.reduce((sum, t) => sum + inkArea(sketch, t.id), 0);
  const mesh = run(project.features);
  assert.equal(mesh.bodies.length, 1);
  near(assert, mesh.volume, 12000 - 2 * area, 1e-9);
});
