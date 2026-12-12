// The two views of a body's names (topology-names.js, "Two views") are told apart inside the kernel by a mark at the end of a name
// (NEW_ONLY, EARLIER_ONLY), the names the version before the face edits did not give by a third (JOINED_ONLY, "The prior view") and
// those version 22 did not give (a pattern's or a Mirror's copy's) by a fourth (INSTANCE_ONLY). The marks never leave
// the kernel (a record hands the names the version before the face edits gave as a plain `priorName`): everything the page receives for a shelled, threaded and pushed model
// and face-edited models (meshes with their face and edge names, refresh patches, drawing views, Inspect answers, a model opened
// from kept shapes) and everything a pick stores in the document holds no string with either mark. The exact bodies handed from one engine to another
// (brep-transfer.js) and the geometry cache's entries are the kernel's own records and keep them, so both views read back exactly.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread, threadFaceReference } from '../src/thread.js';
import { faceObject } from '../src/extrude-options.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { EARLIER_ONLY, INSTANCE_ONLY, JOINED_ONLY, NEW_ONLY } from '../src/topology-names.js';
import { orientationFrame, viewRequest } from '../src/drawing-views.js';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView } from '../src/drawing-sheet.js';
import { refFromSource } from '../src/drawing-measure.js';
import { serializeProject } from '../src/project.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const BREP = { write: writeExactBodies, read: readExactBodies };
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
// Every string in a value (objects, arrays, Maps, Sets), with where it was found.
function strings(value, path = '$', out = [], seen = new Set()) {
  if (typeof value === 'string') { out.push([path, value]); return out; }
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || seen.has(value)) return out;
  seen.add(value);
  if (value instanceof Map) { for (const [key, item] of value) { strings(key, `${path}<key>`, out, seen); strings(item, `${path}<${String(key)}>`, out, seen); } return out; }
  if (value instanceof Set) { [...value].forEach((item, index) => strings(item, `${path}{${index}}`, out, seen)); return out; }
  for (const [key, item] of Object.entries(value)) { strings(key, `${path}.<key>`, out, seen); strings(item, `${path}.${key}`, out, seen); }
  return out;
}
const marked = (value) => strings(value).filter(([, text]) => text.includes(NEW_ONLY) || text.includes(EARLIER_ONLY) || text.includes(JOINED_ONLY) || text.includes(INSTANCE_ONLY));
const noMarks = (value, what) => assert.deepEqual(marked(value).slice(0, 5), [], `${what} holds no marked string`);
// A drawing view's model table picked as the Dimension and Note tools pick (drawing-measure.js refFromSource: a reference to every edge
// and face of every drawn body) and stored as notes with leaders on a sheet of a project file: neither the references nor the file
// carries a mark. -> the references.
function drawingPicks(view, orientation, what) {
  const refs = Object.entries(view.model).flatMap(([body, table]) => [
    ...table.edges.map((_, e) => refFromSource(view, { b: body, e })), ...table.faces.map((_, f) => refFromSource(view, { b: body, f }))]);
  assert.ok(refs.length && refs.every(Boolean), `${what}: every edge and face can be picked`);
  noMarks(refs, `${what}: the references picked on the drawing`);
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now: new Date(2026, 0, 2) });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation, scale: 1, at: [200, 150], bodies: { mode: 'visible' } }));
  for (const ref of refs.slice(0, 900)) ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [ref], at: [0, 0], text: 'Note' }));
  noMarks(serializeProject({ name: 'Marks', features: [], metadata: { drawings }, timelinePosition: 0 }), `${what}: a project with the drawing's dimensions and notes`);
  return refs;
}

// A block (f1, f2) with a box (f10) Joined behind it, low, so the block's right wall carries `f10:+u` too, a New Body push of the
// block's top (f11: its right side gets one name of each view), a Shell of the block's top (f3), a Hole on the inner floor (f4), a
// fillet on an edge of the rim (f5), a face Extrude of the rim (f6), and a cylinder (f20) with a modeled thread (f21). Each step picked
// on the model it sees, as the interface picks.
function model(width = 30) {
  const sketch = rectangle(width, 20, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 },
    { id: 'f10', type: 'box', operation: 'join', placement: XY, u: 10, v: 20, length: 20, width: 10, height: 5 }];
  const mesh = (list) => { const evaluator = createDocumentEvaluator({ stepReuse: false }); try { return evaluator.evaluate(resolveFeatures(list)); } finally { evaluator.dispose(); } };
  const named = (shown, name) => shown.faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]));
  let shown = mesh(steps);
  const top = named(shown, 'f2:end');
  steps.push({ id: 'f11', type: 'extrude', body: 'f2', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'new' });
  shown = mesh(steps);
  steps.push({ id: 'f3', type: 'shell', body: 'f2', faces: [shellFaceReference(named(shown, 'f2:end'))], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false });
  shown = mesh(steps);
  steps.push({ id: 'f4', type: 'hole', placement: 'point', face: faceObject(named(shown, 'f3:inner:f2:start')), point: [10, 8, 2], holeType: 'simple', tap: 'simple', diameter: 4, extent: 'distance', depth: 1, drillPoint: 'flat' });
  shown = mesh(steps);
  const edge = shown.edges.find((item) => item.body === 'f2' && item.name?.faces.some((set) => set.includes('f3:rim:f2:end')));
  steps.push({ id: 'f5', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] });
  shown = mesh(steps);
  const rim = named(shown, 'f3:rim:f2:end');
  steps.push({ id: 'f6', type: 'extrude', body: 'f2', plane: rim.plane, pivot: [...rim.center], faceRef: exactFaceReference(rim, { named: true }), distance: 3, operation: 'join' });
  steps.push({ id: 'f20', type: 'cylinder', operation: 'new', placement: XY, u: 60, v: 0, diameter: 10, height: 20 });
  shown = mesh(steps);
  const wall = shown.faces.find((face) => face.body === 'f20' && face.cylinder && !face.cylinder.internal);
  steps.push({ ...defaultThread(wall.cylinder), id: 'f21', faces: [threadFaceReference(wall)], fullLength: false, offset: 2, length: 12, modeled: true });
  return steps;
}

test('no string the page receives or a pick stores carries a mark of the two views', async () => {
  const features = model();
  // The picks stored in the document (and the document as a file).
  noMarks(features, 'the picked steps');
  assert.deepEqual(features.find((step) => step.id === 'f3').faces[0].name, { faces: ['f2:end'] });
  noMarks(serializeProject({ name: 'Marks', features, metadata: {}, timelinePosition: features.length }), 'the project file');

  const evaluator = createDocumentEvaluator();
  const drawer = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved, { accepted: true });
    // Inside the kernel the names do carry both marks (so the test looks at something): the bodies handed to another engine.
    const handed = evaluator.exactBodies(resolved);
    assert.ok(handed, 'the bodies are handed over');
    const inner = strings(handed.bodies.map((item) => item.body.names)).map(([, text]) => text);
    assert.ok(inner.some((text) => text.endsWith(NEW_ONLY)) && inner.some((text) => text.endsWith(EARLIER_ONLY)), 'the kernel keeps both views');
    // The mesh: face records, edges, selection edges, bodies; every face of the shelled and threaded bodies named.
    noMarks(mesh, 'the mesh');
    const shown = new Set(mesh.faces.flatMap((face) => face.name?.faces ?? []));
    assert.ok(shown.has('f3:inner:f2:start') && shown.has('f3:inner:f10:+v') && shown.has('f6:beside:f2:side:e1'), 'the shelled body is named');
    assert.ok(shown.has('f11:beside:f2:side:e2'), 'the side shows its public name');
    // Drawing views, drawn in another engine from the handed bodies as the drawing worker draws them.
    for (const orientation of ['front', 'top', 'right', 'iso-top-right']) {
      const view = drawer.analyze(resolved, viewRequest(orientationFrame(orientation), null), () => {}, handed.bodies);
      noMarks(view, `the ${orientation} view`);
      const sources = view.curves.map((curve) => curve.s).filter(Boolean);
      assert.ok(sources.some((source) => source.n), `the ${orientation} view links named sources`);
      assert.ok(sources.filter((source) => Number.isInteger(source.f)).every((source) => !source.n || source.n.every((name) => typeof name === 'string')), 'a silhouette names its face with plain names');
      const refs = drawingPicks(view, orientation, `the ${orientation} view`);
      assert.ok(refs.some((ref) => ref.n && ref.e !== undefined) && refs.some((ref) => ref.n && ref.f !== undefined), 'named edges and faces are picked with their names');
    }
    // Inspect answers about faces of the shelled body.
    const face = mesh.faces.find((item) => item.name?.faces[0] === 'f3:inner:f2:start');
    noMarks(evaluator.inspect(resolved, { op: 'face-chain', face: { body: face.body, index: face.index, center: face.center } }), 'an Inspect face chain');
    noMarks(evaluator.inspect(resolved, { op: 'topology' }), 'Inspect\'s topology');
    // An upstream edit: the steps brought up to date (the refresh patches) and the recipe they make.
    const wider = features.map((step) => (step.id === 'f1' ? rectangle(36, 20, { id: 'f1' }) : step));
    const edited = evaluator.evaluate(resolveFeatures(wider), { accepted: true });
    assert.ok(edited.faceRefresh?.f3 && edited.faceRefresh?.f4, 'the Shell and the Hole are brought up to date');
    noMarks(edited, 'the mesh after an upstream edit, with its refresh patches');
    noMarks(applyFaceRefresh(wider, edited.faceRefresh), 'the recipe brought up to date');
    // A face and an edge picked on the edited model, stored as the interface stores them.
    const floor = edited.faces.find((item) => item.name?.faces[0] === 'f3:inner:f2:start');
    noMarks([storedFaceName(floor.name, floor.body), faceObject(floor), exactFaceReference(floor, { named: true }), edited.edges.map((item) => item.name)], 'references picked now');
    // Opened from kept shapes (the geometry cache): the entry keeps the kernel's records; the model shown from it has no marks and
    // is exactly the model built.
    const source = evaluator.cacheSource(resolved);
    let entry;
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
    const opened = createDocumentEvaluator();
    try {
      opened.seedCheckpoint(checkpointOf(entry, BREP));
      const reopened = opened.evaluate(resolveFeatures(features));
      noMarks(reopened, 'the model opened from kept shapes');
      assert.deepEqual(reopened, mesh, 'the model opened from kept shapes is the model built');
    } finally { opened.dispose(); }
  } finally { evaluator.dispose(); drawer.dispose(); }
});

// A block (f1, f2) and a box beside it (f5), each face edit picked on the model it sees as the interface picks: the block's top split
// by the box's side (f3, a face tool), one piece offset up (f4: a wall), the front drafted about the bottom picked as a plane (f6: a
// pull direction with its name), the right side pushed (f7, Press Pull), the back moved (f8); then a fillet on the pushed side's top
// edge (f10) and a sketch on the drafted front (f11).
function faceEdited(width = 30) {
  const sketch = rectangle(width, 20, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 },
    { id: 'f5', type: 'box', operation: 'new', placement: XY, u: 15, v: 30, length: 5, width: 5, height: 18 }];
  const mesh = (list) => { const evaluator = createDocumentEvaluator({ stepReuse: false }); try { return evaluator.evaluate(resolveFeatures(list)); } finally { evaluator.dispose(); } };
  const named = (shown, name) => shown.faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(Array.isArray(name) ? name : [name]));
  let shown = mesh(steps);
  const ref = (face) => ({ ...shellFaceReference(face) });
  const tool = named(shown, 'f5:-u');
  steps.push({ id: 'f3', type: 'split-face', body: 'f2', faces: [ref(named(shown, 'f2:end'))], tool: { kind: 'face', body: 'f5', index: tool.index, center: tool.center, name: storedFaceName(tool.name) }, extend: true });
  shown = mesh(steps);
  steps.push({ id: 'f4', type: 'offset-face', body: 'f2', faces: [ref(named(shown, ['f2:end', 'f3:back:f2:end']))], distance: 2 });
  shown = mesh(steps);
  const bottom = named(shown, 'f2:start');
  steps.push({ id: 'f6', type: 'draft', body: 'f2', faces: [ref(named(shown, 'f2:side:e1'))], pull: { frame: bottom.plane }, pullName: storedFaceName(bottom.name, 'f2'), angle: 3, sides: 'one' });
  shown = mesh(steps);
  const right = named(shown, 'f2:side:e2');
  steps.push({ id: 'f7', type: 'face', body: 'f2', plane: right.plane, pivot: [...right.center], faceRef: exactFaceReference(right, { named: true }), distance: 2, tilt: [0, 0] });
  shown = mesh(steps);
  steps.push({ id: 'f8', type: 'move-face', body: 'f2', faces: [ref(named(shown, 'f2:side:e3'))], translation: [0, 1, 0] });
  shown = mesh(steps);
  const edge = shown.edges.find((item) => JSON.stringify(item.name?.faces) === JSON.stringify([['f2:end', 'f3:back:f2:end'], ['f2:side:e2']]));
  steps.push({ id: 'f10', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] });
  shown = mesh(steps);
  const front = named(shown, 'f2:side:e1');
  steps.push({ id: 'f11', type: 'sketch', ...rectangle(2, 2, { id: 'f11', u: 4, v: 4 }), placement: { frame: front.plane, name: storedFaceName(front.name, 'f2') } });
  return steps;
}

test('no string the page receives or a pick stores carries a mark after face edits', async () => {
  const features = faceEdited();
  noMarks(features, 'the picked steps');
  assert.deepEqual(features.find((step) => step.id === 'f10').edges[0].name, { faces: [['f2:end', 'f3:back:f2:end'], ['f2:side:e2']], full: true });
  noMarks(serializeProject({ name: 'Marks', features, metadata: {}, timelinePosition: features.length }), 'the project file');
  const evaluator = createDocumentEvaluator();
  const drawer = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved, { accepted: true });
    // Inside the kernel the face-edited body's names are of the public view alone (marked): the bodies handed to another engine.
    const handed = evaluator.exactBodies(resolved);
    const inner = strings(handed.bodies.filter((item) => item.body.id === 'f2').map((item) => item.body.names)).map(([, text]) => text);
    // (The fillet's blend, made after the face edits, is named as that version named it: a fillet names its blends on any body.)
    const faceNames = inner.filter((text) => text.includes(':') && !text.startsWith('f10:'));
    assert.ok(faceNames.length && faceNames.every((text) => text.endsWith(NEW_ONLY)), 'the kernel keeps the face-edited body\'s names of the public view alone');
    assert.ok(faceNames.every((text) => text.endsWith(`${JOINED_ONLY}${NEW_ONLY}`)), 'and of this version alone (JOINED_ONLY)');
    noMarks(mesh, 'the mesh');
    // The names the version before gave (none, on a face-edited body) come as plain `priorName`s, beside the names shown.
    assert.ok(mesh.faces.some((item) => item.body === 'f2' && item.name && item.priorName === null), 'a face record says that version gave it no name');
    assert.ok(mesh.edges.some((item) => item.body === 'f2' && item.name && item.priorName === null), 'an edge record says that version gave it no name');
    assert.ok(mesh.faces.filter((item) => item.body === 'f5').every((item) => item.priorName === undefined), 'a body without such names has none');
    const shown = new Set(mesh.faces.flatMap((face) => face.name?.faces ?? []));
    assert.ok(shown.has('f3:front:f2:end') && shown.has('f4:wall:f2:end') && shown.has('f2:side:e2'), [...shown].join(', '));
    for (const orientation of ['front', 'top', 'iso-top-right']) {
      const view = drawer.analyze(resolved, viewRequest(orientationFrame(orientation), null), () => {}, handed.bodies);
      noMarks(view, `the ${orientation} view`);
      drawingPicks(view, orientation, `the ${orientation} view`);
    }
    const face = mesh.faces.find((item) => item.name?.faces.includes('f4:wall:f2:end'));
    noMarks(evaluator.inspect(resolved, { op: 'face-chain', face: { body: face.body, index: face.index, center: face.center } }), 'an Inspect face chain');
    noMarks(evaluator.inspect(resolved, { op: 'topology' }), 'Inspect\'s topology');
    // An upstream edit: every face edit, the fillet and the sketch brought up to date, with no mark in the patches or the recipe.
    const wider = faceEdited().map((step) => (step.id === 'f1' ? rectangle(36, 20, { id: 'f1' }) : step));
    const edited = evaluator.evaluate(resolveFeatures(wider), { accepted: true });
    for (const id of ['f3', 'f4', 'f7', 'f8']) assert.ok(edited.faceRefresh?.[id], `${id} is brought up to date`);
    noMarks(edited, 'the mesh after an upstream edit, with its refresh patches');
    noMarks(applyFaceRefresh(wider, edited.faceRefresh), 'the recipe brought up to date');
    const wall = edited.faces.find((item) => item.name?.faces.includes('f4:wall:f2:end'));
    noMarks([storedFaceName(wall.name, wall.body), faceObject(wall), exactFaceReference(wall, { named: true }), shellFaceReference(wall), edited.edges.map((item) => item.name)], 'references picked now');
    const source = evaluator.cacheSource(resolved);
    let entry;
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
    const opened = createDocumentEvaluator();
    try {
      opened.seedCheckpoint(checkpointOf(entry, BREP));
      const reopened = opened.evaluate(resolveFeatures(features));
      noMarks(reopened, 'the model opened from kept shapes');
      assert.deepEqual(reopened, mesh, 'the model opened from kept shapes is the model built');
    } finally { opened.dispose(); }
  } finally { evaluator.dispose(); drawer.dispose(); }
});

// The other face edits, on a block (f1, f2) and a box beside it (f5), each picked on the model it sees: a fillet on the block's top
// front edge (f20) deleted again (f21, Delete Face), the top replaced by the box's top (f22, Replace Face: a face tool), the block's
// right side and the box's right side moved together (f23, Move Face of two bodies), the block's back drafted Two Sides about a plane
// across it (f24: its halves' names); then a fillet on the drafted back's upper half (f25) and a sketch on its lower half (f26).
function otherFaceEdited(width = 30) {
  const sketch = rectangle(width, 20, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 },
    { id: 'f5', type: 'box', operation: 'new', placement: XY, u: 15, v: 30, length: 5, width: 5, height: 18 }];
  const mesh = (list) => { const evaluator = createDocumentEvaluator({ stepReuse: false }); try { return evaluator.evaluate(resolveFeatures(list)); } finally { evaluator.dispose(); } };
  const named = (shown, name) => shown.faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(Array.isArray(name) ? name : [name]));
  const edgeOf = (shown, a, b) => shown.edges.find((item) => { const faces = (item.name?.faces ?? []).map((set) => JSON.stringify(set)); return faces.includes(JSON.stringify(a)) && faces.includes(JSON.stringify(b)); });
  const edgeRef = (edge) => ({ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name });
  let shown = mesh(steps);
  steps.push({ id: 'f20', type: 'round', body: 'f2', kind: 'fillet', size: 2, edges: [edgeRef(edgeOf(shown, ['f2:end'], ['f2:side:e1']))] });
  shown = mesh(steps);
  steps.push({ id: 'f21', type: 'delete-face', body: 'f2', faces: [shellFaceReference(named(shown, 'f20:blend:0.0'))] });
  shown = mesh(steps);
  const lid = named(shown, 'f5:+n');
  steps.push({ id: 'f22', type: 'replace-face', body: 'f2', faces: [shellFaceReference(named(shown, 'f2:end'))], tool: { kind: 'face', body: 'f5', index: lid.index, center: lid.center, name: storedFaceName(lid.name) } });
  shown = mesh(steps);
  steps.push({ id: 'f23', type: 'move-face', bodyFaces: [{ body: 'f2', faces: [shellFaceReference(named(shown, 'f2:side:e2'))] }, { body: 'f5', faces: [shellFaceReference(named(shown, 'f5:+u'))] }], translation: [1, 0, 0] });
  shown = mesh(steps);
  steps.push({ id: 'f24', type: 'draft', body: 'f2', faces: [shellFaceReference(named(shown, 'f2:side:e3'))], pull: { frame: { axis: 'z', sign: 1, offset: 7 } }, angle: 3, sides: 'two', angle2: 5 });
  shown = mesh(steps);
  const upper = ['f24:front:f2:side:e3', 'f2:side:e3'], lower = ['f24:back:f2:side:e3', 'f2:side:e3'];
  const top = shown.faces.find((face) => face.body === 'f2' && face.normal === '+z');
  steps.push({ id: 'f25', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [edgeRef(edgeOf(shown, upper, top.name.faces))] });
  shown = mesh(steps);
  const back = named(shown, lower);
  steps.push({ id: 'f26', type: 'sketch', ...rectangle(2, 2, { id: 'f26', u: 4, v: 2 }), placement: { frame: back.plane, name: storedFaceName(back.name, 'f2') } });
  return steps;
}

test('no string the page receives or a pick stores carries a mark after Delete Face, Replace Face, a two-body Move Face and a two-sided Draft', async () => {
  const features = otherFaceEdited();
  noMarks(features, 'the picked steps');
  assert.deepEqual(features.find((step) => step.id === 'f25').edges[0].name, { faces: [['f24:front:f2:side:e3', 'f2:side:e3'], ['f2:end']], full: true });
  noMarks(serializeProject({ name: 'Marks', features, metadata: {}, timelinePosition: features.length }), 'the project file');
  const evaluator = createDocumentEvaluator();
  const drawer = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved, { accepted: true });
    // Inside the kernel the face-edited bodies' names are of the public view alone (marked), but for the fillet's blend made after them.
    const handed = evaluator.exactBodies(resolved);
    for (const id of ['f2', 'f5']) {
      const inner = strings(handed.bodies.filter((item) => item.body.id === id).map((item) => item.body.names)).map(([, text]) => text);
      const faceNames = inner.filter((text) => text.includes(':') && !text.startsWith('f25:'));
      assert.ok(faceNames.length && faceNames.every((text) => text.endsWith(NEW_ONLY)), `the kernel keeps ${id}'s names of the public view alone`);
    }
    noMarks(mesh, 'the mesh');
    const shown = new Set(mesh.faces.flatMap((face) => face.name?.faces ?? []));
    for (const name of ['f24:front:f2:side:e3', 'f24:back:f2:side:e3', 'f2:end', 'f2:side:e2', 'f5:+u', 'f25:blend:0.0']) assert.ok(shown.has(name), `${name} is shown: ${[...shown].join(', ')}`);
    for (const orientation of ['front', 'iso-top-right']) {
      const view = drawer.analyze(resolved, viewRequest(orientationFrame(orientation), null), () => {}, handed.bodies);
      noMarks(view, `the ${orientation} view`);
      drawingPicks(view, orientation, `the ${orientation} view`);
    }
    const half = mesh.faces.find((item) => item.name?.faces.includes('f24:back:f2:side:e3'));
    noMarks(evaluator.inspect(resolved, { op: 'face-chain', face: { body: half.body, index: half.index, center: half.center } }), 'an Inspect face chain');
    noMarks(evaluator.inspect(resolved, { op: 'topology' }), 'Inspect\'s topology');
    // An upstream edit (the block wider and deeper): the face edits, the fillet and the sketch brought up to date, with no mark in the
    // patches or the recipe.
    const wider = features.map((step) => (step.id === 'f1' ? rectangle(36, 24, { id: 'f1' }) : step));
    const edited = evaluator.evaluate(resolveFeatures(wider), { accepted: true });
    for (const id of ['f23', 'f24', 'f26']) assert.ok(edited.faceRefresh?.[id], `${id} is brought up to date`);
    noMarks(edited, 'the mesh after an upstream edit, with its refresh patches');
    noMarks(applyFaceRefresh(wider, edited.faceRefresh), 'the recipe brought up to date');
    const piece = edited.faces.find((item) => item.name?.faces.includes('f24:front:f2:side:e3'));
    noMarks([storedFaceName(piece.name, piece.body), faceObject(piece), exactFaceReference(piece, { named: true }), shellFaceReference(piece), edited.edges.map((item) => item.name)], 'references picked now');
    const source = evaluator.cacheSource(resolved);
    let entry;
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
    const opened = createDocumentEvaluator();
    try {
      opened.seedCheckpoint(checkpointOf(entry, BREP));
      const reopened = opened.evaluate(resolveFeatures(features));
      noMarks(reopened, 'the model opened from kept shapes');
      assert.deepEqual(reopened, mesh, 'the model opened from kept shapes is the model built');
    } finally { opened.dispose(); }
  } finally { evaluator.dispose(); drawer.dispose(); }
});

// Patterns and Mirror: a box patterned as a body, a boss patterned into it with combined Booleans and mirrored, a Fillet and a sketch
// picked on a copy. The copies' names carry INSTANCE_ONLY inside the kernel; nothing the page receives or a pick stores does: the mesh,
// a drawing view's model table, the drawing references picked on it (`full: 23` on the copies' names) and a file holding them.
test('no string the page receives or a pick stores carries a mark: patterns and Mirror', async () => {
  const steps = [
    { id: 'f40', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 10, height: 10 },
    { id: 'f41', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: 6 } }, u: 2, v: 3, length: 4, width: 4, height: 5 },
    { id: 'f42', type: 'pattern', kind: 'rectangular', objectType: 'features', booleans: 'combined', objects: ['f41'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 10 }] },
    { id: 'f43', type: 'mirror', objectType: 'features', objects: ['f41'], plane: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 20 } } } },
    { id: 'f44', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f40'], axis: { origin: 'Z' }, count: 3, angle: 360 },
  ];
  const evaluator = createDocumentEvaluator();
  const drawer = createDocumentEvaluator();
  try {
    let mesh = evaluator.evaluate(resolveFeatures(steps), { accepted: true });
    const edge = mesh.edges.find((item) => item.body === 'f44:1:f40' && item.name);
    const top = mesh.faces.find((item) => item.body === 'f44:1:f40' && item.name && item.normal === '+z');
    assert.ok(edge && top, 'the copy is named');
    const features = [...steps, { id: 'f45', type: 'round', body: 'f44:1:f40', kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] },
      rectangle(1, 1, { id: 'f46', placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } })];
    noMarks(features, 'the picked steps');
    noMarks(serializeProject({ name: 'Marks', features, metadata: {}, timelinePosition: features.length }), 'the project file');
    const resolved = resolveFeatures(features);
    mesh = evaluator.evaluate(resolved, { accepted: true });
    const handed = evaluator.exactBodies(resolved);
    const inner = strings(handed.bodies.map((item) => item.body.names)).map(([, text]) => text);
    assert.ok(inner.some((text) => text.endsWith(`${INSTANCE_ONLY}${JOINED_ONLY}${NEW_ONLY}`)), 'the kernel keeps the copies\' names marked');
    noMarks(mesh, 'the mesh');
    const shown = new Set(mesh.faces.flatMap((face) => face.name?.faces ?? []));
    for (const name of ['f42#1,0:f41:-n', 'f43#1:f41:-n', 'f44#1:f40:+n', 'f44#2:f41:-n']) assert.ok(shown.has(name), `${name} is shown`);
    // The circular pattern's copies keep the Combined pattern's and the Mirror's prefixes under their own (nested copies).
    for (const name of ['f44#1:f42#1,0:f41:-n', 'f44#2:f42#2,0:f41:-n', 'f44#1:f43#1:f41:-n']) assert.ok(shown.has(name), `${name} is shown`);
    noMarks(evaluator.inspect(resolved, { op: 'topology' }), 'Inspect\'s topology');
    // Drawing views, drawn in another engine from the handed bodies as the drawing worker draws them; every edge and face picked.
    for (const orientation of ['top', 'iso-top-right']) {
      const view = drawer.analyze(resolved, viewRequest(orientationFrame(orientation), null), () => {}, handed.bodies);
      noMarks(view, `the ${orientation} view`);
      const refs = drawingPicks(view, orientation, `the ${orientation} view`);
      assert.ok(refs.some((ref) => ref.n?.full === 23 && ref.e !== undefined) && refs.some((ref) => ref.n?.full === 23 && ref.f !== undefined), 'the copies\' edges and faces are picked with their names, marked full: 23');
      assert.ok(refs.some((ref) => ref.n?.faces.flat().includes('f44#1:f42#1,0:f41:-n')), 'a nested copy\'s name is picked');
    }
    const longer = features.map((step) => (step.id === 'f40' ? { ...step, length: 44 } : step));
    const edited = evaluator.evaluate(resolveFeatures(longer), { accepted: true });
    noMarks(edited, 'the mesh after an upstream edit, with its refresh patches');
    noMarks(applyFaceRefresh(longer, edited.faceRefresh), 'the recipe brought up to date');
  } finally { evaluator.dispose(); drawer.dispose(); }
});
