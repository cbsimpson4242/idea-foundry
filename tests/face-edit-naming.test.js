// Persistent topological names for the face edits (docs/TOPOLOGY_NAMING.md): Press Pull, Offset Face, Move Face, Draft, Delete Face,
// Replace Face and Split Face, against the real OCCT kernel. Each step stores the names of the faces it was picked on, in every role,
// and follows an earlier step that resizes or moves the body; a face that is really gone still gives the step's repairable error; the
// faces of a face-edited body are named, so a Fillet, a sketch, a Shell or another face edit picked on it follows upstream edits too;
// files saved before rebuild exactly as they did and save byte for byte the same; naming costs a bounded number of exact distances.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { makeBox } from 'replicad';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellFaceReference } from '../src/shell.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { featureOfSession, pickFace, pickPull, pickTool, planeRefOfFace, pullNameOfFace, newModifySession, toolOfFace } from '../src/modify-session.js';
import { COVER, COVER_TRIES, coverNames, faceEditNamingCost, partNames, startFaceEditNaming, withNames } from '../src/face-ops-names-kernel.js';
import { canonicalPlane, frameOf } from '../src/frames.js';
import { parseProject, serializeProject } from '../src/project.js';
import { fieldOf, messageText } from '../src/messages.js';
import { multi, rectParts, rectangle, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
// A block: a `width` x `depth` rectangle (sketch f1: e1 front, e2 right, e3 back, e4 left) extruded `height` (f2: top `f2:end`).
const block = ({ width = 30, depth = 20, height = 15 } = {}) => {
  const sketch = rectangle(width, depth, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: height }];
};
// A second body, a box (f5): the target of Replace Face and the tool of Split Face.
const other = (rest = {}) => ({ id: 'f5', type: 'box', operation: 'new', placement: XY, u: 15, v: 30, length: 5, width: 5, height: 18, ...rest });
const named = (mesh, name, body = null) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify(Array.isArray(name) ? name : [name]) && (!body || face.body === body));
  assert.equal(found.length, 1, `expected one face named ${name}, found ${found.length}`);
  return found[0];
};
const edgeNamed = (mesh, a, b) => {
  const found = mesh.edges.filter((edge) => { const faces = (edge.name?.faces ?? []).map((set) => JSON.stringify(set)); return faces.includes(JSON.stringify(a)) && faces.includes(JSON.stringify(b)); });
  assert.equal(found.length, 1, `expected one edge between ${a} and ${b}, found ${found.length}`);
  return found[0];
};
const edgeRef = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name } : {}) });
const withoutNames = (value) => JSON.parse(JSON.stringify(value, (key, item) => (key === 'name' || key === 'pullName' ? undefined : item)));
const sameModel = (stored, fresh, what) => {
  assert.equal(stored.volume, fresh.volume, `${what}: the volume`);
  assert.deepEqual([...stored.vertices], [...fresh.vertices], `${what}: the display vertices`);
};
const move = (t, r = [0, 0, 0]) => ({ id: 'f9', type: 'move', bodies: ['f2'], t, r, pivot: [0, 0, 0] });

// ---- Picks, as the interface makes them -------------------------------------------------------------------------------------
// Press Pull of one flat face (move-ui.js faceEditPick, flatFaceEntry with the face's name): plane, pivot at the face's centre, faceRef.
function pressPull(id, face, mesh, distance, tilt = [0, 0]) {
  const pieces = mesh.faces.filter((item) => item.body === face.body && item.index === face.index);
  const min = [0, 1, 2].map((axis) => Math.min(...pieces.map((item) => item.bounds.min[axis])));
  const max = [0, 1, 2].map((axis) => Math.max(...pieces.map((item) => item.bounds.max[axis])));
  const { normal, origin } = frameOf(face.plane);
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const lift = normal.reduce((sum, component, axis) => sum + component * (centre[axis] - origin[axis]), 0);
  const pivot = centre.map((value, axis) => Math.round((value - normal[axis] * lift) * 1e4) / 1e4);
  const plane = face.plane.axis ? canonicalPlane({ ...face.plane, offset: Math.round(face.plane.offset * 1e4) / 1e4 }) : face.plane;
  return { id, type: 'face', body: face.body, plane, pivot, faceRef: exactFaceReference({ ...face, bounds: { min, max } }, { named: true }), distance, tilt };
}
// A face-level Modify step from the session (modify-session.js), its faces picked on `mesh` by name.
function modify(type, id, mesh, faces, rest = {}) {
  let session = newModifySession(type, { inputMesh: mesh });
  for (const name of faces) session = pickFace(session, named(mesh, name, 'f2'));
  if (rest.tool) session = pickTool(session, toolOfFace(named(mesh, rest.tool)));
  if (rest.pull) { const face = named(mesh, rest.pull); session = pickPull(session, planeRefOfFace(face), 'Flat face', pullNameOfFace(face)); }
  const texts = { distance: rest.distance, angle: rest.angle, dx: rest.translation?.[0], dy: rest.translation?.[1], dz: rest.translation?.[2] };
  session = { ...session, sides: rest.sides ?? session.sides, extend: rest.extend ?? session.extend, texts: { ...session.texts, ...Object.fromEntries(Object.entries(texts).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])) } };
  const feature = featureOfSession(session, id);
  validateFeature(feature);
  return feature;
}
// Each face edit picked on `mesh` (a block, and the box f5 beside it): its id is f3.
const KINDS = {
  'Press Pull': (mesh) => pressPull('f3', named(mesh, 'f2:end'), mesh, 4),
  'Offset Face': (mesh) => modify('offset-face', 'f3', mesh, ['f2:side:e2', 'f2:end'], { distance: 3 }),
  'Move Face': (mesh) => modify('move-face', 'f3', mesh, ['f2:side:e2'], { translation: [2, 0, 1] }),
  Draft: (mesh) => modify('draft', 'f3', mesh, ['f2:side:e1', 'f2:side:e3'], { pull: 'f2:start', angle: 5 }),
  'Delete Face': (mesh) => modify('delete-face', 'f3', mesh, ['f4:blend:0.0']),
  'Replace Face': (mesh) => modify('replace-face', 'f3', mesh, ['f2:end'], { tool: 'f5:+n' }),
  'Split Face': (mesh) => modify('split-face', 'f3', mesh, ['f2:end'], { tool: 'f5:-u', extend: true }),
};
// The model each kind is picked on: a block and the box beside it; Delete Face deletes a fillet's blend (f4) on the block's top front
// edge, picked by its name on the block.
function base(change = {}, boxChange = {}) {
  const steps = [...block(change), other(boxChange)];
  return steps;
}
const filletOf = (mesh) => ({ id: 'f4', type: 'round', body: 'f2', kind: 'fillet', size: 2, edges: [edgeRef(edgeNamed(mesh, ['f2:end'], ['f2:side:e1']))] });
const before_ = (kind, change, boxChange) => {
  const steps = base(change, boxChange);
  return kind === 'Delete Face' ? [...steps, filletOf(run(steps))] : steps;
};
// Upstream edits that keep every face: the block resized (and the box moved with it, so the Split tool still crosses), the block moved
// and turned by a Move step after it.
const UPSTREAM = {
  resized: [{ width: 40, height: 20 }, { u: 20, height: 24 }],
  deeper: [{ depth: 26 }, {}],
};
const MESSAGES = {
  'Press Pull': /The selected face no longer matches this body/, 'Offset Face': /A face to offset no longer exists/, 'Move Face': /A face to move no longer exists/,
  Draft: /A face to draft no longer exists/, 'Delete Face': /A face to delete no longer exists/, 'Replace Face': /A face to replace no longer exists/, 'Split Face': /A face to split no longer exists/,
};

test('each face edit stores the names of every face it was picked on, in every role', () => {
  const mesh = run(base());
  const stored = Object.fromEntries(Object.entries(KINDS).map(([kind, pick]) => [kind, pick(kind === 'Delete Face' ? run(before_(kind)) : mesh)]));
  assert.deepEqual(stored['Press Pull'].faceRef.name, { faces: ['f2:end'] });
  assert.deepEqual(stored['Offset Face'].faces.map((face) => face.name), [{ faces: ['f2:side:e2'] }, { faces: ['f2:end'] }]);
  assert.deepEqual(stored['Move Face'].faces[0].name, { faces: ['f2:side:e2'] });
  assert.deepEqual(stored.Draft.faces.map((face) => face.name.faces[0]), ['f2:side:e1', 'f2:side:e3']);
  assert.deepEqual(stored.Draft.pull, { frame: named(mesh, 'f2:start').plane });
  assert.deepEqual(stored.Draft.pullName, { faces: ['f2:start'], body: 'f2' });
  assert.deepEqual(stored['Delete Face'].faces[0].name, { faces: ['f4:blend:0.0'] });
  assert.deepEqual(stored['Replace Face'].tool.name, { faces: ['f5:+n'] });
  assert.deepEqual(stored['Split Face'].tool.name, { faces: ['f5:-u'] });
  // A Move Face of faces of two bodies stores each body's faces with their names.
  let session = newModifySession('move-face', { inputMesh: mesh });
  session = pickFace(pickFace(session, named(mesh, 'f2:side:e2')), named(mesh, 'f5:+u'));
  session = { ...session, texts: { ...session.texts, dx: '1' } };
  const across = featureOfSession(session, 'f3');
  assert.deepEqual(across.bodyFaces.map((group) => group.faces[0].name), [{ faces: ['f2:side:e2'] }, { faces: ['f5:+u'] }]);
  // A primitive's face as the pull direction follows its primitive already: no name.
  const boxed = run([{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 15 }]);
  const bottom = boxed.faces.find((face) => face.normal === '-z');
  assert.equal(pullNameOfFace(bottom), null);
});

test('each face edit follows an upstream resize and a Move of the body, and its stored values are brought up to date', () => {
  for (const [kind, pick] of Object.entries(KINDS)) {
    const picked = pick(run(before_(kind)));
    const upstream = {
      ...Object.fromEntries(Object.entries(UPSTREAM).map(([what, [change, boxChange]]) => [what, before_(kind, change, boxChange)])),
      moved: [...before_(kind), { ...move([3, -2, 1]), bodies: ['f2', 'f5'] }],
    };
    for (const [what, steps] of Object.entries(upstream)) {
      const label = `${kind}, ${what}`;
      const stored = run([...steps, picked]);
      const fresh = pick(run(steps));
      sameModel(stored, run([...steps, fresh]), label);
      // Where an upstream edit moved a face the step was picked on (a fresh pick stores other values), the step is brought up to date;
      // without names (as saved before), its stored values no longer match: the step's repairable error, as before.
      const stale = JSON.stringify(withoutNames(fresh)) !== JSON.stringify(withoutNames(picked));
      assert.equal(Boolean(stored.faceRefresh?.f3), stale, `${label}: the step is brought up to date exactly when a face it names moved`);
      const refreshed = applyFaceRefresh([...steps, picked], stored.faceRefresh);
      sameModel(run(refreshed), stored, `${label}, rebuilt from the brought-up-to-date recipe`);
      assert.equal(run(refreshed).faceRefresh?.f3, undefined, `${label}: nothing more to bring up to date`);
      if (stale) assert.throws(() => run([...steps, withoutNames(picked)]), (error) => error.featureId === 'f3', label);
      else sameModel(run([...steps, withoutNames(picked)]), stored, `${label}, unnamed`);
    }
    for (const what of ['resized', 'moved']) assert.ok(run([...upstream[what], picked]).faceRefresh?.f3, `${kind}, ${what}: brought up to date`);
    // Nothing upstream changed: nothing is brought up to date, and the model is the one the unnamed reference gives.
    const unchanged = run([...before_(kind), picked]);
    assert.equal(unchanged.faceRefresh, undefined, kind);
    sameModel(unchanged, run([...before_(kind), withoutNames(picked)]), `${kind}, unchanged`);
  }
});

test('a Move Face of faces of two bodies follows an upstream move of one of them, and fails as a whole when a face is gone', () => {
  // Two coplanar rings on XY, 10 mm tall (outer f1: r 10..20; inner f3: r 5..10), their bottoms moved down 2 mm together, picked by
  // name as the interface picks them. The inner ring is then moved 1 mm sideways upstream: its bottom follows by name.
  const ring = (id, outer, inner, u = 0) => [{ id, type: 'cylinder', operation: 'new', placement: XY, u, v: 0, diameter: 2 * outer, height: 10 },
    { id: `${id}0`, type: 'cylinder', operation: 'cut', target: id, placement: XY, u, v: 0, diameter: 2 * inner, height: 10 }];
  const rings = (u = 0) => [...ring('f1', 20, 10), ...ring('f3', 10, 5, u)];
  const pick = (features) => {
    const mesh = run(features);
    let session = newModifySession('move-face', { inputMesh: mesh });
    for (const body of ['f1', 'f3']) session = pickFace(session, mesh.faces.find((face) => face.body === body && face.normal === '-z'));
    return featureOfSession({ ...session, texts: { ...session.texts, dz: '-2' } }, 'f9');
  };
  const stored = pick(rings());
  assert.deepEqual(stored.bodyFaces.map((group) => group.faces[0].name), [{ faces: ['f1:bottom'] }, { faces: ['f3:bottom'] }]);
  const moved = run([...rings(1), stored]);
  sameModel(moved, run([...rings(1), pick(rings(1))]), 'the inner ring moved');
  assert.ok(Array.isArray(moved.faceRefresh?.f9?.bodyFaces) && moved.faceRefresh.f9.bodyFaces.length === 2, 'the groups are brought up to date');
  sameModel(run(applyFaceRefresh([...rings(1), stored], moved.faceRefresh)), moved, 'rebuilt from the brought-up-to-date recipe');
  // The inner ring's bottom cut away upstream: the whole step fails, naming the body and the face; nothing is built from the other.
  const floor = { id: 'f8', type: 'box', operation: 'cut', placement: XY, u: -12, v: -12, length: 24, width: 24, height: 0.5, lift: -0.25 };
  const cutRings = [...rings(), { ...floor, target: 'f3' }];
  assert.throws(() => run([...cutRings, stored]), (error) => error.featureId === 'f9' && /^OCCT move-face failed: Body f3, face 1 of 1: A face to move no longer exists/.test(error.message));
});

test('two faces of one step that swapped places in the body\'s face list both follow, and are brought up to date together', () => {
  // An Offset Face of the block's front and back, stored where each was before an upstream change swapped their places in the face
  // list (each one's index is now the other's): each is found by its name, and the step is brought up to date with both.
  const mesh = run(block());
  const [front, back] = ['f2:side:e1', 'f2:side:e3'].map((name) => shellFaceReference(named(mesh, name)));
  const offset = (faces) => ({ id: 'f3', type: 'offset-face', body: 'f2', faces, distance: 2 });
  const swapped = offset([{ ...front, index: back.index }, { ...back, index: front.index }]);
  validateFeature(swapped);
  const model = run([...block(), swapped]);
  sameModel(model, run([...block(), offset([front, back])]), 'the swapped faces');
  assert.deepEqual(model.faceRefresh?.f3?.faces?.map((face) => face.index), [front.index, back.index]);
});

test('a face that is really gone gives the step\'s repairable error, never another face and never the remaining faces only', () => {
  // A Cut that takes the block's top slab off (the top f2:end is gone; the cut's floor is the new top), and one that takes the right
  // end off (the right wall f2:side:e2 is gone).
  const slab = { id: 'f8', type: 'box', operation: 'cut', placement: XY, u: -5, v: -5, length: 50, width: 30, height: 0.5, lift: 14.5 };
  const end = { id: 'f8', type: 'box', operation: 'cut', placement: XY, u: 27, v: -5, length: 10, width: 30, height: 30, lift: -5 };
  const front = { ...slab, v: -5, width: 6, height: 40, lift: -5 };
  const gone = { 'Press Pull': slab, 'Offset Face': end, 'Move Face': end, Draft: front, 'Replace Face': slab, 'Split Face': slab };
  for (const [kind, cut] of Object.entries(gone)) {
    const picked = KINDS[kind](run(before_(kind)));
    assert.throws(() => run([...before_(kind), cut, picked]), (error) => error.featureId === 'f3' && MESSAGES[kind].test(error.message), kind);
    // A selection problem, not a size: the message names no input field (docs/MESSAGES.md: the panel shows it below the last field
    // while the step is edited, the timeline and one notice after a rebuild), and it is shown in the kernel's own words.
    let failure = null;
    try { run([...before_(kind), cut, picked]); } catch (error) { failure = error; }
    assert.equal(fieldOf(picked.type, failure.message), '', kind);
    assert.match(messageText(failure.message, { command: picked.type }), MESSAGES[kind], kind);
  }
  // Delete Face of a blend whose fillet is taken out upstream: the blend is gone.
  const picked = KINDS['Delete Face'](run(before_('Delete Face')));
  assert.throws(() => run([...base(), picked]), (error) => error.featureId === 'f3' && MESSAGES['Delete Face'].test(error.message));
  // The target of Replace Face gone (the box's top cut off): its repairable error.
  const replace = KINDS['Replace Face'](run(base()));
  const lid = { id: 'f8', type: 'box', operation: 'cut', placement: XY, u: 10, v: 25, length: 20, width: 20, height: 5, lift: 17 };
  assert.throws(() => run([...base(), lid, replace]), (error) => error.featureId === 'f3' && /splitting face no longer exists/.test(error.message));
});

test('faces picked on a face-edited body follow upstream edits: a fillet, a sketch on a face, a Shell and another face edit', () => {
  // After each face edit, each picked by name on the model it sees: a fillet on the edge between two faces of the edited body, a
  // boss sketched on its right side (its top, after a Draft) and joined, and an Offset Face of its back (its left side).
  const after = {
    'Press Pull': { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
    'Offset Face': { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
    'Move Face': { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
    Draft: { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:end', back: 'f2:side:e4' },
    'Delete Face': { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
    'Replace Face': { edge: [['f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
    'Split Face': { edge: [['f2:end', 'f3:back:f2:end'], ['f2:side:e2']], face: 'f2:side:e2', back: 'f2:side:e3' },
  };
  for (const [kind, pick] of Object.entries(KINDS)) {
    const { edge, face, back } = after[kind];
    const picks = (steps) => {
      const edit = pick(run(steps));
      const edited = run([...steps, edit]);
      const fillet = { id: 'f10', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [edgeRef(edgeNamed(edited, ...edge))] };
      const onFace = named(run([...steps, edit, fillet]), face, 'f2');
      // A 2 mm square about the point (5, 5, 5) taken onto the face's plane (its coordinates are measured from the world origin
      // taken onto the plane, so they do not slide with the face).
      const { right, up } = frameOf(onFace.plane);
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const sketch = sketchOf({ id: 'f11', placement: { frame: onFace.plane, name: storedFaceName(onFace.name, 'f2') }, ...rectParts(2, 2, dot([5, 5, 5], right) - 1, dot([5, 5, 5], up) - 1) });
      const boss = { id: 'f12', type: 'profile-extrude', sketch: 'f11', profiles: profiles(sketch), operation: 'join', distance: 1 };
      const offset = modify('offset-face', 'f13', run([...steps, edit, fillet, sketch, boss]), [back], { distance: 1 });
      return [edit, fillet, sketch, boss, { ...offset, id: 'f13' }];
    };
    const stored = picks(before_(kind));
    assert.ok(stored[1].edges[0].name && stored[2].placement.name && stored[4].faces[0].name, `${kind}: the later picks store names`);
    for (const [what, [change, boxChange]] of Object.entries(UPSTREAM)) {
      const steps = before_(kind, change, boxChange);
      const model = run([...steps, ...stored]);
      sameModel(model, run([...steps, ...picks(steps)]), `${kind}, ${what}`);
      if (what === 'resized') for (const id of ['f11', 'f13']) assert.ok(model.faceRefresh?.[id], `${kind}, ${what}: ${id} is brought up to date`);
    }
  }
  // A Shell of a pushed body: its removed face picked on the pushed top follows the block resized under the Press Pull.
  const shellOn = (steps) => { const edit = KINDS['Press Pull'](run(steps)); return [edit, { id: 'f10', type: 'shell', body: 'f2', faces: [shellFaceReference(named(run([...steps, edit]), 'f2:end'))], direction: 'inside', insideThickness: 1, outsideThickness: 0, kind: 'sharp', tangentChain: false }]; };
  const shelled = shellOn(base());
  // Picked on a face-edited body (the release leaves it unnamed): all of the face's names, marked.
  assert.deepEqual(shelled[1].faces[0].name, { faces: ['f2:end'], full: true });
  sameModel(run([...base({ width: 40 }), ...shelled]), run([...base({ width: 40 }), ...shellOn(base({ width: 40 }))]), 'a Shell of the pushed top');
});

test('the faces a face edit makes are named: the walls an offset builds, split pieces, two-sided draft halves, a replaced face', () => {
  const names = (mesh, body = 'f2') => mesh.faces.filter((face) => face.body === body).map((face) => face.name?.faces.join('+') ?? null).sort();
  // Press Pull keeps every name: the top on its new plane is the top.
  const pushed = run([...base(), KINDS['Press Pull'](run(base()))]);
  assert.deepEqual(names(pushed), ['f2:end', 'f2:side:e1', 'f2:side:e2', 'f2:side:e3', 'f2:side:e4', 'f2:start']);
  // Split Face by the box's side: both pieces keep the top's name, each with the side of the tool it lies on.
  const split = run([...base(), KINDS['Split Face'](run(base()))]);
  assert.ok(names(split).includes('f2:end+f3:back:f2:end') && names(split).includes('f2:end+f3:front:f2:end'), names(split).join(', '));
  // Offset Face of one piece: a wall between it and the other piece, named after both.
  const pieces = split.faces.filter((face) => face.name?.faces.includes('f3:front:f2:end'));
  const raised = run([...base(), KINDS['Split Face'](run(base())), { id: 'f4', type: 'offset-face', body: 'f2', faces: pieces.map(shellFaceReference), distance: 2 }]);
  assert.ok(names(raised).includes('f4:wall:f2:end'), names(raised).join(', '));
  // A Symmetric draft of the sides of a block centred on the neutral plane: each side's halves, front and back.
  const centred = [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 20, lift: -10 }];
  const sides = run(centred).faces.filter((face) => face.normal === '+x' || face.normal === '-x').map(shellFaceReference);
  const drafted = run([...centred, { id: 'f3', type: 'draft', body: 'f1', faces: sides, pull: XY, angle: 5, sides: 'symmetric' }]);
  assert.deepEqual(names(drafted, 'f1'), ['f1:+n', 'f1:+u+f3:front:f1:+u', 'f1:+u+f3:back:f1:+u', 'f1:+v', 'f1:-n', 'f1:-u+f3:front:f1:-u', 'f1:-u+f3:back:f1:-u', 'f1:-v'].sort());
  // Replace Face: the face on the target carries the replaced face's name; Delete Face: the neighbours that close the gap keep theirs.
  assert.ok(names(run([...base(), KINDS['Replace Face'](run(base()))])).includes('f2:end'));
  assert.deepEqual(names(run([...before_('Delete Face'), KINDS['Delete Face'](run(before_('Delete Face')))])), ['f2:end', 'f2:side:e1', 'f2:side:e2', 'f2:side:e3', 'f2:side:e4', 'f2:start']);
});

test('a two-sided draft names its halves by their side of the neutral plane: Flip does not move a reference to the other half', () => {
  // A box centred on the XY plane, its right and left sides drafted Symmetric or Two Sides about that plane. A boss sketched on the
  // upper half of its right side and a fillet on that half's edge with the back side, both picked by name. Flip leaves a Symmetric
  // draft as it is and turns a Two Sides draft's angles over; either way the halves keep their names by side (`front`: above the
  // plane, which its normal points to), so the sketch and the fillet stay on the upper half, warm (step reuse) and cold.
  const centred = [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 20, lift: -10 }];
  const sides = run(centred).faces.filter((face) => face.normal === '+x' || face.normal === '-x').map(shellFaceReference);
  const centre = (face) => [0, 1, 2].map((axis) => (face.bounds.min[axis] + face.bounds.max[axis]) / 2);
  for (const [kind, rest] of [['Symmetric', { sides: 'symmetric', angle: 5 }], ['Two Sides', { sides: 'two', angle: 5, angle2: 10 }]]) {
    const draft = { id: 'f3', type: 'draft', body: 'f1', faces: sides, pull: XY, ...rest };
    validateFeature(draft);
    const drafted = run([...centred, draft]);
    const upper = named(drafted, ['f1:+u', 'f3:front:f1:+u'], 'f1');
    assert.ok(centre(upper)[2] > 0, `${kind}: the front half is the upper half`);
    const fillet = { id: 'f4', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeRef(edgeNamed(drafted, ['f1:+u', 'f3:front:f1:+u'], ['f1:+v']))] };
    const onFace = named(run([...centred, draft, fillet]), ['f1:+u', 'f3:front:f1:+u'], 'f1');
    const { right, up } = frameOf(onFace.plane);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const sketch = sketchOf({ id: 'f5', placement: { frame: onFace.plane, name: storedFaceName(onFace.name, 'f1') }, ...rectParts(2, 2, dot([30, 8, 5], right) - 1, dot([30, 8, 5], up) - 1) });
    const boss = { id: 'f6', type: 'profile-extrude', sketch: 'f5', profiles: profiles(sketch), operation: 'join', distance: 1 };
    const steps = [...centred, draft, fillet, sketch, boss];
    assert.ok(fillet.edges[0].name && sketch.placement.name, `${kind}: the picks store names`);
    const flipped = steps.map((step) => (step.id === 'f3' ? { ...step, flip: true } : step));
    const evaluator = createDocumentEvaluator({ stepReuse: true });
    try {
      const warm = [evaluator.evaluate(resolveFeatures(steps)), evaluator.evaluate(resolveFeatures(flipped))];
      for (const [mode, model, unflipped] of [['cold', run(flipped), run(steps)], ['warm', warm[1], warm[0]]]) {
        const what = `${kind}, Flip, ${mode}`;
        // The halves keep their names by side.
        assert.ok(centre(named(model, ['f1:+u', 'f3:front:f1:+u'], 'f1'))[2] > 0, `${what}: the front half is still the upper half`);
        assert.ok(centre(named(model, ['f1:+u', 'f3:back:f1:+u'], 'f1'))[2] < 0, `${what}: the back half is still the lower half`);
        // The fillet's blend and the boss stay on the upper half.
        const blend = named(model, 'f4:blend:0.0', 'f1');
        // (a blend runs on a little past its edge's end into the other half, so it is told by its ends: up to the top, not to the bottom)
        assert.ok(blend.bounds.max[2] > 10 - 1e-3 && blend.bounds.min[2] > -9, `${what}: the fillet is on the upper half (z ${blend.bounds.min[2]} to ${blend.bounds.max[2]})`);
        assert.ok(centre(named(model, 'f6:end', 'f1'))[2] > 0, `${what}: the boss is on the upper half`);
        if (kind === 'Symmetric') {
          // Flip changes nothing in a Symmetric draft: the same model (built about a splitting plane facing the other way, so to
          // rounding, and its display in another order: every face of every name in the same place), and nothing is brought up to
          // date.
          assert.ok(Math.abs(model.volume - unflipped.volume) <= 1e-9 * unflipped.volume, `${what}: the volume`);
          const placed = (mesh) => mesh.faces.map((face) => `${face.name?.faces.join('+')} ${[...face.bounds.min, ...face.bounds.max].map((value) => value.toFixed(4)).join(' ')}`).sort();
          assert.deepEqual(placed(model), placed(unflipped), `${what}: every face, by name and place`);
          assert.equal(model.faceRefresh, undefined, `${what}: nothing is brought up to date`);
        }
      }
    } finally { evaluator.dispose(); }
  }
});

test('each piece of a Replace Face target carries the names of the replaced faces it covers, not of every replaced face', () => {
  // Two bosses apart on a block, their tops replaced by one plane above them: each top's piece on the plane is that top only. Two
  // tops side by side (one face split in two) replaced together: the one piece over both carries both names.
  const bosses = [...block(), { id: 'b1', type: 'box', operation: 'join', placement: XY, u: 2, v: 5, length: 6, width: 6, height: 3, lift: 15 },
    { id: 'b2', type: 'box', operation: 'join', placement: XY, u: 20, v: 5, length: 6, width: 6, height: 3, lift: 15 }];
  const mesh = run(bosses);
  const plane = { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 22 } } };
  const replace = { id: 'f3', type: 'replace-face', body: 'f2', faces: [shellFaceReference(named(mesh, 'b1:+n')), shellFaceReference(named(mesh, 'b2:+n'))], tool: plane };
  validateFeature(replace);
  const replaced = run([...bosses, replace]);
  // Telling the pieces apart stays within Replace Face's bound (the cost test below): at most four exact distances per face.
  const faces = replaced.faces.filter((face) => face.body === 'f2').length;
  assert.ok(faceEditNamingCost().distances <= 4 * faces, `${faceEditNamingCost().distances} exact distances for ${faces} faces`);
  const top = (mesh) => mesh.faces.filter((face) => face.body === 'f2' && face.normal === '+z' && face.bounds.min[2] > 21.9).map((face) => `${face.name?.faces.join('+')} ${face.bounds.min[0]}`).sort();
  assert.deepEqual(top(replaced), ['b1:+n 2', 'b2:+n 20']);
  // The top split in two, both pieces replaced by a plane above: one face on the plane over both, with both pieces' names.
  const split = { id: 'f3', type: 'split-face', body: 'f2', faces: [shellFaceReference(named(run(block()), 'f2:end'))], tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 12 } } }, extend: true };
  const halves = run([...block(), split]).faces.filter((face) => face.body === 'f2' && face.normal === '+z');
  const both = { id: 'f4', type: 'replace-face', body: 'f2', faces: halves.map(shellFaceReference), tool: plane };
  assert.deepEqual(top(run([...block(), split, both])), ['f2:end+f3:back:f2:end+f3:front:f2:end 0']);
});

test('names stay of one length over repeated face edits', () => {
  // The top split, one piece offset, the top split again: every new name is after the root of the face it comes from.
  const steps = base();
  let length = null;
  for (let k = 0; k < 4; k++) {
    const mesh = run(steps);
    const top = mesh.faces.find((face) => face.body === 'f2' && face.normal === '+z' && face.bounds.max[0] > 29.9);
    const cut = { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 5 + 5 * k } } };
    steps.push({ id: `s${k}`, type: 'split-face', body: 'f2', faces: [shellFaceReference(top)], tool: cut, extend: true });
    const piece = run(steps).faces.find((face) => face.body === 'f2' && face.name?.faces.includes(`s${k}:back:f2:end`));
    steps.push({ id: `o${k}`, type: 'offset-face', body: 'f2', faces: [shellFaceReference(piece)], distance: 1 });
    const longest = Math.max(...run(steps).faces.flatMap((face) => face.name?.faces ?? []).map((name) => name.length));
    length ??= longest;
    assert.ok(longest <= length + 2, `names after round ${k} (${longest}) are no longer than after the first (${length}) but for the step id`);
  }
});

// ---- Files saved before ------------------------------------------------------------------------------------------------------
const valuesOf = (features) => {
  try {
    const mesh = run(features);
    return { volume: mesh.volume, bodies: mesh.bodies.map((body) => body.id), faces: mesh.faces.length, vertices: mesh.vertices.length,
      hash: createHash('sha1').update(Buffer.from(new Float32Array(mesh.vertices).buffer)).digest('hex') };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};
const shownEdgeName = (name) => name && name.faces.map((set) => set.join('|')).join(' / ') + (name.of ? ` #${name.index}/${name.of}@${name.axis}` : '');
const rounded = (point) => point.map((value) => Math.round(value * 1e5) / 1e5 + 0);

test('files saved before face-edit names rebuild exactly as they did, keep every edge name, and save byte for byte the same', async () => {
  // Saved by the version before this one, each step picked on the model it sees as that version picks (tests/fixtures/face-edits/
  // face-edits-*-main.foundry.json; kept in their own folder, see the note in docs/TOPOLOGY_NAMING.md): every face edit (Press Pull
  // of one face and of two bodies' faces, Offset Face, Move Face of one body and of two, Draft, Delete Face, Replace Face, Split Face),
  // each followed by Fillets or Chamfers, sketches on faces with bosses and Shells; a box Joined flush with a pushed top and a fillet
  // and a sketch on the merged top, whose names that version stored. `face-edits-main-values.json` holds what main gives for them
  // (computed by running main, at the merge that brought its Booleans on copies of their input bodies, on these files): each step's
  // model, and the name of every edge it named. Main's Booleans on copies changed two volumes in their last digit (a tolerance is no
  // longer raised in place and carried into a later step, docs/STEP_REUSE.md), so the values are main's as it is now, not as it was
  // when the files were saved; this branch must give exactly the same.
  const want = JSON.parse(await readFile(new URL('./fixtures/face-edits/face-edits-main-values.json', import.meta.url), 'utf8'));
  for (const name of ['face-edits-move', 'face-edits-shape']) {
    const text = await readFile(new URL(`./fixtures/face-edits/${name}-main.foundry.json`, import.meta.url), 'utf8');
    const project = parseProject(text);
    const { features } = project;
    for (let at = 1; at <= features.length; at++) {
      assert.deepEqual(valuesOf(features.slice(0, at)), want[name].steps[features[at - 1].id], `${name}: the model after ${features[at - 1].id}`);
    }
    const mesh = run(features);
    assert.equal(mesh.faceRefresh, undefined, `${name}: nothing is brought up to date`);
    const now = new Map(mesh.edges.map((edge) => [JSON.stringify(rounded(edge.m)), edge.name]));
    for (const [m, edgeName] of want[name].edges) assert.equal(shownEdgeName(now.get(JSON.stringify(m))), edgeName, `${name}: the edge at ${m}`);
    // The edges that version left unnamed (on the face-edited bodies) are named now, and so is every face.
    assert.ok(mesh.edges.filter((edge) => edge.name).length > want[name].edges.length, `${name}: new edge names`);
    assert.ok(mesh.faces.every((face) => face.name), `${name}: every face is named`);
    // Opened, rebuilt and saved again: the same bytes.
    const again = serializeProject({ name: project.name, features: applyFaceRefresh(features, mesh.faceRefresh), metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });
    assert.equal(again, text, `${name}: saved byte for byte the same`);
  }
});

// ---- Cost --------------------------------------------------------------------------------------------------------------------
// A plate with a grid of round through holes (4 + columns x rows faces), its right side picked by name.
const holePlate = (columns, rows) => {
  const shapes = [{ rect: [columns * 6, rows * 6, 0, 0] }];
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) shapes.push({ circle: [1, 3 + 6 * i, 3 + 6 * j] });
  const sketch = multi(shapes, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [analyzeSketch(sketch).profiles.find((profile) => profile.holes?.length === columns * rows).key], operation: 'new', distance: 4 }];
};

test('naming a face edit makes a bounded number of exact distance computations', () => {
  // A 4 x 6 plate (30 faces). History names every face the splitter and the Booleans hand on; only the merge of one surface's faces
  // that follows (whose history is not reachable) asks a point inside each face it did not keep as it was, and one distance to the
  // face it lies on: at most two per face of the result where the merge joins pieces of a few faces (Press Pull, Offset Face, Move
  // Face, Delete Face of a hole's wall), at most four where every hole wall is joined to its extension (Replace Face of the top by a
  // plane above it: each wall is two faces before the merge). Draft and a Split Face by a plane ask none.
  const plate = holePlate(4, 6);
  const mesh = run(plate);
  const right = mesh.faces.find((face) => face.normal === '+x');
  const top = mesh.faces.find((face) => face.normal === '+z');
  const hole = mesh.faces.find((face) => face.surface === 'CYLINDRE');
  const steps = {
    'Press Pull': pressPull('f3', top, mesh, 2),
    'Offset Face': { id: 'f3', type: 'offset-face', body: 'f2', faces: [shellFaceReference(right)], distance: 2 },
    'Move Face': { id: 'f3', type: 'move-face', body: 'f2', faces: [shellFaceReference(right)], translation: [2, 0, 0] },
    Draft: { id: 'f3', type: 'draft', body: 'f2', faces: [shellFaceReference(right)], pull: XY, angle: 3, sides: 'one' },
    'Split Face': { id: 'f3', type: 'split-face', body: 'f2', faces: [shellFaceReference(top)], tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 12 } } }, extend: true },
    'Delete Face': { id: 'f3', type: 'delete-face', body: 'f2', faces: [shellFaceReference(hole)] },
    'Replace Face': { id: 'f3', type: 'replace-face', body: 'f2', faces: [shellFaceReference(top)], tool: { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 6 } } } },
  };
  for (const [kind, step] of Object.entries(steps)) {
    const edited = run([...plate, step]);
    const cost = faceEditNamingCost();
    const faces = edited.faces.filter((face) => face.body === 'f2').length;
    assert.ok(edited.faces.every((face) => face.name), `${kind}: every face is named`);
    const bound = kind === 'Replace Face' ? 4 : 2;
    assert.ok(cost.distances <= bound * faces, `${kind}: ${cost.distances} exact distances for ${faces} faces (bound: ${bound} per face)`);
    if (kind === 'Draft' || kind === 'Split Face') assert.equal(cost.distances, 0, `${kind}: no distance`);
    assert.equal(cost.failures, 0, `${kind}: no naming failed`);
  }
});

test('naming that fails leaves the faces unnamed and is counted; it never fails the step', () => {
  // A face whose shape cannot be read: the names it would add, and the cells' names, are not given; nothing throws.
  const box = makeBox([0, 0, 0], [1, 1, 1]);
  const broken = { get wrapped() { throw new Error('unreadable'); } };
  try {
    startFaceEditNaming();
    assert.equal(withNames(box, null, [{ face: broken, name: 'f3:front:f1:+u' }]), null);
    const faces = box.faces, sets = faces.map(() => ['f1:+u']);
    faces.forEach((face) => face.delete());
    assert.equal(partNames(box, sets, [broken]).size, 0);
    assert.equal(faceEditNamingCost().failures, 2);
  } finally { box.delete(); }
});

test('a Replace Face piece whose naming fails is left unnamed and counted; the step does not fail', () => {
  // A cell whose shape cannot be read: the piece that would take the replaced faces' names keeps none (and no COVER), the cell's other
  // faces keep theirs, and the failure is counted.
  const broken = { get wrapped() { throw new Error('unreadable'); } };
  startFaceEditNaming();
  const samples = [{ p: [0, 0, 0], n: [0, 0, 1], at: 0 }, { p: [1, 0, 0], n: [0, 0, 1], at: 1 }];
  const named = coverNames([[COVER], ['f1:+u']], broken, { samples, sets: [['a:+n'], ['b:+n']], side: 'outside', eps: 1e-3, within: () => true });
  assert.deepEqual(named, [null, ['f1:+u']]);
  assert.equal(faceEditNamingCost().failures, 1);
});

test('Replace Face of twelve faces asks at most COVER_TRIES exact distances per replaced face for each piece', () => {
  // Twelve bosses apart on a block, their tops replaced by one plane above them (a piece over each), and a block's top split into
  // twelve strips replaced together (one piece over all twelve). Each piece is asked about each replaced face with at most
  // COVER_TRIES points; here each face a piece covers is found by its first point, and no other is asked at all.
  const plane = { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 22 } } };
  const wide = rectangle(60, 44, { id: 'f1' });
  const slab = [wide, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(wide), operation: 'new', distance: 15 }];
  const bosses = [...slab];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) bosses.push({ id: `b${i}${j}`, type: 'box', operation: 'join', placement: XY, u: 3 + 15 * i, v: 3 + 14 * j, length: 8, width: 8, height: 3, lift: 15 });
  const tops = run(bosses).faces.filter((face) => face.body === 'f2' && face.normal === '+z' && face.bounds.min[2] > 17.9);
  assert.equal(tops.length, 12);
  const apart = run([...bosses, { id: 'f3', type: 'replace-face', body: 'f2', faces: tops.map(shellFaceReference), tool: plane }]);
  let cost = faceEditNamingCost();
  assert.equal(cost.failures, 0);
  assert.equal(cost.coverCells, 12);
  assert.ok(cost.cover <= COVER_TRIES * 12 * cost.coverCells, 'the bound');
  assert.equal(cost.cover, 12, 'one distance for each piece');
  const pieces = apart.faces.filter((face) => face.body === 'f2' && face.normal === '+z' && face.bounds.min[2] > 21.9);
  assert.deepEqual(pieces.map((face) => face.name.faces.join('+')).sort(), tops.map((face) => face.name.faces.join('+')).sort(), 'each piece carries its own top\'s name');
  let strips = [...slab];
  for (let k = 1; k < 12; k++) {
    const piece = run(strips).faces.filter((face) => face.body === 'f2' && face.normal === '+z').sort((a, b) => b.bounds.max[0] - a.bounds.max[0])[0];
    strips.push({ id: `s${k}`, type: 'split-face', body: 'f2', faces: [shellFaceReference(piece)], tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 5 * k } } }, extend: true });
  }
  const split = run(strips).faces.filter((face) => face.body === 'f2' && face.normal === '+z');
  assert.equal(split.length, 12);
  const together = run([...strips, { id: 'f3', type: 'replace-face', body: 'f2', faces: split.map(shellFaceReference), tool: plane }]);
  cost = faceEditNamingCost();
  assert.equal(cost.failures, 0);
  assert.equal(cost.coverCells, 1);
  assert.ok(cost.cover <= COVER_TRIES * 12, 'the bound');
  assert.equal(cost.cover, 12, 'one distance for each strip');
  const over = together.faces.filter((face) => face.body === 'f2' && face.normal === '+z' && face.bounds.min[2] > 21.9);
  assert.equal(over.length, 1);
  assert.deepEqual(over[0].name.faces, [...new Set(split.flatMap((face) => face.name.faces))].sort(), 'the piece over all twelve carries all their names');
});
