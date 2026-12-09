// Project files and the completed Move/Copy, Align, Appearance and Physical Material: version 9 only for what needs it, exact
// round trips, and files written before this change (moves of version 1) opening and rebuilding exactly as before.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';
import { applyMove } from '../src/move-math.js';
import { assignAppearance, emptyAppearance, withAppearance } from '../src/appearance.js';
import { addCustomMaterial, assignMaterial, emptyMaterials, withMaterials } from '../src/materials.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
const plainMove = { id: 'f2', type: 'move', bodies: ['f1'], t: [5, 0, 0], r: [0, 0, 30], pivot: [5, 5, 5] };
const save = (features, metadata = {}) => serializeProject({ name: 'T', features, metadata }, { now: new Date(0) });

test('version 9 only for the new move fields and for appearances or materials; plain moves stay version 1', () => {
  assert.ok(PROJECT_VERSION >= 9);
  assert.equal(projectVersionFor([box, plainMove]), 1);
  for (const extra of [{ copy: true }, { components: ['component-1'] }, { pivotAxes: [[0, 1, 0], [0, 0, 1], [1, 0, 0]] },
    { moveType: 'rotate', axis: { kind: 'axis', axis: 'z' }, angle: 30 }, { moveType: 'point', from: { kind: 'origin' }, to: { kind: 'origin' } }]) {
    assert.equal(JSON.parse(save([box, { ...plainMove, ...extra }])).version, 9, JSON.stringify(extra));
  }
  const looks = withAppearance({}, assignAppearance(emptyAppearance(), { kind: 'body', id: 'f1' }, 'chrome'));
  assert.equal(JSON.parse(save([box], looks)).version, 9);
  assert.equal(JSON.parse(save([box], withMaterials({}, assignMaterial(emptyMaterials(), { kind: 'body', id: 'f1' }, 'pla')))).version, 9);
  assert.equal(JSON.parse(save([box], {})).version, 1, 'no appearances, no materials: unchanged');
});

test('every new field and the appearance and material metadata round-trip exactly', () => {
  const vertex = { kind: 'vertex', body: 'f1', edge: 3, end: 'start', n: 12, at: [10, 10, 10] };
  const features = [
    box,
    { id: 'f2', type: 'move', bodies: ['f1'], t: [-10, -10, -10], r: [0, 0, 0], pivot: [10, 10, 10], moveType: 'point', from: vertex, to: { kind: 'origin' }, copy: true },
    { id: 'f3', type: 'move', bodies: ['f1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], align: { from: { kind: 'face', body: 'f1', face: 5, n: 6, at: { origin: [5, 5, 10], normal: [0, 0, 1] } }, to: { kind: 'origin-plane', plane: 'XY' }, flip: true, angle: 90 } },
  ];
  let appearance = assignAppearance(emptyAppearance(), { kind: 'face', body: 'f1', index: 2, center: [5, 0, 5], n: 6 }, 'rubber-red');
  appearance = assignAppearance(appearance, { kind: 'component', id: 'component-1' }, 'wood-walnut');
  const { data: materials } = addCustomMaterial(assignMaterial(emptyMaterials(), { kind: 'body', id: 'f1' }, 'titanium'), { name: 'Carbon PETG', density: 1.29, appearance: 'plastic-matte-black' });
  const metadata = withMaterials(withAppearance({}, appearance), materials);
  const text = save(features, metadata);
  const back = parseProject(text);
  assert.deepEqual(back.features, features);
  assert.deepEqual(back.metadata, metadata);
  assert.equal(JSON.parse(text).version, 9);
  assert.throws(() => parseProject(text.replace('"rubber-red"', '"no-such-look"')), /appearances are invalid/);
  assert.throws(() => parseProject(text.replace('"titanium"', '"unobtainium"')), /physical materials are invalid/);
  assert.throws(() => parseProject(text.replace('"version":9', `"version":${PROJECT_VERSION + 1}`)), /newer Idea Foundry/);
});

test('a project saved before this change with moves opens unchanged, saves as version 1 and rebuilds exactly', async () => {
  const text = await readFile(fileURLToPath(new URL('./fixtures/legacy-move-v1.foundry.json', import.meta.url)), 'utf8');
  const project = parseProject(text);
  const original = JSON.parse(text).document;
  assert.deepEqual(project.features, original.features, 'every step as written');
  assert.equal(JSON.parse(serializeProject({ name: project.name, features: project.features, metadata: project.metadata, timelinePosition: project.timelinePosition })).version, 1);
  const editor = createEditor({ evaluate: async (features) => evaluateDocument(features), cancel: () => {} });
  const loaded = await editor.load(project);
  assert.deepEqual(loaded, { ok: true, failed: [] });
  const mesh = editor.state.mesh;
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f2']);
  // Body B: its corners through Move f3 then Move f4 (f6 is suppressed; the cylinder joins A).
  const [f3, f4] = [project.features[2], project.features[3]];
  const corners = [40, 60].flatMap((x) => [0, 20].flatMap((y) => [0, 25].map((z) => applyMove(f4, applyMove(f3, [x, y, z])))));
  const faces = mesh.faces.filter((face) => face.body === 'f2');
  for (let axis = 0; axis < 3; axis++) {
    const low = Math.min(...faces.map((face) => face.bounds.min[axis]));
    const high = Math.max(...faces.map((face) => face.bounds.max[axis]));
    // Display coordinates are single precision.
    assert.ok(Math.abs(low - Math.min(...corners.map((c) => c[axis]))) < 1e-4, `B min ${axis}: ${low}`);
    assert.ok(Math.abs(high - Math.max(...corners.map((c) => c[axis]))) < 1e-4, `B max ${axis}: ${high}`);
  }
  assert.ok(Math.abs(mesh.bodies.find((body) => body.id === 'f2').volume - 20 * 20 * 25) < 1e-6 * 20 * 20 * 25, 'B volume (exact)');
  assert.ok(mesh.bodies.find((body) => body.id === 'f1').volume > 30 * 20 * 25, 'the cylinder joined A');
});
