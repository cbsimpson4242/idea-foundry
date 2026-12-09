import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  APPEARANCES, APPEARANCE_CATEGORIES, addCustomAppearance, appearanceOf, appearancesInDesign, assignAppearance, bodyAppearanceId, bodyLineage, clearAppearance,
  editCustomAppearance, emptyAppearance, faceAppearanceMap, findAppearance, removeAppearance, replaceAppearance, resolveAppearances, sourceBodyId, validateAppearanceData, withAppearance,
} from '../src/appearance.js';
import { assignMaterial, emptyMaterials, materialAppearanceOfBody, materialAppearanceOfComponent } from '../src/materials.js';

const face = (body, index, center, n = 6) => ({ kind: 'face', body, index, center, n });
const meshFace = (body, index, center, faceCount = 6) => ({ body, index, center, faceCount });

test('the library covers the categories people use, with unique ids and valid looks', () => {
  assert.deepEqual(APPEARANCE_CATEGORIES, ['Plastic', 'Metal', 'Anodized', 'Paint', 'Rubber', 'Glass', 'Wood']);
  for (const category of APPEARANCE_CATEGORIES) assert.ok(APPEARANCES.some((item) => item.category === category), category);
  assert.equal(new Set(APPEARANCES.map((item) => item.id)).size, APPEARANCES.length);
  for (const item of APPEARANCES) {
    assert.match(item.color, /^#[0-9a-f]{6}$/i, item.id);
    for (const key of ['roughness', 'metalness', 'opacity']) assert.ok(item[key] >= 0 && item[key] <= 1, `${item.id} ${key}`);
  }
  for (const id of ['plastic-glossy-red', 'plastic-matte-black', 'aluminum-satin', 'steel-satin', 'stainless-brushed', 'brass-polished', 'copper-satin', 'anodized-blue', 'paint-gloss-white', 'rubber-black', 'glass-clear', 'wood-oak']) {
    assert.ok(findAppearance(null, id), id);
  }
  assert.ok(findAppearance(null, 'glass-clear').opacity < 1, 'glass is see-through');
  assert.equal(findAppearance(null, 'aluminum-polished').metalness, 1);
});

test('precedence: a face beats its body, a body beats its physical material, which beats the component, then the component material', () => {
  let data = emptyAppearance();
  data = assignAppearance(data, { kind: 'component', id: 'component-1' }, 'plastic-glossy-blue');
  const chain = () => ['component-1', 'root'];
  assert.equal(bodyAppearanceId(data, 'f1', { ownerChain: chain }), 'plastic-glossy-blue', 'from the component');
  let materials = assignMaterial(emptyMaterials(), { kind: 'body', id: 'f1' }, 'brass');
  const options = { ownerChain: chain, bodyMaterialAppearance: (body) => materialAppearanceOfBody(materials, body), componentMaterialAppearance: (component) => materialAppearanceOfComponent(materials, component) };
  assert.equal(bodyAppearanceId(data, 'f1', options), 'brass-satin', "the body's own material beats the component appearance");
  data = assignAppearance(data, { kind: 'body', id: 'f1' }, 'paint-gloss-red');
  assert.equal(bodyAppearanceId(data, 'f1', options), 'paint-gloss-red', 'the body appearance beats its material');
  materials = assignMaterial(emptyMaterials(), { kind: 'component', id: 'component-1' }, 'aluminum-6061');
  const plain = emptyAppearance();
  assert.equal(bodyAppearanceId(plain, 'f2', options), 'aluminum-satin', 'a component material gives its appearance');
  data = assignAppearance(data, face('f1', 2, [5, 5, 10]), 'rubber-black');
  const resolved = resolveAppearances(data, { bodies: [{ id: 'f1' }, { id: 'f2' }], faces: [meshFace('f1', 2, [5, 5, 10]), meshFace('f1', 3, [0, 5, 5]), meshFace('f2', 2, [5, 5, 10])] }, options);
  assert.equal(resolved.faces.get('f1|2').id, 'rubber-black', 'the face override');
  assert.equal(resolved.faces.has('f2|2'), false, 'only that body\'s face');
  assert.equal(resolved.bodies.get('f1').id, 'paint-gloss-red');
  assert.equal(resolved.bodies.get('f2').id, 'plastic-glossy-blue', 'the component appearance beats the component material');
  assert.equal(bodyAppearanceId(emptyAppearance(), 'f9'), null, 'default look');
});

test('derived bodies inherit: split pieces, copies, mirrors and pattern instances; copies keep face appearances', () => {
  assert.equal(sourceBodyId('f1.2'), 'f1');
  assert.equal(sourceBodyId('f7:copy:f1.2'), 'f1.2');
  assert.equal(sourceBodyId('f4:mirror:f1'), 'f1');
  assert.equal(sourceBodyId('f1'), null);
  assert.deepEqual(bodyLineage('f9:copy:f7:copy:f1.3'), ['f9:copy:f7:copy:f1.3', 'f7:copy:f1.3', 'f1.3', 'f1']);
  let data = assignAppearance(emptyAppearance(), { kind: 'body', id: 'f1' }, 'wood-oak');
  data = assignAppearance(data, face('f1', 0, [0, 0, 0]), 'chrome');
  assert.equal(bodyAppearanceId(data, 'f1.2'), 'wood-oak');
  assert.equal(bodyAppearanceId(data, 'f7:copy:f1'), 'wood-oak');
  data = assignAppearance(data, { kind: 'body', id: 'f7:copy:f1' }, 'glass-blue');
  assert.equal(bodyAppearanceId(data, 'f7:copy:f1'), 'glass-blue', 'its own beats inherited');
  const faces = faceAppearanceMap(data, [meshFace('f1', 0, [0, 0, 0]), meshFace('f7:copy:f1', 0, [20, 0, 0])]);
  assert.equal(faces.get('f1|0'), 'chrome');
  assert.equal(faces.get('f7:copy:f1|0'), 'chrome', 'the copy keeps the face (same topology)');
});

test('face references follow upstream edits that keep the topology, and drop when it changes', () => {
  const data = assignAppearance(emptyAppearance(), face('f1', 4, [5, 5, 10], 6), 'paint-matte-yellow');
  assert.equal(faceAppearanceMap(data, [meshFace('f1', 4, [5, 5, 10], 6)]).get('f1|4'), 'paint-matte-yellow', 'unchanged');
  assert.equal(faceAppearanceMap(data, [meshFace('f1', 4, [5, 5, 20], 6)]).get('f1|4'), 'paint-matte-yellow', 'moved by an upstream dimension edit, same face count');
  assert.equal(faceAppearanceMap(data, [meshFace('f1', 4, [5, 5, 20], 7)]).has('f1|4'), false, 'topology changed: not guessed');
  assert.equal(faceAppearanceMap(data, [meshFace('f1', 3, [5, 5, 10], 6)]).size, 0, 'index gone');
});

test('In This Design, replace all, remove, custom appearances and clearing', () => {
  let data = emptyAppearance();
  data = assignAppearance(data, { kind: 'body', id: 'f1' }, 'plastic-glossy-red');
  data = assignAppearance(data, { kind: 'body', id: 'f2' }, 'plastic-glossy-red');
  data = assignAppearance(data, face('f3', 1, [1, 1, 1]), 'plastic-glossy-red');
  const { data: withCustom, appearance } = addCustomAppearance(data, { name: 'Brand Teal', color: '#00AA99', roughness: 0.3, metalness: 0.1, opacity: 0.8 });
  assert.equal(appearance.id, 'custom-1');
  assert.equal(appearance.color, '#00aa99');
  data = withCustom;
  assert.deepEqual(appearancesInDesign(data).map(({ appearance: item, uses }) => [item.id, uses]), [['plastic-glossy-red', 3], ['custom-1', 0]]);
  data = replaceAppearance(data, 'plastic-glossy-red', 'custom-1');
  assert.deepEqual(Object.values(data.bodies), ['custom-1', 'custom-1']);
  assert.equal(data.faces[0].appearance, 'custom-1');
  data = editCustomAppearance(data, 'custom-1', { name: 'Brand Teal 2', color: '#008877', roughness: 0.2, metalness: 0, opacity: 1 });
  assert.equal(findAppearance(data, 'custom-1').name, 'Brand Teal 2');
  assert.throws(() => editCustomAppearance(data, 'chrome', { name: 'x', color: '#000000', roughness: 0, metalness: 0, opacity: 1 }), /Only custom/);
  data = clearAppearance(data, { kind: 'body', id: 'f1' });
  assert.equal(data.bodies.f1, undefined);
  data = removeAppearance(data, 'custom-1');
  assert.deepEqual([data.bodies, data.faces, data.custom], [{}, [], []]);
  assert.throws(() => assignAppearance(data, { kind: 'body', id: 'f1' }, 'nope'), /missing/);
  assert.throws(() => addCustomAppearance(data, { name: '', color: '#000000', roughness: 0, metalness: 0, opacity: 1 }), /Name/);
  assert.throws(() => addCustomAppearance(data, { name: 'x', color: 'red', roughness: 0, metalness: 0, opacity: 1 }), /colour/);
  assert.throws(() => addCustomAppearance(data, { name: 'x', color: '#000000', roughness: 0, metalness: 0, opacity: 0 }), /Opacity/);
});

test('appearance data validates and round-trips through the metadata; empty data leaves no trace', () => {
  const data = assignAppearance(emptyAppearance(), { kind: 'body', id: 'f1' }, 'chrome');
  const metadata = withAppearance({ assembly: { version: 1, components: [], owners: [] } }, data);
  assert.deepEqual(appearanceOf(JSON.parse(JSON.stringify(metadata))), data);
  assert.deepEqual(withAppearance(metadata, emptyAppearance()), { assembly: { version: 1, components: [], owners: [] } }, 'removing every appearance removes the key');
  assert.throws(() => validateAppearanceData({ ...data, bodies: { f1: 'missing' } }), /missing/);
  assert.throws(() => validateAppearanceData({ ...data, faces: [{ body: 'f1', index: 0, center: [0, 0, 0], n: 0, appearance: 'chrome' }] }), /invalid/);
  assert.throws(() => validateAppearanceData({ ...data, faces: [{ body: 'f1', index: 0, center: [0, 0, 0], n: 2, appearance: 'chrome' }, { body: 'f1', index: 0, center: [0, 0, 0], n: 2, appearance: 'chrome' }] }), /two appearances/);
  assert.throws(() => validateAppearanceData({ version: 2 }), /version 1/);
  assert.deepEqual(appearanceOf({ appearance: { broken: true } }), emptyAppearance(), 'unreadable data shows the default look');
});
