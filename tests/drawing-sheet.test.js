import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_DRAWINGS, addSheet, addView, deleteSheet, deleteViews, drawingsOf, duplicateSheet, moveView, nextId, paperSize, renameSheet, updateSheet, updateView, usesDrawings, validateDrawings, withDrawings } from '../src/drawing-sheet.js';
import { baseOf, constrainedAt, fittingScale, formatScale, orientationFrame, parseScale, projectedFrame, sheetFrames, stepToward, validateViewRequest, viewRequest, viewScale } from '../src/drawing-views.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';

const near = (actual, expected, tolerance = 1e-12) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= tolerance, `${actual} vs ${expected}`));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const now = new Date(2026, 0, 2);
const base = { kind: 'base', orientation: 'front', scale: 0.5, at: [150, 180], bodies: { mode: 'visible' } };
function sheetWithViews(projection = 'third') {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection, now });
  ({ drawings } = addView(drawings, id, base));
  ({ drawings } = addView(drawings, id, { kind: 'projected', parent: 'v1', step: [1, 0], at: [260, 170] }));
  ({ drawings } = addView(drawings, id, { kind: 'projected', parent: 'v1', step: [0, 1], at: [140, 250] }));
  return { drawings, id };
}

test('standard view frames are right-handed and match the ViewCube faces', () => {
  for (const orientation of ['front', 'back', 'top', 'bottom', 'left', 'right', 'iso-top-right', 'iso-bottom-left']) {
    const frame = orientationFrame(orientation);
    near(cross(frame.right, frame.up), frame.normal, 1e-12);
    assert.ok(Math.abs(dot(frame.right, frame.up)) < 1e-12);
  }
  near(orientationFrame('front').normal, [0, -1, 0]);
  near(orientationFrame('front').up, [0, 0, 1]);
  near(orientationFrame('top').up, [0, 1, 0]);
  const iso = orientationFrame('iso-top-right');
  near(iso.normal, [1, -1, 1].map((v) => v / Math.sqrt(3)), 1e-12);
  assert.ok(iso.up[2] > 0, 'iso views keep Z up');
});

test('third-angle projection places the right view to the right and the top view above', () => {
  const front = orientationFrame('front');
  const right = projectedFrame(front, [1, 0], 'third');
  near(right.normal, orientationFrame('right').normal);
  near(right.up, orientationFrame('right').up);
  near(right.right, orientationFrame('right').right);
  const top = projectedFrame(front, [0, 1], 'third');
  near(top.normal, orientationFrame('top').normal);
  near(top.right, orientationFrame('top').right);
  near(top.up, orientationFrame('top').up);
});

test('first-angle projection places the left view to the right and the bottom view above', () => {
  const front = orientationFrame('front');
  near(projectedFrame(front, [1, 0], 'first').normal, orientationFrame('left').normal);
  near(projectedFrame(front, [1, 0], 'first').right, orientationFrame('left').right);
  const above = projectedFrame(front, [0, 1], 'first');
  near(above.normal, orientationFrame('bottom').normal);
  near(above.up, orientationFrame('bottom').up);
  near(above.right, front.right, 0);
  // A diagonal drag is an isometric view from that corner either way.
  near(projectedFrame(front, [1, 1], 'first').normal, orientationFrame('iso-top-right').normal, 1e-12);
});

test('projected views stay aligned to their parent and move with it', () => {
  let { drawings, id } = sheetWithViews();
  let sheet = drawings.sheets[0];
  assert.deepEqual(sheet.views[1].at, [260, 180], 'a side view takes its parent\'s height');
  assert.deepEqual(sheet.views[2].at, [150, 250], 'a view above takes its parent\'s x');
  assert.deepEqual(constrainedAt(sheet, sheet.views[1], [100, 40]), [150, 180], 'a side view never crosses to the other side');
  drawings = moveView(drawings, id, 'v2', [300, 10]);
  assert.deepEqual(drawings.sheets[0].views[1].at, [300, 180]);
  drawings = moveView(drawings, id, 'v1', [160, 170]);
  sheet = drawings.sheets[0];
  assert.deepEqual(sheet.views[0].at, [160, 170]);
  assert.deepEqual(sheet.views[1].at, [310, 170]);
  assert.deepEqual(sheet.views[2].at, [160, 240]);
  // A new scale keeps the projected views' distances in proportion.
  drawings = updateView(drawings, id, 'v1', { scale: 1 });
  sheet = drawings.sheets[0];
  assert.deepEqual(sheet.views[1].at, [460, 170]);
  assert.equal(viewScale(sheet, sheet.views[2]), 1);
  assert.equal(baseOf(sheet, sheet.views[2]).id, 'v1');
  const frames = sheetFrames(sheet);
  near(frames.get('v2').normal, [1, 0, 0]);
  near(frames.get('v3').normal, [0, 0, 1]);
});

test('deleting a view deletes the views projected from it', () => {
  const { drawings, id } = sheetWithViews();
  const { drawings: after, removed } = deleteViews(drawings, id, ['v1']);
  assert.deepEqual(removed.sort(), ['v1', 'v2', 'v3']);
  assert.equal(after.sheets[0].views.length, 0);
  assert.equal(deleteViews(drawings, id, ['v2']).drawings.sheets[0].views.length, 2);
});

test('sheets can be added, renamed, duplicated, resized and deleted', () => {
  let { drawings, id } = sheetWithViews();
  assert.equal(drawings.sheets[0].name, 'Sheet 1');
  assert.equal(drawings.sheets[0].title.date, '2026-01-02');
  assert.deepEqual(paperSize(drawings.sheets[0]), [420, 297]);
  drawings = renameSheet(drawings, id, '  Bracket   layout ');
  assert.equal(drawings.sheets[0].name, 'Bracket layout');
  assert.throws(() => renameSheet(drawings, id, '   '), /needs a name/);
  const copy = duplicateSheet(drawings, id);
  assert.equal(copy.drawings.sheets.length, 2);
  assert.equal(copy.drawings.sheets[1].name, 'Bracket layout copy');
  assert.equal(copy.drawings.sheets[1].views.length, 3);
  assert.notEqual(copy.id, id);
  drawings = updateSheet(copy.drawings, copy.id, { size: 'ANSI B', orientation: 'portrait', projection: 'first', title: { partNumber: 'P-100', drawnBy: 'Drafter' } });
  const resized = drawings.sheets[1];
  assert.deepEqual(paperSize(resized), [279.4, 431.8]);
  assert.equal(resized.title.partNumber, 'P-100');
  assert.equal(resized.projection, 'first');
  drawings = deleteSheet(drawings, id);
  assert.deepEqual(drawings.sheets.map((sheet) => sheet.id), [copy.id]);
  const next = addSheet(drawings, { size: 'ANSI A' });
  assert.equal(next.drawings.sheets[1].projection, 'third', 'ANSI sheets default to third angle');
  assert.equal(addSheet(EMPTY_DRAWINGS, { size: 'A4' }).drawings.sheets[0].projection, 'first', 'ISO sheets default to first angle');
});

test('validation refuses what the app could not have made', () => {
  const { drawings } = sheetWithViews();
  const broken = (change) => { const copy = structuredClone(drawings); change(copy.sheets[0]); return () => validateDrawings(copy); };
  assert.throws(broken((sheet) => { sheet.size = 'A9'; }), /unknown size/);
  assert.throws(broken((sheet) => { sheet.views[0].scale = 0; }), /invalid scale/);
  assert.throws(broken((sheet) => { sheet.views[1].parent = 'v9'; }), /not before it/);
  assert.throws(broken((sheet) => { sheet.views[1].step = [0, 0]; }), /direction/);
  assert.throws(broken((sheet) => { sheet.views[0].orientation = 'current'; }), /model orientation/);
  assert.throws(broken((sheet) => { sheet.views[0].extra = 1; }), /unknown setting/);
  assert.throws(broken((sheet) => { sheet.views.push({ ...sheet.views[0] }); }), /repeats the view id/);
  assert.equal(drawingsOf({ drawings: { sheets: 'no' } }), EMPTY_DRAWINGS);
});

test('scales parse, format and fit', () => {
  assert.equal(parseScale('1:2'), 0.5);
  assert.equal(parseScale('2:1'), 2);
  assert.equal(parseScale('1/5'), 0.2);
  assert.equal(parseScale('0,25'), 0.25);
  assert.ok(Number.isNaN(parseScale('one to two')));
  assert.ok(Number.isNaN(parseScale('0')));
  assert.equal(formatScale(0.5), '1:2');
  assert.equal(formatScale(2), '2:1');
  assert.equal(formatScale(0.4), '1:2.5');
  assert.equal(fittingScale([400, 100], [150, 150]), 1 / 5);
  assert.equal(fittingScale([10, 10], [150, 150]), 10);
  assert.deepEqual(stepToward([0, 0], [10, 1]), [1, 0]);
  assert.deepEqual(stepToward([0, 0], [10, 9]), [1, 1]);
  assert.deepEqual(stepToward([0, 0], [-1, -10]), [0, -1]);
});

test('view requests are checked on both sides', () => {
  const request = viewRequest(orientationFrame('front'), ['b1']);
  near(validateViewRequest(request).up, [0, 0, 1]);
  assert.throws(() => validateViewRequest({ ...request, right: [0, -1, 0] }), /right angles/);
  assert.throws(() => validateViewRequest({ ...request, bodies: [1] }), /body ids/);
});

test('a project with sheets is version 20 and round-trips; one without is written as before', () => {
  const features = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5 }];
  const { drawings } = sheetWithViews();
  assert.equal(projectVersionFor(features, {}), 1);
  assert.equal(usesDrawings(withDrawings({}, EMPTY_DRAWINGS)), false);
  assert.deepEqual(withDrawings({ drawings: drawings }, EMPTY_DRAWINGS), {}, 'no sheets: no key');
  const metadata = withDrawings({}, drawings);
  assert.equal(projectVersionFor(features, metadata), 20);
  const text = serializeProject({ name: 'Bracket', features, metadata }, { now });
  assert.match(text, /"version":20/);
  const opened = parseProject(text);
  assert.deepEqual(opened.metadata.drawings, drawings);
  const plain = serializeProject({ name: 'Bracket', features, metadata: {} }, { now });
  assert.match(plain, /"version":1,/);
  assert.doesNotMatch(plain, /drawings/);
  const bad = structuredClone(metadata);
  bad.drawings.sheets[0].views[0].hidden = 'sometimes';
  assert.throws(() => serializeProject({ name: 'Bracket', features, metadata: bad }), /drawings are invalid/);
});

test('a version-19 file is refused with a clear message, and sheets keep a project at version 20 whatever else it uses', () => {
  const features = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5 }];
  const text = serializeProject({ name: 'Bracket', features, metadata: {} }, { now });
  // Version 19 is another addition (sketch text) this build does not know: its entities would be lost, so the file is not opened.
  assert.throws(() => parseProject(text.replace('"version":1,', '"version":19,')), /file version 19\), which this one cannot read\. Update the app/);
  assert.throws(() => parseProject(text.replace('"version":1,', `"version":${PROJECT_VERSION + 1},`)), /newer Idea Foundry/);
  for (const version of [1, 18, 20]) assert.equal(parseProject(text.replace('"version":1,', `"version":${version},`)).features.length, 1, `version ${version} opens`);
  // The drawings check comes first: a project with sheets and an Extrude with targets (18) is 20.
  const extrude = { id: 'f2', type: 'extrude', targets: ['f1'] };
  assert.equal(projectVersionFor([...features, extrude], {}), 18);
  assert.equal(projectVersionFor([...features, extrude], withDrawings({}, sheetWithViews().drawings)), 20);
});

test('ids handed out are never reused: explicit ids, and nextId above a high-water mark', () => {
  let { drawings, id: sheet } = addSheet(EMPTY_DRAWINGS, { now });
  assert.equal(sheet, 's1');
  const base = { kind: 'base', orientation: 'front', scale: 1, at: [100, 100], bodies: { mode: 'visible' } };
  ({ drawings } = addView(drawings, sheet, base));
  ({ drawings } = addView(drawings, sheet, base));
  assert.deepEqual(drawings.sheets[0].views.map((view) => view.id), ['v1', 'v2']);
  ({ drawings } = deleteViews(drawings, sheet, ['v2']));
  // Without a mark the next free number would be 2 again; with the caller's mark (2 was handed out) it is 3.
  assert.equal(nextId(drawings.sheets[0].views, 'v'), 'v2');
  const id = nextId(drawings.sheets[0].views, 'v', 2);
  assert.equal(id, 'v3');
  const made = addView(drawings, sheet, base, { id });
  assert.equal(made.id, 'v3');
  assert.throws(() => addView(made.drawings, sheet, base, { id: 'v3' }), /cannot be used/);
  assert.throws(() => addView(made.drawings, sheet, base, { id: 'view' }), /cannot be used/);
  assert.equal(addSheet(made.drawings, { now, id: nextId(made.drawings.sheets, 's', 4) }).id, 's5');
  assert.equal(duplicateSheet(made.drawings, sheet, { id: 's9' }).id, 's9');
  assert.throws(() => duplicateSheet(made.drawings, sheet, { id: 's1' }), /cannot be used/);
});
