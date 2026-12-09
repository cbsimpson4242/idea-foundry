import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { frameOf, planeFromNormal, planePoint } from '../src/frames.js';
import { createPrimitiveTool } from '../src/primitive-tool.js';
import {
  CENTER_SNAP_PX, alignFeatureToCenter, faceCenterWorld, footprintCentre, isAtCenter, nearCenterOnScreen, snapAnchor, snapDraggedFeature, supportCenter,
} from '../src/face-center.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-5, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} vs ${expected}`);
const nearAll = (actual, expected, tolerance = 1e-5) => expected.forEach((value, index) => near(actual[index], value, tolerance, `[${index}]`));
// A fixed orthographic-ish camera: 4 px per mm in x/y plus a little z so out-of-plane points differ.
const project = ([x, y, z]) => ({ x: x * 4 + z, y: -y * 4 + z * 0.5, visible: true });
const tilted = planeFromNormal([Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)], [3, 4, 5]);

test('face centre uses the kernel centre, projected onto the face plane, with a bounds fallback', () => {
  const top = { plane: { axis: 'z', sign: 1, offset: 20 }, center: [5, -3, 20.0000004], bounds: { min: [0, -10, 20], max: [10, 4, 20] } };
  assert.deepEqual(faceCenterWorld(top), [5, -3, 20]);
  assert.deepEqual(faceCenterWorld({ ...top, center: null }), [5, -3, 20], 'bounds middle when the kernel gave no centre');
  assert.deepEqual(faceCenterWorld({ ...top, center: undefined, bounds: undefined }), null);
  assert.equal(faceCenterWorld({ plane: null, center: [1, 2, 3], bounds: top.bounds }), null, 'curved faces have no usable centre');
  assert.equal(faceCenterWorld(null), null);
  assert.equal(faceCenterWorld({ plane: { bogus: true }, center: [0, 0, 0] }), null);
  // A centre a hair off the plane is brought exactly onto it, along the normal.
  const off = faceCenterWorld({ plane: tilted, center: planePoint(tilted, 2, 3, 0.001) });
  const { normal, origin } = frameOf(tilted);
  near(off.reduce((sum, value, axis) => sum + (value - origin[axis]) * normal[axis], 0), 0, 1e-6, 'on the plane');
});

test('supportCenter returns plane coordinates for negative-normal, side and tilted faces and ignores origin planes', () => {
  assert.equal(supportCenter(null), null);
  assert.equal(supportCenter({ plane: 'XY', placement: { origin: 'XY' } }), null, 'an origin plane has no face centre');
  assert.equal(supportCenter({ plane: { axis: 'z', sign: 1, offset: 0 }, placement: {}, face: { plane: null, center: [0, 0, 0] } }), null);

  const bottom = { axis: 'z', sign: -1, offset: 0 };
  const underside = supportCenter({ plane: bottom, face: { plane: bottom, center: [12, 7, 0], bounds: { min: [0, 0, 0], max: [24, 14, 0] } } });
  assert.deepEqual(underside.world, [12, 7, 0]);
  // The -Z face mirrors v, so its plane coordinates differ from world Y: u = x, v = -y.
  assert.deepEqual(underside.uv, [12, -7]);
  assert.deepEqual(planePoint(bottom, ...underside.uv), [12, 7, 0], 'plane coordinates map straight back to the centre');

  const side = { axis: 'x', sign: -1, offset: 30 };
  const wall = supportCenter({ plane: side, face: { plane: side, center: [30, 4, 9] } });
  nearAll(planePoint(side, ...wall.uv), [30, 4, 9]);

  const slanted = supportCenter({ plane: tilted, face: { plane: tilted, center: planePoint(tilted, 6, -2, 0) } });
  nearAll(slanted.uv, [6, -2]);
  nearAll(planePoint(tilted, ...slanted.uv), slanted.world);
});

test('the primitive tool exposes the support face centre only for face supports', () => {
  const plane = { axis: 'z', sign: 1, offset: 20 };
  const face = { plane, center: [5, 5, 20], bounds: { min: [0, 0, 20], max: [10, 10, 20] } };
  for (const type of ['box', 'cylinder']) {
    const tool = createPrimitiveTool(type);
    assert.equal(tool.state.faceCenter, null);
    tool.start();
    tool.choosePlane('XY');
    assert.equal(tool.state.faceCenter, null);
    tool.clearPlane();
    tool.choosePlane({ plane, placement: { frame: plane }, face });
    assert.deepEqual(tool.state.faceCenter, { world: [5, 5, 20], uv: [5, 5] });
    tool.cancel();
    assert.equal(tool.state.faceCenter, null, 'cancelling forgets the face');
  }
});

test('first-click snap lands exactly on the centre within the pixel radius, and never with Alt', () => {
  const plane = { axis: 'z', sign: 1, offset: 0 };
  const centre = { world: [20, 10, 0], uv: [20, 10] };
  const inside = [20 + (CENTER_SNAP_PX - 1) / 4, 10];
  const outside = [20 + (CENTER_SNAP_PX + 2) / 4, 10];
  assert.deepEqual(snapAnchor(inside, plane, centre, project), { point: [20, 10], snapped: true });
  assert.deepEqual(snapAnchor(outside, plane, centre, project), { point: outside, snapped: false });
  assert.deepEqual(snapAnchor(inside, plane, centre, project, { free: true }), { point: inside, snapped: false });
  assert.deepEqual(snapAnchor(inside, plane, null, project), { point: inside, snapped: false });
  assert.equal(nearCenterOnScreen(plane, inside, centre, project), true);
  // The returned point is a copy: callers cannot mutate the stored centre.
  snapAnchor(inside, plane, centre, project).point[0] = 99;
  assert.deepEqual(centre.uv, [20, 10]);
});

const box = (rest = {}) => ({ id: 'b', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 6, height: 5, ...rest });
const cylinder = (rest = {}) => ({ id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 8, height: 5, ...rest });

test('footprint centre distinguishes a box (middle of the rectangle) from a cylinder (its anchor)', () => {
  assert.deepEqual(footprintCentre(box({ u: 2, v: 1 })), [7, 4]);
  assert.deepEqual(footprintCentre(box({ u: 2, v: 1, length: -10, width: -6 })), [-3, -2], 'signed sizes still centre correctly');
  assert.deepEqual(footprintCentre(cylinder({ u: 2, v: 1 })), [2, 1]);
});

test('alignment moves the footprint centre onto the face centre for every primitive and keeps lift', () => {
  const centre = { world: [20, 10, 0], uv: [20, 10] };
  const placed = alignFeatureToCenter(box({ u: 1, v: 2, lift: 4 }), centre);
  assert.deepEqual([placed.u, placed.v, placed.lift], [15, 7, 4]);
  assert.deepEqual(footprintCentre(placed), [20, 10]);
  assert.equal(isAtCenter(footprintCentre(placed), centre), true);
  const disc = alignFeatureToCenter(cylinder({ u: 1, v: 2 }), centre);
  assert.deepEqual([disc.u, disc.v, disc.lift], [20, 10, undefined]);
  assert.equal(isAtCenter([20.01, 10], centre), false);
  assert.equal(isAtCenter(null, centre), false);
});

test('translation drag snaps near the centre, ignores far positions, pure lift drags and missing centres', () => {
  const plane = { axis: 'z', sign: 1, offset: 0 };
  const centre = { world: [20, 10, 0], uv: [20, 10] };
  const start = cylinder({ u: 0, v: 0 });
  const closeBy = { ...start, u: 20.5, v: 9.7 };
  const snapped = snapDraggedFeature(closeBy, start, plane, centre, project);
  assert.equal(snapped.snapped, true);
  assert.deepEqual([snapped.feature.u, snapped.feature.v], [20, 10]);
  assert.deepEqual(snapDraggedFeature(closeBy, start, plane, centre, project, { free: true }), { feature: closeBy, snapped: false }, 'Alt bypasses drag snapping');

  const far = { ...start, u: 30, v: 10 };
  assert.deepEqual(snapDraggedFeature(far, start, plane, centre, project), { feature: far, snapped: false });
  assert.equal(snapDraggedFeature(closeBy, start, plane, null, project).snapped, false, 'no face, no snap');

  // A box snaps by its middle, not its corner.
  const slab = box({ u: 0, v: 0 });
  const slabClose = { ...slab, u: 15.2, v: 7.1 };
  const slabSnapped = snapDraggedFeature(slabClose, slab, plane, centre, project);
  assert.equal(slabSnapped.snapped, true);
  assert.deepEqual([slabSnapped.feature.u, slabSnapped.feature.v], [15, 7]);

  // Lifting while already near the centre must not shift it sideways.
  const hovering = cylinder({ u: 20.5, v: 9.7 });
  const lifted = { ...hovering, lift: 6 };
  assert.deepEqual(snapDraggedFeature(lifted, hovering, plane, centre, project), { feature: lifted, snapped: false });
});

test('snapping works on a tilted support face with plane coordinates', () => {
  const centre = supportCenter({ plane: tilted, face: { plane: tilted, center: planePoint(tilted, 4, -3, 0) } });
  const start = cylinder({ u: 0, v: 0 });
  const nudged = { ...start, u: 4.3, v: -2.8 };
  const result = snapDraggedFeature(nudged, start, tilted, centre, project);
  assert.equal(result.snapped, true);
  nearAll([result.feature.u, result.feature.v], [4, -3], 1e-6);
});

test('kernel metadata: a cylinder cap centre is the cap axis and a box top is its middle', () => {
  const features = [
    { id: 'b', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 20, length: 40, width: 30, height: 12 },
    { id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 100, v: 50, diameter: 30, height: 20 },
  ];
  const mesh = evaluateDocument(resolveFeatures(features));
  const flat = (body, normal) => mesh.faces.find((face) => face.body === body && face.normal === normal);
  const boxTop = supportCenter({ plane: flat('b', '+z').plane, face: flat('b', '+z') });
  nearAll(boxTop.world, [30, 35, 12], 1e-4);
  const boxBottom = supportCenter({ plane: flat('b', '-z').plane, face: flat('b', '-z') });
  nearAll(boxBottom.world, [30, 35, 0], 1e-4);
  nearAll(boxBottom.uv, [30, -35], 1e-4);
  const cap = supportCenter({ plane: flat('c', '+z').plane, face: flat('c', '+z') });
  nearAll(cap.world, [100, 50, 20], 1e-4);
  nearAll(cap.uv, [100, 50], 1e-4);
  const curved = mesh.faces.find((face) => face.body === 'c' && !face.plane);
  assert.ok(curved, 'the cylinder wall is curved');
  assert.equal(faceCenterWorld(curved), null);
});
