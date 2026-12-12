// Persistent topological names for Shell and Thread (docs/TOPOLOGY_NAMING.md, stage 2), against the real OCCT kernel: a Shell's
// removed faces and a Thread's cylinder, picked on the model they see, stay on the same logical faces when an earlier step resizes,
// moves or turns the body; a face that is really gone still gives the repairable error; the faces a Shell makes are named, so faces
// and edges picked on a shelled body follow upstream edits too; names stay short over repeated Shells; files saved before
// (tests/fixtures/*-main.foundry.json) rebuild exactly as they did, and every edge name that version gave is given unchanged.
// A face Extrude side keeps its name when a later step merges an earlier-sorting name into the face beside it, and a face picked on
// such a side follows a reordered recipe and a second push inserted upstream.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread, threadFaceReference, threadSupportFaces } from '../src/thread.js';
import { shellNames, shellNamingCost } from '../src/shell-kernel.js';
import { makeBox, makeCompound } from 'replicad';
import { faceObject } from '../src/extrude-options.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, faceCandidates, storedFaceName, validFaceName } from '../src/face-names.js';
import { EARLIER_ONLY, JOINED_ONLY, NEW_ONLY, besideName, besideNames, earlierNames, edgeNames, publicNames, shellName, stableRoot, timelineRank } from '../src/topology-names.js';
import { dependencyGraph } from '../src/timeline.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { circleSketch, multi, rectangle } from './sketch-fixtures.js';
import { fieldOf, messageText } from '../src/messages.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
// A block: a `width` x `depth` rectangle (sketch f1: e1 front, e2 right, e3 back, e4 left) extruded `height` (f2: top `f2:end`).
const block = ({ width = 30, depth = 20, height = 15 } = {}) => {
  const sketch = rectangle(width, depth, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: height }];
};
const faceNamed = (mesh, name, body = null) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]) && (!body || face.body === body));
  assert.equal(found.length, 1, `expected one face named ${name}, found ${found.length}`);
  return found[0];
};
const edgeNamed = (mesh, a, b) => {
  const found = mesh.edges.filter((edge) => { const faces = (edge.name?.faces ?? []).map((set) => JSON.stringify(set)); return faces.includes(JSON.stringify(a)) && faces.includes(JSON.stringify(b)); });
  assert.equal(found.length, 1, `expected one edge between ${a} and ${b}, found ${found.length}`);
  return found[0];
};
// A Shell of body f2 removing the faces of these names, picked on `mesh` as the interface picks them (shell-session.js).
const shellOn = (mesh, names, rest = {}) => ({ id: 'f3', type: 'shell', body: 'f2', faces: names.map((name) => shellFaceReference(faceNamed(mesh, name, 'f2'))).sort((a, b) => a.index - b.index),
  direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false, ...rest });
const withoutNames = (value) => JSON.parse(JSON.stringify(value, (key, item) => (key === 'name' ? undefined : item)));
const edgeRef = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name } : {}) });
const placementOn = (face) => ({ frame: face.plane, ...(face.name ? { name: storedFaceName(face.name, face.body) } : {}) });
// A model's values: volume, bodies, faces and display vertices (count and hash).
const valuesOf = (features) => {
  try {
    const mesh = run(features);
    return { volume: mesh.volume, bodies: mesh.bodies.map((body) => body.id), faces: mesh.faces.length, vertices: mesh.vertices.length,
      hash: createHash('sha1').update(Buffer.from(new Float32Array(mesh.vertices).buffer)).digest('hex') };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};
const sameModel = (stored, fresh, what) => {
  assert.equal(stored.volume, fresh.volume, `${what}: the volume`);
  assert.deepEqual([...stored.vertices], [...fresh.vertices], `${what}: the display vertices`);
};
const move = (r, t) => ({ id: 'f9', type: 'move', bodies: ['f2'], t, r, pivot: [0, 0, 0] });

test('a Shell\'s removed faces are stored with their names and follow an upstream resize, a Move and a rotation of the body', () => {
  const picked = shellOn(run(block()), ['f2:end', 'f2:side:e1']);
  assert.deepEqual(picked.faces.map((face) => face.name), [{ faces: ['f2:side:e1'] }, { faces: ['f2:end'] }]);
  validateFeature(picked);
  const upstream = {
    resized: block({ width: 40, height: 20 }),
    deeper: block({ depth: 26 }),
    moved: [...block(), move([0, 0, 0], [12, -7, 4])],
    turned: [...block(), move([0, 0, 90], [5, 0, 0])],
    tilted: [...block(), move([30, 0, 0], [0, 0, 2])],
  };
  for (const [what, before] of Object.entries(upstream)) {
    const stored = run([...before, picked]);
    // The same faces picked again on the edited model give the same Shell.
    const fresh = shellOn(run(before), ['f2:end', 'f2:side:e1']);
    sameModel(stored, run([...before, fresh]), what);
    // The kernel brought the stored faces up to date: the recipe it reports holds the faces where they are now.
    assert.ok(stored.faceRefresh?.f3?.faces, `${what}: the Shell's faces are brought up to date`);
    const refreshed = applyFaceRefresh([...before, picked], stored.faceRefresh).at(-1);
    assert.deepEqual(refreshed.faces.map(({ index, center }) => ({ index, center })), fresh.faces.map(({ index, center }) => ({ index, center })), what);
    sameModel(run([...before, refreshed]), stored, `${what}, rebuilt from the brought-up-to-date recipe`);
    // Without names (as saved before), the stored index and centre no longer match: the repairable error, as before.
    assert.throws(() => run([...before, withoutNames(picked)]), (error) => error.featureId === 'f3' && /selected face no longer exists/.test(error.message), what);
  }
  // Nothing upstream changed: nothing is brought up to date, and the model is the one the unnamed reference gives.
  const unchanged = run([...block(), picked]);
  assert.equal(unchanged.faceRefresh, undefined);
  sameModel(unchanged, run([...block(), withoutNames(picked)]), 'unchanged');
});

test('a removed face that is really gone gives the repairable error, and is never moved onto another face', () => {
  const picked = shellOn(run(block()), ['f2:end', 'f2:side:e1']);
  // A Cut that takes the whole top slab off: the top (f2:end) is gone, the cut's floor is the new top.
  const slab = { id: 'f9', type: 'box', operation: 'cut', placement: XY, u: -5, v: -5, length: 40, width: 30, height: 0.5, lift: 14.5 };
  assert.ok(run([...block(), slab]).faces.some((face) => face.name?.faces.includes('f9:-n')), 'the top is the cut floor');
  assert.throws(() => run([...block(), slab, picked]), (error) => error.featureId === 'f3' && /selected face no longer exists/.test(error.message));
  // A reference whose stored values disagree (its centre off its stored plane) describes no picked face: today's guard refuses it.
  const garbled = { ...picked, faces: picked.faces.map((face, index) => (index ? { ...face, center: [999, 999, 999] } : face)) };
  assert.throws(() => run([...block(), garbled]), /selected face no longer exists/);
});

test('a removed face that is gone gives the plain repairable message, with no thickness advice and no thickness field', () => {
  const picked = shellOn(run(block()), ['f2:end']);
  const slab = { id: 'f9', type: 'box', operation: 'cut', placement: XY, u: -5, v: -5, length: 40, width: 30, height: 0.5, lift: 14.5 };
  for (const features of [[...block(), slab, picked], [...block(), slab, withoutNames(picked)]]) {
    let failure = null;
    try { run(features); } catch (error) { failure = error; }
    assert.equal(failure?.featureId, 'f3');
    assert.equal(failure.message, 'OCCT shell failed: A selected face no longer exists. Re-select the faces to remove.');
    // Not a thickness problem: the message names no field (the panel shows it below the last field, as a missing selection) and
    // gives no thickness advice.
    assert.equal(fieldOf('shell', failure.message), '');
    assert.doesNotMatch(messageText(failure.message, { command: 'shell' }), /thickness/i);
  }
  // A thickness problem that names no side still goes under the thickness field shown.
  assert.equal(fieldOf('shell', 'OCCT shell failed: offset failed Try a smaller thickness, a different selection, or another offset type.'), 'thickness');
});

test('the faces a Shell makes are named after the faces they come from, in every direction', () => {
  const mesh = run(block());
  const names = (rest) => run([...block(), shellOn(mesh, ['f2:end', 'f2:side:e1'], rest)]).faces.map((face) => face.name?.faces.join('+') ?? null).sort();
  assert.deepEqual(names({}), ['f2:side:e2', 'f2:side:e3', 'f2:side:e4', 'f2:start', 'f3:inner:f2:side:e2', 'f3:inner:f2:side:e3', 'f3:inner:f2:side:e4', 'f3:inner:f2:start', 'f3:rim:f2:end', 'f3:rim:f2:side:e1']);
  assert.deepEqual(names({ direction: 'outside', insideThickness: 0, outsideThickness: 1 }), ['f2:side:e2', 'f2:side:e3', 'f2:side:e4', 'f2:start', 'f3:outer:f2:side:e2', 'f3:outer:f2:side:e3', 'f3:outer:f2:side:e4', 'f3:outer:f2:start', 'f3:rim:f2:end', 'f3:rim:f2:side:e1']);
  // Rounded, both ways: the rounded corners outside are named after the faces that meet there.
  const both = names({ direction: 'both', outsideThickness: 1, kind: 'rounded' });
  assert.ok(both.every(Boolean), 'every face is named');
  assert.ok(both.includes('f3:outer:f2:side:e2&f2:start') && both.includes('f3:outer:f2:side:e2&f2:side:e3&f2:start') && both.includes('f3:inner:f2:start'));
  // A closed body (no face removed): the cavity walls are named inside.
  assert.deepEqual(run([...block(), { ...shellOn(mesh, []), faces: [] }]).faces.map((face) => face.name?.faces[0]).filter((name) => name.startsWith('f3:')).sort(),
    ['f3:inner:f2:end', 'f3:inner:f2:side:e1', 'f3:inner:f2:side:e2', 'f3:inner:f2:side:e3', 'f3:inner:f2:side:e4', 'f3:inner:f2:start']);
});

test('a Hole, a fillet and a face Extrude picked on a shelled body follow an upstream resize', () => {
  // Each step picked on the model it sees, as the interface does: a Shell of the top, a Hole on the inner floor, a fillet on the
  // rim's outer back edge and a face Extrude of the rim.
  const picks = (before) => {
    const shell = shellOn(run(before), ['f2:end']);
    const shelled = run([...before, shell]);
    const floor = faceNamed(shelled, 'f3:inner:f2:start');
    const hole = { id: 'f4', type: 'hole', placement: 'point', face: faceObject(floor), point: [10, 8, 2], holeType: 'simple', tap: 'simple', diameter: 4, extent: 'distance', depth: 1, drillPoint: 'flat' };
    const fillet = { id: 'f5', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [edgeRef(edgeNamed(run([...before, shell, hole]), ['f2:side:e3'], ['f3:rim:f2:end']))] };
    const rim = faceNamed(run([...before, shell, hole, fillet]), 'f3:rim:f2:end');
    const push = { id: 'f6', type: 'extrude', body: 'f2', plane: rim.plane, pivot: [...rim.center], faceRef: exactFaceReference(rim, { named: true }), distance: 3, operation: 'join' };
    return [shell, hole, fillet, push];
  };
  const stored = picks(block());
  assert.deepEqual(stored[1].face.name, { faces: ['f3:inner:f2:start'] });
  assert.deepEqual(stored[2].edges[0].name, { faces: [['f2:side:e3'], ['f3:rim:f2:end']] });
  assert.deepEqual(stored[3].faceRef.name, { faces: ['f3:rim:f2:end'] });
  for (const change of [{ width: 40 }, { depth: 26, height: 20 }, { width: 24, height: 12 }]) {
    const before = block(change);
    const model = run([...before, ...stored]);
    sameModel(model, run([...before, ...picks(before)]), JSON.stringify(change));
    for (const id of ['f4', 'f5', 'f6']) assert.ok(id === 'f5' || model.faceRefresh?.[id], `${id} is brought up to date`);
  }
  // Without names (as saved before), the Hole's face is no longer where it was stored: the repairable error, as before.
  assert.throws(() => run([...block({ width: 40 }), ...stored.slice(0, 1), withoutNames(stored[1])]), (error) => error.featureId === 'f4' && /no longer exists/.test(error.message));
  assert.throws(() => run([...block({ width: 40 }), ...stored.slice(0, 2), withoutNames(stored[2])]), (error) => error.featureId === 'f5' && /no longer exists/.test(error.message));
});

test('ten successive Shells keep names of one length; a face picked after each is stored with a valid name', () => {
  const features = block();
  let mesh = run(features);
  let longest = null;
  for (let k = 0; k < 10; k++) {
    // Shell the top, then fill the cavity flush (a Shell of a shelled cup's rim is refused by OpenCascade): each Shell opens a top
    // whose names came through the Shells before it.
    const top = mesh.faces.find((face) => face.plane?.axis === 'z' && face.plane.sign === 1 && Math.abs(face.center[2] - 15) < 1e-6);
    const reference = shellFaceReference(top);
    assert.ok(validFaceName(reference.name, { body: false }), `the top picked before Shell ${k} is stored with a valid name`);
    assert.deepEqual(reference.name.faces, k ? [`b${k - 1}:+n`, `s${k - 1}:rim:f2:end`] : ['f2:end']);
    features.push({ id: `s${k}`, type: 'shell', body: 'f2', faces: [reference], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false });
    mesh = run(features);
    const names = mesh.faces.flatMap((face) => face.name?.faces ?? []);
    assert.equal(mesh.faces.filter((face) => !face.name).length, 0, `every face is named after Shell ${k}`);
    assert.ok(names.includes(`s${k}:inner:f2:start`) && names.includes(`s${k}:rim:f2:end`), `Shell ${k} names its floor and rim after the first faces`);
    const length = Math.max(...names.map((name) => name.length));
    longest ??= length;
    assert.equal(length, longest, `names after Shell ${k} are as long as after the first`);
    // A face and an edge picked now are stored with valid names.
    const floor = faceNamed(mesh, `s${k}:inner:f2:start`);
    assert.ok(validFaceName(storedFaceName(floor.name)));
    assert.ok(mesh.edges.every((edge) => edge.name), 'every edge is named');
    features.push({ id: `b${k}`, type: 'box', operation: 'join', placement: XY, u: 2, v: 2, length: 26, width: 16, height: 13, lift: 2 });
    mesh = run(features);
  }
  // Ten Shells on: a Shell picked on the first model still follows the block resized under all of them.
  const resized = [...block({ width: 34 }), ...features.slice(2)];
  assert.equal(run(resized).faceRefresh?.s0 !== undefined, true);
});

const cylinder = (rest = {}) => ({ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 10, height: 20, ...rest });
const threadOn = (mesh, rest = {}) => {
  const wall = mesh.faces.find((face) => face.cylinder && !face.cylinder.internal);
  return { ...defaultThread(wall.cylinder), id: 'f2', faces: [threadFaceReference(wall)], fullLength: false, offset: 2, length: 12, ...rest };
};

test('a Thread follows an upstream move of its cylinder, modeled or cosmetic', () => {
  for (const modeled of [true, false]) {
    const picked = threadOn(run([cylinder()]), { modeled });
    assert.deepEqual(picked.faces[0].name, { faces: ['f1:side'] });
    validateFeature(picked);
    // (A modeled thread is a slow build: two of the edits for it, all four for a cosmetic one.)
    const edits = [[cylinder({ u: 12, v: -4 })], [cylinder(), { ...move([90, 0, 0], [0, 8, 3]), bodies: ['f1'] }], [cylinder({ height: 26, u: 5 })], [cylinder(), { ...move([0, 0, 0], [0, 8, 3]), bodies: ['f1'] }]];
    for (const before of modeled ? edits.slice(0, 2) : edits) {
      const stored = run([...before, picked]);
      const fresh = run([...before, threadOn(run(before), { modeled })]);
      sameModel(stored, fresh, `${modeled ? 'modeled' : 'cosmetic'} after ${JSON.stringify(before.at(-1))}`);
      assert.deepEqual(stored.cosmeticThreads.map((thread) => thread.segments.slice(0, 6)), fresh.cosmeticThreads.map((thread) => thread.segments.slice(0, 6)));
      assert.ok(stored.faceRefresh?.f2?.faces, 'the thread face is brought up to date');
      // Without a name (as saved before), the cylinder is no longer at the stored centre: the repairable error, as before.
      assert.throws(() => run([...before, withoutNames(picked)]), (error) => error.featureId === 'f2' && /no longer exists or is ambiguous/.test(error.message));
    }
  }
});

test('a modeled Thread keeps the names of the faces it does not replace: a face Extrude of the cap follows an upstream edit', () => {
  const picked = threadOn(run([cylinder()]), { modeled: true });
  const threaded = run([cylinder(), picked]);
  const top = faceNamed(threaded, 'f1:top');
  assert.ok(faceNamed(threaded, 'f1:bottom'));
  const push = { id: 'f3', type: 'extrude', body: 'f1', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 4, operation: 'join' };
  for (const height of [26]) {
    const before = [cylinder({ height })];
    const stored = run([...before, picked, push]);
    const again = run([...before, picked]);
    const fresh = run([...before, picked, { ...push, plane: faceNamed(again, 'f1:top').plane, faceRef: exactFaceReference(faceNamed(again, 'f1:top'), { named: true }) }]);
    sameModel(stored, fresh, `cylinder ${height} high`);
  }
});

test('files saved before Shell and Thread names rebuild exactly as they did, also after an upstream edit', async () => {
  const read = async (name) => parseProject(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')).features;
  // Saved by the version before this one, picked the way it picks (tests/fixtures/*-main.foundry.json): a block (f1, f2) shelled 2 mm
  // with its top and front removed (f3), a fillet on the rim's outer back edge (f4) and a Hole on the inner floor (f5); a cylinder
  // (f1) with a modeled M10 thread (f2). No reference in them has a name.
  const shell = await read('shell-rim-hole-main.foundry.json');
  const thread = await read('thread-modeled-main.foundry.json');
  for (const features of [shell, thread]) assert.ok(!JSON.stringify(features).includes('"name"'), 'the fixture has no names');
  // The values the untouched version gives for these files (computed by running it on them), bit for bit.
  assert.deepEqual(valuesOf(shell), { volume: 2901.824115611121, bodies: ['f2'], faces: 13, vertices: 1104, hash: '9c03091ff427f2c4f7ea39789325082a9d5a9cba' });
  assert.deepEqual(valuesOf(shell.slice(0, 3)), { volume: 2916, bodies: ['f2'], faces: 10, vertices: 144, hash: '760ce2091fb0f721f0a4f67b0f00dc50873617ee' });
  assert.deepEqual(valuesOf(shell.slice(0, 4)), { volume: 2914.3904862254817, bodies: ['f2'], faces: 11, vertices: 342, hash: '11a53d51073db275f89ab563b8d6bfaee6433333' });
  assert.deepEqual(valuesOf(thread), { volume: 1398.5730633666483, bodies: ['f1'], faces: 47, vertices: 71814, hash: '7af34cc830b7f4e895d149c876ab0cd7ae0f6792' });
  assert.equal(run(shell).faceRefresh, undefined);
  // And after an upstream edit, what that version gives: the references without names are found as before, so they fail as before
  // (the same step and the same face; the message no longer adds the thickness advice, which does not concern a missing face).
  const shellFailure = { failed: 'f3', message: 'OCCT shell failed: A selected face no longer exists. Re-select the faces to remove.' };
  assert.deepEqual(valuesOf(shell.map((feature) => (feature.id === 'f1' ? rectangle(40, 20, { id: 'f1' }) : feature))), shellFailure);
  assert.deepEqual(valuesOf(shell.map((feature) => (feature.id === 'f2' ? { ...feature, distance: 20 } : feature))), shellFailure);
  assert.deepEqual(valuesOf(thread.map((feature) => (feature.id === 'f1' ? { ...feature, u: 5 } : feature))), { failed: 'f2', message: 'OCCT thread failed: The cylindrical thread face no longer exists or is ambiguous. Reselect it.' });
  // The same picks with the names this version stores give the same models, written with the same file version.
  const shellMesh = run(shell.slice(0, 2));
  const named = shell.map((feature) => (feature.id === 'f3' ? { ...feature, faces: feature.faces.map((face) => ({ ...face, name: storedFaceName(shellMesh.faces.find((item) => item.index === face.index).name) })) } : feature));
  const withHole = named.map((feature) => (feature.id === 'f5' ? { ...feature, face: { ...feature.face, name: storedFaceName(run(named.slice(0, 4)).faces.find((item) => item.index === feature.face.index).name) } } : feature));
  assert.deepEqual(withHole[4].face.name, { faces: ['f3:inner:f2:start'] });
  assert.deepEqual(valuesOf(withHole), valuesOf(shell));
  const namedThread = thread.map((feature) => (feature.id === 'f2' ? { ...feature, faces: feature.faces.map((face) => ({ ...face, name: { faces: ['f1:side'] } })) } : feature));
  assert.deepEqual(valuesOf(namedThread), valuesOf(thread));
  assert.equal(projectVersionFor(withHole), projectVersionFor(shell));
  assert.equal(projectVersionFor(namedThread), projectVersionFor(thread));
  const reopened = parseProject(serializeProject({ name: 'Named', features: withHole, metadata: {}, timelinePosition: withHole.length }));
  assert.deepEqual(reopened.features, JSON.parse(JSON.stringify(withHole)));
});

// The edges the untouched version names on these models, with its names (computed by running it on them): `[midpoint, name]`.
const BEFORE_EDGE_NAMES = {
  // A block shelled (top removed, stored without a name) and closed by a lid Joined on top: the lid's sides merge into the walls.
  lid: [[[0, 0, 9], 'f5:-u / f5:-v'], [[0, 20, 9], 'f5:+v / f5:-u'], [[0, 10, 18], 'f5:+n / f5:-u'], [[15, 20, 18], 'f5:+n / f5:+v'], [[30, 10, 18], 'f5:+n / f5:+u'], [[15, 0, 18], 'f5:+n / f5:-v'], [[30, 0, 9], 'f5:+u / f5:-v'], [[30, 20, 9], 'f5:+u / f5:+v']],
  // The same shelled block with a tab Joined onto its right wall.
  tab: [[[32.5, 15, 10], 'f5:+n / f5:+v'], [[35, 10, 10], 'f5:+n / f5:+u'], [[32.5, 5, 10], 'f5:+n / f5:-v'], [[32.5, 15, 5], 'f5:+v / f5:-n'], [[35, 15, 7.5], 'f5:+u / f5:+v'], [[35, 10, 5], 'f5:+u / f5:-n'], [[32.5, 5, 5], 'f5:-n / f5:-v'], [[35, 5, 7.5], 'f5:+u / f5:-v']],
  // A cylinder with a modeled thread and a box Joined beside it.
  thread: [[[7.29129, -2, 2], 'f3:+n / f3:-v'], [[10, 0, 2], 'f3:+n / f3:+u'], [[7.29129, 2, 2], 'f3:+n / f3:+v'], [[7.29129, -2, 0], 'f3:-n / f3:-v'], [[10, 0, 0], 'f3:+u / f3:-n'], [[7.29129, 2, 0], 'f3:+v / f3:-n'], [[10, 2, 1], 'f3:+u / f3:+v'], [[10, -2, 1], 'f3:+u / f3:-v']],
};
const shownEdgeName = (name) => name.faces.map((set) => set.join('|')).join(' / ') + (name.of ? ` #${name.index}/${name.of}@${name.axis}` : '');
const rounded = (point) => point.map((value) => Math.round(value * 1e5) / 1e5 + 0);

test('every edge the version before named keeps exactly that name; new names appear only where it had none', () => {
  const top = { index: 5, center: [15, 10, 15], plane: { axis: 'z', sign: 1, offset: 15 } };
  const shell = { id: 'f3', type: 'shell', body: 'f2', faces: [top], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false };
  const box = (id, rest) => ({ id, type: 'box', operation: 'join', placement: XY, ...rest });
  const thread = { id: 'f2', type: 'thread', faces: [{ body: 'f1', center: [0, 0, 10] }], threadType: 'ISO Metric profile', size: '10 mm', designation: 'M10 × 1.5', class: '6g', direction: 'right', modeled: true, fullLength: false, reversed: false, offset: 2, length: 12 };
  const models = {
    lid: { features: [...block(), shell, box('f5', { u: 0, v: 0, length: 30, width: 20, height: 3, lift: 15 })], volume: 5392.000000000001 },
    tab: { features: [...block(), shell, box('f5', { u: 30, v: 5, length: 5, width: 10, height: 5, lift: 5 })], volume: 3842.0000000000027 },
    thread: { features: [cylinder(), thread, box('f3', { u: 4, v: -2, length: 6, width: 4, height: 2 })], volume: 1439.6671579829106 },
  };
  for (const [what, { features, volume }] of Object.entries(models)) {
    const mesh = run(features);
    assert.equal(mesh.volume, volume, `${what}: the volume that version gives`);
    const named = new Map(BEFORE_EDGE_NAMES[what].map(([m, name]) => [JSON.stringify(m), name]));
    const now = new Map(mesh.edges.map((edge) => [JSON.stringify(rounded(edge.m)), edge.name]));
    for (const [m, name] of named) assert.equal(now.get(m) && shownEdgeName(now.get(m)), name, `${what}: the edge at ${m}`);
    // The edges it left unnamed (on the shelled or threaded body) are named now.
    assert.ok(mesh.edges.filter((edge) => !named.has(JSON.stringify(rounded(edge.m)))).some((edge) => edge.name), `${what}: new names`);
  }
});

test('a face Extrude side keeps its name when an earlier-sorting name merges into the face beside it, and edges keep theirs', () => {
  // Pure: the side is named after the root of the step that made the face first in the timeline; where the version before chose
  // otherwise (the first in sorted order), the earlier view keeps its choice.
  const rank = timelineRank([{ id: 'f1' }, { id: 'f2' }, { id: 'f10' }]);
  assert.deepEqual(besideNames('x', ['f2:side:e2'], rank), ['x:beside:f2:side:e2']);
  const merged = besideNames('x', ['f10:+u', 'f2:side:e2'], rank);
  assert.deepEqual(publicNames(merged), ['x:beside:f2:side:e2']);
  assert.deepEqual(earlierNames(merged), [besideName('x', ['f10:+u', 'f2:side:e2'])]);
  assert.deepEqual(earlierNames(merged), ['x:beside:f10:+u']);
  assert.equal(stableRoot(['f6:beside:f2:side:e2', 'f9:copy#f2:side:e2'], rank), 'f2:side:e2');
  // Through a Shell and a face Extrude of its rim the root stays one name: names do not grow.
  assert.equal(stableRoot(['s3:rim:f2:end', 'b2:+n'], timelineRank([{ id: 'f2' }, { id: 'b2' }, { id: 's3' }])), 'f2:end');
  assert.equal(shellName('s', 'inner', ['f2:end', 'f2:end&f2:side:e1']), `s:inner:f2:end&f2:side:e1${NEW_ONLY}`);
  // The marks never leave the kernel: views and edge names have none.
  const sets = [[`a:+u${NEW_ONLY}`], ['b:+n'], merged];
  assert.ok(edgeNames([{ m: [0, 0, 0], faces: [0, 1] }, { m: [1, 0, 0], faces: [1, 2] }], sets).every((name) => !JSON.stringify(name).includes(NEW_ONLY) && !JSON.stringify(name).includes(EARLIER_ONLY)));
  // A name stored by the version before on such a side (its earlier view) still finds the face.
  assert.deepEqual(faceCandidates({ faces: ['x:beside:f10:+u'] }, [['b:+n'], merged], () => [0, 0, 0]), { faces: [1], exact: true });

  // In the kernel: a block (f1, f2) with a box (f10) Joined behind it, low, so its right side merges into the block's right wall
  // (`f10:+u` sorts before `f2:side:e2`), and a New Body push of the block's top (f11).
  const behind = { id: 'f10', type: 'box', operation: 'join', placement: XY, u: 10, v: 20, length: 20, width: 10, height: 5 };
  const topOf = (features) => run(features).faces.find((face) => face.body === 'f2' && face.plane?.axis === 'z' && face.plane.sign === 1 && Math.abs(face.center[2] - 15) < 1e-6);
  const push = (face) => ({ id: 'f11', type: 'extrude', body: 'f2', plane: face.plane, pivot: [...face.center], faceRef: exactFaceReference(face, { named: true }), distance: 5, operation: 'new' });
  const without = run([...block(), push(topOf(block()))]);
  const withBox = run([...block(), behind, push(topOf([...block(), behind]))]);
  assert.ok(faceNamed(without, 'f11:beside:f2:side:e2', 'f11'));
  assert.ok(faceNamed(withBox, 'f11:beside:f2:side:e2', 'f11'), 'the side keeps its name with the box joined upstream');
  // Its edges keep the names the version before gave them (all 33 edges of the model are named, as then).
  const named = withBox.edges.map((edge) => [rounded(edge.m), edge.name]);
  assert.equal(named.length, 33);
  assert.equal(createHash('sha1').update(JSON.stringify(named)).digest('hex'), '3761b3d56ad3f663fd63cc3999de5bd9c5f4c946');
  assert.equal(withBox.volume, 13000);
});

test('a face picked on the side of a face Extrude follows a reordered recipe and a second push inserted upstream of it', () => {
  // A block (f1, f2), a New Body push of its top (f11), a sketch on the push's right side (f12) and a boss Joined there (f13), and a
  // box (f10) Joined behind the block at the end. Picked on the model each step sees.
  const behind = { id: 'f10', type: 'box', operation: 'join', placement: XY, u: 10, v: 20, length: 20, width: 10, height: 5 };
  const topOf = (features) => run(features).faces.find((face) => face.body === 'f2' && face.plane?.axis === 'z' && face.plane.sign === 1 && Math.abs(face.center[2] - 15) < 1e-6);
  const steps = (before) => {
    const top = topOf(before);
    const push = { id: 'f11', type: 'extrude', body: 'f2', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'new' };
    const side = faceNamed(run([...before, push]), 'f11:beside:f2:side:e2', 'f11');
    const sketch = { ...circleSketch(1.5, [10, 17.5], { id: 'f12' }), placement: placementOn(side) };
    const boss = { id: 'f13', type: 'profile-extrude', sketch: 'f12', profiles: profiles(sketch), operation: 'join', distance: 2 };
    return [push, sketch, boss];
  };
  const picked = steps(block());
  assert.deepEqual(picked[1].placement.name, { body: 'f11', faces: ['f11:beside:f2:side:e2'] });
  const original = run([...block(), ...picked, behind]);
  assert.ok(original.bodies.find((body) => body.id === 'f11').volume > 30 * 20 * 5, 'the boss stands on the side');
  // Reordered: the box moved before the push. Nothing the push or the sketch uses comes after its new place (the dependency graph),
  // so the timeline allows it; the side now lies beside a wall that carries `f10:+u` too, and the block is wider.
  for (const width of [30, 36]) {
    const reordered = [...block({ width }), behind, ...picked];
    const graph = dependencyGraph(reordered);
    reordered.forEach((step, index) => { for (const id of graph.get(step.id)) assert.ok(reordered.slice(0, index).some((other) => other.id === id), `${step.id} needs ${id} before it`); });
    const model = run(reordered);
    sameModel(model, run([...block({ width }), behind, ...steps([...block({ width }), behind])]), `reordered, ${width} wide`);
    assert.ok(model.bodies.find((body) => body.id === 'f11').volume > width * 20 * 5);
  }
  // A second push of the same face (the prism's top, Joined 3 mm) inserted after the first push, upstream of the pick: the side
  // carries both pushes' names, and the sketch follows it as the block grows.
  for (const width of [30, 36]) {
    const before = block({ width });
    const [push] = steps(before);
    const prismTop = faceNamed(run([...before, push]), 'f11:end', 'f11');
    const again = { id: 'f14', type: 'extrude', body: 'f11', plane: prismTop.plane, pivot: [...prismTop.center], faceRef: exactFaceReference(prismTop, { named: true }), distance: 3, operation: 'join' };
    const model = run([...before, picked[0], again, picked[1], picked[2]]);
    const side = model.faces.find((face) => face.body === 'f11' && face.name?.faces.includes('f11:beside:f2:side:e2'));
    assert.deepEqual(side.name.faces, ['f11:beside:f2:side:e2', 'f14:beside:f2:side:e2']);
    assert.ok(model.bodies.find((body) => body.id === 'f11').volume > width * 20 * 8, `the boss stands on the side at ${width}`);
    if (width !== 30) assert.ok(model.faceRefresh?.f12, 'the sketch is brought up to date');
  }
});

// ---- The cost of Shell names, the rim's extent, curved removed faces, two walls sharing a centre --------------------------------

// A plate with a grid of through holes (pitch 6 mm, holes 2 mm), 4 mm thick (tests/shell-naming-benchmark.js measures larger ones).
const holePlate = (columns, rows) => {
  const shapes = [{ rect: [columns * 6, rows * 6, 0, 0] }];
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) shapes.push({ circle: [1, 3 + 6 * i, 3 + 6 * j] });
  const sketch = multi(shapes, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [analyzeSketch(sketch).profiles.find((profile) => profile.holes?.length === columns * rows).key], operation: 'new', distance: 4 }];
};

test('naming a Shell\'s faces makes a bounded number of exact distance computations', () => {
  // A 2 x 7 plate (20 faces) shelled 0.5 mm Inside with its top removed: 53 faces. The faces OpenCascade kept as they were need no
  // distance; a wall needs a point inside it and one distance to the face it is the offset of; a rim a point inside it and the
  // removed face's pieces it may lie on. The version before this one made 345 here (several points per face, each against every
  // nearby face, and a distance to the whole input solid per face).
  const before = holePlate(2, 7);
  const shelled = run([...before, shellOn(run(before), ['f2:end'], { insideThickness: 0.5 })]);
  const cost = shellNamingCost();
  assert.equal(shelled.faces.length, 53);
  assert.ok(cost.distances <= 2 * shelled.faces.length, `${cost.distances} exact distances for ${shelled.faces.length} faces (bound: two per face)`);
  // And the names are the full rule's: every face named, each hole's tube after its hole, each rim after the top.
  const names = shelled.faces.map((face) => face.name?.faces.join('+'));
  assert.ok(names.every(Boolean), 'every face is named');
  for (let at = 1; at <= 14; at++) assert.ok(names.includes(`f3:inner:f2:side:s${at}e`), `the tube of hole ${at}`);
  assert.equal(names.filter((name) => name === 'f3:rim:f2:end').length, 15, 'a rim round each hole and one round the plate');
});

test('a result face covering two kept faces of one surface carries the names of both, at no cost for ordinary faces', () => {
  // The input: two boxes fused without simplifying (each long face is two faces of one plane, named apart); the result: the same
  // body simplified (a fuse that merged them, as a simplified fuse or the walls built directly give). One result face lies on both
  // input faces of its plane: it takes both names, whichever of them the first point inside it lies on.
  const input = makeBox([0, 0, 0], [13, 10, 5]).fuse(makeBox([13, 0, 0], [20, 10, 5]), { simplify: false });
  const result = input.simplify();
  const faceList = (shape) => { const faces = shape.faces; try { return faces.map((face) => { const point = face.center; try { return point.toTuple(); } finally { point.delete(); } }); } finally { faces.forEach((face) => face.delete()); } };
  const inputCentres = faceList(input), resultCentres = faceList(result);
  assert.equal(inputCentres.length, 10);
  assert.equal(resultCentres.length, 6);
  const sets = inputCentres.map((_, index) => [`u:face${index}`]);
  const onTop = (list) => list.flatMap((c, index) => (Math.abs(c[2] - 5) < 1e-9 ? [index] : []));
  try {
    const names = shellNames('s', input, sets, [], result, 1, 0, () => undefined);
    const cost = shellNamingCost();
    assert.deepEqual(publicNames(names[onTop(resultCentres)[0]]), onTop(inputCentres).map((index) => `u:face${index}`).sort(), 'the top carries both tops\' names');
    // Every merged face (top, bottom, front and back) carries both names; the two ends one each.
    assert.deepEqual(names.map((set) => publicNames(set).length).sort(), [1, 1, 2, 2, 2, 2]);
    // A point inside each face, one distance to the input face it lies on, and for a merged face one point inside the other face
    // and one distance to the result face: at most five each.
    assert.ok(cost.distances <= 5 * resultCentres.length, `${cost.distances} exact distances for ${resultCentres.length} faces`);
  } finally { input.delete(); result.delete(); }
});

test('a face on a removed face\'s plane is its rim only within the removed face\'s extent grown by the thickness', () => {
  // The names of a constructed result read against a U-shaped block: two tops at z 15 (left, removed, x 0 to 12; right, kept, x 18
  // to 30) either side of a slot. Outside 1 mm. The result holds a strip on the plane beside the opening (x 12.2 to 12.8), a plate
  // far from it on the same plane (x 50 to 60) and a plate lying on the kept top.
  const input = makeBox([0, 0, 0], [30, 20, 15]).cut(makeBox([12, -1, 10], [18, 21, 16]));
  const result = makeCompound([makeBox([12.2, 0, 14], [12.8, 20, 15]), makeBox([50, 0, 14], [60, 20, 15]), makeBox([20, 2, 14], [28, 18, 15])]);
  const centres = (shape) => { const faces = shape.faces; try { return faces.map((face) => { const point = face.center; try { return point.toTuple(); } finally { point.delete(); } }); } finally { faces.forEach((face) => face.delete()); } };
  const inputCentres = centres(input), resultCentres = centres(result);
  const at = (list, x) => list.findIndex((c) => Math.abs(c[0] - x) < 1e-6 && Math.abs(c[2] - 15) < 1e-6);
  const left = at(inputCentres, 6), right = at(inputCentres, 24);
  assert.ok(left >= 0 && right >= 0);
  const sets = inputCentres.map((_, index) => [`u:face${index}`]);
  try {
    const names = shellNames('s', input, sets, [left], result, 0, 1, () => undefined);
    assert.deepEqual(publicNames(names[at(resultCentres, 12.5)]), [`s:rim:u:face${left}`], 'the strip beside the opening is its rim');
    assert.equal(names[at(resultCentres, 55)], null, 'a face on the plane far from the opening is not');
    assert.deepEqual(publicNames(names[at(resultCentres, 24)]), [`u:face${right}`], 'a face on the kept top keeps its names');
  } finally { input.delete(); result.delete(); }
  // A real Outside Shell of such a block (the left top removed): the kept right top keeps its names, and every rim lies within the
  // removed top's extent grown by the thickness.
  const block = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 15 };
  const slot = { id: 'f2', type: 'box', operation: 'cut', placement: XY, u: 12, v: -1, length: 6, width: 22, height: 6, lift: 10 };
  const model = run([block, slot]);
  const top = model.faces.find((face) => face.plane && Math.abs(face.center[0] - 6) < 1e-6 && Math.abs(face.center[2] - 15) < 1e-6);
  const shelled = run([block, slot, { id: 'f3', type: 'shell', body: 'f1', faces: [shellFaceReference(top)], direction: 'outside', insideThickness: 0, outsideThickness: 1, kind: 'sharp', tangentChain: false }]);
  const rims = shelled.faces.filter((face) => face.name?.faces.some((name) => name.startsWith('f3:rim:')));
  assert.ok(rims.length > 0 && rims.every((face) => face.bounds ? face.bounds.max[0] <= 13 + 1e-6 : face.center[0] <= 13 + 1e-6), 'every rim is within the opening\'s extent');
  assert.ok(shelled.faces.some((face) => face.plane && Math.abs(face.center[0] - 24) < 1e-6 && Math.abs(face.center[2] - 15) < 1e-6 && face.name?.faces.includes('f1:+n')), 'the kept right top keeps its name');
});

test('a Shell reference picked on a curved face (a cylinder\'s side) resolves by name after an upstream edit', () => {
  // A block with a cylinder Joined on its right end (a rounded end): the Shell removes the rounded end, picked on the model.
  const ends = (height) => [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height },
    { id: 'f2', type: 'cylinder', operation: 'join', placement: XY, u: 30, v: 10, diameter: 20, height }];
  const pick = (before) => {
    const side = faceNamed(run(before), 'f2:side', 'f1');
    return { id: 'f3', type: 'shell', body: 'f1', faces: [shellFaceReference(side)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false };
  };
  const picked = pick(ends(10));
  assert.equal(picked.faces[0].plane, undefined, 'a curved face stores no plane');
  assert.deepEqual(picked.faces[0].name, { faces: ['f2:side'] });
  const stored = run([...ends(13), picked]);
  sameModel(stored, run([...ends(13), pick(ends(13))]), 'the ends 13 high');
  assert.ok(stored.faceRefresh?.f3?.faces, 'the reference is brought up to date');
  assert.throws(() => run([...ends(13), withoutNames(picked)]), (error) => error.featureId === 'f3' && /selected face no longer exists/.test(error.message), 'without the name: as before');
});

test('a tube\'s bore and its outside share a centre and each takes its own thread', () => {
  // A 20 mm cylinder (f1) with a 10.2 mm bore cut through it (f2): both walls have their exact centre at the middle of the axis.
  const tube = [cylinder({ diameter: 20 }), { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 0, v: 0, diameter: 10.2, height: 20 }];
  const mesh = run(tube);
  const outer = mesh.faces.find((face) => face.body === 'f1' && face.cylinder && !face.cylinder.internal);
  const bore = mesh.faces.find((face) => face.body === 'f1' && face.cylinder?.internal);
  assert.deepEqual(outer.center.map((value) => Math.round(value * 1e9) / 1e9 + 0), bore.center.map((value) => Math.round(value * 1e9) / 1e9 + 0), 'the walls share their centre');
  const threads = (modeled) => [
    { ...defaultThread(outer.cylinder), id: 'f3', faces: [threadFaceReference(outer)], modeled },
    { ...defaultThread(bore.cylinder), id: 'f4', faces: [threadFaceReference(bore)], modeled: false },
  ];
  for (const modeled of [false, true]) {
    for (const [what, list] of [['by name', threads(modeled)], ['without names (by radius)', threads(modeled).map(withoutNames)]]) {
      const model = run([...tube, ...list]);
      const cosmetic = model.cosmeticThreads.map((thread) => thread.id).sort();
      assert.deepEqual(cosmetic, modeled ? ['f4'] : ['f3', 'f4'], `${modeled ? 'modeled' : 'cosmetic'} outside, ${what}`);
    }
  }
  // The same face twice is still refused.
  const again = { ...threads(false)[0], id: 'f5' };
  assert.throws(() => run([...tube, ...threads(false), again]), (error) => error.featureId === 'f5' && /already has a thread/.test(error.message));
  assert.throws(() => run([...tube, ...threads(false), withoutNames(again)]), (error) => error.featureId === 'f5' && /already has a thread/.test(error.message));
  // Re-editing the bore's thread finds the bore, not the outside.
  assert.deepEqual(threadSupportFaces(threads(false)[1], mesh).map((face) => face.index), [bore.index]);
});

test('a file main saved with a Shell face over two kept faces of one plane rebuilds as main built it, and its picks follow an edit', async () => {
  // Saved by main (tests/fixtures/shell-merged-main.foundry.json; shell-merged-main-values.json holds what main gives for it, computed
  // by running main on it), when a Shell face covering two kept faces of one surface carried only the name under one point: a block
  // whose front is two faces of one plane (sketch lines e1 and e5), shelled closed 2 mm inside (f3), whose outer front is one face
  // main named `f2:side:e5`; a fillet on two of that face's edges (f4) and a boss sketched on it (f5, f6), with the names main stored.
  const text = await readFile(new URL('./fixtures/shell-merged-main.foundry.json', import.meta.url), 'utf8');
  const want = JSON.parse(await readFile(new URL('./fixtures/shell-merged-main-values.json', import.meta.url), 'utf8'));
  const project = parseProject(text);
  const { features } = project;
  assert.deepEqual(features.find((step) => step.id === 'f4').edges.map((edge) => edge.name), [{ faces: [['f2:end'], ['f2:side:e5']] }, { faces: [['f2:side:e4'], ['f2:side:e5']] }]);
  assert.deepEqual(features.find((step) => step.id === 'f5').placement.name, { faces: ['f2:side:e5'], body: 'f2' });
  for (let at = 2; at <= features.length; at++) assert.deepEqual(valuesOf(features.slice(0, at)), want.steps[features[at - 1].id], `the model after ${features[at - 1].id}`);
  const mesh = run(features);
  assert.equal(mesh.faceRefresh, undefined, 'nothing is brought up to date');
  // This version names the merged front after both faces it covers; so do the edges on it, and every other edge keeps main's name.
  const front = mesh.faces.find((face) => face.body === 'f2' && face.normal === '-y' && face.bounds.min[1] < 1e-6);
  // (A pick on it stores both names, marked: the release names it `f2:side:e5` alone.)
  assert.deepEqual(front.name, { faces: ['f2:side:e1', 'f2:side:e5'], full: true });
  const renamed = (shown) => shown.split(' / ').map((set) => (set === 'f2:side:e5' ? 'f2:side:e1|f2:side:e5' : set)).sort().join(' / ');
  const now = new Map(mesh.edges.map((edge) => [JSON.stringify(rounded(edge.m)), edge.name]));
  for (const [m, name] of want.edges) assert.equal(shownEdgeName(now.get(JSON.stringify(m))), renamed(name), `the edge at ${m}`);
  const again = serializeProject({ name: project.name, features, metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });
  assert.equal(again, text, 'saved byte for byte the same');
  // An upstream edit (the block taller, its front 4 mm further out): the fillet and the boss are found by the names main stored, on
  // the merged front.
  const edited = run(features.map((step) => (step.id === 'f2' ? { ...step, distance: 18 } : step.id === 'f1' ? { ...step, points: step.points.map((point) => (point.v === 0 ? { ...point, v: -4 } : point)) } : step)));
  const blends = edited.faces.filter((face) => face.name?.faces.some((name) => name.startsWith('f4:blend:')));
  assert.equal(blends.length, 2);
  assert.ok(blends.some((face) => Math.abs(face.bounds.max[2] - 18) < 1e-6 && Math.abs(face.bounds.min[1] + 4) < 1e-6), 'the fillet runs along the front\'s top edge, now at y -4 and z 18');
  assert.ok(edited.faceRefresh?.f5, 'the boss\'s sketch is brought up to date');
  const boss = edited.faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f6:end']));
  assert.ok(boss && Math.abs(boss.bounds.min[1] + 5) < 1e-6, 'the boss stands on the front');
});

// Files main saved (tests/fixtures/shell-notch-main-*.foundry.json; shell-notch-main-values.json holds what main gives for each,
// computed by running main on them) on a block whose front is the sketch lines e1 (x 0 to 6) and e5 (x 6 to 40), with a notch
// rectangle crossing e5 from x 25 to 29, the big region extruded (f2: the front is e1, e5 from 6 to 25 and e5 from 29 to 40, both
// e5 pieces `f2:side:e5`) and shelled closed 2 mm inside (f3). The Shell merges e1 and the first e5 piece into one face F; the
// notch keeps the second piece, G, apart. Main named F after the face under its middle point, `f2:side:e5`, as G is, so the top
// edges of F and G carry the same names and a pick stores its order among them. This version names F after both faces it covers.
const notchValues = (features) => {
  try {
    const mesh = run(features);
    const blends = mesh.faces.filter((face) => face.name?.faces.some((name) => /:blend:/.test(name)))
      .map((face) => ({ name: face.name.faces.join('|'), min: face.bounds.min.map((value) => Math.round(value * 1e6) / 1e6 + 0), max: face.bounds.max.map((value) => Math.round(value * 1e6) / 1e6 + 0) }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return { volume: mesh.volume, bodies: mesh.bodies.map((body) => body.id), faces: mesh.faces.length, vertices: mesh.vertices.length,
      hash: createHash('sha1').update(Buffer.from(new Float32Array(mesh.vertices).buffer)).digest('hex'), blends, refresh: mesh.faceRefresh ?? null };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};
// The upstream edit main's values were taken with: the block 18 mm tall, its front (and the notch with it) 4 mm further out.
const notchEdited = (features) => features.map((step) => (step.id === 'f2' ? { ...step, distance: 18 } : step.id === 'f1' ? { ...step, points: step.points.map((point) => (point.v <= 3 ? { ...point, v: point.v - 4 } : point)) } : step));
// Another upstream edit: e1 runs to x 20, so F's middle point lies on e1 (main would name F `f2:side:e1` now).
const notchLonger = (features) => features.map((step) => (step.id === 'f1' ? { ...step, points: step.points.map((point) => (point.id === 'p2' ? { ...point, u: 20 } : point)) } : step));
const notchFixture = async (key) => {
  const text = await readFile(new URL(`./fixtures/shell-notch-main-${key}.foundry.json`, import.meta.url), 'utf8');
  return { text, project: parseProject(text) };
};

test('files main saved with Fillets on the top edges of a merged Shell face and of a face of the same name rebuild as main built them', async () => {
  const want = JSON.parse(await readFile(new URL('./fixtures/shell-notch-main-values.json', import.meta.url), 'utf8'));
  const top = (from) => ({ faces: [['f2:end'], ['f2:side:e5']], index: from, of: 2, axis: 0 });
  const stored = { f: [top(0)], g: [top(1)], both: [top(0), top(1)] };
  for (const key of ['f', 'g', 'both', 'push']) {
    const { text, project } = await notchFixture(key);
    const { features } = project;
    if (stored[key]) assert.deepEqual(features.find((step) => step.id === 'f4').edges.map((edge) => edge.name), stored[key], `${key}: the names main stored`);
    // Every step gives the model main gives: the same volume, display and blend faces where main put them (F's top runs x 0 to 25,
    // G's x 29 to 40), and nothing is brought up to date.
    for (let at = 2; at <= features.length; at++) assert.deepEqual(notchValues(features.slice(0, at)), want[key].steps[features[at - 1].id], `${key}: the model after ${features[at - 1].id}`);
    const again = serializeProject({ name: project.name, features, metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });
    assert.equal(again, text, `${key}: saved byte for byte the same`);
    // After the upstream edit, as main gives it: the Fillets follow their edges and the boss's sketch follows F.
    assert.deepEqual(notchValues(notchEdited(features)), want[key].edited, `${key}: after the upstream edit`);
  }
  assert.deepEqual(want.f.edited.blends.map((blend) => [blend.min[0], blend.max[0]]), [[0, 25]], 'main rounds F\'s top edge');
  assert.deepEqual(want.g.edited.blends.map((blend) => [blend.min[0], blend.max[0]]), [[29, 40]], 'main rounds G\'s top edge');
  assert.deepEqual(want.both.edited.blends.map((blend) => [blend.min[0], blend.max[0]]), [[0, 25], [29, 40]], 'main rounds both');
  assert.ok(want.f.edited.refresh?.f5, 'main brings the boss\'s sketch up to date');
});

test('a merged Shell face carries both names, while names main stored on it and on a face of the same name find their faces', async () => {
  const { project } = await notchFixture('f');
  const { features } = project;
  const mesh = run(features.slice(0, 3));
  const front = mesh.faces.filter((face) => face.body === 'f2' && face.normal === '-y' && Math.abs(face.bounds.min[1]) < 1e-9).sort((a, b) => a.bounds.min[0] - b.bounds.min[0]);
  assert.deepEqual(front.map((face) => face.name.faces), [['f2:side:e1', 'f2:side:e5'], ['f2:side:e5']], 'F carries both names, G its own');
  assert.ok(!JSON.stringify(mesh).includes(JOINED_ONLY), 'the mark never leaves the kernel');
  // A pick on F's top edge now stores F's names, no order needed; on G's, G's. Both marked: the release names F's edge and G's alike,
  // the first and second of two (G's by its order there; here it is alone).
  const topEdge = (model, x) => model.edges.find((edge) => edge.body === 'f2' && Math.abs(edge.m[2] - model.edges.reduce((z, other) => Math.max(z, other.m[2]), -Infinity)) < 1e-9 && Math.abs(edge.m[1] - front[0].bounds.min[1]) < 1e-9 && Math.min(edge.a[0], edge.b[0]) <= x && x <= Math.max(edge.a[0], edge.b[0]));
  assert.deepEqual(topEdge(mesh, 12.5).name, { faces: [['f2:end'], ['f2:side:e1', 'f2:side:e5']], full: true });
  assert.deepEqual(topEdge(mesh, 34.5).name, { faces: [['f2:end'], ['f2:side:e5']], full: true });
  assert.deepEqual(topEdge(mesh, 34.5).priorName, { faces: [['f2:end'], ['f2:side:e5']], index: 1, of: 2, axis: 0 });
  // e1 made longer, so that F's middle point lies on e1: F still carries both names, and a Fillet picked now on F's top edge follows
  // F. Main then names F `f2:side:e1`, so G is the one face left with the name main stored on F and G by their order: main rounds G's
  // top edge for each of them. A name main stored resolves as main resolves it (the names main gives, with main's rules), so this
  // version does the same (tests/fixtures/shell-notch2-main-values.json, recorded on main); main's own sketch on F stays on F's plane.
  const longer = notchLonger(features);
  const blendsOf = (model) => model.faces.filter((face) => face.name?.faces.some((name) => name.startsWith('f4:blend:'))).map((face) => [Math.round(face.bounds.min[0] * 1e6) / 1e6, Math.round(face.bounds.max[0] * 1e6) / 1e6]).sort((a, b) => a[0] - b[0]);
  const mainLonger = JSON.parse(await readFile(new URL('./fixtures/shell-notch2-main-values.json', import.meta.url), 'utf8'));
  const fromF = run(longer);
  assert.deepEqual(blendsOf(fromF), [[29, 40]], 'the Fillet main stored on F\'s top edge, as main gives it');
  assert.deepEqual(mainLonger.f.longer.blends.map((blend) => [blend.min[0], blend.max[0]]), [[29, 40]]);
  assert.ok(fromF.faces.some((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f6:end'])), 'the boss stands on F');
  assert.deepEqual(blendsOf(run(notchLonger((await notchFixture('g')).project.features))), [[29, 40]], 'the Fillet main stored on G\'s top edge');
  assert.deepEqual(blendsOf(run(notchLonger((await notchFixture('both')).project.features))), [[29, 40]], 'the Fillets main stored on both, both on G\'s edge, as main gives them');
  const pickedF = { ...features[3], edges: [edgeRef(topEdge(mesh, 12.5))] };
  const picked = run([...notchLonger(features.slice(0, 3)), pickedF]);
  assert.deepEqual(blendsOf(picked), [[0, 25]], 'a Fillet picked now on F\'s top edge');
});

test('a face Extrude beside a merged Shell face names its side as main did, so a Fillet main stored there finds its edge', async () => {
  // The shelled top pushed out 5 mm as a new body (f4): its sides beside F and G were both `f4:beside:f2:side:e5` in main, and the
  // Fillet (f5) stores the side beside F by its order among them. The side is still named after F's name main gave, not after the
  // first of F's names now (`f2:side:e1`), so the Fillet stays on F's side (the file's values are those main gives, above).
  const { project } = await notchFixture('push');
  const { features } = project;
  assert.deepEqual(features[4].edges[0].name, { faces: [['f4:beside:f2:side:e5'], ['f4:end']], index: 0, of: 2, axis: 0 });
  const mesh = run(features.slice(0, 4));
  const sides = mesh.faces.filter((face) => face.body === 'f4' && face.normal === '-y').sort((a, b) => a.bounds.min[0] - b.bounds.min[0]);
  assert.deepEqual(sides.map((face) => face.name.faces), [['f4:beside:f2:side:e5'], ['f4:beside:f2:side:e8'], ['f4:beside:f2:side:e5']]);
  // And the root a face is named after ignores the names it covers beyond main's (one of the view marks, kept in the kernel only).
  const joined = `f2:side:e1${JOINED_ONLY}${NEW_ONLY}`;
  assert.equal(stableRoot([joined, `f2:side:e5${NEW_ONLY}`]), 'f2:side:e5');
  assert.equal(stableRoot([joined]), 'f2:side:e1');
  assert.deepEqual(publicNames([joined, `f2:side:e5${NEW_ONLY}`]), ['f2:side:e1', 'f2:side:e5']);
  assert.equal(earlierNames([joined, `f2:side:e5${NEW_ONLY}`]), null);
});

test('a file main saved with Fillets on a Shell face a face-edited box was joined into rebuilds as main built it', async () => {
  // Saved by main (tests/fixtures/shell-notch-main-faceedit.foundry.json): a box (f1) whose back is offset 2 mm (f2: main left the
  // face-edited box unnamed), the notched front block (f3, f4: e5 from x 0 to 25 and from 29 to 40) extruded and joined onto it, so
  // the box's front merges into the first e5 piece, and shelled closed (f5); a Fillet on the top edges of both front faces (f6: main
  // named both `f4:side:e5`, so it stored their order) and a boss sketched on the first (f7, f8). This version names the box's faces
  // through the face edit, so the first front face carries the box's front name too: the Fillet and the sketch still find their faces
  // by the order main stored, at every step as main gives it, and after an upstream edit (block taller, box and front 4 mm out).
  const want = JSON.parse(await readFile(new URL('./fixtures/shell-notch-main-values.json', import.meta.url), 'utf8')).faceedit;
  const { text, project } = await notchFixture('faceedit');
  const { features } = project;
  assert.deepEqual(features[5].edges.map((edge) => edge.name), [0, 1].map((index) => ({ faces: [['f4:end'], ['f4:side:e5']], index, of: 2, axis: 0 })));
  for (let at = 1; at <= features.length; at++) assert.deepEqual(notchValues(features.slice(0, at)), want.steps[features[at - 1].id], `the model after ${features[at - 1].id}`);
  const again = serializeProject({ name: project.name, features, metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });
  assert.equal(again, text, 'saved byte for byte the same');
  const mesh = run(features.slice(0, 5));
  const front = mesh.faces.filter((face) => face.normal === '-y' && Math.abs(face.bounds.min[1]) < 1e-9).sort((a, b) => a.bounds.min[0] - b.bounds.min[0]);
  assert.deepEqual(front.map((face) => face.name.faces), [['f1:-v', 'f4:side:e5'], ['f4:side:e5']]);
  const edit = (steps) => steps.map((step) => (step.id === 'f4' ? { ...step, distance: 18 } : step.id === 'f1' ? { ...step, v: -4 } : step.id === 'f3' ? { ...step, points: step.points.map((point) => (point.v <= 3 ? { ...point, v: point.v - 4 } : point)) } : step));
  const edited = notchValues(edit(features));
  // The same model as main's; this version also brings the Offset Face's own face reference up to date (main did not name it).
  const { refresh, ...model } = edited;
  const { refresh: mainRefresh, ...mainModel } = want.edited;
  assert.deepEqual(model, mainModel);
  assert.deepEqual(refresh.f7, mainRefresh.f7, 'the boss\'s sketch follows the front as in main');
  assert.deepEqual(Object.keys(refresh).sort(), ['f2', 'f7']);
});

test('a face Extrude beside a Shell face a face-edited box was joined into names its side as main did', async () => {
  // Saved by main (tests/fixtures/shell-notch-main-faceedit-push.foundry.json): the joined and shelled model above, its top pushed out
  // 5 mm as a new body (f6), and a Fillet (f7) on the top edge of the side beside the first front face, which main named
  // `f6:beside:f4:side:e5`, as the side beside the second, so it stored its order among them. This version names the first front
  // face after the box's front too (`f1:-v`, the box made first), but a name a face edit leaves chooses no root beside a name main
  // gave: the side is named as main named it, and the Fillet stays on it, at every step as main gives it and after the upstream edit.
  const want = JSON.parse(await readFile(new URL('./fixtures/shell-notch-main-values.json', import.meta.url), 'utf8'))['faceedit-push'];
  const { text, project } = await notchFixture('faceedit-push');
  const { features } = project;
  assert.deepEqual(features[6].edges[0].name, { faces: [['f6:beside:f4:side:e5'], ['f6:end']], index: 0, of: 2, axis: 0 });
  for (let at = 1; at <= features.length; at++) assert.deepEqual(notchValues(features.slice(0, at)), want.steps[features[at - 1].id], `the model after ${features[at - 1].id}`);
  assert.deepEqual(want.steps.f7.blends.map((blend) => [blend.min[0], blend.max[0]]), [[0, 25]], 'main rounds the side beside the first front face');
  const again = serializeProject({ name: project.name, features, metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });
  assert.equal(again, text, 'saved byte for byte the same');
  const sides = run(features.slice(0, 6)).faces.filter((face) => face.body === 'f6' && face.normal === '-y').sort((a, b) => a.bounds.min[0] - b.bounds.min[0]);
  assert.deepEqual(sides.map((face) => face.name.faces), [['f6:beside:f4:side:e5'], ['f6:beside:f4:side:e8'], ['f6:beside:f4:side:e5']]);
  const edit = (steps) => steps.map((step) => (step.id === 'f4' ? { ...step, distance: 18 } : step.id === 'f1' ? { ...step, v: -4 } : step.id === 'f3' ? { ...step, points: step.points.map((point) => (point.v <= 3 ? { ...point, v: point.v - 4 } : point)) } : step));
  const { refresh, ...model } = notchValues(edit(features));
  const { refresh: mainRefresh, ...mainModel } = want.edited;
  assert.deepEqual(model, mainModel, 'after the upstream edit, the model main gives');
  assert.deepEqual(refresh.f6, mainRefresh.f6, 'the push follows the top as in main');
  assert.deepEqual(Object.keys(refresh).sort(), ['f2', 'f6'], 'and the Offset Face its face (main did not name it)');
});
