import assert from 'node:assert/strict';
import { previewVolume, startToEdit } from './box-tool-browser.js';

// Display styles by the canvas control, the palette and Alt+Z, on a real body. Leaves the box in place and Shaded on.
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const style = (page) => page.locator('#viewport canvas').getAttribute('data-display-style');
const checked = (page) => page.evaluate(() => [...document.querySelectorAll('#display-style-menu [data-display-style]')].filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.dataset.displayStyle));
const picture = async (page, shots, name) => { await frames(page); const buffer = await page.locator('#viewport canvas').screenshot(shots ? { path: `${shots}-${name}.png` } : {}); return buffer; };

export async function exerciseDisplayStyles(page, { shots = null, reload } = {}) {
  // A box to look at.
  await startToEdit(page, { a: [0, 0], b: [30, 20] });
  await previewVolume(page, 30 * 20 * 25);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === 1; });
  await page.mouse.move(400, 700);
  assert.equal(await style(page), 'shaded');
  assert.deepEqual(await checked(page), ['shaded']);
  const pictures = { shaded: await picture(page, shots, 'shaded') };

  // The canvas control lists the styles; each one redraws the body differently.
  for (const id of ['xray', 'ceramic', 'dark', 'hidden']) {
    await page.locator('#display-style-button').click();
    assert.equal(await page.locator('#display-style-menu').isVisible(), true);
    await page.locator(`#display-style-menu [data-display-style="${id}"]`).click();
    assert.equal(await page.locator('#display-style-menu').isVisible(), false, 'choosing closes the menu');
    assert.equal(await style(page), id);
    assert.deepEqual(await checked(page), [id]);
    assert.equal(await page.locator('#display-style-button').getAttribute('data-style'), id);
    assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.display-style')), id);
    await page.mouse.move(400, 700);
    pictures[id] = await picture(page, shots, id);
  }
  const names = Object.keys(pictures);
  for (let i = 0; i < names.length; i += 1) for (let j = i + 1; j < names.length; j += 1) assert.equal(pictures[names[i]].equals(pictures[names[j]]), false, `${names[i]} and ${names[j]} look different`);
  // The model itself is untouched.
  assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-features')).length, 1);
  assert.equal(await page.locator('#status').getAttribute('data-volume'), String(30 * 20 * 25));

  // Esc closes the menu without changing the style; a click elsewhere does too.
  await page.locator('#display-style-button').click();
  await page.locator('#display-style-menu [data-display-style="shaded"]').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#display-style-menu').isVisible(), false);
  assert.equal(await style(page), 'hidden');
  await page.locator('#display-style-button').click();
  await page.mouse.click(400, 700);
  assert.equal(await page.locator('#display-style-menu').isVisible(), false);

  // The palette lists the styles; Alt+Z flips X-Ray and comes back to the style before it.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('dark gloss');
  assert.equal(await page.locator('#command-palette-list [role="option"] .cp-label').first().textContent(), 'Dark Gloss');
  await page.keyboard.press('Enter');
  assert.equal(await style(page), 'dark');
  await page.keyboard.press('Alt+z');
  assert.equal(await style(page), 'xray');
  await page.keyboard.press('Alt+z');
  assert.equal(await style(page), 'dark', 'back to the style before X-Ray');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('x-ray');
  const row = page.locator('#command-palette-list [role="option"]').first();
  assert.equal(await row.locator('.cp-label').textContent(), 'X-Ray');
  assert.equal(await row.locator('kbd').textContent(), 'Alt+Z', 'its key is shown');
  await page.keyboard.press('Escape');

  // The style comes back after a reload (the session-only model does not).
  await reload();
  assert.equal(await style(page), 'dark');
  assert.deepEqual(await checked(page), ['dark']);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('shaded');
  await page.keyboard.press('Enter');
  assert.equal(await style(page), 'shaded');
  assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.display-style')), null);
}
