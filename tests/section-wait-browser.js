// Section Analysis on a model whose rebuild is not instant (a synthetic project of 8 drilled blocks, 56 steps), the way it is
// used: open the project, start Section with nothing selected, choose a plane. The analysis worker takes the modeling engine's
// exact bodies (it never rebuilds the model), the panel says which step of three it is on while it waits, Cancel stops it, a
// picked flat face cuts where it says, a later Offset reuses the prepared model, a hidden body gets no cap, and OK keeps the
// section without starting the preparation again.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { serializeProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';

const BLOCKS = 8, HOLES = 6, SIZE = 20, PITCH = 30, RADIUS = 1.5;
// Block n (1-based) is step f(7n-6), and its body has that id; its holes are the six steps after it.
const blockId = (n) => `f${(n - 1) * (HOLES + 1) + 1}`;
export function drilledBlocks() {
  const features = [];
  for (let block = 0; block < BLOCKS; block++) {
    features.push({ id: blockId(block + 1), type: 'box', operation: 'new', placement: { origin: 'XY' }, u: block * PITCH, v: 0, length: SIZE, width: SIZE, height: SIZE });
    for (let hole = 0; hole < HOLES; hole++) {
      features.push({ id: `f${block * (HOLES + 1) + hole + 2}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: block * PITCH + 5 + (hole % 3) * 5, v: 7 + Math.floor(hole / 3) * 6, diameter: 2 * RADIUS, height: SIZE + 5 });
    }
  }
  return features;
}
// The cut area of one block at any height inside it.
const BLOCK_AREA = SIZE * SIZE - HOLES * Math.PI * RADIUS * RADIUS;

// Every worker, what is posted to it and which workers were stopped; the messages the panel shows, in order.
// While `window.__holdAnalysis` is set, the analysis worker's answers (not its progress) wait in `window.__held`: the calculation
// is then still running as far as the app can tell, however fast this machine cuts, so Cancel is pressed during it every time.
export function instrument() {
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  window.__workers = []; window.__posts = []; window.__messages = []; window.__terminated = []; window.__held = []; window.__holdAnalysis = false;
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) { super(url, options); window.__workers.push(options?.name ?? 'analysis'); this.__name = options?.name ?? 'analysis'; }
    postMessage(message, transfer) { window.__posts.push({ worker: this.__name, kind: message?.kind ?? 'evaluate', op: message?.request?.op, bodies: Array.isArray(message?.bodies) }); return super.postMessage(message, transfer); }
    terminate() { window.__terminated.push(this.__name); return super.terminate(); }
    get onmessage() { return super.onmessage; }
    set onmessage(handler) {
      super.onmessage = typeof handler !== 'function' ? handler : (event) => {
        const answer = event.data && event.data.id !== undefined && !event.data.progress && !event.data.type;
        if (this.__name === 'analysis' && answer && window.__holdAnalysis) window.__held.push(() => handler.call(this, event));
        else handler.call(this, event);
      };
    }
  };
  new MutationObserver(() => {
    const text = document.querySelector('#solid-analysis-message')?.textContent ?? '';
    if (text && text !== window.__messages.at(-1)) window.__messages.push(text);
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

const near = (actual, expected, tolerance = 1e-4) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const snapshot = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis || 'null'));
const open = async (page) => { await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click(); };
const done = (page) => page.waitForFunction(() => {
  const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
  return s && !s.busy && (s.error || (s.section && !document.querySelector('#solid-analysis-ok').disabled));
}, null, { timeout: 120000 });
const messages = async (page) => page.evaluate(() => { const all = window.__messages; window.__messages = []; return all; });
const posts = (page) => page.evaluate(() => window.__posts);
const analysisWorkers = (page) => page.evaluate(() => window.__workers.filter((name) => name === 'analysis').length);
const caps = (page) => page.locator('canvas').evaluate((c) => JSON.parse(c.dataset.analysis || '{}').caps ?? []);
const area = (faces) => faces.reduce((sum, face) => sum + face.area, 0);

export async function exerciseSectionWait(page, { file, shots, mode }) {
  await writeFile(file, serializeProject({ name: 'Drilled blocks', features: drilledBlocks() }));
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  const opened = Date.now();
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n && s.dataset.bodies === '8'; }, BLOCKS * (HOLES + 1), { timeout: 300000 });
  const buildMs = Date.now() - opened;
  await page.mouse.move(8, 8);

  // 1. Cancel while the first section is still being computed: the calculation is stopped (its worker with it), the panel
  // closes, nothing is drawn or kept. The cut of this model takes well under a second on a fast machine, less than the steps
  // below take, so its answer is held back until Cancel has been pressed (instrument): Cancel always meets a running calculation.
  await open(page);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sectionPicking === 'true');
  await page.evaluate(() => { window.__holdAnalysis = true; });
  await page.locator('#section-support').selectOption('origin:XY');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null')?.busy === true, null, { timeout: 10000 });
  assert.equal(await page.locator('#solid-analysis-cancel').textContent(), 'Cancel computation');
  const stoppedBefore = (await page.evaluate(() => window.__terminated)).filter((name) => name === 'analysis').length;
  await page.locator('#solid-analysis-cancel').click();
  assert.equal(await page.locator('#solid-analysis-panel').isVisible(), false);
  assert.equal((await page.evaluate(() => window.__terminated)).filter((name) => name === 'analysis').length, stoppedBefore + 1, 'Cancel stops the running calculation');
  // The stopped worker's answer, if it came, reaches the app now: it is ignored.
  await page.evaluate(() => { window.__holdAnalysis = false; for (const deliver of window.__held.splice(0)) deliver(); });
  await page.waitForTimeout(100);
  assert.deepEqual(await caps(page), [], 'a cancelled section draws nothing');
  assert.equal(await page.locator('.analysis-row').count(), 0, 'Cancel keeps nothing');
  assert.equal(await page.locator('#solid-analysis-panel').isVisible(), false, 'a late answer does not reopen the panel');
  await messages(page);

  // 2. Start again with nothing selected: opening the panel already starts the analysis engine and hands the model over.
  const workersBefore = await analysisWorkers(page), handoversBefore = (await posts(page)).filter((p) => p.kind === 'exact-bodies').length;
  await open(page);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sectionPicking === 'true');
  await page.waitForFunction((n) => window.__workers.filter((name) => name === 'analysis').length > n, workersBefore, { timeout: 10000 });
  await page.waitForFunction((n) => window.__posts.filter((p) => p.kind === 'exact-bodies').length > n, handoversBefore, { timeout: 10000 });
  // Choose the XY plane at once and watch what the panel says while it waits.
  const chosen = Date.now();
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-offset').fill('10'); await page.locator('#section-offset').blur();
  await done(page);
  const firstMs = Date.now() - chosen;
  let s = await snapshot(page);
  assert.equal(s.error, '', 'the section is computed');
  assert.equal(s.section.length, BLOCKS, 'every block is cut');
  near(area(s.section), BLOCKS * BLOCK_AREA);
  let said = await messages(page);
  assert.ok(said.length >= 1 && said.every((text) => /^Step [123] of 3 · |^Finishing an earlier calculation first…$/.test(text)), 'the panel says which step it is on: ' + JSON.stringify(said));
  assert.ok(!said.some((text) => /Preparing exact geometry/.test(text)), 'not one fixed sentence');
  assert.ok(!said.some((text) => /Rebuilding the model/.test(text)), 'the modeling engine\'s exact bodies are used; nothing is rebuilt: ' + JSON.stringify(said));
  assert.ok(said.some((text) => /^Step 3 of 3 · Cutting bodies/.test(text)), 'the cut reports its progress: ' + JSON.stringify(said));
  let sent = await posts(page);
  assert.ok(sent.some((p) => p.worker === 'analysis' && p.bodies), 'the exact bodies were handed to the analysis worker');
  assert.equal(await page.locator('#solid-analysis-message').textContent(), '', 'nothing is waited for once the section is shown');
  const drawn = await caps(page);
  assert.equal(drawn.length, BLOCKS, 'the caps are drawn');
  await page.screenshot({ path: `${shots}/${mode}-section-wait-xy.png` });

  // 3. A picked flat face: the top of a block, offset 5 mm into the block. Flip first keeps the upper half, so that face is drawn
  // (a clipped-away face cannot be picked).
  await page.locator('#section-flip').check(); await done(page);
  await page.locator('.viewcube-face[data-face=Top] [data-key="0,0,1"]').click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.projection === 'orthographic'); await page.waitForTimeout(450);
  await page.locator('#section-pick').click();
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sectionPicking === 'true');
  // In the Top view every flat face a pointer finds is the top of a block (hole walls are not flat): take the first one found.
  const frame = await page.locator('canvas').boundingBox();
  let top = null;
  for (let row = 0; row < 9 && !top; row++) for (let column = 0; column < 15 && !top; column++) {
    const x = frame.x + frame.width * (0.2 + 0.04 * column), y = frame.y + frame.height * (0.3 + 0.05 * row);
    await page.mouse.move(x, y, { steps: 2 }); await page.waitForTimeout(40);
    const hover = (await snapshot(page)).hover ?? '';
    if (hover.startsWith('face:')) top = { x, y, body: hover.slice(5).split('|')[0] };
  }
  assert.ok(top, 'a block\'s top face is under the pointer somewhere');
  await page.mouse.click(top.x, top.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis).refs[0]?.kind === 'face');
  await page.locator('#section-offset').fill('-5'); await page.locator('#section-offset').blur();
  const offsetAt = Date.now();
  await done(page);
  const offsetMs = Date.now() - offsetAt;
  s = await snapshot(page);
  assert.equal(s.error, ''); assert.equal(s.refs[0].body, top.body); near(s.refs[0].pivot[2], SIZE, 1e-6);
  assert.equal(s.section.length, BLOCKS); near(area(s.section), BLOCKS * BLOCK_AREA);
  const z = await page.locator('canvas').evaluate((c) => JSON.parse(c.dataset.analysis).planes);
  assert.equal(z.length, 1);
  near(Math.abs(z[0].normal[2]), 1); near(z[0].origin[2], SIZE - 5, 1e-6);
  said = await messages(page);
  assert.ok(said.length && said.every((text) => /^Step 3 of 3 · |^Finishing an earlier calculation first…$/.test(text)), 'a later offset does not prepare the model again: ' + JSON.stringify(said));
  await page.screenshot({ path: `${shots}/${mode}-section-wait-face.png` });

  // 4. A hidden body gets no cap; showing it again brings it back.
  const third = blockId(3);
  await page.locator(`.body-row[data-body="${third}"] .eye-button`).click();
  await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy && s.section?.length === 7; }, null, { timeout: 60000 });
  s = await snapshot(page);
  assert.ok(!s.section.some((face) => face.body === third), 'the hidden block is not cut');
  near(area(s.section), (BLOCKS - 1) * BLOCK_AREA);
  await page.locator(`.body-row[data-body="${third}"] .eye-button`).click();
  await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy && s.section?.length === 8; }, null, { timeout: 60000 });

  // 5. Flip and Angle reuse the prepared model too.
  await messages(page);
  await page.locator('#section-flip').uncheck(); await done(page);
  await page.locator('#section-tilt0').fill('10'); await page.locator('#section-tilt0').blur(); await done(page);
  said = await messages(page);
  assert.ok(said.length && said.every((text) => !/^Step [12] of 3/.test(text)), 'no preparation for Flip or Angle: ' + JSON.stringify(said));
  await page.locator('#section-tilt0').fill('0'); await page.locator('#section-tilt0').blur(); await done(page);
  await page.locator('#section-flip').check(); await done(page);

  // 6. OK keeps the section; the same analysis worker (and its prepared model) draws it.
  const workers = await analysisWorkers(page);
  await page.locator('#solid-analysis-ok').click();
  assert.equal(await page.locator('#solid-analysis-panel').isVisible(), false);
  assert.equal(await page.locator('.analysis-row').count(), 1);
  await page.waitForFunction((n) => (JSON.parse(document.querySelector('canvas').dataset.analysis || '{}').caps ?? []).length === n, BLOCKS, { timeout: 60000 });
  assert.equal(await analysisWorkers(page), workers, 'OK does not start a new analysis engine');
  sent = await posts(page);
  assert.ok(!sent.slice(-3).some((p) => p.worker === 'analysis' && p.bodies), 'nor hand the model over again');
  // Hiding the kept section restores the whole model.
  await page.locator('.analysis-row .eye-button').first().click();
  await page.waitForFunction(() => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'); return !(a.caps ?? []).length && !(a.planes ?? []).length; }, null, { timeout: 30000 });
  await page.screenshot({ path: `${shots}/${mode}-section-wait-restored.png` });
  console.log(`TIMING ${mode}: model built in ${buildMs} ms; first section ${firstMs} ms after choosing a plane; Offset ${offsetMs} ms`);
}
