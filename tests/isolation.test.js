// Temporary Isolate (src/isolation.js): it hides the other shown bodies from the picture only, never writes the document's
// visibility, ends by itself when nothing is left to isolate, and leaves exactly the document's visibility on exit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenByIsolation, isolatedAssembly, isolationPlan, isolationText, reconcileIsolation } from '../src/isolation.js';
import { applyComponentAction, assemblyOf, hiddenBodySet } from '../src/component-model.js';

const assembly = (hiddenBodies) => ({ ...assemblyOf({}), ...(hiddenBodies ? { hiddenBodies } : {}) });

test('Isolate hides only the bodies shown when it began, and never a body the document already hides', () => {
  const plan = isolationPlan({ targets: ['b', 'x'], shownIds: ['a', 'b', 'c'], historyId: 1 });
  assert.deepEqual(plan.isolation.isolated, ['b'], 'a body that is not shown is not isolated');
  assert.deepEqual(plan.isolation.others, ['a', 'c']);
  assert.ok(Object.isFrozen(plan.isolation));
  assert.match(isolationPlan({ targets: ['d'], shownIds: ['a', 'b'] }).error, /needs a shown body/, 'a hidden body cannot be isolated');
  assert.match(isolationPlan({ targets: ['a', 'b'], shownIds: ['a', 'b'] }).error, /nothing to hide/);
  assert.match(isolationPlan({ targets: [], shownIds: ['a'] }).error, /needs a shown body/);
  assert.equal(hiddenByIsolation(plan.isolation, 'a'), true);
  assert.equal(hiddenByIsolation(plan.isolation, 'b'), false);
  assert.equal(hiddenByIsolation(null, 'a'), false);
});

test('the drawn assembly adds the isolation to the document visibility and leaves the document assembly untouched', () => {
  const document = assembly(['h']);
  const { isolation } = isolationPlan({ targets: ['b'], shownIds: ['a', 'b', 'c'] });
  const drawn = isolatedAssembly(document, isolation);
  assert.deepEqual([...hiddenBodySet(drawn, ['a', 'b', 'c', 'h', 'n'])].sort(), ['a', 'c', 'h'], 'a body added later (n) stays shown');
  assert.deepEqual(document.hiddenBodies, ['h'], 'the document visibility is not written');
  assert.equal(isolatedAssembly(document, isolation), drawn, 'the same derived assembly for the same inputs');
  assert.equal(isolatedAssembly(document, null), document, 'no isolation: the document assembly itself');
  // Exit: the drawn assembly is the document's again, with exactly the bodies it hid before Isolate.
  assert.deepEqual([...hiddenBodySet(isolatedAssembly(document, null), ['a', 'b', 'c', 'h'])], ['h']);
});

test('an isolation ends by itself when its bodies are deleted or hidden, or another document is shown', () => {
  const { isolation } = isolationPlan({ targets: ['b', 'c'], shownIds: ['a', 'b', 'c'], historyId: 3 });
  assert.equal(reconcileIsolation(isolation, { historyId: 3, bodyIds: ['a', 'b', 'c'], shownIds: ['a', 'b', 'c'] }), 'keep');
  assert.equal(reconcileIsolation(isolation, { historyId: 3, bodyIds: ['a', 'c'], shownIds: ['a', 'c'] }), 'keep', 'one isolated body left');
  assert.match(reconcileIsolation(isolation, { historyId: 3, bodyIds: ['a'], shownIds: ['a'] }).end, /no longer exist/);
  assert.match(reconcileIsolation(isolation, { historyId: 3, bodyIds: ['a', 'b', 'c'], shownIds: ['a'] }).end, /are hidden/);
  assert.match(reconcileIsolation(isolation, { historyId: 4, bodyIds: ['a', 'b', 'c'], shownIds: ['a', 'b', 'c'] }).end, /another document/);
  assert.equal(reconcileIsolation(null, {}), 'keep');
});

test('Show All Bodies still clears the document visibility, which Isolate never wrote', () => {
  const document = assembly(['h']);
  const { isolation } = isolationPlan({ targets: ['b'], shownIds: ['a', 'b'] });
  const after = assemblyOf(applyComponentAction({ assembly: document }, { type: 'showAllBodies' }, ['a', 'b', 'h']));
  assert.equal(after.hiddenBodies, undefined);
  assert.deepEqual([...hiddenBodySet(isolatedAssembly(after, isolation), ['a', 'b', 'h'])], ['a'], 'Show All alone would leave Isolate in place: the UI ends it first');
});

test('the banner names what is isolated and how much is hidden', () => {
  const one = isolationPlan({ targets: ['b'], shownIds: ['a', 'b'] }).isolation;
  assert.equal(isolationText(one, { nameOf: (id) => `Body ${id}` }), 'Isolated: Body b · 1 other body hidden for now');
  const many = isolationPlan({ targets: ['a', 'b', 'c', 'd'], shownIds: ['a', 'b', 'c', 'd', 'e', 'f'] }).isolation;
  assert.equal(isolationText(many), 'Isolated: 4 bodies · 2 other bodies hidden for now');
  assert.equal(isolationText(null), '');
});
