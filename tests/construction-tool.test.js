import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConstructionTool } from '../src/construction-tool.js';
import { CONSTRUCTION_METHODS, METHOD_SPECS } from '../src/construction.js';
import { resolveFeatures, validateFeature } from '../src/document.js';

// The Construct command as a state machine: references arrive in any order, the feature exists only
// when the required ones are in, and re-editing keeps the method.
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const cyl = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 5, diameter: 20, height: 30 };
const edgeRef = (a, b) => ({ edge: { feature: 'f1', faces: [a, b].sort() } });
const vertexRef = (...faces) => ({ vertex: { feature: 'f1', faces: faces.sort() } });
const SAMPLES = {
  offset: [['plane', { origin: 'XY' }]],
  angle: [['line', { axis: 'x' }]],
  midplane: [['plane', { origin: 'XY' }], ['plane', { origin: 'XZ' }]],
  twoEdges: [['line', edgeRef('-y', '+z')], ['line', edgeRef('+y', '+z')]],
  threePoints: [['point', vertexRef('-x', '-y', '+z')], ['point', vertexRef('+x', '-y', '+z')], ['point', vertexRef('+x', '+y', '-z')]],
  tangent: [['cylinder', { feature: 'f1' }]],
  perpendicular: [['plane', { origin: 'XY' }], ['line', { axis: 'x' }]],
  path: [['path', edgeRef('-y', '-z')]],
};

test('every method completes into a valid, resolvable feature once its references are picked', () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...CONSTRUCTION_METHODS].sort());
  for (const method of CONSTRUCTION_METHODS) {
    const tool = createConstructionTool();
    assert.equal(tool.start(method), true);
    assert.equal(tool.state.complete, false, method);
    assert.equal(tool.toFeature('f2'), null, `${method} has no feature before its references`);
    assert.ok(tool.state.prompt, `${method} tells the user what to pick`);
    SAMPLES[method].forEach(([kind, ref]) => assert.equal(tool.pick(kind, ref), true, `${method} accepts ${kind}`));
    assert.equal(tool.state.complete, true, method);
    const feature = tool.toFeature('f2');
    assert.equal(feature.type, 'plane');
    assert.equal(feature.method, method);
    const value = METHOD_SPECS[method].value;
    if (value) assert.equal(feature[value.key], value.initial, `${method} starts at its default ${value.key}`);
    assert.doesNotThrow(() => validateFeature(feature), method);
    assert.doesNotThrow(() => resolveFeatures([method === 'tangent' ? cyl : box, feature]), method);
  }
});

test('picks of the wrong kind or shape are refused and change nothing', () => {
  const tool = createConstructionTool();
  tool.start('offset');
  assert.equal(tool.pick('line', { axis: 'x' }), false, 'offset wants a plane');
  assert.equal(tool.pick('plane', { origin: 'AB' }), false, 'unknown origin plane');
  assert.equal(tool.pick('plane', { face: { feature: 'f1' } }), false, 'malformed face');
  assert.equal(tool.pick('plane', null), false);
  assert.equal(tool.state.complete, false);
  assert.equal(tool.state.refs.support, undefined);
});

test('references can arrive in any order, and an optional reference can be added or cleared', () => {
  const tool = createConstructionTool();
  tool.start('angle');
  assert.equal(tool.wants(), 'line');
  assert.deepEqual(tool.wantsAny().sort(), ['line', 'plane']);
  assert.equal(tool.pick('plane', { origin: 'XY' }), true, 'the reference plane may come first');
  assert.equal(tool.state.complete, false);
  assert.equal(tool.wants(), 'line');
  assert.equal(tool.pick('line', { axis: 'x' }), true);
  assert.equal(tool.state.complete, true);
  assert.deepEqual(tool.toFeature('f9'), { id: 'f9', type: 'plane', method: 'angle', axis: { axis: 'x' }, support: { origin: 'XY' }, angle: 45 });
  assert.equal(tool.clear(1), true);
  assert.equal(tool.toFeature('f9').support, undefined, 'the optional reference is gone');
  assert.equal(tool.state.complete, true);
  assert.equal(tool.clear(0), true);
  assert.equal(tool.toFeature('f9'), null, 'a required reference cleared: no feature');
  assert.equal(tool.wants(), 'line', 'and it is the one asked for again');
});

test('a replaced reference keeps the others; setActive chooses which slot a pick fills', () => {
  const tool = createConstructionTool();
  tool.start('midplane');
  tool.pick('plane', { origin: 'XY' });
  tool.pick('plane', { origin: 'XZ' });
  assert.deepEqual(tool.toFeature('f2'), { id: 'f2', type: 'plane', method: 'midplane', a: { origin: 'XY' }, b: { origin: 'XZ' } });
  tool.setActive(0);
  tool.pick('plane', { origin: 'YZ' });
  assert.deepEqual(tool.toFeature('f2'), { id: 'f2', type: 'plane', method: 'midplane', a: { origin: 'YZ' }, b: { origin: 'XZ' } });
  assert.equal(tool.setActive(7), false);
});

test('the value is typed text; a half-typed number is a NaN feature, not a crash', () => {
  const tool = createConstructionTool();
  tool.start('offset');
  tool.pick('plane', { origin: 'XY' });
  tool.setValue('-12.5');
  assert.equal(tool.toFeature('f2').distance, -12.5);
  tool.setValue('0');
  assert.equal(tool.toFeature('f2').distance, 0);
  tool.setValue('');
  assert.equal(Number.isNaN(tool.toFeature('f2').distance), true);
  assert.throws(() => validateFeature(tool.toFeature('f2')), /distance/i);
  const midplane = createConstructionTool();
  midplane.start('midplane');
  assert.equal(midplane.state.valueSpec, null, 'methods without a number show no value field');
});

test('re-editing loads the references and number, keeps the method and the id', () => {
  const tool = createConstructionTool();
  const feature = { id: 'f4', type: 'plane', method: 'path', path: edgeRef('-y', '-z'), position: 25 };
  assert.equal(tool.load(feature, 3), true);
  assert.equal(tool.state.method, 'path');
  assert.equal(tool.state.index, 3);
  assert.equal(tool.state.value, '25');
  assert.equal(tool.state.complete, true);
  assert.equal(tool.setMethod('offset'), false, 'an existing plane keeps its type');
  assert.deepEqual(tool.toFeature(), feature);
  tool.start('offset');
  assert.equal(tool.state.index, null);
  assert.equal(tool.setMethod('angle'), true, 'a new plane may change type before it is made');
  assert.equal(tool.state.method, 'angle');
  assert.deepEqual(tool.state.refs, {});
  assert.equal(tool.start('nonsense'), false);
});

test('three points fill in order and feature.points keeps that order', () => {
  const tool = createConstructionTool();
  tool.start('threePoints');
  const points = [{ point: 'origin' }, { xyz: [10, 0, 0] }, { xyz: [0, 5, 0] }];
  points.forEach((point, index) => {
    assert.equal(tool.toFeature('f1'), null);
    assert.equal(tool.state.active, index);
    assert.equal(tool.pick('point', point), true);
  });
  assert.deepEqual(tool.toFeature('f1').points, points);
  assert.equal(tool.pick('point', { xyz: [1, 1, 1] }), true, 'a fourth pick replaces the first slot');
});
