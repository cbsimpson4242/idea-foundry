// File version 15 (a Features pattern with combined Booleans, project.js) meets the project store and linked parts (version 14):
// - a part whose own project uses a combined pattern goes through the store unchanged, is rebuilt from what the store gives back
//   (the pattern still combined) and gives the part geometry its solids, the same as the pattern applied instance by instance;
// - a document with both a link and a combined pattern is version 15, keeps its link's uses, and comes back from the store exactly;
// - a file newer than this build is refused in words that name both versions.
// A real deploy/store.py on a free port with a temp folder; nothing outside it is touched.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { runAssetAnalysis } from '../src/asset-analysis.js';
import { insertFeature, usesOf, validateGeometry } from '../src/part-model.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { createStoreClient } from '../src/store-client.js';
import { noPython, removeTempDirs, startStore, tempDir } from './store-helpers.js';

const skip = noPython;
const running = [];
before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
after(async () => { await Promise.all(running.splice(0).map((store) => store.kill())); removeTempDirs(); });

const plate = (id, u = 0) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 60, width: 30, height: 8 });
const drill = (id, u, v) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 4, height: 12 });
const grid = (id, source, booleans) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects: [source], directions: [{ reference: { origin: 'X' }, count: 5, spacing: 10 }], ...(booleans ? { booleans } : {}) });
const part = (booleans = 'combined') => [plate('f1'), drill('f2', 8, 15), grid('f3', 'f2', booleans)];

// The part's geometry document as a hidden document makes it (parts-ui.js produce): the model at the end of its timeline, its solids.
function geometryOf(features, project) {
  const evaluator = kernel.createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved, { accepted: true });
    const bodies = readExactBodies(evaluator.exactBodies(resolved).bodies);
    try {
      return { mesh, doc: runAssetAnalysis(bodies, { op: 'partGeometry', bodies: mesh.bodies.map((body) => ({ id: body.id, name: 'Blank', component: { name: '', path: [] } })), project, skipped: { meshes: 0, surfaces: 0, fasteners: 0, inspectOnly: 0 }, source: { sha256: 'ab'.repeat(32) }, failed: 0 }) };
    } finally { bodies.forEach((body) => body.shape?.delete()); }
  } finally { evaluator.dispose(); }
}

test('version 15 through the project store: a part built from a combined pattern, and a host with a link and a combined pattern', { skip }, async () => {
  const store = await startStore({ data: tempDir('store-v15-') });
  running.push(store);
  const client = createStoreClient({ base: `http://127.0.0.1:${store.port}/api/store/` });

  // The part: its own project uses a combined pattern.
  const partText = serializeProject({ name: 'Blank', features: part() });
  assert.equal(JSON.parse(partText).version, 15);
  const created = await client.create({ body: partText, name: 'Blank', machine: 'Test' });
  const got = await client.open(created.id, { save: 1 });
  assert.equal(got.text, partText, 'the store gives back the save as it was written');
  const read = parseProject(got.text);
  assert.equal(read.features[2].booleans, 'combined');
  assert.equal(projectVersionFor(read.features, read.metadata), 15);
  // Built as a hidden document builds it: the pattern combined, and the same solid as instance by instance.
  kernel.patternBooleanReport();
  const built = geometryOf(read.features, { id: created.id, save: 1, name: 'Blank' });
  assert.deepEqual(kernel.patternBooleanReport(), { f3: 'combined' });
  validateGeometry(JSON.parse(JSON.stringify(built.doc)), { id: created.id, save: 1 });
  const plain = geometryOf(part(null), { id: created.id, save: 1, name: 'Blank' });
  assert.equal(built.doc.bodies.length, 1);
  assert.ok(Math.abs(built.doc.bodies[0].volume - plain.doc.bodies[0].volume) <= 1e-6 * plain.doc.bodies[0].volume);
  assert.equal(built.doc.bodies[0].faces, plain.doc.bodies[0].faces);
  assert.ok(Math.abs(built.doc.bodies[0].volume - (60 * 30 * 8 - 5 * Math.PI * 4 * 8)) < 0.05);

  // The host: the part inserted (a link: version 14 alone) and a combined pattern of its own: version 15, with the link's uses.
  const host = [{ ...insertFeature(built.doc), id: 'f1' }, plate('f2', 100), drill('f3', 108, 15), grid('f4', 'f3', 'combined')];
  assert.equal(projectVersionFor(host.slice(0, 1)), 14, 'the link alone stays version 14');
  assert.equal(projectVersionFor(host), 15, 'the combined pattern raises it to 15');
  const hostText = serializeProject({ name: 'Frame', features: host });
  assert.equal(JSON.parse(hostText).version, 15);
  const uses = usesOf(host);
  assert.deepEqual(uses, [{ id: created.id, save: 1 }]);
  const saved = await client.create({ body: hostText, name: 'Frame', machine: 'Test', uses });
  const back = parseProject((await client.open(saved.id)).text);
  assert.deepEqual(back.features, parseProject(hostText).features);
  assert.deepEqual(usesOf(back.features), uses);
  assert.deepEqual((await client.saves(saved.id)).saves[0].uses, uses, 'the store recorded what the save links to');
  const mesh = kernel.evaluateDocument(resolveFeatures(back.features));
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f2']);

  // A file newer than this build: refused, naming its version and the newest this build reads.
  assert.throws(() => parseProject(hostText.replace('"version":15', `"version":${PROJECT_VERSION + 1}`)), new RegExp(`newer Idea Foundry \\(file version ${PROJECT_VERSION + 1}; this one reads up to ${PROJECT_VERSION}\\)\\. Update the app to open it\\.`));
});
