// Pattern > Components, the pure part (component-pattern.js, pattern.js): the recipe, the placement of an instance, what may be
// patterned, the components each instance gets (stable through quantity and suppression edits), and the project file (version 26 only
// with a Components pattern; older documents keep their version and meaning).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { validatePattern, transformPatternPoint, describePattern } from '../src/pattern.js';
import { COMPONENT_PATTERN_VERSION, componentPatternAssembly, componentPatternComponentId, componentPatternSources, componentPatternSummary, patternPlacement, plannedComponents, usesComponentPatterns } from '../src/component-pattern.js';
import { applyTransform } from '../src/joint-math.js';
import { validateAssembly } from '../src/components.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { featureReferences, timelinePlan } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id = 'f1', u = 0) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10 });
const pattern = (rest = {}) => ({ id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'components', objects: ['component-1'], bodies: ['f1', 'f2'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 50 }], ...rest });
const root = { id: 'root', name: 'Root', parent: null, hidden: false, color: null };
const assembly = (extra = [], owners = []) => validateAssembly({ version: 1, components: [root, { id: 'component-1', name: 'Bracket', parent: 'root', hidden: false, color: null }, ...extra], owners: [{ body: 'f1', component: 'component-1' }, { body: 'f2', component: 'component-1' }, ...owners] });
const owners = new Map([['f1', 'component-1'], ['f2', 'component-1']]);

test('the recipe: Components needs the bodies of its components; other object types list none', () => {
  validatePattern(pattern());
  assert.throws(() => validatePattern(pattern({ bodies: [] })), /Components pattern needs the distinct bodies/);
  assert.throws(() => validatePattern(pattern({ bodies: ['f1', 'f1'] })), /distinct bodies/);
  assert.throws(() => validatePattern(pattern({ bodies: undefined })), /distinct bodies/);
  assert.throws(() => validatePattern(pattern({ objectType: 'bodies', objects: ['f1'] })), /only a Components pattern lists bodies/);
  assert.throws(() => validatePattern(pattern({ objectType: 'parts' })), /bodies, features or components/);
  assert.throws(() => validatePattern(pattern({ booleans: 'combined' })), /Features pattern only/);
  assert.throws(() => validatePattern(pattern({ suppressed: ['0,0'] })), /original cannot be suppressed/);
  assert.match(describePattern(pattern()), /Rectangular Pattern · components · 3 instances/);
});

test('an instance\'s placement is the pattern transform, for translations, rotations about any axis and both together', () => {
  const transforms = [
    { translation: [10, -5, 3], rotation: { degrees: 0, axis: [0, 0, 1], point: [0, 0, 0] } },
    { translation: [0, 0, 0], rotation: { degrees: 72, axis: [0, 0, 1], point: [-20, -20, 0] } },
    { translation: [4, 5, 6], rotation: { degrees: -130, axis: [0.6, 0, 0.8], point: [1, 2, 3] } },
  ];
  for (const transform of transforms) {
    const place = patternPlacement(transform);
    for (const point of [[0, 0, 0], [30, 20, 10], [-7, 3, 11]]) {
      const a = applyTransform(place, point), b = transformPatternPoint(transform, point);
      a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${JSON.stringify(transform)} ${point}: ${a} vs ${b}`));
    }
  }
});

test('what may be patterned: components with exact bodies, no sub-components, not the root, not the pattern\'s own results', () => {
  const a = assembly([{ id: 'component-2', name: 'Frame', parent: 'root', hidden: false, color: null }, { id: 'component-3', name: 'Pin', parent: 'component-2', hidden: false, color: null }], [{ body: 'f4', component: 'component-3' }, { body: 'f5', component: 'component-2' }]);
  const rows = new Map([['component-1', { directBodies: ['f1', 'f2'] }], ['component-2', { directBodies: ['f5'] }], ['component-3', { directBodies: ['f4'] }]]);
  assert.deepEqual(componentPatternSources({ components: ['component-1'], assembly: a, rows }).bodies, ['f1', 'f2']);
  assert.deepEqual(componentPatternSources({ components: ['component-1', 'component-3'], assembly: a, rows }).bodies, ['f1', 'f2', 'f4']);
  assert.match(componentPatternSources({ components: [], assembly: a, rows }).problem, /Select the components/);
  assert.match(componentPatternSources({ components: ['root'], assembly: a, rows }).problem, /root component cannot be patterned/);
  assert.match(componentPatternSources({ components: ['component-2'], assembly: a, rows }).problem, /Frame contains other components/);
  assert.match(componentPatternSources({ components: ['component-1'], assembly: a, rows: new Map() }).problem, /Bracket has no bodies/);
  assert.match(componentPatternSources({ components: ['component-1'], assembly: a, rows, kinds: new Map([['f2', 'mesh']]) }).problem, /holds a mesh body \(f2\)/);
  assert.match(componentPatternSources({ components: ['component-9'], assembly: a, rows }).problem, /no longer exists/);
  assert.match(componentPatternSources({ components: ['component-1'], assembly: a, rows: new Map([['component-1', { directBodies: ['f3:1,0:f1'] }]]), patternId: 'f3' }).problem, /made by this pattern/);
});

test('each instance gets one component per picked component, named as Paste names them, with stable ids', () => {
  const planned = plannedComponents(pattern(), owners);
  assert.deepEqual(planned.map((item) => [item.id, item.key, item.bodies]), [['f3:1,0:component-1', '1,0', ['f3:1,0:f1', 'f3:1,0:f2']], ['f3:2,0:component-1', '2,0', ['f3:2,0:f1', 'f3:2,0:f2']]]);
  assert.equal(componentPatternComponentId('f3', '2,0', 'component-1'), 'f3:2,0:component-1');
  const made = validateAssembly(componentPatternAssembly({ assembly: assembly([{ id: 'component-2', name: 'Bracket:2', parent: 'root', hidden: false, color: null }]), feature: pattern(), owners }));
  assert.deepEqual(made.components.slice(-2).map((item) => [item.id, item.name, item.parent]), [['f3:1,0:component-1', 'Bracket:3', 'root'], ['f3:2,0:component-1', 'Bracket:4', 'root']]);
  assert.deepEqual(made.owners.filter((item) => item.component.startsWith('f3:')).map((item) => item.body), ['f3:1,0:f1', 'f3:1,0:f2', 'f3:2,0:f1', 'f3:2,0:f2']);
  assert.match(componentPatternSummary(pattern(), () => 'Bracket'), /^Makes 2 instances of Bracket that follow every edit/);
});

test('an edit of quantity or suppression keeps the components that remain (name, colour, visibility), and removes the others', () => {
  const first = componentPatternAssembly({ assembly: assembly(), feature: pattern(), owners });
  // The user recolours and hides instance 2,0 and renames 1,0.
  const touched = structuredClone(first);
  Object.assign(touched.components.find((item) => item.id === 'f3:2,0:component-1'), { color: '#123456', hidden: true });
  touched.components.find((item) => item.id === 'f3:1,0:component-1').name = 'Left bracket';
  const more = validateAssembly(componentPatternAssembly({ assembly: touched, feature: pattern({ directions: [{ reference: { origin: 'X' }, count: 5, spacing: 50 }] }), previous: pattern(), owners }));
  assert.deepEqual(more.components.filter((item) => item.id.startsWith('f3:')).map((item) => [item.id, item.name, item.color, item.hidden]), [
    ['f3:1,0:component-1', 'Left bracket', null, false], ['f3:2,0:component-1', 'Bracket:3', '#123456', true],
    // New ones take the first free name, as Paste does.
    ['f3:3,0:component-1', 'Bracket:2', null, false], ['f3:4,0:component-1', 'Bracket:4', null, false]]);
  const fewer = validateAssembly(componentPatternAssembly({ assembly: more, feature: pattern({ directions: [{ reference: { origin: 'X' }, count: 5, spacing: 50 }], suppressed: ['1,0', '3,0'] }), previous: pattern({ directions: [{ reference: { origin: 'X' }, count: 5, spacing: 50 }] }), owners }));
  assert.deepEqual(fewer.components.filter((item) => item.id.startsWith('f3:')).map((item) => item.id), ['f3:2,0:component-1', 'f3:4,0:component-1']);
  assert.ok(!fewer.owners.some((item) => item.body.startsWith('f3:1,0:') || item.body.startsWith('f3:3,0:')));
  // A component the pattern made that the user has since given a body of their own stays (only the pattern's bodies leave it).
  const used = structuredClone(more);
  used.owners.push({ body: 'f9', component: 'f3:3,0:component-1' });
  const kept = validateAssembly(componentPatternAssembly({ assembly: used, feature: pattern(), previous: pattern({ directions: [{ reference: { origin: 'X' }, count: 5, spacing: 50 }] }), owners }));
  assert.ok(kept.components.some((item) => item.id === 'f3:3,0:component-1'));
  assert.deepEqual(kept.owners.filter((item) => item.component === 'f3:3,0:component-1').map((item) => item.body), ['f9']);
  // Unchanged: the same tree.
  assert.deepEqual(componentPatternAssembly({ assembly: first, feature: pattern(), previous: pattern(), owners }), first);
});

test('a project with a Components pattern is version 26 and reopens with the same model; others keep their version', () => {
  const plainFeatures = [box(), box('f2', 0), { ...pattern(), objectType: 'bodies', objects: ['f1'], bodies: undefined }];
  delete plainFeatures[2].bodies;
  assert.equal(usesComponentPatterns(plainFeatures), false);
  assert.ok(projectVersionFor(plainFeatures) < 25);
  const instanceOnly = [box(), { id: 'f2', type: 'instance', of: 'component-1', bodies: ['f1'], transform: { t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0] } }];
  assert.equal(projectVersionFor(instanceOnly), 25);
  const features = [box(), box('f2', 0), pattern({ bodies: ['f1'] })];
  features[1] = { ...box('f2', 0), v: 40 };
  assert.equal(PROJECT_VERSION, COMPONENT_PATTERN_VERSION);
  assert.equal(projectVersionFor(features), 26);
  const metadata = { assembly: componentPatternAssembly({ assembly: assembly(), feature: features[2], owners: new Map([['f1', 'component-1']]) }) };
  const text = serializeProject({ name: 'Components pattern', features, metadata, timelinePosition: features.length }, { now: new Date(0) });
  assert.equal(JSON.parse(text).version, 26);
  const opened = parseProject(text);
  assert.deepEqual(opened.features, features);
  assert.deepEqual(opened.metadata.assembly, metadata.assembly);
  assert.deepStrictEqual(evaluateDocument(resolveFeatures(opened.features)), evaluateDocument(resolveFeatures(features)));
  assert.throws(() => parseProject(text.replace('"version":26,', '"version":27,')), /newer Idea Foundry/);
});

test('the timeline reads a Components pattern\'s sources from its bodies, never its component ids', () => {
  const features = [box(), { ...box('f2', 0), v: 40 }, pattern()];
  assert.deepEqual([...featureReferences(features[2])].sort(), ['f1', 'f2']);
  const plan = timelinePlan(features, features.length);
  assert.deepEqual(plan.states.map((state) => state.status), ['active', 'active', 'active']);
  // A missing body is still reported against the body.
  const missing = timelinePlan([box(), pattern()], 2);
  assert.equal(missing.states[1].status, 'error');
  assert.match(missing.states[1].error, /f2/);
});
