import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEYMAP_KEY, assignCombo, comboForCommand, comboOf, commandForCombo, createKeymap, isReservedCombo, readKeymap, unassignCommand } from '../src/keymap.js';

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
};
const key = (over) => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });

test('a keydown reads as modifier names plus the physical key', () => {
  assert.equal(comboOf(key({ key: 'e', code: 'KeyE' })), 'E');
  assert.equal(comboOf(key({ key: 'E', code: 'KeyE', shiftKey: true })), 'Shift+E');
  assert.equal(comboOf(key({ key: '@', code: 'Digit2', shiftKey: true })), 'Shift+2', 'the digit, not the shifted symbol');
  assert.equal(comboOf(key({ key: '3', code: 'Numpad3' })), 'Num3');
  assert.equal(comboOf(key({ key: 'F6', code: 'F6', ctrlKey: true, altKey: true })), 'Ctrl+Alt+F6');
  assert.equal(comboOf(key({ key: 'k', code: 'KeyK', metaKey: true })), 'Ctrl+K', 'Cmd counts as Ctrl');
  assert.equal(comboOf(key({ key: ' ', code: 'Space' })), 'Space');
  assert.equal(comboOf(key({ key: ';', code: 'Semicolon' })), ';');
  assert.equal(comboOf(key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })), '', 'a modifier alone is not a key');
  assert.equal(comboOf(key({ key: 'Control', code: 'ControlLeft', ctrlKey: true })), '');
});

test('keys with a fixed meaning cannot be reassigned', () => {
  for (const combo of ['Escape', 'Enter', 'Tab', 'Space', 'Backspace', 'Ctrl+K', 'Ctrl+Z', 'Ctrl+S', 'Ctrl+F1', 'Shift+Space', '']) assert.equal(isReservedCombo(combo), true, combo);
  for (const combo of ['E', 'Shift+E', 'Ctrl+Alt+3', 'F6', 'B', '1']) assert.equal(isReservedCombo(combo), false, combo);
});

test('one key per command and one command per key', () => {
  let { keymap, ok, displaced } = assignCombo({}, 'B', 'create-menu-box');
  assert.equal(ok, true);
  assert.equal(displaced, null);
  assert.deepEqual(keymap, { B: 'create-menu-box' });
  // A second key for the same command replaces the first.
  ({ keymap, displaced } = assignCombo(keymap, 'Shift+B', 'create-menu-box'));
  assert.deepEqual(keymap, { 'Shift+B': 'create-menu-box' });
  assert.equal(displaced, null);
  // A key that another command had moves to the new one.
  ({ keymap } = assignCombo(keymap, 'C', 'create-menu-cylinder'));
  ({ keymap, displaced } = assignCombo(keymap, 'Shift+B', 'create-menu-cylinder'));
  assert.deepEqual(keymap, { 'Shift+B': 'create-menu-cylinder' });
  assert.equal(displaced, 'create-menu-box');
  // The same assignment again displaces nothing.
  assert.equal(assignCombo(keymap, 'Shift+B', 'create-menu-cylinder').displaced, null);
  const refused = assignCombo(keymap, 'Enter', 'create-menu-box');
  assert.equal(refused.ok, false);
  assert.equal(refused.keymap, keymap);
  assert.equal(commandForCombo(keymap, 'Shift+B'), 'create-menu-cylinder');
  assert.equal(commandForCombo(keymap, 'toString'), null, 'inherited names are not keys');
  assert.equal(comboForCommand(keymap, 'create-menu-cylinder'), 'Shift+B');
  assert.equal(comboForCommand(keymap, 'create-menu-box'), '');
  assert.deepEqual(unassignCommand(keymap, 'create-menu-cylinder'), {});
});

test('the keymap is saved on every change and read back', () => {
  const storage = memoryStorage();
  const keymap = createKeymap(storage);
  assert.equal(keymap.size, 0);
  assert.equal(keymap.assign('B', 'create-menu-box').ok, true);
  assert.equal(keymap.assign('Escape', 'create-menu-box').ok, false);
  assert.equal(keymap.commandFor('B'), 'create-menu-box');
  assert.equal(keymap.comboFor('create-menu-box'), 'B');
  assert.deepEqual(JSON.parse(storage.map.get(KEYMAP_KEY)), { B: 'create-menu-box' });
  assert.deepEqual(createKeymap(storage).entries(), { B: 'create-menu-box' });
  assert.equal(keymap.unassign('create-menu-box'), 'B');
  assert.equal(keymap.unassign('create-menu-box'), '');
  assert.equal(storage.map.has(KEYMAP_KEY), false, 'an empty keymap leaves nothing stored');
});

test('a damaged or hostile stored keymap reads as empty or is filtered', () => {
  assert.deepEqual(readKeymap(memoryStorage({ [KEYMAP_KEY]: '{bad' })), {});
  assert.deepEqual(readKeymap(memoryStorage({ [KEYMAP_KEY]: '[1,2]' })), {});
  assert.deepEqual(readKeymap(memoryStorage({ [KEYMAP_KEY]: '{"B":"x","Enter":"y","C":5,"D":""}' })), { B: 'x' });
  assert.deepEqual(readKeymap(undefined), {});
  assert.doesNotThrow(() => createKeymap({ getItem: () => null, setItem() { throw new Error('full'); }, removeItem() {} }).assign('B', 'x'));
});
