import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildMixedExtrudeProxy, circleLoop } from '../src/extrude-proxy.js';
import { extrudePickOf } from '../src/extrude-pick.js';
import { insideRegion } from '../src/instant-preview.js';

// The Extrude panel's Profile chip and the instant preview of an Extrude of sketch profiles and faces together (a mixed Extrude).
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));

test('the Profile chip says what a mixed Extrude has picked; the pure picks read as before', () => {
  assert.deepEqual(extrudePickOf({ faces: 1, mixed: 2 }), { pick: 'mixed', text: '2 sketch profiles, 1 face' });
  assert.deepEqual(extrudePickOf({ faces: 3, mixed: 1 }), { pick: 'mixed', text: '1 sketch profile, 3 faces' });
  assert.deepEqual(extrudePickOf({ faces: 2, mixed: 0 }), { pick: 'faces', text: '2 faces' });
  assert.deepEqual(extrudePickOf({ faces: 2 }), { pick: 'faces', text: '2 faces' });
  assert.deepEqual(extrudePickOf({ profile: { profiles: 2, curves: 0 } }), { pick: 'profiles', text: '2 sketch profiles' });
  assert.deepEqual(extrudePickOf({ empty: true }), { pick: 'none', text: 'Select' });
});

test('the mixed instant preview: the faces and the profiles swept together when they lie in one plane on the model', () => {
  // Two boxes side by side, both 20 high: the top of f2 is the face, a circle on the top plane over f1 the profile.
  const mesh = run([
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 },
    { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, length: 10, width: 30, height: 20 },
  ]);
  const top = { axis: 'z', sign: 1, offset: 20 };
  const feature = (extra) => ({ id: 'f9', type: 'extrude', body: 'f2', plane: top, pivot: [55, 15, 20], sketch: 's', profiles: ['p'], operation: 'join', distance: 5, ...extra });
  const profiles = [{ outer: { polygon: circleLoop(20, 15, 8) }, holes: [] }];
  const join = buildMixedExtrudeProxy(mesh, feature(), { plane: top, profiles });
  assert.ok(join && join.count === 0 && join.surface.positions.length > 0, 'a Join draws both prisms');
  const cut = buildMixedExtrudeProxy(mesh, feature({ operation: 'cut', distance: -5 }), { plane: top, profiles });
  assert.equal(cut.count, 2, 'a Cut cuts the model away inside the face\'s prism and the profile\'s');
  assert.equal(insideRegion(cut.regions, 0, [55, 15, 18], cut.poly), true, 'under the face');
  assert.equal(insideRegion(cut.regions, 1, [20, 15, 18], cut.poly), true, 'under the circle');
  assert.equal(insideRegion(cut.regions, 1, [35, 28, 18], cut.poly), false, 'beside the circle');
  // Anything else waits for the exact preview.
  assert.equal(buildMixedExtrudeProxy(mesh, feature(), { plane: { axis: 'z', sign: 1, offset: 25 }, profiles }), null, 'another plane');
  assert.equal(buildMixedExtrudeProxy(mesh, feature(), { plane: { axis: 'z', sign: -1, offset: -20 }, profiles }), null, 'the plane facing the other way');
  assert.equal(buildMixedExtrudeProxy(mesh, feature(), { plane: top, profiles: [{ outer: { polygon: circleLoop(100, 15, 5) }, holes: [] }] }), null, 'a profile in the air');
  assert.equal(buildMixedExtrudeProxy(mesh, feature({ taper: 3 }), { plane: top, profiles }), null, 'a taper');
  assert.equal(buildMixedExtrudeProxy(mesh, feature({ operation: 'intersect' }), { plane: top, profiles }), null, 'Intersect');
});
