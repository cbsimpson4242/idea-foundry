// Pure rules of the face-level Modify steps (face-ops.js), their command sessions (modify-session.js), the deeper Fillet/Chamfer
// options (round.js) and the project file version they need.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeFaceOp, faceOpEqual, isFaceOp, resolveFaceOp, validateFaceOp } from '../src/face-ops.js';
import { describeFeature, featureEqual, featureName, isEdit, resolveFeatures, validateFeature } from '../src/document.js';
import { clearField, featureOfSession, invalidReason, newModifySession, pickBody, pickFace, pickPull, planeRefOfFace, seedSession, sessionFromFeature } from '../src/modify-session.js';
import { chamferTypeOf, describeRound, radiusTypeOf, roundEqual, usesRoundOptions, validateRound } from '../src/round.js';
import { PROJECT_VERSION, parseProject, serializeProject } from '../src/project.js';
import { deletionImpact, timelinePlan } from '../src/timeline.js';
import { glyphFor } from '../src/timeline-icons.js';

const face = (index, center = [index, 0, 0], extra = {}) => ({ index, center, ...extra });
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const offset = { id: 'f2', type: 'offset-face', body: 'f1', faces: [face(1)], distance: 2 };
const draft = { id: 'f2', type: 'draft', body: 'f1', faces: [face(1), face(2)], pull: { origin: 'XY' }, angle: 5, sides: 'one' };

test('face-op recipes validate their fields and refuse bad values', () => {
  for (const feature of [offset, draft,
    { id: 'f2', type: 'delete-face', body: 'f1', faces: [face(3)] },
    { id: 'f2', type: 'scale', bodies: ['f1'], point: [0, 0, 0], kind: 'uniform', factor: 2 },
    { id: 'f2', type: 'scale', bodies: ['f1'], point: [1, 2, 3], kind: 'non-uniform', factors: [1, 2, 3] },
    { id: 'f2', type: 'split-face', body: 'f1', faces: [face(1)], tool: { kind: 'plane', ref: { origin: 'YZ' } }, extend: true },
    { id: 'f2', type: 'split-face', body: 'f1', faces: [face(1)], tool: { kind: 'face', body: 'f1', index: 4, center: [0, 0, 1] }, extend: false },
    { id: 'f2', type: 'split-face', body: 'f1', faces: [face(1)], tool: { kind: 'sketch', sketch: 's1' }, extend: true },
    { id: 'f2', type: 'remove', bodies: ['f1'] },
  ]) {
    assert.doesNotThrow(() => validateFaceOp(feature), feature.type);
    assert.ok(isFaceOp(feature) && isEdit(feature));
    assert.doesNotThrow(() => validateFeature(feature));
  }
  assert.throws(() => validateFaceOp({ ...offset, distance: 0 }), /non-zero/);
  assert.throws(() => validateFaceOp({ ...offset, faces: [] }), /Select the faces to offset/);
  assert.throws(() => validateFaceOp({ ...offset, faces: [face(1), face(1)] }), /repeated/);
  assert.throws(() => validateFaceOp({ ...draft, angle: 0 }), /non-zero/);
  assert.throws(() => validateFaceOp({ ...draft, angle: 90 }), /at most 89/);
  assert.throws(() => validateFaceOp({ ...draft, sides: 'two' }), /non-zero/, 'Two Sides needs its second angle');
  assert.throws(() => validateFaceOp({ ...draft, pull: { edge: 'x' } }), /pull direction/);
  assert.throws(() => validateFaceOp({ id: 'f2', type: 'scale', bodies: ['f1'], point: [0, 0, 0], kind: 'uniform', factor: 0 }), /at least/);
  assert.throws(() => validateFaceOp({ id: 'f2', type: 'remove', bodies: [] }), /bodies to remove/);
  assert.throws(() => validateFaceOp({ id: 'f2', type: 'split-face', body: 'f1', faces: [face(1)], tool: { kind: 'axis' }, extend: true }), /splitting tool/);
});

test('face-op recipes resolve planes, describe themselves, name and compare', () => {
  const [, resolved] = resolveFeatures([box, draft]);
  assert.deepEqual(resolved.plane, { axis: 'z', sign: 1, offset: 0 });
  const split = resolveFaceOp({ id: 'f2', type: 'split-face', body: 'f1', faces: [face(1)], tool: { kind: 'plane', ref: { origin: 'YZ' } }, extend: true }, { before: [], ids: new Set() });
  assert.deepEqual(split.plane, { axis: 'x', sign: 1, offset: 0 });
  assert.equal(describeFaceOp(offset, String), 'Offset Face · 2 mm · 1 face');
  assert.equal(describeFeature(draft), 'Draft · 5° · 2 faces');
  assert.equal(describeFaceOp({ ...draft, sides: 'two', angle2: 2 }, String), 'Draft · 5° / 2° · Two Sides · 2 faces');
  assert.equal(describeFaceOp({ id: 'f3', type: 'remove', bodies: ['f1', 'f2'] }, String), 'Remove · 2 bodies');
  assert.equal(featureName([box, offset, { ...offset, id: 'f3' }], 'f3'), 'Offset Face 2');
  assert.ok(faceOpEqual(offset, { ...offset, name: 'Renamed' }), 'names are not part of the recipe');
  assert.ok(!featureEqual(offset, { ...offset, distance: 3 }));
  for (const type of ['offset-face', 'draft', 'scale', 'split-face', 'delete-face', 'replace-face', 'remove']) assert.equal(glyphFor({ type }), type);
  assert.equal(describeFaceOp({ id: 'f2', type: 'replace-face', body: 'f1', faces: [face(1)], tool: { kind: 'plane', ref: { origin: 'XY' } } }, String), 'Replace Face · XY plane · 1 face');
  assert.throws(() => validateFaceOp({ id: 'f2', type: 'replace-face', body: 'f1', faces: [face(1)], tool: { kind: 'sketch', sketch: 's1' } }), /target/);
});

test('timeline: face ops depend on their body and their face sources, and survive suppression', () => {
  const features = [box, { ...offset, faces: [face(1, [0, 0, 20], { source: { feature: 'f1', normal: '+z' } })] }];
  assert.deepEqual(deletionImpact(features, 0).dependents.map(({ index }) => index), [1]);
  const plan = timelinePlan([box, { ...features[1], timelineSuppressed: true }], 2);
  assert.deepEqual(plan.states.map(({ status }) => status), ['active', 'suppressed']);
  const broken = timelinePlan([{ ...box, timelineSuppressed: true }, features[1]], 2);
  assert.equal(broken.states[1].status, 'error');
});

test('modify sessions pick faces of one body, toggle them and build the recipe', () => {
  const mesh = { bodies: [{ id: 'f1' }, { id: 'f2' }, { id: 'm', kind: 'mesh' }], faces: [] };
  let session = newModifySession('offset-face', { inputMesh: mesh });
  session = pickFace(session, { body: 'f1', index: 2, center: [0, 0, 20], ref: { feature: 'f1', normal: '+z' }, plane: { axis: 'z', sign: 1, offset: 20 } });
  assert.deepEqual(featureOfSession(session, 'f9'), { id: 'f9', type: 'offset-face', body: 'f1', faces: [{ index: 2, center: [0, 0, 20], plane: { axis: 'z', sign: 1, offset: 20 }, source: { feature: 'f1', normal: '+z' } }], distance: 1 });
  assert.match(pickFace(session, { body: 'f2', index: 0, center: [0, 0, 0] }).notice, /one body/);
  assert.match(pickFace(session, { body: 'm', index: 0, center: [0, 0, 0], kind: 'mesh' }).notice, /exact solid/);
  assert.equal(pickFace(session, { body: 'f1', index: 2, center: [0, 0, 20] }).faces.length, 0, 'a second click deselects');
  session.texts.distance = '';
  assert.match(invalidReason(session), /non-zero/);
  assert.equal(clearField(session, 'faces').faces.length, 0);

  let scale = seedSession('scale', { mesh, bodies: ['f2'] });
  assert.equal(scale.field, 'point');
  scale = pickBody(scale, 'f1');
  scale.texts.factor = '2';
  assert.deepEqual(featureOfSession(scale, 'f9'), { id: 'f9', type: 'scale', bodies: ['f2', 'f1'], point: [0, 0, 0], pointLabel: 'Origin', kind: 'uniform', factor: 2 });
  assert.match(pickBody(scale, 'm').notice, /mesh body cannot be scaled/);

  let pull = pickPull(newModifySession('draft', { inputMesh: mesh }), { origin: 'XY' }, 'XY plane');
  assert.equal(pull.field, 'faces');
  assert.deepEqual(planeRefOfFace({ ref: { feature: 'f1', normal: '+x' }, plane: { axis: 'x', sign: 1, offset: 40 } }), { face: { feature: 'f1', normal: '+x' } });
  assert.deepEqual(planeRefOfFace({ ref: null, plane: { axis: 'x', sign: 1, offset: 40 } }), { frame: { axis: 'x', sign: 1, offset: 40 } });
  pull = pickPull(pull, { origin: 'XY' }, 'XY plane');
  assert.equal(pull.pull, null, 'the same plane again clears it');

  const reopened = sessionFromFeature({ ...draft, sides: 'two', angle2: 2, flip: true });
  assert.deepEqual(featureOfSession(reopened, 'f2'), { ...draft, sides: 'two', angle2: 2, flip: true });
});

test('round options: validation, defaults and descriptions; plain rounds are unchanged', () => {
  const edge = { a: [0, 0, 20], m: [20, 0, 20], b: [40, 0, 20] };
  const plain = { id: 'f2', type: 'round', body: 'f1', edges: [edge], kind: 'fillet', size: 2 };
  assert.equal(usesRoundOptions(plain), false);
  assert.equal(describeRound(plain, String), 'Fillet · 2 mm · 1 edge');
  assert.equal(chamferTypeOf({ ...plain, kind: 'chamfer', size2: 3 }), 'two');
  assert.equal(radiusTypeOf(plain), 'constant');
  const variable = { ...plain, radiusType: 'variable', endSize: 4 };
  assert.doesNotThrow(() => validateRound(variable));
  assert.equal(describeRound(variable, String), 'Fillet · 2 → 4 mm · 1 edge');
  assert.throws(() => validateRound({ ...plain, radiusType: 'variable' }), /end radius/);
  const angled = { ...plain, kind: 'chamfer', chamferType: 'angle', angle: 30 };
  assert.doesNotThrow(() => validateRound(angled));
  assert.equal(describeRound(angled, String), 'Chamfer · 2 mm × 30° · 1 edge');
  assert.throws(() => validateRound({ ...angled, angle: 95 }), /between 0° and 90°/);
  assert.throws(() => validateRound({ ...plain, chamferType: 'angle', angle: 30 }), /for a chamfer/);
  const sets = { ...plain, sets: [{ edges: [{ a: [0, 30, 20], m: [20, 30, 20], b: [40, 30, 20] }], size: 4 }] };
  assert.doesNotThrow(() => validateRound(sets));
  assert.equal(describeRound(sets, String), 'Fillet · 2 mm · 2 edges · 2 sets');
  assert.throws(() => validateRound({ ...plain, sets: [{ edges: [], size: 4 }] }), /each set/);
  assert.throws(() => validateRound({ ...plain, chain: true }), /only when it is off/);
  assert.ok(!roundEqual(plain, sets) && roundEqual(sets, structuredClone(sets)));
  assert.ok(usesRoundOptions(variable) && usesRoundOptions({ ...plain, chain: false }));
});

test('project version: 7 only for the new steps and round options; older documents keep their version', () => {
  const save = (features) => JSON.parse(serializeProject({ name: 'T', features }, { now: new Date(0) })).version;
  assert.ok(PROJECT_VERSION >= 7);
  const edge = { a: [0, 0, 20], m: [20, 0, 20], b: [40, 0, 20] };
  const round = { id: 'f2', type: 'round', body: 'f1', edges: [edge], kind: 'fillet', size: 2 };
  const faceEdit = { id: 'f3', type: 'face', body: 'f1', plane: { axis: 'z', sign: 1, offset: 20 }, pivot: [20, 15, 20], distance: 2, tilt: [0, 0] };
  assert.equal(save([box, round, faceEdit]), 1, 'an old round and face edit stay version 1');
  assert.equal(save([box, { ...round, size2: 3 }]), 1);
  assert.equal(save([box, { ...round, radiusType: 'variable', endSize: 3 }]), 7);
  assert.equal(save([box, offset]), 7);
  const text = serializeProject({ name: 'T', features: [box, draft] });
  assert.deepEqual(parseProject(text).features[1], draft);
  assert.throws(() => parseProject(text.replace('"version":7', `"version":${PROJECT_VERSION + 1}`)), /newer Idea Foundry/);
});
