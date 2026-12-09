import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RIBBON_HIDDEN_KEY, installRibbonToggle, isRibbonToggleKey, readRibbonHidden, writeRibbonHidden } from '../src/ribbon-toggle.js';

const memoryStorage = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
};
const fakeButton = () => {
  const attrs = new Map(); let click;
  return { attrs, title: '', setAttribute: (k, v) => attrs.set(k, v), addEventListener: (type, fn) => { if (type === 'click') click = fn; }, click: () => click() };
};
const fakeRoot = () => {
  const names = new Set();
  return { names, classList: { toggle: (name, on) => { if (on) names.add(name); else names.delete(name); } } };
};

test('the ribbon is shown unless the stored choice says hidden', () => {
  const storage = memoryStorage();
  assert.equal(readRibbonHidden(storage), false);
  writeRibbonHidden(storage, true);
  assert.equal(storage.map.get(RIBBON_HIDDEN_KEY), '1');
  assert.equal(readRibbonHidden(storage), true);
  writeRibbonHidden(storage, false);
  assert.equal(storage.map.has(RIBBON_HIDDEN_KEY), false);
});

test('a missing or failing store leaves the ribbon shown', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(readRibbonHidden(undefined), false);
  assert.equal(readRibbonHidden(broken), false);
  assert.doesNotThrow(() => writeRibbonHidden(broken, true));
  assert.doesNotThrow(() => writeRibbonHidden(undefined, true));
});

test('only Ctrl+F1 or Cmd+F1 toggles the ribbon', () => {
  const key = (over) => ({ key: 'F1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
  assert.equal(isRibbonToggleKey(key({ ctrlKey: true })), true);
  assert.equal(isRibbonToggleKey(key({ metaKey: true })), true);
  assert.equal(isRibbonToggleKey(key({})), false);
  assert.equal(isRibbonToggleKey(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isRibbonToggleKey(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isRibbonToggleKey(key({ ctrlKey: true, key: 'F2' })), false);
});

test('the toggle mirrors its state on the root, the button and the store', () => {
  const storage = memoryStorage(), root = fakeRoot(), button = fakeButton(), changes = [];
  const toggle = installRibbonToggle({ root, button, storage, onChange: (hidden) => changes.push(hidden) });
  assert.equal(toggle.hidden, false);
  assert.equal(root.names.has('ribbon-hidden'), false);
  assert.equal(button.attrs.get('aria-pressed'), 'true');
  assert.match(button.title, /^Hide the ribbon/);

  button.click();
  assert.equal(toggle.hidden, true);
  assert.equal(root.names.has('ribbon-hidden'), true);
  assert.equal(button.attrs.get('aria-pressed'), 'false');
  assert.equal(button.attrs.get('aria-label'), 'Show the ribbon');
  assert.equal(readRibbonHidden(storage), true);

  toggle.set(true); // no change: no second notification
  toggle.toggle();
  assert.equal(toggle.hidden, false);
  assert.equal(readRibbonHidden(storage), false);
  assert.deepEqual(changes, [true, false]);
});

test('a stored hidden choice is restored at start-up', () => {
  const storage = memoryStorage(), root = fakeRoot(), button = fakeButton();
  writeRibbonHidden(storage, true);
  const toggle = installRibbonToggle({ root, button, storage });
  assert.equal(toggle.hidden, true);
  assert.equal(root.names.has('ribbon-hidden'), true);
  assert.equal(button.attrs.get('aria-pressed'), 'false');
});
