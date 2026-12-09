import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANALYSIS_COMMANDS, ANALYSIS_EMPTY_TEXT, RETENTION, STATUS, analysisCommand, analysisFolderModel, analysisMenuCommands, commandForShiftShortcut, commandForShortcut, createAnalysisStore, isRetained,
} from '../src/analysis.js';

// A retained command exists only in tests: this build implements Measure, which is transient.
const PROBE = Object.freeze([{ id: 'probe', label: 'Probe', shortcut: 'p', menu: 'inspect', icon: 'i-measure', retention: RETENTION.retained, description: 'test only' }]);
const store = () => createAnalysisStore({ commands: PROBE });
// A document in which references resolve while their geometry exists.
function world(ids) {
  const live = new Set(ids);
  return {
    live,
    resolve: (ref) => (live.has(ref.id) ? { status: 'ok', ref: { ...ref, resolvedAs: `${ref.id}@${[...live].sort().join(',')}` } } : { status: 'missing', reason: `${ref.id} no longer exists` }),
  };
}

test('the registry lists the seventeen implemented Inspect commands with correct retention and one Measure shortcut', () => {
  assert.deepEqual(ANALYSIS_COMMANDS.map((command) => command.id), ['measure','section','interference','centerOfMass','curvatureComb','curvatureMap','environmentMap','isocurve','zebra','draft','accessibility','minimumRadius','designAdvice','componentColors','meshFaceGroups','fastenerStack','findSimilar']);
  assert.deepEqual(ANALYSIS_COMMANDS.filter((command) => command.retention === RETENTION.view).map((command) => command.id), ['componentColors', 'meshFaceGroups'], 'the two display toggles are views, never saved results');
  assert.equal(analysisCommand('fastenerStack').retention, RETENTION.retained);
  assert.equal(analysisCommand('findSimilar').retention, RETENTION.transient);
  assert.equal(commandForShiftShortcut('N')?.id, 'componentColors');
  assert.equal(commandForShiftShortcut('f')?.id, 'meshFaceGroups');
  assert.equal(commandForShortcut('n'), null, 'plain N and F do not trigger the shifted toggles');
  assert.equal(commandForShortcut('f'), null);
  const [measure] = ANALYSIS_COMMANDS;
  assert.equal(measure.retention, RETENTION.transient, 'Measure results are shown while it is open and not saved');
  assert.equal(measure.shortcut, 'i');
  assert.equal(isRetained('measure'), false);
  assert.equal(isRetained('probe', PROBE), true);
  assert.equal(isRetained('section'), true);
  assert.equal(analysisCommand('section').retention, RETENTION.retained);
  assert.deepEqual(analysisMenuCommands('inspect').map((command) => command.label), ['Measure','Section Analysis','Interference','Center of Mass','Curvature Comb Analysis','Curvature Map Analysis','Environment Map Analysis','Isocurve Analysis','Zebra Analysis','Draft Analysis','Accessibility Analysis','Minimum Radius Analysis','Design Advice','Display Component Colors','Display Mesh Face Groups','Fastener Stack Analysis','Find Similar Components']);
  assert.deepEqual(analysisMenuCommands('modify'), []);
  assert.equal(commandForShortcut('I')?.id, 'measure', 'the shortcut ignores case');
  assert.equal(commandForShortcut('z'), null);
  assert.ok(Object.isFrozen(ANALYSIS_COMMANDS) && ANALYSIS_COMMANDS.every(Object.isFrozen));
  const ids = ANALYSIS_COMMANDS.map((command) => command.id);
  const keys = ANALYSIS_COMMANDS.map((command) => command.shortcut).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(ANALYSIS_COMMANDS.every((command) => command.label && command.description && !('planned' in command) && !('disabled' in command)), 'no placeholder entries');
});

test('a transient command cannot create retained items; nothing is stored for Measure', () => {
  const real = createAnalysisStore();
  assert.throws(() => real.create({ command: 'measure', refs: [{ id: 'f1' }] }), /transient and are not saved/);
  assert.throws(() => real.create({ command: 'unknown' }), /Unknown analysis command/);
  assert.equal(real.size, 0);
  assert.deepEqual(real.list(), []);
});

test('items get stable ids that are never reused, and can be shown, hidden, edited and deleted', () => {
  const analyses = store();
  const changes = [];
  const stop = analyses.subscribe(() => changes.push(analyses.revision));
  const a = analyses.create({ command: 'probe', refs: [{ id: 'f1' }], params: { depth: 2 } });
  const b = analyses.create({ command: 'probe', refs: [{ id: 'f2' }], name: 'Mine' });
  assert.deepEqual([a.id, b.id], ['analysis-1', 'analysis-2']);
  assert.equal(a.name, 'Probe 1');
  assert.equal(b.name, 'Mine');
  assert.equal(a.visible, true);
  assert.equal(a.status, STATUS.current);

  analyses.hide(a.id);
  assert.equal(analyses.get(a.id).visible, false);
  assert.deepEqual(analyses.visible().map((item) => item.id), [b.id]);
  analyses.show(a.id);
  assert.equal(analyses.toggle(a.id), false);
  assert.equal(analyses.toggle(a.id), true);

  const edited = analyses.edit(a.id, { name: 'Renamed', params: { depth: 5 }, refs: [{ id: 'f9' }] });
  assert.equal(edited.name, 'Renamed');
  assert.deepEqual(edited.params, { depth: 5 });
  assert.deepEqual(edited.refs, [{ id: 'f9' }], 'editing changes what the user wants analysed');
  assert.equal(edited.revision, 2);

  analyses.remove(b.id);
  assert.equal(analyses.get(b.id), null);
  assert.equal(analyses.create({ command: 'probe' }).id, 'analysis-3', 'a deleted id is not handed out again');
  assert.throws(() => analyses.show(b.id), /no analysis analysis-2/);
  assert.throws(() => analyses.remove('nope'), /no analysis/);
  assert.ok(changes.length >= 8 && changes.every((value, index) => index === 0 || value > changes[index - 1]), 'every change bumps the revision');
  stop();
  const before = changes.length;
  analyses.hide(a.id);
  assert.equal(changes.length, before, 'an unsubscribed listener hears nothing');
  assert.equal(analyses.visible().length, 1);
});

test('returned items are copies and the original references cannot be rewritten', () => {
  const analyses = store();
  const item = analyses.create({ command: 'probe', refs: [{ id: 'f1', at: [1, 2, 3] }] });
  item.refs[0].id = 'tampered';
  item.refs.push({ id: 'extra' });
  assert.deepEqual(analyses.get(item.id).refs, [{ id: 'f1', at: [1, 2, 3] }]);
  const inner = analyses.get(item.id).refs[0];
  inner.at.push(99);
  assert.deepEqual(analyses.get(item.id).refs[0].at, [1, 2, 3]);
});

test('an upstream change makes an item stale or ambiguous without touching its original references, and Undo brings it back', () => {
  const analyses = store();
  const document = world(['f1', 'f2']);
  const item = analyses.create({ command: 'probe', refs: [{ id: 'f1' }, { id: 'f2' }] });
  assert.equal(analyses.reconcile('doc-1', document.resolve), true, 'the first reconcile fills in the resolved references');
  assert.equal(analyses.get(item.id).status, STATUS.current);
  assert.deepEqual(analyses.get(item.id).resolved.map((ref) => ref.resolvedAs), ['f1@f1,f2', 'f2@f1,f2']);
  assert.equal(analyses.documentToken, 'doc-1');
  assert.equal(analyses.reconcile('doc-1b', document.resolve), false, 'nothing changed: nothing to publish');

  const token = analyses.begin(item.id);
  assert.equal(analyses.complete(token, { distance: 4 }), true);
  assert.deepEqual(analyses.get(item.id).result, { distance: 4 });

  document.live.delete('f2'); // an upstream edit removed what f2 pointed at
  assert.equal(analyses.reconcile('doc-2', document.resolve), true);
  const stale = analyses.get(item.id);
  assert.equal(stale.status, STATUS.stale);
  assert.equal(stale.reason, 'f2 no longer exists');
  assert.equal(stale.result, null, 'a result never outlives the references it came from');
  assert.deepEqual(stale.refs, [{ id: 'f1' }, { id: 'f2' }], 'the original references are untouched');
  assert.deepEqual(stale.resolved.map((ref) => ref.id), ['f1', 'f2'], 'the last good resolution is kept for display');

  document.live.add('f2'); // Undo: the geometry is back
  assert.equal(analyses.reconcile('doc-3', document.resolve), true);
  const restored = analyses.get(item.id);
  assert.equal(restored.status, STATUS.current, 'Undo restores the analysis without re-picking anything');
  assert.deepEqual(restored.refs, [{ id: 'f1' }, { id: 'f2' }]);
  assert.deepEqual(restored.resolved.map((ref) => ref.resolvedAs), ['f1@f1,f2', 'f2@f1,f2']);

  const ambiguous = (ref) => (ref.id === 'f1' ? { status: 'ambiguous', reason: 'f1 now matches two faces' } : { status: 'ok', ref });
  analyses.reconcile('doc-4', ambiguous);
  assert.equal(analyses.get(item.id).status, STATUS.ambiguous);
  assert.equal(analyses.get(item.id).reason, 'f1 now matches two faces');
  analyses.reconcile('doc-5', (ref) => (ref.id === 'f1' ? { status: 'ambiguous' } : { status: 'missing', reason: 'gone' }));
  assert.equal(analyses.get(item.id).status, STATUS.stale, 'a missing reference outranks an ambiguous one');
  assert.equal(analyses.get(item.id).reason, 'gone');
  analyses.reconcile('doc-6', document.resolve);
  assert.equal(analyses.get(item.id).status, STATUS.current);
});

test('latest-only results: a newer request, an edit, a document change or a delete cancels the one in flight', () => {
  const analyses = store();
  const document = world(['f1']);
  const item = analyses.create({ command: 'probe', refs: [{ id: 'f1' }] });
  analyses.reconcile('doc-1', document.resolve);

  const first = analyses.begin(item.id);
  const second = analyses.begin(item.id);
  assert.equal(analyses.isCurrent(first), false, 'a newer request supersedes the older');
  assert.equal(analyses.complete(first, { value: 'old' }), false);
  assert.equal(analyses.get(item.id).result, null);
  assert.equal(analyses.complete(second, { value: 'new' }), true);
  assert.deepEqual(analyses.get(item.id).result, { value: 'new' });

  const beforeEdit = analyses.begin(item.id);
  analyses.edit(item.id, { params: { depth: 1 } });
  assert.equal(analyses.complete(beforeEdit, { value: 'for the old parameters' }), false, 'an edit cancels what was computed for the old version');
  assert.equal(analyses.get(item.id).result, null);

  const beforeChange = analyses.begin(item.id);
  analyses.reconcile('doc-2', document.resolve);
  assert.equal(analyses.complete(beforeChange, { value: 'from the old document' }), false, 'a document change cancels in-flight work, even when the item itself is unchanged');

  const beforeCancel = analyses.begin(item.id);
  analyses.cancelRequests(item.id);
  assert.equal(analyses.complete(beforeCancel, {}), false);
  const beforeAll = analyses.begin(item.id);
  analyses.cancelAll();
  assert.equal(analyses.isCurrent(beforeAll), false);

  const beforeDelete = analyses.begin(item.id);
  analyses.remove(item.id);
  assert.equal(analyses.complete(beforeDelete, {}), false, 'a deleted item receives nothing');
  assert.equal(analyses.isCurrent({ id: 'analysis-404', serial: 1, revision: 1 }), false);
});

test('the Browser folder says honestly when it holds nothing and lists retained items with their state', () => {
  assert.deepEqual(analysisFolderModel([]), { empty: true, message: ANALYSIS_EMPTY_TEXT, rows: [] });
  assert.match(ANALYSIS_EMPTY_TEXT, /Measure, Interference and Design Advice results are temporary and are not saved/);
  assert.equal(analysisFolderModel(createAnalysisStore().list()).empty, true, 'Measure leaves the folder empty');

  const analyses = store();
  const document = world(['f1']);
  analyses.create({ command: 'probe', refs: [{ id: 'f1' }], name: 'One' });
  analyses.create({ command: 'probe', refs: [{ id: 'gone' }], name: 'Two' });
  analyses.hide('analysis-1');
  analyses.reconcile('doc', document.resolve);
  const folder = analysisFolderModel(analyses.list());
  assert.equal(folder.empty, false);
  assert.equal(folder.message, '');
  assert.deepEqual(folder.rows.map((row) => [row.id, row.name, row.visible, row.status, row.editable]), [
    ['analysis-1', 'One', false, 'current', true], ['analysis-2', 'Two', true, 'stale', true],
  ]);
  assert.match(folder.rows[1].statusText, /no longer exists/);
});

test('a geometry revision invalidates completed results even when reference ids remain identical', () => {
  const analyses = store();
  const item = analyses.create({ command: 'probe', refs: [{ id: 'face' }] });
  const resolve = (ref) => ({ status: 'ok', ref });
  analyses.reconcile('before-resize', resolve);
  analyses.complete(analyses.begin(item.id), { area: 100 });
  assert.equal(analyses.reconcile('after-resize', resolve), true);
  assert.equal(analyses.get(item.id).result, null, 'the same face id can describe a different surface after an edit');
  analyses.reconcile('removed', () => ({ status: 'missing' }));
  assert.deepEqual(analyses.visible(), [], 'unresolved analyses never draw obsolete geometry');
});
