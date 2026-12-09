import test from 'node:test';
import assert from 'node:assert/strict';
import { stackDefaults, stackFields, stackHardwareRefs, stackMembers, stackOfBody, stackOverlay, stackRequest, stackResultHtml, stackSummary, validateEngagementFactor, visibleStacks } from '../src/stack-panel.js';

const bolt = (id, diameter = 5) => ({ id, fastener: { kind: 'bolt', diameter, length: 20, headHeight: 5, minimumEngagement: 4 } });
const nut = (id) => ({ id, fastener: { kind: 'nut', diameter: 5 } });
const result = {
  stacks: [
    { bolt: 'f3', origin: [0, 0, 6], axis: [0, 0, 1], members: ['f1', 'f4'], status: 'ok', issues: [], unknown: [], engagement: [{ nut: 'f4', engagement: 4, grip: 6, protrusion: 2 }] },
    { bolt: 'f5', origin: [20, 0, 6], axis: [0, 0, 1], members: ['f1'], status: 'issues', unknown: [], engagement: [], issues: [{ kind: 'missingNut', message: 'No coaxial mating nut was found within the engagement detection distance.' }] },
  ],
  stackCount: 2, issueCount: 1, unclassifiedCount: 0, unpairedNuts: ['f9'], criteria: 'user-specified',
};
const names = (id) => 'Body ' + id;

test('the request passes the nominal-diameter multiplier through and never runs without a bolt', () => {
  const meshBodies = [bolt('f3', 5), bolt('f5', 8), nut('f4')];
  assert.deepEqual(stackRequest({ params: { engagementFactor: 1.5 }, meshBodies }), { op: 'fastenerStack', engagementDistance: 1.5 });
  assert.deepEqual(stackRequest({ params: { engagementFactor: 1 }, bodies: ['f3', 'f4'], meshBodies }), { op: 'fastenerStack', bodies: ['f3', 'f4'], engagementDistance: 1 });
  assert.throws(() => stackRequest({ params: stackDefaults(), meshBodies: [nut('f4')] }), /Insert a custom bolt/);
  assert.throws(() => stackRequest({ params: stackDefaults(), bodies: ['f4'], meshBodies }), /Insert a custom bolt/, 'a selection without a bolt is not an empty green result');
});

test('the engagement factor is explicit and bounded', () => {
  assert.equal(validateEngagementFactor('2.5'), 2.5);
  assert.throws(() => validateEngagementFactor(''), /Enter the engagement/);
  assert.throws(() => validateEngagementFactor('-1'), /0 to 100/);
  assert.throws(() => validateEngagementFactor('abc'), /0 to 100/);
});

test('retained stacks keep references to the original hardware only', () => {
  assert.deepEqual(stackHardwareRefs([bolt('f3'), nut('f4'), { id: 'f1' }]), [{ kind: 'fastener', id: 'f3', hardware: 'bolt' }, { kind: 'fastener', id: 'f4', hardware: 'nut' }]);
});

test('results list stacks, issues, unpaired nuts and honour issues-only', () => {
  const html = stackResultHtml(result, { names, bodies: [bolt('f3'), bolt('f5')] });
  assert.match(html, /2 stacks · 1 with issues · 0 unclassified/);
  assert.match(html, /Nuts with no bolt: Body f9/);
  assert.match(html, /data-status="issues"/);
  assert.match(html, /required 4 mm/);
  assert.match(html, /No coaxial mating nut/);
  const only = stackResultHtml(result, { names, issuesOnly: true, bodies: [] });
  assert.doesNotMatch(only, /data-stack="f3"/);
  assert.match(only, /data-stack="f5"/);
  assert.deepEqual(visibleStacks(result, { issuesOnly: true }).map((s) => s.bolt), ['f5']);
  assert.match(stackResultHtml({ ...result, stacks: [], stackCount: 0, issueCount: 0, unpairedNuts: [] }, { names, issuesOnly: true }), /No stack has issues/);
});

test('result selection and picking resolve members', () => {
  assert.deepEqual(stackMembers(result, 'f3'), ['f3', 'f1', 'f4']);
  assert.deepEqual(stackMembers(result, 'zz'), []);
  assert.equal(stackOfBody(result, 'f4'), 'f3');
  assert.equal(stackOfBody(result, 'f5'), 'f5');
  assert.equal(stackOfBody(result, 'nope'), null);
  assert.deepEqual(stackSummary(result).stacks, [{ bolt: 'f3', status: 'ok', issues: [], unknown: 0 }, { bolt: 'f5', status: 'issues', issues: ['missingNut'], unknown: 0 }]);
});

test('overlay axes run from under the head to the tip and are skipped for edited bodies', () => {
  const items = stackOverlay(result, [bolt('f3'), { id: 'f5' }]);
  assert.deepEqual(items, [{ id: 'f3', status: 'ok', points: [0, 0, 1, 0, 0, 26] }]);
});

test('fields explain a missing bolt and offer the advanced distance', () => {
  const html = stackFields({ params: stackDefaults(), refs: [] }, { bodies: [], names, boltCount: 0 });
  assert.match(html, /no custom bolt/);
  assert.match(html, /id="stack-factor"/);
  assert.match(stackFields({ params: { ...stackDefaults(), scope: 'selected' }, refs: [{ kind: 'body', id: 'f1' }] }, { bodies: ['f1', 'f2'], names, boltCount: 1 }), /data-body="f1" checked/);
});
