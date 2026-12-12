// Shared geometry through the project store (geometry-share.js; production build, a real deploy/store.py behind serve.py), with two
// browser contexts as two computers (each its own IndexedDB, so its own geometry cache):
// - the first opens a store project (its document is then the saved one), builds it, keeps its shapes and uploads them to the store
//   in the background, with the save they were built from and its label;
// - the second opens the same project and is served from the store: the evaluator replays no step, the download is reported as
//   progress ({ phase: 'fetch' }) of that open, the status says where the shapes came from, the model is the first one's, and
//   nothing is uploaded back;
// - a project the store keeps no shapes for is rebuilt as before;
// - a third computer closes the document while its shapes are downloading: the transfer stops, nothing is shown as an error and
//   nothing changes in the store, and opening it again is served from the store.
// The page lowers the "worth keeping" threshold to 0 ms (cacheInitScript), so a small project is kept and shared.
import assert from 'node:assert/strict';
import { createStoreClient } from '../src/store-client.js';
import { cacheInitScript, drilledProject } from './geometry-cache-browser.js';
import { idle, openFromPanel, seed } from './linked-parts-browser.js';
import { storeInitScript } from './project-store-browser.js';

// The drilled blocks of the geometry cache suite without their failing last step: 111 steps that all build.
const FEATURES = drilledProject().slice(0, -1);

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
    assert.ok(!seen.cache.some((note) => note.shared?.fetched || note.shared?.dropped || note.shared?.rejected), `the transfer stopped and nothing was judged: ${JSON.stringify(seen.cache)}`);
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
