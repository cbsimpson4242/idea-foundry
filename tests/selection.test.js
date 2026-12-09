import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boxKind, boxPartKinds, boxSelect, candidateStack, chooseCandidate, cycleNext, defaultSelectOptions, describeSelection, emptySelection, isSelected, itemHitsRect,
  kindsInSelection, mergeSelection, normalizeRect, pickId, rankOf, segmentHitsRect, selectionSize, sameSelection, setFilter,
  selectableEdges, setThrough, triangleHitsRect, vertexKey, vertexRecords,
} from '../src/selection.js';

const only = (...ids) => ids.reduce((options, id) => setFilter(options, id, true), ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch']
  .reduce((options, id) => setFilter(options, id, false), defaultSelectOptions()));
const candidate = (kind, key, depth) => ({ kind, key, depth });

test('every filter is on by default and each can be turned off and on', () => {
  const options = defaultSelectOptions();
  assert.deepEqual(options.filters, { bodies: true, components: true, faces: true, edges: true, vertices: true, sketch: true, construction: true, canvases: true });
  assert.deepEqual(Object.keys(options).sort(), ['filters', 'through'], 'filters and Through are the whole option set: there is no priority');
  assert.equal(options.through, false);
  const off = setFilter(options, 'edges', false);
  assert.equal(off.filters.edges, false);
  assert.equal(options.filters.edges, true, 'options are not mutated');
  assert.equal(setFilter(off, 'edges', true).filters.edges, true);
  assert.equal(setFilter(options, 'nonsense', false), options);
  assert.equal(setThrough(options, true).through, true);
});

test('a box takes bodies; components only when Bodies is off and Components is on; sub-objects otherwise', () => {
  assert.equal(boxKind(defaultSelectOptions()), 'body', 'by default a box takes bodies');
  assert.equal(boxKind(only('bodies')), 'body');
  assert.equal(boxKind(setFilter(defaultSelectOptions(), 'bodies', false)), 'component', 'Bodies off, Components on: the opt-in');
  assert.equal(boxKind(only('components')), 'component');
  assert.equal(boxKind(only('faces', 'edges', 'vertices', 'sketch')), null, 'without Bodies or Components a box takes no whole bodies');
  assert.equal(boxKind(only()), null);
  // Only then does it take the enabled sub-objects: never beside a body or a component.
  assert.deepEqual(boxPartKinds(defaultSelectOptions()), []);
  assert.deepEqual(boxPartKinds(setFilter(defaultSelectOptions(), 'bodies', false)), [], 'Components on: components, still no faces');
  assert.deepEqual(boxPartKinds(only('faces', 'edges', 'vertices', 'sketch')), ['face', 'edge', 'vertex', 'sketch']);
  assert.deepEqual(boxPartKinds(only('edges', 'sketch')), ['edge', 'sketch'], 'the Edges mode');
  assert.deepEqual(boxPartKinds(only()), []);
});

test('a plain click chooses by kind rank, then depth', () => {
  const stack = [candidate('face', 'f', 5), candidate('body', 'b', 5), candidate('edge', 'e', 6), candidate('vertex', 'v', 6.5), candidate('sketch', 's', 4)];
  const options = defaultSelectOptions();
  assert.equal(chooseCandidate(stack, options).kind, 'vertex');
  assert.equal(chooseCandidate(stack, setFilter(options, 'vertices', false)).kind, 'edge');
  assert.equal(chooseCandidate(stack, setFilter(setFilter(options, 'vertices', false), 'edges', false)).kind, 'sketch');
  assert.equal(chooseCandidate(stack, only('faces', 'bodies')).kind, 'face');
  assert.equal(chooseCandidate(stack, only('bodies')).kind, 'body', 'with Faces off a click falls back to the body');
  assert.equal(chooseCandidate([candidate('body', 'b', 5), candidate('component', 'c', 5)], only('bodies', 'components')).kind, 'body', 'Bodies come before Components');
  assert.equal(chooseCandidate([candidate('body', 'b', 5), candidate('component', 'c', 5)], only('components')).kind, 'component', 'with Bodies off a click falls back to the component');
  assert.equal(chooseCandidate([candidate('component', 'c', 5), candidate('body', 'b', 5), candidate('face', 'f', 5)], defaultSelectOptions()).kind, 'face', 'a default click on a solid takes its face, whatever order the candidates arrive in');
  assert.equal(chooseCandidate(stack, only('faces')).key, 'f');
  assert.equal(chooseCandidate(stack, only('components')), null, 'nothing enabled is under the pointer');
  // Two faces: the nearer one wins even when the farther is listed first.
  assert.equal(chooseCandidate([candidate('face', 'far', 9), candidate('face', 'near', 3)], options).key, 'near');
  assert.equal(rankOf('vertex') < rankOf('edge') && rankOf('edge') < rankOf('sketch') && rankOf('sketch') < rankOf('face'), true);
  assert.equal(rankOf('face') < rankOf('body') && rankOf('body') < rankOf('component'), true);
});

test('the select-through stack is front to back, one entry per entity, filters respected', () => {
  const found = [candidate('face', 'back', 20), candidate('body', 'b', 10), candidate('face', 'front', 10), candidate('face', 'front', 10), candidate('edge', 'e', 12)];
  const stack = candidateStack(found, defaultSelectOptions());
  assert.deepEqual(stack.map(pickId), ['face:front', 'body:b', 'edge:e', 'face:back']);
  assert.deepEqual(candidateStack(found, only('faces')).map(pickId), ['face:front', 'face:back']);
});

test('stepping through overlapping geometry walks the stack and wraps', () => {
  const stack = [candidate('face', 'a', 1), candidate('face', 'b', 2), candidate('face', 'c', 3)];
  const empty = emptySelection();
  let step = cycleNext(stack, null, empty);
  assert.equal(step.candidate.key, 'a');
  step = cycleNext(stack, step.memory, empty);
  assert.equal(step.candidate.key, 'b');
  step = cycleNext(stack, step.memory, empty);
  step = cycleNext(stack, step.memory, empty);
  assert.equal(step.candidate.key, 'a', 'wraps around');
  // A changed stack at the same spot starts again.
  const other = [candidate('face', 'x', 1), candidate('face', 'y', 2)];
  assert.equal(cycleNext(other, step.memory, empty).candidate.key, 'x');
  // Starting at a spot whose front item is already selected moves to the one behind it.
  const selected = { ...emptySelection(), face: ['a'] };
  assert.equal(cycleNext(stack, null, selected).candidate.key, 'b');
  assert.deepEqual(cycleNext([], null, empty), { candidate: null, memory: null });
  assert.equal(cycleNext([candidate('face', 'only', 1)], null, empty).candidate.key, 'only');
});

test('picks replace, add, or toggle within a mixed selection', () => {
  const base = { ...emptySelection(), face: ['f1'], edge: ['e1'], body: ['b1'] };
  const replaced = mergeSelection(base, [{ kind: 'vertex', key: 'v1' }], 'replace');
  assert.deepEqual(replaced, { ...emptySelection(), vertex: ['v1'] });
  const added = mergeSelection(base, [{ kind: 'face', key: 'f2' }, { kind: 'face', key: 'f1' }, { kind: 'sketch', key: 's|1' }], 'add');
  assert.deepEqual(added.face, ['f1', 'f2']);
  assert.deepEqual(added.sketch, ['s|1']);
  assert.deepEqual(added.edge, ['e1'], 'other kinds are kept');
  const toggled = mergeSelection(base, [{ kind: 'face', key: 'f1' }, { kind: 'face', key: 'f2' }], 'toggle');
  assert.deepEqual(toggled.face, ['f2']);
  assert.deepEqual(base.face, ['f1'], 'the current selection is not mutated');
  assert.equal(selectionSize(added), 5);
  assert.equal(isSelected(added, { kind: 'edge', key: 'e1' }), true);
  assert.equal(isSelected(added, { kind: 'edge', key: 'nope' }), false);
  assert.equal(sameSelection(base, mergeSelection(base, [], 'add')), true);
  assert.equal(sameSelection(base, replaced), false);
  assert.deepEqual(kindsInSelection(added), ['body', 'face', 'edge', 'sketch']);
});

test('the selection is summarised in plain words', () => {
  assert.equal(describeSelection(emptySelection()), '');
  assert.equal(describeSelection({ ...emptySelection(), face: ['a'], edge: ['b', 'c'], vertex: ['d'], sketch: ['e', 'f'], component: ['g'], body: ['h', 'i'] }),
    '2 bodies, 1 component, 1 face, 2 edges, 1 vertex, 2 sketch curves');
});

test('vertices are exact straight and curved edge endpoints, one per place and body', () => {
  const edge = (key, body, a, b, line = true) => ({ key, body, a, b, points: line ? [...a, ...b] : [...a, 1, 1, 1, ...b] });
  const mesh = { edges: [edge('e1', 'f1', [0, 0, 0], [10, 0, 0]), edge('e2', 'f1', [10, 0, 0], [10, 10, 0]), edge('e3', 'f2', [0, 0, 0], [5, 0, 0]), edge('arc', 'f1', [0, 0, 0], [3, 3, 3], false)] };
  const records = vertexRecords(mesh);
  assert.deepEqual(records.map((record) => record.key).sort(), [vertexKey('f1', [0, 0, 0]), vertexKey('f1', [10, 0, 0]), vertexKey('f1', [10, 10, 0]), vertexKey('f1', [3, 3, 3]), vertexKey('f2', [0, 0, 0]), vertexKey('f2', [5, 0, 0])].sort());
  assert.equal(vertexKey('f1', [0.00001, 1, 2]), vertexKey('f1', [0, 1, 2]), 'keys survive re-tessellation noise');
  assert.deepEqual(vertexRecords(null), []);
});

test('dragging right is a window, dragging left a crossing', () => {
  const window = normalizeRect({ x: 10, y: 40 }, { x: 60, y: 5 });
  assert.deepEqual([window.left, window.top, window.right, window.bottom, window.crossing], [10, 5, 60, 40, false]);
  assert.equal(normalizeRect({ x: 60, y: 5 }, { x: 10, y: 40 }).crossing, true);
});

test('segments and triangles meet a rectangle by clipping, not just by corners', () => {
  const rect = { left: 10, top: 10, right: 30, bottom: 30 };
  assert.equal(segmentHitsRect({ x: 0, y: 20 }, { x: 40, y: 20 }, rect), true, 'passes straight through');
  assert.equal(segmentHitsRect({ x: 0, y: 0 }, { x: 40, y: 0 }, rect), false);
  assert.equal(segmentHitsRect({ x: 0, y: 40 }, { x: 40, y: 0 }, rect), true, 'a diagonal clips the corner');
  assert.equal(segmentHitsRect({ x: 12, y: 12 }, { x: 14, y: 14 }, rect), true, 'wholly inside');
  assert.equal(triangleHitsRect({ x: -50, y: -50 }, { x: 100, y: -50 }, { x: 25, y: 100 }, rect), true, 'rectangle wholly inside the triangle');
  assert.equal(triangleHitsRect({ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }, rect), false);
  assert.equal(triangleHitsRect({ x: 20, y: 20 }, { x: 50, y: 20 }, { x: 20, y: 50 }, rect), true, 'a corner pokes in');
});

const part = (...pts) => ({ type: pts.length === 1 ? 'point' : pts.length === 3 ? 'tri' : 'line', pts: pts.map(([x, y]) => (x === null ? null : { x, y })) });

test('a window needs every part inside, a crossing needs one part touched, behind-camera points never count', () => {
  const rect = normalizeRect({ x: 0, y: 0 }, { x: 100, y: 100 });
  const crossingRect = normalizeRect({ x: 100, y: 100 }, { x: 0, y: 0 });
  const straddling = { kind: 'edge', key: 'e', parts: [part([50, 50], [150, 50])] };
  assert.equal(itemHitsRect(straddling, rect), false);
  assert.equal(itemHitsRect(straddling, crossingRect), true);
  const inside = { kind: 'edge', key: 'i', parts: [part([10, 10], [90, 90])] };
  assert.equal(itemHitsRect(inside, rect), true);
  const mixed = { kind: 'face', key: 'f', parts: [part([10, 10], [20, 10], [10, 20]), part([200, 200], [220, 200], [200, 220])] };
  assert.equal(itemHitsRect(mixed, rect), false, 'one triangle outside spoils a window');
  assert.equal(itemHitsRect(mixed, crossingRect), true);
  const behind = { kind: 'vertex', key: 'v', parts: [part([null, 0])] };
  assert.equal(itemHitsRect(behind, rect), false);
  assert.equal(itemHitsRect(behind, crossingRect), false);
  assert.equal(itemHitsRect({ kind: 'edge', key: 'none', parts: [] }, crossingRect), false);
  // The bounds shortcut agrees with the exact test.
  const bounded = { ...straddling, bounds: { minX: 50, minY: 50, maxX: 150, maxY: 50 } };
  assert.equal(itemHitsRect(bounded, rect), false);
  assert.equal(itemHitsRect(bounded, crossingRect), true);
  assert.equal(itemHitsRect({ ...straddling, bounds: { minX: 500, minY: 500, maxX: 600, maxY: 500 } }, crossingRect), false);
});

test('box selection takes whole bodies and obeys filters, hidden geometry and select-through', () => {
  const tri = (x, y) => part([x, y], [x + 5, y], [x, y + 5]);
  const items = [
    { kind: 'face', key: 'near', parts: [tri(10, 10)] },
    { kind: 'face', key: 'hiddenFace', parts: [tri(20, 20)], hidden: () => true },
    { kind: 'body', key: 'b1', parts: [tri(10, 10), tri(20, 20)], hidden: () => false },
    { kind: 'body', key: 'b2', parts: [tri(300, 300)], hidden: () => false },
    { kind: 'body', key: 'b3', parts: [tri(50, 50)], hidden: () => true },
    { kind: 'component', key: 'c1', parts: [], members: ['b1', 'b2'] },
    { kind: 'component', key: 'c2', parts: [], members: ['b1'] },
    { kind: 'edge', key: 'edge', parts: [part([40, 40], [60, 40])], hidden: () => false },
    { kind: 'vertex', key: 'vertex', parts: [part([70, 70])], hidden: () => false },
    { kind: 'sketch', key: 'sk|1', parts: [part([80, 10], [90, 10])] },
  ];
  const window = normalizeRect({ x: 0, y: 0 }, { x: 120, y: 120 });
  const crossing = normalizeRect({ x: 120, y: 120 }, { x: 0, y: 0 });
  const keys = (picks) => picks.map(pickId).sort();
  // The default (no configuration) takes the bodies, only: the faces, edge, corner, sketch curve and components in the same
  // rectangle are not picked (they used to arrive as a mixture of faces and edges), and a body the model hides is skipped.
  assert.deepEqual(keys(boxSelect(items, window, defaultSelectOptions())), ['body:b1']);
  assert.deepEqual(keys(boxSelect(items, crossing, defaultSelectOptions())), ['body:b1'], 'a crossing touches b1 only here; b2 is far away and b3 is hidden');
  assert.deepEqual(keys(boxSelect(items, normalizeRect({ x: 400, y: 400 }, { x: 0, y: 0 }), defaultSelectOptions())), ['body:b1', 'body:b2'], 'a big crossing takes every visible body');
  assert.deepEqual(keys(boxSelect(items, window, setThrough(defaultSelectOptions(), true))), ['body:b1', 'body:b3'], 'through also takes the hidden body');
  assert.deepEqual(keys(boxSelect(items, window, only('bodies'))), ['body:b1']);
  assert.deepEqual(keys(boxSelect(items, window, only('bodies', 'faces', 'edges', 'vertices', 'sketch'))), ['body:b1'], 'other enabled kinds never join the box');
  // Components stand in only when Bodies is off and Components is on: a window needs every member body, a crossing needs any.
  const componentOptions = only('components');
  assert.deepEqual(keys(boxSelect(items, window, componentOptions)), ['component:c2']);
  assert.deepEqual(keys(boxSelect(items, crossing, componentOptions)), ['component:c1', 'component:c2']);
  assert.deepEqual(keys(boxSelect(items, window, setFilter(defaultSelectOptions(), 'bodies', false))), ['component:c2'], 'Bodies off, everything else on: components, no bodies, no faces');
  assert.deepEqual(keys(boxSelect(items, window, defaultSelectOptions())).filter((key) => key.startsWith('component:')), [], 'with Bodies on there is never a component beside a body');
  // Without Bodies or Components a box takes the enabled faces, edges, vertices and sketch curves instead (see the next test).
  assert.deepEqual(keys(boxSelect(items, window, only('faces'))), ['face:near'], 'Faces alone: the visible face, not the hidden one, and no body');
  assert.deepEqual(keys(boxSelect(items, window, only())), [], 'with every filter off nothing is selected');
  // A crossing touching only a corner of the body still takes it; a window inside a body does not contain it.
  assert.deepEqual(keys(boxSelect(items, normalizeRect({ x: 14, y: 14 }, { x: 6, y: 6 }), only('bodies'))), ['body:b1']);
  assert.deepEqual(keys(boxSelect(items, normalizeRect({ x: 18, y: 18 }, { x: 16, y: 16 }), only('bodies'))), [], 'a crossing that misses every triangle takes nothing');
  assert.deepEqual(keys(boxSelect(items, normalizeRect({ x: 11, y: 11 }, { x: 14, y: 14 }), only('bodies'))), [], 'a window inside a body does not contain it');
});

test('with Bodies and Components off a box takes the enabled faces, edges, vertices and sketch curves', () => {
  const tri = (x, y) => part([x, y], [x + 5, y], [x, y + 5]);
  const items = [
    { kind: 'body', key: 'b1', parts: [tri(10, 10)], hidden: () => false },
    { kind: 'face', key: 'near', parts: [tri(10, 10)], hidden: () => false },
    { kind: 'face', key: 'back', parts: [tri(20, 20)], hidden: () => true },
    { kind: 'face', key: 'big', parts: [tri(100, 100), tri(200, 200)], hidden: () => false },
    { kind: 'edge', key: 'e1', parts: [part([40, 40], [60, 40])], hidden: () => false },
    { kind: 'edge', key: 'behind', parts: [part([40, 50], [60, 50])], hidden: () => true },
    { kind: 'edge', key: 'long', parts: [part([40, 60], [300, 60])], hidden: () => false },
    { kind: 'vertex', key: 'v1', parts: [part([70, 70])], hidden: () => false },
    { kind: 'vertex', key: 'v2', parts: [part([75, 75])], hidden: () => true },
    { kind: 'sketch', key: 'sk|1', parts: [part([80, 10], [90, 10])], hidden: () => false },
    { kind: 'component', key: 'c1', parts: [], members: ['b1'] },
  ];
  const window = normalizeRect({ x: 0, y: 0 }, { x: 120, y: 120 });
  const crossing = normalizeRect({ x: 120, y: 120 }, { x: 0, y: 0 });
  const keys = (picks) => picks.map(pickId).sort();
  const parts = only('faces', 'edges', 'vertices', 'sketch');
  // A window takes what lies entirely inside and is not hidden; a crossing also takes what it only touches.
  assert.deepEqual(keys(boxSelect(items, window, parts)), ['edge:e1', 'face:near', 'sketch:sk|1', 'vertex:v1']);
  assert.deepEqual(keys(boxSelect(items, crossing, parts)), ['edge:e1', 'edge:long', 'face:big', 'face:near', 'sketch:sk|1', 'vertex:v1']);
  // Through takes the hidden ones as well.
  assert.deepEqual(keys(boxSelect(items, window, setThrough(parts, true))), ['edge:behind', 'edge:e1', 'face:back', 'face:near', 'sketch:sk|1', 'vertex:v1', 'vertex:v2']);
  // Each mode takes only its own kinds.
  assert.deepEqual(keys(boxSelect(items, window, only('faces'))), ['face:near']);
  assert.deepEqual(keys(boxSelect(items, crossing, only('faces'))), ['face:big', 'face:near']);
  assert.deepEqual(keys(boxSelect(items, window, only('edges', 'sketch'))), ['edge:e1', 'sketch:sk|1']);
  assert.deepEqual(keys(boxSelect(items, crossing, only('edges'))), ['edge:e1', 'edge:long']);
  assert.deepEqual(keys(boxSelect(items, window, only('vertices'))), ['vertex:v1']);
  assert.deepEqual(keys(boxSelect(items, window, only('sketch'))), ['sketch:sk|1']);
  // Turning Bodies or Components back on returns to whole bodies or components, with no sub-objects beside them.
  assert.deepEqual(keys(boxSelect(items, window, only('bodies', 'faces', 'edges', 'vertices', 'sketch'))), ['body:b1']);
  assert.deepEqual(keys(boxSelect(items, window, only('components', 'faces', 'edges'))), ['component:c1']);
  // A box that touches nothing takes nothing.
  assert.deepEqual(boxSelect(items, normalizeRect({ x: 500, y: 500 }, { x: 400, y: 400 }), parts), []);
});

test('plain picking takes the closest screen-space edge before a nearby shallower seam', () => {
  const chosen = chooseCandidate([
    { kind: 'edge', key: 'seam', depth: 10, distance: 5 },
    { kind: 'edge', key: 'rim', depth: 11, distance: 0.1 },
  ], defaultSelectOptions());
  assert.equal(chosen.key, 'rim');
});

test('selection modes are presets of the filters', async () => {
  const { SELECT_MODES, applySelectMode, defaultSelectOptions, selectModeActive, selectModeForKey, selectModeOf, toggleSelectMode } = await import('../src/selection.js');
  const all = defaultSelectOptions();
  assert.equal(selectModeOf(all), 'all');
  assert.deepEqual(SELECT_MODES.map((mode) => mode.key), ['1', '2', '3', '4', '5']);
  assert.equal(selectModeForKey('3').id, 'face');
  assert.equal(selectModeForKey('9'), null);

  const faces = applySelectMode(all, 'face');
  assert.deepEqual(Object.entries(faces.filters).filter(([, on]) => on).map(([id]) => id), ['faces']);
  assert.equal(faces.through, all.through, 'select-through is left alone');
  assert.equal(selectModeOf(faces), 'face');
  assert.equal(selectModeActive(faces, 'face'), true);
  assert.equal(selectModeActive(faces, 'all'), false);
  const edges = applySelectMode(all, 'edge');
  assert.deepEqual(Object.entries(edges.filters).filter(([, on]) => on).map(([id]) => id), ['edges', 'sketch']);
  assert.equal(applySelectMode(all, 'nope'), all);

  // Shift+key mixes kinds in and out.
  const mixed = toggleSelectMode(faces, 'edge');
  assert.equal(selectModeOf(mixed), 'custom');
  assert.equal(selectModeActive(mixed, 'face'), true);
  assert.equal(selectModeActive(mixed, 'edge'), true);
  assert.equal(selectModeActive(mixed, 'body'), false);
  assert.equal(selectModeOf(toggleSelectMode(mixed, 'edge')), 'face');
  assert.equal(toggleSelectMode(faces, 'face'), faces, 'the last kind cannot be switched off');
  assert.equal(selectModeOf(toggleSelectMode(faces, 'all')), 'all');
  // With everything on, no single mode is lit: only All.
  assert.equal(selectModeActive(all, 'face'), false);
  assert.equal(selectModeActive(all, 'all'), true);
});

test('vertex records are worked out once per mesh object and shared, frozen', () => {
  const edge = (key, body, a, b) => ({ key, body, a, b, points: [...a, ...b] });
  const mesh = { edges: [edge('e1', 'f1', [0, 0, 0], [10, 0, 0]), edge('e2', 'f1', [10, 0, 0], [10, 10, 0])] };
  const first = vertexRecords(mesh);
  assert.equal(vertexRecords(mesh), first, 'the same list for the same mesh');
  assert.ok(Object.isFrozen(first), 'shared, so frozen');
  assert.equal(first.length, 3);
  const other = { ...mesh, edges: mesh.edges.slice(0, 1) };
  assert.notEqual(vertexRecords(other), first, 'another mesh object has its own list');
  assert.equal(vertexRecords(other).length, 2);
  assert.equal(selectableEdges(mesh), mesh.edges, 'the selectable edges are the mesh’s own list');
});
