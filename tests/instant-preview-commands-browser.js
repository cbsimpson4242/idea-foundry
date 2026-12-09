import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng } from './screenshot-assertions.js';
import { sideBySide } from './side-by-side.js';
import { dragHandle, openProject, settledExact, startBox, startFaceExtrude, startPressPull, startProfileExtrude, startShell } from './instant-preview-commands.js';
import { unrestedBuilds } from './instant-preview-helpers.js';

// Phase 2 of the instant preview in the real app, with the real pointer: Press Pull (face-proxy.js), face Extrude Join and Cut,
// sketch profile Extrude Join and Cut, a new Box (extrude-proxy.js) and Shell (shell-proxy.js). For each: a typed value shows its
// proxy synchronously (canvas[data-instant-preview] is the kind, #status stays `working` and says "refining…") and the exact
// preview replaces it; a handle drag draws the proxy at once and asks for no kernel build per pointer event, and the exact preview
// of the same value replaces it when the pointer rests; the screenshots of both are compared. OK commits the exact result.
// The page is opened with `?timing`, which counts kernel requests (kernel-client.js).
const status = (page) => page.locator('#status');
const data = (page, name) => status(page).getAttribute(`data-${name}`);
const instant = (page) => page.locator('canvas').getAttribute('data-instant-preview');
const requests = (page) => page.evaluate(() => globalThis.__kernelRequests ?? 0);
const frame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const canvasShot = (page) => page.locator('canvas').screenshot();
const previewVolume = async (page) => Number(await data(page, 'preview-volume'));
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} vs ${b}`);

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

// A typed value as one input event: the proxy is on screen when the event returns; then the exact preview replaces it.
async function typedShowsProxy(page, selector, value, kind) {
  const typed = await page.evaluate(([where, text]) => {
    const input = document.querySelector(where);
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { instant: document.querySelector('canvas').dataset.instantPreview, state: document.querySelector('#status').dataset.state, text: document.querySelector('#status').textContent };
  }, [selector, value]);
  assert.equal(typed.instant, kind, `a typed ${value} shows its ${kind} proxy synchronously`);
  assert.equal(typed.state, 'working');
  assert.match(typed.text, /refining…/);
  await settledExact(page);
}

// Page-side record of what each pointer event left on screen, every change of data-instant-preview with its time, and when the
// page handled the press and each pointer event (before the app's own handlers).
const record = (page) => page.evaluate(() => {
  const canvas = document.querySelector('canvas');
  const s = document.querySelector('#status');
  const log = { events: [], moves: [], down: null, changes: [{ t: performance.now(), value: canvas.dataset.instantPreview || '' }] };
  globalThis.__instantRecord = log;
  new MutationObserver(() => log.changes.push({ t: performance.now(), value: canvas.dataset.instantPreview || '' })).observe(canvas, { attributes: true, attributeFilter: ['data-instant-preview'] });
  window.addEventListener('pointerdown', () => { log.down = performance.now(); }, true);
  window.addEventListener('pointermove', () => {
    log.moves.push(performance.now());
    setTimeout(() => {
      const entry = { state: s.dataset.state, text: s.textContent };
      log.events.push(entry);
      requestAnimationFrame(() => requestAnimationFrame(() => { entry.instant = canvas.dataset.instantPreview || ''; }));
    }, 0);
  }, true);
});
const recorded = (page) => page.evaluate(() => globalThis.__instantRecord);
const now = (page) => page.evaluate(() => performance.now());

// A screenshot of the proxy mid-drag: the pointer keeps moving by half a pixel while the capture runs (a drag in progress asks
// for no exact build), and the record proves no exact preview replaced the proxy during the capture.
async function proxyShot(page, grip, end, kind) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const along = end + attempt * 3 * Math.sign(end || 1);
    await page.mouse.move(grip.x + grip.dx * along, grip.y + grip.dy * along);
    await frame(page);
    if (await instant(page) !== kind) continue;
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
    if (atStart === kind && during.every((change) => change.value === kind)) return shot;
  }
  throw new Error(`no screenshot of the ${kind} proxy could be taken before the exact preview arrived`);
}

// One drag of a command's handle: the proxy at once and no kernel build per pointer event; then (with `shots`) the proxy
// screenshot, a rest until the exact preview of the same value replaces it, its screenshot after letting go, and the comparison.
// `field` is the panel field the drag writes (it must not change when the pointer lets go).
async function dragAndRest(page, { handle, kind, to, steps, name, shots, field }) {
  const grip = await dragHandle(page, handle);
  assert.ok(grip, `the ${handle} handle is shown`);
  const picture = await canvasShot(page);
  await record(page);
  const asked = await requests(page);
  const startText = await status(page).textContent();
  if (grip.alt) await page.keyboard.down('Alt');
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  const started = Date.now();
  await page.mouse.move(grip.x + grip.dx * to, grip.y + grip.dy * to, { steps });
  const elapsed = Date.now() - started;
  const valueOf = (text) => text?.replace(' · refining…', '');
  // Each kernel build asked for since the press followed a rest of the pointer, as the page saw it (instant-preview-helpers.js):
  // true on any machine speed (a rest after the value stopped changing, or after the last move, rightly asks for the exact
  // build), and a build per pointer event has no rest before it.
  const paced = await page.evaluate((n) => ({ builds: (globalThis.__kernelRequestLog ?? []).slice(n).map((entry) => entry.at), record: globalThis.__instantRecord }), asked);
  const unrested = unrestedBuilds({ events: [paced.record.down, ...paced.record.moves], builds: paced.builds, from: paced.record.down });
  if (unrested.length) console.error('KERNEL REQUESTS DURING DRAG', JSON.stringify({ unrested, down: paced.record.down, moves: paced.record.moves, events: paced.record.events, log: await page.evaluate((n) => (globalThis.__kernelRequestLog ?? []).slice(n).map((entry) => ({ at: entry.at, stack: entry.stack.split('\n').slice(1, 9).join(' | ') })), asked) }, null, 1));
  assert.deepEqual(unrested, [], `no kernel build per pointer event: ${paced.builds.length} during ${steps} events in ${elapsed} ms, each after a rest`);
  // The frame after the last move shows the proxy, unless the pointer has already rested long enough for the exact preview of where
  // it stopped (a fast build): then that is on screen, and nothing else.
  await frame(page);
  const after = await page.evaluate(() => ({ state: document.querySelector('#status').dataset.state, instant: document.querySelector('canvas').dataset.instantPreview || '', text: document.querySelector('#status').textContent }));
  if (after.state === 'working') { assert.equal(after.instant, kind, 'the picture is the proxy, not the exact result'); assert.match(after.text, /refining…/); }
  else assert.deepEqual([after.state, after.instant], ['ready', ''], 'or the exact preview of where the pointer rests');
  const gap = elapsed / steps;
  await frame(page);
  const { events } = await recorded(page);
  // Every event that changed the value marked the picture as not exact. (An event that left the value where it was may find the
  // exact preview of it on screen: the pointer had rested, and the pacer rightly asked for it.)
  const changing = events.filter((entry, i) => valueOf(entry.text) !== valueOf(i ? events[i - 1].text : startText));
  assert.ok(changing.length && changing.every((entry) => entry.state === 'working'), `the drag left the picture marked as not exact (${events.map((e) => e.state).join(' ')})`);
  assert.ok(events.some((entry) => entry.instant === kind), `the ${kind} proxy is drawn within the drag`);
  assert.ok(events.every((entry) => !/Updating preview/.test(entry.text)), 'no "Updating preview…" during the drag');
  if (!shots) {
    await page.mouse.up();
    if (grip.alt) await page.keyboard.up('Alt');
    await settledExact(page, 180000);
    return { changed: null, gap };
  }
  const proxy = await proxyShot(page, grip, to, kind);
  assert.ok(difference(picture, proxy) > 0.001, 'the picture changed with the drag before any kernel result');
  // Holding still: the exact build is asked for, and its preview replaces the proxy.
  await settledExact(page);
  assert.ok((await requests(page)) - asked >= 1, 'the exact preview was built when the pointer rested');
  const value = await page.locator(field).inputValue();
  await page.mouse.up();
  if (grip.alt) await page.keyboard.up('Alt');
  await page.mouse.move(8, 8);
  await settledExact(page);
  assert.equal(await page.locator(field).inputValue(), value, 'letting go changed nothing');
  await frame(page);
  const exact = await canvasShot(page);
  const changed = difference(proxy, exact);
  await mkdir(shots, { recursive: true });
  await writeFile(join(shots, `${name}-before.png`), picture);
  await writeFile(join(shots, `${name}-proxy-mid-drag.png`), proxy);
  await writeFile(join(shots, `${name}-exact.png`), exact);
  // For the reader: the proxy mid-drag (left) next to the exact preview of the same value (right).
  await writeFile(join(shots, `${name}-proxy-vs-exact.png`), sideBySide(proxy, exact));
  return { changed, value, gap };
}

const committed = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === n && s.dataset.editing === 'false' && !s.dataset.facing && !s.dataset.extruding;
}, count, { timeout: 60000 });

export async function exercisePressPull(page, part, shots) {
  await openProject(page, part.path, part.count);
  await startPressPull(page, part);
  await typedShowsProxy(page, '#face-distance', '5', 'face');
  near(await previewVolume(page), 40 * 30 * 25, 1e-6 * 30000, 'the exact preview of 5 mm');
  await typedShowsProxy(page, '#face-tilt-0', '10', 'face');
  await typedShowsProxy(page, '#face-tilt-0', '0', 'face');
  const { changed, value } = await dragAndRest(page, { handle: 'face', kind: 'face', to: 40, steps: 8, name: 'press-pull', shots, field: '#face-distance' });
  const distance = Number(value);
  assert.ok(distance > 5, `the drag pushed the face further out (${distance})`);
  near(await previewVolume(page), 40 * 30 * (20 + distance), 1e-6 * 40000, 'the exact preview of the dragged distance');
  assert.ok(changed < 0.03, `the proxy and the exact preview of the same distance look alike (${(changed * 100).toFixed(2)}% of pixels differ)`);
  // OK pressed mid-drag, while only the proxy shows the distance: the commit is the exact result of it.
  const grip = await dragHandle(page, 'face');
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x - grip.dx * 25, grip.y - grip.dy * 25, { steps: 3 });
  await frame(page);
  assert.equal(await instant(page), 'face');
  const shown = Number(await page.locator('#face-distance').inputValue());
  await page.keyboard.press('Enter');
  await committed(page, part.count + 1);
  await page.mouse.up();
  const feature = JSON.parse(await data(page, 'features')).at(-1);
  assert.equal(feature.type, 'face');
  assert.equal(feature.distance, shown, 'the distance on the handle is the one committed');
  near(Number(await data(page, 'volume')), 40 * 30 * (20 + shown), 1e-6 * 40000, 'the committed volume is the exact edit');
  return { changed, note: `${distance} mm` };
}

// The detailed part: the proxy shows within the drag (each pointer event costs a frame, not a kernel build).
export async function exercisePressPullVented(page, part) {
  await openProject(page, part.path, part.count);
  await startPressPull(page, part);
  const { gap } = await dragAndRest(page, { handle: 'face', kind: 'face', to: 30, steps: 6, name: 'press-pull-vented', shots: null, field: '#face-distance' });
  assert.ok(Number(await page.locator('#face-distance').inputValue()) > 0);
  return { changed: null, note: `pointer events ${Math.round(gap)} ms apart` };
}

export async function exerciseFaceExtrude(page, part, shots) {
  await openProject(page, part.path, part.count);
  await startFaceExtrude(page, part, 'join');
  await typedShowsProxy(page, '#extrude-distance', '6', 'extrude');
  near(await previewVolume(page), 40 * 30 * 26, 1e-6 * 40000, 'the exact preview of a 6 mm Join');
  const join = await dragAndRest(page, { handle: 'face', kind: 'extrude', to: 40, steps: 8, name: 'face-extrude-join', shots, field: '#extrude-distance' });
  assert.ok(join.changed < 0.03, `Join: the proxy and the exact preview look alike (${(join.changed * 100).toFixed(2)}% of pixels differ)`);
  await page.locator('#extrude-operation').selectOption('cut');
  await settledExact(page);
  await typedShowsProxy(page, '#extrude-distance', '-4', 'extrude');
  near(await previewVolume(page), 40 * 30 * 16, 1e-6 * 40000, 'the exact preview of a 4 mm Cut');
  const cut = await dragAndRest(page, { handle: 'face', kind: 'extrude', to: -30, steps: 8, name: 'face-extrude-cut', shots, field: '#extrude-distance' });
  assert.ok(cut.changed < 0.03, `Cut: the proxy and the exact preview look alike (${(cut.changed * 100).toFixed(2)}% of pixels differ)`);
  // New Body: the prism drawn over the model.
  await page.locator('#extrude-operation').selectOption('new');
  await settledExact(page);
  await typedShowsProxy(page, '#extrude-distance', '7', 'extrude');
  await page.keyboard.press('Enter');
  await committed(page, part.count + 1);
  assert.equal(JSON.parse(await data(page, 'features')).at(-1).type, 'extrude');
  return { changed: Math.max(join.changed, cut.changed), note: `join ${(join.changed * 100).toFixed(2)}%, cut ${(cut.changed * 100).toFixed(2)}%` };
}

export async function exerciseProfileExtrude(page, part, shots) {
  await openProject(page, part.sketchPath, part.sketchCount);
  await startProfileExtrude(page, part, null);
  const area = Math.PI * part.sketchR ** 2;
  await typedShowsProxy(page, '#extrude-distance', '6', 'profile-extrude');
  near(await previewVolume(page), 40 * 30 * 20 + area * 6, 0.01 * area * 6, 'the exact preview of a 6 mm Join');
  const join = await dragAndRest(page, { handle: 'profile', kind: 'profile-extrude', to: 40, steps: 8, name: 'profile-extrude-join', shots, field: '#extrude-distance' });
  assert.ok(join.changed < 0.03, `Join: the proxy and the exact preview look alike (${(join.changed * 100).toFixed(2)}% of pixels differ)`);
  // Into the box: the operation the kernel infers is Cut, and so does the proxy.
  await typedShowsProxy(page, '#extrude-distance', '-5', 'profile-extrude');
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'cut');
  near(await previewVolume(page), 40 * 30 * 20 - area * 5, 0.01 * area * 5, 'the exact preview of a 5 mm hole');
  const cut = await dragAndRest(page, { handle: 'profile', kind: 'profile-extrude', to: 25, steps: 8, name: 'profile-extrude-cut', shots, field: '#extrude-distance' });
  assert.ok(cut.changed < 0.03, `Cut: the proxy and the exact preview look alike (${(cut.changed * 100).toFixed(2)}% of pixels differ)`);
  await page.locator('#extrude-ok').click();
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', part.sketchCount + 1, { timeout: 60000 });
  const feature = JSON.parse(await data(page, 'features')).at(-1);
  assert.equal(feature.type, 'profile-extrude');
  assert.equal(feature.operation, 'cut');
  return { changed: Math.max(join.changed, cut.changed), note: `join ${(join.changed * 100).toFixed(2)}%, cut ${(cut.changed * 100).toFixed(2)}%` };
}

export async function exerciseBox(page, part, shots) {
  await openProject(page, part.path, part.count);
  await startBox(page, { at: part.cutAt, height: part.topZ + 10, operation: 'cut' });
  await typedShowsProxy(page, '#panel-height', String(part.topZ + 6), 'primitive');
  near(await previewVolume(page), 40 * 30 * 20 - 15 * 15 * 20, 1e-6 * 24000, 'the exact preview of the box cut through');
  await page.locator('#panel-operation').selectOption('new');
  await settledExact(page);
  const fresh = await dragAndRest(page, { handle: 'box', kind: 'primitive', to: 40, steps: 8, name: 'box-new', shots, field: '#panel-height' });
  assert.ok(fresh.changed < 0.03, `New Body: the proxy and the exact preview look alike (${(fresh.changed * 100).toFixed(2)}% of pixels differ)`);
  await page.locator('#panel-operation').selectOption('cut');
  await settledExact(page);
  // The cut starts just inside the body, out of sight from this view, and the drag takes it up through the top: the hole it opens
  // is a change of the picture itself. (Every height above the top cuts the same hole: dragging between two of them changes only
  // how the proxy and the exact preview happen to be drawn.)
  await typedShowsProxy(page, '#panel-height', String(part.topZ - 2), 'primitive');
  const cut = await dragAndRest(page, { handle: 'box', kind: 'primitive', to: 40, steps: 8, name: 'box-cut', shots, field: '#panel-height' });
  assert.ok(Number(cut.value) > part.topZ, `the drag took the cut up through the top (${cut.value} mm)`);
  assert.ok(cut.changed < 0.03, `Cut: the proxy and the exact preview look alike (${(cut.changed * 100).toFixed(2)}% of pixels differ)`);
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', part.count + 1, { timeout: 60000 });
  assert.equal(JSON.parse(await data(page, 'features')).at(-1).type, 'box');
  return { changed: Math.max(fresh.changed, cut.changed), note: `new ${(fresh.changed * 100).toFixed(2)}%, cut ${(cut.changed * 100).toFixed(2)}%` };
}

export async function exerciseShell(page, part, shots) {
  await openProject(page, part.path, part.count);
  await startShell(page, part);
  await typedShowsProxy(page, '#shell-inside', '3', 'shell');
  near(await previewVolume(page), 40 * 30 * 20 - 34 * 24 * 17, 1e-3 * 24000, 'the exact preview of a 3 mm shell');
  const drag = await dragAndRest(page, { handle: 'shell', kind: 'shell', to: 30, steps: 8, name: 'shell', shots, field: '#shell-inside' });
  assert.ok(drag.changed < 0.03, `Shell: the proxy and the exact preview look alike (${(drag.changed * 100).toFixed(2)}% of pixels differ)`);
  return { changed: drag.changed, note: `${(drag.changed * 100).toFixed(2)}%` };
}
