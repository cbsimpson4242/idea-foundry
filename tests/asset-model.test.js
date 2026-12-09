import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeAxis, fastenerDefaults, fastenerName, fastenerProblem, fastenerSpec, importedBodyKind, meshBounds, round6, stlFeature, summaryRows, toNumber, validateTarget } from '../src/asset-model.js';
import { validateAssetFeature } from '../src/asset-features.js';

test('blank numeric text is not zero', () => {
  assert.ok(Number.isNaN(toNumber('')));
  assert.ok(Number.isNaN(toNumber('  ')));
  assert.equal(toNumber('0'), 0);
  assert.equal(toNumber('-1.5'), -1.5);
});

test('a bolt needs explicit engagement and every dimension, then validates as the backend spec', () => {
  const texts = fastenerDefaults('bolt');
  assert.match(fastenerProblem('bolt', texts), /Minimum engagement/);
  texts.minimumEngagement = '4';
  assert.equal(fastenerProblem('bolt', texts), '');
  const { spec } = fastenerSpec('bolt', texts);
  assert.equal(spec.minimumProtrusion, undefined, 'optional protrusion stays absent when blank');
  assert.doesNotThrow(() => validateAssetFeature({ type: 'fastener', name: fastenerName(spec), spec }));
  texts.length = '';
  assert.match(fastenerProblem('bolt', texts), /Length under head/);
  texts.length = '10'; texts.threadLength = '12';
  assert.match(fastenerProblem('bolt', texts), /Thread length must fit/);
  texts.threadLength = '8'; texts.axis = ['0', '0', '0'];
  assert.match(fastenerProblem('bolt', texts), /nonzero axis/);
});

test('nuts and washers validate their own geometry rules', () => {
  assert.equal(fastenerProblem('nut', fastenerDefaults('nut')), '');
  assert.equal(fastenerProblem('washer', fastenerDefaults('washer')), '');
  const washer = fastenerDefaults('washer');
  washer.boreDiameter = '4';
  assert.match(fastenerProblem('washer', washer), /outside diameter|bore/i);
  assert.equal(fastenerName(fastenerSpec('nut', fastenerDefaults('nut')).spec), 'Custom Nut Ø5');
});

test('STL features carry the grouping angle and reject bad angles', () => {
  const parsed = { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2] };
  assert.equal(stlFeature(parsed, { name: 'part.stl', angle: 30 }).name, 'part');
  assert.throws(() => stlFeature(parsed, { name: 'x', angle: 200 }), /0 to 180/);
  assert.throws(() => stlFeature(parsed, { name: 'x', angle: NaN }), /0 to 180/);
  assert.deepEqual(meshBounds(parsed.vertices).size, [1, 1, 0]);
});

test('imported solid diagnostics keep surfaces honest', () => {
  const rows = new Map(summaryRows({ valid: true, topologyValid: true, solids: 0, faces: 3, edges: 8, freeEdges: 4, multipleEdges: 0, invalidFaces: [], invalidEdges: [], area: 100, volume: null,
    intersections: { checkedPairs: 3, issues: [], uncertain: [{}] } }));
  assert.match(rows.get('Free (boundary) edges'), /^4 · open surface boundary$/);
  assert.equal(rows.get('Unclassified overlaps'), '1');
  assert.equal(rows.has('Volume'), false);
  assert.deepEqual(summaryRows(null), []);
});

test('Validate needs exactly one imported BRep body', () => {
  const bodies = [{ id: 'a', source: { format: 'STEP' } }, { id: 'b' }, { id: 'm', kind: 'mesh', source: { format: 'STL' } }, { id: 's', kind: 'surface', source: {} }];
  assert.equal(validateTarget(['a'], bodies).ok, true);
  assert.equal(validateTarget(['s'], bodies).ok, true);
  assert.equal(validateTarget(['b'], bodies).ok, false);
  assert.equal(validateTarget(['m'], bodies).ok, false);
  assert.equal(validateTarget(['a', 's'], bodies).ok, false);
  assert.equal(importedBodyKind(bodies[3]), 'surface');
});

test('edge axes: a straight edge gives its direction, a circle its centre and normal', () => {
  assert.deepEqual(edgeAxis([0, 0, 0, 0, 0, 4]), { kind: 'line', origin: [0, 0, 0], axis: [0, 0, 1] });
  const points = [];
  for (let i = 0; i <= 24; i++) { const t = (i / 24) * Math.PI * 2; points.push(10 + 3 * Math.cos(t), 20 + 3 * Math.sin(t), 5); }
  const circle = edgeAxis(points);
  assert.equal(circle.kind, 'circle');
  assert.deepEqual(round6(circle.origin), [10, 20, 5]);
  assert.equal(Math.abs(round6(circle.axis)[2]), 1);
  assert.ok(Math.abs(circle.radius - 3) < 1e-6);
  assert.equal(edgeAxis([0, 0, 0]), null);
  assert.equal(edgeAxis([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]), null, 'collinear points have no circle');
});
