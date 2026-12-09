import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measurementModel, rowTexts } from '../src/inspect.js';

const body = { type: 'body', body: 'f1' };
const detail = { kind: 'body', id: 'f1', volume: 15000, area: 2900, centroid: [15, 10, 12.5], faces: 6 };

test('Inspect shows a body mass from its physical material, and says why not when there is none', () => {
  const without = rowTexts(measurementModel([body], { details: [detail] }));
  assert.equal(without['s1.mass'], 'Not available: no material density is assigned', 'unchanged without a material source');
  const mass = (entity, d) => ({ text: `${(d.volume * 2.7 / 1000).toFixed(3)} g`, density: '2.7 g/cm³ · Aluminum 6061' });
  const withMass = rowTexts(measurementModel([body], { details: [detail] }, undefined, { mass }));
  assert.equal(withMass['s1.mass'], '40.500 g');
  assert.equal(withMass['s1.density'], '2.7 g/cm³ · Aluminum 6061');
  const refused = rowTexts(measurementModel([body], { details: [detail] }, undefined, { mass: () => ({ problem: 'Not available: Body1 has no physical material' }) }));
  assert.equal(refused['s1.mass'], 'Not available: Body1 has no physical material');
  const component = { type: 'component', component: 'component-1', bodies: ['f1', 'f2'], name: 'Frame' };
  const total = rowTexts(measurementModel([component], { details: [{ kind: 'component', volume: 20000, area: 1, centroid: [0, 0, 0], bodies: ['f1', 'f2'], faces: 12 }] }, undefined, { mass: () => ({ text: '52.900 g', density: 'Several materials' }) }));
  assert.equal(total['s1.mass'], '52.900 g');
});
