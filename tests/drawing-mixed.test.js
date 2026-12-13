// Drawings beside an Extrude of sketch profiles and flat faces together (extrude.js isMixedExtrude): file versions 21 (a mixed
// Extrude) and 20 (drawing sheets) chosen by what a document holds, both reopened intact, and a drawing view of a document with a
// mixed Extrude computed by the real kernel, before and after the step is edited.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { EMPTY_DRAWINGS, addSheet, addView, withDrawings } from '../src/drawing-sheet.js';
import { orientationFrame, viewRequest } from '../src/drawing-views.js';
import { resolveFeatures } from '../src/document.js';
import { isMixedExtrude } from '../src/extrude.js';
import { exactFaceReference } from '../src/face-reference.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const now = new Date(2026, 0, 2);
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
function sheets() {
  const { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'third', now });
  return addView(drawings, id, { kind: 'base', orientation: 'front', scale: 1, at: [150, 150], bodies: { mode: 'visible' } }).drawings;
}
const save = (features, metadata) => serializeProject({ name: 'Mixed', features, metadata, timelinePosition: features.length }, { now });
// A block (f1, f2: 20 x 10 x 10), a box f8 under XY beside it (x 35..45, z -10..0), a circle sketch on XY over f8 (f3) and the
// mixed step f4: the block's top (found by name) and the circle, Join, `distance` up.
function mixedDocument(distance = 5) {
  const sketch = rectangle(20, 10, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 10 },
    { id: 'f8', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 35, v: 0, length: 10, width: 10, height: 10, lift: -10 }];
  const top = evaluateDocument(resolveFeatures(steps)).faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f2:end']));
  const circle = circleSketch(3, [40, 5], { id: 'f3' });
  steps.push(circle, { id: 'f4', type: 'extrude', body: top.body, plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }),
    sketch: 'f3', profiles: profiles(circle), operation: 'join', distance, targets: ['f2', 'f8'] });
  return steps;
}
const pure = () => mixedDocument().slice(0, -1);

test('this build reads every version up to 26: 18, 19, 20 (drawing sheets), 21 (a mixed Extrude), 22 (a name marked full), 23 (a name marked full: 23), 24 (dimensions), 25 (instances) and 26 (Components patterns) open; 27 is refused', () => {
  assert.equal(PROJECT_VERSION, 26);
  const text = save(pure(), {});
  const declared = JSON.parse(text).version;
  for (const version of [declared, 18, 19, 20, 21, 22, 23, 24, 25, 26]) assert.equal(parseProject(text.replace(`"version":${declared},`, `"version":${version},`)).features.length, 4, `version ${version} opens`);
  assert.throws(() => parseProject(text.replace(`"version":${declared},`, '"version":27,')), /newer Idea Foundry \(file version 27; this one reads up to 26\)/);
});

test('drawing sheets and a mixed Extrude are saved as version 21 and reopen with both; sheets alone 20, the mixed step alone 21', () => {
  const features = mixedDocument();
  const drawings = sheets();
  const metadata = withDrawings({}, drawings);
  assert.equal(projectVersionFor(features, metadata), 21);
  const text = save(features, metadata);
  assert.equal(JSON.parse(text).version, 21);
  const opened = parseProject(text);
  assert.deepEqual(opened.features, features);
  assert.equal(opened.features.filter(isMixedExtrude).length, 1);
  assert.deepEqual(opened.metadata.drawings, drawings);
  // Without the mixed step the sheets keep the document at 20; without the sheets the mixed step keeps it at 21.
  assert.equal(JSON.parse(save(pure(), metadata)).version, 20);
  assert.equal(JSON.parse(save(features, {})).version, 21);
  // Neither: the document's own lowest version (Objects lists: 18), as before.
  assert.equal(JSON.parse(save(pure(), {})).version, projectVersionFor(pure()));
  assert.ok(projectVersionFor(pure()) < 20);
});

test('a drawing view of a document with a mixed Extrude computes, and follows an edit of the step', () => {
  const evaluator = createDocumentEvaluator();
  // The front view: x across, z up. The model spans x 0..45 and z -10 (f8's bottom) to the top of the pushed face.
  const front = (features) => evaluator.analyze(resolveFeatures(features), viewRequest(orientationFrame('front'), null));
  const height = (view) => view.extent.max[1] - view.extent.min[1];
  try {
    const first = front(mixedDocument(5));
    assert.deepEqual(first.skipped ?? [], []);
    assert.deepEqual(first.missing ?? [], []);
    assert.ok(first.curves.some((curve) => curve.c === 'visible'), 'visible lines');
    // Two bodies: the block with its top pushed up, f8 with the circle's cylinder joined onto it.
    assert.equal(new Set(first.curves.map((curve) => curve.s.b)).size, 2);
    assert.ok(Math.abs(height(first) - 25) < 1e-6, `the view is 25 high (${height(first)})`);
    // The step edited (8 mm): the view is computed again from the edited model.
    const edited = front(mixedDocument(8));
    assert.ok(Math.abs(height(edited) - 28) < 1e-6, `the view is 28 high after the edit (${height(edited)})`);
    assert.notDeepEqual(edited.curves, first.curves);
  } finally { evaluator.dispose(); }
});

test('a marked name decides the version beside a mixed Extrude and drawing sheets: 22 for full: true, 23 for full: 23', () => {
  // A Fillet on the block whose edge name is marked, added to the mixed document (21), to the document with sheets (20) and to both:
  // the file is the marked name's version (a release that reads 21 or 20 refuses a marked name), and it reopens with all of it.
  const features = mixedDocument();
  const metadata = withDrawings({}, sheets());
  const fillet = (full) => ({ id: 'f9', type: 'round', body: 'f2', kind: 'fillet', size: 1, edges: [{ a: [0, 0, 10], m: [10, 0, 10], b: [20, 0, 10], name: { faces: [['f2:end'], ['f2:side:e1']], full } }] });
  for (const [full, version] of [[true, 22], [23, 23]]) {
    for (const [steps, meta, what] of [[features, {}, 'mixed Extrude'], [pure(), metadata, 'sheets'], [features, metadata, 'both']]) {
      const all = [...steps, fillet(full)];
      assert.equal(projectVersionFor(all, meta), version, `${what}, full: ${full}`);
      const text = save(all, meta);
      assert.equal(JSON.parse(text).version, version, `${what}, full: ${full}: saved`);
      const opened = parseProject(text);
      assert.deepEqual(opened.features, all, `${what}, full: ${full}: reopened`);
      if (meta.drawings) assert.deepEqual(opened.metadata.drawings, meta.drawings);
    }
  }
});
