import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSelection, emptySelection, pickBody } from '../src/combine.js';

const bodies = ['a', 'b', 'c'];

test('preselection: selected bodies first, then the two-body default, otherwise nothing', () => {
  assert.deepEqual(defaultSelection(bodies, ['b', 'a']), { field: 'tools', target: 'b', tools: ['a'], notice: '' });
  assert.deepEqual(defaultSelection(bodies, ['c']), { field: 'tools', target: 'c', tools: [], notice: '' });
  assert.deepEqual(defaultSelection(bodies, ['b', 'b', 'zz', 'c']), { field: 'tools', target: 'b', tools: ['c'], notice: '' }, 'unknown and repeated ids are dropped');
  assert.deepEqual(defaultSelection(['x', 'y'], []), { field: 'tools', target: 'x', tools: ['y'], notice: '' });
  assert.deepEqual(defaultSelection(bodies, []), emptySelection());
  assert.deepEqual(defaultSelection(bodies, []).field, 'target');
  assert.deepEqual(defaultSelection(['only'], []), emptySelection());
});

test('picking fills the active field and keeps target and tools distinct', () => {
  let selection = emptySelection();
  selection = pickBody(selection, 'a');
  assert.deepEqual(selection, { field: 'tools', target: 'a', tools: [], notice: '' }, 'choosing the target moves on to the tools');
  selection = pickBody(selection, 'b');
  selection = pickBody(selection, 'c');
  assert.deepEqual(selection.tools, ['b', 'c']);
  selection = pickBody(selection, 'b');
  assert.deepEqual(selection.tools, ['c'], 'picking a tool again removes it');
  const refused = pickBody(selection, 'a');
  assert.deepEqual({ ...refused, notice: '' }, { ...selection, notice: '' });
  assert.match(refused.notice, /target cannot also be a tool/);
  assert.equal(pickBody(refused, 'b').notice, '', 'the notice goes away with the next pick');
  const switched = pickBody({ ...selection, field: 'target' }, 'c');
  assert.deepEqual(switched, { field: 'tools', target: 'c', tools: [], notice: '' }, 'a tool picked as target stops being a tool');
  assert.equal(pickBody({ ...selection, field: 'target' }, 'a').target, '', 'picking the target again clears it');
  assert.deepEqual(pickBody(selection, null), selection);
  assert.deepEqual(pickBody(selection, ''), selection);
});
