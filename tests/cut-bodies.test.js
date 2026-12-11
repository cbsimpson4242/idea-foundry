import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { plainFailure } from '../src/kernel-failure.js';
import { toPlaneCoordinates } from '../src/frames.js';
import { unsoundBox } from './unsound-shapes.js';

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
    assert.match(error.message, /^OCCT cylinder failed: Cut cannot remove material from Body3 \(Insert\): it is not a sound solid, because OpenCascade finds faults/, JSON.stringify(sides));
    const plain = plainFailure(error.message, { command: 'cylinder' });
    assert.match(plain, /^Cut cannot remove material from Body3 \(Insert\): it is not a sound solid/);
    assert.doesNotMatch(plain, /sizes/i);
  }
  // A sound part in the same place is simply cut.
  const sound = { id: 'insert', type: 'box', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE - 4, u: 30, v: -45, length: 10, width: 10, height: 10 };
  const after = volumes(run([plate, rod, sound, pocket()]));
  near(after.insert, 10 * 10 * 4, 1e-9, 'the part below the underside stays');
});
