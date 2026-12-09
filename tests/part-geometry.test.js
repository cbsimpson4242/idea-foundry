// Linked parts in the exact worker (src/part-geometry.js through asset-analysis.js): a document's plain solids serialised in the
// project's own coordinates as one save's geometry document, read back by the import feature where they were, and the exact check
// Save Component as Part uses (identity placement only).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { makeBox, makeCompound, makeCylinder } from 'replicad';
import { oneSolid } from '../src/part-geometry.js';
import { runAssetAnalysis } from '../src/asset-analysis.js';
import { insertFeature, validateGeometry, geometrySummary } from '../src/part-model.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const project = { id: 'bracketpart0000000001', save: 2, name: 'Bracket' };
const free = (bodies) => bodies.forEach((body) => body.shape?.delete());

test('partGeometry: solids where they are (no recentring), with names, looks and counts; the import puts them back there', () => {
  const bodies = [{ id: 'f1', shape: makeBox([20, 0, 0], [30, 10, 5]) }, { id: 'f2', shape: makeCylinder(2, 10, [0, 0, 0], [0, 0, 1]) }];
  try {
    const plan = [{ id: 'f1', name: 'Plate', component: { name: 'Base', path: ['Base'] }, appearance: { id: 'steel-satin', name: 'Steel - Satin', category: 'Metal', color: '#9ea3a8', roughness: 0.36, metalness: 1, opacity: 1 } }, { id: 'f2', name: 'Pin', component: { name: '', path: [] } }];
    const doc = runAssetAnalysis(bodies, { op: 'partGeometry', bodies: plan, project, skipped: { meshes: 1, surfaces: 0, fasteners: 0, inspectOnly: 0 }, source: { sha256: 'ab'.repeat(32) }, failed: 0 });
    validateGeometry(JSON.parse(JSON.stringify(doc)), { id: project.id, save: 2 });
    // Its members in the order the store checks: format, then project with id and save first.
    assert.ok(JSON.stringify(doc).startsWith(`{"format":"idea-foundry-part-geometry","project":{"id":"${project.id}","save":2,`));
    assert.deepEqual([doc.version, doc.source.sha256, doc.failed], [2, 'ab'.repeat(32), 0]);
    assert.deepEqual(doc.bodies.map((body) => [body.name, body.faces, body.component.name]), [['Plate', 6, 'Base'], ['Pin', 3, '']]);
    near(doc.bodies[0].volume, 500);
    near(doc.summary.volume, 500 + Math.PI * 40, 1e-5);
    assert.deepEqual(doc.summary.bounds.min.map((v) => Math.round(v * 1e6) / 1e6), [-2, -2, 0]);
    assert.deepEqual(doc.summary.bounds.max.map((v) => Math.round(v * 1e6) / 1e6), [30, 10, 10]);
    assert.equal(doc.bodies[0].appearance.id, 'steel-satin');
    assert.match(geometrySummary(doc), /^2 solid bodies · 9 faces · .* mm³ · left out: 1 mesh$/);
    // Inserted: the same solids in the same place, named per body, linked to the save.
    const mesh = evaluateDocument(resolveFeatures([{ ...insertFeature(doc), id: 'f1' }]));
    assert.deepEqual(mesh.bodies.map((body) => [body.id, body.name, body.link.kind, body.link.version, body.source.format]), [['f1', 'Plate', 'project', 2, 'Linked part'], ['f1.2', 'Pin', 'project', 2, 'Linked part']]);
    near(mesh.bodies[0].volume, 500);
    near(mesh.volume, doc.summary.volume, 1e-5);
    // What is not a plain solid is refused by name.
    assert.throws(() => runAssetAnalysis([{ ...bodies[0], kind: 'surface' }], { op: 'partGeometry', bodies: [plan[0]], project }), /not a plain solid/);
    assert.throws(() => runAssetAnalysis(bodies, { op: 'partGeometry', bodies: [], project }), /no solid bodies/);
  } finally { free(bodies); }
});

test('partCompare: the same solids at identity match (in any order, the order returned); moved, changed or extra ones do not', () => {
  const bodies = [{ id: 'a', shape: makeBox([0, 0, 0], [10, 10, 10]) }, { id: 'b', shape: makeBox([20, 0, 0], [30, 10, 4]) }];
  const same = [makeBox([20, 0, 0], [30, 10, 4]), makeBox([0, 0, 0], [10, 10, 10])];
  const moved = [makeBox([0, 0, 1], [10, 10, 11]), makeBox([20, 0, 0], [30, 10, 4])];
  const other = [makeBox([0, 0, 0], [10, 10, 10]), makeCylinder(5, 4, [25, 5, 0], [0, 0, 1])];
  try {
    const geometry = (shapes) => shapes.map((shape) => shape.serialize());
    assert.deepEqual(runAssetAnalysis(bodies, { op: 'partCompare', bodies: ['a', 'b'], geometry: geometry(same) }), { match: true, order: [1, 0] });
    const shifted = runAssetAnalysis(bodies, { op: 'partCompare', bodies: ['a', 'b'], geometry: geometry(moved) });
    assert.equal(shifted.match, false, 'a rigid motion is not allowed: the part must sit where the component sat');
    assert.match(shifted.reason, /body 1/);
    assert.equal(runAssetAnalysis(bodies, { op: 'partCompare', bodies: ['a', 'b'], geometry: geometry(other) }).match, false);
    assert.match(runAssetAnalysis(bodies, { op: 'partCompare', bodies: ['a', 'b'], geometry: geometry(same.slice(0, 1)) }).reason, /rebuilt 1 body, the component has 2/);
  } finally { free(bodies); [...same, ...moved, ...other].forEach((shape) => shape.delete()); }
});

test('one solid per string: a body of two solids gives two strings of one solid each; a string of several solids is refused', () => {
  const two = makeCompound([makeBox([0, 0, 0], [1, 1, 1]), makeBox([5, 0, 0], [6, 1, 1])]);
  const bodies = [{ id: 'f1', shape: two }];
  try {
    const doc = runAssetAnalysis(bodies, { op: 'partGeometry', bodies: [{ id: 'f1', name: 'Pair', component: { name: '', path: [] } }], project });
    assert.deepEqual(doc.bodies.map((body) => body.name), ['Pair', 'Pair (2)']);
    for (const body of doc.bodies) oneSolid(body.brep, body.name);
    assert.throws(() => oneSolid(two.serialize(), 'Pair'), /Pair did not serialise as exactly one solid/);
    const mesh = evaluateDocument(resolveFeatures([{ ...insertFeature(doc), id: 'f2' }]));
    assert.equal(mesh.bodies.length, 2, 'the import makes exactly one body per string');
  } finally { free(bodies); }
});
