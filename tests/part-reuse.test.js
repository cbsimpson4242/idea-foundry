// Linked-part reuse, the pure rules (src/part-reuse.js and the placements in src/part-model.js; docs/INSTANCES.md, A3): which
// insertion a save is placed again from and why not, the placement that undoes everything that carried it, what an insertion's
// placements are, and how Get Latest plans an update of a shared definition (rewritten instance steps, refusals, components, looks).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDENTITY, applyTransform, compose, moveOf, transformOfMove } from '../src/joint-math.js';
import { insertionsOf, linkedParts, planUpdate } from '../src/part-model.js';
import { ownCopyText, poseOf, reuseMetadata, reusePlacement, reusePlan, reuseStep, solidOrder } from '../src/part-reuse.js';
import { assemblyOf } from '../src/component-model.js';
import { componentForBody } from '../src/components.js';
import { appearanceOf, assignAppearance, withAppearance } from '../src/appearance.js';

const PART = 'bracketpart0000000001';
const SHA = 'ab'.repeat(32);
const STEEL = { id: 'steel-satin', name: 'Steel - Satin', category: 'Metal', color: '#9ea3a8', roughness: 0.36, metalness: 1, opacity: 1 };
const part = (name, extra = {}) => ({ name, component: { name: '', path: [] }, brep: `BREP:${name}`, volume: 1000, faces: 6, ...extra });
const geometry = (save = 3, bodies = [part('Plate', { appearance: STEEL }), part('Pin', { volume: 150, faces: 3 })]) => ({
  format: 'idea-foundry-part-geometry', project: { id: PART, save, name: 'Bracket' }, version: 2, source: { sha256: SHA }, failed: 0, units: 'mm', bodies,
  summary: { bodies: bodies.length, faces: 9, volume: 1150, bounds: { min: [0, 0, 0], max: [10, 10, 10] } }, skipped: { meshes: 0, surfaces: 0, fasteners: 0, inspectOnly: 0 },
});
const importOf = (id, doc = geometry(), rest = {}) => ({ id, type: 'import', name: 'Bracket', geometry: doc.bodies.map((body) => body.brep), link: { kind: 'project', id: PART, version: doc.project.save, name: 'Bracket' }, bodyNames: doc.bodies.map((body) => body.name), source: { format: 'Linked part' }, ...rest });
const ROOT = { id: 'root', name: 'Root', parent: null, hidden: false, color: null };
const metadata = (owners = { c1: ['f1', 'f1.2'] }, names = { c1: 'Bracket' }) => ({
  assembly: { version: 1, components: [ROOT, ...Object.keys(owners).map((id) => ({ id, name: names[id] ?? id, parent: 'root', hidden: false, color: null }))], owners: Object.entries(owners).flatMap(([component, bodies]) => bodies.map((body) => ({ body, component }))) },
});
// A model as the kernel reports it: bodies with the link of the step that made them, exact volumes, face counts; poses.
function mesh(bodies, { poses = {}, volumes = {}, instances = null } = {}) {
  const doc = geometry();
  return {
    bodies: bodies.map(([id, step, index]) => ({ id, name: doc.bodies[index].name, volume: volumes[id] ?? doc.bodies[index].volume, source: { format: 'Linked part', feature: step }, link: { kind: 'project', id: PART, version: 3, name: 'Bracket', transforms: [] } })),
    faces: bodies.map(([id, , index]) => ({ body: id, index: 0, faceCount: doc.bodies[index].faces, center: [0, 0, 0] })),
    ...(Object.keys(poses).length ? { assembly: { joints: [], origins: [], poses } } : {}),
    ...(instances ? { instances } : {}),
  };
}
const state = (features, model, meta = metadata()) => ({ features, mesh: model, metadata: meta, timelinePosition: features.length });
const near = (a, b, label) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= 1e-9, `${label}[${i}]: ${value} vs ${b[i]}`));

test('the placement undoes the import transforms and the pose: a point of the part lands on itself', () => {
  const transforms = [{ t: [5, 0, 0], r: [0, 0, 90], pivot: [1, 2, 3] }, { t: [0, 0, 7], r: [10, 0, 0], pivot: [0, 0, 0] }];
  const pose = transformOfMove({ t: [40, 10, 3], r: [0, 25, 30], pivot: [15, 10, 0] });
  const place = transformOfMove(reusePlacement(transforms, pose));
  const carried = transforms.reduce((motion, move) => compose(transformOfMove(move), motion), IDENTITY);
  for (const point of [[0, 0, 0], [30, 20, 5], [-4, 7, 12]]) near(applyTransform(place, applyTransform(pose, applyTransform(carried, point))), point, `point ${point}`);
  assert.deepEqual(reusePlacement([], IDENTITY), { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  assert.deepEqual(poseOf({ assembly: { poses: { f1: { t: [1, 2, 3], r: [0, 0, 0], pivot: [0, 0, 0] } } } }, 'f1').t, [1, 2, 3]);
  assert.equal(poseOf({}, 'f1'), IDENTITY);
});

test('solidOrder: the same strings with the same names in any order; anything else is null', () => {
  const doc = geometry();
  assert.deepEqual(solidOrder(importOf('f1'), doc), [0, 1]);
  assert.deepEqual(solidOrder(importOf('f1', geometry(3, [doc.bodies[1], doc.bodies[0]])), doc), [1, 0]);
  assert.equal(solidOrder(importOf('f1', geometry(3, [doc.bodies[0]])), doc), null, 'fewer bodies');
  assert.equal(solidOrder(importOf('f1', doc, { bodyNames: ['Plate', 'Peg'] }), doc), null, 'another name');
  assert.equal(solidOrder(importOf('f1', doc, { geometry: ['BREP:Plate', 'BREP:Other'] }), doc), null, 'other content');
  const legacy = importOf('f1'); delete legacy.bodyNames;
  assert.equal(solidOrder(legacy, doc), null, 'a legacy insertion without body names');
});

test('reusePlan: the first insertion of the same save that is still as inserted, with the instance step and its component', () => {
  const features = [importOf('f1'), { id: 'f2', type: 'move', bodies: ['f1', 'f1.2'], t: [40, 0, 0], r: [0, 0, 30], pivot: [0, 0, 0] }];
  const pose = { t: [40, 0, 0], r: [0, 0, 30], pivot: [0, 0, 0] };
  const model = mesh([['f1', 'f1', 0], ['f1.2', 'f1', 1]], { poses: { f1: pose, 'f1.2': pose } });
  const found = reusePlan(state(features, model), geometry());
  assert.equal(found.reason, null);
  assert.deepEqual([found.plan.bodies, found.plan.component, found.plan.componentName], [['f1', 'f1.2'], 'c1', 'Bracket']);
  const step = reuseStep(found.plan);
  assert.deepEqual(Object.keys(step), ['type', 'of', 'bodies', 'transform']);
  assert.equal(step.type, 'instance');
  // The step's transform is the inverse of the pose.
  near(applyTransform(compose(transformOfMove(step.transform), transformOfMove(pose)), [3, 4, 5]), [3, 4, 5], 'round trip');
  // Its component: a new one named as Insert Part names it, holding the instance bodies, with the part's looks.
  const made = reuseMetadata(metadata(), geometry(), { id: 'f3', plan: found.plan, name: 'Bracket (2)', allIds: ['f1', 'f1.2'] });
  const assembly = assemblyOf(made.metadata);
  assert.equal(componentForBody(assembly, 'f3:f1').id, made.component);
  assert.equal(componentForBody(assembly, 'f3:f1.2').name, 'Bracket (2)');
  assert.equal(appearanceOf(made.metadata).bodies['f3:f1'], 'steel-satin');
  assert.equal(appearanceOf(made.metadata).bodies['f3:f1.2'], undefined);
});

test('reusePlan says why not: changed in this document, moved apart, another save, after the marker, redefined; and none when absent', () => {
  const features = [importOf('f1')];
  const model = (options) => mesh([['f1', 'f1', 0], ['f1.2', 'f1', 1]], options);
  assert.match(reusePlan(state(features, model({ volumes: { f1: 990 } })), geometry()).reason, /^Bracket: body Plate was changed in this project after it was inserted$/);
  const turned = { t: [0, 0, 0], r: [0, 0, 5], pivot: [0, 0, 0] };
  assert.match(reusePlan(state(features, model({ poses: { f1: turned } })), geometry()).reason, /moved apart/);
  assert.deepEqual(reusePlan(state(features, model()), geometry(4)), { plan: null, reason: null, saves: [3] });
  assert.deepEqual(reusePlan(state([], { bodies: [] }), geometry()), { plan: null, reason: null });
  assert.match(reusePlan({ ...state(features, model()), timelinePosition: 0 }, geometry()).reason, /after the timeline marker/);
  // Two insertions of the save: the first that can be reused.
  const two = [importOf('f1'), importOf('f2')];
  const both = mesh([['f1', 'f1', 0], ['f1.2', 'f1', 1], ['f2', 'f2', 0], ['f2.2', 'f2', 1]], { volumes: { f1: 1 } });
  const found = reusePlan(state(two, both, metadata({ c1: ['f1', 'f1.2'], c2: ['f2', 'f2.2'] }, { c1: 'Bracket', c2: 'Bracket (2)' })), geometry());
  assert.deepEqual(found.plan.bodies, ['f2', 'f2.2']);
  // A placement made the definition: the insertion no longer leads its placements.
  const redefined = [importOf('f1'), { id: 'f2', type: 'instance', of: 'c1', bodies: ['f1', 'f1.2'], transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } }, { id: 'f3', type: 'instance-definition', bodies: ['f2:f1'] }];
  assert.match(reusePlan(state(redefined, model()), geometry()).reason, /f2\) was made the definition \(Make Definition\)/);
  assert.match(ownCopyText({ reason: 'Bracket: x' }), /^its own copy of the solids \(the existing insertion is not placed again: Bracket: x\)$/);
  assert.equal(ownCopyText({ saves: [2, 3] }), 'its own copy of the solids (this project uses saves 2, 3 of it)');
  assert.equal(ownCopyText({ plan: null, reason: null }), '');
});

test('insertionsOf: the instance steps and Components patterns that place an insertion again, also after an update', () => {
  const place = (id, bodies) => ({ id, type: 'instance', of: 'c1', bodies, transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } });
  const features = [
    importOf('f1'), importOf('f5', geometry(4), { targets: ['f1', 'f1.2'] }), place('f2', ['f1', 'f1.2']), place('f3', ['f1']),
    { id: 'f4', type: 'pattern', objectType: 'components', objects: ['c1'], bodies: ['f1', 'f1.2'] }, place('f6', ['f1', 'x9']), importOf('f7'), place('f8', ['f1', 'f7']),
  ];
  const [first, second] = insertionsOf(features);
  assert.deepEqual(first.chain, ['f1', 'f5']);
  assert.deepEqual(first.placements.map((item) => [item.step, item.kind, item.bodies]), [['f2', 'instance', ['f1', 'f1.2']], ['f3', 'instance', ['f1']], ['f4', 'pattern', ['f1', 'f1.2']]]);
  assert.deepEqual(second.placements, [], 'a step naming bodies of two insertions places neither');
});

test('planUpdate: one update per definition; instance steps rewritten when bodies are added or removed; refusals change nothing', () => {
  const place = (id, bodies) => ({ id, type: 'instance', of: 'c1', bodies, transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } });
  const features = [importOf('f1', geometry(3), { partLooks: [{ appearance: 'steel-satin' }, {}] }), place('f2', ['f1', 'f1.2'])];
  // The looks the part gave both placements of the plate, and a host user's own look on the placement's pin since.
  let looks = appearanceOf({});
  for (const id of ['f1', 'f2:f1']) looks = assignAppearance(looks, { kind: 'body', id }, 'steel-satin');
  looks = assignAppearance(looks, { kind: 'body', id: 'f2:f1.2' }, 'steel-satin');
  const meta = withAppearance(metadata({ c1: ['f1', 'f1.2'], c2: ['f2:f1', 'f2:f1.2'] }, { c1: 'Bracket', c2: 'Bracket (2)' }), looks);
  const instances = [{ body: 'f2:f1', of: 'f1', step: 'f2' }, { body: 'f2:f1.2', of: 'f1.2', step: 'f2' }];
  const model = mesh([['f1', 'f1', 0], ['f1.2', 'f1', 1]]);
  model.bodies.push({ id: 'f2:f1', name: 'Plate' }, { id: 'f2:f1.2', name: 'Pin' });
  const parts = (list = features, own = model, own2 = instances) => linkedParts(list, { bodies: own.bodies, metadata: meta, instances: own2, featureNames: (id) => ({ f2: 'Instance 1' })[id] ?? id });
  const allIds = model.bodies.map((body) => body.id);
  const [linked] = parts();
  assert.deepEqual(linked.insertions[0].placements[0].state, { bodies: ['f2:f1', 'f2:f1.2'], components: ['c2'], names: ['Bracket (2)'], following: ['f2:f1', 'f2:f1.2'] });
  // The same bodies: nothing to rewrite; the placement keeps its looks (the host's change kept, the part's own replaced).
  const same = planUpdate(linked, geometry(4), { metadata: meta, allIds });
  assert.equal(same.entries.length, 1);
  assert.deepEqual(same.replaceFor(['f9']), []);
  const steelless = geometry(4, [part('Plate'), part('Pin', { volume: 150, faces: 3 })]);
  const sameMeta = planUpdate(linked, steelless, { metadata: meta, allIds }).metadataFor(['f9']);
  assert.equal(appearanceOf(sameMeta).bodies['f2:f1'], undefined, 'the part no longer gives the plate a look: removed from the placement too');
  assert.equal(appearanceOf(sameMeta).bodies.f1, undefined);
  assert.equal(appearanceOf(sameMeta).bodies['f2:f1.2'], 'steel-satin', 'the host user\'s own look kept');
  assert.equal(appearanceOf(same.metadataFor(['f9'])).bodies['f2:f1'], 'steel-satin');
  // Added: the step places the new body, its component holds it.
  const added = planUpdate(linked, geometry(4, [...geometry().bodies, part('Washer')]), { metadata: meta, allIds });
  assert.deepEqual(added.replaceFor(['f9']), [{ id: 'f2', feature: { ...features[1], bodies: ['f1', 'f1.2', 'f9.3'] } }]);
  const addedMeta = assemblyOf(added.metadataFor(['f9']));
  assert.equal(componentForBody(addedMeta, 'f2:f9.3').id, 'c2');
  assert.equal(componentForBody(addedMeta, 'f9.3').id, 'c1');
  // Removed: the step no longer names it, its component loses it.
  const removed = planUpdate(linked, geometry(4, [geometry().bodies[0]]), { metadata: meta, allIds });
  assert.deepEqual(removed.replaceFor(['f9']), [{ id: 'f2', feature: { ...features[1], bodies: ['f1'] } }]);
  assert.equal(assemblyOf(removed.metadataFor(['f9'])).owners.some((owner) => owner.body === 'f2:f1.2'), false);
  // A partial placement or a Components pattern cannot follow added or removed bodies: refused, with the step named.
  const partial = [...features, place('f3', ['f1'])];
  const refused = planUpdate(parts(partial)[0], geometry(4, [geometry().bodies[0]]), { metadata: meta, allIds, featureNames: (id) => `Instance ${id.slice(1)}` });
  assert.deepEqual(refused.entries, []);
  assert.match(refused.refused[0].reason, /^save 4 removes bodies and Instance 3, which places only some of its bodies, cannot follow that/);
  const patterned = [...features, { id: 'f3', type: 'pattern', objectType: 'components', objects: ['c1'], bodies: ['f1', 'f1.2'] }];
  assert.match(planUpdate(parts(patterned)[0], geometry(4, [...geometry().bodies, part('Washer')]), { metadata: meta, allIds }).refused[0].reason, /adds bodies and f3 \(a Components pattern\)/);
  // ... but follows with the same bodies.
  assert.equal(planUpdate(parts(patterned)[0], geometry(4), { metadata: meta, allIds }).entries.length, 1);
  // A placement made independent: refused whatever the save.
  const independent = parts(features, model, [])[0];
  assert.match(planUpdate(independent, geometry(4), { metadata: meta, allIds }).refused[0].reason, /^Bracket \(2\), placed from it, was made independent/);
});

test('moveOf of the placement keeps a turned definition exact to rounding', () => {
  const pose = transformOfMove({ t: [12.5, -3, 8], r: [33, -17, 101], pivot: [2, 2, 2] });
  const move = reusePlacement([], pose);
  assert.deepEqual(Object.keys(move), ['t', 'r', 'pivot']);
  near(applyTransform(compose(transformOfMove(move), pose), [30, 20, 5]), [30, 20, 5], 'turned');
  near(moveOf(IDENTITY).t, [0, 0, 0], 'identity');
});

test('a pattern of a reused placement and a mixed-source step both block a body count change', () => {
  const model = mesh([['f1', 'f1', 0], ['f1.2', 'f1', 1]]);
  const meta = metadata();
  const place = { type: 'instance', id: 'f2', of: 'c1', bodies: ['f1', 'f1.2'] };
  const pattern = { type: 'pattern', objectType: 'components', id: 'f3', bodies: ['f2:f1', 'f2:f1.2'] };
  const mixed = { ...place, id: 'f4', bodies: ['f1', 'f1.2', 'other'] };
  for (const step of [pattern, mixed]) {
    const features = [importOf('f1'), place, step];
    const [linked] = linkedParts(features, { bodies: model.bodies, metadata: meta });
    const options = { features, metadata: meta, allIds: model.bodies.map((item) => item.id) };
    const changed = planUpdate(linked, geometry(4, [geometry().bodies[0]]), options);
    assert.equal(changed.entries.length, 0);
    assert.ok(changed.refused[0].reason.includes(step.id));
    assert.equal(planUpdate(linked, geometry(4), options).entries.length, 1);
  }
});
