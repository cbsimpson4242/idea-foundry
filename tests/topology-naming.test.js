// Persistent topological names, stage 1 (docs/TOPOLOGY_NAMING.md), against the real OCCT kernel: a fillet or chamfer picked on a
// box joined to a cylinder stays on the same logical edge when the box or the cylinder is resized; an edit that really removes the
// edge still reports the repairable error; a round saved without names is found by its coordinates exactly as before; names survive
// the evaluator's checkpoints, the B-rep hand-over and Save / Open.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { parseProject, serializeProject } from '../src/project.js';
import { rectangle } from './sketch-fixtures.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const XY = { origin: 'XY' };
// The reported part: a cylinder hub and a box rib joined into it from the side.
const cylinder = (diameter = 20) => ({ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter, height: 20 });
const rib = (change = {}) => ({ id: 'f2', type: 'box', operation: 'join', placement: XY, u: 5, v: -3, length: 25, width: 6, height: 12, ...change });
const run = (features) => evaluateDocument(resolveFeatures(features));
const reference = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name } : {}) });
const unnamed = ({ a, m, b, d }) => ({ a, m, b, d });
const pick = (mesh, test) => {
  const found = mesh.edges.filter(test);
  assert.equal(found.length, 1, `expected one edge, found ${found.length}`);
  return found[0];
};
const facesNamed = (...names) => (edge) => JSON.stringify(edge.name?.faces) === JSON.stringify(names);
// The three picks of the report: the rib's top edge at its far end, the vertical edge where the rib's +v side meets the cylinder,
// and the cylinder's top rim.
const ribEdge = (mesh) => pick(mesh, facesNamed(['f2:+n'], ['f2:+u']));
const junction = (mesh) => pick(mesh, facesNamed(['f1:side'], ['f2:+v']));
const rim = (mesh) => pick(mesh, facesNamed(['f1:side'], ['f1:top']));
const blends = (mesh, id) => mesh.faces.filter((face) => face.round === id).map((face) => face.center);

// Rounds picked one after another on the model each one sees, as the interface does.
function pickedRounds(kinds = { f3: 'fillet', f4: 'fillet', f5: 'fillet' }) {
  const base = [cylinder(), rib()];
  const f3 = { id: 'f3', type: 'round', body: 'f1', kind: kinds.f3, size: 1, edges: [reference(ribEdge(run(base)))] };
  const f4 = { id: 'f4', type: 'round', body: 'f1', kind: kinds.f4, size: 1, edges: [reference(junction(run([...base, f3])))] };
  const f5 = { id: 'f5', type: 'round', body: 'f1', kind: kinds.f5, size: 1, edges: [reference(rim(run([...base, f3, f4])))] };
  return [f3, f4, f5];
}
// Where each blend must be for a rib of `box` on a cylinder of `diameter` (the blend face's centre of mass is within a size of its
// edge): the rib's top far edge, the junction on the +v side, the cylinder's top rim.
function expectBlendsOn(mesh, box, diameter) {
  const r = diameter / 2, far = box.u + box.length, side = box.v + box.width;
  const [top] = blends(mesh, 'f3'), [joint] = blends(mesh, 'f4'), [lid] = blends(mesh, 'f5');
  assert.ok(top && Math.abs(top[0] - far) < 1 && Math.abs(top[2] - box.height) < 1, `rib edge fillet at ${top}`);
  assert.ok(joint && Math.abs(joint[1] - side) < 1 && Math.abs(Math.hypot(joint[0], joint[1]) - r) < 1.5 && Math.abs(joint[2] - box.height / 2) < 1e-6, `junction fillet at ${joint}`);
  assert.ok(lid && Math.abs(lid[2] - 20) < 1 && Math.hypot(lid[0], lid[1]) < r, `rim fillet at ${lid}`);
}

test('face names: a box, a cylinder and their join name every edge by its two faces', () => {
  const mesh = run([cylinder(), rib()]);
  assert.ok(mesh.edges.every((edge) => edge.name), 'every roundable edge has a name');
  // The rib's floor merged with the cylinder's floor: that face carries both names.
  assert.ok(mesh.edges.some(facesNamed(['f1:bottom', 'f2:-n'], ['f2:+u'])));
  // The rib's top meets the cylinder in two arcs (the cylinder's seam splits it): told apart by their order along Y.
  const arcs = mesh.edges.filter(facesNamed(['f1:side'], ['f2:+n']));
  assert.deepEqual(arcs.map((edge) => [edge.name.index, edge.name.of, edge.name.axis]).sort(), [[0, 2, 1], [1, 2, 1]]);
});

test('fillets stay on the same logical edges when the rib and the cylinder are resized', () => {
  const rounds = pickedRounds();
  for (const change of [{}, { length: 35 }, { length: 15 }, { width: 8 }, { width: 4.5 }, { height: 16 }, { height: 8 }, { v: -5 }]) {
    for (const diameter of [20, 26, 16]) {
      const box = rib(change);
      const mesh = run([cylinder(diameter), box, ...rounds]);
      expectBlendsOn(mesh, box, diameter);
    }
  }
});

test('a chamfer and a two-set fillet follow the resized rib too', () => {
  const [f3, f4, f5] = pickedRounds({ f3: 'chamfer', f4: 'fillet', f5: 'fillet' });
  // One fillet feature with two edge sets: the junction (set 1) and the cylinder rim (set 2), each with its own size.
  const sets = { ...f4, edges: f4.edges, size: 1, sets: [{ edges: f5.edges, size: 0.5 }] };
  for (const change of [{}, { length: 40 }, { height: 9 }, { width: 5 }]) {
    for (const diameter of [20, 24]) {
      const box = rib(change);
      const mesh = run([cylinder(diameter), box, f3, sets]);
      const [chamfer] = blends(mesh, 'f3');
      assert.ok(chamfer && Math.abs(chamfer[0] - (box.u + box.length)) < 1 && Math.abs(chamfer[2] - box.height) < 1, `chamfer at ${chamfer}`);
      const made = blends(mesh, 'f4');
      assert.equal(made.length, 2, 'both sets are rounded');
      assert.ok(made.some((point) => Math.abs(point[2] - box.height / 2) < 1e-6), 'the junction set');
      assert.ok(made.some((point) => Math.abs(point[2] - 20) < 1), 'the rim set');
    }
  }
});

test('a fillet on a fillet: the second one is picked on the first one\'s blend and follows it', () => {
  const [f3] = pickedRounds();
  const base = [cylinder(), rib(), f3];
  // The blend of f3 meets the rib's +v side along an arc named after both.
  const edge = pick(run(base), facesNamed(['f2:+v'], ['f3:blend:0.0']));
  const f6 = { id: 'f6', type: 'round', body: 'f1', kind: 'fillet', size: 0.3, edges: [reference(edge)] };
  for (const change of [{ length: 30 }, { length: 40 }, { height: 15 }]) {
    const box = rib(change);
    const mesh = run([cylinder(), box, f3, f6]);
    const [made] = blends(mesh, 'f6');
    assert.ok(made && Math.abs(made[0] - (box.u + box.length)) < 1.5 && Math.abs(made[1] - (box.v + box.width)) < 1, `second fillet at ${made}`);
  }
});

test('an edit that removes the edge still reports the repairable error, never another edge', () => {
  const rounds = pickedRounds();
  // A rib widened to y = -3..11 still joins the cylinder (radius 10), but its +v side is clear of it: that junction edge is gone.
  const clear = rib({ v: -3, width: 14 });
  assert.throws(() => run([cylinder(), clear, ...rounds]), (error) => error.featureId === 'f4' && /no longer exists/.test(error.message));
  // Without the junction fillet the others still build on their own edges.
  const mesh = run([cylinder(), clear, rounds[0], rounds[2]]);
  assert.equal(blends(mesh, 'f3').length, 1);
  assert.equal(blends(mesh, 'f5').length, 1);
});

test('a round saved without names is found by its coordinates exactly as before', () => {
  const rounds = pickedRounds();
  const legacy = rounds.map((round) => ({ ...round, edges: round.edges.map(unnamed) }));
  const named = run([cylinder(), rib(), ...rounds]);
  const plain = run([cylinder(), rib(), ...legacy]);
  // Same model, bit for bit.
  assert.deepEqual([...plain.vertices], [...named.vertices]);
  assert.deepEqual([...plain.triangles], [...named.triangles]);
  assert.equal(plain.volume, named.volume);
  // And, as before names, a coordinate-only round does not survive its edge moving.
  assert.throws(() => run([cylinder(), rib({ length: 35 }), ...legacy]), (error) => error.featureId === 'f3' && /no longer exists/.test(error.message));
});

test('a round on a copy saved with the copy\'s names unprefixed (as before copies were prefixed) still follows its edge', () => {
  // A copy of the part 60 mm along y: its faces are named under the copy (`f3:copy#f2:+n`). A fillet on the copy's rib edge as
  // an older version stored it: the source's names, without the prefix.
  const copy = { id: 'f3', type: 'move', bodies: ['f1'], t: [0, 60, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const mesh = run([cylinder(), rib(), copy]);
  const edge = pick(mesh, (item) => item.body === 'f3:copy:f1' && JSON.stringify(item.name?.faces) === JSON.stringify([['f3:copy#f2:+n'], ['f3:copy#f2:+u']]));
  const old = { ...reference(edge), name: { faces: [['f2:+n'], ['f2:+u']] } };
  const round = { id: 'f4', type: 'round', body: 'f3:copy:f1', kind: 'fillet', size: 1, edges: [old] };
  assert.equal(blends(run([cylinder(), rib(), copy, round]), 'f4').length, 1);
  // The rib made longer: the copy's edge moved, and the old reference follows it by its names.
  const longer = run([cylinder(), rib({ length: 35 }), copy, round]);
  const [centre] = blends(longer, 'f4');
  assert.ok(Math.abs(centre[0] - 40) < 1 && centre[1] > 50, `the blend is on the copy's moved rib edge: ${centre}`);
});

test('an old project with rounds and no names opens and rebuilds exactly as before names existed', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/legacy-round-face-v1.foundry.json', import.meta.url), 'utf8'));
  assert.ok(project.features.filter((feature) => feature.type === 'round').every((round) => round.edges.every((edge) => !edge.name)));
  const mesh = run(project.features);
  // The values the app gave for this file before names existed.
  assert.equal(mesh.volume, 26826.371669411543);
  assert.equal(mesh.faces.length, 8);
  assert.equal(mesh.edges.length, 16);
  assert.equal(mesh.vertices.length, 288);
});

// A model's values to compare with what an earlier version gave: volume, bodies, display vertices (count and hash) and where each
// round's blends are.
const valuesOf = (features, rounds = ['f5', 'f6']) => {
  try {
    const mesh = run(features);
    return { volume: mesh.volume, bodies: mesh.bodies.map((body) => body.id), vertices: mesh.vertices.length,
      hash: createHash('sha1').update(Buffer.from(new Float32Array(mesh.vertices).buffer)).digest('hex'),
      blends: Object.fromEntries(rounds.map((id) => [id, mesh.faces.filter((face) => face.round === id).map((face) => face.center.map((value) => Math.round(value * 1e6) / 1e6 + 0))])) };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};

test('a file saved before copies were prefixed, with rounds on a copy joined onto its source, rebuilds exactly as it did', async () => {
  // Saved by the version before copies were prefixed: a cylinder with a rib (f1, f2), a copy of it 60 mm along x (f3), a bridge
  // that Joins the copy onto it (f4), a fillet on the copy's rib edge (f5) and a chamfer on the source's (f6), both stored by the
  // same two face names, then a Hole on the copy's rib top (f7) and a face Extrude of its end (f8).
  const project = parseProject(await readFile(new URL('./fixtures/copy-joined-rounds-v9.foundry.json', import.meta.url), 'utf8'));
  const [f5, f6] = project.features.filter((feature) => feature.type === 'round');
  // (The chamfer was picked once the fillet had taken the copy's edge: one edge of those names was left, so no order is stored.)
  assert.deepEqual([f5.edges[0].name, f6.edges[0].name], [{ faces: [['f2:+n'], ['f2:+u']], index: 1, of: 2, axis: 0 }, { faces: [['f2:+n'], ['f2:+u']] }]);
  // The values that version gives for the file, for the file with the rib made 5 mm longer (where its Hole fails, as its face is
  // found by index and centre) and for its rounds alone with the longer rib (found by their names): the same, bit for bit.
  const longer = project.features.map((feature) => (feature.id === 'f2' ? { ...feature, length: 30 } : feature));
  assert.deepEqual(valuesOf(project.features), { volume: 16268.209864945478, bodies: ['f1'], vertices: 2700, hash: '1bae10bc9967e99db6a6f10058aa4ce9efbb344a', blends: { f5: [[89.63662, 0, 11.63662]], f6: [[29.5, 0, 11.5]] } });
  assert.deepEqual(valuesOf(longer), { failed: 'f7', message: 'OCCT hole failed: The picked face no longer exists. Select the object again.' });
  assert.deepEqual(valuesOf(longer.slice(0, 6)), { volume: 16547.634642906098, bodies: ['f1'], vertices: 1920, hash: 'cbb4ef368d4bd67c20df288e915f8238fff16d7b', blends: { f5: [[94.63662, 0, 11.63662]], f6: [[34.5, 0, 11.5]] } });
  // Picked again now: the copy's edge stores the copy's names, the source's edge the plain names with its order among both (as that
  // version counted it); both follow the longer rib.
  const mesh = run(project.features.slice(0, 4));
  const copyEdge = pick(mesh, facesNamed(['f3:copy#f2:+n'], ['f3:copy#f2:+u']));
  const sourceEdge = pick(mesh, facesNamed(['f2:+n'], ['f2:+u']));
  assert.equal(copyEdge.name.of, undefined);
  assert.deepEqual(sourceEdge.name, { faces: [['f2:+n'], ['f2:+u']], index: 0, of: 2, axis: 0 });
  const picked = [{ ...f5, edges: [reference(copyEdge)] }, { ...f6, edges: [reference(sourceEdge)] }];
  assert.deepEqual(valuesOf([...longer.slice(0, 4), ...picked]).blends, { f5: [[94.63662, 0, 11.63662]], f6: [[34.5, 0, 11.5]] });
});

test('a file saved before face Extrude sides were named, with rounds on faces those sides merged into, rebuilds exactly as it did', async () => {
  // Saved by the version before stage 2: a block (f1) whose front and top are each cut in two by a notch and a slot (f2, f3), its
  // left end pushed out 5 mm by a face Extrude (f4: its sides merge into the left halves of the front and the top), a fillet on the
  // left front/top edge (f5, stored by its two face names, the first of 2 along x) and a chamfer on the right one (f6). The left
  // halves' faces now carry names that version did not give (`f4:beside:...`) beside their own, but an edge is named by a face's own
  // names, side names left out: both edges are named [['f1:+n'], ['f1:-v']] as that version named them, first and second of 2 along
  // x, and the fillet is found by its stored order on the left edge, as it was then.
  const project = parseProject(await readFile(new URL('./fixtures/pushed-sides-rounds-v9.foundry.json', import.meta.url), 'utf8'));
  assert.deepEqual(project.features[4].edges[0].name, { faces: [['f1:+n'], ['f1:-v']], index: 0, of: 2, axis: 0 });
  const mesh = run(project.features.slice(0, 4));
  assert.ok(mesh.faces.some((face) => face.name?.faces.includes('f4:beside:f1:-v') && face.name.faces.includes('f1:-v')), 'a side merged into the left front');
  const edit = (changes) => project.features.map((feature) => (changes[feature.id] ? { ...feature, ...changes[feature.id] } : feature));
  // The values that version gives for the file, with the block made longer, and with the end pushed further: the same, bit for bit.
  assert.deepEqual(valuesOf(project.features), { volume: 4260.814157758142, bodies: ['f1'], vertices: 396, hash: '61b398d893b099ee5cf287bca551e1bb0ddb9542', blends: { f5: [[6.5,  0.36338,  9.63662]], f6: [[31,  0.25,  9.75]] } });
  assert.deepEqual(valuesOf(edit({ f1: { length: 44 } })), { volume: 4660.314157758141, bodies: ['f1'], vertices: 396, hash: 'e1daf2807073acd73e2c5a289aeb2e9581b19195', blends: { f5: [[6.5,  0.36338,  9.63662]], f6: [[33,  0.25,  9.75]] } });
  assert.deepEqual(valuesOf(edit({ f4: { distance: 8 } })), { volume: 4560.170352248333, bodies: ['f1'], vertices: 396, hash: 'feea84e41f4be33bef3d616b5095d0ea981fdd65', blends: { f5: [[5,  0.36338,  9.63662]], f6: [[31,  0.25,  9.75]] } });
});

test('the evaluator\'s checkpoints, the B-rep hand-over and Save / Open keep the names', () => {
  const rounds = pickedRounds();
  // A checkpoint after every step (rungMs: 0), so the edit below resumes after the cylinder.
  const evaluator = createDocumentEvaluator({ rungMs: 0 });
  try {
    const original = evaluator.evaluate(resolveFeatures([cylinder(), rib(), ...rounds]));
    assert.ok(original);
    // An edit of the rib resumes from the checkpoint after the cylinder (a clone of its body) and still finds every edge.
    const box = rib({ length: 38 });
    const edited = evaluator.evaluate(resolveFeatures([cylinder(), box, ...rounds]), { timing: true });
    assert.ok(edited.timing.cached >= 1, 'the edit resumed from a checkpoint');
    expectBlendsOn(edited, box, 20);
    // Undo: back to the first document.
    expectBlendsOn(evaluator.evaluate(resolveFeatures([cylinder(), rib(), ...rounds])), rib(), 20);
    // The bodies, written and read back as B-rep (the geometry cache and Inspect's hand-over), keep their names.
    const held = evaluator.exactBodies(resolveFeatures([cylinder(), rib(), ...rounds]));
    assert.ok(held, 'the evaluator holds the document it just built');
    const bodies = readExactBodies(held.bodies);
    try {
      assert.ok(bodies.every((body) => body.names && body.names.hash === body.shape.hashCode), 'the names are re-keyed to the shape read back');
      const again = readExactBodies(writeExactBodies(bodies));
      try { assert.deepEqual(again.map((body) => body.names.faces), bodies.map((body) => body.names.faces)); } finally { again.forEach((body) => body.shape?.delete()); }
    } finally { bodies.forEach((body) => body.shape?.delete()); }
  } finally { evaluator.dispose(); }
  // Save / Open: the names are part of the recipe.
  const text = serializeProject({ name: 'Ribbed hub', features: [cylinder(), rib(), ...rounds], metadata: {}, timelinePosition: 5 });
  const opened = parseProject(text);
  assert.deepEqual(opened.features.slice(2).map((round) => round.edges), JSON.parse(JSON.stringify(rounds.map((round) => round.edges))));
  assert.ok(opened.features.slice(2).every((round) => round.edges.every((edge) => edge.name)), 'every edge keeps its name');
  const box = rib({ height: 15 });
  expectBlendsOn(run([cylinder(), box, ...opened.features.slice(2)]), box, 20);
});

test('a profile extrude names its caps and its sides after the sketch entities, and a fillet on it follows the sketch', () => {
  const extrude = (sketch, distance = 10) => ({ id: 'x1', type: 'profile-extrude', sketch: sketch.id, profiles: ['e1+e2+e3+e4'], operation: 'new', distance });
  const first = rectangle(20, 10, { id: 'sk' });
  const mesh = run([first, extrude(first)]);
  const names = mesh.edges.map((edge) => JSON.stringify(edge.name?.faces));
  for (const side of ['e1', 'e2', 'e3', 'e4']) {
    assert.ok(names.includes(JSON.stringify([['x1:end'], [`x1:side:${side}`]])) || names.includes(JSON.stringify([[`x1:side:${side}`], ['x1:end']])), `top edge of ${side}`);
  }
  // The top edge over the sketch line e2 (whichever way the pair is ordered).
  const onE2 = (edge) => edge.name && edge.name.faces.some((set) => set.includes('x1:end')) && edge.name.faces.some((set) => set.includes('x1:side:e2'));
  const fillet = { id: 'r1', type: 'round', body: 'x1', kind: 'fillet', size: 1, edges: [reference(pick(mesh, onE2))] };
  const before = blends(run([first, extrude(first), fillet]), 'r1')[0];
  for (const [width, distance] of [[30, 10], [12, 10], [20, 16], [26, 6]]) {
    const sketch = rectangle(width, 10, { id: 'sk' });
    const [made] = blends(run([sketch, extrude(sketch, distance), fillet]), 'r1');
    // e2 is the rectangle's right side (u = width): the blend moves with it and with the extrude's height.
    assert.ok(made && Math.abs(made[0] - (before[0] + width - 20)) < 1e-6 && Math.abs(made[2] - (before[2] + distance - 10)) < 1e-6, `fillet at ${made}`);
  }
});
