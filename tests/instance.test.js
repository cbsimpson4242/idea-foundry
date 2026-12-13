// Instances: the recipe (instance.js), what Paste may place again, names, and the project file (version 25 only with instance steps).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { INSTANCE_VERSION, describeInstanceFeature, instanceComponentsOf, instanceMark, instanceBodyId, instanceIndex, instanceName, instanceStep, instanceStepBodies, pastePlan, componentInstances, refusalText, usesInstances, validateInstanceFeature } from '../src/instance.js';
import { featureName, validateFeature } from '../src/document.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id = 'f1', u = 0) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10 });
const step = (rest = {}) => ({ id: 'f2', type: 'instance', of: 'component-1', bodies: ['f1'], transform: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, ...rest });

test('the instance steps are validated', () => {
  validateFeature(step());
  validateFeature({ id: 'f3', type: 'make-independent', bodies: ['f2:f1'] });
  validateFeature({ id: 'f3', type: 'instance-definition', bodies: ['f2:f1'] });
  assert.throws(() => validateInstanceFeature(step({ bodies: [] })), /list of different bodies/);
  assert.throws(() => validateInstanceFeature(step({ bodies: ['f1', 'f1'] })), /list of different bodies/);
  assert.throws(() => validateInstanceFeature(step({ of: '' })), /component it places/);
  assert.throws(() => validateInstanceFeature(step({ transform: { t: [0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } })), /placement/);
  assert.throws(() => validateInstanceFeature(step({ transform: { t: [Infinity, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } })), /placement/);
  assert.throws(() => validateInstanceFeature({ id: 'f3', type: 'make-independent' }), /Make Independent needs/);
  assert.equal(instanceBodyId('f7', 'f1.2'), 'f7:f1.2');
  assert.deepEqual(instanceStepBodies(step({ bodies: ['f1', 'f4'] })), ['f2:f1', 'f2:f4']);
  const features = [box(), step(), { id: 'f3', type: 'make-independent', bodies: ['f2:f1'] }, step({ id: 'f4' }), { id: 'f5', type: 'instance-definition', bodies: ['f4:f1'] }];
  assert.deepEqual(features.map((feature) => featureName(features, feature.id)), ['Box 1', 'Instance 1', 'Make Independent 1', 'Instance 2', 'Make Definition 1']);
});

test('instance names count up from the definition\'s name, as Fusion does', () => {
  assert.equal(instanceName(['Bracket'], 'Bracket'), 'Bracket:2');
  assert.equal(instanceName(['Bracket', 'Bracket:2'], 'Bracket'), 'Bracket:3');
  assert.equal(instanceName(['Bracket', 'Bracket:2'], 'Bracket:2'), 'Bracket:3', 'an instance of an instance is the next of the same name');
  assert.equal(instanceName([], '  '), 'Component:2');
});

test('what Paste may place again, and from where', () => {
  const component = { id: 'component-1', name: 'Bracket' };
  assert.deepEqual(pastePlan({ component, bodies: ['f1', 'f3'] }), { definitionBodies: ['f1', 'f3'], transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, fromInstance: false });
  assert.match(pastePlan({ component: { id: 'root', name: 'Root' }, bodies: ['f1'] }).problem, /not the root/);
  assert.match(pastePlan({ component, bodies: ['f1'], children: 1 }).problem, /sub-components/);
  assert.match(pastePlan({ component, bodies: [] }).problem, /no bodies/);
  assert.match(pastePlan({ component, bodies: ['f1'], kinds: new Map([['f1', 'mesh']]) }).problem, /mesh body/);
  // A copied instance places its definition again, from where the copied instance is.
  const index = instanceIndex([{ body: 'f2:f1', of: 'f1', step: 'f2', place: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } }]);
  assert.deepEqual(pastePlan({ component: { id: 'component-2', name: 'Bracket:2' }, bodies: ['f2:f1'], index }), { definitionBodies: ['f1'], transform: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, fromInstance: true });
  assert.match(pastePlan({ component, bodies: ['f2:f1', 'f5'], index }).problem, /mixes instance bodies/);
  assert.deepEqual(instanceStep({ id: 'f9', of: 'component-1', plan: pastePlan({ component, bodies: ['f1'] }) }), { id: 'f9', type: 'instance', of: 'component-1', bodies: ['f1'], transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } });
  assert.equal(index.isDefinition('f1'), true);
  assert.equal(index.instancesOf('f1').length, 1);
  assert.deepEqual(componentInstances({ component, bodies: ['f2:f1'], index }), { bodies: ['f2:f1'] });
  assert.match(componentInstances({ component, bodies: ['f1'], index }).problem, /is not an instance/);
  assert.match(refusalText('Fillet', ['f2:f1', 'f3:f1'], (body) => ({ 'f2:f1': 'Bracket:2', 'f3:f1': 'Bracket:3' })[body]), /^Fillet cannot change Bracket:2 and Bracket:3: they are instances\. /);
});

test('a project with an instance step is version 25 and reopens with the same model; one without keeps its version', () => {
  const plain = [box(), { id: 'f2', type: 'move', bodies: ['f1'], copy: true, t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0] }];
  assert.equal(usesInstances(plain), false);
  assert.ok(projectVersionFor(plain) < INSTANCE_VERSION);
  const features = [box(), step(), { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 15, v: 10, diameter: 6, height: 30 }];
  assert.equal(PROJECT_VERSION, 26);
  assert.equal(projectVersionFor(features), 25);
  const metadata = { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, { id: 'component-1', name: 'Bracket', parent: 'root', hidden: false, color: null }, { id: 'component-2', name: 'Bracket:2', parent: 'root', hidden: false, color: null }], owners: [{ body: 'f1', component: 'component-1' }, { body: 'f2:f1', component: 'component-2' }] } };
  const text = serializeProject({ name: 'Instances', features, metadata, timelinePosition: features.length }, { now: new Date(0) });
  assert.equal(JSON.parse(text).version, 25);
  const opened = parseProject(text);
  assert.deepEqual(opened.features, features);
  assert.deepEqual(opened.metadata.assembly.owners, metadata.assembly.owners);
  const [a, b] = [evaluateDocument(resolveFeatures(features)), evaluateDocument(resolveFeatures(opened.features))];
  assert.deepStrictEqual(b, a);
  assert.throws(() => parseProject(text.replace('"version":25,', '"version":27,')), /newer Idea Foundry \(file version 27; this one reads up to 26\)/);
  // A version-24 file of the same document without the instance (what an older build saved) still opens as it was.
  const old = serializeProject({ name: 'Old', features: plain, timelinePosition: plain.length }, { now: new Date(0) });
  assert.deepEqual(parseProject(old).features, plain);
});

test('the Browser marks and the components a definition is placed by', () => {
  const index = instanceIndex([
    { body: 'f2:f1', of: 'f1', step: 'f2', place: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } },
    { body: 'f3:f1', of: 'f1', step: 'f3', place: { t: [0, 50, 0], r: [0, 0, 0], pivot: [0, 0, 0] } },
  ]);
  const owner = { f1: 'component-1', 'f2:f1': 'component-2', 'f3:f1': 'component-3' };
  const names = { 'component-1': 'Bracket', 'component-2': 'Bracket:2', 'component-3': 'Bracket:3' };
  const ownerName = (body) => names[owner[body]];
  assert.deepEqual(instanceMark({ bodies: ['f2:f1'], index, ownerName }), { kind: 'instance', text: 'Instance of Bracket: follows every edit of its definition' });
  assert.deepEqual(instanceMark({ bodies: ['f1'], index, ownerName }), { kind: 'definition', count: 2, text: 'Definition of 2 instances (Bracket:2, Bracket:3): its edits reach every one' });
  assert.equal(instanceMark({ bodies: ['f9'], index, ownerName }), null);
  assert.equal(instanceMark({ bodies: ['f1'], index: instanceIndex(null), ownerName }), null);
  assert.deepEqual(instanceComponentsOf({ bodies: ['f1', 'f9'], index, ownerOf: (body) => owner[body] }), [{ component: 'component-2', bodies: ['f2:f1'] }, { component: 'component-3', bodies: ['f3:f1'] }]);
  assert.equal(describeInstanceFeature(step()), 'Instance · 1 body placed again · moved 50, 0, 0 mm');
  assert.equal(describeInstanceFeature(step({ transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } })), 'Instance · 1 body placed again');
  assert.equal(describeInstanceFeature({ id: 'f3', type: 'make-independent', bodies: ['f2:f1', 'f2:f4'] }), 'Make Independent · 2 bodies');
});
