// Shared geometry through the project store (geometry-share.js; production build, a real deploy/store.py behind serve.py), with two
// browser contexts as two computers (each its own IndexedDB, so its own geometry cache):
// - the first opens a store project, builds it, keeps its shapes and uploads them to the store in the background;
// - the second opens the same project and is served from the store: the evaluator replays no step, the download is reported as
//   progress ({ phase: 'fetch' }) of that open, the model is the first one's, and nothing is uploaded back;
// - a third computer opening a project the store keeps no shapes for rebuilds it as before.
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
  } finally {
    for (const context of contexts) await context.close();
  }
}
