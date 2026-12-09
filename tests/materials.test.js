import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MATERIALS, addCustomMaterial, assignMaterial, bodyDensity, bodyMaterial, editCustomMaterial, emptyMaterials, findMaterial, formatMass, massGrams, materialsOf,
  removeCustomMaterial, validateMaterialData, withMaterials,
} from '../src/materials.js';
import { findAppearance } from '../src/appearance.js';

test('the library has the common 3D-printing plastics and metals with typical densities and existing appearances', () => {
  const byName = Object.fromEntries(MATERIALS.map((item) => [item.id, item.density]));
  assert.deepEqual([byName.pla, byName.petg, byName.abs, byName.asa, byName['nylon-pa12'], byName.tpu], [1.24, 1.27, 1.04, 1.07, 1.01, 1.21]);
  assert.deepEqual([byName['aluminum-6061'], byName.steel, byName['stainless-304'], byName.brass, byName.copper, byName.titanium], [2.7, 7.87, 8, 8.5, 8.96, 4.43]);
  for (const item of MATERIALS) assert.ok(findAppearance(null, item.appearance), `${item.id} appearance`);
  assert.equal(new Set(MATERIALS.map((item) => item.id)).size, MATERIALS.length);
});

test('mass is exact volume times density (mm³ × g/cm³ / 1000 = g)', () => {
  assert.equal(massGrams(1000, 1.24), 1.24);
  assert.ok(Math.abs(massGrams(10 * 20 * 30, 2.7) - 16.2) < 1e-12);
  assert.equal(massGrams(NaN, 1), null);
  assert.equal(formatMass(16.2), '16.200 g');
  assert.equal(formatMass(2500), '2.500 kg');
});

test('one density per body: its own material, then its component chain, and only then the legacy plastic rule', () => {
  const chain = () => ['component-2', 'component-1', 'root'];
  let data = emptyMaterials();
  assert.deepEqual(bodyDensity(data, 'f1', { ownerChain: chain }), { density: null, problem: 'No physical material is assigned. Choose Modify > Physical Material.' });
  const rule = { id: 'plastic-rule-1', name: 'Shell', density: 1.05 };
  assert.deepEqual(bodyDensity(data, 'f1', { ownerChain: chain, plasticRuleDensity: () => ({ density: 1.05, rule }) }), { density: 1.05, source: 'plastic-rule', rule }, 'legacy fallback');
  data = assignMaterial(data, { kind: 'component', id: 'component-1' }, 'petg');
  assert.equal(bodyDensity(data, 'f1', { ownerChain: chain, plasticRuleDensity: () => ({ density: 1.05, rule }) }).density, 1.27, 'a physical material on an ancestor component beats the plastic rule');
  data = assignMaterial(data, { kind: 'component', id: 'component-2' }, 'abs');
  assert.equal(bodyDensity(data, 'f1', { ownerChain: chain }).density, 1.04, 'the nearest component wins');
  data = assignMaterial(data, { kind: 'body', id: 'f1' }, 'steel');
  const own = bodyDensity(data, 'f1', { ownerChain: chain });
  assert.deepEqual([own.density, own.material.id, own.from], [7.87, 'steel', 'body']);
  assert.equal(bodyDensity(data, 'f1.2', { ownerChain: chain }).density, 7.87, 'a split piece keeps it');
  assert.equal(bodyDensity(data, 'f5:copy:f1', { ownerChain: chain }).density, 7.87, 'a copy keeps it');
  assert.equal(bodyMaterial(data, 'f2', chain).source, 'component');
  data = assignMaterial(data, { kind: 'body', id: 'f1' }, null);
  assert.equal(bodyDensity(data, 'f1', { ownerChain: chain }).density, 1.04, 'unassigned again');
});

test('custom materials are validated, editable and removable; data round-trips through the metadata', () => {
  let { data, material } = addCustomMaterial(emptyMaterials(), { name: 'Carbon PLA', density: 1.3, appearance: 'plastic-matte-black' });
  assert.deepEqual(material, { id: 'material-1', name: 'Carbon PLA', category: 'Custom', density: 1.3, appearance: 'plastic-matte-black' });
  data = assignMaterial(data, { kind: 'body', id: 'f1' }, 'material-1');
  data = editCustomMaterial(data, 'material-1', { name: 'Carbon PLA', density: 1.32, appearance: 'plastic-matte-grey' });
  assert.equal(findMaterial(data, 'material-1').density, 1.32);
  const metadata = withMaterials({}, data);
  assert.deepEqual(materialsOf(JSON.parse(JSON.stringify(metadata))), data);
  data = removeCustomMaterial(data, 'material-1');
  assert.deepEqual([data.custom, data.bodies], [[], {}], 'removing a custom material unassigns it');
  assert.deepEqual(withMaterials({ x: 1 }, data), { x: 1 }, 'empty data leaves no trace');
  assert.throws(() => addCustomMaterial(emptyMaterials(), { name: 'Heavy', density: 0, appearance: 'chrome' }), /density/);
  assert.throws(() => addCustomMaterial(emptyMaterials(), { name: 'Heavy', density: 99, appearance: 'chrome' }), /at most 30/);
  assert.throws(() => addCustomMaterial(emptyMaterials(), { name: '', density: 1, appearance: 'chrome' }), /Name/);
  assert.throws(() => addCustomMaterial(emptyMaterials(), { name: 'x', density: 1, appearance: 'nope' }, { custom: [] }), /appearance/);
  assert.throws(() => editCustomMaterial(emptyMaterials(), 'pla', { name: 'x', density: 1, appearance: 'chrome' }), /Only custom/);
  assert.throws(() => assignMaterial(emptyMaterials(), { kind: 'face', id: 'f1' }, 'pla'), /body or a component/);
  assert.throws(() => validateMaterialData({ version: 1, custom: [], bodies: { f1: 'unobtainium' }, components: {} }), /missing/);
});
