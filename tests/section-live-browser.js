// Section Analysis follows the pointer (a synthetic project of 8 drilled blocks): a new plane is drawn, cut and filled in the
// frame after the change, before the exact caps come; a body whose exact cap could not be made is filled from the displayed
// mesh and named; dragging the offset handle lands on whole millimetres from a fractional start; a burst of changes runs one
// stale calculation at most and ends with exactly the last plane's caps and area; bodies the plane misses are not cut; OK while
// the exact cut is pending finishes it and keeps it; Cancel puts everything back.
//
// The analysis worker's answers can be held back (window.__hold) so what is drawn before the exact answer can be looked at.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { serializeProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';
import { drilledBlocks } from './section-wait-browser.js';

const BLOCKS = 8, HOLES = 6, SIZE = 20, RADIUS = 1.5;
const BLOCK_AREA = SIZE * SIZE - HOLES * Math.PI * RADIUS * RADIUS;
const blockId = (n) => `f${(n - 1) * (HOLES + 1) + 1}`;

// Every worker and what is posted to it; the analysis worker's answers, which a test may hold back; each pointer move over the
// section handles (when, and the offset it gave); every frame drawn (the viewport's test hook) and the planes it showed.
export function instrument() {
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  Object.assign(window, { __workers: [], __posts: [], __held: [], __hold: false, __answers: 0, __drawnFrames: [], __moves: [] });
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) { super(url, options); this.__name = options?.name ?? 'analysis'; window.__workers.push(this.__name); }
    postMessage(message, transfer) { window.__posts.push({ worker: this.__name, kind: message?.kind ?? 'evaluate', op: message?.request?.op, bodies: Array.isArray(message?.bodies) }); return super.postMessage(message, transfer); }
    set onmessage(handler) {
      this.__handler = handler;
      super.onmessage = handler && ((event) => {
        const answer = this.__name === 'analysis' && event.data && typeof event.data === 'object' && 'analysis' in event.data;
        if (answer && window.__inexact) window.__markInexact(event.data.analysis);
        if (answer && window.__hold) { window.__held.push(() => { window.__answers++; handler.call(this, event); }); return; }
        if (answer) window.__answers++;
        handler.call(this, event);
      });
    }
    get onmessage() { return this.__handler; }
  };
  // Makes the next section answers report one body (window.__inexact) as not capped exactly, as the analysis does for a body
  // that is not a sound solid: its caps and outlines are left out and it is listed in `inexact`.
  window.__markInexact = (value) => {
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
    if (value.caps?.faces && Array.isArray(value.inexact)) {
      const body = window.__inexact;
      if (!value.caps.faces.some((face) => face.body === body)) return;
      value.caps.faces = value.caps.faces.filter((face) => face.body !== body);
      value.outlines = value.outlines.filter((outline) => outline.body !== body);
      value.inexact.push({ body, planeIndex: 0, reason: 'part of its cut is missing', sound: false });
      return;
    }
    for (const item of Object.values(value)) window.__markInexact(item);
  };
  window.__release = () => { window.__hold = false; const held = window.__held; window.__held = []; for (const deliver of held) deliver(); };
  window.addEventListener('pointermove', (event) => {
    if (!event.target.closest?.('#section-handles')) return;
    const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
    window.__moves.push({ at: performance.now(), offset: s?.params.offset, text: document.querySelector('#section-offset')?.value });
  });
}

const near = (actual, expected, tolerance = 1e-4) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const snapshot = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis || 'null'));
const drawn = (page) => page.locator('canvas').evaluate((c) => JSON.parse(c.dataset.analysis || '{}'));
const area = (faces) => faces.reduce((sum, face) => sum + face.area, 0);
const analysisPosts = (page) => page.evaluate(() => window.__posts.filter((p) => p.worker === 'analysis' && p.kind === 'analysis').length);
const done = (page) => page.waitForFunction(() => {
  const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
  return s && !s.busy && (s.error || (s.section && !document.querySelector('#solid-analysis-ok').disabled));
}, null, { timeout: 120000 });
const open = async (page) => { await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click(); };
// Type a value into a field and commit it, in the page, then report what the viewport says one microtask turn later (the
// change's own work has run by then) and in the first frame drawn after it.
const commit = (page, selector, value) => page.evaluate(async ([selector, value]) => {
  const input = document.querySelector(selector), before = window.__drawnFrames.length, at = performance.now();
  input.value = value; input.dispatchEvent(new Event('change', { bubbles: true }));
  await Promise.resolve(); await Promise.resolve();
  const now = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}');
  await new Promise((resolve) => { const wait = () => (window.__drawnFrames.length > before ? resolve() : requestAnimationFrame(wait)); wait(); });
  const frame = window.__drawnFrames[before];
  return { now, frame: frame.planes, frameMs: frame.at - at };
}, [selector, value]);
// The share of the viewport painted in the section colour (magenta, set below), from a screenshot.
async function sectionPixels(page) {
  const png = (await page.locator('canvas').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 110 && pixels[i + 2] > 110 && pixels[i + 1] < 0.55 * Math.min(pixels[i], pixels[i + 2])) count++;
    return count / (pixels.length / 4);
  }, png);
}

export async function exerciseSectionLive(page, { file, shots, mode }) {
  await writeFile(file, serializeProject({ name: 'Drilled blocks', features: drilledBlocks() }));
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n && s.dataset.bodies === '8'; }, BLOCKS * (HOLES + 1), { timeout: 300000 });
  await page.mouse.move(8, 8);
  const workers = () => page.evaluate(() => window.__workers.filter((name) => name === 'analysis').length);

  // 1. A first section, exact; the section colour is made easy to count.
  await open(page);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sectionPicking === 'true');
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-color').evaluate((input) => { input.value = '#ff00ff'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.locator('#section-offset').fill('10'); await page.locator('#section-offset').blur();
  await done(page);
  let s = await snapshot(page);
  assert.equal(s.error, ''); assert.equal(s.section.length, BLOCKS); near(area(s.section), BLOCKS * BLOCK_AREA);
  assert.equal((await drawn(page)).provisional, false);
  await page.waitForTimeout(300);
  const exactPixels = await sectionPixels(page);
  // Every cap edge is outlined in a dark line (the six holes of each small cap too), so about a fifth of the caps' pixels are
  // outline rather than section colour.
  assert.ok(exactPixels > 0.004, 'the exact caps are drawn in the section colour: ' + exactPixels);
  const analysisWorkers = await workers();

  // 2. A new Offset is drawn at once, before the exact answer: the planes move in the same task, the next frame shows them,
  // the cut is filled on the GPU, and the area says it is updating rather than showing the old number.
  await page.evaluate(() => { window.__hold = true; });
  const quick = await commit(page, '#section-offset', '12.5');
  assert.equal(quick.now.planes.length, 1); near(quick.now.planes[0].origin[2], 12.5, 1e-9);
  assert.equal(quick.now.provisional, true, 'provisional until the exact caps arrive'); assert.deepEqual(quick.now.caps, []);
  assert.match(quick.frame, /^[^;]*,12\.5,[^;]* provisional$/, 'the next frame drawn shows the new plane: ' + quick.frame);
  s = await snapshot(page);
  assert.equal(s.pending, true); assert.equal(s.section, null, 'no exact area for a plane not yet computed');
  assert.equal(await page.locator('[data-section-area]').getAttribute('data-section-area'), 'updating');
  assert.match(await page.locator('#solid-analysis-results').textContent(), /updating…/);
  assert.equal(await page.locator('#solid-analysis-ok').isDisabled(), false, 'OK can be pressed while the exact cut is computed');
  await page.waitForTimeout(300);
  const provisionalPixels = await sectionPixels(page);
  await page.screenshot({ path: `${shots}/${mode}-section-live-provisional.png` });
  assert.ok(provisionalPixels > 0.6 * exactPixels && provisionalPixels < 1.6 * exactPixels, `the cut is filled while it is computed: ${provisionalPixels} vs ${exactPixels} exact`);
  await page.evaluate(() => window.__release());
  await done(page);
  s = await snapshot(page);
  assert.equal(s.pending, false); near(area(s.section), BLOCKS * BLOCK_AREA);
  let shown = await drawn(page);
  assert.equal(shown.provisional, false); near(shown.planes[0].origin[2], 12.5, 1e-9); near(area(shown.caps), BLOCKS * BLOCK_AREA);
  assert.equal(await page.locator('[data-section-area]').getAttribute('data-section-area'), 'exact');
  await page.screenshot({ path: `${shots}/${mode}-section-live-exact.png` });
  console.log(`TIMING ${mode}: the new plane was drawn ${quick.frameMs.toFixed(1)} ms after the change`);

  // 2b. A body whose exact cap fails its check (a body that is not a sound solid) is filled from the displayed mesh instead, on
  // the GPU like the provisional cut, beside the exact caps of the others: none of its cut goes missing, it is left out of the
  // area, and the panel and the status bar name it.
  await page.evaluate((body) => { window.__inexact = body; }, blockId(1));
  await page.locator('#section-offset').fill('11'); await page.locator('#section-offset').blur();
  await done(page);
  s = await snapshot(page);
  assert.deepEqual(s.inexact.map((item) => item.body), [blockId(1)]);
  assert.equal(s.section.length, BLOCKS - 1); near(area(s.section), (BLOCKS - 1) * BLOCK_AREA);
  shown = await drawn(page);
  assert.equal(shown.provisional, false); assert.deepEqual(shown.filled, [blockId(1)]);
  assert.ok(shown.caps.every((face) => face.body !== blockId(1)));
  assert.equal(await page.locator('[data-section-inexact]').getAttribute('data-section-inexact'), blockId(1));
  assert.match(await page.locator('[data-section-inexact]').textContent(), /Not capped exactly: .+ \(not a sound solid: part of its cut is missing\)\. Its cut is filled from the displayed mesh and left out of the area\./);
  assert.match(await page.locator('#status').textContent(), /Section Analysis: .+ could not be capped exactly; filled from the displayed mesh/);
  await page.waitForTimeout(300);
  const fallbackPixels = await sectionPixels(page);
  await page.screenshot({ path: `${shots}/${mode}-section-live-inexact.png` });
  assert.ok(fallbackPixels > 0.8 * exactPixels && fallbackPixels < 1.3 * exactPixels, `the body is still cut, filled from the mesh: ${fallbackPixels} vs ${exactPixels} exact`);
  await page.evaluate(() => { window.__inexact = null; });

  // 3. Dragging ↕ from a typed fractional offset: whole millimetres only, every frame at the latest plane.
  await page.locator('#section-offset').fill('2.37'); await page.locator('#section-offset').blur(); await done(page);
  assert.deepEqual((await drawn(page)).filled, [], 'an exact answer for every body fills none from the mesh');
  assert.equal(await page.locator('[data-section-inexact]').count(), 0);
  assert.doesNotMatch(await page.locator('#status').textContent(), /capped exactly/);
  const handle = await page.locator('#section-handles [data-axis="offset"]').boundingBox();
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.evaluate(() => { window.__moves = []; window.__dragFrames = window.__drawnFrames.length; });
  await page.mouse.move(x, y); await page.mouse.down();
  for (let step = 1; step <= 40; step++) await page.mouse.move(x, y - step);
  await page.mouse.up();
  const drag = await page.evaluate(() => ({ moves: window.__moves, frames: window.__drawnFrames.slice(window.__dragFrames) }));
  const offsets = drag.moves.map((m) => m.offset);
  assert.ok(drag.moves.length >= 30, 'at least 30 pointer moves: ' + drag.moves.length);
  assert.ok(offsets.every((value) => value === 2.37 || Number.isInteger(value)), 'whole millimetres: ' + JSON.stringify(offsets));
  assert.ok(drag.moves.every((m) => m.text === String(m.offset)), 'the field shows the value without float noise');
  const reached = offsets.filter(Number.isInteger);
  assert.ok(reached.length && reached[0] >= 2 && reached[0] <= 3, 'from 2.37 the first value is 2 or 3: ' + reached[0]);
  assert.ok(new Set(reached).size >= 3, 'the drag moves the plane: ' + JSON.stringify([...new Set(reached)]));
  for (let i = 1; i < reached.length; i++) assert.ok(reached[i] >= reached[i - 1], 'dragging up never moves the plane down');
  // Every frame drawn during the drag shows the plane of the latest move before it.
  const start = drag.moves[0].at, end = drag.moves.at(-1).at;
  const during = drag.frames.filter((f) => f.at > start && f.at <= end + 50);
  let behind = 0;
  for (const frame of during) {
    const latest = drag.moves.filter((m) => m.at < frame.at).at(-1);
    const z = Number(frame.planes.split(',')[2]);
    if (Math.abs(z - latest.offset) > 1e-6) behind++;
  }
  assert.ok(during.length > 0);
  assert.equal(behind, 0, `every frame during the drag is at the pointer's plane (${during.length} frames)`);
  await done(page);
  s = await snapshot(page);
  const final = s.params.offset;
  assert.ok(Number.isInteger(final));
  near(area(s.section), final > 0 && final <= SIZE ? BLOCKS * BLOCK_AREA : 0);
  near((await drawn(page)).planes[0].origin[2], final, 1e-9);
  console.log(`TIMING ${mode}: drag of ${drag.moves.length} moves, ${during.length} frames, all at the pointer's plane`);

  // 4. Alt drags freely, as every handle does.
  const altHandle = await page.locator('#section-handles [data-axis="offset"]').boundingBox();
  await page.evaluate(() => { window.__moves = []; });
  await page.keyboard.down('Alt');
  await page.mouse.move(altHandle.x + altHandle.width / 2, altHandle.y + altHandle.height / 2); await page.mouse.down();
  for (let step = 1; step <= 6; step++) await page.mouse.move(altHandle.x + altHandle.width / 2, altHandle.y + altHandle.height / 2 + step);
  await page.mouse.up(); await page.keyboard.up('Alt');
  const free = await page.evaluate(() => window.__moves.map((m) => m.offset));
  assert.ok(free.some((value) => !Number.isInteger(value)), 'Alt is not snapped: ' + JSON.stringify(free));
  await done(page);

  // 5. Arrow keys step whole millimetres; a typed decimal stays exactly as typed and valid.
  await page.locator('#section-offset').fill('-81.31717202'); await page.locator('#section-offset').blur(); await done(page);
  assert.equal((await snapshot(page)).params.offset, -81.31717202);
  assert.equal(await page.locator('#section-offset').evaluate((input) => input.validity.valid), true);
  await page.locator('#section-offset').focus(); await page.keyboard.press('ArrowUp');
  assert.equal((await snapshot(page)).params.offset, -81); assert.equal(await page.locator('#section-offset').inputValue(), '-81');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  assert.equal((await snapshot(page)).params.offset, -83);
  await page.locator('#section-tilt0').focus(); await page.keyboard.press('ArrowUp');
  assert.equal((await snapshot(page)).params.tilt0, 1);
  await page.keyboard.press('ArrowDown');
  assert.equal((await snapshot(page)).params.tilt0, 0);
  await page.locator('#section-offset').fill('10'); await page.locator('#section-offset').blur(); await done(page);

  // 6. A burst of changes while one is computed: no queue; one stale calculation at most, then exactly the last plane.
  // Offset 10 was computed before, so done() returned on the cached cut while the Tilt edit's calculation, dropped but
  // possibly still running in the worker on a slow host, had not answered yet. Wait for every answer first, or that
  // stale answer is the one held and the burst stalls behind it.
  await page.waitForFunction(() => window.__answers === window.__posts.filter((p) => p.worker === 'analysis' && p.kind === 'analysis').length, null, { timeout: 60000 })
    .catch(async (error) => { throw new Error(`before the burst: ${await page.evaluate(() => window.__answers)} answers to ${await analysisPosts(page)} analysis posts (${error.message})`); });
  await page.evaluate(() => { window.__hold = true; });
  const postsBefore = await analysisPosts(page), answersBefore = await page.evaluate(() => window.__answers);
  await page.evaluate(async () => {
    const input = document.querySelector('#section-offset');
    for (let k = 1; k <= 10; k++) { input.value = String(k + 0.5); input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 5)); }
  });
  near((await drawn(page)).planes[0].origin[2], 10.5, 1e-9);
  await page.waitForFunction((n) => window.__posts.filter((p) => p.worker === 'analysis' && p.kind === 'analysis').length === n + 1 && window.__held.length === 1, postsBefore, { timeout: 30000 })
    .catch(async (error) => { throw new Error(`burst: expected ${postsBefore + 1} analysis posts and 1 held answer, have ${await analysisPosts(page)} posts and ${await page.evaluate(() => window.__held.length)} held (${error.message})`); });
  await page.evaluate(() => window.__release());
  await done(page);
  s = await snapshot(page);
  assert.equal(await analysisPosts(page), postsBefore + 2, 'the first plane, then only the last one');
  assert.equal(await page.evaluate(() => window.__answers), answersBefore + 2);
  assert.equal(s.params.offset, 10.5); near(area(s.section), BLOCKS * BLOCK_AREA);
  shown = await drawn(page);
  near(shown.planes[0].origin[2], 10.5, 1e-9); assert.equal(shown.provisional, false); near(area(shown.caps), BLOCKS * BLOCK_AREA);
  assert.equal(await workers(), analysisWorkers, 'the prepared analysis worker is kept');

  // 7. Bodies the plane misses are not cut: the YZ plane through the second block only.
  await page.locator('#section-support').selectOption('origin:YZ');
  await page.locator('#section-offset').fill('46'); await page.locator('#section-offset').blur(); await done(page);
  s = await snapshot(page);
  assert.ok(s.section.length > 0 && s.section.every((face) => face.body === blockId(2)), 'only the block the plane passes through is cut: ' + JSON.stringify(s.section.map((f) => f.body)));
  near(area(s.section), SIZE * SIZE - 2 * 2 * Math.sqrt(RADIUS * RADIUS - 1) * SIZE);
  near(Math.abs((await drawn(page)).planes[0].normal[0]), 1);

  // 8. OK while the exact cut is still being computed: it is finished, then kept exactly.
  await page.evaluate(() => { window.__hold = true; });
  await page.locator('#section-offset').fill('47'); await page.locator('#section-offset').blur();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis).pending === true);
  await page.locator('#solid-analysis-ok').click();
  assert.equal(await page.locator('#solid-analysis-panel').isVisible(), true, 'the panel waits for the exact cut');
  s = await snapshot(page);
  assert.equal(s.finishing, true); assert.equal(await page.locator('#solid-analysis-message').textContent(), 'Finishing the section…');
  assert.equal(await page.locator('.analysis-row').count(), 0, 'nothing provisional is kept');
  await page.waitForFunction(() => window.__held.length >= 1, null, { timeout: 30000 });
  await page.evaluate(() => window.__release());
  await page.waitForFunction(() => document.querySelector('#solid-analysis-panel').hidden, null, { timeout: 60000 });
  assert.equal(await page.locator('.analysis-row').count(), 1);
  await page.waitForFunction(() => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'); return !a.provisional && (a.caps ?? []).length > 0; }, null, { timeout: 60000 });
  shown = await drawn(page);
  near(shown.planes[0].origin[0], 47, 1e-9);
  assert.ok(shown.caps.every((face) => face.body === blockId(2)));
  near(area(shown.caps), SIZE * SIZE, 1e-4); // 2 mm past the nearest hole axis: no hole is cut

  // 9. A second section with the kept one shown: both planes at once while provisional; Cancel restores the kept one alone.
  await open(page);
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-offset').fill('10'); await page.locator('#section-offset').blur(); await done(page);
  assert.equal((await drawn(page)).planes.length, 2);
  await page.evaluate(() => { window.__hold = true; });
  const both = await commit(page, '#section-offset', '13');
  assert.equal(both.now.planes.length, 2); assert.equal(both.now.provisional, true);
  await page.locator('#solid-analysis-cancel').click();
  await page.evaluate(() => window.__release());
  await page.waitForFunction(() => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'); return (a.planes ?? []).length === 1 && !a.provisional && (a.caps ?? []).length > 0; }, null, { timeout: 60000 });
  shown = await drawn(page);
  near(shown.planes[0].origin[0], 47, 1e-9);
  // Hiding the kept section restores the whole model.
  await page.locator('.analysis-row .eye-button').first().click();
  await page.waitForFunction(() => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'); return !(a.caps ?? []).length && !(a.planes ?? []).length && !a.provisional; }, null, { timeout: 30000 });
  await page.screenshot({ path: `${shots}/${mode}-section-live-restored.png` });
}
