// Pure rules of Revolve, Sweep and Loft: stored form, validation, descriptions, timeline references and the project format.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  chainPolylines, describeForm, formEqual, formSketches, normalizeForm, pathFraction, pointAtFraction, revolveSpan, validateForm,
} from '../src/form-features.js';
import { describeFeature, featureEqual, featureName, resolveFeatures, validateFeature } from '../src/document.js';
import { deletionImpact, featureReferences, timelinePlan } from '../src/timeline.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { glyphFor } from '../src/timeline-icons.js';
import { rectangle } from './sketch-fixtures.js';

const sketch = rectangle(4, 10, { id: 'f1', u: 6 });
const revolve = { id: 'f2', type: 'revolve', sketch: 'f1', profiles: ['k'], axis: { origin: 'Y' }, angle: 90, operation: 'new' };
const sweep = { id: 'f3', type: 'sweep', sketch: 'f1', profiles: ['k'], path: [{ sketch: 'f9', entity: 'e1' }], operation: 'join' };
const loft = { id: 'f4', type: 'loft', sections: [{ sketch: 'f1', profile: 'k' }, { sketch: 'f5', profile: 'k' }], operation: 'new' };
const face = { kind: 'face', body: 'f7', index: 3, center: [1, 2, 3], planar: true };

test('every option at its default is not stored, and equality ignores key order and resolved planes', () => {
  assert.deepEqual(normalizeForm({ ...revolve, direction: 'one' }), revolve);
  assert.deepEqual(normalizeForm({ ...sweep, orientation: 'perpendicular', distance: 1, taper: 0 }), sweep);
  assert.deepEqual(normalizeForm({ ...loft, closed: false }), loft);
  const object = { kind: 'plane', ref: { origin: 'YZ' } };
  const a = { ...revolve, extent: { type: 'object', object } };
  const b = { operation: 'new', ...revolve, extent: { object: { ...object, plane: 'YZ' }, type: 'object' } };
  assert.ok(formEqual(a, b));
  assert.ok(featureEqual(a, b));
  assert.ok(!featureEqual(a, { ...a, angle: -90 }));
  assert.ok(!formEqual(sweep, { ...sweep, orientation: 'parallel' }));
});

test('validation refuses every inconsistent recipe with a message', () => {
  const bad = [
    [{ ...revolve, sketch: undefined, profiles: undefined }, /needs a profile/],
    [{ ...revolve, face }, /not both/],
    [{ ...revolve, profiles: ['k', 'k'] }, /distinct/],
    [{ ...revolve, axis: undefined }, /needs an axis/],
    [{ ...revolve, axis: { vector: [1, 0, 0] } }, /origin axis, a sketch curve or a body edge/],
    [{ ...revolve, angle: 0 }, /non-zero/],
    [{ ...revolve, angle: 400 }, /limited to 360/],
    [{ ...revolve, direction: 'two', angle: 30 }, /positive angle on side 2/],
    [{ ...revolve, direction: 'two', angle: 300, angle2: 90 }, /together are limited/],
    [{ ...revolve, direction: 'symmetric', angle: 190 }, /between 0° and 180°/],
    [{ ...revolve, angle2: 30 }, /only applies to a Two Sides/],
    [{ ...revolve, direction: 'two', angle2: 10, extent: { type: 'full' } }, /choose One Side/],
    [{ ...revolve, operation: 'merge' }, /Unknown revolve operation/],
    [{ ...sweep, path: [] }, /needs a path/],
    [{ ...sweep, path: [{ origin: 'X' }] }, /not origin axes/],
    [{ ...sweep, path: [sweep.path[0], sweep.path[0]] }, /same curve twice/],
    [{ ...sweep, distance: 0 }, /fraction greater than 0/],
    [{ ...sweep, distance: 1.5 }, /at most 1/],
    [{ ...sweep, taper: 60 }, /limited to ±45°/],
    [{ ...sweep, twist: 10 }, /Twist Angle is not supported/],
    [{ ...sweep, orientation: 'sideways' }, /Unknown sweep orientation/],
    [{ ...loft, sections: [loft.sections[0]] }, /two or more/],
    [{ ...loft, sections: [{ sketch: 'f1', point: 'p1' }, { sketch: 'f5', point: 'p2' }] }, /not only points/],
    [{ ...loft, sections: [...loft.sections, { sketch: 'f1', point: 'p1' }, { sketch: 'f6', profile: 'k' }] }, /first or the last/],
    [{ ...loft, sections: [loft.sections[0], loft.sections[0]] }, /same profile twice/],
    [{ ...loft, closed: true }, /at least three/],
    [{ ...loft, sections: [...loft.sections, { sketch: 'f1', point: 'p1' }], closed: true }, /cannot start or end at a point/],
    [{ ...loft, sections: [{ sketch: 'f1', profile: 'k', point: 'p' }, loft.sections[1]] }, /one closed profile or one sketch point/],
  ];
  for (const [feature, message] of bad) assert.throws(() => validateFeature(feature), message, JSON.stringify(feature));
  for (const feature of [revolve, sweep, loft, { ...revolve, sketch: undefined, profiles: undefined, face }, { ...revolve, axis: { body: 'f7', edge: { a: [0, 0, 0], m: [0, 1, 0], b: [0, 2, 0] } } },
    { ...revolve, direction: 'two', angle: 120, angle2: 240 }, { ...revolve, extent: { type: 'full' }, angle: -45 }, { ...revolve, extent: { type: 'object', object: { kind: 'body', body: 'f1' } } }, { ...sweep, orientation: 'parallel', distance: 0.5, taper: -10 },
    { ...loft, sections: [{ sketch: 'f1', point: 'p1' }, ...loft.sections] }, { ...loft, sections: [...loft.sections, { face }], closed: true }]) validateForm(feature);
});

test('descriptions, names, glyphs and the angles each revolve covers', () => {
  assert.equal(describeFeature(revolve), 'Revolve · New Body · 90° · 1 profile');
  assert.equal(describeForm({ ...revolve, direction: 'two', angle: 30, angle2: 60 }), 'Revolve · New Body · 30° + 60° · Two Sides · 1 profile');
  assert.equal(describeForm({ ...revolve, extent: { type: 'full' } }), 'Revolve · New Body · Full 360° · 1 profile');
  assert.equal(describeFeature({ ...sweep, orientation: 'parallel', distance: 0.5, taper: 5 }), 'Sweep · Join · 1 profile · 1-curve path · Parallel · 50% of path · Taper 5°');
  assert.equal(describeFeature({ ...loft, closed: true, sections: [...loft.sections, { face }] }), 'Loft · New Body · 3 profiles · Closed');
  assert.equal(featureName([sketch, revolve, { ...revolve, id: 'f8' }], 'f8'), 'Revolve 2');
  assert.deepEqual([revolve, sweep, loft].map(glyphFor), ['revolve', 'sweep', 'loft']);
  assert.deepEqual(revolveSpan(revolve), [0, 90]);
  assert.deepEqual(revolveSpan({ ...revolve, angle: -90 }), [0, -90]);
  assert.deepEqual(revolveSpan({ ...revolve, direction: 'two', angle: 30, angle2: 60 }), [-60, 90]);
  assert.deepEqual(revolveSpan({ ...revolve, direction: 'symmetric', angle: 45 }), [-45, 90]);
  assert.deepEqual(revolveSpan({ ...revolve, extent: { type: 'full' } }), [0, 360]);
  assert.deepEqual(formSketches({ ...revolve, axis: { sketch: 'f3', entity: 'e9' } }), ['f1', 'f3']);
});

test('timeline: sketches, bodies and faces are references; a deleted sketch takes its revolve with it; a missing one is a repairable error', () => {
  const withAxis = { ...revolve, axis: { sketch: 'f1', entity: 'e4' } };
  assert.deepEqual([...featureReferences(withAxis)], ['f1']);
  assert.deepEqual([...featureReferences(sweep)].sort(), ['f1', 'f9']);
  assert.deepEqual([...featureReferences(loft)].sort(), ['f1', 'f5']);
  assert.deepEqual([...featureReferences({ ...revolve, sketch: undefined, profiles: undefined, face: { ...face, source: { feature: 'f6', normal: '+z' } } })].sort(), ['f6', 'f7']);
  assert.deepEqual(deletionImpact([sketch, revolve], 0).dependents.map(({ index }) => index), [1]);
  const plan = timelinePlan([revolve], 1);
  assert.equal(plan.states[0].status, 'error');
  assert.match(plan.states[0].error, /f1/);
  const objectPlane = { ...revolve, extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'YZ' } } } };
  assert.deepEqual(resolveFeatures([sketch, objectPlane])[1].extent.object.plane, { axis: 'x', sign: 1, offset: 0 });
});

test('project files: these features write version 4 and older documents keep their versions', async () => {
  assert.ok(PROJECT_VERSION >= 4, 'later features may raise the newest version; these stay version 4');
  assert.equal(projectVersionFor([sketch]), 1);
  for (const feature of [revolve, sweep, loft]) {
    const text = serializeProject({ name: 'Forms', features: [sketch, feature] });
    assert.equal(JSON.parse(text).version, 4);
    assert.deepEqual(parseProject(text).features, [sketch, feature]);
  }
  const legacy = parseProject(await readFile(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url), 'utf8'));
  assert.equal(projectVersionFor(legacy.features), 1);
  assert.throws(() => parseProject(JSON.stringify({ format: 'idea-foundry-project', version: PROJECT_VERSION + 1, document: { features: [] } })), /newer Idea Foundry/);
  // What an app reading up to version 3 does with this file: refuse it rather than drop the steps.
  const text = serializeProject({ name: 'Forms', features: [sketch, revolve] });
  assert.ok(JSON.parse(text).version > 3);
});

test('path helpers: chaining polylines either way, the fraction under a point and the point at a fraction', () => {
  const a = [[0, 0, 0], [0, 0, 10]], b = [[10, 0, 10], [0, 0, 10]];
  assert.deepEqual(chainPolylines([a, b]), [[0, 0, 0], [0, 0, 10], [10, 0, 10]]);
  assert.deepEqual(chainPolylines([[...a].reverse(), b]), [[0, 0, 0], [0, 0, 10], [10, 0, 10]]);
  assert.equal(chainPolylines([a, [[5, 5, 5], [6, 6, 6]]]), null);
  const chain = chainPolylines([a, b]);
  assert.equal(pathFraction(chain, [0, 0, 5]), 0.25);
  assert.equal(pathFraction(chain, [5, 3, 10]), 0.75);
  assert.deepEqual(pointAtFraction(chain, 0.75), [5, 0, 10]);
});
