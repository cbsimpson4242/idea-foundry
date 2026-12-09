import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BROWSER_DEFAULT_WIDTH, BROWSER_MAX_WIDTH, BROWSER_MIN_WIDTH, BROWSER_NARROW_WIDTH, KEY_STEP, KEY_STEP_LARGE, MIN_VIEWPORT_WIDTH,
  browserWidthLimits, clampBrowserWidth, defaultBrowserWidth, folderClickShows, folderVisibility, handleKeyWidth, storedBrowserWidth,
} from '../src/browser-panel.js';

test('the default width follows the window, matching the narrow-window rule in style.css', () => {
  assert.equal(defaultBrowserWidth(1400), BROWSER_DEFAULT_WIDTH);
  assert.equal(defaultBrowserWidth(901), BROWSER_DEFAULT_WIDTH);
  assert.equal(defaultBrowserWidth(900), BROWSER_NARROW_WIDTH);
  assert.equal(defaultBrowserWidth(750), BROWSER_NARROW_WIDTH);
  assert.equal(defaultBrowserWidth(undefined), BROWSER_DEFAULT_WIDTH);
});

test('the limits keep the Browser usable and leave the model view its room', () => {
  assert.deepEqual(browserWidthLimits(1400), { min: BROWSER_MIN_WIDTH, max: BROWSER_MAX_WIDTH });
  assert.deepEqual(browserWidthLimits(800), { min: BROWSER_MIN_WIDTH, max: 800 - MIN_VIEWPORT_WIDTH });
  // Too narrow for both: the minimum wins.
  assert.deepEqual(browserWidthLimits(400), { min: BROWSER_MIN_WIDTH, max: BROWSER_MIN_WIDTH });
  assert.deepEqual(browserWidthLimits(NaN), { min: BROWSER_MIN_WIDTH, max: BROWSER_MAX_WIDTH });
});

test('a width is clamped into the limits and rounded', () => {
  assert.equal(clampBrowserWidth(300.4, 1400), 300);
  assert.equal(clampBrowserWidth(20, 1400), BROWSER_MIN_WIDTH);
  assert.equal(clampBrowserWidth(5000, 1400), BROWSER_MAX_WIDTH);
  assert.equal(clampBrowserWidth(600, 900), 900 - MIN_VIEWPORT_WIDTH);
  assert.equal(clampBrowserWidth(Infinity, 1400), BROWSER_MIN_WIDTH);
  assert.equal(clampBrowserWidth('300', 1400), BROWSER_MIN_WIDTH);
});

test('only a sensible remembered width is used', () => {
  assert.equal(storedBrowserWidth(320), 320);
  assert.equal(storedBrowserWidth(320.6), 321);
  assert.equal(storedBrowserWidth(BROWSER_MIN_WIDTH), BROWSER_MIN_WIDTH);
  assert.equal(storedBrowserWidth(BROWSER_MIN_WIDTH - 1), null);
  assert.equal(storedBrowserWidth(BROWSER_MAX_WIDTH + 1), null);
  assert.equal(storedBrowserWidth('320'), null);
  assert.equal(storedBrowserWidth(undefined), null);
  assert.equal(storedBrowserWidth(NaN), null);
});

test('keys on the handle step, jump to the limits and reset', () => {
  assert.equal(handleKeyWidth(206, { key: 'ArrowRight' }, 1400), 206 + KEY_STEP);
  assert.equal(handleKeyWidth(206, { key: 'ArrowLeft' }, 1400), 206 - KEY_STEP);
  assert.equal(handleKeyWidth(206, { key: 'ArrowRight', shiftKey: true }, 1400), 206 + KEY_STEP_LARGE);
  assert.equal(handleKeyWidth(BROWSER_MIN_WIDTH, { key: 'ArrowLeft' }, 1400), BROWSER_MIN_WIDTH);
  assert.equal(handleKeyWidth(BROWSER_MAX_WIDTH, { key: 'ArrowRight' }, 1400), BROWSER_MAX_WIDTH);
  assert.equal(handleKeyWidth(300, { key: 'Home' }, 1400), BROWSER_MIN_WIDTH);
  assert.equal(handleKeyWidth(300, { key: 'End' }, 1000), 1000 - MIN_VIEWPORT_WIDTH);
  assert.equal(handleKeyWidth(300, { key: 'Enter' }, 1400), 'reset');
  assert.equal(handleKeyWidth(300, { key: 'a' }, 1400), null);
  assert.equal(handleKeyWidth(300, {}, 1400), null);
});

test('a folder checkbox has three states', () => {
  assert.equal(folderVisibility(5, 0), 'shown');
  assert.equal(folderVisibility(5, 5), 'hidden');
  assert.equal(folderVisibility(5, 2), 'mixed');
  assert.equal(folderVisibility(1, 1), 'hidden');
  assert.equal(folderVisibility(0, 0), 'shown');
  // Counts out of range are read sensibly.
  assert.equal(folderVisibility(3, 7), 'hidden');
  assert.equal(folderVisibility(3, -1), 'shown');
});

test('a click shows everything unless everything is shown; from mixed it shows', () => {
  assert.equal(folderClickShows('shown'), false);
  assert.equal(folderClickShows('hidden'), true);
  assert.equal(folderClickShows('mixed'), true);
});
