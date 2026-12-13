// Inspect > Bill of Materials on models the real kernel evaluated (bom.js; docs/BOM.md): instances of a multi-body component, Paste New
// and Bodies pattern copies, a definition edited after its instances, linked parts with several insertions and saves, the timeline
// marker, Undo / Redo through the editor, Make Independent and Make Definition. Masses are the exact OCCT volume times the density.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { billOfMaterials, bomCsv } from '../src/bom.js';
import { makeBox } from 'replicad';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => kernel.evaluateDocument(resolveFeatures(features));
const box = (id, u, v = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length: 30, width: 20, height: 10, ...rest });
const hole = (id, u, v = 10) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 6, height: 30 });
const place = (id, bodies, t, of = 'c1') => ({ id, type: 'instance', of, bodies, transform: { t, r: [0, 0, 0], pivot: [0, 0, 0] } });
const ROOT = { id: 'root', name: 'Root', parent: null, hidden: false, color: null };
const comp = (id, name) => ({ id, name, parent: 'root', hidden: false, color: null });
const meta = (components, owners, materials = {}) => ({
  assembly: { version: 1, components: [ROOT, ...components], owners: Object.entries(owners).flatMap(([component, bodies]) => bodies.map((body) => ({ body, component }))) },
  materials: { version: 1, custom: [], bodies: {}, components: {}, ...materials },
});
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const HOLE = Math.PI * 9 * 10; // the 6 mm hole through a 10 mm box
const PLA = 1.24, STEEL = 7.87;
const summary = (bom) => bom.rows.map((row) => [row.name, row.kind, row.quantity, row.bodiesPerUnit]);
const partition = (bom, mesh) => assert.deepEqual(bom.rows.flatMap((row) => row.placements.flatMap((p) => p.bodies)).sort(), mesh.bodies.map((b) => b.id).sort(), 'each body counted once');

test('a multi-body definition and its instance are one row; Paste New and pattern copies are their own rows; edits update the mass', () => {
  const features = [box('f1', 0), box('f2', 40), place('f3', ['f1', 'f2'], [0, 80, 0]),
    { id: 'f4', type: 'move', bodies: ['f1', 'f2'], t: [0, -80, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true },
    { id: 'f5', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 100 }] },
    hole('f6', 15)];
  const mesh = run(features);
  const patternCopy = mesh.bodies.find((body) => body.id.startsWith('f5:')).id;
  const metadata = meta([comp('c1', 'Bracket'), comp('c2', 'Bracket:2'), comp('c3', 'Bracket copy'), comp('c4', 'Patterned')],
    { c1: ['f1', 'f2'], c2: ['f3:f1', 'f3:f2'], c3: ['f4:copy:f1', 'f4:copy:f2'], c4: [patternCopy] }, { components: { c1: 'pla', c2: 'pla', c3: 'pla', c4: 'pla' } });
  const bom = billOfMaterials({ mesh, features, metadata });
  assert.deepEqual(summary(bom), [['Bracket', 'component', 2, 2], ['Bracket copy', 'component', 1, 2], ['Patterned', 'component', 1, 1]]);
  partition(bom, mesh);
  const [bracket, copy, patterned] = bom.rows;
  // The hole cut into the definition after the instance is in the instance too; the independent copies keep their shape.
  near(bracket.unitVolume, 12000 - HOLE, 1e-6, 'definition and instance follow the hole');
  near(bracket.totalMass, 2 * (12000 - HOLE) * PLA / 1000, 1e-9, 'exact mass of both placements');
  near(copy.unitVolume, 12000, 1e-6, 'Paste New copy');
  near(patterned.unitVolume, 6000, 1e-6, 'pattern copy');
  assert.ok(bom.totals.complete);
  near(bom.totals.mass, (2 * (12000 - HOLE) + 12000 + 6000) * PLA / 1000, 1e-9, 'total');
  // Equal geometry is not identity: the Paste New copy with the hole cut into it too is still its own row.
  const same = run([...features, hole('f7', 15, -70)]);
  const again = billOfMaterials({ mesh: same, features, metadata });
  near(again.rows[1].unitVolume, again.rows[0].unitVolume, 1e-6, 'same volume');
  assert.deepEqual(summary(again).map((row) => row[2]), [2, 1, 1]);
  assert.match(bomCsv(again), /"Bracket","Component","2","PLA","2"/);
});

test('linked parts: insertions of one save are one row, another save its own, an instance joins its insertion, a changed one splits', () => {
  const brep = (corner, size) => { const solid = makeBox(corner, corner.map((value, axis) => value + size[axis])); try { return solid.serialize(); } finally { solid.delete(); } };
  const link = (version) => ({ kind: 'project', id: 'bracketpart0000000001', version, name: 'Bracket part' });
  const plate = brep([0, 0, 0], [20, 10, 4]), rib = brep([0, 0, 4], [4, 10, 10]), longer = brep([0, 0, 0], [30, 10, 4]);
  const insert = (id, version, geometry, t) => ({ id, type: 'import', name: 'Bracket part', geometry, bodyNames: ['Plate', 'Rib'], link: link(version), source: { format: 'Linked part' }, transform: { t, r: [0, 0, 0], pivot: [0, 0, 0] } });
  const features = [insert('l1', 1, [plate, rib], [0, 0, 0]), insert('l2', 1, [plate, rib], [0, 40, 0]), insert('l3', 2, [longer, rib], [0, 80, 0]), place('f4', ['l1', 'l1.2'], [100, 0, 0], 'c1')];
  const mesh = run(features);
  const owners = { c1: ['l1', 'l1.2'], c2: ['l2', 'l2.2'], c3: ['l3', 'l3.2'], c4: ['f4:l1', 'f4:l1.2'] };
  const components = [comp('c1', 'Bracket part'), comp('c2', 'Bracket part (2)'), comp('c3', 'Bracket part (3)'), comp('c4', 'Bracket part:2')];
  const metadata = meta(components, owners, { components: { c1: 'steel', c2: 'steel', c3: 'steel', c4: 'steel' } });
  const bom = billOfMaterials({ mesh, features, metadata });
  assert.deepEqual(bom.rows.map((row) => [row.kind, row.part?.version, row.quantity, row.instances]), [['part', 1, 3, 1], ['part', 2, 1, 0]]);
  near(bom.rows[0].unitVolume, 800 + 400, 1e-6, 'save 1');
  near(bom.rows[1].unitVolume, 1200 + 400, 1e-6, 'save 2');
  near(bom.rows[0].totalMass, 3 * 1200 * STEEL / 1000, 1e-9, 'mass');
  partition(bom, mesh);
  // A cut into the second insertion (only): the Boolean makes its plate an ordinary body (no link), so that insertion is no longer
  // the saved part: it is listed as its component, apart from the part's row.
  const cut = [...features, { id: 'f5', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: 45, diameter: 2, height: 30 }];
  const cutMesh = run(cut);
  assert.equal(cutMesh.bodies.find((body) => body.id === 'l2').link, undefined, 'the kernel drops the link of a body a Boolean changed');
  const changed = billOfMaterials({ mesh: cutMesh, features: cut, metadata });
  assert.deepEqual(changed.rows.map((row) => [row.kind, row.name, row.part?.version ?? null, row.quantity]), [['part', 'Bracket part', 1, 2], ['component', 'Bracket part (2)', null, 1], ['part', 'Bracket part', 2, 1]]);
  near(changed.rows[1].unitVolume, 1200 - Math.PI * 4, 1e-6, 'the cut insertion');
  partition(changed, cutMesh);
});

test('the editor: the timeline marker, Undo / Redo, an edit, Make Independent and Make Definition update the bill', async () => {
  const evaluator = kernel.createDocumentEvaluator();
  const editor = createEditor({
    evaluate(resolved, options) { try { return Promise.resolve(evaluator.evaluate(structuredClone(resolved), options)); } catch (error) { return Promise.reject(error); } },
    inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  const bill = () => billOfMaterials({ mesh: editor.state.mesh, features: editor.state.features, metadata: editor.state.metadata });
  const base = meta([comp('c1', 'Bracket')], { c1: ['f1'] }, { components: { c1: 'pla' } });
  try {
    assert.ok((await editor.load({ features: [box('f1', 0)], metadata: base })).ok);
    assert.deepEqual(summary(bill()), [['Bracket', 'component', 1, 1]]);
    // Paste: an instance step and its component, one Undo step.
    const pasted = await editor.insertFeatures([{ feature: place('x', ['f1'], [50, 0, 0]) }], ([id]) => meta([comp('c1', 'Bracket'), comp('c2', 'Bracket:2')], { c1: ['f1'], c2: [`${id}:f1`] }, { components: { c1: 'pla', c2: 'pla' } }));
    assert.ok(pasted.ok, pasted.error);
    const instanceBody = `${pasted.ids[0]}:f1`;
    assert.deepEqual(summary(bill()).map((row) => row[2]), [2]);
    near(bill().totals.mass, 2 * 6000 * PLA / 1000, 1e-9, 'two placements');
    // An edit of the definition reaches the instance: both placements lose the hole.
    assert.ok((await editor.insertFeatures([{ feature: hole('y', 15) }])).ok);
    near(bill().rows[0].unitVolume, 6000 - HOLE, 1e-6, 'updated');
    assert.equal(bill().rows[0].quantity, 2);
    // Undo, Redo.
    assert.ok(await editor.undo());
    near(bill().rows[0].unitVolume, 6000, 1e-6, 'undone');
    assert.ok(await editor.undo());
    assert.deepEqual(summary(bill()).map((row) => row[2]), [1], 'the paste undone');
    assert.ok(await editor.redo());
    assert.ok(await editor.redo());
    assert.deepEqual(summary(bill()).map((row) => row[2]), [2]);
    near(bill().rows[0].unitVolume, 6000 - HOLE, 1e-6, 'redone');
    // The timeline marker before the instance step: the bill is of the model on screen.
    assert.ok(await editor.setTimelinePosition(1));
    assert.deepEqual(summary(bill()), [['Bracket', 'component', 1, 1]]);
    assert.ok(await editor.setTimelinePosition(editor.state.features.length));
    // Make Independent: the instance becomes its own item.
    const metadata = editor.state.metadata;
    assert.ok((await editor.insertFeatures([{ feature: { type: 'make-independent', bodies: [instanceBody] } }], () => metadata)).ok);
    assert.deepEqual(summary(bill()), [['Bracket', 'component', 1, 1], ['Bracket:2', 'component', 1, 1]]);
    assert.ok(await editor.undo());
    // Make Definition: still one item of two placements, named after the new definition.
    assert.ok((await editor.insertFeatures([{ feature: { type: 'instance-definition', bodies: [instanceBody] } }], () => metadata)).ok);
    const swapped = bill();
    assert.equal(swapped.rows.length, 2, 'the former definition is an ordinary body now: its own item');
    assert.deepEqual(summary(swapped).map((row) => row[0]), ['Bracket', 'Bracket:2']);
    partition(swapped, editor.state.mesh);
  } finally { evaluator.dispose(); }
});
