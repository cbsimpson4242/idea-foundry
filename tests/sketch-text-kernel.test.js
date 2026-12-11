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
import { unitedProfileFace } from '../src/sketch-text-kernel.js';
import { makePolygon, measureArea } from 'replicad';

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

// ---- After review: letter keys that follow edits, touching letters united exactly, Revolve of a whole text ----------------------
const inkOf = (sketch, id) => analyzeSketch(sketch).profiles.filter((p) => p.text === id && p.ink);

test('a picked letter is extruded as that letter after the string changes around it, and refused when it is gone', () => {
  const { sketch, text } = textSketch({ text: 'AB', height: 8 });
  const b = inkOf(sketch, text).find((p) => p.key.startsWith(`text:${text}:1.`));
  const cutB = (s) => run([...block(), s, extrudeText(s, [b.key], 2, 'cut')]);
  near(assert, cutB(sketch).volume, 12000 - 2 * b.area, 1e-9);
  // "X" typed in front: the same Extrude still cuts the "B" (not the "A" now at its old position).
  const inserted = updateText(sketch, text, { text: 'XAB' });
  assert.ok(inserted.ok, inserted.error);
  near(assert, cutB(inserted.sketch).volume, 12000 - 2 * b.area, 1e-9);
  // "B" deleted: refused with a message the user can act on, never another letter.
  const deleted = updateText(inserted.sketch, text, { text: 'XA' });
  assert.throws(() => cutB(deleted.sketch), /The picked letter is no longer in this text: select the letter again/);
  // A picked counter of an "O" that became a "B".
  const o = textSketch({ text: 'O', height: 8 });
  const counter = analyzeSketch(o.sketch).profiles.find((p) => p.text === o.text && !p.ink);
  const toB = updateText(o.sketch, o.text, { text: 'B' });
  assert.ok(toB.ok, toB.error);
  assert.throws(() => run([toB.sketch, extrudeText(toB.sketch, [counter.key], 1, 'new')]), /The picked letter is no longer in this text/);
});

test('touching letters are united exactly: "fï" in every Cantarell style and "——" in every bundled style; "ff" stays two letters', () => {
  const styles = [['Cantarell', false, false], ['Cantarell', true, false], ['Cantarell', false, true], ['Cantarell', true, true], ['B612 Mono', false, false]];
  for (const [font, bold, italic] of styles) {
    // "ff" does not touch in the bundled fonts: two exact letters, side by side.
    const ff = textSketch({ text: 'ff', font, bold, italic, height: 10 });
    const ffInk = inkOf(ff.sketch, ff.text);
    const two = run([ff.sketch, extrudeText(ff.sketch, [`text:${ff.text}`], 1, 'new')]);
    assert.equal(two.bodies.length, 2, `${font} ${bold} ${italic} ff`);
    near(assert, two.volume, ffInk.reduce((sum, p) => sum + p.area, 0), 1e-9);
    for (const string of font === 'Cantarell' ? ['fï', '——'] : ['——']) {
      const what = `${font}${bold ? ' bold' : ''}${italic ? ' italic' : ''} ${string}`;
      const { sketch, text } = textSketch({ text: string, font, bold, italic, height: 10 });
      const ink = inkOf(sketch, text);
      const [first, second] = ink.filter((p) => p.unite);
      assert.ok(first && second, `${what}: two outlines meet`);
      const single = (key) => run([sketch, extrudeText(sketch, [key], 1, 'new')]).volume;
      // The overlap of the two outlines, exactly (an Intersect Extrude of one on the other); zero where they only share an edge.
      let overlap = 0;
      try { overlap = run([sketch, { ...extrudeText(sketch, [first.key], 1, 'new'), id: 'f5' }, { ...extrudeText(sketch, [second.key], 1, 'intersect'), id: 'f6' }]).volume; } catch { overlap = 0; }
      const whole = run([sketch, extrudeText(sketch, [`text:${text}`], 1, 'new')]);
      const others = ink.filter((p) => !p.unite).reduce((sum, p) => sum + p.area, 0);
      near(assert, whole.volume, single(first.key) + single(second.key) - overlap + others, 1e-7, `${what}: the union`);
      assert.equal(whole.bodies.length, 1 + ink.filter((p) => !p.unite).length, `${what}: the meeting letters are one body`);
      if (string === 'fï') assert.ok(overlap > 1e-3, `${what}: they overlap`);
      // Embossed on the block as one body; and a plate around them has their united outline cut out exactly.
      const embossed = run([...block(), { ...sketch, id: 'f3' }, extrudeText({ ...sketch, id: 'f3' }, [`text:${text}`], -1, 'join')]);
      assert.equal(embossed.bodies.length, 1, what);
      near(assert, embossed.volume, 12000 + whole.volume, 1e-7, `${what}: embossed`);
    }
  }
  // A plate around touching letters: the plate's region and the letters together fill the plate exactly.
  const r = createText(rectangle(40, 20, { id: 'f3' }), { at: [5, 5], text: '——', font: 'B612 Mono', height: 10 });
  assert.ok(r.ok, r.error);
  const host = analyzeSketch(r.sketch).profiles.find((p) => p.text === undefined);
  assert.equal(host.holes.filter((h) => h.unite).length, 2);
  const filled = run([r.sketch, extrudeText(r.sketch, [host.key, `text:${r.id}`], 1, 'new')]);
  near(assert, filled.volume, 800, 1e-7);
  const plateOnly = run([r.sketch, extrudeText(r.sketch, [host.key], 1, 'new')]);
  assert.equal(plateOnly.bodies.length, 1);
  near(assert, plateOnly.volume, 800 - run([r.sketch, extrudeText(r.sketch, [`text:${r.id}`], 1, 'new')]).volume, 1e-7);
});

test('letters that cannot be united into one face are refused with their names', () => {
  // Two squares that meet only at a corner: their union is not one face.
  const square = (x, y) => { const p = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]; return { outer: { polygon: p, segments: p.map((a, i) => ({ kind: 'line', from: a, to: p[(i + 1) % 4] })) }, holes: [] }; };
  const faceOf = (part) => makePolygon(part.outer.polygon.map(([x, y]) => [x, y, 0]));
  assert.throws(() => unitedProfileFace({ parts: [square(0, 0), square(1, 1)], holes: [], uniteLabel: '"r", "t"' }, faceOf), /The touching letters "r", "t" cannot be united into one exact profile/);
  const joined = unitedProfileFace({ parts: [square(0, 0), square(0.5, 0.5)], holes: [], uniteLabel: '"r", "t"' }, faceOf);
  try { near(assert, measureArea(joined), 1.75, 1e-9); } finally { joined.delete(); }
});

test('Revolve takes a whole text like Extrude: every letter revolved, exactly', () => {
  const { sketch, text } = textSketch({ text: 'AB8', height: 6 });
  const revolve = (profiles) => run([sketch, { id: 'rv', type: 'revolve', sketch: sketch.id, profiles, axis: { origin: 'X' }, angle: 360, extent: { type: 'full' }, operation: 'new' }]);
  const whole = revolve([`text:${text}`]);
  const letters = inkOf(sketch, text).map((p) => revolve([p.key]).volume);
  assert.equal(whole.bodies.length, letters.length);
  near(assert, whole.volume, letters.reduce((sum, v) => sum + v, 0), 1e-7);
});
