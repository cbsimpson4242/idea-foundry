import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';
import { exactlyOne, nowhere } from './message-places.js';
import { armFileChooser } from './file-chooser.js';

// Where a refused sketch command says why (docs/MESSAGES.md): in its own panel line only, with one live region, whatever order the
// panels are drawn in. The placement is decided from the state (src/messages.js routeMessages, message-routing.js panelLineText), so a
// refusal that the sketch panel draws after the messages are placed must not reach the canvas notice as well.
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
async function click(page, p) {
  const q = (await createProjector(page))(planePoint('XY', ...p));
  await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Alt');
}

export async function exerciseSketchMessages(page) {
  // ---- A profile Extrude whose taper makes the side faces meet: the Extrude panel's line says so, nothing else.
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await click(page, [0, 0]); await click(page, [10, 10]);
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
  await click(page, [5, 5]);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill('10'); await ready(page);
  await page.locator('#extrude-panel').getByLabel('Taper angle', { exact: true }).fill('-40');
  await page.locator('#extrude-panel').getByLabel('Taper angle', { exact: true }).press('Tab');
  const taper = /taper/i;
  await page.waitForFunction(() => /taper/i.test(document.querySelector('#extrude-error')?.textContent ?? ''), null, { timeout: 60000 });
  assert.equal(await exactlyOne(page, taper, 'a refused profile Extrude preview'), 'extrude-error');
  // Still one place after the panel redraws (a typed value elsewhere, the preview settling).
  await page.waitForTimeout(500);
  assert.equal(await exactlyOne(page, taper, 'a refused profile Extrude preview, redrawn'), 'extrude-error');
  await page.keyboard.press('Escape'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  await nowhere(page, taper, { timeout: 10000 });

  // ---- Finish Sketch refused: a sketch whose projection link names a construction axis that is not in the model. The engine
  // refuses the edited sketch; the sketch panel's line says why, and the canvas notice does not repeat it.
  const directory = await mkdtemp(join(tmpdir(), 'foundry-sketch-messages-'));
  try {
    const path = join(directory, 'broken-link.foundry.json');
    await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 5, name: 'Broken link', document: { features: [
      { id: 'f1', type: 'sketch', placement: { origin: 'XY' }, next: 10,
        points: [{ id: 'p1', u: 0, v: 0 }, { id: 'p2', u: 20, v: 0 }, { id: 'p3', u: 20, v: 10 }],
        entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false }],
        constraints: [], projections: [{ id: 'j1', source: { kind: 'construction', construction: 'gone' } }] },
    ] } }));
    // The file input, not the File System Access picker (which a headless page cannot answer).
    await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    await armFileChooser(page);
    const chooser = page.waitForEvent('filechooser');
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#file-menu-button').click();
    await page.locator('#file-open').click();
    await (await chooser).setFiles(path);
    await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates || '[]')[0]?.status === 'error', null, { timeout: 60000 });
    await ready(page);
    const broken = /source gone no longer exists/;
    // The failed step is the canvas notice's while no command is open.
    assert.equal(await exactlyOne(page, broken, 'a failed sketch step'), 'canvas-notice');
    await page.locator('.timeline-feature').first().dblclick();
    await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
    // While the sketch is open, the failed step is not repeated on the canvas.
    await nowhere(page, broken, { timeout: 10000 });
    await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
    await page.waitForFunction(() => /source gone no longer exists/.test(document.querySelector('#sketch-error')?.textContent ?? ''), null, { timeout: 60000 });
    assert.equal(await exactlyOne(page, broken, 'a refused Finish Sketch'), 'sketch-error');
    await page.waitForTimeout(500);
    assert.equal(await exactlyOne(page, broken, 'a refused Finish Sketch, redrawn'), 'sketch-error');
    assert.equal(await page.locator('#sketch-panel').getAttribute('data-phase'), 'draw', 'a refused Finish keeps the sketch open');
    await page.locator('#sketch-cancel').click();
    if (await page.locator('#sketch-discard-ok').isVisible()) await page.locator('#sketch-discard-ok').click();
    await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
    // Back to the failed step on the canvas, once.
    assert.equal(await exactlyOne(page, broken, 'the failed sketch step after Esc'), 'canvas-notice');
  } finally { await rm(directory, { recursive: true, force: true }); }
}
