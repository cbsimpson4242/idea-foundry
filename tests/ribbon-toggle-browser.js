import assert from 'node:assert/strict';
import { originPlane } from './origin-pick.js';

// The optional ribbon and the near-black theme, by real clicks and keys. Leaves the ribbon shown.
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const layout = (page) => page.evaluate(() => {
  const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width }; };
  return {
    ribbon: box('#ribbon'), viewport: box('#viewport'), timeline: box('#timeline'), browser: box('#browser'),
    hiddenClass: document.body.classList.contains('ribbon-hidden'), pressed: document.querySelector('#ribbon-toggle').getAttribute('aria-pressed'),
    stored: localStorage.getItem('idea-foundry.ribbon-hidden'), innerHeight,
  };
});

export async function exerciseTheme(page) {
  const colors = await page.evaluate(() => {
    const bg = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
    const canvas = document.querySelector('#viewport canvas');
    return { viewport: bg('#viewport'), bar: bg('#app-bar'), ribbon: bg('#ribbon'), timeline: bg('#timeline'), hasCanvas: Boolean(canvas) };
  });
  assert.equal(colors.viewport, 'rgb(10, 10, 12)', 'the canvas backdrop is near black');
  const light = (rgb) => Math.max(...rgb.match(/\d+/g).slice(0, 3).map(Number));
  for (const name of ['bar', 'ribbon', 'timeline']) assert.ok(light(colors[name]) <= 48, `${name} is charcoal, not slate: ${colors[name]}`);
  assert.ok(colors.hasCanvas, 'the WebGL canvas is mounted');
}

export async function exerciseRibbonToggle(page, { reload }) {
  const shown = await layout(page);
  assert.equal(shown.hiddenClass, false);
  assert.equal(shown.pressed, 'true');
  assert.ok(shown.ribbon.height > 40, 'the ribbon starts visible');

  await page.locator('#ribbon-toggle').click();
  await frames(page);
  const hidden = await layout(page);
  assert.equal(hidden.hiddenClass, true);
  assert.equal(hidden.pressed, 'false');
  assert.equal(hidden.stored, '1');
  assert.equal(hidden.ribbon.height, 0, 'the ribbon takes no room');
  assert.ok(Math.abs(hidden.viewport.height - (shown.viewport.height + shown.ribbon.height)) <= 1, 'the viewport takes the freed room');
  assert.ok(hidden.timeline.height > 0 && Math.abs(hidden.timeline.bottom - hidden.innerHeight) <= 1, 'the timeline stays at the bottom');
  assert.equal(hidden.timeline.height, shown.timeline.height);
  assert.ok(hidden.browser.width > 0, 'the Browser stays');

  // The choice survives a reload.
  await reload();
  const restored = await layout(page);
  assert.equal(restored.hiddenClass, true, 'hidden after reload');
  assert.equal(restored.ribbon.height, 0);

  // Ctrl+F1 brings it back, with its menus working.
  await page.keyboard.press('Control+F1');
  await frames(page);
  const back = await layout(page);
  assert.equal(back.hiddenClass, false);
  assert.equal(back.stored, null);
  assert.ok(Math.abs(back.ribbon.height - shown.ribbon.height) <= 1);
  await page.locator('#create-menu-button').click();
  assert.equal(await page.locator('#create-menu').isVisible(), true);
  // Hiding the ribbon closes its open menu.
  await page.keyboard.press('Control+F1');
  await frames(page);
  assert.equal(await page.locator('#create-menu').isVisible(), false);
  assert.equal(await page.locator('#create-menu-button').getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('Control+F1');
  await frames(page);
}

export async function exerciseSketchWithoutRibbon(page) {
  // Finish and Cancel live in the ribbon; with it hidden the sketch palette offers its own.
  await page.locator('#create-sketch').click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  assert.equal(await page.locator('#sketch-panel-finish').isVisible(), false, 'no duplicate Finish while the ribbon shows');
  await page.keyboard.press('Control+F1');
  await frames(page);
  assert.equal(await page.locator('#sketch-finish').isVisible(), false);
  assert.equal(await page.locator('#sketch-panel-finish').isVisible(), true);
  assert.equal(await page.locator('#sketch-panel-cancel').isVisible(), true);
  await page.locator('#sketch-panel-cancel').click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+F1');
  await frames(page);
  assert.equal((await layout(page)).hiddenClass, false);
}
