// Inspect > Bill of Materials, the panel's presentation rules (bom-view.js; docs/BOM.md, "The panel"): the docked view's place and
// width, rows found again by identity after a redraw, the short notes and the one note for missing materials, the remembered view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billOfMaterials } from '../src/bom.js';
import { BOM_VIEW_KEY, DOCK_WIDTH, anchoredScroll, clampDockWidth, dockPlacement, maxDockWidth, missingMaterials, readBomView, resizeByKey, resolveRow, rowBodies, rowStep, rowTokens, shortNotes, topAnchor, writeBomView } from '../src/bom-view.js';

const row = (key, placements, rest = {}) => ({ key, name: key, placements, notes: [], massProblem: null, otherProblems: [], missingBodies: [], ...rest });
const at = (component, bodies) => ({ component, name: component ?? bodies[0], bodies });
const drawn = (rows) => rows.map((r) => ({ key: r.key, tokens: rowTokens(r) }));

test('the docked view is a column at the left of the canvas, leaving most of it visible; a sheet along the bottom when narrow', () => {
  // 1280 x 720 window: a canvas of about 1050 x 520 beside the Browser, below the ribbon.
  const area = { left: 230, top: 130, width: 1050, height: 520 };
  const spot = dockPlacement(area, DOCK_WIDTH.initial);
  assert.equal(spot.narrow, false);
  assert.equal(spot.left, area.left + 8);
  assert.equal(spot.width, 340);
  assert.ok(spot.top >= area.top + 40, 'clear of the selection-mode buttons');
  assert.ok(spot.top + spot.height <= area.top + area.height, 'inside the canvas');
  assert.ok((spot.width * spot.height) / (area.width * area.height) < 0.35, 'most of the canvas stays visible');
  // Widths are clamped to what the canvas can give, leaving at least 200 px of canvas beside the column.
  assert.equal(clampDockWidth(10, 1050), DOCK_WIDTH.min);
  assert.equal(clampDockWidth(5000, 1050), DOCK_WIDTH.max);
  assert.equal(clampDockWidth(5000, 700), 700 - 200 - 16);
  assert.equal(clampDockWidth(Number.NaN, 1050), DOCK_WIDTH.initial);
  assert.equal(maxDockWidth(300), DOCK_WIDTH.min, 'never narrower than the minimum');
  const narrow = dockPlacement({ left: 0, top: 100, width: 390, height: 600 }, 500);
  assert.equal(narrow.narrow, true);
  assert.deepEqual([narrow.left, narrow.width], [8, 374]);
  assert.ok(narrow.top >= 100 + 8 && narrow.top + narrow.height <= 700, 'the sheet is inside the canvas');
});

test('the resize handle takes the arrow keys (Shift for bigger steps), Home and End', () => {
  assert.equal(resizeByKey(340, 1050, { key: 'ArrowRight' }), 356);
  assert.equal(resizeByKey(340, 1050, { key: 'ArrowLeft', shiftKey: true }), 276);
  assert.equal(resizeByKey(270, 1050, { key: 'ArrowLeft', shiftKey: true }), DOCK_WIDTH.min);
  assert.equal(resizeByKey(340, 1050, { key: 'Home' }), DOCK_WIDTH.min);
  assert.equal(resizeByKey(340, 1050, { key: 'End' }), maxDockWidth(1050));
  assert.equal(resizeByKey(340, 1050, { key: 'a' }), null);
});

test('a redraw finds the row again by key, by a placement it keeps, or else its nearest surviving neighbour', () => {
  const a = row('A', [at('c1', ['f1'])]);
  const b = row('B', [at('c2', ['f2']), at('c3', ['f3:f2'])]);
  const c = row('C', [at(null, ['r1'])]);
  const d = row('D', [at('c4', ['f4'])]);
  const before = drawn([a, b, c, d]);
  assert.equal(resolveRow('B', before, [a, b, c, d]), b, 'the same key');
  // B's volume changed (a new key), its placements did not.
  const b2 = row('B2', [at('c2', ['f2']), at('c3', ['f3:f2'])]);
  assert.equal(resolveRow('B', before, [a, b2, c, d]), b2);
  // The marker moved before B and C existed: the next survivor after B is D; with D gone too, the one before it, A.
  assert.equal(resolveRow('B', before, [a, d]), d);
  assert.equal(resolveRow('C', before, [a]), a);
  assert.equal(resolveRow('B', before, []), null);
  assert.equal(resolveRow('X', before, [a]), null, 'a key never drawn');
  assert.deepEqual(rowTokens(c), ['k:C', 'b:r1']);
  assert.deepEqual(rowBodies(b), ['f2', 'f3:f2']);
});

test('the reader keeps their place: the row at the top of the view and how far down it starts', () => {
  const rows = [{ key: 'A', top: 0, bottom: 20 }, { key: 'B', top: 20, bottom: 40 }, { key: 'C', top: 40, bottom: 60 }];
  assert.deepEqual(topAnchor(rows, 0), { key: 'A', offset: 0 });
  assert.deepEqual(topAnchor(rows, 25), { key: 'B', offset: -5 });
  assert.equal(topAnchor(rows, 100), null);
  // B now starts at 120 (rows were added above it): scroll to 125, within range.
  assert.equal(anchoredScroll(120, -5, 400), 125);
  assert.equal(anchoredScroll(120, -5, 50), 50);
  assert.equal(anchoredScroll(0, 10, 400), 0);
});

test('Up, Down, Home and End move between rows and stop at the ends', () => {
  assert.equal(rowStep(0, 3, 'ArrowDown'), 1);
  assert.equal(rowStep(2, 3, 'ArrowDown'), 2);
  assert.equal(rowStep(0, 3, 'ArrowUp'), 0);
  assert.equal(rowStep(1, 3, 'Home'), 0);
  assert.equal(rowStep(1, 3, 'End'), 2);
  assert.equal(rowStep(1, 3, 'Enter'), null);
  assert.equal(rowStep(0, 0, 'ArrowDown'), null);
});

test('missing materials are said once for the bill; each row keeps a short note, and other problems stay in full', () => {
  const ROOT = { id: 'root', name: 'Root', parent: null, hidden: false, color: null };
  const mesh = { bodies: [{ id: 'b1', volume: 1000 }, { id: 'b2', volume: 1000 }, { id: 'b3', volume: 1000 }, { id: 'm1', volume: 400, kind: 'mesh' }, { id: 'b4', volume: 1000 }] };
  const metadata = { assembly: { version: 1, components: [ROOT], owners: [] }, materials: { version: 1, custom: [], bodies: { b4: 'pla', m1: 'pla' }, components: {} } };
  const bom = billOfMaterials({ mesh, metadata });
  const missing = missingMaterials(bom);
  assert.deepEqual(missing.bodies, ['b1', 'b2', 'b3']);
  assert.equal(missing.rows.length, 3);
  assert.match(missing.text, /^No physical material: 3 items \(3 bodies\): b1, b2, b3\./);
  assert.deepEqual(shortNotes(bom.rows[0]), ['No physical material on 1 body']);
  assert.ok(!shortNotes(bom.rows[0]).some((note) => /Modify > Physical Material/.test(note)), 'the long text is not repeated per row');
  assert.match(shortNotes(bom.rows[3]).join(' '), /^No mass: m1 is a mesh body/);
  assert.deepEqual(shortNotes(bom.rows[4]), []);
  // The bill itself is unchanged: totals stay incomplete, and the CSV notes keep the full text (bom.test.js).
  assert.equal(bom.totals.complete, false);
  assert.equal(bom.totals.missing, 4);
  assert.match(bom.rows[0].notes.join(' '), /has no physical material \(Modify > Physical Material\)/);
  assert.equal(missingMaterials({ rows: [bom.rows[4]] }), null);
  const many = missingMaterials({ rows: ['p', 'q', 'r', 's', 't'].map((name) => ({ name, missingBodies: [name] })) });
  assert.match(many.text, /p, q, r and 2 more/);
});

test('the view and docked width are remembered per browser, and a broken store gives the defaults', () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(readBomView(storage), { mode: 'dock', width: DOCK_WIDTH.initial });
  writeBomView(storage, { mode: 'full', width: 412.6 });
  assert.equal(store.get(BOM_VIEW_KEY), '{"mode":"full","width":413}');
  assert.deepEqual(readBomView(storage), { mode: 'full', width: 413 });
  store.set(BOM_VIEW_KEY, '{"mode":"sideways","width":"wide"}');
  assert.deepEqual(readBomView(storage), { mode: 'dock', width: DOCK_WIDTH.initial });
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(readBomView(broken), { mode: 'dock', width: DOCK_WIDTH.initial });
  assert.doesNotThrow(() => writeBomView(broken, { mode: 'dock', width: 300 }));
  assert.deepEqual(readBomView(null), { mode: 'dock', width: DOCK_WIDTH.initial });
});
