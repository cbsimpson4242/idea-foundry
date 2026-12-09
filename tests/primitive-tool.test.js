import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrimitiveTool } from '../src/primitive-tool.js';
import { boxEqual, describeBox, formatMm, planePoint, rectBetween, rectCorners, snapPoint } from '../src/box-params.js';

const createBoxTool = () => createPrimitiveTool('box');
const createCylinderTool = () => createPrimitiveTool('cylinder');
const faceSupport = { plane: { axis: 'z', sign: 1, offset: 20 }, placement: { face: { feature: 'f1', normal: '+z' } } };

test('Box command walks plane → first corner → rectangle → edit, prompting at each step', () => {
  const tool = createBoxTool();
  assert.equal(tool.state.phase, 'idle');
  tool.start();
  assert.equal(tool.state.prompt, 'Select a plane or face');
  assert.equal(tool.click([1, 1]), false, 'a canvas click cannot skip plane selection');
  tool.hoverPlane('XZ');
  assert.equal(tool.state.hover.placement.origin, 'XZ');
  assert.equal(tool.choosePlane('nope'), false);
  assert.equal(tool.choosePlane('XZ'), true);
  assert.equal(tool.state.hover, null);
  assert.equal(tool.state.prompt, 'Specify first corner point');
  assert.equal(tool.click([5, 10]), 'corner');
  assert.equal(tool.state.prompt, 'Specify size of rectangle');
  tool.move([45, 55]);
  assert.deepEqual(tool.sketch(), { plane: 'XZ', u: 5, v: 10, length: 40, width: 45 });
  tool.move([-15, 0]);
  assert.deepEqual(tool.sketch(), { plane: 'XZ', u: 5, v: 10, length: -20, width: -10 }, 'sizing works in every direction');
  assert.equal(tool.click([5, 40]), false, 'a degenerate rectangle is refused');
  assert.equal(tool.state.phase, 'size');
  assert.equal(tool.click([45, 55]), 'rectangle');
  assert.equal(tool.state.phase, 'edit');
  assert.deepEqual(tool.toFeature(25), { type: 'box', operation: 'new', placement: { origin: 'XZ' }, u: 5, v: 10, length: 40, width: 45, height: 25 });
  assert.equal(createBoxTool().toFeature(), null);
});

test('typed sizes replace pointer sizing and commit with Enter semantics', () => {
  const tool = createBoxTool();
  tool.start(); tool.choosePlane('XY'); tool.click([0, 0]);
  assert.equal(tool.commitTyped(), false, 'nothing sized yet');
  tool.type(40, NaN);
  tool.move([100, 100]);
  assert.deepEqual(tool.state.size, [40, 0], 'pointer movement no longer drives a typed rectangle');
  assert.equal(tool.commitTyped(), false, 'width still zero');
  tool.type(NaN, 45);
  assert.deepEqual(tool.state.size, [40, 45]);
  assert.equal(tool.commitTyped(), true);
  assert.equal(tool.state.phase, 'edit');
});

test('Placement × and Escape restart or leave the command without leaking state', () => {
  const tool = createBoxTool();
  tool.start(); tool.choosePlane('YZ'); tool.click([3, 4]); tool.move([9, 9]);
  tool.clearPlane();
  assert.equal(tool.state.phase, 'plane');
  assert.equal(tool.state.plane, null);
  assert.equal(tool.sketch(), null);
  tool.choosePlane('XY'); tool.click([1, 1]);
  assert.deepEqual(tool.state.corner, [1, 1]);
  tool.cancel();
  assert.deepEqual(tool.state, { phase: 'idle', hover: null, plane: null, placement: null, support: null, faceCenter: null, corner: null, size: [0, 0], typed: false, prompt: '' });
});

test('a flat face is a support: its plane is drawn on and its placement is stored', () => {
  const tool = createBoxTool();
  tool.start();
  tool.hoverPlane(faceSupport);
  assert.deepEqual(tool.state.hover.plane, faceSupport.plane);
  assert.equal(tool.choosePlane({ plane: faceSupport.plane }), false, 'a support needs both its plane and its placement');
  assert.equal(tool.choosePlane(faceSupport), true);
  tool.click([2, 3]); tool.move([12, 13]);
  assert.deepEqual(tool.sketch(), { plane: faceSupport.plane, u: 2, v: 3, length: 10, width: 10 });
  tool.click([12, 13]);
  assert.deepEqual(tool.toFeature(5).placement, { face: { feature: 'f1', normal: '+z' } });
});

test('Cylinder command: centre, then a diameter by pointer or typing', () => {
  const tool = createCylinderTool();
  tool.start();
  tool.choosePlane(faceSupport);
  assert.equal(tool.state.prompt, 'Specify center point');
  assert.equal(tool.click([10, 10]), 'corner');
  assert.equal(tool.state.prompt, 'Specify diameter');
  tool.move([13, 14]);
  assert.deepEqual(tool.sketch(), { plane: faceSupport.plane, u: 10, v: 10, diameter: 10 }, 'the pointer sets the radius, so the diameter is twice the distance');
  assert.equal(tool.click([10, 10]), false, 'a zero diameter is refused');
  tool.type(24);
  tool.move([99, 99]);
  assert.deepEqual(tool.state.size, [24]);
  assert.equal(tool.commitTyped(), true);
  assert.deepEqual(tool.toFeature(30), { type: 'cylinder', operation: 'new', placement: faceSupport.placement, u: 10, v: 10, diameter: 24, height: 30 });
  assert.equal(createCylinderTool().commitTyped(), false);
});

test('plane geometry, rectangle corners, snapping and formatting helpers', () => {
  assert.deepEqual(planePoint('XZ', 2, 3, 4), [2, -4, 3]);
  assert.deepEqual(planePoint('YZ', 2, 3, 4), [4, 2, 3]);
  assert.deepEqual(rectCorners({ u: 1, v: 2, length: 3, width: -1 }), [[1, 2], [4, 2], [4, 1], [1, 1]]);
  assert.deepEqual(rectBetween([4, 1], [1, 5]), { u: 4, v: 1, length: -3, width: 4 });
  assert.deepEqual(snapPoint([12.4, -7.6], 5), [10, -10]);
  assert.deepEqual(snapPoint([1.234, 5.678], 0), [1.234, 5.678]);
  assert.equal(formatMm(55.40300000001), '55.403');
  assert.equal(describeBox({ plane: 'XY', u: 0, v: 0, length: 40, width: 45, height: 25 }), 'Box · 40 × 45 × 25 mm');
  assert.equal(boxEqual({ plane: 'XY', u: 0, v: 0, length: 1, width: 2, height: 3 }, { plane: 'XY', u: 0, v: 0, length: 1, width: 2, height: 3 }), true);
  assert.equal(boxEqual({ plane: 'XY', u: 0, v: 0, length: 1, width: 2, height: 3 }, { plane: 'XZ', u: 0, v: 0, length: 1, width: 2, height: 3 }), false);
  assert.equal(boxEqual(null, null), false);
});
