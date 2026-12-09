import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DISPLAY_STYLES, DISPLAY_STYLE_KEY, MATCAP_HIGHLIGHT, STYLE_LOOK, isDisplayStyle, isXrayKey, readDisplayStyle, toggleXray, writeDisplayStyle } from '../src/display-style.js';

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
};

test('every style has a look, and matcap stops run from the highlight to the rim', () => {
  assert.deepEqual(DISPLAY_STYLES.map((style) => style.id), ['shaded', 'xray', 'ceramic', 'dark', 'hidden']);
  for (const style of DISPLAY_STYLES) {
    const look = STYLE_LOOK[style.id];
    assert.ok(look, style.id);
    assert.equal(typeof look.edge, 'number');
    assert.equal(typeof look.edgesThrough, 'boolean');
    assert.ok(style.label && style.description);
    if (!look.matcap) continue;
    assert.equal(look.matcap[0][0], 0);
    assert.equal(look.matcap.at(-1)[0], 1);
    for (let i = 1; i < look.matcap.length; i += 1) assert.ok(look.matcap[i][0] > look.matcap[i - 1][0], 'stops ascend');
    for (const [, color] of look.matcap) assert.match(color, /^#[0-9a-f]{6}$/);
  }
  assert.equal(STYLE_LOOK.xray.edgesThrough, true, 'X-Ray shows edges through bodies');
  assert.ok(STYLE_LOOK.xray.opacity > 0 && STYLE_LOOK.xray.opacity < 0.5);
  assert.ok(MATCAP_HIGHLIGHT.x < 0.5 && MATCAP_HIGHLIGHT.y < 0.5, 'the highlight sits up and to the left');
  assert.equal(isDisplayStyle('xray'), true);
  assert.equal(isDisplayStyle('wireframe'), false);
});

test('the chosen style is remembered; Shaded and unknown values store nothing', () => {
  const storage = memoryStorage();
  assert.equal(readDisplayStyle(storage), 'shaded');
  writeDisplayStyle(storage, 'dark');
  assert.equal(storage.map.get(DISPLAY_STYLE_KEY), 'dark');
  assert.equal(readDisplayStyle(storage), 'dark');
  writeDisplayStyle(storage, 'shaded');
  assert.equal(storage.map.has(DISPLAY_STYLE_KEY), false);
  writeDisplayStyle(storage, 'xray');
  writeDisplayStyle(storage, 'nonsense');
  assert.equal(storage.map.has(DISPLAY_STYLE_KEY), false);
  assert.equal(readDisplayStyle(memoryStorage({ [DISPLAY_STYLE_KEY]: 'nonsense' })), 'shaded');
  assert.equal(readDisplayStyle(undefined), 'shaded');
  assert.equal(readDisplayStyle({ getItem() { throw new Error('denied'); } }), 'shaded');
});

test('Alt+Z flips X-Ray and returns to the style before it', () => {
  assert.equal(toggleXray('shaded'), 'xray');
  assert.equal(toggleXray('dark'), 'xray');
  assert.equal(toggleXray('xray', 'dark'), 'dark');
  assert.equal(toggleXray('xray'), 'shaded');
  assert.equal(toggleXray('xray', 'xray'), 'shaded');
  assert.equal(toggleXray('xray', 'nonsense'), 'shaded');
  const key = (over) => ({ code: 'KeyZ', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...over });
  assert.equal(isXrayKey(key({})), true);
  assert.equal(isXrayKey(key({ altKey: false })), false);
  assert.equal(isXrayKey(key({ ctrlKey: true })), false, 'Ctrl+Alt+Z is not it');
  assert.equal(isXrayKey(key({ shiftKey: true })), false);
});
