import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PINS, RADIAL_PINS_KEY, clampCentre, createPins, isRadialKey, radialItems, readPins, ringRadius, slotAt, slotOffset } from '../src/radial-menu.js';

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('pins start from the defaults and are saved once changed', () => {
  const storage = memoryStorage();
  const pins = createPins(storage);
  assert.deepEqual(pins.list(), DEFAULT_PINS);
  assert.equal(pins.has('create-menu-box'), true);
  assert.deepEqual(pins.toggle('create-menu-box'), { pinned: false });
  assert.equal(pins.has('create-menu-box'), false);
  assert.deepEqual(pins.toggle('create-menu-torus'), { pinned: true });
  assert.equal(pins.list().at(-1), 'create-menu-torus');
  assert.deepEqual(createPins(storage).list(), pins.list(), 'read back as saved');
  // Unpinning everything stays empty: it does not fall back to the defaults.
  const empty = memoryStorage({ [RADIAL_PINS_KEY]: '[]' });
  assert.deepEqual(readPins(empty), []);
  assert.deepEqual(readPins(memoryStorage({ [RADIAL_PINS_KEY]: '{bad' })), DEFAULT_PINS);
  assert.deepEqual(readPins(memoryStorage({ [RADIAL_PINS_KEY]: '["a","a",3,""]' })), ['a']);
  assert.deepEqual(readPins(undefined), DEFAULT_PINS);
});

test('the ring shows the pinned commands offered now, newest eight when there are more', () => {
  const commands = ['a', 'b', 'c', 'd'].map((key) => ({ key, label: key }));
  assert.deepEqual(radialItems(commands, ['c', 'zz', 'a']).map((c) => c.key), ['c', 'a'], 'pin order; commands not offered here are left out');
  const many = Array.from({ length: 11 }, (_, i) => ({ key: `k${i}` }));
  assert.deepEqual(radialItems(many, many.map((c) => c.key)).map((c) => c.key), ['k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10']);
  assert.deepEqual(radialItems(commands, []), []);
});

test('slot 0 is straight up and the rest follow clockwise', () => {
  const top = slotOffset(0, 8, 100);
  near(top.x, 0); near(top.y, -100);
  const right = slotOffset(2, 8, 100);
  near(right.x, 100); near(right.y, 0);
  const bottom = slotOffset(4, 8, 100);
  near(bottom.x, 0); near(bottom.y, 100);
  const only = slotOffset(0, 1, 50);
  near(only.x, 0); near(only.y, -50);
});

test('the pointed-at slot comes from the angle to the centre, outside the dead zone', () => {
  assert.equal(slotAt(0, -80, 8, 30), 0);
  assert.equal(slotAt(80, 0, 8, 30), 2);
  assert.equal(slotAt(0, 80, 8, 30), 4);
  assert.equal(slotAt(-80, 0, 8, 30), 6);
  assert.equal(slotAt(60, -60, 8, 30), 1);
  assert.equal(slotAt(-5, -300, 8, 30), 0, 'any distance beyond the dead zone counts');
  assert.equal(slotAt(-20, -80, 8, 30), 0, 'just left of straight up is still the top slot');
  assert.equal(slotAt(10, 10, 8, 30), -1, 'inside the dead zone');
  assert.equal(slotAt(0, -80, 0, 30), -1, 'nothing to point at');
  assert.equal(slotAt(60, 60, 3, 30), 1);
  assert.equal(slotAt(-80, 20, 3, 30), 2);
});

test('the ring is kept inside the window', () => {
  assert.deepEqual(clampCentre(10, 10, 1000, 800, 160), { x: 160, y: 160 });
  assert.deepEqual(clampCentre(990, 790, 1000, 800, 160), { x: 840, y: 640 });
  assert.deepEqual(clampCentre(500, 400, 1000, 800, 160), { x: 500, y: 400 });
  assert.deepEqual(clampCentre(50, 50, 200, 200, 160), { x: 100, y: 100 }, 'a window smaller than the ring centres it');
});

test('only an unmodified ` opens the radial menu', () => {
  const key = (over) => ({ code: 'Backquote', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
  assert.equal(isRadialKey(key({})), true);
  assert.equal(isRadialKey(key({ shiftKey: true })), false);
  assert.equal(isRadialKey(key({ code: 'KeyQ' })), false);
});

test('fixed items (Repeat, OK, Cancel) take the first slots; the pins keep their eight places after them', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ key: `k${i + 1}` }));
  const fixed = [{ key: 'repeat-command' }, { key: 'command-ok' }, { key: 'command-cancel' }];
  assert.deepEqual(radialItems(many, many.map((c) => c.key), 8, fixed).map((c) => c.key), ['repeat-command', 'command-ok', 'command-cancel', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10'], 'the newest pins keep their places');
  assert.deepEqual(radialItems(many, ['k1', 'repeat-command'], 8, fixed.slice(0, 1)).map((c) => c.key), ['repeat-command', 'k1'], 'a pinned fixed item is not shown twice');
  assert.deepEqual(radialItems([], [], 8, fixed.slice(0, 1)).map((c) => c.key), ['repeat-command']);
});

test('the ring widens when it carries more than eight items', () => {
  assert.equal(ringRadius(8), 132);
  assert.equal(ringRadius(4), 132);
  assert.ok(ringRadius(9) > 132 && ringRadius(11) > ringRadius(9));
  // Neighbours stay about 96 px apart.
  assert.ok(2 * ringRadius(11) * Math.sin(Math.PI / 11) >= 95);
});
