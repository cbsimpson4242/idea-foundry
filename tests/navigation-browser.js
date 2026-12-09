import assert from 'node:assert/strict';
import { imagesSimilar } from './screenshot-assertions.js';

// Real Playwright mouse/keyboard input, except explicitly labelled lifecycle events.
export async function checkMouseNavigation(page, assertOverlayLayout, mode) {
  const canvas = page.locator('canvas');
  const marker = page.locator('.navigation-pivot');
  const rect = await canvas.boundingBox();
  // Press in empty canvas below the model so handles and the Box panel never take the gesture.
  const x = Math.round(rect.x + rect.width * 0.15);
  const y = Math.round(rect.y + rect.height * 0.86);
  // Let the compositor present DOM overlays and the WebGL frame together before pixel comparison.
  const image = async () => {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    return canvas.screenshot();
  };
  const leaders = () => page.locator('#dimension-leaders').innerHTML();
  const model = () => page.evaluate(() => ({
    timeline: document.querySelector('.timeline-feature').textContent,
    volume: document.querySelector('#status').dataset.volume,
    preview: document.querySelector('#status').dataset.previewVolume,
    fields: [...document.querySelectorAll('#box-panel input')].map((input) => input.value),
    undo: document.querySelector('#undo').disabled, redo: document.querySelector('#redo').disabled,
  }));
  const originalModel = await model();
  // Park the pointer in empty canvas afterwards: a hovered Fit button repaints and would defeat exact image comparison.
  const fit = async () => {
    await page.getByRole('button', { name: 'Fit view' }).click();
    // Modifier keys later in a gesture would make a still-focused Fit button draw a focus ring.
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(x, y);
  };
  const modifiers = async (keys, down) => {
    for (const key of keys) await page.keyboard[down ? 'down' : 'up'](key);
  };
  const drag = async (button, keys = [], dx = 65, dy = 25) => {
    await page.mouse.move(x, y);
    await modifiers(keys, true);
    await page.mouse.down({ button });
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up({ button });
    await modifiers([...keys].reverse(), false);
  };
  const markerCentre = async () => {
    const r = await marker.boundingBox();
    assert.ok(r, 'a real world-space pivot marker is visible during navigation');
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const closePoint = (actual, expected, message) => {
    assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 0.1, message);
  };

  await fit();
  const initial = await image();
  const pose = await canvas.getAttribute('data-camera');
  for (const [button, keys] of [['left', []], ['left', ['Shift']], ['right', []]]) {
    await drag(button, keys);
    if (button === 'right') {
      // A right press-move-release is the radial menu's gesture and never navigates. It points here at a command that is
      // unavailable while the Box is open, so the menu stays up; Esc dismisses the menu alone and leaves the Box as it was.
      assert.equal(await canvas.getAttribute('data-camera'), pose, 'right drag must not move the camera');
      // The menu's root is a zero-size anchor at the pointer, so its `hidden` flag is what says whether it is open.
      const radialOpen = () => page.locator('#radial-menu').evaluate((node) => !node.hidden);
      assert.equal(await radialOpen(), true, 'right drag opens the radial menu');
      await page.keyboard.press('Escape');
      assert.equal(await radialOpen(), false);
      await page.mouse.move(x, y);
    }
    assert.ok(imagesSimilar(await image(), initial), `${button} drag must not move the camera`);
    assert.equal(await marker.isVisible(), false);
  }

  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  const pivot = await markerCentre();
  closePoint(pivot, { x, y }, 'pan starts exactly at the clicked surface without a snap');
  await page.mouse.move(x + 55, y + 25, { steps: 8 });
  closePoint(await markerCentre(), { x: x + 55, y: y + 25 }, 'grabbed surface follows the pan cursor');
  await page.screenshot({ path: `.cache/${mode}-navigation-pan.png` });
  await page.mouse.up({ button: 'middle' });
  assert.equal(await marker.isVisible(), false);
  assert.ok(!(await image()).equals(initial), 'ordinary middle drag pans');
  await assertOverlayLayout();

  await fit();
  await page.mouse.move(x, y);
  await page.keyboard.down('Shift');
  await page.mouse.down({ button: 'middle' });
  const orbitPivot = await markerCentre();
  const anchors = await leaders();
  await page.mouse.move(x + 90, y + 30, { steps: 12 });
  closePoint(await markerCentre(), orbitPivot, 'off-centre orbit pivot stays fixed on screen');
  assert.notEqual(await leaders(), anchors, 'projected edges change during Shift middle orbit');
  await page.screenshot({ path: `.cache/${mode}-navigation-orbit.png` });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.up('Shift');
  assert.equal(await marker.isVisible(), false);
  assert.ok(!(await image()).equals(initial), 'Shift middle drag orbits');
  await assertOverlayLayout();

  await fit();
  await page.mouse.move(x, y);
  await modifiers(['Control', 'Shift'], true);
  await page.mouse.down({ button: 'middle' });
  const zoomPivot = await markerCentre();
  await page.mouse.move(x, y - 35, { steps: 8 });
  closePoint(await markerCentre(), zoomPivot, 'Ctrl Shift middle zoom keeps its press anchor fixed');
  await page.mouse.up({ button: 'middle' });
  await modifiers(['Shift', 'Control'], false);
  assert.ok(!(await image()).equals(initial), 'Ctrl Shift middle drag zooms');
  await assertOverlayLayout();

  await fit();
  await page.mouse.move(x, y);
  const beforeWheel = await leaders();
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((before) => document.querySelector('#dimension-leaders').innerHTML !== before, beforeWheel);
  const zoomed = await image();
  assert.ok(!zoomed.equals(initial), 'wheel zooms in');
  const beforeReverse = await leaders();
  await page.mouse.wheel(0, 100);
  await page.waitForFunction((before) => document.querySelector('#dimension-leaders').innerHTML !== before, beforeReverse);
  // A wheel gesture may still be presenting its last frame; poll briefly for the restored image.
  let restored = false;
  for (let attempt = 0; attempt < 20 && !restored; attempt++) {
    restored = imagesSimilar(await image(), initial);
    if (!restored) await page.waitForTimeout(100);
  }
  assert.ok(restored, 'reverse wheel restores the view');
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'wheel does not scroll the page');

  // Capture must keep a drag alive outside the canvas and end it on outside release.
  await fit();
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(10, 10, { steps: 8 });
  assert.equal(await page.evaluate(() => document.querySelector('canvas').hasPointerCapture(1)), true);
  await page.mouse.up({ button: 'middle' });
  const released = await leaders();
  await page.mouse.move(x, y);
  assert.equal(await leaders(), released, 'outside release cannot leave a stuck drag');
  assert.equal(await marker.isVisible(), false);

  for (const event of ['pointercancel', 'lostpointercapture', 'blur']) {
    await fit();
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(x + 15, y + 10);
    // Synthetic lifecycle injection, not a claimed real OS focus/cancellation event.
    await page.evaluate((name) => {
      if (name === 'blur') window.dispatchEvent(new Event('blur'));
      else document.querySelector('canvas').dispatchEvent(new PointerEvent(name, { pointerId: 1 }));
    }, event);
    const stopped = await leaders();
    await page.mouse.move(x + 45, y + 30);
    assert.equal(await leaders(), stopped, `${event} clears the gesture`);
    await page.mouse.up({ button: 'middle' });
    assert.equal(await marker.isVisible(), false);
    await drag('middle');
    assert.notEqual(await leaders(), stopped, `fresh pan works after ${event}`);
  }

  await fit();
  assert.ok(imagesSimilar(await image(), initial), 'Fit restores the original camera after every gesture');
  assert.deepEqual(await model(), originalModel, 'navigation does not mutate parameters, geometry, or history controls');
  console.log(`PASS ${mode}: real middle pan, Shift middle orbit/pivot, Ctrl Shift middle zoom, wheel/reverse, left/right isolation, outside capture/release; synthetic cancel/lost-capture/blur recovery; unchanged model/history`);
}
