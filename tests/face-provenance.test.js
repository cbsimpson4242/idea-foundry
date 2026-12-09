// Pattern > Features face picks: which timeline step made a face, decided on exact OCCT geometry (kernel.js faceFeature). The
// reported speaker baffle (a 209 mm disk, 10 mm thick, with one hole near its rim) is built with each way of making the hole (Hole,
// a Cylinder Cut and a sketch circle extruded as Cut), at the origin and off-origin on a tilted plane; the hole wall resolves to the
// step that made it, the disk's own faces to the disk, and the feature then patterns into 8 exact through-holes about the disk's
// cylindrical face. A moved body, a pattern-copied body, a Join boss, a counterbored blind hole and a face merged from two steps
// are covered too.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { planePoint } from '../src/frames.js';
import { faceAxisRef } from '../src/move-pick.js';
import { circleSketch } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const DISK = { diameter: 209, height: 10 };
const HOLE = { radius: 4, at: 92 };
const near = (a, b, tolerance, what = '') => assert.ok(Math.abs(a - b) <= tolerance, `${what} ${a} != ${b}`);
// A tilted plane (30° about X), lifted 5 mm along its normal: a free plane { origin, right, up }.
const tilt = (() => {
  const a = Math.PI / 6, normal = [0, Math.sin(a), Math.cos(a)];
  return { origin: normal.map((v) => v * 5), right: [1, 0, 0], up: [0, Math.cos(a), -Math.sin(a)] };
})();
const SETUPS = {
  origin: { plane: 'XY', u: 0, v: 0 },
  tilted: { plane: tilt, u: 30, v: -20 },
};
const placementOf = (plane) => (typeof plane === 'string' ? { origin: plane } : { frame: plane });
const disk = ({ plane, u, v }) => ({ id: 'd', type: 'cylinder', operation: 'new', placement: placementOf(plane), u, v, diameter: DISK.diameter, height: DISK.height });

function evaluate(evaluator, features) {
  return evaluator.evaluate(resolveFeatures(features));
}
// The face record of a body's cylindrical face of `radius` (the hole wall, the disk rim).
const cylinderFaces = (mesh, radius, body = 'd') => mesh.faces.filter((face) => face.body === body && face.axis?.kind === 'cylinder' && Math.abs(face.axis.radius - radius) < 1e-6);
const ask = (evaluator, features, face) => evaluator.faceFeature(resolveFeatures(features), { body: face.body, face: face.index, n: face.faceCount, center: face.center });
// The disk's flat face on its top (the plane lifted by the disk's height).
function topFace(mesh, setup) {
  const centre = planePoint(setup.plane, setup.u, setup.v, DISK.height);
  const normal = planePoint(setup.plane, 0, 0, 1).map((value, i) => value - planePoint(setup.plane, 0, 0, 0)[i]);
  return mesh.faces.find((face) => face.body === 'd' && face.plane && Math.abs(face.center.reduce((sum, value, i) => sum + (value - centre[i]) * normal[i], 0)) < 1e-6);
}

// The three ways to make the hole near the rim.
function holeBy(method, setup, evaluator) {
  const centre = [setup.u + HOLE.at, setup.v];
  if (method === 'hole') {
    const top = topFace(evaluate(evaluator, [disk(setup)]), setup);
    assert.ok(top, 'the disk has its top face');
    return [{ id: 'h', type: 'hole', placement: 'point', face: { kind: 'face', body: 'd', index: top.index, center: top.center, planar: true }, point: planePoint(setup.plane, ...centre, DISK.height), holeType: 'simple', tap: 'simple', diameter: HOLE.radius * 2, extent: 'all' }];
  }
  if (method === 'cylinder-cut') return [{ id: 'h', type: 'cylinder', operation: 'cut', placement: placementOf(setup.plane), u: centre[0], v: centre[1], diameter: HOLE.radius * 2, height: DISK.height }];
  const sketch = circleSketch(HOLE.radius, centre, { id: 's', placement: placementOf(setup.plane) });
  return [sketch, { id: 'h', type: 'profile-extrude', sketch: 's', profiles: ['e1'], operation: 'cut', distance: DISK.height }];
}

for (const method of ['hole', 'cylinder-cut', 'sketch-cut']) {
  for (const [where, setup] of Object.entries(SETUPS)) {
    test(`${method} (${where}): the hole wall resolves to its step, the disk faces to the disk, and 8 holes pattern about the rim`, () => {
      const evaluator = createDocumentEvaluator();
      try {
        const features = [disk(setup), ...holeBy(method, setup, evaluator)];
        const mesh = evaluate(evaluator, features);
        const [wall] = cylinderFaces(mesh, HOLE.radius);
        assert.ok(wall, 'the hole has a cylindrical wall');
        const answer = ask(evaluator, features, wall);
        assert.equal(answer.feature, 'h', `the hole wall belongs to the hole step: ${JSON.stringify(answer)}`);
        assert.ok(answer.faces.some((face) => face.body === 'd' && face.index === wall.index), 'its faces include the clicked wall');
        assert.equal(answer.faces.length, 1, 'a through hole made one face (its wall)');
        const [rim] = cylinderFaces(mesh, DISK.diameter / 2);
        assert.equal(ask(evaluator, features, rim).feature, 'd', 'the disk\'s rim belongs to the disk primitive');
        assert.equal(ask(evaluator, features, topFace(mesh, setup)).feature, 'd', 'the disk\'s top face (with the hole in it) belongs to the disk');
        // The same question by the feature gives the same faces.
        assert.deepEqual(evaluator.faceFeature(resolveFeatures(features), { feature: 'h' }).faces, answer.faces);

        // Circular Pattern, Features, axis on the disk's cylindrical face, 8 over a full turn: 8 real through-holes.
        const axis = faceAxisRef(mesh, rim);
        const pattern = { id: 'p', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['h'], compute: 'identical', suppressed: [], axis, count: 8, angle: 360 };
        const result = evaluate(evaluator, [...features, pattern]);
        assert.deepEqual(result.bodies.map((body) => body.id), ['d'], 'the holes are cut into the disk, no new body');
        const walls = cylinderFaces(result, HOLE.radius);
        assert.equal(walls.length, 8, 'eight hole walls');
        const rimAxis = cylinderFaces(result, DISK.diameter / 2)[0].axis;
        for (const face of walls) {
          // Each wall's axis is parallel to the disk's and 92 mm from it.
          const offset = face.axis.point.map((value, i) => value - rimAxis.point[i]);
          const along = offset.reduce((sum, value, i) => sum + value * rimAxis.dir[i], 0);
          near(Math.hypot(...offset.map((value, i) => value - along * rimAxis.dir[i])), HOLE.at, 1e-6, 'hole distance from the axis');
        }
        const area = Math.PI * (DISK.diameter / 2) ** 2 - 8 * Math.PI * HOLE.radius ** 2;
        near(result.volume, area * DISK.height, 1e-6 * area * DISK.height, 'volume of the disk with 8 holes');
      } finally { evaluator.dispose(); }
    });
  }
}

test('a moved disk: the hole wall still resolves to the hole (its tools travel with the Move)', () => {
  const evaluator = createDocumentEvaluator();
  try {
    const setup = SETUPS.origin;
    const features = [disk(setup), ...holeBy('cylinder-cut', setup, evaluator), { id: 'm', type: 'move', bodies: ['d'], t: [15, -40, 7], r: [20, 0, 35], pivot: [0, 0, 0] }];
    const mesh = evaluate(evaluator, features);
    const [wall] = cylinderFaces(mesh, HOLE.radius);
    assert.equal(ask(evaluator, features, wall).feature, 'h');
    assert.equal(ask(evaluator, features, cylinderFaces(mesh, DISK.diameter / 2)[0]).feature, 'd');
  } finally { evaluator.dispose(); }
});

test('pattern-copied bodies and pattern-made holes resolve to the pattern; the seed stays with its own steps', () => {
  const evaluator = createDocumentEvaluator();
  try {
    const setup = SETUPS.origin;
    const copy = { id: 'pb', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['d'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 300 }] };
    const features = [disk(setup), ...holeBy('hole', setup, evaluator), copy];
    const mesh = evaluate(evaluator, features);
    const copied = cylinderFaces(mesh, HOLE.radius, 'pb:1,0:d')[0];
    assert.ok(copied, 'the copy has the hole');
    assert.equal(ask(evaluator, features, copied).feature, 'pb', 'a copied body\'s faces were made by the pattern');
    assert.equal(ask(evaluator, features, cylinderFaces(mesh, HOLE.radius)[0]).feature, 'h', 'the seed\'s hole is still the Hole');
    // A Features pattern: the seed hole is the Hole, the seven copies are the pattern's.
    const rim = cylinderFaces(evaluate(evaluator, features.slice(0, 2)), DISK.diameter / 2)[0];
    const holes = { id: 'pf', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['h'], compute: 'identical', suppressed: [], axis: faceAxisRef(evaluate(evaluator, features.slice(0, 2)), rim), count: 8, angle: 360 };
    const patterned = [...features.slice(0, 2), holes];
    const result = evaluate(evaluator, patterned);
    const owners = cylinderFaces(result, HOLE.radius).map((face) => ask(evaluator, patterned, face).feature).sort();
    assert.deepEqual(owners, ['h', ...Array(7).fill('pf')]);
  } finally { evaluator.dispose(); }
});

test('a counterbored blind hole with a drill point: every face it made resolves to it', () => {
  const evaluator = createDocumentEvaluator();
  try {
    const setup = SETUPS.origin;
    const [hole] = holeBy('hole', setup, evaluator);
    const features = [disk(setup), { ...hole, holeType: 'counterbore', cboreDiameter: 14, cboreDepth: 3, extent: 'distance', depth: 7, drillPoint: 'angle', drillAngle: 118 }];
    const mesh = evaluate(evaluator, features);
    const made = mesh.faces.filter((face) => face.body === 'd' && !(face.axis?.kind === 'cylinder' && Math.abs(face.axis.radius - DISK.diameter / 2) < 1e-6) && !(face.plane && face.bounds.max[0] - face.bounds.min[0] > 100));
    assert.ok(made.length >= 4, `counterbore wall, its floor, the bore and the drill cone: ${made.length}`);
    assert.ok(made.some((face) => face.surface === 'CONE'), 'the drill point is a cone');
    for (const face of made) assert.equal(ask(evaluator, features, face).feature, 'h', `face ${face.index} (${face.surface})`);
    assert.equal(evaluator.faceFeature(resolveFeatures(features), { feature: 'h' }).faces.length, made.length);
  } finally { evaluator.dispose(); }
});

test('a Join boss and an Extrude Cut pocket: their walls and floor resolve to them; a face merged from two steps is ambiguous', () => {
  const evaluator = createDocumentEvaluator();
  try {
    const base = { id: 'a', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 40, height: 10 };
    const boss = { id: 'b', type: 'cylinder', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: 10 } }, u: 10, v: 10, diameter: 8, height: 6 };
    const sketch = circleSketch(5, [28, 28], { id: 's', placement: { frame: { axis: 'z', sign: 1, offset: 10 } } });
    // A sketch circle on the top face extruded 4 mm into the block as Cut: a pocket with a wall and a floor.
    const pocket = { id: 'x', type: 'profile-extrude', sketch: 's', profiles: ['e1'], operation: 'cut', distance: -4 };
    const flush = { id: 'c', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 40, v: 0, length: 20, width: 40, height: 10 };
    const features = [base, boss, sketch, pocket, flush];
    const mesh = evaluate(evaluator, features);
    const owner = (face) => ask(evaluator, features, face);
    const bossWall = cylinderFaces(mesh, 4, 'a')[0];
    assert.equal(owner(bossWall).feature, 'b');
    const bossTop = mesh.faces.find((face) => face.body === 'a' && face.plane && Math.abs(face.center[2] - 16) < 1e-6);
    assert.equal(owner(bossTop).feature, 'b');
    const pocketWall = cylinderFaces(mesh, 5, 'a')[0];
    assert.equal(owner(pocketWall).feature, 'x', 'the pocket wall');
    const floor = mesh.faces.find((face) => face.body === 'a' && face.plane && Math.abs(face.center[2] - 6) < 1e-6);
    assert.ok(floor, 'the pocket has a floor 4 mm down');
    assert.equal(owner(floor).feature, 'x', 'the pocket floor');
    // The top of the two flush boxes is one face (made by both): no single step, and both are named.
    const top = mesh.faces.find((face) => face.body === 'a' && face.plane && Math.abs(face.center[2] - 10) < 1e-6 && face.bounds.max[0] > 50);
    const merged = owner(top);
    assert.equal(merged.feature, undefined, `merged top: ${JSON.stringify(merged)}`);
    assert.equal(merged.reason, 'several');
    assert.deepEqual([...merged.features].sort(), ['a', 'c']);
  } finally { evaluator.dispose(); }
});
