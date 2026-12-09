// Linked parts, the pure rules (src/part-model.js) and what they change elsewhere: the import feature's project link and the file
// version 14, the geometry document, cycles through `uses`, the status of a linked part from the store's list, update planning
// (placement kept, mixed chains refused, a different body count), Break Link, and whether a component can become a part with its
// history (hand-built feature lists).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { validateFeature, describeFeature } from '../src/document.js';
import { parseProject, projectVersionFor, serializeProject, PROJECT_VERSION } from '../src/project.js';
import { commonChain } from '../src/library-model.js';
import {
  breakLink, createdIds, geometrySummary, insertFeature, insertionCycle, insertionMetadata, insertionName, insertionsOf, linkedParts, parseGeometry, partDocument,
  partStatus, planUpdate, replaceWithLink, selfContained, solidPartDocument, usesOf, validateGeometry, validateProjectLink, geometryPlan,
  geometryDocument, geometryText, keepable, matchBodies, matchReport, storedGeometryProblem, withPartLooks,
} from '../src/part-model.js';
import { assemblyOf, createWithBodies } from '../src/component-model.js';

const PART = 'bracketpart0000000001';
const OTHER = 'boltpart000000000002x';
const HOST = 'frameproject0000003xy';
const body = (name, extra = {}) => ({ name, component: { name: '', path: [] }, brep: `BREP:${name}`, volume: 1000, faces: 6, ...extra });
const SHA = 'ab'.repeat(32);
const geometry = (save = 3, bodies = [body('Body1')], project = { id: PART, save, name: 'Bracket' }) => ({
  format: 'idea-foundry-part-geometry', project, version: 2, source: { sha256: SHA }, failed: 0, units: 'mm', bodies,
  summary: { bodies: bodies.length, faces: bodies.length * 6, volume: bodies.length * 1000, bounds: { min: [0, 0, 0], max: [10, 10, 10] } },
  skipped: { meshes: 0, surfaces: 0, fasteners: 0, inspectOnly: 0 },
});
const link = (version = 3, id = PART) => ({ kind: 'project', id, version, name: 'Bracket' });
const importOf = (id, version = 3, rest = {}) => ({ id, type: 'import', name: 'Bracket', geometry: ['BREP:Body1'], link: link(version), bodyNames: ['Body1'], source: { format: 'Linked part' }, ...rest });
const box = (id) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 });

test('a project link is strict: kind, store id, save number and a bounded name; a link without kind stays a library link', () => {
  validateFeature(importOf('f1'));
  validateFeature({ id: 'f1', type: 'import', name: 'Lib', geometry: ['x'], link: { id: 'entry-1', version: 2 } });
  for (const [bad, pattern] of [
    [{ ...link(), id: 'BRACKET' }, /store project id/], [{ ...link(), id: 'short' }, /store project id/], [{ ...link(), id: `${PART}\n` }, /store project id/],
    [{ ...link(), version: 0 }, /save number/], [{ ...link(), version: 1.5 }, /save number/], [{ ...link(), version: '3' }, /save number/],
    [{ ...link(), name: '' }, /name/], [{ ...link(), name: 'x'.repeat(161) }, /name/], [{ ...link(), kind: 'library' }, /store project link/],
    [{ ...link(), transforms: [] }, /unknown fields/],
  ]) {
    assert.throws(() => validateProjectLink(bad), pattern, JSON.stringify(bad));
    assert.throws(() => validateFeature(importOf('f1', 3, { link: bad })), pattern);
  }
  assert.throws(() => validateFeature(importOf('f1', 3, { bodyNames: ['a', 'b'] })), /one name/);
  assert.throws(() => validateFeature(importOf('f1', 3, { bodyNames: [''] })), /one name/);
  assert.equal(describeFeature(importOf('f1')), 'Bracket · Linked part, save 3');
  assert.equal(describeFeature({ id: 'f1', type: 'import', name: 'Lib', geometry: ['x'], link: { id: 'entry-1', version: 2 } }), 'Lib · Local library v2');
});

test('a document with a project link is written as version 14 and an older build refuses it; without one it is written as before', async () => {
  assert.ok(PROJECT_VERSION >= 14, 'later features may raise the newest version; links stay version 14');
  const linked = [importOf('f1')];
  assert.equal(projectVersionFor(linked), 14);
  const text = serializeProject({ name: 'Frame', features: linked });
  assert.equal(JSON.parse(text).version, 14);
  assert.deepEqual(parseProject(text).features, linked);
  // A newer file is refused by an older build: the version after the newest here stands for what version 14 is to a version-13 build.
  assert.throws(() => parseProject(text.replace('"version":14', `"version":${PROJECT_VERSION + 1}`)), new RegExp(`newer Idea Foundry \\(file version ${PROJECT_VERSION + 1}; this one reads up to ${PROJECT_VERSION}\\)`));
  // Body names alone, a library link, plain imports: the versions they always had.
  assert.equal(projectVersionFor([{ id: 'f1', type: 'import', name: 'Lib', geometry: ['x'], link: { id: 'entry-1', version: 2 }, bodyNames: ['A'] }]), 1);
  assert.equal(projectVersionFor(breakLink(linked, insertionsOf(linked)[0])), 1, 'Break Link makes it an ordinary document again');
  // The legacy fixture: a version-13 file without links reopens exactly and is written as version 13 again.
  const legacy = await readFile(fileURLToPath(new URL('./fixtures/pre-linked-parts-v13.foundry.json', import.meta.url)), 'utf8');
  const original = JSON.parse(legacy);
  const project = parseProject(legacy);
  assert.equal(original.version, 13);
  assert.equal(projectVersionFor(project.features, project.metadata), 13);
  const again = JSON.parse(serializeProject({ name: project.name, features: project.features, metadata: project.metadata, timelinePosition: project.timelinePosition }));
  assert.equal(again.version, 13);
  assert.deepEqual(again.document, original.document);
  // And a version-14 fixture with links opens as it was saved.
  const v14 = parseProject(await readFile(fileURLToPath(new URL('./fixtures/linked-parts-v14.foundry.json', import.meta.url)), 'utf8'));
  assert.equal(projectVersionFor(v14.features, v14.metadata), 14);
  assert.deepEqual(usesOf(v14.features), [{ id: PART, save: 2 }]);
});

test('uses: the distinct store projects and saves a feature list links to, sorted; library links and plain imports are not uses', () => {
  const features = [importOf('f1', 3), importOf('f2', 3), importOf('f3', 1, { link: link(1, OTHER) }), { id: 'f4', type: 'import', name: 'Lib', geometry: ['x'], link: { id: 'entry-1', version: 2 } }, box('f5'), importOf('f6', 2)];
  assert.deepEqual(usesOf(features), [{ id: OTHER, save: 1 }, { id: PART, save: 2 }, { id: PART, save: 3 }]);
  assert.deepEqual(usesOf([box('f1')]), []);
  // An updated insertion uses the save of its newest feature only.
  assert.deepEqual(usesOf([importOf('f1', 1), importOf('f2', 4, { targets: ['f1'] })]), [{ id: PART, save: 4 }]);
});

test('the geometry document: format, version, the project and save asked for, the budget, and what was left out', () => {
  const doc = geometry();
  assert.equal(validateGeometry(doc, { id: PART, save: 3 }), doc);
  assert.equal(parseGeometry(JSON.stringify(doc), { id: PART, save: 3 }).project.save, 3);
  assert.throws(() => parseGeometry(JSON.stringify(doc), { id: PART, save: 2 }), /of save 3, not of save 2/);
  assert.throws(() => parseGeometry(JSON.stringify(doc), { id: OTHER, save: 3 }), /another project/);
  assert.throws(() => parseGeometry('{', { id: PART, save: 3 }), /not valid JSON/);
  assert.throws(() => validateGeometry({ ...doc, format: 'idea-foundry-project' }), /not a part/);
  assert.throws(() => validateGeometry({ ...doc, version: 1 }), /format version 1; this app reads version 2/);
  assert.throws(() => validateGeometry({ ...doc, source: undefined }), /what it was built from/);
  assert.throws(() => validateGeometry({ ...doc, source: { sha256: 'xyz' } }), /what it was built from/);
  assert.throws(() => validateGeometry({ ...doc, failed: -1 }), /all of its steps/);
  assert.throws(() => validateGeometry({ ...doc, failed: undefined }), /all of its steps/);
  assert.throws(() => validateGeometry({ ...doc, units: 'in' }), /millimetres/);
  assert.throws(() => validateGeometry({ ...doc, bodies: [] }), /no solid bodies/);
  assert.throws(() => validateGeometry({ ...doc, bodies: [body('A', { brep: '' })] }), /no exact geometry/);
  assert.throws(() => validateGeometry(geometry(3, [body('A', { brep: 'x'.repeat(30e6) }), body('B', { brep: 'x'.repeat(21e6) })])), /over the 50 MB/);
  assert.throws(() => validateGeometry({ ...doc, summary: { ...doc.summary, bodies: 2 } }), /summary/);
  assert.throws(() => validateGeometry({ ...doc, skipped: {} }), /left out/);
  assert.throws(() => validateGeometry(geometry(3, [body('A', { appearance: { id: 'x' } })])), /appearance/);
  assert.equal(geometrySummary({ ...doc, skipped: { meshes: 1, surfaces: 2, fasteners: 0, inspectOnly: 0 } }), '1 solid body · 6 faces · 1,000 mm³ · left out: 1 mesh, 2 surfaces');
});

test('the geometry document is written with format, then project with id and save first (what the store checks); trusted only when whole and of the listed content', () => {
  const doc = geometry(3, [body('A')]);
  const shuffled = { units: doc.units, bodies: doc.bodies, failed: 0, source: doc.source, version: 2, summary: doc.summary, skipped: doc.skipped, project: { name: 'Bracket', save: 3, id: PART }, format: doc.format };
  const text = geometryText(shuffled);
  assert.ok(text.startsWith(`{"format":"idea-foundry-part-geometry","project":{"id":"${PART}","save":3,"name":"Bracket"},"version":2,"source":{"sha256":"${SHA}"},"failed":0,`), text.slice(0, 200));
  assert.deepEqual(JSON.parse(text), doc);
  // Save as Part: the project it was saved as, the sha256 of what was sent.
  const saved = geometryDocument({ ...doc, source: { sha256: null } }, { project: { id: OTHER, save: 1, name: 'Arm' }, sha256: 'cd'.repeat(32) });
  assert.deepEqual([saved.project, saved.source.sha256], [{ id: OTHER, save: 1, name: 'Arm' }, 'cd'.repeat(32)]);
  validateGeometry(saved, { id: OTHER, save: 1 });
  // Kept only when every step of the part was built, from known content; trusted only when the store lists that content for the save.
  assert.equal(keepable(doc), true);
  assert.equal(keepable(geometryDocument(doc, { failed: 2 })), false, 'a build with failed steps is never kept');
  assert.equal(keepable(geometryDocument(doc, { sha256: null })), false);
  assert.equal(storedGeometryProblem(doc, { sha256: SHA }), null);
  assert.match(storedGeometryProblem(geometryDocument(doc, { failed: 1 }), { sha256: SHA }), /1 step of the part failed/);
  assert.match(storedGeometryProblem(doc, { sha256: 'cd'.repeat(32) }), /other content than that save/);
  assert.match(storedGeometryProblem(doc, { sha256: null }), /other content/);
});

test('matching bodies on Get Latest: by name when names are unique on both sides, leftovers and the rest by position, said exactly', () => {
  const names = (list) => ({ names: list, count: list.length });
  // Same order, swapped, renamed, added, removed, duplicate names, names not recorded.
  assert.deepEqual(matchBodies(names(['A', 'B']), ['A', 'B']), { pairs: [[0, 0], [1, 1]], added: [], gone: [], byName: true, positional: [] });
  assert.deepEqual(matchBodies(names(['A', 'B']), ['B', 'A']), { pairs: [[0, 1], [1, 0]], added: [], gone: [], byName: true, positional: [] });
  assert.deepEqual(matchBodies(names(['A', 'B']), ['A', 'C']), { pairs: [[0, 0], [1, 1]], added: [], gone: [], byName: true, positional: [[1, 1]] });
  assert.deepEqual(matchBodies(names(['A', 'B']), ['C', 'B', 'A']), { pairs: [[0, 2], [1, 1]], added: [0], gone: [], byName: true, positional: [] });
  assert.deepEqual(matchBodies(names(['A', 'B', 'C']), ['C', 'A']), { pairs: [[0, 1], [2, 0]], added: [], gone: [1], byName: true, positional: [] });
  assert.deepEqual(matchBodies(names(['A', 'A']), ['A', 'B']), { pairs: [[0, 0], [1, 1]], added: [], gone: [], byName: false, positional: [[1, 1]] });
  assert.deepEqual(matchBodies(names(['A', 'B']), ['B', 'B', 'C']), { pairs: [[0, 0], [1, 1]], added: [2], gone: [], byName: false, positional: [[0, 0]] });
  assert.deepEqual(matchBodies({ names: null, count: 2 }, ['A', 'B']), { pairs: [[0, 0], [1, 1]], added: [], gone: [], byName: false, positional: [[0, 0], [1, 1]] });
  assert.deepEqual(matchBodies({ names: ['A'], count: 2 }, ['A']).gone, [1], 'incomplete names are not names');
});

test('Get Latest with the part\'s bodies in another order keeps each body on the host body of the same name; renamed, new and gone bodies are said', () => {
  const features = hostFeatures();
  const { bodies, metadata } = hostState();
  const [part] = linkedParts(features, { bodies, metadata });
  const swapped = planUpdate(part, geometry(5, [body('B'), body('A')]), { metadata, allIds: bodies.map((b) => b.id) });
  // The first insertion recorded A, B: the update brings A for f2 and B for f2.2, whatever the order in the new save.
  assert.deepEqual(swapped.entries[0].feature.targets, ['f2', 'f2.2']);
  assert.deepEqual(swapped.entries[0].feature.geometry, ['BREP:A', 'BREP:B']);
  assert.deepEqual(swapped.entries[0].feature.bodyNames, ['A', 'B']);
  assert.deepEqual(createdIds({ ...swapped.entries[0].feature, id: 'f7' }), ['f2', 'f2.2']);
  // The second insertion never recorded both names: by position, and the message says so.
  assert.deepEqual(swapped.entries[1].feature.geometry, ['BREP:B', 'BREP:A']);
  assert.equal(matchReport(swapped.entries.slice(0, 1)), '', 'matched by name: nothing to say');
  assert.equal(matchReport(swapped.entries.slice(1)), 'Bodies matched by position, not by name: Body1 → B, body 2 → A; check the features on those bodies.');
  const renamed = planUpdate(part, geometry(5, [body('A'), body('Rib'), body('Gusset')]), { metadata, allIds: bodies.map((b) => b.id) });
  assert.equal(matchReport(renamed.entries.slice(0, 1)), 'Bodies matched by position, not by name: B → Rib; check the features on that body; new in this save: Gusset (added to the component).');
  const fewer = planUpdate(part, geometry(5, [body('B')]), { metadata, allIds: bodies.map((b) => b.id) });
  assert.deepEqual(fewer.entries[0].feature.targets, ['f2.2', 'f2'], 'B stays on f2.2; f2 (A) is removed');
  assert.deepEqual(createdIds({ ...fewer.entries[0].feature, id: 'f7' }), ['f2.2']);
  assert.equal(matchReport(fewer.entries.slice(0, 1)), 'Bodies no longer in the part: A (removed).');
  for (const entry of [...swapped.entries, ...renamed.entries, ...fewer.entries]) validateFeature({ ...entry.feature, id: 'f99' });
  assert.deepEqual(assemblyOf(fewer.metadataFor(['f7', 'f8'])).owners.map((o) => o.body).sort(), ['f2.2', 'f4']);
});

test('looks on Get Latest: the part\'s looks are replaced by the new save\'s, a look or material the host user gave a body since is kept', () => {
  const steel = { id: 'steel-satin', name: 'Steel - Satin', category: 'Metal', color: '#9ea3a8', roughness: 0.36, metalness: 1, opacity: 1 };
  const before = geometry(3, [body('A', { appearance: steel }), body('B', { appearance: steel })]);
  const inserted = insertFeature(before, { metadata: {} });
  assert.deepEqual(inserted.partLooks, [{ appearance: 'steel-satin' }, { appearance: 'steel-satin' }]);
  validateFeature({ ...inserted, id: 'f2' });
  assert.throws(() => validateFeature({ ...inserted, id: 'f2', partLooks: [{ colour: 'x' }] }), /looks a linked part gave/);
  const features = [{ ...inserted, id: 'f2' }];
  const ids = ['f2', 'f2.2'];
  let metadata = insertionMetadata({}, before, { name: 'Bracket', ids, allIds: ids }).metadata;
  assert.deepEqual(metadata.appearance.bodies, { f2: 'steel-satin', 'f2.2': 'steel-satin' });
  // The host user makes f2.2 chrome and gives it a material; then the part's new save makes both bodies glossy black.
  metadata = { ...metadata, appearance: { ...metadata.appearance, bodies: { ...metadata.appearance.bodies, 'f2.2': 'chrome' } }, materials: { version: 1, custom: [], bodies: { 'f2.2': 'aluminum-6061' }, components: {} } };
  const linked = ids.map((id) => ({ id, link: { ...link(3), transforms: [] }, source: { format: 'Linked part', feature: 'f2' } }));
  const [part] = linkedParts(features, { bodies: linked, metadata });
  const black = { id: 'plastic-black-glossy', name: 'Plastic - Glossy (Black)', category: 'Plastic', color: '#111111', roughness: 0.2, metalness: 0, opacity: 1 };
  const plan = planUpdate(part, geometry(4, [body('A', { appearance: black }), body('B', { appearance: black })]), { metadata, allIds: ids });
  const after = plan.metadataFor(['f3']);
  assert.equal(after.appearance.bodies.f2, 'custom-1', 'the part\'s look is replaced (a custom look of the part, added to the host)');
  assert.equal(after.appearance.custom[0].color, '#111111');
  assert.equal(after.appearance.bodies['f2.2'], 'chrome', 'the host user\'s look is kept');
  assert.equal(after.materials.bodies['f2.2'], 'aluminum-6061', 'the host user\'s material is kept');
  // A new save without a look removes the part's old look, never the host user's.
  const plain = planUpdate(part, geometry(4, [body('A'), body('B')]), { metadata, allIds: ids }).metadataFor(['f3']);
  assert.equal(plain.appearance.bodies.f2, undefined);
  assert.equal(plain.appearance.bodies['f2.2'], 'chrome');
  // A document from before looks were recorded: the part's looks win, as before.
  const legacy = withPartLooks(metadata, [body('B', { appearance: steel })], ['f2.2']);
  assert.equal(legacy.appearance.bodies['f2.2'], 'steel-satin');
});

test('what a document gives as its geometry: plain solids with name, component, look and material; the rest is counted', () => {
  let metadata = createWithBodies({}, { name: 'Arm', bodies: ['f2'] }, ['f1', 'f2', 'f3', 'f4', 'f5']).metadata;
  metadata = { ...metadata, appearance: { version: 1, custom: [{ id: 'custom-1', name: 'Teal', category: 'Plastic', color: '#00aa99', roughness: 0.3, metalness: 0, opacity: 1 }], bodies: { f1: 'custom-1' }, components: {}, faces: [] },
    materials: { version: 1, custom: [], bodies: { f2: 'aluminum-6061' }, components: {} } };
  const bodies = [{ id: 'f1', name: 'Plate' }, { id: 'f2' }, { id: 'f3', kind: 'mesh' }, { id: 'f4', fastener: { kind: 'bolt' } }, { id: 'f5', kind: 'surface' }, { id: 'f6', inspectOnly: true }];
  const plan = geometryPlan(metadata, bodies);
  assert.deepEqual(plan.skipped, { meshes: 1, surfaces: 1, fasteners: 1, inspectOnly: 1 });
  assert.deepEqual(plan.bodies.map((item) => [item.id, item.name, item.component.name]), [['f1', 'Plate', ''], ['f2', 'Body2', 'Arm']]);
  assert.equal(plan.bodies[0].appearance.color, '#00aa99');
  assert.equal(plan.bodies[1].material.id, 'aluminum-6061');
  // Inserted into a host: the custom appearance is added once (and reused by a second insertion), the library material by its id.
  const doc = geometry(3, plan.bodies.map((item) => body(item.name, { appearance: item.appearance, material: item.material })));
  const first = insertionMetadata({}, doc, { name: 'Bracket', ids: ['f7', 'f7.2'], allIds: ['f7', 'f7.2'] });
  const second = insertionMetadata(first.metadata, doc, { name: insertionName(first.metadata, 'Bracket'), ids: ['f8', 'f8.2'], allIds: ['f7', 'f7.2', 'f8', 'f8.2'] });
  assert.deepEqual(assemblyOf(second.metadata).components.map((c) => c.name), ['Root', 'Bracket', 'Bracket (2)']);
  assert.equal(second.metadata.appearance.custom.length, 1, 'the same custom appearance is reused');
  assert.deepEqual(second.metadata.appearance.bodies, { f7: 'custom-1', f8: 'custom-1' });
  assert.deepEqual(second.metadata.materials.bodies, { 'f7.2': 'aluminum-6061', 'f8.2': 'aluminum-6061' });
  assert.equal(insertionName(second.metadata, 'Bracket'), 'Bracket (3)');
});

test('the insert feature carries the solids, the link to the save, the body names; created ids follow the import rule', () => {
  const doc = geometry(4, [body('Plate'), body('Rib')]);
  const feature = insertFeature(doc);
  assert.deepEqual(feature.link, { kind: 'project', id: PART, version: 4, name: 'Bracket' });
  assert.deepEqual(feature.geometry, ['BREP:Plate', 'BREP:Rib']);
  assert.deepEqual(feature.bodyNames, ['Plate', 'Rib']);
  validateFeature({ ...feature, id: 'f9' });
  assert.deepEqual(createdIds({ ...feature, id: 'f9' }), ['f9', 'f9.2']);
  assert.deepEqual(createdIds({ ...feature, id: 'f9', targets: ['f1'] }), ['f1', 'f9.2']);
});

test('cycles: a project into itself, and a loop through uses (A uses B uses A), named; an unbound host cannot loop', () => {
  const names = { [HOST]: 'Frame', [PART]: 'Bracket', [OTHER]: 'Bolt' };
  const projects = [{ id: HOST, name: 'Frame', uses: [] }, { id: PART, name: 'Bracket', uses: [{ id: OTHER, save: 1 }] }, { id: OTHER, name: 'Bolt', uses: [{ id: HOST, save: 2 }] }];
  assert.deepEqual(insertionCycle({ host: HOST, part: HOST, projects, names }), ['Frame', 'Frame']);
  assert.deepEqual(insertionCycle({ host: HOST, part: PART, projects, names }), ['Frame', 'Bracket', 'Bolt', 'Frame']);
  assert.deepEqual(insertionCycle({ host: HOST, part: OTHER, projects, names }), ['Frame', 'Bolt', 'Frame']);
  assert.equal(insertionCycle({ host: null, part: PART, projects, names }), null);
  const clean = projects.map((item) => (item.id === OTHER ? { ...item, uses: [] } : item));
  assert.equal(insertionCycle({ host: HOST, part: PART, projects: clean, names }), null);
  // The open document's own links count instead of its latest save: Bolt in a Frame that links to Bracket, which uses Bolt: no loop.
  assert.equal(insertionCycle({ host: OTHER, part: HOST, projects: clean, ownUses: [], names }), null);
  assert.deepEqual(insertionCycle({ host: PART, part: HOST, projects: clean.map((item) => (item.id === HOST ? { ...item, uses: [{ id: OTHER, save: 1 }] } : item)), ownUses: [{ id: OTHER, save: 1 }], names }), null);
  assert.deepEqual(insertionCycle({ host: OTHER, part: PART, projects: clean, ownUses: [], names }), ['Bolt', 'Bracket', 'Bolt']);
  // Use Save…: the save being used is checked with its own uses, not the latest save's.
  assert.equal(insertionCycle({ host: HOST, part: OTHER, projects: clean, names }), null, 'Bolt\'s latest save uses nothing');
  assert.deepEqual(insertionCycle({ host: HOST, part: OTHER, projects: clean, partUses: [{ id: HOST, save: 1 }], names }), ['Frame', 'Bolt', 'Frame'], 'an older save of Bolt used Frame');
  // Open tabs' links not saved yet count too: Bolt's tab inserted Frame and is not saved; inserting Bolt into Frame loops.
  assert.deepEqual(insertionCycle({ host: HOST, part: OTHER, projects: clean, openUses: new Map([[OTHER, [{ id: HOST, save: 1 }]]]), names }), ['Frame', 'Bolt', 'Frame']);
  // A save the store recovered at start-up: what it uses is not known, so it may use anything; the chain to it is named.
  const unknown = insertionCycle({ host: HOST, part: PART, projects: clean.map((item) => (item.id === OTHER ? { ...item, uses: null } : item)), names });
  assert.deepEqual([...unknown], ['Frame', 'Bracket', 'Bolt']);
  assert.equal(unknown.unknown, 'Bolt');
  assert.equal(insertionCycle({ host: HOST, part: OTHER, projects: clean, partUses: null, names }).unknown, 'Bolt');
  assert.equal(insertionCycle({ host: null, part: OTHER, projects: clean, partUses: null, names }), null, 'a document not in the store cannot loop');
});

test('the status of a linked part from the store: up to date, behind (which save), deleted, unreachable, not in this store, no store', () => {
  const store = { available: true, reachable: true, projects: [{ id: PART, name: 'Bracket', save: 5 }], deleted: [{ id: OTHER, name: 'Bolt', save: 2 }] };
  assert.deepEqual(partStatus(link(5), store), { state: 'current', latest: 5, text: 'Uses save 5 · up to date' });
  assert.deepEqual(partStatus(link(3), store), { state: 'behind', latest: 5, text: 'Uses save 3; save 5 is available' });
  assert.equal(partStatus(link(1, OTHER), store).state, 'deleted');
  assert.match(partStatus(link(1, OTHER), store).text, /"Bolt" was deleted in the store; this copy keeps working but cannot be updated unless it is restored/);
  assert.equal(partStatus(link(1, HOST), store).state, 'missing');
  assert.equal(partStatus(link(3), { ...store, reachable: false }).state, 'unreachable');
  assert.match(partStatus(link(3), { available: false }).text, /the project store is not available/);
});

// A host with two insertions of Bracket save 3: the first placed by a Move, the second updated once already (to save 3).
const hostFeatures = () => [
  box('f1'),
  importOf('f2', 3, { geometry: ['BREP:A', 'BREP:B'], bodyNames: ['A', 'B'] }),
  { id: 'f3', type: 'move', bodies: ['f2', 'f2.2'], t: [40, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] },
  importOf('f4', 2, { geometry: ['BREP:A', 'BREP:B'], transform: { t: [0, 60, 0], r: [0, 0, 90], pivot: [0, 0, 0] } }),
  importOf('f5', 3, { geometry: ['BREP:A', 'BREP:B'], targets: ['f4', 'f4.2'], transforms: [{ t: [0, 60, 0], r: [0, 0, 90], pivot: [0, 0, 0] }] }),
  { id: 'f6', type: 'extrude', body: 'f4', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [5, 65, 10], distance: 5, operation: 'new' },
];
const linkedBody = (id, feature, transforms = []) => ({ id, link: { ...link(3), transforms }, source: { format: 'Linked part', feature } });
const hostState = () => {
  const bodies = [{ id: 'f1' }, linkedBody('f2', 'f2', [{ t: [40, 0, 0] }]), linkedBody('f2.2', 'f2', [{ t: [40, 0, 0] }]), linkedBody('f4', 'f5'), linkedBody('f4.2', 'f5'), { id: 'f6' }];
  let metadata = createWithBodies({}, { name: 'Bracket', bodies: ['f2', 'f2.2'] }, bodies.map((b) => b.id)).metadata;
  metadata = createWithBodies(metadata, { name: 'Bracket (2)', bodies: ['f4', 'f4.2'] }, bodies.map((b) => b.id)).metadata;
  return { bodies, metadata };
};

test('insertions of a document: one chain per insertion, updates follow their bodies, each with what can be done now', () => {
  const features = hostFeatures();
  const insertions = insertionsOf(features);
  assert.deepEqual(insertions.map((item) => [item.first, item.last, item.chain, item.version, item.bodies]), [['f2', 'f2', ['f2'], 3, ['f2', 'f2.2']], ['f4', 'f5', ['f4', 'f5'], 3, ['f4', 'f4.2']]]);
  const { bodies, metadata } = hostState();
  const parts = linkedParts(features, { bodies, metadata });
  assert.equal(parts.length, 1);
  assert.deepEqual(parts[0].versions, [3]);
  assert.deepEqual(parts[0].insertions.map((item) => [item.state.ok, item.state.componentName, item.state.placement]), [[true, 'Bracket', []], [true, 'Bracket (2)', [{ t: [0, 60, 0], r: [0, 0, 90], pivot: [0, 0, 0] }]]]);
  // Behind the timeline marker, or suppressed: not now.
  assert.match(linkedParts(features, { bodies, metadata, position: 3 }).at(0).insertions[1].state.reason, /after the timeline marker/);
});

test('update planning: each insertion right after its chain, its placement kept; mixed or modified insertions refused, the rest updated', () => {
  const features = hostFeatures();
  const { bodies, metadata } = hostState();
  const [part] = linkedParts(features, { bodies, metadata });
  const doc = geometry(5, [body('A'), body('B')]);
  const plan = planUpdate(part, doc, { metadata, allIds: bodies.map((b) => b.id) });
  assert.deepEqual(plan.refused, []);
  assert.deepEqual(plan.entries.map((entry) => entry.after), ['f2', 'f5']);
  assert.deepEqual(plan.entries[0].feature.targets, ['f2', 'f2.2']);
  assert.equal(plan.entries[0].feature.transforms, undefined, 'placed by a later Move: the update itself is at the origin, the Move follows it');
  assert.deepEqual(plan.entries[1].feature.transforms, [{ t: [0, 60, 0], r: [0, 0, 90], pivot: [0, 0, 0] }], 'the rigid placement the chain was inserted with');
  assert.deepEqual(plan.entries[1].feature.link, { kind: 'project', id: PART, version: 5, name: 'Bracket' });
  for (const entry of plan.entries) validateFeature({ ...entry.feature, id: 'f99' });
  assert.deepEqual(plan.metadataFor(['f7', 'f8']), metadata, 'same bodies, same owners');

  // A body moved on its own (placed differently) or modified by a boolean (no longer from the part): that insertion is refused.
  const moved = bodies.map((b) => (b.id === 'f2.2' ? linkedBody('f2.2', 'f2', [{ t: [41, 0, 0] }]) : b));
  const modified = bodies.map((b) => (b.id === 'f4' ? { id: 'f4' } : b));
  for (const [list, pattern, index] of [[moved, /placed differently/, 0], [modified, /changed after it was inserted/, 1]]) {
    const [p] = linkedParts(features, { bodies: list, metadata });
    const result = planUpdate(p, doc, { metadata, allIds: list.map((b) => b.id) });
    assert.equal(result.entries.length, 1, 'the other insertion is still updated');
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].insertion, p.insertions[index]);
    assert.match(result.refused[0].reason, pattern);
  }
  // A body that no longer exists (deleted or joined away): refused, never guessed.
  const [gone] = linkedParts(features, { bodies: bodies.filter((b) => b.id !== 'f4.2'), metadata });
  assert.match(gone.insertions[1].state.reason, /1 of 2 no longer exist/);

  // A different body count: by order; a third new body joins the component, a missing one loses its ownership row.
  const three = planUpdate(part, geometry(5, [body('A'), body('B'), body('C')]), { metadata, allIds: bodies.map((b) => b.id) });
  assert.deepEqual(three.counts, { before: 2, after: 3 });
  const more = three.metadataFor(['f7', 'f8']);
  assert.deepEqual(assemblyOf(more).owners.filter((o) => o.body.endsWith('.3')).map((o) => [o.body, assemblyOf(more).components.find((c) => c.id === o.component).name]), [['f7.3', 'Bracket'], ['f8.3', 'Bracket (2)']]);
  const one = planUpdate(part, geometry(5, [body('A')]), { metadata, allIds: bodies.map((b) => b.id) });
  const fewer = one.metadataFor(['f7', 'f8']);
  assert.deepEqual(assemblyOf(fewer).owners.map((o) => o.body).sort(), ['f2', 'f4']);
});

test('Break Link removes the link from every feature of that insertion only; the solids stay', () => {
  const features = hostFeatures().map((feature) => (feature.id === 'f5' ? { ...feature, partLooks: [{}, { appearance: 'chrome' }] } : feature));
  const [, second] = insertionsOf(features);
  const broken = breakLink(features, second);
  assert.equal(broken[4].partLooks, undefined, 'what the part gave its bodies means nothing without the link');
  assert.equal(broken[3].link, undefined);
  assert.equal(broken[4].link, undefined);
  assert.deepEqual(broken[4].geometry, features[4].geometry);
  assert.deepEqual(broken[4].targets, ['f4', 'f4.2']);
  assert.deepEqual(broken[1], features[1], 'the other insertion keeps its link');
  for (const feature of broken) validateFeature(feature);
  assert.deepEqual(usesOf(broken), [{ id: PART, save: 3 }]);
});

// Components for the self-contained analysis: Bracket owns f1 (and f2 joined into it); Plate owns f3.
const parts = (features, owners, ids) => {
  let metadata = {};
  for (const [name, bodies] of Object.entries(owners)) metadata = createWithBodies(metadata, { name, bodies }, ids).metadata;
  const component = (name) => assemblyOf(metadata).components.find((c) => c.name === name).id;
  return { metadata, component };
};
test('self-contained: a clean component keeps its history; the closure is exactly what makes and edits its bodies', () => {
  const features = [box('f1'), box('f2'), { id: 'f3', type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false }, box('f4'), { id: 'f5', type: 'round', body: 'f1', edges: [], radius: 1 }];
  const bodies = [{ id: 'f1' }, { id: 'f4' }];
  const { metadata, component } = parts(features, { Bracket: ['f1'], Plate: ['f4'] }, bodies.map((b) => b.id));
  const result = selfContained({ features, metadata, bodies, component: component('Bracket') });
  assert.deepEqual(result.reasons, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.features, ['f1', 'f2', 'f3', 'f5']);
  const doc = partDocument({ features, metadata, bodies, component: component('Bracket'), plan: result });
  assert.deepEqual(doc.features.map((f) => f.id), ['f1', 'f2', 'f3', 'f5']);
  assert.equal(doc.timelinePosition, 4);
});

test('not self-contained: a cut by another component\'s body, a sketch projected from a neighbour, a feature making bodies in two components', () => {
  const cut = [box('f1'), box('f2'), { id: 'f3', type: 'combine', target: 'f1', tools: ['f2'], operation: 'cut', keep: true }];
  const a = parts(cut, { Bracket: ['f1'], Plate: ['f2'] }, ['f1', 'f2']);
  const first = selfContained({ features: cut, metadata: a.metadata, bodies: [{ id: 'f1' }, { id: 'f2' }], component: a.component('Bracket'), featureName: (id) => ({ f2: 'Box2', f3: 'Combine1' })[id] ?? id });
  assert.equal(first.ok, false);
  assert.match(first.reasons[0].text, /depends on geometry outside Bracket: Box2 \(uses Plate\), Combine1 \(uses Plate\)/);
  assert.deepEqual(first.reasons[0].names, ['Box2', 'Combine1']);

  const projected = [box('f1'), box('f2'), { id: 'f3', type: 'sketch', projections: [{ id: 'j1', source: { kind: 'edge', body: 'f1' } }] }, { id: 'f4', type: 'profile-extrude', sketch: 'f3', operation: 'new' }];
  const b = parts(projected, { Base: ['f1'], Arm: ['f4'] }, ['f1', 'f2', 'f4']);
  const second = selfContained({ features: projected, metadata: b.metadata, bodies: [{ id: 'f1' }, { id: 'f2' }, { id: 'f4' }], component: b.component('Arm') });
  assert.equal(second.ok, false);
  assert.match(second.reasons[0].text, /outside Arm: f1 \(uses Base\)/);

  const shared = [{ id: 'f1', type: 'profile-extrude', sketch: 'f0', operation: 'new' }];
  const c = parts(shared, { Left: ['f1'], Right: ['f1.2'] }, ['f1', 'f1.2']);
  const third = selfContained({ features: shared, metadata: c.metadata, bodies: [{ id: 'f1' }, { id: 'f1.2' }], component: c.component('Left') });
  assert.equal(third.ok, false);
  assert.match(third.reasons[0].text, /f1 \(uses Right\)/);
});

test('not self-contained: a nested component, joints, a body that is not a plain solid; parameters: user ones come along, outside model ones do not', () => {
  const features = [box('f1'), box('f2')];
  let { metadata } = createWithBodies({}, { name: 'Outer', bodies: ['f1'] }, ['f1', 'f2']);
  const outer = assemblyOf(metadata).components.find((c) => c.name === 'Outer').id;
  metadata = createWithBodies(metadata, { name: 'Inner', parent: outer, bodies: ['f2'] }, ['f1', 'f2']).metadata;
  const nested = selfContained({ features, metadata, bodies: [{ id: 'f1' }, { id: 'f2' }], component: outer });
  assert.equal(nested.ok, false);
  assert.match(nested.reasons[0].text, /contains other components/);
  assert.deepEqual(nested.reasons[0].names, ['Inner']);

  const jointed = [box('f1'), { id: 'f2', type: 'joint', bodies: ['f1'] }];
  const j = parts(jointed, { Arm: ['f1'] }, ['f1']);
  assert.match(selfContained({ features: jointed, metadata: j.metadata, bodies: [{ id: 'f1' }], component: j.component('Arm') }).reasons[0].text, /Joints/);
  const mesh = parts([box('f1')], { Scan: ['f1'] }, ['f1']);
  assert.match(selfContained({ features: [box('f1')], metadata: mesh.metadata, bodies: [{ id: 'f1', kind: 'mesh' }], component: mesh.component('Scan') }).reasons[0].text, /not plain solids/);

  // Parameters: `width` (a user parameter using `base`) comes along; d4 (an input of f2, outside) cannot.
  const user = [{ name: 'base', unit: 'mm', expression: '10 mm' }, { name: 'width', unit: 'mm', expression: 'base * 2' }, { name: 'other', unit: 'mm', expression: '1 mm' }];
  const withWidth = [{ ...box('f1'), expressions: { length: 'width' } }, box('f2')];
  const p = parts(withWidth, { Arm: ['f1'], Plate: ['f2'] }, ['f1', 'f2']);
  const ok = selfContained({ features: withWidth, metadata: { ...p.metadata, parameters: { user } }, bodies: [{ id: 'f1' }, { id: 'f2' }], component: p.component('Arm') });
  assert.equal(ok.ok, true, JSON.stringify(ok.reasons));
  assert.deepEqual(ok.userParameters.sort(), ['base', 'width']);
  const doc = partDocument({ features: withWidth, metadata: { ...p.metadata, parameters: { user } }, bodies: [{ id: 'f1' }, { id: 'f2' }], component: p.component('Arm'), plan: ok });
  assert.deepEqual(doc.metadata.parameters.user.map((item) => item.name), ['base', 'width']);
  assert.ok(doc.metadata.parameters.names.f1, 'the model parameter names of its inputs are kept');
  assert.equal(doc.metadata.parameters.names.f2, undefined);
  const outside = [{ ...box('f1'), expressions: { length: 'd4' } }, box('f2')];
  const q = parts(outside, { Arm: ['f1'], Plate: ['f2'] }, ['f1', 'f2']);
  const refused = selfContained({ features: outside, metadata: q.metadata, bodies: [{ id: 'f1' }, { id: 'f2' }], component: q.component('Arm') });
  assert.equal(refused.ok, false);
  assert.match(refused.reasons[0].text, /parameters of features outside it/);
  assert.deepEqual(refused.reasons[0].names, ['d4 (f2)']);
});

test('the solid-only part and the link that replaces the component', () => {
  const doc = solidPartDocument({ name: 'Arm', geometry: ['BREP:1', 'BREP:2'], looks: [body('Arm 1'), body('Arm 2')] });
  assert.deepEqual(doc.features.map((f) => [f.id, f.type, f.link, f.bodyNames]), [['f1', 'import', undefined, ['Arm 1', 'Arm 2']]]);
  for (const feature of doc.features) validateFeature(feature);
  assert.equal(projectVersionFor(doc.features, doc.metadata), 1);
  const replace = replaceWithLink({ doc: geometry(1, [body('Arm 1'), body('Arm 2')], { id: PART, save: 1, name: 'Arm' }), component: { bodies: ['f3', 'f5'] }, name: 'Arm', metadata: { appearance: { version: 1, custom: [], bodies: { f5: 'steel-satin' }, components: {}, faces: [] } } });
  assert.deepEqual(replace.targets, ['f3', 'f5']);
  assert.deepEqual(replace.partLooks, [{}, { appearance: 'steel-satin' }], 'the looks the bodies have now are the part\'s from here on');
  assert.deepEqual(replace.link, { kind: 'project', id: PART, version: 1, name: 'Arm' });
  assert.equal(replace.transforms, undefined);
  validateFeature({ ...replace, id: 'f9' });
});

test('the library keeps its own rule: commonChain without a kind accepts only library links', () => {
  assert.throws(() => commonChain([{ id: 'a', link: { kind: 'project', id: PART, version: 1 } }]), /local library/);
  assert.deepEqual(commonChain([{ id: 'a', link: { id: 'entry', version: 2 } }]), { id: 'entry', version: 2, transforms: [] });
  assert.throws(() => commonChain([{ id: 'a', link: { id: 'entry', version: 2 } }], { kind: 'project' }), /no longer comes from the part/);
});
