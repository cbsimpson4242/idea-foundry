// The geometry cache in the real app (geometry-cache.js): a project whose build takes a while (a synthetic one of 13 drilled blocks,
// one of them drilled by a Features pattern, 111 steps, and a last step that fails) is opened, its shapes are kept, and then:
//  - while it opens, the status line counts the steps ("Opening the project… step 40 of 112 · Esc stops it") and names a step that
//    runs for a while;
//  - Ctrl+R brings the model back without replaying a step (the failed step is answered from its failure entry, the rest from the
//    kept shapes), exactly as it was: bodies, volumes, faces, triangles, failed steps and their messages, the Browser, a face pick;
//    the status line says the shapes were kept;
//  - Inspect ▸ Section Analysis gets the engine's exact bodies (no rebuild), and a box added at the end costs that step alone;
//  - opening the same file in a new page is as quick; a changed document and another engine build miss; a damaged entry (shape bytes
//    that are not a shape, or an entry cut short) is deleted and the project rebuilt, with the same model.
// In the development build the cache is off: nothing is stored and Ctrl+R rebuilds.
// The test lowers the "worth keeping" threshold to 0 ms (window.__geometryCacheOptions, read by kernel-client.js), so the synthetic
// project is kept however fast the host is.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { serializeProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';
import { expectTool, pointerTo, startToEdit } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

const BLOCKS = 12, HOLES = 8, SIZE = 20, PITCH = 30;
const BODIES = BLOCKS + 1;
export const BUILT = BLOCKS * (HOLES + 1) + 3;
export const STEPS = BUILT + 1;
// 12 blocks of 8 holes; a 13th block with one hole repeated by a Features pattern ("Grid of holes", 6 × 5: the slowest step, and
// the cache keeps the records a later pattern of that hole would need); then a cut that misses every body (it fails: "Cut does not
// remove material from any body").
export function drilledProject({ diameter = 2 } = {}) {
  const features = [];
  let id = 0;
  for (let block = 0; block < BLOCKS; block++) {
    features.push({ id: `f${++id}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: block * PITCH, v: 0, length: SIZE, width: SIZE, height: SIZE });
    for (let hole = 0; hole < HOLES; hole++) {
      features.push({ id: `f${++id}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: block * PITCH + 4 + (hole % 4) * 4, v: 6 + Math.floor(hole / 4) * 8, diameter: block === 0 && hole === 1 ? diameter : 2, height: SIZE + 5 });
    }
  }
  const base = BLOCKS * PITCH;
  features.push({ id: `f${++id}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: base, v: 0, length: SIZE, width: SIZE, height: SIZE });
  const source = `f${++id}`;
  features.push({ id: source, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: base + 2.5, v: 2.5, diameter: 1.5, height: SIZE + 5 });
  features.push({ id: `f${++id}`, name: 'Grid of holes', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: [source], directions: [{ reference: { origin: 'X' }, count: 6, spacing: 3 }, { reference: { origin: 'Y' }, count: 5, spacing: 3.5 }] });
  features.push({ id: `f${++id}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 2000, v: 2000, diameter: 2, height: 5 });
  return features;
}

// Before any page script: no file pickers (the app uses its file input), the cache threshold, and a record of what the modeling
// worker is sent and sends back (with the phase of each progress message) and of every status text.
export function cacheInitScript() {
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  window.__geometryCacheOptions ??= { worthMs: 0 };
  window.__posts = []; window.__replies = []; window.__texts = [];
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      this.__name = options?.name ?? 'analysis';
      this.addEventListener('message', ({ data }) => {
        if (this.__name !== 'analysis') window.__replies.push({ id: data?.id ?? null, type: data?.type ?? (data?.progress ? 'progress' : data?.mesh !== undefined ? 'mesh' : data?.error ? 'error' : 'other'), phase: data?.progress?.phase ?? null });
      });
    }
    postMessage(message, transfer) {
      window.__posts.push({ worker: this.__name, kind: message?.kind ?? 'evaluate', bodies: Array.isArray(message?.bodies), id: message?.id ?? null, fromScratch: Boolean(message?.options?.fromScratch) });
      const sent = super.postMessage(message, transfer);
      // `__probeRebuild` (tests/store-share-browser.js): a second request right behind a Rebuild from scratch, to the same engine (a
      // preview of the same document, under an id the page never uses: its answer is only recorded).
      if (window.__probeRebuild && message?.options?.fromScratch) {
        window.__probeRebuild = false;
        window.__probe = { rebuild: message.id, probe: -1 };
        super.postMessage({ id: -1, features: message.features, options: { preview: true } });
      }
      return sent;
    }
  };
  const watch = () => {
    const status = document.querySelector('#status');
    if (!status) { requestAnimationFrame(watch); return; }
    new MutationObserver(() => { const text = status.textContent.trim(); if (text && text !== window.__texts.at(-1)?.text) window.__texts.push({ at: performance.now(), text }); })
      .observe(status, { subtree: true, childList: true, characterData: true });
  };
  watch();
}

const status = (page) => page.locator('#status');
const settled = (page, count, timeout = 240000) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout, polling: 100 });
// What happened since the last call: evaluations posted, the engine's timings, progress phases, cache notes, status texts.
const since = (page) => page.evaluate(() => {
  const take = (name) => { const all = globalThis[name] ?? []; globalThis[name] = []; return all; };
  return {
    posts: take('__posts'), replies: take('__replies'), texts: take('__texts'), cache: take('__geometryCacheLog'),
    timings: take('__kernelTimings').map((t) => ({ cached: t.cached, replayed: Object.keys(t.steps).length, kept: t.kept ?? 0 })),
  };
});
const evaluations = (seen) => seen.posts.filter((post) => post.worker !== 'analysis' && post.kind === 'evaluate').length;
const stepMessages = (seen) => seen.replies.filter((reply) => reply.phase === 'step').length;

// The model on screen, compared between a rebuild and a hit: the engine's last mesh (every array hashed, every record as it is),
// the accepted document's step states, the Browser tree and a face picked in the middle of the view.
const model = async (page) => {
  const data = await page.evaluate(() => {
    const mesh = globalThis.__kernelLastMesh;
    const hash = (array) => { let h = 0x811c9dc5; const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193); return `${array.length}:${(h >>> 0).toString(16)}`; };
    const s = document.querySelector('#status').dataset;
    return {
      arrays: mesh ? [hash(mesh.vertices), hash(mesh.normals), hash(mesh.triangles)] : null,
      records: mesh ? JSON.stringify({ faces: mesh.faces, edges: mesh.edges, selectionEdges: mesh.selectionEdges, bodies: mesh.bodies, volume: mesh.volume, assembly: mesh.assembly ?? null, projections: mesh.sketchProjections ?? null, boundary: mesh.boundaryCells ?? null, threads: mesh.cosmeticThreads }) : null,
      perBody: mesh ? mesh.bodies.map((body) => ({ id: body.id, volume: body.volume, faces: mesh.faces.filter((f) => f.body === body.id).length, triangles: mesh.faces.filter((f) => f.body === body.id).reduce((n, f) => n + f.count, 0) })) : null,
      featureStates: s.featureStates ?? null, timelinePosition: s.timelinePosition ?? null, bodies: s.bodies ?? null, volume: s.volume ?? null,
      tree: [...document.querySelectorAll('#browser .body-row')].map((row) => row.textContent.trim().replace(/\s+/g, ' ')),
    };
  });
  // A click in the view (the first of a few points that picks something, then always that point): what the selection holds.
  const canvas = await page.locator('canvas').boundingBox();
  const selected = () => page.locator('#viewport').getAttribute('data-select-state');
  const empty = await selected();
  for (const [x, y] of pickAt ? [pickAt] : [[0.5, 0.5], [0.45, 0.5], [0.55, 0.5], [0.5, 0.45], [0.4, 0.55], [0.6, 0.45], [0.35, 0.5], [0.65, 0.5]]) {
    await page.mouse.click(canvas.x + canvas.width * x, canvas.y + canvas.height * y);
    await page.waitForTimeout(150);
    const now = await selected();
    if (now !== empty) { pickAt = [x, y]; data.picked = now; break; }
  }
  await page.keyboard.press('Escape');
  await page.mouse.move(8, 8);
  return data;
};
let pickAt = null;
// The cache's index, read from the page (only once the worker has made the database: opening it here first would make an empty one).
export const summaries = (page) => page.evaluate(async () => {
  if (!(await indexedDB.databases()).some((db) => db.name === 'idea-foundry-geometry')) return [];
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('idea-foundry-geometry');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('summaries')) { db.close(); resolve([]); return; }
      const all = db.transaction('summaries').objectStore('summaries').getAll();
      all.onsuccess = () => { db.close(); resolve(all.result); };
      all.onerror = () => reject(all.error);
    };
  });
});
const waitKept = async (page, test, what, timeout = 60000) => {
  const until = Date.now() + timeout;
  let list = [];
  while (Date.now() < until) { list = await summaries(page); if (test(list)) return list; await page.waitForTimeout(250); }
  throw new Error(`${what}: the cache holds ${JSON.stringify(list.map(({ length, kind, bytes }) => ({ length, kind, bytes })))}`);
};
// Change the stored entry of `length` steps in place (`how`: 'garbage' shape bytes, or 'truncated': half its bodies gone).
const damage = (page, length, how) => page.evaluate(([length, how]) => new Promise((resolve, reject) => {
  const request = indexedDB.open('idea-foundry-geometry');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const tx = db.transaction(['summaries', 'entries'], 'readwrite');
    const all = tx.objectStore('summaries').getAll();
    all.onsuccess = () => {
      const summary = all.result.find((item) => item.length === length && item.kind === 'result');
      if (!summary) { reject(new Error('no entry to damage')); return; }
      const get = tx.objectStore('entries').get(summary.id);
      get.onsuccess = () => {
        const entry = get.result;
        if (how === 'garbage') entry.bodies[3].brep = new Uint8Array(entry.bodies[3].brep.length).fill(42);
        else entry.bodies.length = Math.floor(entry.bodies.length / 2);
        tx.objectStore('entries').put(entry, summary.id);
      };
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  };
}), [length, how]);

// Open `file` and wait until it is open: its own "Opened" message (the page may already show a document of as many steps).
async function openFile(page, file, count) {
  await armFileChooser(page);
  await page.evaluate(() => { window.__openMark = window.__texts.length; });
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  const started = Date.now();
  await page.waitForFunction(() => window.__texts.slice(window.__openMark).some((item) => item.text.startsWith('Opened "')), null, { timeout: 240000, polling: 100 });
  await settled(page, count);
  return Date.now() - started;
}
const reloadKeys = async (page) => {
  const loaded = page.waitForEvent('load', { timeout: 60000 });
  const started = Date.now();
  await page.keyboard.press('Control+r');
  await loaded;
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 240000 });
  await settled(page, STEPS);
  return Date.now() - started;
};
const freshPage = async (context, origin, init = null) => {
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(origin);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
  return page;
};

export async function exerciseGeometryCache(context, { origin, mode, files, shots, track }) {
  await writeFile(files.project, serializeProject({ name: 'Cached blocks', features: drilledProject() }));
  await writeFile(files.changed, serializeProject({ name: 'Cached blocks', features: drilledProject({ diameter: 2.5 }) }));
  let page = track(await freshPage(context, origin));
  await since(page);

  // ---- 1. A cold open counts its steps while it runs ------------------------------------------------------------------------------
  const coldMs = await openFile(page, files.project, STEPS);
  let seen = await since(page);
  assert.equal(stepMessages(seen), STEPS, 'every replayed step announced its start');
  assert.ok(seen.replies.some((reply) => reply.phase === 'display'), 'and the meshing after the last one');
  const texts = seen.texts.map((item) => item.text);
  if (coldMs > 1500) assert.ok(texts.some((text) => new RegExp(`^Opening the project… step \\d+ of ${STEPS} · Esc stops it$`).test(text)), 'the status line counts the steps: ' + JSON.stringify(texts));
  // A step shown for more than two seconds is named in the meantime, by its name in the project being opened.
  seen.texts.forEach((item, index) => {
    const step = item.text.match(/ step (\d+) of \d+ · /)?.[1], next = seen.texts[index + 1];
    if (step && next && next.at - item.at > 2200) assert.match(next.text, new RegExp(` step ${step} of \\d+ \\(.+\\) · `), `step ${step} ran ${Math.round(next.at - item.at)} ms: ${JSON.stringify(texts)}`);
  });
  assert.ok(!texts.some((text) => /kept from last time/.test(text)), 'nothing was kept yet');
  const rebuilt = await model(page);
  assert.match(rebuilt.featureStates, /Cut does not remove material/, 'the last step failed');
  assert.equal(rebuilt.bodies, String(BODIES));
  if (mode === 'development') {
    // The development build keeps nothing; Ctrl+R rebuilds.
    await page.waitForTimeout(3000);
    assert.deepEqual(await summaries(page), [], 'the development build keeps no shapes');
    await reloadKeys(page);
    seen = await since(page);
    assert.equal(stepMessages(seen), STEPS, 'the reload rebuilt every step');
    assert.ok(seen.timings.every((t) => !t.kept), 'nothing came from a cache');
    assert.deepEqual(await model(page), rebuilt);
    return { coldMs };
  }
  const kept = await waitKept(page, (list) => list.some((s) => s.length === STEPS && s.kind === 'failure') && list.some((s) => s.length === BUILT && s.kind === 'result'), 'the failed document and its retry are kept');
  const entryBytes = kept.find((s) => s.kind === 'result').bytes;

  // ---- 2. Ctrl+R: back without replaying a step, exactly as it was ----------------------------------------------------------------
  const reloadMs = await reloadKeys(page);
  seen = await since(page);
  assert.equal(evaluations(seen), 2, 'the failed document, then the retry without its failed step');
  assert.equal(stepMessages(seen), 0, 'no step was replayed');
  assert.deepEqual(seen.timings, [{ cached: BUILT, replayed: 0, kept: BUILT }], 'the retry resumed from the kept shapes');
  assert.ok(seen.cache.some((note) => note.read?.kind === 'failure') && seen.cache.some((note) => note.read?.kind === 'result'), JSON.stringify(seen.cache));
  assert.match(await status(page).innerText(), new RegExp(`Reloaded · "Cached blocks" is back · ${STEPS} steps · shapes kept from last time`));
  const hit = await model(page);
  assert.deepEqual(hit, rebuilt, 'the same model as the rebuild: meshes, faces, edges, bodies, volumes, failed steps, Browser, a picked face');
  assert.ok(hit.picked, 'a face was picked');
  await page.screenshot({ path: `${shots}/${mode}-geometry-cache-hit.png` });

  // ---- 3. Section Analysis takes the engine's exact bodies; a box at the end costs that step alone --------------------------------
  await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click();
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sectionPicking === 'true');
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-offset').fill('10'); await page.locator('#section-offset').blur();
  await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy && (s.error || s.section); }, null, { timeout: 120000 });
  const section = await page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis));
  assert.equal(section.error, '');
  assert.equal(section.section.length, BODIES, 'every block is cut');
  seen = await since(page);
  assert.ok(seen.posts.some((post) => post.kind === 'exact-bodies') && seen.posts.some((post) => post.worker === 'analysis' && post.bodies), 'the exact bodies were handed over: ' + JSON.stringify(seen.posts));
  await page.locator('#solid-analysis-cancel').click();
  assert.equal(await page.locator('#solid-analysis-panel').isVisible(), false, 'the panel closed');
  await page.mouse.move(8, 8);
  await since(page);
  // A box on the XY plane (chosen in the Browser: the view is fitted to the model), drawn in front of the blocks.
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const first = await pointerTo(page, 'XY', [0, -80]), second = await pointerTo(page, 'XY', [60, -40]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await page.waitForSelector('#status[data-state="ready"]');
  await page.locator('#box-ok').click();
  await settled(page, STEPS + 1);
  seen = await since(page);
  // The previews and the Apply of the box resumed from the kept shapes: the box is the only step ever replayed.
  assert.ok(seen.timings.length && seen.timings.every((t) => t.cached >= BUILT && t.replayed <= 1), 'only the box was replayed: ' + JSON.stringify(seen.timings));
  assert.ok(seen.timings.some((t) => t.cached === BUILT && t.replayed === 1), 'on top of the kept shapes: ' + JSON.stringify(seen.timings));
  assert.equal(await status(page).getAttribute('data-bodies'), String(BODIES + 1));

  // ---- 4. The same file in a new page: as quick, and the status line says why ---------------------------------------------------------
  await page.close();
  page = track(await freshPage(context, origin));
  await since(page);
  const reopenMs = await openFile(page, files.project, STEPS);
  seen = await since(page);
  assert.equal(stepMessages(seen), 0, 'the reopened file replayed nothing');
  assert.match(await status(page).innerText(), new RegExp(`^Opened "Cached blocks" · ${STEPS} steps · shapes kept from last time`));
  assert.deepEqual(await model(page), rebuilt);

  // ---- 5. A changed document misses ----------------------------------------------------------------------------------------------------
  await since(page);
  await openFile(page, files.changed, STEPS);
  seen = await since(page);
  assert.ok(seen.timings.every((t) => t.kept === 0), 'a changed step 3 means no kept shapes fit: ' + JSON.stringify(seen.timings));
  assert.ok(stepMessages(seen) >= BUILT - 3, 'the changed document was rebuilt from (almost) the start');
  await page.close();

  // ---- 6. Another engine build misses ----------------------------------------------------------------------------------------------
  page = track(await freshPage(context, origin, () => { window.__geometryCacheOptions = { worthMs: 0, engine: 'another build' }; }));
  await since(page);
  await openFile(page, files.project, STEPS);
  seen = await since(page);
  assert.equal(stepMessages(seen), STEPS, 'another engine rebuilds every step');
  assert.ok(!seen.cache.some((note) => note.read), 'and reads nothing');
  await page.close();

  // ---- 7. A damaged entry is deleted and the project rebuilt, with the same model ----------------------------------------------------
  for (const how of ['garbage', 'truncated']) {
    page = track(await freshPage(context, origin));
    await waitKept(page, (list) => list.some((s) => s.length === BUILT && s.kind === 'result'), `before damaging (${how})`);
    await damage(page, BUILT, how);
    await page.close();
    page = track(await freshPage(context, origin));
    await since(page);
    await openFile(page, files.project, STEPS);
    seen = await since(page);
    assert.ok(seen.cache.some((note) => note.rejected), `the ${how} entry was refused: ${JSON.stringify(seen.cache)}`);
    assert.ok(stepMessages(seen) >= BUILT, `and the project rebuilt (${how})`);
    assert.deepEqual(await model(page), rebuilt, `the rebuilt model is the same (${how})`);
    assert.doesNotMatch(await status(page).innerText(), /kept from last time/);
    await waitKept(page, (list) => list.some((s) => s.length === BUILT && s.kind === 'result'), `the rebuilt project is kept again (${how})`);
    await page.close();
  }
  return { coldMs, reloadMs, reopenMs, entryBytes };
}

// ---- Several documents (tabs), each with its own engine, sharing the one cache ------------------------------------------------------
// Synthetic projects of `blocks` drilled blocks of `holes` holes each (blocks × (holes + 1) steps), starting at `u0`.
export function blocksProject({ blocks, holes, u0 = 0 }) {
  const features = [];
  let id = 0;
  for (let block = 0; block < blocks; block++) {
    const u = u0 + block * PITCH;
    features.push({ id: `f${++id}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: SIZE, width: SIZE, height: SIZE });
    for (let hole = 0; hole < holes; hole++) features.push({ id: `f${++id}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: u + 4 + (hole % 4) * 4, v: 6 + Math.floor(hole / 4) * 8, diameter: 2, height: SIZE + 5 });
  }
  return features;
}
const tabList = (page) => page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => ({
  id: tab.dataset.doc, name: tab.querySelector('.doc-tab-name').textContent, active: tab.getAttribute('aria-selected') === 'true', busy: tab.dataset.busy === 'true',
})));
const shownTab = async (page) => (await tabList(page)).find((tab) => tab.active);
const showTab = async (page, id) => {
  await page.locator(`#doc-tabs .doc-tab[data-doc="${id}"] .doc-tab-name`).click();
  await page.waitForFunction((expected) => document.querySelector('#status').dataset.document === expected, id, { timeout: 30000 });
};
// The shown document's model as the page shows it (the engine's last mesh may be another tab's).
const shownModel = (page) => page.evaluate(() => {
  const s = document.querySelector('#status').dataset;
  return {
    features: JSON.parse(s.features || '[]').length, featureStates: s.featureStates ?? null, timelinePosition: s.timelinePosition ?? null, bodies: s.bodies ?? null, volume: s.volume ?? null,
    triangles: document.querySelector('canvas').dataset.triangles ?? null, tree: [...document.querySelectorAll('#browser .body-row')].map((row) => row.textContent.trim().replace(/\s+/g, ' ')),
  };
});
// Cache notes seen since the last since() (not consumed).
const notesNow = (page) => page.evaluate(() => globalThis.__geometryCacheLog ?? []);
const waitNote = async (page, test, what, timeout = 60000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) { if ((await notesNow(page)).some(test)) return; await page.waitForTimeout(200); }
  throw new Error(`${what}: the cache said ${JSON.stringify(await notesNow(page))}`);
};
// Open `file` with Ctrl+O; it comes into a new tab (the shown one is not an untouched Untitled). Resolves once that tab exists.
async function startOpen(page, file) {
  await armFileChooser(page);
  const before = (await tabList(page)).length;
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  await page.waitForFunction((count) => document.querySelectorAll('#doc-tabs .doc-tab').length === count + 1, before, { timeout: 30000 });
  return shownTab(page);
}
const texts = (page, from) => page.evaluate((mark) => window.__texts.slice(mark).map((item) => item.text), from);
const textMark = (page) => page.evaluate(() => window.__texts.length);
const readingLocks = (page) => page.evaluate(async () => ((await navigator.locks.query()).held ?? []).map((lock) => lock.name).filter((name) => name.includes(':reading:')));

export async function exerciseCacheAcrossTabs(context, { origin, files, track }) {
  const one = blocksProject({ blocks: 3, holes: 5 }), two = blocksProject({ blocks: 4, holes: 3, u0: 200 }), big = blocksProject({ blocks: 24, holes: 8, u0: 500 });
  await writeFile(files.one, serializeProject({ name: 'Tab one', features: one }));
  await writeFile(files.two, serializeProject({ name: 'Tab two', features: two }));
  await writeFile(files.big, serializeProject({ name: 'Slow tab', features: big }));
  const page = track(await freshPage(context, origin));
  await since(page);
  const notes = {};

  // ---- 1. Two tabs, each kept; Ctrl+R brings both back from the kept shapes, as they were ---------------------------------------
  await openFile(page, files.one, one.length);
  const tabOne = await shownTab(page);
  const modelOne = await shownModel(page);
  await waitNote(page, (note) => note.written?.steps === one.length, 'tab one is kept');
  await startOpen(page, files.two);
  await settled(page, two.length);
  const tabTwo = await shownTab(page);
  assert.notEqual(tabTwo.id, tabOne.id, 'the second file has a tab of its own');
  const modelTwo = await shownModel(page);
  await waitNote(page, (note) => note.written?.steps === two.length, 'tab two is kept');
  await since(page);
  const loaded = page.waitForEvent('load', { timeout: 60000 });
  await page.keyboard.press('Control+r');
  await loaded;
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 240000 });
  await settled(page, two.length);
  let back = await tabList(page);
  assert.deepEqual(back.map((tab) => tab.name), ['Tab one', 'Tab two'], 'both tabs are back, in order');
  assert.equal(back[1].active, true, 'the same tab is shown');
  let seen = await since(page);
  assert.deepEqual(seen.cache.filter((note) => note.read).map((note) => note.read.steps).sort((a, b) => a - b), [two.length, one.length].sort((a, b) => a - b), 'each document was read from the kept shapes: ' + JSON.stringify(seen.cache));
  assert.equal(stepMessages(seen), 0, 'no step of either was replayed');
  assert.ok(seen.timings.length >= 2 && seen.timings.every((t) => t.replayed === 0 && t.kept > 0), 'both resumed from the kept shapes: ' + JSON.stringify(seen.timings));
  assert.deepEqual(await shownModel(page), modelTwo, 'tab two is as it was');
  await showTab(page, back[0].id);
  await settled(page, one.length);
  assert.deepEqual(await shownModel(page), modelOne, 'tab one is as it was');
  const [first, second] = back;

  // ---- 2. Progress belongs to the shown document ----------------------------------------------------------------------------------
  // A slow Open in a new tab counts its steps; the user moves to another tab meanwhile: nothing of it is shown there; back on its tab
  // its own count is shown at once; and when it finishes in the background, the shown tab's status line says nothing of it.
  await since(page);
  const slow = await startOpen(page, files.big);
  const counting = new RegExp(`step \\d+ of ${big.length}\\b`);
  await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector('#status').textContent), counting.source, { timeout: 60000, polling: 50 });
  await showTab(page, first.id);
  let mark = await textMark(page);
  await page.waitForTimeout(1500);
  assert.equal((await tabList(page)).find((tab) => tab.id === slow.id).busy, true, 'the slow Open is still running (else this check proves nothing)');
  let shownTexts = await texts(page, mark);
  assert.ok(!shownTexts.some((text) => counting.test(text) || /Opening the project/.test(text)), 'another document\'s progress is not shown: ' + JSON.stringify(shownTexts));
  assert.doesNotMatch(await status(page).innerText(), /Opening the project/);
  await showTab(page, slow.id);
  const onReturn = await status(page).innerText();
  // Its own progress: still counting steps, or (on a slower host, once the last step is done) preparing the display.
  assert.match(onReturn, new RegExp(`^Opening the project… (step \\d+ of ${big.length}( \\(.+\\))?|preparing the display) · Esc stops it`), 'back on its tab, its own count at once: ' + onReturn);
  await showTab(page, second.id);
  mark = await textMark(page);
  await page.waitForFunction((id) => document.querySelector(`#doc-tabs .doc-tab[data-doc="${id}"]`)?.dataset.busy === 'false', slow.id, { timeout: 240000, polling: 100 });
  await page.waitForTimeout(500);
  shownTexts = await texts(page, mark);
  assert.ok(!shownTexts.some((text) => counting.test(text) || /Opening the project|^Opened "/.test(text)), 'an Open that finishes in the background writes nothing to the shown status line: ' + JSON.stringify(shownTexts));
  assert.equal((await shownModel(page)).features, two.length, 'tab two is still shown');
  await showTab(page, slow.id);
  await settled(page, big.length);
  await page.locator(`#doc-tabs .doc-tab[data-doc="${slow.id}"] .doc-tab-close`).click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });

  // ---- 3. The same file opened again (from the file input there is no file handle to tell it is open): a second tab, from the kept
  // shapes, the same model; then a tab closed while its Open is being served from them ------------------------------------------------
  await showTab(page, first.id);
  await since(page);
  await startOpen(page, files.one);
  await settled(page, one.length);
  seen = await since(page);
  assert.ok(seen.cache.some((note) => note.read?.steps === one.length) && stepMessages(seen) === 0, 'the second copy came from the kept shapes: ' + JSON.stringify(seen.cache));
  assert.match(await status(page).innerText(), /^Opened "Tab one" · \d+ steps · shapes kept from last time/);
  assert.deepEqual(await shownModel(page), modelOne, 'the same model as the first copy');
  const copy = await shownTab(page);
  await page.locator(`#doc-tabs .doc-tab[data-doc="${copy.id}"] .doc-tab-close`).click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
  await since(page);
  const closing = await startOpen(page, files.one);
  await page.waitForFunction(() => (globalThis.__replies ?? []).some((reply) => reply.phase === 'cache'), null, { timeout: 30000, polling: 10 }).catch(() => {});
  await page.locator(`#doc-tabs .doc-tab[data-doc="${closing.id}"] .doc-tab-close`).click();
  if (await page.locator('#close-document-dialog').isVisible()) await page.locator('#close-document-discard').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
  const until = Date.now() + 10000;
  while ((await readingLocks(page)).length && Date.now() < until) await page.waitForTimeout(100);
  assert.deepEqual(await readingLocks(page), [], 'a closed tab\'s engine holds no lock on an entry');
  assert.equal((await shownTab(page)).id, second.id, 'its left neighbour is shown');
  await settled(page, two.length);
  assert.deepEqual(await shownModel(page), modelTwo, 'and is unchanged');
  await showTab(page, first.id);
  await settled(page, one.length);
  assert.deepEqual(await shownModel(page), modelOne, 'the tab it was opened from is unchanged');
  seen = await since(page);
  notes.closedWhileReading = seen.cache;
  // Opened once more: the model is right whether its entry survived the close or was let go (and rebuilt).
  await startOpen(page, files.one);
  await settled(page, one.length);
  assert.deepEqual(await shownModel(page), modelOne, 'reopened after the close: the same model');
  seen = await since(page);
  notes.afterClose = { read: seen.cache.some((note) => note.read?.steps === one.length), replayed: stepMessages(seen) };
  const extra = await shownTab(page);
  await page.locator(`#doc-tabs .doc-tab[data-doc="${extra.id}"] .doc-tab-close`).click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });

  // ---- 4. Restart Geometry Engine in one tab deletes the cache at once, though the other tab's engine has it open; that engine still
  // keeps and later serves its document ------------------------------------------------------------------------------------------------
  await showTab(page, first.id);
  assert.ok((await summaries(page)).length > 0, 'something is kept before the restart');
  const restartAt = Date.now();
  await page.evaluate(() => document.querySelector('#restart-kernel').click());
  const emptied = Date.now() + 10000;
  let kept = await summaries(page);
  while (kept.length && Date.now() < emptied) { await page.waitForTimeout(50); kept = await summaries(page); }
  const deletedMs = Date.now() - restartAt;
  assert.deepEqual(kept, [], 'the kept shapes are deleted, not held up by the other engine\'s connection');
  assert.ok(deletedMs < 5000, `deleted in ${deletedMs} ms`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
  assert.match(await status(page).innerText(), /restarted, and the shapes kept on this computer were cleared/);
  await showTab(page, second.id);
  await since(page);
  // A box (on the XZ plane, picked in the Browser) at the end of its timeline.
  await startToEdit(page, { a: [-12, 0], b: [-4, 6], plane: 'XZ' });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
  await page.locator('#box-ok').click();
  await settled(page, two.length + 1);
  const modelChanged = await shownModel(page);
  await waitNote(page, (note) => note.written?.steps === two.length + 1, 'the other tab\'s engine keeps its document after the restart');
  await waitKept(page, (list) => list.some((s) => s.length === two.length + 1 && s.kind === 'result'), 'its entry is in the new database');
  assert.ok(!(await notesNow(page)).some((note) => note.off || note.dropped), 'and its cache stayed on: ' + JSON.stringify(await notesNow(page)));
  await since(page);
  const reloaded = page.waitForEvent('load', { timeout: 60000 });
  await page.keyboard.press('Control+r');
  await reloaded;
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 240000 });
  await settled(page, two.length + 1);
  seen = await since(page);
  assert.ok(seen.cache.some((note) => note.read?.steps === two.length + 1), 'what it kept after the restart serves again: ' + JSON.stringify(seen.cache));
  assert.deepEqual(await shownModel(page), modelChanged, 'tab two is as it was');
  back = await tabList(page);
  await showTab(page, back[0].id);
  await settled(page, one.length);
  assert.deepEqual(await shownModel(page), modelOne, 'tab one (rebuilt: the restart deleted its shapes) is as it was');
  await page.close();
  return { deletedMs, ...notes };
}
