import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  derivedNames, editUserParameters, evaluateParameters, importUserParametersCsv, modelNames, modelParameterSpecs, nameProblem, parameterUsers, parseCsv,
  prepareParameters, pruneExpressions, renameInExpression, setModelInput, settleNames, usesParameters, userParametersCsv, validateParameterData,
  withExpression, withModelNote, withUserParameters,
} from '../src/parameters.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { featureEqual, validateFeature } from '../src/document.js';
import { expressionRecorder, fieldNumber, keepMatchingExpressions, readField, updateParameterContext } from '../src/expression-field.js';
import { rectangle } from './sketch-fixtures.js';

const box = (id, extra = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20, ...extra });
const user = (name, expression, unit = 'mm', extra = {}) => ({ name, unit, expression, ...extra });
const meta = (...params) => ({ parameters: { user: params } });
const valueOf = (evaluation, name) => evaluation.values.get(name)?.v;

test('every numeric input of a feature is a model parameter, in panel order', () => {
  assert.deepEqual(modelParameterSpecs(box('f1')).map(({ path, unit }) => [path, unit]), [['length', 'mm'], ['width', 'mm'], ['height', 'mm']]);
  assert.deepEqual(modelParameterSpecs(box('f1', { lift: 5 })).map(({ path }) => path), ['length', 'width', 'height', 'lift']);
  const extrude = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['a'], operation: 'new', distance: 5, taper: 3, direction: 'two', side2: { distance: 4 } };
  assert.deepEqual(modelParameterSpecs(extrude).map(({ path, unit }) => [path, unit]), [['distance', 'mm'], ['taper', 'deg'], ['side2.distance', 'mm']]);
  const pattern = { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 20 }, { reference: { origin: 'Y' }, count: 2, spacing: 15 }] };
  assert.deepEqual(modelParameterSpecs(pattern).map(({ path, unit }) => [path, unit]), [['directions.0.count', ''], ['directions.0.spacing', 'mm'], ['directions.1.count', ''], ['directions.1.spacing', 'mm']]);
  const sketch = { ...rectangle(20, 10, { id: 'f4' }) };
  sketch.constraints.push({ id: 'c9', type: 'length', line: 'e1', value: 20 }, { id: 'c10', type: 'length', line: 'e2', value: 10, driven: true });
  assert.deepEqual(modelParameterSpecs(sketch).map(({ path, label }) => [path, label]), [['dim.c9', 'Length']], 'driven dimensions are not parameters');
  assert.deepEqual(modelParameterSpecs({ id: 'f5', type: 'move', bodies: ['f1'], t: [1, 2, 3], r: [0, 0, 90], pivot: [0, 0, 0] }).map(({ path }) => path), ['t.0', 't.1', 't.2', 'r.0', 'r.1', 'r.2']);
  assert.deepEqual(modelParameterSpecs({ id: 'f6', type: 'hole', placement: 'point', holeType: 'counterbore', tap: 'simple', diameter: 5, cboreDiameter: 9, cboreDepth: 2, extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: 118 }).map(({ path }) => path),
    ['diameter', 'depth', 'cboreDiameter', 'cboreDepth', 'drillAngle']);
  assert.deepEqual(modelParameterSpecs({ id: 'f7', type: 'shell', direction: 'inside', insideThickness: 2, outsideThickness: 0 }).map(({ path }) => path), ['insideThickness']);
});

test('model parameters are named d1, d2, … in creation order', () => {
  const features = [box('f2'), box('f1', { length: 5 })];
  assert.deepEqual(derivedNames(features), { f1: { length: 'd1', width: 'd2', height: 'd3' }, f2: { length: 'd4', width: 'd5', height: 'd6' } });
  assert.deepEqual(modelNames(features, {}), derivedNames(features));
});

test('model parameter names stay with their input across edits, deletions and growth', () => {
  const a = [box('f1'), box('f2'), box('f3')];
  let metadata = settleNames([], {}, a, {});
  assert.equal(metadata.parameters, undefined, 'creation-order names are not stored');
  // Delete f2: f3 keeps d7..d9 (stored, since they now differ from the creation-order names).
  const b = [a[0], a[2]];
  metadata = settleNames(a, metadata, b, metadata);
  assert.deepEqual(modelNames(b, metadata).f3, { length: 'd7', width: 'd8', height: 'd9' });
  // A new feature gets the next number above everything in use.
  const c = [...b, box('f4')];
  metadata = settleNames(b, metadata, c, metadata);
  assert.deepEqual(modelNames(c, metadata).f4, { length: 'd10', width: 'd11', height: 'd12' });
  // f1 gains an input (a lift): the new input gets d13; nothing else is renamed.
  const d = [box('f1', { lift: 3 }), c[1], c[2]];
  metadata = settleNames(c, metadata, d, metadata);
  const names = modelNames(d, metadata);
  assert.deepEqual(names.f1, { length: 'd1', width: 'd2', height: 'd3', lift: 'd13' });
  assert.deepEqual(names.f3, { length: 'd7', width: 'd8', height: 'd9' });
  // Editing values renames nothing.
  const e = [box('f1', { lift: 3, length: 99 }), d[1], d[2]];
  assert.deepEqual(modelNames(e, settleNames(d, metadata, e, metadata)), names);
  // A deleted parameter still referenced by an expression is never handed to a new input.
  const f = [box('f1', { expressions: { length: 'd99 * 2' } })];
  const fm = settleNames(f, {}, f, {});
  assert.deepEqual(modelNames(f, fm).f1, { length: 'd1', width: 'd2', height: 'd3' });
  const g = [...f, box('f2')];
  assert.deepEqual(modelNames(g, settleNames(f, fm, g, fm)).f2, { length: 'd100', width: 'd101', height: 'd102' });
});

test('parameter names follow Fusion\'s rules', () => {
  assert.equal(nameProblem('width'), null);
  assert.equal(nameProblem('_w2'), null);
  assert.match(nameProblem(''), /needs a name/);
  assert.match(nameProblem('2w'), /not a valid name/);
  assert.match(nameProblem('my width'), /no spaces/);
  assert.match(nameProblem('w-2'), /not a valid name/);
  assert.match(nameProblem('mm'), /reserved/);
  assert.match(nameProblem('sin'), /reserved/);
  assert.match(nameProblem('PI'), /reserved/);
  assert.match(nameProblem('d12'), /reserved for model parameters/);
  assert.match(nameProblem('w', new Set(['w'])), /already exists/);
  assert.match(nameProblem('x'.repeat(101)), /at most 100/);
});

test('user and model parameters evaluate as one graph', () => {
  const features = [box('f1', { length: 10, expressions: { length: 'width / 2' } }), box('f2', { expressions: { height: 'd1 * 2 + depth' } })];
  const metadata = meta(user('width', '40 mm'), user('depth', 'width / 4'), user('count', '3', ''), user('inch', '2', 'in'), user('turn', '0.25 * 2 * PI rad', 'deg'));
  const result = evaluateParameters(features, metadata);
  assert.equal(result.errors.size, 0, [...result.errors].join('; '));
  assert.equal(valueOf(result, 'width'), 40);
  assert.equal(valueOf(result, 'depth'), 10);
  assert.equal(valueOf(result, 'inch'), 50.8, 'a bare value takes the parameter unit');
  assert.ok(Math.abs(valueOf(result, 'turn') - 90) < 1e-9);
  assert.equal(valueOf(result, 'd1'), 20);
  assert.equal(valueOf(result, 'd6'), 50, 'd1 (20) * 2 + depth (10)');
  assert.deepEqual(result.users.get('width').sort(), ['d1', 'depth']);
  assert.deepEqual(result.user.map(({ name, value }) => [name, value]).slice(0, 2), [['width', 40], ['depth', 10]]);
});

test('errors name the offending parameter: circular, unknown, units, forward and deleted references', () => {
  const circular = evaluateParameters([], meta(user('a', 'b + 1'), user('b', 'c * 2'), user('c', 'a')));
  assert.match(circular.errors.get('a'), /Circular reference: a → b → c → a/);
  assert.match(circular.errors.get('b'), /Circular reference/);
  const self = evaluateParameters([box('f1', { expressions: { length: 'd1 + 1' } })], {});
  assert.match(self.errors.get('d1'), /Circular reference: d1 → d1/);
  assert.match(self.featureErrors.get('f1'), /Length \(d1 = d1 \+ 1\): Circular reference/);
  const unknown = evaluateParameters([], meta(user('a', 'nothere * 2')));
  assert.match(unknown.errors.get('a'), /Unknown parameter "nothere"/);
  const chained = evaluateParameters([box('f1', { expressions: { width: 'a' } })], meta(user('a', 'nothere')));
  assert.match(chained.featureErrors.get('f1'), /"a" has an error: Unknown parameter "nothere"/);
  const units = evaluateParameters([], meta(user('a', '10 mm + 5 deg')));
  assert.match(units.errors.get('a'), /Cannot add an angle to a length/);
  const wrongKind = evaluateParameters([box('f1', { expressions: { height: 'tilt' } })], meta(user('tilt', '30', 'deg')));
  assert.match(wrongKind.featureErrors.get('f1'), /Height \(d3 = tilt\): The expression gives an angle, but the value is a length/);
  const forward = evaluateParameters([box('f1', { expressions: { length: 'd4' } }), box('f2')], {});
  assert.match(forward.featureErrors.get('f1'), /uses d4 of Box 2, which comes later in the timeline/);
  const viaUser = evaluateParameters([box('f1', { expressions: { length: 'w' } }), box('f2')], meta(user('w', 'd5')));
  assert.match(viaUser.featureErrors.get('f1'), /uses d5 of Box 2, which comes later/);
  const deleted = evaluateParameters([box('f1', { expressions: { length: 'd40' } })], {});
  assert.match(deleted.featureErrors.get('f1'), /"d40" does not exist \(its feature or input was deleted\)/);
  const stale = evaluateParameters([box('f1', { expressions: { lift: '3' } })], {});
  assert.match(stale.featureErrors.get('f1'), /drives an input \(lift\) this feature no longer has/);
  const zero = evaluateParameters([], meta(user('a', '0 mm'), user('b', '10 / a', '')));
  assert.match(zero.errors.get('b'), /Division by zero/);
});

test('prepare writes evaluated values in timeline order and leaves plain documents untouched', () => {
  const plain = [box('f1'), box('f2')];
  const unchanged = prepareParameters(plain, {});
  assert.equal(unchanged.features, plain, 'a document without parameters is not even copied');
  assert.equal(unchanged.failures.size, 0);
  const features = [box('f1', { expressions: { length: 'w' } }), box('f2', { expressions: { width: 'd1 / 2', height: 'h' } })];
  const metadata = meta(user('w', '60 mm'), user('h', 'w / 3'));
  const { features: next, failures, changed } = prepareParameters(features, metadata);
  assert.equal(changed, true);
  assert.equal(failures.size, 0);
  assert.deepEqual([next[0].length, next[1].width, next[1].height], [60, 30, 20]);
  assert.equal(next[0].expressions.length, 'w', 'expressions are kept');
  assert.notEqual(next[0], features[0]);
  assert.deepEqual(features[0].length, 40, 'the input is never changed');
  const again = prepareParameters(next, metadata);
  assert.equal(again.changed, false, 'values already current change nothing');
  assert.equal(again.features, next);
});

test('a sketch dimension driven by an expression goes through the solver; an unsolvable one is a failure', () => {
  const sketch = rectangle(20, 10, { id: 'f1' });
  sketch.constraints.push({ id: 'c5', type: 'length', line: 'e1', value: 20 }, { id: 'c6', type: 'length', line: 'e2', value: 10 });
  sketch.expressions = { 'dim.c5': 'w' };
  const { features: [solved], failures } = prepareParameters([sketch], meta(user('w', '35 mm')));
  assert.equal(failures.size, 0);
  const p = (id) => solved.points.find((point) => point.id === id);
  assert.ok(Math.abs(Math.hypot(p('p2').u - p('p1').u, p('p2').v - p('p1').v) - 35) < 1e-6, 'the line is now 35 mm long');
  assert.equal(solved.constraints.find((c) => c.id === 'c5').value, 35);
  validateFeature(solved);
  const bad = prepareParameters([sketch], meta(user('w', '-5 mm')));
  assert.match(bad.failures.get('f1'), /d\d+ = -5/);
  assert.equal(bad.features[0], sketch, 'the failed sketch keeps its old geometry');
});

test('moves derived from references re-make their transform when an input changes', () => {
  const rotate = { id: 'f2', type: 'move', bodies: ['f1'], moveType: 'rotate', axis: { kind: 'axis', axis: 'z' }, angle: 10, t: [0, 0, 0], r: [0, 0, 10], pivot: [0, 0, 0], expressions: { angle: 'a' } };
  const { features: [, moved], failures } = prepareParameters([box('f1'), rotate], meta(user('a', '90', 'deg')));
  assert.equal(failures.size, 0);
  assert.equal(moved.angle, 90);
  assert.ok(Math.abs(moved.r[2] - 90) < 1e-9, `rotation follows the angle (${moved.r})`);
});

test('user parameter edits: add, update, rename, delete refused while used, move, favourite', () => {
  const features = [box('f1', { expressions: { length: 'width * 2' } })];
  let metadata = {};
  assert.throws(() => editUserParameters(features, metadata, { type: 'add', param: { name: 'd1', unit: 'mm', expression: '1' } }), /name of a model parameter/);
  assert.throws(() => editUserParameters([], metadata, { type: 'add', param: { name: 'd1', unit: 'mm', expression: '1' } }), /reserved for model parameters/);
  assert.throws(() => editUserParameters(features, metadata, { type: 'add', param: { name: 'w', unit: 'mm', expression: '1 +' } }), /w: The expression ends too early/);
  metadata = editUserParameters(features, metadata, { type: 'add', param: { name: 'width', unit: 'mm', expression: ' 20 ', comment: 'plate' } }).metadata;
  metadata = editUserParameters(features, metadata, { type: 'add', param: { name: 'half', unit: 'mm', expression: 'width / 2' } }).metadata;
  assert.deepEqual(metadata.parameters.user, [{ name: 'width', unit: 'mm', expression: '20', comment: 'plate' }, { name: 'half', unit: 'mm', expression: 'width / 2' }]);
  assert.throws(() => editUserParameters(features, metadata, { type: 'add', param: { name: 'width', unit: 'mm', expression: '1' } }), /already exists/);
  assert.throws(() => editUserParameters(features, metadata, { type: 'delete', name: 'width' }), /"width" is used by half, Box 1 \(d1\): change those first/);
  assert.deepEqual(parameterUsers(features, metadata, 'width').map(({ kind, name }) => [kind, name]), [['user', 'half'], ['feature', 'd1']]);
  const renamed = editUserParameters(features, metadata, { type: 'update', name: 'width', changes: { name: 'plate_width' } });
  assert.equal(renamed.metadata.parameters.user[1].expression, 'plate_width / 2');
  assert.equal(renamed.features[0].expressions.length, 'plate_width * 2');
  assert.equal(renameInExpression('w + w2 + 2w + w.5 + sin(w)', 'w', 'x'), 'x + w2 + 2w + x.5 + sin(x)');
  metadata = editUserParameters(features, metadata, { type: 'move', name: 'half', by: -1 }).metadata;
  assert.deepEqual(metadata.parameters.user.map(({ name }) => name), ['half', 'width']);
  metadata = editUserParameters(features, metadata, { type: 'update', name: 'width', changes: { favorite: true } }).metadata;
  assert.equal(metadata.parameters.user[1].favorite, true);
  const freed = editUserParameters([box('f1')], meta(user('lonely', '1')), { type: 'delete', name: 'lonely' });
  assert.equal(freed.metadata.parameters, undefined, 'the last user parameter leaves no parameters entry');
  assert.equal(withUserParameters({ assembly: 1 }, []).assembly, 1);
  const noted = withModelNote({}, 'd1', { favorite: true, comment: ' thickness ' });
  assert.deepEqual(noted.parameters, { favorites: ['d1'], comments: { d1: 'thickness' } });
  assert.equal(withModelNote(noted, 'd1', { favorite: false, comment: '' }).parameters, undefined);
});

test('a model input set from the table: a number, an expression, or a refusal', () => {
  const features = [box('f1'), box('f2')];
  const metadata = meta(user('w', '12 mm'));
  assert.equal(setModelInput(features, metadata, 'f1', 'length', '55').length, 55);
  assert.equal(setModelInput(features, metadata, 'f1', 'length', '55').expressions, undefined);
  const driven = setModelInput(features, metadata, 'f2', 'height', 'w * 2 + d1');
  assert.deepEqual([driven.height, driven.expressions.height], [64, 'w * 2 + d1']);
  assert.throws(() => setModelInput(features, metadata, 'f1', 'length', 'd1 * 2'), /d1: Circular reference/);
  assert.throws(() => setModelInput(features, metadata, 'f1', 'length', 'd4'), /comes later in the timeline/);
  assert.throws(() => setModelInput(features, metadata, 'f1', 'length', ''), /Type a value/);
  assert.throws(() => setModelInput(features, metadata, 'f1', 'nothing', '1'), /no longer exists/);
});

test('feature expressions: equality, validation and pruning', () => {
  const a = box('f1', { length: 10 });
  const b = box('f1', { length: 10, expressions: { length: '5 + 5' } });
  assert.equal(featureEqual(a, b), false, '"10" and "5 + 5" are different recipes');
  assert.equal(featureEqual(b, structuredClone(b)), true);
  validateFeature(b);
  assert.throws(() => validateFeature(box('f1', { expressions: { length: 3 } })), /must be text/);
  assert.throws(() => validateFeature(box('f1', { expressions: [] })), /must be an object/);
  assert.equal(pruneExpressions(box('f1', { expressions: { lift: 'x' } })).expressions, undefined);
  assert.deepEqual(withExpression(a, 'length', 'w').expressions, { length: 'w' });
  assert.equal(withExpression(b, 'length', ' 12 ').expressions, undefined, 'a plain number clears the expression');
});

test('fields read numbers and expressions against the committed document', () => {
  updateParameterContext({ documentId: 'test-1', features: [box('f1')], metadata: meta(user('w', '30 mm'), user('bad', 'nope')) });
  assert.equal(fieldNumber('12'), 12);
  assert.ok(Number.isNaN(fieldNumber('')));
  assert.equal(fieldNumber('w / 2 + d1'), 55);
  assert.ok(Number.isNaN(fieldNumber('w', 'deg')), 'a length in an angle field is no value');
  assert.match(readField('w', 'deg').error, /gives a length/);
  assert.match(readField('bad + 1').error, /"bad" has an error/);
  assert.match(readField('d77').error, /"d77" does not exist/);
  const r = expressionRecorder();
  const feature = r.attach({ ...box('f9'), length: r.num('length', 'w'), width: r.num('width', '7'), lift: undefined });
  assert.deepEqual([feature.length, feature.width, feature.expressions], [30, 7, { length: 'w' }]);
  const r2 = expressionRecorder();
  r2.num('taper', 'w');
  assert.equal(r2.attach(box('f9')).expressions, undefined, 'an expression for an input the feature does not store is dropped');
  const dragged = keepMatchingExpressions({ ...box('f9', { length: 99 }), expressions: { length: 'w', width: '15 * 2' } });
  assert.deepEqual(dragged.expressions, { width: '15 * 2' }, 'a drag that moved the value away from its expression drops it');
});

test('CSV in Fusion\'s column order round-trips user parameters', () => {
  const metadata = meta(user('width', '2', 'in', { comment: 'plate, "wide"', favorite: true }), user('n', '3', ''), user('half', 'width / 2'));
  const csv = userParametersCsv(evaluateParameters([], metadata));
  assert.equal(csv.split('\r\n')[0], 'Name,Unit,Expression,Value,Comments,Favorite');
  assert.equal(csv.split('\r\n')[1], 'width,in,2,2,"plate, ""wide""",true');
  assert.equal(csv.split('\r\n')[3], 'half,mm,width / 2,25.4,,false');
  assert.deepEqual(parseCsv('a,"b,""c"""\r\nd,e\n'), [['a', 'b,"c"'], ['d', 'e']]);
  const imported = importUserParametersCsv([], {}, csv);
  assert.deepEqual(imported.parameters.user, metadata.parameters.user.map((param) => ({ ...param })));
  const updated = importUserParametersCsv([], imported, 'Name,Unit,Expression\nn,,5\nextra,deg,45');
  assert.deepEqual(updated.parameters.user.map(({ name, expression }) => [name, expression]), [['width', '2'], ['n', '5'], ['half', 'width / 2'], ['extra', '45']]);
  assert.throws(() => importUserParametersCsv([], {}, 'Name,Unit,Expression\n2bad,mm,1'), /Row 1: "2bad" is not a valid name/);
  assert.throws(() => importUserParametersCsv([], {}, 'Name,Unit\n'), /no parameters/);
});

test('project files: version 11 only with parameters or expressions; round trip; validation', () => {
  const plain = [box('f1'), box('f2', { lift: 2 })];
  assert.equal(projectVersionFor(plain, {}), 1);
  assert.equal(usesParameters(plain, {}), false);
  assert.equal(projectVersionFor(plain, { parameters: { names: { f2: { length: 'd9' } } } }), 1, 'stored names alone need no new version');
  assert.equal(projectVersionFor(plain, { parameters: { favorites: ['d1'] } }), 1);
  assert.equal(projectVersionFor(plain, meta(user('w', '1'))), 11);
  const driven = [box('f1', { expressions: { length: 'w' } })];
  assert.equal(projectVersionFor(driven, {}), 11);
  const metadata = meta(user('w', '40 mm', 'mm', { comment: 'width' }));
  const text = serializeProject({ name: 'Param', features: driven, metadata }, { now: new Date('2026-11-11T00:00:00Z') });
  assert.match(text, /"version":11/);
  const back = parseProject(text);
  assert.deepEqual(back.features, driven);
  assert.deepEqual(back.metadata, metadata);
  assert.throws(() => parseProject(text.replace('"name":"w"', '"name":"2w"')), /The parameters are invalid: "2w" is not a valid name/);
  assert.throws(() => parseProject(text.replace('"expression":"40 mm"', '"expression":""')), /The parameters are invalid/);
  assert.throws(() => parseProject(text.replace('"version":11', `"version":${PROJECT_VERSION + 1}`)), /newer Idea Foundry/);
  assert.throws(() => validateParameterData({ names: { f1: { length: 'x1' } } }), /invalid or repeated/);
  assert.throws(() => validateParameterData({ names: { f1: { length: 'd1' }, f2: { length: 'd1' } } }), /invalid or repeated/);
  assert.throws(() => validateParameterData({ user: [user('w', '1', 'furlong')] }), /unknown unit/);
  assert.throws(() => validateParameterData({ user: [user('w', '1'), user('w', '2')] }), /already exists/);
  validateParameterData({ user: [user('w', '1', '')], favorites: ['d1'], comments: { d1: 'x' }, names: { f1: { length: 'd1' } } });
});

test('a number set another way than through its expression replaces the expression', async () => {
  const { dropOverriddenExpressions } = await import('../src/parameters.js');
  const features = [box('f1')];
  const metadata = meta(user('w', '30 mm'));
  const typed = box('f2', { length: 30, width: 15, expressions: { length: 'w', width: 'w / 2', height: 'nope' } });
  assert.equal(dropOverriddenExpressions(typed, features, metadata), typed, 'values that match their expressions keep them');
  const dragged = { ...typed, length: 42 };
  assert.deepEqual(dropOverriddenExpressions(dragged, features, metadata).expressions, { width: 'w / 2', height: 'nope' }, 'the dragged input drops its expression; an invalid one stays to report its error');
  assert.equal(dropOverriddenExpressions(box('f3'), features, metadata).expressions, undefined);
});

test('the Solid tab additions merged from main are model parameters too: Thin Extrude, Move Face, Rib and Web', () => {
  const thin = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['a'], operation: 'new', distance: 5, thin: { thickness: 1.5, location: 'side1' } };
  assert.deepEqual(modelParameterSpecs(thin).map(({ path, unit }) => [path, unit]), [['distance', 'mm'], ['thin.thickness', 'mm']]);
  const moveFace = { id: 'f3', type: 'move-face', body: 'f1', faces: [], translation: [1, 2, 3], rotation: { axis: [0, 0, 1], point: [0, 0, 0], angle: 15 } };
  assert.deepEqual(modelParameterSpecs(moveFace).map(({ path, unit }) => [path, unit]), [['translation.0', 'mm'], ['translation.1', 'mm'], ['translation.2', 'mm'], ['rotation.angle', 'deg']]);
  const rib = { id: 'f4', type: 'rib', sketch: 'f1', curves: ['e1'], thickness: 2, thicknessSide: 'symmetric', extent: 'depth', depth: 8 };
  assert.deepEqual(modelParameterSpecs(rib).map(({ path }) => path), ['thickness', 'depth']);
  const { features: [driven] } = prepareParameters([{ ...thin, expressions: { 'thin.thickness': 'wall' } }], meta(user('wall', '2.5 mm')));
  assert.equal(driven.thin.thickness, 2.5);
});

test('Assemble: joint angle, offsets, motion values and limits, and joint origin angle and offsets are model parameters', async () => {
  const joint = { id: 'f5', type: 'joint', motion: 'revolute', components: ['c1', 'c2'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: {}, origin2: {}, angle: 30, offset: [0, 0, 5], drive: { rotate: 45 }, limits: { rotate: { min: -90, max: 90 } } };
  assert.deepEqual(modelParameterSpecs(joint).map(({ path, unit }) => [path, unit]),
    [['angle', 'deg'], ['offset.0', 'mm'], ['offset.1', 'mm'], ['offset.2', 'mm'], ['drive.rotate', 'deg'], ['limits.rotate.min', 'deg'], ['limits.rotate.max', 'deg']]);
  assert.deepEqual(modelParameterSpecs({ id: 'f6', type: 'joint-origin', origin: {}, offset: [1, 2, 3] }).map(({ path }) => path), ['offset.0', 'offset.1', 'offset.2']);
  const { jointOriginOfSession, newSession } = await import('../src/assemble-session.js');
  updateParameterContext({ documentId: 'joints', features: [], metadata: meta(user('lift', '12 mm'), user('turn', '15', 'deg')) });
  const session = { ...newSession('joint-origin'), snap: { origin: { kind: 'snap' } } };
  session.texts = { ...session.texts, angle: 'turn * 2', oz: 'lift' };
  const origin = jointOriginOfSession(session, 'f7');
  assert.deepEqual([origin.angle, origin.offset, origin.expressions], [30, [0, 0, 12], { angle: 'turn * 2', 'offset.2': 'lift' }]);
});
