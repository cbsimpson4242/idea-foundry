// The SOLID ribbon's More menu (ribbon-overflow.js): when it shows, which groups it lists and what each lists, and its keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupEntries, groupName, menuStep, offscreenGroups, ribbonOverflows } from '../src/ribbon-overflow.js';

test('the More button shows only when the groups do not fit', () => {
  assert.equal(ribbonOverflows({ scrollWidth: 1200, clientWidth: 1200 }), false);
  assert.equal(ribbonOverflows({ scrollWidth: 1200.6, clientWidth: 1200 }), false, 'sub-pixel layout is not overflow');
  assert.equal(ribbonOverflows({ scrollWidth: 1400, clientWidth: 900 }), true);
});

test('groups cut off at either end of the ribbon are off screen; groups not laid out are not listed', () => {
  const visible = { left: 120, right: 900 };
  const groups = [{ left: 80, right: 200 }, { left: 200, right: 500 }, { left: 500, right: 900.5 }, { left: 900, right: 990 }, { left: 990, right: 1100 }, { left: 0, right: 0 }];
  assert.deepEqual(offscreenGroups(groups, visible), [0, 3, 4]);
  assert.deepEqual(offscreenGroups(groups.slice(1, 3), visible), []);
});

test('a group lists its shown tools with their states, then its own menu', () => {
  const plan = groupEntries({
    name: groupName('INSPECT ▾'),
    tools: [{ label: 'Measure', title: 'Measure (I)', disabled: true, pressed: false }, { label: 'Hidden', hidden: true }, { label: '', title: 'Untitled tool' }],
    menu: { disabled: false },
  });
  assert.equal(plan.name, 'Inspect');
  assert.deepEqual(plan.items.map((item) => [item.kind, item.source, item.label, item.disabled, item.pressed]), [
    ['tool', 0, 'Measure', true, false], ['tool', 2, 'Untitled tool', false, null], ['menu', -1, 'Inspect menu', false, null],
  ]);
  assert.deepEqual(groupEntries({ name: 'Tools', tools: [], menu: null }).items, []);
  assert.equal(groupName(''), 'Tools');
  assert.equal(groupName('  SELECT  <span>▾</span>'.replace(/<[^>]+>/g, '')), 'Select');
});

test('menu keys: arrows wrap, Home and End go to the ends', () => {
  assert.equal(menuStep(-1, 4, 'ArrowDown'), 0);
  assert.equal(menuStep(-1, 4, 'ArrowUp'), 3);
  assert.equal(menuStep(3, 4, 'ArrowDown'), 0);
  assert.equal(menuStep(0, 4, 'ArrowUp'), 3);
  assert.equal(menuStep(2, 4, 'Home'), 0);
  assert.equal(menuStep(2, 4, 'End'), 3);
  assert.equal(menuStep(2, 4, 'x'), null);
  assert.equal(menuStep(0, 0, 'ArrowDown'), null);
});
