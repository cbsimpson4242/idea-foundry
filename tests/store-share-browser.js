// Shared geometry through the project store (geometry-share.js; production build, a real deploy/store.py behind serve.py), with two
// browser contexts as two computers (each its own IndexedDB, so its own geometry cache):
// - the first opens a store project (its document is then the saved one), builds it, keeps its shapes and uploads them to the store
//   in the background, with the save they were built from and its label;
// - the second opens the same project and is served from the store: the evaluator replays no step, the download is reported as
//   progress ({ phase: 'fetch' }) of that open, the status says where the shapes came from, the model is the first one's, and
//   nothing is uploaded back;
// - a project the store keeps no shapes for is rebuilt as before;
// - a document with sketch text opens from the store's shapes in a fresh browser whose engine has no font yet: the shapes are
//   fetched and read (the read's mark taken down) while its font files are held back (reading them needs no font), and the
//   evaluation waits for the fonts only before it evaluates: no step replayed, the same model; Rebuild From Scratch of it on a
//   fresh engine that must fetch its fonts again answers a request sent right behind it only after the rebuild;
// - a computer whose download of the shapes arrives damaged rebuilds the document, and the status line says once that the store's
//   shapes were not used, with the way to replace them (Engine ▸ Rebuild From Scratch);
// - an upload held back on the way to the store delays neither Save nor closing the document, and keeps nothing in the store;
// - a third computer closes the document while its shapes are downloading: the transfer stops, nothing is shown as an error and
//   nothing changes in the store, and opening it again is served from the store.
// The page lowers the "worth keeping" threshold to 0 ms (cacheInitScript), so a small project is kept and shared.
import assert from 'node:assert/strict';
import { createStoreClient } from '../src/store-client.js';
import { cacheInitScript, drilledProject } from './geometry-cache-browser.js';
import { idle, openFromPanel, seed } from './linked-parts-browser.js';
import { storeInitScript } from './project-store-browser.js';
import { rectangle } from './sketch-fixtures.js';
import { createText } from '../src/sketch-text-edit.js';
import { emptySketch } from '../src/sketch-model.js';

// The drilled blocks of the geometry cache suite without their failing last step: 111 steps that all build.
const FEATURES = drilledProject().slice(0, -1);

// A block engraved with text (sketch-text-kernel.test.js): the evaluation needs the Cantarell font files.
function textProject() {
  const made = createText({ ...emptySketch({ origin: 'XY' }), id: 'f3' }, { at: [6, 6], font: 'Cantarell', height: 6, text: 'IF 19' });
  assert.ok(made.ok, made.error);
  return [rectangle(60, 20, { id: 'f1' }), { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 10 },
    made.sketch, { id: 'f4', type: 'profile-extrude', sketch: 'f3', profiles: [`text:${made.id}`], distance: 2, operation: 'cut' }];
}
const TEXT = textProject();
const isFont = (url) => /\.(ttf|otf|woff2?)(\?|$)/.test(new URL(url).pathname);

// What the page saw since the last call: the engine's timings (?timing), its progress phases and the cache's notes.
const take = (page) => page.evaluate(() => {
  const grab = (name) => { const all = globalThis[name] ?? []; globalThis[name] = []; return all; };
  return { timings: grab('__kernelTimings').map((t) => ({ cached: t.cached, replayed: Object.keys(t.steps).length, kept: t.kept ?? 0 })), phases: grab('__replies').map((reply) => reply.phase).filter(Boolean), cache: grab('__geometryCacheLog') };
});
// Open a project from the Projects panel without waiting for it to finish.
const startOpen = async (page, name) => {
  if (!await page.locator('#projects-panel').isVisible()) { await page.locator('#viewport').focus(); await page.keyboard.press('Control+o'); }
  await page.locator('#projects-panel').waitFor({ state: 'visible' });
  const row = page.locator('#projects-list li[role="option"]').filter({ has: page.locator('.projects-name', { hasText: new RegExp(`^${name}$`) }) });
  await row.click();
  await page.waitForFunction((text) => document.querySelector('#projects-detail h3')?.textContent === text, name, { timeout: 30000 });
  await page.locator('#projects-detail button[data-action="open"]').click();
};
const waitNote = (page, test, what, timeout = 120000) => page.waitForFunction((source) => (globalThis.__geometryCacheLog ?? []).some(new Function('note', `return (${source})(note);`)), test.toString(), { timeout, polling: 200 })
  .catch(async () => { throw new Error(`${what}: ${JSON.stringify(await page.evaluate(() => globalThis.__geometryCacheLog ?? null))}`); });
// The model as the page shows it: every body's exact volume and bounds, and the mesh the engine sent.
const model = (page) => page.evaluate(() => {
  const mesh = globalThis.__kernelLastMesh;
  const hash = (array) => { let h = 0x811c9dc5; const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193); return `${array.length}:${(h >>> 0).toString(16)}`; };
  const s = document.querySelector('#status').dataset;
  return { volumes: s.bodyVolumes ?? null, bounds: s.bodyBounds ?? null, arrays: mesh ? [hash(mesh.vertices), hash(mesh.normals), hash(mesh.triangles)] : null, faces: mesh ? JSON.stringify(mesh.faces) : null };
});

export async function exerciseStoreShare(browser, { origin, storeOrigin, track, log }) {
  const client = createStoreClient({ base: `${storeOrigin}/api/store/` });
  const { id } = await seed(client, 'Drilled blocks', FEATURES);
  await seed(client, 'Lone plate', FEATURES.slice(0, 5));
  const engraved = await seed(client, 'Engraved plate', TEXT);
  const held = await seed(client, 'Busy plate', FEATURES.slice(0, 20));
  const computer = async (machine) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript(storeInitScript, { machine });
    await context.addInitScript(cacheInitScript);
    const page = track(await context.newPage());
    await page.goto(`${origin}/?timing`);
    await page.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
    await page.waitForFunction(() => document.documentElement.dataset.store === 'on', null, { timeout: 60000 });
    await take(page);
    return { context, page };
  };
  const contexts = [];
  try {
    // ---- The first computer builds the project and uploads its shapes ---------------------------------------------------------
    const first = await computer('First PC');
    contexts.push(first.context);
    await openFromPanel(first.page, 'Drilled blocks');
    await idle(first.page, FEATURES.length);
    await waitNote(first.page, (note) => note.shared?.uploaded?.steps === 111, 'the first computer uploads the shapes it built');
    let seen = await take(first.page);
    assert.ok(seen.timings.some((timing) => timing.replayed === FEATURES.length), `the first computer built every step: ${JSON.stringify(seen.timings)}`);
    assert.ok(!seen.phases.includes('fetch'), 'nothing was in the store to fetch');
    const uploaded = seen.cache.find((note) => note.shared?.uploaded).shared.uploaded;
    const stored = await client.geometryEntries(id);
    assert.equal(stored.entries.length, 1);
    assert.equal(stored.entries[0].steps, FEATURES.length);
    assert.equal(stored.entries[0].machine, 'First PC');
    assert.equal(stored.entries[0].bytes, uploaded.bytes);
    const built = await model(first.page);
    log(`the first computer built ${FEATURES.length} steps and uploaded their shapes (${uploaded.bytes} bytes sent, ${uploaded.size} decoded, ${uploaded.ms} ms)`);

    // ---- The second computer opens the same project: served from the store, no step replayed -------------------------------------
    const second = await computer('Second PC');
    contexts.push(second.context);
    await openFromPanel(second.page, 'Drilled blocks');
    await idle(second.page, FEATURES.length);
    seen = await take(second.page);
    const fetched = seen.cache.find((note) => note.shared?.fetched)?.shared.fetched;
    assert.ok(fetched && fetched.steps === FEATURES.length && fetched.bytes === uploaded.bytes, `fetched from the store: ${JSON.stringify(seen.cache)}`);
    assert.ok(seen.cache.some((note) => note.read?.kind === 'result' && note.read.steps === FEATURES.length), 'read by the cache as one of its own');
    assert.ok(seen.timings.length >= 1 && seen.timings.every((timing) => timing.replayed === 0), `no step was replayed: ${JSON.stringify(seen.timings)}`);
    assert.ok(seen.timings.some((timing) => timing.kept === FEATURES.length), `every step came from the fetched shapes: ${JSON.stringify(seen.timings)}`);
    const fetches = seen.phases.filter((phase) => phase === 'fetch').length;
    assert.ok(fetches >= 2, `the download was reported as the open's progress: ${JSON.stringify(seen.phases)}`);
    assert.ok(!seen.phases.includes('step'), 'and no step was reported as built');
    assert.deepEqual(await model(second.page), built, 'the model is the one the first computer built');
    const said = await second.page.locator('#status').textContent();
    assert.match(said, /shapes from First PC \(save 1\)/, `the status says where the shapes came from: ${said}`);
    await second.page.waitForTimeout(2500);
    seen = await take(second.page);
    assert.ok(!seen.cache.some((note) => note.shared?.uploaded), 'nothing is uploaded back');
    assert.equal((await client.geometryEntries(id)).entries.length, 1);
    log(`the second computer opened it from the store without replaying a step (${fetched.bytes} bytes in ${fetched.ms} ms), the same model`);

    // ---- A project the store keeps no shapes for is built as before ------------------------------------------------------------
    await second.page.locator('#doc-new').click();
    await second.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
    await openFromPanel(second.page, 'Lone plate');
    await idle(second.page, 5);
    seen = await take(second.page);
    assert.ok(!seen.cache.some((note) => note.shared?.fetched), 'nothing was fetched');
    assert.ok(seen.timings.some((timing) => timing.replayed === 5), `built: ${JSON.stringify(seen.timings)}`);
    log('a project the store keeps no shapes for is built as before');

    // ---- Sketch text: opened from the store by an engine that has no font yet --------------------------------------------------
    await first.page.locator('#doc-new').click();
    await first.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
    await openFromPanel(first.page, 'Engraved plate');
    await idle(first.page, TEXT.length);
    await waitNote(first.page, (note) => note.shared?.uploaded?.steps === 4, 'the first computer uploads the engraved plate');
    await take(first.page);
    const engravedModel = await model(first.page);
    assert.equal((await client.geometryEntries(engraved.id)).entries.length, 1);
    const reader = await computer('Text PC');
    contexts.push(reader.context);
    const fonts = [];
    reader.page.on('request', (request) => { if (isFont(request.url())) fonts.push(request.url()); });
    assert.deepEqual(fonts, [], 'no font is loaded before the document is opened');
    // The font files are held back until the engine has fetched and read the store's shapes (and taken down the mark of that read,
    // { shared: { read } }): neither waits for the fonts; only the evaluation does.
    let entryAsked = null, fontsSent = null, releaseFonts;
    const fontsHeld = new Promise((done) => { releaseFonts = done; });
    reader.page.on('request', (request) => { if (request.method() === 'GET' && /\/geometry-cache\/[^/?]+$/.test(new URL(request.url()).pathname)) entryAsked ??= Date.now(); });
    await reader.context.route((url) => isFont(url.href), async (route) => { await fontsHeld; fontsSent ??= Date.now(); await route.continue(); });
    await startOpen(reader.page, 'Engraved plate');
    await waitNote(reader.page, (note) => Boolean(note.shared?.read), 'the shapes were read, and the read\'s mark taken down, while the fonts were held back', 60000);
    const heldMs = Date.now() - entryAsked;
    releaseFonts();
    await reader.page.locator('#projects-panel').waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
    await idle(reader.page, TEXT.length);
    seen = await take(reader.page);
    assert.ok(fonts.length >= 1, 'the engine waited for its font files');
    assert.ok(entryAsked && fontsSent && entryAsked < fontsSent, `the shapes were fetched while the fonts were on their way (entry asked ${entryAsked}, fonts sent ${fontsSent})`);
    assert.ok(seen.cache.some((note) => note.shared?.fetched?.steps === TEXT.length), `fetched from the store: ${JSON.stringify(seen.cache)}`);
    assert.ok(seen.timings.length >= 1 && seen.timings.every((timing) => timing.replayed === 0), `no step was replayed: ${JSON.stringify(seen.timings)}`);
    assert.deepEqual(await model(reader.page), engravedModel, 'the engraved plate the first computer built');
    assert.match(await reader.page.locator('#status').textContent(), /shapes from First PC \(save 1\)/);
    log(`a document with sketch text opens from the store's shapes in a browser that had no font yet: fetched and read (the read's mark down) while its ${fonts.length} font file(s) were held back (${heldMs} ms after the entry was asked for), no step replayed`);

    // ---- Rebuild From Scratch of the document with text: a request sent right behind it is answered after it ---------------------
    // The fresh engine has no font: the rebuild waits for them, then deletes this computer's entries before it builds. A second
    // request to the same engine waits for all of it (the worker's queue holds), so it can never run, or read kept shapes, between.
    await reader.page.evaluate(() => { window.__replies = []; window.__probeRebuild = true; });
    await reader.page.evaluate(() => document.querySelector('#rebuild-from-scratch').click());
    await reader.page.waitForFunction(() => /Rebuilt from scratch/.test(document.querySelector('#status').textContent), null, { timeout: 120000 });
    await reader.page.waitForFunction(() => (window.__replies ?? []).some((reply) => reply.id === -1 && reply.type !== 'progress'), null, { timeout: 60000 });
    const order = await reader.page.evaluate(() => ({ probe: window.__probe, answers: window.__replies.filter((reply) => reply.id !== null && reply.type !== 'progress').map((reply) => [reply.id, reply.type]) }));
    assert.ok(order.probe, 'the second request was sent behind the rebuild');
    const at = (wanted) => order.answers.findIndex(([answered]) => answered === wanted);
    assert.ok(at(order.probe.rebuild) >= 0 && at(order.probe.rebuild) < at(-1), `the rebuild is answered first: ${JSON.stringify(order)}`);
    assert.deepEqual(order.answers[at(order.probe.rebuild)][1], 'mesh', 'the rebuild built the document');
    await idle(reader.page, TEXT.length);
    assert.deepEqual(await model(reader.page), engravedModel, 'the same engraved plate');
    // Its build replaces the store's entry (before the next computer opens the document).
    await waitNote(reader.page, (note) => note.shared?.uploaded?.steps === 4, 'the rebuilt engraved plate replaces the store\'s entry');
    await take(reader.page);
    log('Rebuild From Scratch of a document with text, its fonts to be fetched again: a request sent right behind it is answered after the rebuild');

    // ---- The download arrives damaged: rebuilt here, and the status says the store's shapes were not used ---------------------------
    const damaged = await computer('Damaged PC');
    contexts.push(damaged.context);
    await damaged.context.route('**/api/store/projects/*/geometry-cache/*', async (route) => {
      if (route.request().method() !== 'GET') { await route.continue(); return; }
      const response = await route.fetch();
      const body = await response.body();
      body[Math.floor(body.length / 2)] ^= 0xff;
      await route.fulfill({ response, body });
    });
    await openFromPanel(damaged.page, 'Engraved plate');
    await idle(damaged.page, TEXT.length);
    seen = await take(damaged.page);
    assert.ok(seen.timings.some((timing) => timing.replayed === TEXT.length), `rebuilt here: ${JSON.stringify(seen.timings)}`);
    assert.ok(!seen.cache.some((note) => note.shared?.rejected || note.shared?.crashed), 'damaged on the way says nothing against the entry');
    const unusedSaid = await damaged.page.locator('#status').textContent();
    assert.match(unusedSaid, /the project store's shapes were not used \(the entry arrived damaged; it is tried again when the document is next opened\); Engine ▸ Rebuild From Scratch replaces them/, unusedSaid);
    assert.equal((await client.geometryEntries(engraved.id)).entries.length, 1, 'the store keeps its entry');
    log(`a download that arrives damaged is rebuilt here, and the status says so once: "${unusedSaid.slice(unusedSaid.indexOf('the project store'))}"`);

    // ---- An upload held back delays neither Save nor closing the document ---------------------------------------------------------
    const busy = await computer('Busy PC');
    contexts.push(busy.context);
    const puts = [];
    await busy.context.route('**/api/store/projects/*/geometry-cache/*', (route) => (route.request().method() === 'PUT' ? puts.push(route) : route.continue()));
    await openFromPanel(busy.page, 'Busy plate');
    await idle(busy.page, 20);
    for (const end = Date.now() + 60000; !puts.length; await busy.page.waitForTimeout(100)) {
      if (Date.now() > end) throw new Error(`the upload never started: ${JSON.stringify(await take(busy.page))}`);
    }
    // A change (the last step renamed), then Save while the upload is still on its way.
    await busy.page.locator('.timeline-feature').last().focus();
    await busy.page.keyboard.press('F2');
    await busy.page.locator('#timeline-rename-input').fill('Held upload');
    await busy.page.keyboard.press('Enter');
    await busy.page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name === 'Held upload', null, { timeout: 30000 });
    await idle(busy.page, 20);
    const saving = Date.now();
    await busy.page.locator('#viewport').focus();
    await busy.page.keyboard.press('Control+s');
    await busy.page.waitForFunction(() => /Saved "Busy plate" · save 2/.test(document.querySelector('#status').textContent), null, { timeout: 15000 })
      .catch(async () => { throw new Error(`Save waited for the upload: ${await busy.page.locator('#status').textContent()}`); });
    const savedMs = Date.now() - saving;
    assert.equal(puts.length >= 1 && (await client.geometryEntries(held.id)).entries.length, 0, 'the upload is still held back');
    // Close the document (another tab stays open): at once, and its upload goes with its engine.
    const busyDoc = await busy.page.evaluate(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"]')?.dataset.doc);
    await busy.page.locator('#doc-new').click();
    await busy.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
    await busy.page.locator(`#doc-tabs .doc-tab[data-doc="${busyDoc}"]`).click();
    await busy.page.waitForFunction((doc) => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"]')?.dataset.doc === doc, busyDoc, { timeout: 30000 });
    const closeStarted = Date.now();
    await busy.page.locator(`#doc-tabs .doc-tab[data-doc="${busyDoc}"] .doc-tab-close`).click();
    await busy.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 1, null, { timeout: 15000 });
    const closedMs = Date.now() - closeStarted;
    assert.equal(await busy.page.locator('dialog[open]').count(), 0, 'no dialog');
    for (const route of puts.splice(0)) await route.abort().catch(() => {});
    await busy.page.waitForTimeout(500);
    assert.deepEqual((await client.geometryEntries(held.id)).entries, [], 'nothing from the stopped upload is kept');
    assert.ok(savedMs < 5000 && closedMs < 5000, `Save took ${savedMs} ms and Close ${closedMs} ms with an upload held back`);
    log(`an upload held back delays neither Save (${savedMs} ms) nor closing the document (${closedMs} ms), and keeps nothing in the store`);

    // ---- Closing the document while its shapes download ----------------------------------------------------------------------
    const third = await computer('Third PC');
    contexts.push(third.context);
    const cdp = await third.context.newCDPSession(third.page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 4e6 / 8, uploadThroughput: 4e6 / 8 });
    await third.page.locator('#doc-new').click();
    await third.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
    const before = (await client.geometryEntries(id)).entries;
    await third.page.evaluate(() => { globalThis.__replies = []; });
    await startOpen(third.page, 'Drilled blocks');
    await third.page.waitForFunction(() => (globalThis.__replies ?? []).some((reply) => reply.phase === 'fetch'), null, { timeout: 120000 });
    const closing = await third.page.evaluate(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"]')?.dataset.doc);
    await third.page.locator(`#doc-tabs .doc-tab[data-doc="${closing}"] .doc-tab-close`).click();
    await third.page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 1, null, { timeout: 30000 });
    await third.page.waitForTimeout(2000);
    seen = await take(third.page);
    assert.ok(!seen.cache.some((note) => note.shared?.fetched || note.shared?.rejected || note.shared?.crashed), `the transfer stopped and nothing was judged: ${JSON.stringify(seen.cache)}`);
    assert.deepEqual((await client.geometryEntries(id)).entries.map((entry) => entry.sha256), before.map((entry) => entry.sha256), 'nothing changed in the store');
    assert.equal(await third.page.locator('#status').getAttribute('data-state'), 'ready');
    assert.equal(await third.page.locator('dialog[open]').count(), 0, 'no dialog');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await openFromPanel(third.page, 'Drilled blocks');
    await idle(third.page, FEATURES.length);
    seen = await take(third.page);
    assert.ok(seen.cache.some((note) => note.shared?.fetched?.steps === FEATURES.length), `opened again, it is served from the store: ${JSON.stringify(seen.cache)}`);
    assert.ok(seen.timings.every((timing) => timing.replayed === 0), JSON.stringify(seen.timings));
    log('closing the document while its shapes download stops the transfer and changes nothing; opening it again is served from the store');

    // ---- Rebuild From Scratch: every step built again here, and this computer's build replaces the store's entry ------------------
    await third.page.evaluate(() => document.querySelector('#rebuild-from-scratch').click());
    await third.page.waitForFunction(() => /Rebuilt from scratch/.test(document.querySelector('#status').textContent), null, { timeout: 240000 });
    await idle(third.page, FEATURES.length);
    seen = await take(third.page);
    assert.ok(seen.timings.some((timing) => timing.replayed === FEATURES.length), `every step was built again: ${JSON.stringify(seen.timings)}`);
    assert.ok(!seen.cache.some((note) => note.shared?.fetched || note.read), 'neither kept nor shared shapes were read');
    assert.deepEqual(await model(third.page), built, 'the same model');
    await waitNote(third.page, (note) => note.shared?.uploaded?.steps === 111, 'the rebuilt shapes replace the store\'s entry');
    const replaced = (await client.geometryEntries(id)).entries;
    assert.equal(replaced.length, 1);
    assert.equal(replaced[0].machine, 'Third PC');
    log('Rebuild From Scratch builds every step again without kept or shared shapes, and its build replaces the store\'s entry');
  } finally {
    for (const context of contexts) await context.close();
  }
}
