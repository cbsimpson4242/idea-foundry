import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng } from './screenshot-assertions.js';
import { openProject, pickEdge, roundHandle, startRound, unrestedBuilds } from './instant-preview-helpers.js';

// Fillet / Chamfer instant preview in the real app (instant-preview.js, round-proxy.js, instant-clip.js), with the real pointer:
// a handle drag draws the round at once over the model before it (canvas[data-instant-preview] = "round", the status says
// "refining…" and stays `working`), sends no kernel build per pointer event, and the exact OpenCascade preview replaces it when
// the pointer rests or lets go; a typed size shows its proxy synchronously; a refused size removes the proxy and shows the error;
// what cannot be drawn previews exactly as before; OK commits the exact result. The page is opened with `?timing`, which counts
// kernel requests (kernel-client.js). Screenshots (the proxy mid-drag and the exact preview of the same sizes) go to `shots`.
const status = (page) => page.locator('#status');
const data = (page, name) => status(page).getAttribute(`data-${name}`);
const instant = (page) => page.locator('canvas').getAttribute('data-instant-preview');
const requests = (page) => page.evaluate(() => globalThis.__kernelRequests ?? 0);
const exactShown = (page, timeout = 60000) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !document.querySelector('canvas').dataset.instantPreview;
}, null, { timeout });
const frame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const canvasShot = (page) => page.locator('canvas').screenshot();

// Share of canvas pixels that differ by more than `delta` in some channel.
function difference(a, b, delta = 48) {
  const x = decodePng(a), y = decodePng(b);
  assert.equal(x.width, y.width);
  let differing = 0;
  for (let pixel = 0; pixel < x.width * x.height; pixel++) {
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(x.pixels[pixel * x.channels + channel] - y.pixels[pixel * y.channels + channel]) > delta) { differing++; break; }
    }
  }
  return differing / (x.width * x.height);
}

// Page-side record of what each pointer event left on screen: after its handlers (state, status text) and at the frame after it
// (canvas[data-instant-preview]), plus every change of data-instant-preview with its time, and when the page handled the press and
// each pointer event (before the app's own handlers).
const record = (page) => page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  const status = document.querySelector('#status');
  const log = { events: [], moves: [], down: null, changes: [{ t: performance.now(), value: canvas.dataset.instantPreview || '' }] };
  globalThis.__instantRecord = log;
  new MutationObserver(() => log.changes.push({ t: performance.now(), value: canvas.dataset.instantPreview || '' })).observe(canvas, { attributes: true, attributeFilter: ['data-instant-preview'] });
  window.addEventListener('pointerdown', () => { log.down = performance.now(); }, true);
  window.addEventListener('pointermove', () => {
    log.moves.push(performance.now());
    setTimeout(() => {
      const entry = { state: status.dataset.state, text: status.textContent };
      log.events.push(entry);
      requestAnimationFrame(() => requestAnimationFrame(() => { entry.instant = canvas.dataset.instantPreview || ''; }));
    }, 0);
  }, true);
});
const recorded = (page) => page.evaluate(() => globalThis.__instantRecord);
const now = (page) => page.evaluate(() => performance.now());

// A screenshot of the proxy mid-drag: the pointer keeps moving by a pixel while the capture runs (a drag in progress asks for no
// exact build), and the record proves no exact preview replaced the proxy during the capture.
async function proxyShot(page, grip, end) {
  for (let attempt = 0; attempt < 5; attempt++) {
    // A new position each attempt, so the sizes change (the exact preview of the last ones may be on screen already).
    const along = end + attempt * 3 * Math.sign(end || 1);
    await page.mouse.move(grip.x + grip.dx * along, grip.y + grip.dy * along);
    await frame(page);
    if (await instant(page) !== 'round') continue;
    const from = await now(page);
    let capturing = true;
    const jiggle = (async () => { for (let flip = 1; capturing; flip = -flip) await page.mouse.move(grip.x + grip.dx * along + flip * 0.5, grip.y + grip.dy * along); })();
    const shot = await canvasShot(page);
    capturing = false;
    await jiggle;
    const to = await now(page);
    const { changes } = await recorded(page);
    const during = changes.filter((change) => change.t >= from && change.t <= to);
    const atStart = changes.filter((change) => change.t < from).at(-1)?.value;
    if (atStart === 'round' && during.every((change) => change.value === 'round')) return { shot, along };
  }
  throw new Error('no screenshot of the proxy could be taken before the exact preview arrived');
}

// One instant preview gesture on handle A: drag (proxy at once, no kernel build per event), take the proxy screenshot, rest until
// the exact preview of the same sizes replaces it, take that screenshot, compare them. Returns the comparison and the draft.
async function dragAndRest(page, { from, to, steps, name, shots }) {
  const grip = await roundHandle(page, 'a');
  assert.ok(grip, 'handle A is shown');
  const picture = await canvasShot(page);
  await record(page);
  const asked = await requests(page);
  await page.mouse.move(grip.x + grip.dx * from, grip.y + grip.dy * from);
  // Alt holds the drag free of the zoom-adaptive snapping (src/drag-snap.js), so every pointer event changes the size, as this
  // test of the instant preview (not of snapping) needs.
  await page.keyboard.down('Alt');
  await page.mouse.down();
  // The pointer events of one brisk drag, back to back: no kernel build is asked for between them (the pacer waits for a rest).
  const started = Date.now();
  await page.mouse.move(grip.x + grip.dx * to, grip.y + grip.dy * to, { steps });
  const elapsed = Date.now() - started;
  const gap = elapsed / steps;
  // Each kernel build asked for since the press followed a rest of the pointer, as the page saw it (instant-preview-helpers.js):
  // true on any machine speed, and a build per pointer event has no rest before it.
  const paced = await page.evaluate((n) => ({ builds: (globalThis.__kernelRequestLog ?? []).slice(n).map((entry) => entry.at), record: globalThis.__instantRecord }), asked);
  const unrested = unrestedBuilds({ events: [paced.record.down, ...paced.record.moves], builds: paced.builds, from: paced.record.down });
  if (unrested.length) console.error('KERNEL REQUESTS DURING DRAG', JSON.stringify({ unrested, down: paced.record.down, moves: paced.record.moves, events: paced.record.events, log: await page.evaluate((n) => globalThis.__kernelRequestLog.slice(n).map((entry) => ({ at: entry.at, stack: entry.stack.split('\n').slice(1, 9).join(' | ') })), asked) }, null, 1));
  assert.deepEqual(unrested, [], `no kernel build per pointer event: ${paced.builds.length} during ${steps} events in ${elapsed} ms, each after a rest`);
  // The frame after the last move shows the proxy, unless the pointer has already rested long enough for the exact preview of
  // where it stopped (a fast build): then that is on screen, and nothing else.
  await frame(page);
  const after = await page.evaluate(() => ({ state: document.querySelector('#status').dataset.state, instant: document.querySelector('canvas').dataset.instantPreview || '', text: document.querySelector('#status').textContent }));
  if (after.state !== 'working') assert.deepEqual([after.state, after.instant], ['ready', ''], 'the picture is not the exact result, or it is the exact preview of where the pointer rests');
  else if (shots) { assert.equal(after.instant, 'round', 'the round is drawn at once'); assert.match(after.text, /refining…/); }
  await frame(page);
  const { events } = await recorded(page);
  const drawn = events.filter((entry) => entry.state === 'working');
  assert.ok(drawn.length >= steps - 1, `every pointer event after the first leaves the picture marked as not exact (${drawn.length} of ${events.length})`);
  assert.ok(events.some((entry) => entry.instant === 'round'), 'the round is drawn within the drag');
  assert.ok(events.every((entry) => !/Updating preview/.test(entry.text)), 'no "Updating preview…" during the drag');
  if (!shots) {
    // Without screenshots (the detailed part, whose frames on a software renderer outlast any rest): the drag drew the round,
    // and the exact preview of where it let go follows.
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await exactShown(page, 120000);
    return { draft: JSON.parse(await data(page, 'round-draft')), changed: null, gap };
  }
  const { shot: proxy } = await proxyShot(page, grip, to);
  assert.ok(difference(picture, proxy) > 0.001, 'the picture changed with the drag before any kernel result');
  // Holding still: the exact build is asked for once, and its preview replaces the proxy.
  await exactShown(page);
  assert.ok((await requests(page)) - asked >= 1, 'the exact preview was built when the pointer rested');
  const draft = JSON.parse(await data(page, 'round-draft'));
  // The exact picture of the same sizes, the pointer let go and moved off the model (no hover tint over the new face).
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.mouse.move(8, 8);
  await exactShown(page);
  assert.deepEqual(JSON.parse(await data(page, 'round-draft')), draft, 'letting go changed nothing');
  await frame(page);
  const exact = await canvasShot(page);
  const changed = difference(proxy, exact);
  await mkdir(shots, { recursive: true });
  await writeFile(join(shots, `${name}-before.png`), picture);
  await writeFile(join(shots, `${name}-proxy-mid-drag.png`), proxy);
  await writeFile(join(shots, `${name}-exact.png`), exact);
  return { draft, changed };
}

export async function exerciseCylinderChamfer(page, part, shots) {
  await openProject(page, part.path, part.count);
  await pickEdge(page, part.edge, part.aim);
  await startRound(page, 'chamfer');
  await page.locator('#round-chamfer-type').selectOption('two');
  await exactShown(page);
  // Typed sizes: the proxy is there within the input event itself, then the exact preview replaces it.
  const typed = await page.evaluate(() => {
    const input = document.querySelector('#round-size2');
    input.value = '17.7';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { instant: document.querySelector('canvas').dataset.instantPreview, state: document.querySelector('#status').dataset.state, text: document.querySelector('#status').textContent };
  });
  assert.equal(typed.instant, 'round', 'a typed size shows its proxy synchronously');
  assert.equal(typed.state, 'working');
  assert.match(typed.text, /refining…/);
  await exactShown(page);
  await page.locator('#round-size').fill('16.4');
  await exactShown(page);
  // The reported case: 16.4 × 17.7 on a Ø40 rim leaves a 3.6 mm disc on top (Pappus for the removed triangle ring).
  const cylinder = Math.PI * 20 * 20 * 40;
  const removed = 2 * Math.PI * (20 - 16.4 / 3) * (16.4 * 17.7) / 2;
  assert.ok(Math.abs(Number(await data(page, 'preview-volume')) - (cylinder - removed)) < 1e-3 * cylinder, 'the exact preview of 16.4 × 17.7');
  // Drag handle A back a little (towards a smaller A): proxy at once, exact on rest.
  const { draft, changed } = await dragAndRest(page, { from: 0, to: -8, steps: 4, name: 'cylinder-chamfer', shots });
  assert.equal(draft.kind, 'chamfer');
  assert.ok(draft.size < 16.4 && draft.size2 === 17.7, `A shrank, B stayed (${draft.size} × ${draft.size2})`);
  assert.ok(changed < 0.03, `the proxy and the exact preview of the same sizes look alike (${(changed * 100).toFixed(2)}% of pixels differ)`);
  // OK commits the exact result.
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features).length === n; }, part.count + 1, { timeout: 30000 });
  const committed = JSON.parse(await data(page, 'features')).at(-1);
  const expected = cylinder - 2 * Math.PI * (20 - committed.size / 3) * (committed.size * 17.7) / 2;
  assert.ok(Math.abs(Number(await data(page, 'volume')) - expected) < 1e-3 * cylinder, 'the committed volume is the exact chamfer');
  return { changed, draft };
}

export async function exerciseBoxFillet(page, part, shots) {
  await openProject(page, part.path, part.count);
  await pickEdge(page, part.edge, part.aim);
  // The session starts with the drag itself (handles of the idle edge selection).
  const { draft, changed } = await dragAndRest(page, { from: 0, to: 45, steps: 8, name: 'box-fillet', shots });
  assert.equal(draft.kind, 'fillet');
  assert.ok(draft.size > 1, `the drag set a radius (${draft.size})`);
  assert.ok(changed < 0.03, `the proxy and the exact preview of the same radius look alike (${(changed * 100).toFixed(2)}% of pixels differ)`);
  // 25 mm runs past the 20 mm front face: the arc stays tangent to the 30 mm top and ends where it leaves the body at the bottom
  // (round-sweep.js); the corner it cuts is 25·20 less the circle's area between w = 5 and w = 25 from its centre, along 40 mm.
  await page.locator('#round-size').fill('25');
  const circle = (w) => (w * Math.sqrt(625 - w * w) + 625 * Math.asin(w / 25)) / 2;
  const past = 40 * 30 * 20 - 40 * (25 * 20 - (circle(25) - circle(5)));
  await page.waitForFunction((volume) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && JSON.parse(s.dataset.roundDraft || 'null')?.size === 25 && Math.abs(Number(s.dataset.previewVolume) - volume) < 1e-6 * volume;
  }, past, { timeout: 30000 });
  // A refused size (40 mm would touch neither face): drawn at once, then the kernel's refusal shows and the proxy goes.
  await page.locator('#round-size').fill('40');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error', null, { timeout: 30000 });
  assert.equal(await instant(page), '', 'no proxy implies the refused size worked');
  assert.match(await page.locator('#round-error').innerText(), /no longer touch either face/, 'the refusal is in the Fillet panel');
  // Variable radius has no proxy: it previews exactly, as before ("Updating preview…").
  await page.locator('#round-size').fill('3');
  await exactShown(page);
  const fallback = await page.evaluate(() => {
    const select = document.querySelector('#round-radius-type');
    select.value = 'variable';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const end = document.querySelector('#round-end');
    end.value = '2';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    return { instant: document.querySelector('canvas').dataset.instantPreview, text: document.querySelector('#status').textContent };
  });
  assert.equal(fallback.instant, '', 'a variable radius cannot be drawn: no proxy');
  assert.match(fallback.text, /Updating preview…/);
  await exactShown(page);
  await page.evaluate(() => { const select = document.querySelector('#round-radius-type'); select.value = 'constant'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await exactShown(page);
  // OK (Enter) pressed mid-drag, while only the proxy shows these sizes: the commit is the exact OpenCascade result of them.
  const grip = await roundHandle(page, 'a');
  await page.mouse.move(grip.x, grip.y);
  await page.keyboard.down('Alt'); // free of the zoom-adaptive snapping, so the last pointer event changes the size too
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.dx * 20, grip.y + grip.dy * 20, { steps: 3 });
  await frame(page);
  assert.equal(await instant(page), 'round');
  const shown = Number(await page.locator('#round-size').inputValue());
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features).length === n; }, part.count + 1, { timeout: 30000 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const committed = JSON.parse(await data(page, 'features')).at(-1);
  assert.equal(committed.size, shown, 'the sizes on the handles are the ones committed');
  const expected = 40 * 30 * 20 - (1 - Math.PI / 4) * committed.size ** 2 * 40;
  assert.ok(Math.abs(Number(await data(page, 'volume')) - expected) < 1e-5 * expected, `the committed volume is the exact fillet (${committed.size} mm)`);
  return { changed, draft };
}

// The detailed part: the proxy shows within the drag (each pointer event costs a frame, not a kernel build).
export async function exerciseVentedFillet(page, part) {
  await openProject(page, part.path, part.count);
  await pickEdge(page, part.edge, part.aim);
  // A radius below the 5 mm of the corner fillets the top loop runs round (at 5 mm the blend would reach their axes): the size
  // follows the pointer 1:1 (about 0.45 mm per px here), so a 6 px drag.
  const { draft, gap } = await dragAndRest(page, { from: 0, to: 6, steps: 6, name: 'vented-fillet', shots: null });
  assert.ok(draft.size > 0.05 && draft.size < 5, `a radius the instant preview draws (${draft.size})`);
  assert.equal(draft.kind, 'fillet');
  return { changed: null, draft, note: `pointer events ${Math.round(gap)} ms apart` };
}
