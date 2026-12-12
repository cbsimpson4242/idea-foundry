// Persistent face names (docs/TOPOLOGY_NAMING.md, stage 2) never move a reference onto another face: against the real OCCT kernel,
// a face that is gone from its body is not found on a copy of the body or on a sibling body made by the same step; a face stored
// with its order among faces of the same name is not replaced by whichever of them is left; and a face split in two is taken only
// where the reference's stored point lies (a face Extrude of the whole face extrudes every piece). In each case the result is either
// the right face or exactly what today's guard gives without names (the repairable error), never another face.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { faceObject } from '../src/extrude-options.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { circleSketch, multi, rectangle } from './sketch-fixtures.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const run = (features) => evaluateDocument(resolveFeatures(features));
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const extrude = (sketch, id, distance, operation = 'join', rest = {}) => ({ id, type: 'profile-extrude', sketch: sketch.id, profiles: profiles(sketch), operation, distance, ...rest });
// The part: a 20 x 10 rectangle (f1) extruded `distance` (f2).
const base = ({ distance = 10 } = {}) => {
  const sketch = rectangle(20, 10, { id: 'f1' });
  return [sketch, extrude(sketch, 'f2', distance, 'new')];
};
const faceNamed = (mesh, name, body) => {
  const found = mesh.faces.filter((face) => face.body === body && JSON.stringify(face.name?.faces) === JSON.stringify([name]));
  assert.equal(found.length, 1, `expected one face named ${name} on ${body}, found ${found.length}`);
  return found[0];
};
const near = (actual, expected, what, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} vs ${expected}`);
// What a document gives: its model (body ids and volumes) or the step that fails and why.
const outcome = (features) => {
  try {
    const mesh = run(features);
    return { bodies: mesh.bodies.map((body) => [body.id, Math.round(body.volume * 1e6) / 1e6]) };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};
// The same document with every face name left out: today's guard alone.
const unnamed = (features) => features.map((feature) => {
  const copy = structuredClone(feature);
  if (copy.placement?.name) delete copy.placement.name;
  if (copy.faceRef?.name) delete copy.faceRef.name;
  for (const face of copy.extraFaces ?? []) if (face.faceRef?.name) delete face.faceRef.name;
  for (const key of ['face', 'object']) if (copy[key]?.name) delete copy[key].name;
  for (const key of ['start', 'extent']) if (copy[key]?.object?.name) delete copy[key].object.name;
  delete copy.faceNames;
  return copy;
});
// A step that fails exactly as it does without names (the repairable error), or builds the same model: never on another face.
const asWithoutNames = (features, what) => {
  const named = outcome(features);
  assert.deepEqual(named, outcome(unnamed(features)), what);
  return named;
};
const placementOn = (face) => ({ frame: face.plane, name: storedFaceName(face.name, face.body) });

test('a face gone from its body is never found on a copy of the body', () => {
  // The part, and a copy of it 30 mm higher (Move with Create Copy: the copy's faces are named under the Move).
  const copy = { id: 'f3', type: 'move', bodies: ['f2'], t: [0, 0, 30], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const mesh = run([...base(), copy]);
  const top = faceNamed(mesh, 'f2:end', 'f2');
  assert.ok(mesh.faces.some((face) => face.body === 'f3:copy:f2' && face.name?.faces.includes('f3:copy#f2:end')), 'the copy\'s faces are named under the Move that made it');
  assert.ok(!mesh.faces.some((face) => face.body === 'f3:copy:f2' && face.name?.faces.includes('f2:end')), 'never as the source\'s');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f5' }), placement: placementOn(top) };
  // The Hole and the To Object face are picked on the top as each sees it (with the boss, and the hole, in it).
  const bossed = faceNamed(run([...base(), copy, boss, extrude(boss, 'f6', 5)]), 'f2:end', 'f2');
  const hole = { id: 'f7', type: 'hole', placement: 'point', face: faceObject(bossed), point: [3, 3, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const post = circleSketch(1, [40, 5], { id: 'f8' });
  const holed = faceNamed(run([...base(), copy, boss, extrude(boss, 'f6', 5), hole]), 'f2:end', 'f2');
  const toTop = extrude(post, 'f9', 1, 'new', { extent: { type: 'object', object: faceObject(holed) } });
  const steps = (inserted) => [...base(), copy, ...inserted, boss, extrude(boss, 'f6', 5), hole, post, toTop];
  // Unchanged, everything stands on the original's top.
  const plain = run(steps([]));
  assert.equal(plain.faceRefresh, undefined);
  // A step inserted before the sketch takes the original's top away (a Cut 4 mm deep over the whole part; the copy is out of its
  // reach): the top is gone from the part. The sketch, its Extrude, the Hole and the To Object face stay as today's guard leaves them
  // (the stored plane, or the repairable error), never on the copy's top.
  const cut = { id: 'f4', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -5, v: -5, length: 30, width: 20, height: 10, lift: 6 };
  for (const list of [steps([cut]), [...base(), copy, cut, hole], [...base(), copy, cut, post, toTop]]) {
    const result = asWithoutNames(list, 'as without names');
    if (!result.failed) {
      const copyBody = result.bodies.find(([id]) => id === 'f3:copy:f2');
      near(copyBody[1], 2000, 'the copy is left as it was');
    }
    let report;
    try { report = run(list).faceRefresh; } catch { report = undefined; }
    assert.ok(!JSON.stringify(report ?? {}).includes('f3:copy:f2'), 'no reference is moved onto the copy');
  }
});

test('a face of a body merged into another is followed there, but not onto a copy', () => {
  // A block (f0) beside the part, the part, a copy of the part 30 mm higher, then a bridge Joined across the block and the part
  // (inserted later, before the sketch): the part goes into the block, which keeps its id, so the part's id no longer exists.
  const block = { id: 'f0', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -10, v: 0, length: 10, width: 10, height: 10 };
  const copy = { id: 'f3', type: 'move', bodies: ['f2'], t: [0, 0, 30], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const bridge = { id: 'f4', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: -2, v: 0, length: 4, width: 10, height: 4 };
  const top = faceNamed(run([block, ...base(), copy]), 'f2:end', 'f2');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f5' }), placement: placementOn(top) };
  for (const distance of [10, 14]) {
    const list = [block, ...base({ distance }), copy, bridge, boss, extrude(boss, 'f6', 5)];
    const mesh = run(list);
    assert.deepEqual(mesh.bodies.map((body) => body.id).sort(), ['f0', 'f3:copy:f2']);
    const merged = mesh.bodies.find((body) => body.id === 'f0');
    // Block 1000 + part 200 x distance + bridge overlap-free part (-2..0 over the block is inside it; 0..2 inside the part) + boss.
    near(merged.volume, 1000 + 200 * distance + Math.PI * 9 * 5, `the boss stands on the merged part's top at ${distance}`);
    if (distance === 14) assert.equal(mesh.faceRefresh?.f5?.placement?.frame?.offset, 14, 'the sketch is brought up to the part\'s top in the merged body');
  }
});

test('faces of one name stored with their order are never replaced by whichever is left', () => {
  // A plate, two pads Joined onto it by one Extrude of two profiles: the pads' tops are both f4:end, told apart by their order.
  const plate = rectangle(40, 10, { id: 'f1' });
  const pads = multi([{ rect: [6, 6, 2, 2] }, { rect: [6, 6, 30, 2] }], { id: 'f3', placement: { frame: { axis: 'z', sign: 1, offset: 10 } } });
  const [a, b] = analyzeSketch(pads).profiles.map((profile) => profile.key);
  const padStep = (keys) => ({ id: 'f4', type: 'profile-extrude', sketch: 'f3', profiles: keys, operation: 'join', distance: 5 });
  const start = [plate, extrude(plate, 'f2', 10, 'new'), pads];
  const mesh = run([...start, padStep([a, b])]);
  const tops = mesh.faces.filter((face) => face.name?.faces[0] === 'f4:end').sort((x, y) => x.center[0] - y.center[0]);
  assert.equal(tops.length, 2);
  assert.deepEqual([tops[0].name.index, tops[0].name.of], [0, 2], 'pad A\'s top is the first of two');
  const [topA] = tops;
  const push = { id: 'f5', type: 'extrude', body: 'f2', plane: topA.plane, pivot: [5, 5, 15], faceRef: exactFaceReference(topA, { named: true }), distance: 3, operation: 'join' };
  const hole = { id: 'f6', type: 'hole', placement: 'point', face: faceObject(topA), point: [5, 5, 15], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  for (const step of [push, hole]) {
    // Both pads: the reference is pad A's top.
    near(run([...start, padStep([a, b]), step]).volume, step === push ? 4000 + 360 + 108 : 4000 + 360 - Math.PI * 3, `${step.id} on pad A`);
    // Pad A's profile left out: one face is still f4:end (pad B's). Today's guard decides, which gives the repairable error.
    const result = asWithoutNames([...start, padStep([b]), step], `${step.id} without pad A`);
    assert.equal(result.failed, step.id, `${step.id} reports that its face is gone`);
    // Pad B's left out instead: pad A's top is where it was stored, so the reference still finds it.
    near(run([...start, padStep([a]), step]).volume, step === push ? 4000 + 180 + 108 : 4000 + 180 - Math.PI * 3, `${step.id} on pad A alone`);
  }
});

test('a face split in two: a Hole or object face takes the piece its point lies on, a face Extrude extrudes every piece', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end', 'f2');
  // A slot cut across the middle of the top (x 9..11, 2 mm deep), inserted before the references: the top is in two pieces, both f2:end.
  const slot = (distance) => ({ id: 'f3', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 9, v: -1, length: 2, width: 12, height: 2, lift: distance - 2 });
  const push = { id: 'f4', type: 'extrude', body: 'f2', plane: top.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'join' };
  for (const distance of [10, 13]) {
    const result = run([...base({ distance }), slot(distance), push]);
    // Both pieces (9 x 10 each) are extruded 5 mm: what the user chose was that face.
    near(result.volume, 200 * distance - 40 + 2 * 90 * 5, `every piece of the top is extruded at ${distance}`);
    const faces = [result.faceRefresh.f4, { extraFaces: result.faceRefresh.f4.extraFaces }];
    assert.equal(faces[1].extraFaces.length, 1, 'the second piece is stored as one more face of the Extrude');
    assert.deepEqual(result.faceRefresh.f4.extraFaces[0].faceRef.name, { faces: ['f2:end'] });
  }
  // Stored as brought up to date, the Extrude builds the same, and follows a further change of the part.
  const stored = applyFaceRefresh([push], run([...base(), slot(10), push]).faceRefresh)[0];
  near(run([...base(), slot(10), stored]).volume, 2000 - 40 + 900, 'stored');
  assert.equal(run([...base(), slot(10), stored]).faceRefresh, undefined, 'nothing more to bring up to date');
  near(run([...base({ distance: 12 }), slot(12), stored]).volume, 2400 - 40 + 900, 'followed again');
  // The part made longer (26 mm): the right piece now reaches past the box the top covered when it was picked, but each stored
  // centre still lies on its piece, so both are still the pieces of the face.
  const longer = rectangle(26, 10, { id: 'f1' });
  near(run([longer, extrude(longer, 'f2', 10, 'new'), slot(10), stored]).volume, 2600 - 40 + (90 + 150) * 5, 'stored pieces of a longer part');
  // The boxes stored for the pieces are their exact boxes (not the display mesh's, widened).
  const pieceBoxes = [stored.faceRef.bounds, ...stored.extraFaces.map((face) => face.faceRef.bounds)].sort((a, b) => a[0][0] - b[0][0]);
  pieceBoxes.flat(2).forEach((value, at) => near(value, [0, 0, 10, 9, 10, 10, 11, 0, 10, 20, 10, 10][at], 'an exact piece box', 1e-12));
  // A Move inserted before the Extrude carries the part (and both pieces) away, a little (one piece still inside the stored box, the
  // other not) or far, or turns it, flat or on its side: together they are no larger than the face was, so they are its pieces, and
  // both are extruded.
  const moves = [{ t: [30, 7, 4], r: [0, 0, 0], pivot: [0, 0, 0] }, { t: [3, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, { t: [0, 0, 0], r: [0, 0, 90], pivot: [0, 0, 0] }, { t: [5, 0, 0], r: [90, 0, 0], pivot: [10, 5, 10] }];
  for (const motion of moves) {
    const move = { id: 'f9', type: 'move', bodies: ['f2'], ...motion };
    const result = run([...base(), slot(10), move, stored]);
    near(result.volume, 2000 - 40 + 900, `both pieces extruded after the Move ${JSON.stringify(motion)}`);
    assert.equal(result.faceRefresh.f4.extraFaces.length, 1, 'still the two pieces');
  }
  // The slot removed again: the pieces are one face, which the Extrude takes, once. The extra face is reported removed, so the step
  // the editor stores is a one-face Extrude again, and building that stored step brings nothing more up to date.
  const merged = run([...base({ distance: 12 }), stored]);
  near(merged.volume, 2400 + 1000, 'one face again');
  assert.deepEqual(merged.faceRefresh.f4.$removed, ['extraFaces']);
  const [again] = applyFaceRefresh([stored], merged.faceRefresh);
  assert.equal(again.extraFaces, undefined, 'the stored step has one face');
  assert.deepEqual(again.faceRef.name, { faces: ['f2:end'] });
  assert.equal(again.plane.offset, 12);
  const rebuilt = run([...base({ distance: 12 }), again]);
  assert.equal(rebuilt.faceRefresh, undefined, 'a second evaluation brings nothing up to date');
  near(rebuilt.volume, 2400 + 1000, 'the stored one-face Extrude');

  // A Hole placed at x = 5 is on the left piece; a Hole placed at x = 10 is where the slot now is: neither piece, so today's guard
  // decides (the repairable error where it gives it).
  const hole = (x) => ({ id: 'f5', type: 'hole', placement: 'point', face: faceObject(top), point: [x, 5, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' });
  const left = run([...base({ distance: 12 }), slot(12), hole(5)]);
  near(left.volume, 2400 - 40 - Math.PI * 3, 'the hole is drilled into the left piece');
  assert.ok(left.faceRefresh.f5.face.center[0] < 9, 'the hole is stored on the left piece');
  assert.equal(asWithoutNames([...base(), slot(10), hole(10)], 'the hole in the slot').failed, 'f5');
  asWithoutNames([...base({ distance: 12 }), slot(12), hole(10)], 'the hole in the slot, the part taller');
  // A To Object face stored at the top's centre (now in the slot): neither piece, the repairable error as without names.
  const post = circleSketch(1, [40, 5], { id: 'f6' });
  const toTop = extrude(post, 'f7', 1, 'new', { extent: { type: 'object', object: faceObject(top) } });
  assert.equal(asWithoutNames([...base(), slot(10), post, toTop], 'To Object of a split face').failed, 'f7');
  asWithoutNames([...base({ distance: 12 }), slot(12), post, toTop], 'To Object of a split face, the part taller');
});

test('a Midplane between two named faces follows both', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end', 'f2');
  const bottom = faceNamed(mesh, 'f2:start', 'f2');
  const mid = { id: 'f3', type: 'plane', method: 'midplane', a: { frame: top.plane }, b: { frame: bottom.plane }, faceNames: { a: storedFaceName(top.name, 'f2'), b: storedFaceName(bottom.name, 'f2') } };
  // A tab sketched on the midplane beside the part, extruded 1 mm up from it.
  const tab = { ...rectangle(4, 1, { id: 'f4', u: 22, v: 4 }), placement: { construction: 'f3' } };
  for (const distance of [10, 16, 4]) {
    const result = run([...base({ distance }), mid, tab, extrude(tab, 'f5', 1, 'new')]);
    const low = Math.min(...result.faces.filter((face) => face.body === 'f5').map((face) => face.bounds.min[2]));
    near(low, distance / 2, `the tab stands on the midplane at ${distance}`);
    if (distance !== 10) assert.deepEqual(Object.keys(result.faceRefresh.f3).sort(), ['a']);
  }
});

test('a copy of the body a face went into never carries the face', () => {
  // A block (f0) beside the part, lower than it (its top is not fused with the part's); a bridge Joins the part into the block (which
  // keeps its id; its lineage names f2); then the block is copied 30 mm higher (the copy's lineage names f0 and f2). A sketch on the
  // part's top, picked before the bridge existed.
  const block = { id: 'f0', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -10, v: 0, length: 10, width: 10, height: 8 };
  const bridge = { id: 'f3', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: -2, v: 0, length: 4, width: 10, height: 4 };
  const copy = { id: 'f4', type: 'move', bodies: ['f0'], t: [0, 0, 30], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const top = faceNamed(run([block, ...base()]), 'f2:end', 'f2');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f6' }), placement: placementOn(top) };
  const hole = { id: 'f8', type: 'hole', placement: 'point', face: faceObject(top), point: [15, 5, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const copied = run([block, ...base(), bridge, copy]);
  assert.deepEqual(copied.bodies.find((body) => body.id === 'f4:copy:f0') && true, true);
  // Followed onto the block it went into, while the part's top is there.
  near(run([block, ...base({ distance: 12 }), bridge, copy, boss, extrude(boss, 'f7', 5)]).bodies.find((body) => body.id === 'f0').volume, 800 + 2400 + Math.PI * 9 * 5, 'the boss on the part\'s top in the block');
  // A Cut inserted after the copy takes the part's top off the block (not the copy's): the sketch and the Hole stay as today's guard
  // leaves them, never on the copy.
  const cut = { id: 'f5', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -1, v: -5, length: 30, width: 20, height: 10, lift: 6 };
  for (const list of [[block, ...base(), bridge, copy, cut, boss, extrude(boss, 'f7', 5)], [block, ...base(), bridge, copy, cut, hole]]) {
    asWithoutNames(list, 'as without names');
    let report;
    try { report = run(list).faceRefresh; } catch { report = undefined; }
    assert.ok(!JSON.stringify(report ?? {}).includes('copy'), 'no reference is moved onto the copy');
  }
});

test('a piece split off a body is taken only where the reference\'s stored point lies on it', () => {
  // A slot through the whole part cuts it in two: one piece keeps the id f2, the other is f2.2 (its lineage names f2).
  const slot = { id: 'f3', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 9, v: -1, length: 2, width: 12, height: 12, lift: -1 };
  const split = run([...base(), slot]);
  assert.deepEqual(split.bodies.map((body) => body.id).sort(), ['f2', 'f2.2']);
  const keeperLeft = faceNamed(split, 'f2:end', 'f2').center[0] < 9;
  // A block beside the piece that kept the id, Joined to it by a bridge: f2 goes into the block, f2.2 is left on its own.
  const side = keeperLeft ? -10 : 20;
  const block = { id: 'f0', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: side, v: 0, length: 10, width: 10, height: 10 };
  const bridge = { id: 'f4', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: keeperLeft ? -2 : 18, v: 0, length: 4, width: 10, height: 4 };
  const top = faceNamed(run([block, ...base()]), 'f2:end', 'f2');
  const list = (...steps) => [block, ...base(), slot, bridge, ...steps];
  const joined = run(list());
  assert.deepEqual(joined.bodies.map((body) => body.id).sort(), ['f0', 'f2.2']);
  const keeperX = keeperLeft ? 5 : 15, siblingX = keeperLeft ? 15 : 5;
  const hole = (x) => ({ id: 'f5', type: 'hole', placement: 'point', face: faceObject(top), point: [x, 5, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' });
  // The Hole placed on the piece that went into the block is drilled there; the Hole placed on the sibling piece is drilled into
  // the sibling (its point lies on it).
  const intoBlock = run(list(hole(keeperX)));
  assert.equal(intoBlock.faceRefresh.f5.face.body, 'f0');
  const onSibling = run(list(hole(siblingX)));
  assert.equal(onSibling.faceRefresh.f5.face.body, 'f2.2');
  near(onSibling.bodies.find((body) => body.id === 'f2.2').volume, 900 - Math.PI * 3, 'the hole is drilled into the sibling piece');
  // A Hole placed where the slot now is lies on neither piece: not taken on the block either (the one body left with the name), as
  // without names.
  assert.equal(asWithoutNames(list(hole(10)), 'the hole in the slot').failed, 'f5');
  // A sketch on the part's top stores no point: the sibling's top is not taken; the top in the block is (one body only).
  const boss = { ...circleSketch(1, [siblingX, 5], { id: 'f5' }), placement: placementOn(top) };
  const result = run(list(boss));
  assert.ok(!JSON.stringify(result.faceRefresh ?? {}).includes('f2.2'), 'the sketch is not moved onto the sibling piece');
});

test('a face Extrude never takes a face of the same name that is not a piece of its face', () => {
  // Two separate profiles made as New Bodies f2 and f2.2: both tops are f2:end. A face Extrude of f2's top, picked when f2 was alone.
  const two = multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 20, 0] }], { id: 'f1' });
  const pads = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(two), operation: 'new', distance: 10 };
  const mesh = run([two, pads]);
  assert.deepEqual(mesh.bodies.map((body) => body.id).sort(), ['f2', 'f2.2']);
  const top = faceNamed(mesh, 'f2:end', 'f2');
  const push = { id: 'f4', type: 'extrude', body: 'f2', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'join' };
  assert.ok(push.faceRef.bounds, 'the face Extrude stores the box its face covered');
  near(run([two, pads, push]).volume, 2000 + 500, 'on f2\'s top');
  // A bridge inserted before it Joins the two: the kept body has two f2:end tops. The other top is not a piece of the picked face
  // (it lies outside what that face covered): as without names, never extruded.
  const bridge = { id: 'f3', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 8, v: 0, length: 14, width: 10, height: 4 };
  const result = asWithoutNames([two, pads, bridge, push], 'the sibling\'s top is not extruded');
  if (!result.failed) assert.ok(result.bodies.every(([, volume]) => volume < 2000 + 400 + 500 + 1), 'only one top is extruded');
  // The joined body then moved, or turned, before the Extrude: neither top is where it was, and the two together are larger than the
  // face was: not its pieces, as without names.
  for (const motion of [{ t: [0, 30, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, { t: [0, 0, 0], r: [0, 0, 90], pivot: [0, 0, 0] }]) {
    const move = { id: 'f9', type: 'move', bodies: ['f2'], ...motion };
    asWithoutNames([two, pads, bridge, move, push], `the sibling's top is not extruded after the Move ${JSON.stringify(motion)}`);
  }
  // A copy of the part placed beside it and bridged on: the copy's top is named under the copy, so the Extrude takes its own top.
  const copy = { id: 'f3', type: 'move', bodies: ['f2'], t: [15, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const one = rectangle(10, 10, { id: 'f1' });
  const part = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(one), operation: 'new', distance: 10 };
  const ownTop = faceNamed(run([one, part]), 'f2:end', 'f2');
  const ownPush = { ...push, plane: ownTop.plane, pivot: [...ownTop.center], faceRef: exactFaceReference(ownTop, { named: true }) };
  const span = { id: 'f5', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 8, v: 0, length: 9, width: 10, height: 4 };
  const joined = run([one, part, copy, span, ownPush]);
  assert.deepEqual(joined.bodies.map((body) => body.id), ['f2']);
  near(joined.volume, 1000 + 1000 + 5 * 10 * 4 + 500, 'the part, its copy, the span and one pushed top');
});
