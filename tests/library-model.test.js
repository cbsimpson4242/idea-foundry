import test from 'node:test';
import assert from 'node:assert/strict';
import { applyComponentAction, createWithBodies } from '../src/component-model.js';
import { applyMove, rotationMatrix } from '../src/move-math.js';
import { captureTarget, commonChain, eligibleComponents, filterResults, isIdentity, moveFromRigid, moveToCenter, ownershipAfterReplace, percent, placementMove, projectsOf, referenceFeature, replaceFeature, updateFeature, verificationText } from '../src/library-model.js';

const solid = (id) => ({ id, volume: 10 });
const bodies = [solid('f1'), solid('f2'), { id: 'f3', fastener: { kind: 'bolt' } }, { id: 'f4', kind: 'mesh' }, { id: 'f5', kind: 'surface' }];

test('a leaf component of plain solids can be captured; parents, hardware, meshes and surfaces cannot', () => {
  let { metadata } = createWithBodies({}, { name: 'Part', bodies: ['f1', 'f2'] }, bodies.map((b) => b.id), 'part');
  ({ metadata } = createWithBodies(metadata, { name: 'Hardware', bodies: ['f3'] }, bodies.map((b) => b.id), 'hw'));
  ({ metadata } = createWithBodies(metadata, { name: 'Scan', bodies: ['f4'] }, bodies.map((b) => b.id), 'scan'));
  ({ metadata } = createWithBodies(metadata, { name: 'Skin', bodies: ['f5'] }, bodies.map((b) => b.id), 'skin'));
  assert.deepEqual(captureTarget(metadata, bodies, { component: 'part' }), { ok: true, component: 'part', name: 'Part', bodies: ['f1', 'f2'] });
  assert.match(captureTarget(metadata, bodies, { component: 'hw' }).reason, /fastener/);
  assert.match(captureTarget(metadata, bodies, { component: 'scan' }).reason, /mesh/);
  assert.match(captureTarget(metadata, bodies, { component: 'skin' }).reason, /surface/);
  assert.match(captureTarget(metadata, bodies, { component: 'root' }).reason, /contains other components/);
  assert.equal(captureTarget(metadata, bodies, { bodies: ['f1'] }).component, 'part', 'selected bodies resolve to their owner');
  assert.match(captureTarget(metadata, bodies, { bodies: ['f1', 'f3'] }).reason, /one component/);
  assert.match(captureTarget(metadata, bodies, {}).reason, /Select a component/);
  assert.deepEqual(eligibleComponents(metadata, bodies).map((c) => c.id), ['part']);
  ({ metadata } = createWithBodies(metadata, { name: 'Child', parent: 'part', bodies: [] }, bodies.map((b) => b.id), 'child'));
  assert.match(captureTarget(metadata, bodies, { component: 'part' }).reason, /contains other components/);
});

test('the root may act as the leaf of a document with no other component', () => {
  assert.equal(captureTarget({}, [solid('f1')], { component: 'root' }).ok, true);
  assert.match(captureTarget({}, [], { component: 'root' }).reason, /no solid bodies/);
  assert.match(captureTarget({}, [{ id: 'f1', kind: 'mesh' }], { component: 'root' }).reason, /mesh/);
});

test('results filter by name, project, type and status, and never by name alone being enough', () => {
  const results = [
    { name: 'Bracket', project: 'A', type: 'library', status: 'duplicate' }, { name: 'bracket b', project: 'B', type: 'library', status: 'similar' },
    { name: 'Hinge', project: 'A', type: 'library', status: 'highlySimilar' },
  ];
  assert.equal(filterResults(results, { name: 'BRACK' }).length, 2);
  assert.deepEqual(filterResults(results, { project: 'A' }).map((r) => r.name), ['Bracket', 'Hinge']);
  assert.deepEqual(filterResults(results, { statuses: ['duplicate'] }).map((r) => r.name), ['Bracket']);
  assert.equal(filterResults(results, { type: 'cloud' }).length, 0);
  assert.deepEqual(projectsOf(results), ['A', 'B']);
  assert.equal(percent(0.91234), '91.2%');
  assert.match(verificationText({ duplicate: true, testedFrames: 3, symmetricDifferenceVolume: 0 }), /verified after 3 candidate orientations/);
  assert.match(verificationText({ duplicate: false, testedFrames: 0, reason: 'Exact volume or area differs.' }), /Not verified as a duplicate: Exact volume or area differs\./);
});

test('a rigid duplicate maps library points onto the query with R (p - from) + to', () => {
  const R = rotationMatrix([0, 0, 90]);
  const move = moveFromRigid({ rotation: R, from: [1, 0, 0], to: [10, 20, 30] });
  const placed = applyMove(move, [2, 0, 0]);
  const expected = [10, 20 + 1, 30];
  placed.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-6, `${placed} vs ${expected}`));
  assert.deepEqual(moveToCenter([1, 2, 3]), { t: [1, 2, 3], r: [0, 0, 0], pivot: [0, 0, 0] });
  assert.equal(isIdentity({ t: [0, 0, 0], r: [0, 0, 0] }), true);
  assert.throws(() => placementMove({ t: ['1', '', '0'], r: ['0', '0', '0'] }), /numbers/);
  assert.deepEqual(placementMove({ t: ['1', '2', '3'], r: ['0', '0', '90'] }), { t: [1, 2, 3], r: [0, 0, 90], pivot: [0, 0, 0] });
});

test('references, replacements and updates build exact import features', () => {
  const entry = { id: 'lib-1', version: 2, name: 'Bracket', geometry: ['A', 'B'] };
  assert.deepEqual(referenceFeature(entry), { type: 'import', name: 'Bracket', geometry: ['A', 'B'], link: { id: 'lib-1', version: 2 } });
  assert.equal(referenceFeature(entry, { t: [1, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }).transform.t[0], 1);
  assert.equal('transform' in referenceFeature(entry, { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }), false, 'an identity placement is not recorded');
  const chain = commonChain([{ link: { id: 'lib-1', version: 1, transforms: [{ t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }] } }, { link: { id: 'lib-1', version: 1, transforms: [{ t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }] } }]);
  assert.equal(chain.transforms.length, 1);
  assert.deepEqual(updateFeature(entry, chain, ['f1'], 'Bracket').transforms, chain.transforms);
  assert.deepEqual(replaceFeature(entry, null, ['f1', 'f2'], 'Bracket').targets, ['f1', 'f2']);
  assert.throws(() => commonChain([{ link: { id: 'a', version: 1 } }, { link: { id: 'b', version: 1 } }]), /different library entries/);
  assert.throws(() => commonChain([{ link: { id: 'a', version: 1, transforms: [] } }, { link: { id: 'a', version: 1, transforms: [{ t: [1, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }] } }]), /placed differently/);
  assert.throws(() => commonChain([{}]), /from the local library/);
});

test('replacing keeps the component, adds extra pieces to it and drops ownership of vanished bodies', () => {
  const all = ['f1', 'f2', 'f3'];
  let { metadata } = createWithBodies({}, { name: 'Part', bodies: ['f1', 'f2'] }, all, 'part');
  const one = ownershipAfterReplace(metadata, 'part', { targets: ['f1', 'f2'], created: ['f1'], acceptedIds: all });
  assert.deepEqual(one.assembly.owners, [{ body: 'f1', component: 'part' }], 'f2 vanished, f1 was reused');
  const more = ownershipAfterReplace(metadata, 'part', { targets: ['f1', 'f2'], created: ['f1', 'f2', 'f9.3'], acceptedIds: all });
  assert.deepEqual(more.assembly.owners.map((o) => o.body), ['f1', 'f2', 'f9.3']);
  assert.equal(more.assembly.components.find((c) => c.id === 'part').name, 'Part');
  metadata = applyComponentAction(metadata, { type: 'rename', component: 'part', name: 'Renamed' }, all);
  assert.equal(ownershipAfterReplace(metadata, 'part', { targets: ['f1'], created: ['f1'], acceptedIds: all }).assembly.components.find((c) => c.id === 'part').name, 'Renamed');
});
