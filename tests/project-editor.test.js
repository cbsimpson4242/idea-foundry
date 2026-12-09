import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createEditor } from '../src/editor.js';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { parseProject, serializeProject } from '../src/project.js';
import { buildThreeMF } from '../src/threemf.js';
import { rectangle } from './sketch-fixtures.js';
import { isClosedManifold, readPackage, signedVolume } from './threemf-helpers.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const NOW = new Date(Date.UTC(2026, 10, 7, 12, 0, 0));
const real = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };
const box = (rest = {}) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5, ...rest });
const add = async (editor, seed, options) => { assert.equal(editor.begin(seed), true); return editor.apply(editor.state.draft, options); };
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);

async function buildScene(editor) {
  await add(editor, box({ name: 'Base' }));
  await add(editor, { type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, diameter: 8, height: 12 });
  await add(editor, { type: 'move', bodies: ['f2'], t: [0, 20, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  await add(editor, { type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 30 });
  await add(editor, rectangle(10, 8, { placement: { construction: 'f4' } }));
  await add(editor, { type: 'mesh', name: 'Triangle', vertices: [0, 0, 40, 10, 0, 40, 0, 10, 40], triangles: [0, 1, 2], groupAngle: 30 });
  assert.equal(editor.setMetadata({ assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null, plasticRule: null }, { id: 'lid', name: 'Lid', parent: 'root', hidden: true, color: '#ff8800', plasticRule: null }], owners: [{ body: 'f2', component: 'lid' }] } }), true);
}
const snapshot = (editor) => { const s = editor.state; return { name: 'Scene', features: s.features, metadata: s.metadata, timelinePosition: s.timelinePosition }; };

test('save → parse → load into a fresh editor reproduces the model, metadata and marker; Undo history starts clean', async () => {
  const editor = createEditor(real);
  await buildScene(editor);
  assert.equal(editor.state.error, '');
  const text = serializeProject(snapshot(editor), { now: NOW });

  const other = createEditor(real);
  await add(other, box({ length: 3 })); // the document that is about to be replaced
  await add(other, box({ length: 4 }));
  assert.equal(other.state.canUndo, true);
  const before = other.state.documentId;
  const result = await other.load(parseProject(text));
  assert.deepEqual(result, { ok: true, failed: [] });
  assert.notEqual(other.state.documentId, before);
  assert.equal(other.state.canUndo, false);
  assert.equal(other.state.canRedo, false);
  assert.deepEqual(other.state.features, editor.state.features);
  assert.deepEqual(other.state.metadata, editor.state.metadata);
  assert.equal(other.state.timelinePosition, editor.state.timelinePosition);
  assert.deepEqual(other.state.mesh.bodies, editor.state.mesh.bodies);
  near(other.state.mesh.volume, editor.state.mesh.volume);
  assert.deepEqual([...other.state.mesh.vertices], [...editor.state.mesh.vertices]);
  assert.equal(other.state.error, '');
  assert.equal(other.state.pending, false);
  // new steps continue the id sequence after the highest loaded id
  assert.equal(other.begin(box()), true);
  assert.equal(other.state.draft.id, 'f7');
  other.cancel();
});

test('loading is transactional: a failure leaves document, history, model and ids untouched', async () => {
  const kernel = { calls: 0, fail: false, async evaluate(resolved) { this.calls++; if (this.fail) throw new Error('OCCT is gone'); return evaluateDocument(resolved); }, cancel() {} };
  const editor = createEditor(kernel);
  await add(editor, box({ length: 11 }));
  await add(editor, box({ length: 12, u: 30 }));
  const before = { features: editor.state.features, volume: editor.state.mesh.volume, id: editor.state.documentId, undo: editor.state.canUndo };
  const project = parseProject(serializeProject({ name: 'Other', features: [{ id: 'f1', ...box({ length: 99 }) }] }, { now: NOW }));
  kernel.fail = true;
  const failed = await editor.load(project);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /OCCT is gone/);
  assert.deepEqual(editor.state.features, before.features);
  assert.equal(editor.state.mesh.volume, before.volume);
  assert.equal(editor.state.documentId, before.id);
  assert.equal(editor.state.canUndo, before.undo);
  assert.equal(editor.state.pending, false);
  assert.equal(editor.state.error, '');
  kernel.fail = false;
  assert.equal(await editor.undo(), true, 'Undo history survived the failed open');
  assert.equal(editor.state.features.length, 1);
});

test('a step the kernel cannot rebuild loads as an error step; the rest of the model still builds', async () => {
  const kernel = {
    async evaluate(resolved) {
      if (resolved.some((feature) => feature.id === 'f2')) throw Object.assign(new Error('OCCT could not build f2'), { featureId: 'f2' });
      return evaluateDocument(resolved);
    },
    cancel() {},
  };
  const editor = createEditor(kernel);
  const features = [{ id: 'f1', ...box() }, { id: 'f2', ...box({ u: 40 }) }, { id: 'f3', ...box({ u: 80 }) }];
  const result = await editor.load({ features, metadata: {}, timelinePosition: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.failed.map((item) => item.id), ['f2']);
  assert.match(result.failed[0].error, /could not build f2/);
  assert.deepEqual(editor.state.featureStates.map((s) => s.status), ['active', 'error', 'active']);
  assert.equal(editor.state.mesh.bodies.length, 2);
});

test('load is refused while a command is running, and rejects malformed input without touching the model', async () => {
  const editor = createEditor(real);
  await add(editor, box());
  assert.equal(editor.begin(box({ u: 40 })), true);
  const refused = await editor.load({ features: [] });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Finish the current command/);
  assert.equal(editor.state.draft.type, 'box');
  editor.cancel();
  assert.equal((await editor.load({ features: 'nope' })).ok, false);
  assert.equal((await editor.load({ features: [], metadata: { bad: NaN } })).ok, false);
  assert.equal(editor.state.features.length, 1);
  // New Project: an empty document clears everything
  assert.deepEqual(await editor.load({ features: [], metadata: {} }), { ok: true, failed: [] });
  assert.equal(editor.state.mesh, null);
  assert.equal(editor.state.features.length, 0);
  assert.equal(editor.state.canUndo, false);
});

test('documentId tracks document states: marker moves do not change it, Undo/Redo revisit it', async () => {
  const editor = createEditor(real);
  const empty = editor.state.documentId;
  await add(editor, box());
  const one = editor.state.documentId;
  assert.notEqual(one, empty);
  await editor.setTimelinePosition(0);
  assert.equal(editor.state.documentId, one, 'rolling the marker back is not an edit');
  await editor.setTimelinePosition(1);
  await add(editor, box({ u: 40 }));
  const two = editor.state.documentId;
  assert.notEqual(two, one);
  await editor.undo();
  assert.equal(editor.state.documentId, one);
  await editor.redo();
  assert.equal(editor.state.documentId, two);
  editor.setMetadata({ note: 1 });
  assert.notEqual(editor.state.documentId, two);
  await editor.renameFeature(0, 'Renamed');
  const renamed = editor.state.documentId;
  await editor.setFeatureSuppressed(0, true);
  assert.notEqual(editor.state.documentId, renamed);
});

test('exportModel builds the COMPLETE model even when the marker is rolled back or components are hidden', async () => {
  const editor = createEditor(real);
  await buildScene(editor);
  const full = editor.state.mesh.bodies.map((body) => body.id);
  assert.deepEqual(full, ['f1', 'f2', 'f6']);
  await editor.setTimelinePosition(1);
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), ['f1']);
  const shown = editor.state.mesh;
  const exported = await editor.exportModel();
  assert.deepEqual(exported.mesh.bodies.map((body) => body.id), full);
  assert.deepEqual(exported.failed, []);
  assert.equal(exported.suppressed, 0);
  // exporting changed nothing about what is on screen
  assert.equal(editor.state.timelinePosition, 1);
  assert.equal(editor.state.mesh.bodies.length, 1);
  assert.equal(editor.state.mesh.volume, shown.volume);
  assert.equal(editor.state.pending, false);
  assert.equal(editor.state.canUndo, true);
  // component "Lid" is hidden in metadata (display only): its body is still exported
  const pack = await readPackage((await buildThreeMF(exported.mesh, { now: NOW })).bytes);
  assert.equal(pack.objects.length, 3);
  pack.objects.forEach((object, index) => {
    if (exported.mesh.bodies[index].kind !== 'mesh') assert.ok(isClosedManifold(object));
  });
  near(signedVolume(pack.objects[0]), 1000, 1e-4);
  near(signedVolume(pack.objects[1]), Math.PI * 16 * 12, 3e-2);
});

test('exportModel leaves out suppressed and failed steps and says which; empty documents give a null mesh; busy editors refuse', async () => {
  const kernel = {
    async evaluate(resolved) {
      if (resolved.some((feature) => feature.id === 'f2')) throw Object.assign(new Error('OCCT could not build f2'), { featureId: 'f2' });
      return evaluateDocument(resolved);
    },
    cancel() {},
  };
  const editor = createEditor(kernel);
  assert.deepEqual(await editor.exportModel(), { mesh: null, failed: [], suppressed: 0 });
  await editor.load({ features: [{ id: 'f1', ...box() }, { id: 'f2', ...box({ u: 40 }) }, { id: 'f3', ...box({ u: 80 }), timelineSuppressed: true }, { id: 'f4', ...box({ u: 120 }) }], timelinePosition: 2 });
  const exported = await editor.exportModel();
  assert.deepEqual(exported.mesh.bodies.map((body) => body.id), ['f1', 'f4']);
  assert.deepEqual(exported.failed.map((item) => item.id), ['f2']);
  assert.equal(exported.suppressed, 1);
  editor.begin(box({ u: 200 }));
  await assert.rejects(editor.exportModel(), /Finish the current command/);
});

test('exportModel with a quality asks for an export tessellation of every step, shows it is exporting, and recovers from a failure', async () => {
  const calls = [];
  let broken = false;
  const kernel = {
    async evaluate(resolved, options) {
      calls.push({ ids: resolved.map((feature) => feature.id), options });
      if (broken) throw new Error('Kernel worker failed');
      if (resolved.some((feature) => feature.id === 'f2')) throw Object.assign(new Error('OCCT could not build f2'), { featureId: 'f2' });
      return evaluateDocument(resolved);
    },
    cancel() {},
  };
  const seen = [];
  const editor = createEditor(kernel, (state) => seen.push({ pending: state.pending, exporting: state.exporting }));
  await editor.load({ features: [{ id: 'f1', ...box() }, { id: 'f2', ...box({ u: 40 }) }, { id: 'f3', ...box({ u: 80 }) }], timelinePosition: 3 });
  calls.length = 0;
  seen.length = 0;
  const exported = await editor.exportModel({ quality: { tolerance: 0.01, angularTolerance: 0.1, bodies: ['f1'] }, label: 'Exporting STL…' });
  assert.equal(calls.length, 1, 'a step already known to fail is not tried again');
  assert.deepEqual(calls[0].ids, ['f1', 'f3']);
  assert.deepEqual(calls[0].options, { export: { tolerance: 0.01, angularTolerance: 0.1, bodies: ['f1'] } });
  assert.deepEqual(exported.failed.map((item) => item.id), ['f2']);
  assert.ok(seen.some((state) => state.pending && state.exporting === 'Exporting STL…'), 'the status can say what is happening');
  assert.equal(editor.state.pending, false);
  assert.equal(editor.state.exporting, null);
  broken = true;
  await assert.rejects(editor.exportModel({ quality: { tolerance: 0.01, angularTolerance: 0.1 } }), /Kernel worker failed/);
  assert.equal(editor.state.pending, false, 'a failed export leaves the editor usable');
  assert.equal(editor.state.exporting, null);
  broken = false;
  assert.equal(editor.begin(box({ u: 200 })), true);
});
