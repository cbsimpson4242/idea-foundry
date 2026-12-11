import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { plainFailure } from '../src/kernel-failure.js';
import { toPlaneCoordinates } from '../src/frames.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { nameBodies } from '../src/body-mention.js';
import { createEditor } from '../src/editor.js';
import { unsoundBox } from './unsound-shapes.js';
import { extrudeOf, multi } from './sketch-fixtures.js';

// Which bodies a primitive's Cut applies to, and what happens to each (docs/FEATURES.md, Create ▸ Box / Cylinder, Operation): the
// tool is removed from every body it reaches; a body split in two becomes two bodies and one fully consumed disappears; a body the
// tool only touches is left as it is, also when it is not a sound solid; a Cut that reaches into a body that is not a sound solid is
// refused with a message naming that body and why, never with a message about sizes.

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const run = (features) => evaluateDocument(resolveFeatures(features));
const volumes = (mesh) => Object.fromEntries(mesh.bodies.map((body) => [body.id, body.volume]));
const near = (actual, expected, tolerance = 1e-6, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const failing = (features) => { try { run(features); } catch (error) { return error; } assert.fail('expected the evaluation to fail'); };

// The scene of the report: a disc-shaped plate 211 across and 23 thick whose flat underside is at Z 309 and faces down, with a rod
// (5 across, 45 long, its lower end chamfered with two distances into a cone and the cylinder/cone edge filleted 3.2) and thin fins
// hanging from that underside.
const UNDERSIDE = 309;
const plate = { id: 'plate', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE, u: 0, v: 0, diameter: 211, height: 23 };
const rod = { id: 'rod', type: 'cylinder', operation: 'new', placement: { face: { feature: 'plate', normal: '-z' } }, u: 0, v: 0, diameter: 5, height: 45 };
const fins = [0, 1, 2].map((index) => ({ id: `fin${index}`, type: 'box', operation: 'new', placement: { face: { feature: 'plate', normal: '-z' } }, u: 60 + index * 10, v: -20, length: 1.5, width: 40, height: 30 }));
const UNDER = { face: { feature: 'plate', normal: '-z' } };
const TOP = { face: { feature: 'plate', normal: '+z' } };
const pocket = (placement = UNDER, rest = {}) => ({ id: 'cut', type: 'cylinder', operation: 'cut', placement, u: 0, v: 0, diameter: 190, height: -20, ...rest });
const POCKET = Math.PI * 95 * 95 * 20;
function roundedRod() {
  const rim = run([plate, rod]).edges.find((edge) => edge.body === 'rod' && Math.abs(edge.m[2] - (UNDERSIDE - 45)) < 1e-6);
  const chamfer = { id: 'chamfer', type: 'round', body: 'rod', edges: [ref(rim)], kind: 'chamfer', size: 2.5, size2: 5 };
  const knee = run([plate, rod, chamfer]).edges.find((edge) => edge.body === 'rod' && edge.m[2] > UNDERSIDE - 44 && edge.m[2] < UNDERSIDE - 1);
  return [chamfer, { id: 'fillet', type: 'round', body: 'rod', edges: [ref(knee)], kind: 'fillet', size: 3.2 }];
}
const part = (id, geometry, name = 'Part') => ({ id, type: 'import', name, geometry: [geometry], source: { format: 'STEP' } });

test('a Cylinder Cut with a negative height on the downward underside pockets the plate and leaves the rod and fins as they are', () => {
  const scene = [plate, rod, ...roundedRod(), ...fins];
  const start = volumes(run(scene));
  // Picked as the plate's face (a symbolic reference) and as a fixed plane (what a pick on a moved or modified body stores).
  for (const placement of [UNDER, { frame: { axis: 'z', sign: -1, offset: UNDERSIDE } }]) {
    const after = volumes(run([...scene, pocket(placement)]));
    assert.deepEqual(Object.keys(after), Object.keys(start));
    for (const [id, volume] of Object.entries(start)) near(after[id], id === 'plate' ? volume - POCKET : volume, 1e-9, id);
  }
});

// Every primitive with a face placement, on a face pointing up (the plate's top) and one pointing down (its underside), with a
// positive height (out of the plate) and a negative one (into it), and Cut, Join and New. What Cut removes from the plate is what
// Intersect keeps of it; a Box or Cylinder into the plate removes exactly its own volume.
const SHAPES = {
  box: { u: 20, v: 20, length: 30, width: 20 },
  cylinder: { u: 30, v: 30, diameter: 30 },
  sphere: { u: 30, v: 30, diameter: 20 },
  torus: { u: 30, v: 30, diameter: 20, tube: 6, position: 'center' },
  coil: { u: 30, v: 30, diameter: 30, coilType: 'revolutions-height', revolutions: 2, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: 2 },
};
const HEIGHTS = { box: [8, -8], cylinder: [8, -8], coil: [8, -8], sphere: [undefined], torus: [undefined] };
for (const [type, shape] of Object.entries(SHAPES)) {
  for (const [faceName, placement] of [['top (+z)', TOP], ['underside (-z)', UNDER]]) {
    for (const height of HEIGHTS[type]) {
      test(`${type} on the plate's ${faceName}${height === undefined ? '' : `, height ${height}`}: New, Join, Cut`, () => {
        const scene = [plate, rod, fins[0]];
        const start = volumes(run(scene));
        const tool = (operation) => ({ id: 'tool', type, operation, placement, ...shape, ...(height === undefined ? {} : { height }) });
        const made = volumes(run([...scene, tool('new')]));
        assert.ok(made.tool > 0);
        // What of the plate the shape overlaps (a coil's section straddles its start plane, so it overlaps either way).
        let overlap = 0;
        try { overlap = volumes(run([...scene, tool('intersect')])).plate; } catch (error) { assert.match(error.message, /Intersect finds no overlap/); }
        if ((type === 'box' || type === 'cylinder') && height < 0) near(overlap, made.tool, 1e-9, 'a Box or Cylinder into the plate lies inside it');
        if ((type === 'box' || type === 'cylinder') && height > 0) assert.equal(overlap, 0);
        // OpenCascade's Booleans of a coil's helical sweep with a flat face are accurate to a few cubic millimetres here (Cut and
        // Intersect of the same coil differ by up to 1.5 % of its volume, with or without this check), so a coil is compared within
        // 2 % of its own volume; every other primitive exactly.
        const agrees = (actual, expected, message) => (type === 'coil' ? assert.ok(Math.abs(actual - expected) <= 0.02 * made.tool, `${message} ${actual} vs ${expected}`) : near(actual, expected, 1e-9, message));
        const totalBefore = Object.values(start).reduce((sum, volume) => sum + volume, 0);
        const joined = volumes(run([...scene, tool('join')]));
        agrees(Object.values(joined).reduce((sum, volume) => sum + volume, 0), totalBefore + made.tool - overlap, 'Join adds what lies outside the bodies');
        if (overlap > 0) {
          const cut = volumes(run([...scene, tool('cut')]));
          agrees(cut.plate, start.plate - overlap, 'Cut removes the overlap from the plate');
          for (const id of ['rod', 'fin0']) near(cut[id], start[id], 1e-9, `${id} is untouched`);
        } else {
          assert.match(failing([...scene, tool('cut')]).message, /Cut does not remove material from any body\./);
        }
      });
    }
  }
}

test('a body the Cut fully consumes disappears, and one it splits becomes two bodies', () => {
  const nub = { id: 'nub', type: 'box', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE + 5, u: 10, v: 10, length: 4, width: 4, height: 4 };
  const after = volumes(run([plate, nub, pocket()]));
  assert.deepEqual(Object.keys(after), ['plate']);
  // A bar across the pocket's rim, standing in the plate's material: the part inside the pocket goes, the rest stays one piece; a bar
  // across the whole pocket is split in two.
  const bar = { id: 'bar', type: 'box', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE + 5, u: -100, v: -2, length: 200, width: 4, height: 4 };
  const split = run([plate, bar, pocket()]);
  assert.deepEqual(split.bodies.map((body) => body.id).sort(), ['bar', 'bar.2', 'plate']);
});

test('an unsound part the Cut only touches is left exactly as it is, and the pocket is still cut', () => {
  // An open shell (its top face is missing) whose open side lies on the underside, where the cut starts: before, the Boolean closed
  // it up and changed its volume although the cut does not reach into it.
  const spacer = part('spacer', unsoundBox([-45, -45, UNDERSIDE - 9], [-35, -35, UNDERSIDE], { missing: 'top' }), 'Spacer');
  // A box with a reversed face hanging from the underside, and one inside the cut's box but apart from the cylinder (its corner).
  const hanging = part('hanging', unsoundBox([20, -45, UNDERSIDE - 15], [30, -35, UNDERSIDE], { reversed: 'left' }));
  const corner = part('corner', unsoundBox([88, 88, UNDERSIDE - 30], [94, 94, UNDERSIDE - 2], { reversed: 'left' }));
  const scene = [plate, rod, spacer, hanging, corner];
  const start = volumes(run(scene));
  const after = volumes(run([...scene, pocket()]));
  for (const [id, volume] of Object.entries(start)) near(after[id], id === 'plate' ? volume - POCKET : volume, 1e-9, id);
});

test('an unsound part the Cut only touches on a tilted face is left as it is (the touch test along a free direction)', () => {
  // The plate and a spacer below it turned 30° about X, then a Box cut into the plate from its tilted underside.
  const spacer = part('spacer', unsoundBox([-45, -45, UNDERSIDE - 9], [-35, -35, UNDERSIDE], { missing: 'top' }), 'Spacer');
  const turn = { id: 'turn', type: 'move', bodies: ['plate', 'spacer'], t: [0, 0, 0], r: [30, 0, 0], pivot: [0, 0, UNDERSIDE] };
  const scene = [plate, spacer, turn];
  const mesh = run(scene);
  const underside = mesh.faces.find((face) => face.body === 'plate' && face.plane && !face.plane.axis && face.center[2] < UNDERSIDE + 1);
  assert.ok(underside, 'the tilted underside is a free plane');
  const start = volumes(mesh);
  // Centred under the plate's centre, which the turn about X through (0, 0, 309) leaves where it was.
  const [u, v] = toPlaneCoordinates(underside.plane, [0, 0, UNDERSIDE]);
  const box = { id: 'cut', type: 'box', operation: 'cut', placement: { frame: underside.plane }, u: u - 60, v: v - 60, length: 120, width: 120, height: -10 };
  const after = volumes(run([...scene, box]));
  near(after.plate, start.plate - 120 * 120 * 10, 1e-9, 'plate');
  near(after.spacer, start.spacer, 1e-9, 'spacer');
});

test('a Cut that reaches into an unsound part is refused naming the part and why, never blaming the sizes', () => {
  // A reversed face: before, OpenCascade returned a piece of no volume and the step failed with "These sizes do not give a valid
  // body" (other faces reversed gave a silently wrong body instead).
  const insert = part('insert', unsoundBox([30, -45, UNDERSIDE - 4], [40, -35, UNDERSIDE + 6], { reversed: 'left' }), 'Insert');
  for (const sides of [{ reversed: 'left' }, { reversed: 'bottom' }, { missing: 'top' }]) {
    const bad = { ...insert, geometry: [unsoundBox([30, -45, UNDERSIDE - 4], [40, -35, UNDERSIDE + 6], sides)] };
    const error = failing([plate, rod, bad, pocket()]);
    assert.equal(error.featureId, 'cut');
    // The kernel mentions the body by id; the editor writes the name the Browser shows for it (body-mention.js).
    assert.match(error.message, /^OCCT cylinder failed: Cut cannot remove material from \{body:insert\}: it is not a sound solid, because OpenCascade finds faults/, JSON.stringify(sides));
    const plain = nameBodies(plainFailure(error.message, { command: 'cylinder' }), [{ id: 'plate' }, { id: 'rod' }, { id: 'insert' }]);
    assert.match(plain, /^Cut cannot remove material from Body3: it is not a sound solid/);
    assert.doesNotMatch(plain, /sizes/i);
  }
  // A sound part in the same place is simply cut.
  const sound = { id: 'insert', type: 'box', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE - 4, u: 30, v: -45, length: 10, width: 10, height: 10 };
  const after = volumes(run([plate, rod, sound, pocket()]));
  near(after.insert, 10 * 10 * 4, 1e-9, 'the part below the underside stays');
});

// The plane of a flat face of the tool separates the tool from a body only when the whole tool lies on its inner side. A tool that is
// not convex reaches past the planes of some of its own faces: an unsound body there that the tool really cuts must be refused by
// name, never skipped (another body cut in the same step would otherwise let the step succeed with material left that should go).
const slab = { id: 'slab', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -10, v: -10, length: 20, width: 20, height: 10 };
test('a Cut from two profiles fused into one tool refuses an unsound body under the second profile, beyond the first one\'s side', () => {
  // Rectangle A at x 0..1 and rectangle B at x 5..6, cut 5 deep into the slab; the insert under B lies wholly beyond A's +X face (x = 1).
  const sketch = multi([{ rect: [1, 10, 0, -5] }, { rect: [1, 10, 5, -5] }], { id: 'sk', placement: { origin: 'XY' } });
  const pockets = extrudeOf(sketch, analyzeSketch(sketch).profiles.map((profile) => profile.key), 5, 'cut', 'pockets');
  const insert = part('insert', unsoundBox([5.2, -2, 1], [5.8, 2, 4], { reversed: 'left' }), 'Insert');
  const error = failing([slab, insert, sketch, pockets]);
  assert.equal(error.featureId, 'pockets');
  assert.match(error.message, /Cut cannot remove material from \{body:insert\}: it is not a sound solid/);
  // The same insert beside the pockets (beyond B's +X face, which the whole tool lies behind) is only touched there and left alone.
  const beside = part('insert', unsoundBox([6, -2, 1], [7, 2, 4], { reversed: 'left' }), 'Insert');
  const start = volumes(run([slab, beside]));
  const after = volumes(run([slab, beside, sketch, pockets]));
  near(after.insert, start.insert, 1e-9, 'insert');
  near(after.slab, start.slab - 2 * 10 * 5, 1e-9, 'slab');
});

test('a counterbore Hole refuses an unsound body below its shoulder that the bore runs into', () => {
  // A counterbore Ø10 × 4 then a Ø6 bore to 8 deep from the slab's top (z 10): the shoulder at z 6 faces down, and the insert at
  // z 3..5 lies wholly below its plane although the bore runs through it.
  const top = { kind: 'face', body: 'slab', index: 5, center: [0, 0, 10], planar: true, source: { feature: 'slab', normal: '+z' } };
  const hole = { id: 'hole', type: 'hole', placement: 'point', face: top, point: [0, 0, 10], holeType: 'counterbore', cboreDiameter: 10, cboreDepth: 4, tap: 'simple', diameter: 6, extent: 'distance', depth: 8, drillPoint: 'flat' };
  const insert = part('insert', unsoundBox([-1, -1, 3], [1, 1, 5], { reversed: 'left' }), 'Insert');
  const error = failing([slab, insert, hole]);
  assert.equal(error.featureId, 'hole');
  assert.match(error.message, /Cut cannot remove material from \{body:insert\}: it is not a sound solid/);
  // Below the bore's flat bottom (z 2), the whole hole lies above that plane: the insert there is only touched and left alone.
  const under = part('insert', unsoundBox([-1, -1, 0], [1, 1, 2], { reversed: 'left' }), 'Insert');
  const start = volumes(run([slab, under]));
  const after = volumes(run([slab, under, hole]));
  near(after.insert, start.insert, 1e-9, 'insert');
  near(after.slab, start.slab - Math.PI * (9 * 8 + (25 - 9) * 4), 1e-9, 'slab');
});

test('face names follow a Cut that leaves a touched body alone: a Fillet on the pocket rim follows a change of the pocket size', () => {
  // An open shell standing on the slab's top over the pocket: the Cut only touches it and skips it, and still names the slab's faces.
  const spacer = part('spacer', unsoundBox([2, -1, 10], [4, 1, 13], { missing: 'bottom' }), 'Spacer');
  const pocketOf = (diameter) => ({ id: 'pocket', type: 'cylinder', operation: 'cut', placement: { face: { feature: 'slab', normal: '+z' } }, u: 0, v: 0, diameter, height: -4 });
  const scene = [slab, spacer];
  const mesh = run([...scene, pocketOf(12)]);
  const rims = mesh.edges.filter((edge) => edge.body === 'slab' && edge.name && JSON.stringify(edge.name.faces) === JSON.stringify([['pocket:side'], ['slab:+n']]));
  assert.equal(rims.length, 1, JSON.stringify(mesh.edges.filter((edge) => edge.body === 'slab').map((edge) => edge.name?.faces)));
  const { a, m, b, d, name } = rims[0];
  const fillet = { id: 'fillet', type: 'round', body: 'slab', kind: 'fillet', size: 1, edges: [{ a, m, b, d, name }] };
  for (const diameter of [12, 16]) {
    const after = run([...scene, pocketOf(diameter), fillet]);
    const blend = after.faces.filter((face) => face.round === 'fillet');
    assert.equal(blend.length, 1, `one blend for Ø${diameter}`);
    // A ring round the rim: its centre of mass is on the axis, its box reaches from the rim out by the size, just under the top.
    const { min, max } = blend[0].bounds;
    assert.ok(max[0] > diameter / 2 - 1e-6 && max[0] < diameter / 2 + 1 + 1e-6 && min[2] > 9 - 1e-6 && max[2] < 10 + 1e-6, `the blend follows the Ø${diameter} rim: ${JSON.stringify(blend[0].bounds)}`);
    near(after.bodies.find((body) => body.id === 'spacer').volume, volumes(run(scene)).spacer, 1e-9, 'spacer');
  }
});

test('a refusal names the body as the Browser does, by its place in the model on screen, also when an earlier step is re-run', async () => {
  // At the pocket's step the insert is the third body (after the plate and a spare block); a later Join merges the spare block into
  // the plate, so the Browser lists the plate and the insert, and the insert is Body2 there.
  const insert = part('insert', unsoundBox([30, -45, UNDERSIDE - 4], [40, -35, UNDERSIDE + 6], { reversed: 'left' }), 'Insert');
  const spare = { id: 'spare', type: 'box', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE + 23, u: 0, v: 0, length: 2, width: 2, height: 2 };
  const join = { id: 'join', type: 'box', operation: 'join', placement: { origin: 'XY' }, lift: UNDERSIDE + 23, u: -5, v: -5, length: 10, width: 10, height: 10 };
  const small = pocket(UNDER, { diameter: 20 });
  const editor = createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
  assert.equal((await editor.load({ features: [plate, spare, insert, small, join], metadata: {} })).ok, true);
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), ['plate', 'insert']);
  // Editing the pocket so it reaches into the insert re-runs that step.
  assert.equal(editor.begin(null, 3), true);
  await editor.preview({ ...editor.state.draft, diameter: 190 });
  assert.match(editor.state.error, /Cut cannot remove material from Body2: it is not a sound solid/);
  editor.cancel();
  // A step that fails as the project opens is named after the model that opens, the one the Browser then lists.
  const opened = createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
  const result = await opened.load({ features: [plate, spare, insert, pocket(), join], metadata: {} });
  assert.deepEqual(opened.state.mesh.bodies.map((body) => body.id), ['plate', 'insert']);
  const failed = opened.state.featureStates[3];
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /Cut cannot remove material from Body2: it is not a sound solid/);
  assert.match(result.failed?.[0]?.error ?? '', /Body2/);
});

test('a body mention the Browser does not list is named after the step that made it', () => {
  const steps = { insert: 'Insert', bar: 'Box 2' };
  const stepOf = (id) => steps[id.split('.')[0]] ?? '';
  assert.equal(nameBodies('from {body:insert}: no', [{ id: 'plate' }, { id: 'insert' }], stepOf), 'from Body2: no');
  assert.equal(nameBodies('from {body:bar.2}', [{ id: 'plate' }], stepOf), 'from the body made by Box 2');
  assert.equal(nameBodies('from {body:gone}', [], stepOf), 'from a body the Browser does not list');
  assert.equal(nameBodies('nothing to name', [], stepOf), 'nothing to name');
});
