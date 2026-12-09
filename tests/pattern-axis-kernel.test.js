// Circular Pattern (and Revolve, Move) axes from parametric face and edge references on the reported cup-and-pin model: the exact
// OCCT result follows the cup when it is moved or resized, cached and fresh evaluators agree, and a reference whose face has gone
// is an error on the step (with its feature id, so the timeline shows it for repair), never a nearby guess.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { faceAxisRef, edgeLineRef } from '../src/move-pick.js';
import { patternAxisReference } from '../src/axis-pick.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { rectParts, sketchOf } from './sketch-fixtures.js';
import { run, cupCylinder, cupFeatures, pin, wall, rim, circular } from './pattern-axis-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const layout = (mesh, id = 'p') => mesh.patterns.find((p) => p.id === id).instances;
// Distance of a world point from the vertical line through (x, y).
const offAxis = (point, [x, y]) => Math.hypot(point[0] - x, point[1] - y);
// Every copy's rotation turns about the vertical line through `centre`, and the copies sit evenly round it.
function aboutVertical(mesh, centre, count) {
  const instances = layout(mesh);
  assert.equal(instances.length, count);
  for (const instance of instances) {
    near(offAxis(instance.rotation.point, centre), 0, 1e-6);
    near(Math.abs(instance.rotation.axis[2]), 1, 1e-9);
  }
  const copies = instances.filter((i) => !i.seed).map((i) => Math.abs(i.rotation.degrees));
  near(Math.min(...copies), 360 / count, 1e-9);
}
const base = (options = {}) => [...cupFeatures(options.cup), pin(options.pin)];

test('the cup\'s outer and inner cylindrical walls and its top circular rims are exact parametric axes', () => {
  const features = base();
  const mesh = run(features);
  const references = {
    outer: faceAxisRef(mesh, wall(mesh, 20)),
    inner: faceAxisRef(mesh, wall(mesh, 18)),
    outerRim: edgeLineRef(rim(mesh, 20, 50)),
    innerRim: edgeLineRef(rim(mesh, 18, 50)),
  };
  for (const [name, axis] of Object.entries(references)) {
    assert.ok(axis, `${name} gives an axis reference`);
    assert.equal(axis.body, 'f1', `${name} names the cup, not the patterned pin`);
    const result = run([...features, circular(axis, { count: 25 })]);
    assert.equal(result.bodies.length, 26, `${name}: cup, pin and 24 copies`);
    aboutVertical(result, [0, 0], 25);
    near(result.bodies.find((b) => b.id === 'p:12:f3').volume, Math.PI * 1.5 ** 2 * 50, 1e-6);
  }
  assert.equal(references.outer.kind, 'face-axis');
  assert.equal(references.outerRim.kind, 'edge');
});

test('origin, construction and LineRef origin axes give the same circular pattern', () => {
  const features = base();
  const construction = { id: 'ax', type: 'axis', method: 'axisCylinder', surface: { feature: 'f1' } };
  const volumes = [
    run([...features, circular({ origin: 'Z' })]),
    run([...features, circular({ kind: 'axis', axis: 'z' })]),
    run([...features, construction, circular({ construction: 'ax' })]),
  ].map((mesh) => mesh.bodies.map((b) => [b.id, Number(b.volume.toFixed(6))]));
  assert.deepEqual(volumes[1], volumes[0]);
  assert.deepEqual(volumes[2], volumes[0]);
});

test('the pattern follows the cup when it is moved (primitive position, a Move before the pattern) and resized', () => {
  const features = base();
  const mesh = run(features);
  const axis = faceAxisRef(mesh, wall(mesh, 20));
  const rimAxis = edgeLineRef(rim(mesh, 18, 50));
  // Resized and moved through the Cylinder's own dimensions: the face count is unchanged, so the face follows.
  for (const reference of [axis, rimAxis]) {
    const resized = run([...base({ cup: cupCylinder({ diameter: 50, u: 4, v: -3 }) }), circular(reference, { count: 8 })]);
    aboutVertical(resized, [4, -3], 8);
  }
  // As the UI stores it ({ body, face: { center, index, n, axis } }): the same.
  const stored = patternAxisReference(axis, { face: wall(mesh, 20) });
  assert.ok(stored.face.center && Number.isInteger(stored.face.index));
  aboutVertical(run([...base({ cup: cupCylinder({ diameter: 50, u: 4, v: -3 }) }), circular(stored, { count: 8 })]), [4, -3], 8);
  // An older exact-centre reference does not follow (it is refused, never moved to a nearby face).
  assert.throws(() => run([...base({ cup: cupCylinder({ u: 4 }) }), circular({ body: 'f1', face: { center: stored.face.center } })]), /no longer exists|ambiguous/);
  // Moved by a Move step inserted before the pattern (cup and pin together).
  const move = { id: 'm', type: 'move', bodies: ['f1', 'f3'], t: [15, 5, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
  const moved = run([...features, move, circular(stored, { count: 6 })]);
  aboutVertical(moved, [15, 5], 6);
  // The copies are where the pin turned about the moved cup's axis.
  const copy = moved.faces.filter((f) => f.body === 'p:3:f3');
  const centre = [0, 1].map((i) => (Math.min(...copy.map((f) => f.bounds.min[i])) + Math.max(...copy.map((f) => f.bounds.max[i]))) / 2);
  near(centre[0], 15 - 21.4, 1e-3);
  near(centre[1], 5, 1e-3);
});

test('cached and fresh evaluation agree, and a reference whose face has gone is a step error, never a nearby face', () => {
  const features = base();
  const mesh = run(features);
  const axis = faceAxisRef(mesh, wall(mesh, 18));
  const pattern = circular(axis, { count: 25 });
  const fresh = run([...features, pattern]);
  const cache = createDocumentEvaluator();
  try {
    cache.evaluate(resolveFeatures(features));
    assert.deepEqual(cache.evaluate(resolveFeatures([...features, pattern])), fresh);
    // The shell no longer removes the top face (one face more) and the cup moved: the inner wall's index no longer holds it.
    const closed = [cupCylinder({ u: 6 }), { ...features[1], faces: [] }, features[2]];
    assert.throws(() => cache.evaluate(resolveFeatures([...closed, pattern])), (error) => /no longer exists/.test(error.message) && error.featureId === 'p');
    // A body that does not exist at the step.
    assert.throws(() => cache.evaluate(resolveFeatures([...features, circular({ ...axis, body: 'f9' })])), (error) => /f9 no longer exists/.test(error.message) && error.featureId === 'p');
    // The accepted result is untouched by the failures.
    assert.deepEqual(cache.evaluate(resolveFeatures([...features, pattern])), fresh);
  } finally { cache.dispose(); }
});

test('a face or circular rim is refused as a rectangular direction; a straight edge LineRef is a direction', () => {
  const features = base();
  const mesh = run(features);
  const direction = (reference) => ({ id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f3'], compute: 'identical', suppressed: [], directions: [{ reference, count: 2, spacing: 30 }] });
  assert.throws(() => run([...features, direction(faceAxisRef(mesh, wall(mesh, 20)))]), /direction needs a line/);
  assert.throws(() => run([...features, direction(edgeLineRef(rim(mesh, 20, 50)))]), /straight direction/);
  const block = { id: 'b', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 40, length: 10, width: 10, height: 10 };
  const withBox = run([...features, block]);
  const vertical = withBox.selectionEdges.find((e) => e.body === 'b' && e.line && Math.abs(e.a[2] - e.b[2]) > 9);
  const result = run([...features, block, direction(edgeLineRef(vertical))]);
  const copy = result.faces.filter((f) => f.body === 'p:1,0:f3');
  near(Math.min(...copy.map((f) => f.bounds.min[2])), 30, 1e-6);
});

test('25 copies about the cup: Bodies, Features (new bodies) and Features joined into the cup, exact volumes', () => {
  const pinVolume = Math.PI * 1.5 ** 2 * 50;
  for (const operation of ['new', 'join']) {
    const features = base({ pin: { operation } });
    const mesh = run(features);
    const axis = faceAxisRef(mesh, wall(mesh, 20));
    const before = mesh.volume;
    const started = performance.now();
    const features25 = run([...features, circular(axis, { count: 25, objectType: 'features' })]);
    console.log(`Features ${operation} x25 about the cup wall: ${((performance.now() - started) / 1000).toFixed(2)} s`);
    if (operation === 'new') near(features25.volume, before + 24 * pinVolume, 1e-4);
    else { assert.equal(features25.bodies.length, 1, 'every copy joins the cup'); assert.ok(features25.volume > before + 24 * pinVolume * 0.9 && features25.volume < before + 24 * pinVolume); }
    if (operation === 'new') {
      const bodies25 = run([...features, circular(axis, { count: 25 })]);
      assert.equal(bodies25.bodies.length, 26);
      near(bodies25.volume, before + 24 * pinVolume, 1e-4);
    }
  }
});

test('Revolve takes a cylindrical face\'s axis and a circular edge\'s axis as parametric references', () => {
  // A 4 x 10 rectangle (u 6..10) on XY revolved about the Y axis, given as the axis of a cylinder standing on XZ.
  const sketch = sketchOf({ id: 'sk', points: rectParts(4, 10, 6, 0).points, lines: rectParts(4, 10, 6, 0).lines });
  const rod = { id: 'rod', type: 'cylinder', operation: 'new', placement: { origin: 'XZ' }, u: 0, v: 0, diameter: 4, height: 30 };
  const mesh = run([sketch, rod]);
  const face = mesh.faces.find((f) => f.body === 'rod' && f.axis?.kind === 'cylinder');
  const edge = mesh.selectionEdges.find((e) => e.body === 'rod' && e.circle);
  const revolve = (axis) => ({ id: 'rv', type: 'revolve', sketch: 'sk', profiles: analyzeSketch(sketch).profiles.map((p) => p.key), axis, angle: 360, extent: { type: 'full' }, operation: 'new' });
  for (const axis of [faceAxisRef(mesh, face), edgeLineRef(edge)]) {
    const result = run([sketch, rod, revolve(axis)]);
    near(result.bodies.find((b) => b.id === 'rv').volume, 2 * Math.PI * 8 * 40, 1e-6);
  }
});

test('Move rotates about a cylindrical face\'s axis (the same face-axis reference)', () => {
  const features = base();
  const mesh = run(features);
  const axis = faceAxisRef(mesh, wall(mesh, 20));
  const result = run([...features, { id: 'm', type: 'move', bodies: ['f3'], moveType: 'rotate', axis, angle: 180, t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }]);
  const pinFaces = result.faces.filter((f) => f.body === 'f3');
  near((Math.min(...pinFaces.map((f) => f.bounds.min[0])) + Math.max(...pinFaces.map((f) => f.bounds.max[0]))) / 2, -21.4, 1e-3);
});
