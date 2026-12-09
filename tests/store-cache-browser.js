// The geometry cache meets the project store and linked parts (production build, a real deploy/store.py behind serve.py):
// - a project opened from the store says how many steps it has and that its shapes were kept, as a file open does;
// - a clean store-bound tab brought back by Ctrl+R comes back from the kept shapes without replaying a step, and says so;
// - a linked part built in a hidden document (Insert Part) reads the shapes a tab kept for that part (no rebuild) but writes none:
//   a part built in the background never pushes out the kept shapes of the documents that are open; once the hidden document is
//   disposed no lock of the cache is held.
// The page lowers the "worth keeping" threshold to 0 ms (cacheInitScript), so these small projects are kept.
import assert from 'node:assert/strict';
import { createStoreClient } from '../src/store-client.js';
import { summaries } from './geometry-cache-browser.js';
import { idle, insertPart, openFromPanel, seed } from './linked-parts-browser.js';

const plateOf = (u, rest = {}) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 60, width: 30, height: 8, ...rest });
const drillAt = (u, v) => ({ type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 3, height: 12 });
// A plate with six holes (7 steps), and a smaller block with four (5 steps): their step counts tell their cache entries apart.
const PLATE = [plateOf(0), ...[8, 16, 24, 32, 40, 48].map((u) => drillAt(u, 15))].map((feature, index) => ({ id: `f${index + 1}`, ...feature }));
const BLOCK = [plateOf(0, { length: 30, width: 20, height: 10 }), ...[6, 12, 18, 24].map((u) => drillAt(u, 10))].map((feature, index) => ({ id: `f${index + 1}`, ...feature }));

const statusText = async (page) => (await page.locator('#status').innerText()).trim();
const waitStatus = (page, pattern, timeout = 120000) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').textContent), pattern.source, { timeout })
  .catch(async () => { throw new Error(`the status line never matched ${pattern}: ${await statusText(page)}`); });
// What the page saw since the last call: the engines' timings (?timing) and the cache's notes.
const take = (page) => page.evaluate(() => {
  const grab = (name) => { const all = globalThis[name] ?? []; globalThis[name] = []; return all; };
  return { timings: grab('__kernelTimings').map((t) => ({ cached: t.cached, replayed: Object.keys(t.steps).length })), cache: grab('__geometryCacheLog') };
});
const waitNote = (page, test, what, timeout = 60000) => page.waitForFunction((source) => (globalThis.__geometryCacheLog ?? []).some(new Function('note', `return (${source})(note);`)), test.toString(), { timeout, polling: 200 })
  .catch(async () => { throw new Error(`${what}: ${JSON.stringify(await page.evaluate(() => globalThis.__geometryCacheLog ?? null))}`); });
const readingLocks = (page) => page.evaluate(async () => {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].map((lock) => lock.name).filter((name) => name.startsWith('idea-foundry-geometry:'));
});

export async function exerciseStoreCache(context, { origin, storeOrigin, track, log }) {
  const client = createStoreClient({ base: `${storeOrigin}/api/store/` });
  await seed(client, 'Drilled plate', PLATE);
  await seed(client, 'Pin block', BLOCK);
  const fresh = async () => {
    const page = track(await context.newPage());
    await page.goto(`${origin}/?timing`);
    await page.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
    await page.waitForFunction(() => document.documentElement.dataset.store === 'on', null, { timeout: 60000 });
    return page;
  };

  // ---- Opened from the store: rebuilt the first time, its shapes kept ------------------------------------------------------------
  let page = await fresh();
  await openFromPanel(page, 'Drilled plate');
  await waitStatus(page, /Opened "Drilled plate" · save 1 · 7 steps/);
  assert.doesNotMatch(await statusText(page), /kept from last time/, 'nothing was kept yet');
  await waitNote(page, (note) => note.written?.kind === 'result' && note.written.steps === 7, 'the plate is kept');
  await take(page);

  // ---- Ctrl+R: the clean bound tab comes back from the store and from the kept shapes, without replaying a step ------------------
  await page.locator('#viewport').focus();
  const loaded = page.waitForEvent('load', { timeout: 60000 });
  await page.keyboard.press('Control+r');
  await loaded;
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.reload === 'restored', null, { timeout: 180000 });
  await idle(page, 7);
  await waitStatus(page, /Reloaded · "Drilled plate" is back · save 1 from the store · 7 steps · shapes kept from last time/);
  let seen = await take(page);
  assert.ok(seen.timings.length >= 1, 'the reload evaluated the document');
  assert.ok(seen.timings.every((timing) => timing.replayed === 0), `no step was replayed: ${JSON.stringify(seen.timings)}`);
  assert.ok(seen.cache.some((note) => note.read?.kind === 'result' && note.read.steps === 7), 'read from the kept shapes');
  log('a clean store-bound tab restored by Ctrl+R comes back from the kept shapes without a rebuild, and says so with its step count');

  // ---- Opened from the store in a new page: the same words as a file open ------------------------------------------------------
  await page.close();
  page = await fresh();
  await openFromPanel(page, 'Drilled plate');
  await waitStatus(page, /Opened "Drilled plate" · save 1 · 7 steps · shapes kept from last time/);
  seen = await take(page);
  assert.ok(seen.timings.every((timing) => timing.replayed === 0), `no step was replayed: ${JSON.stringify(seen.timings)}`);
  log('a project opened from the store says its step count and that its shapes were kept, as a file open does');

  // ---- A linked part built in a hidden document: reads the shapes a tab kept, writes none ---------------------------------------
  // The part is kept by a tab that had it open; that tab is closed, so Insert Part builds it in a hidden document.
  await page.locator('#doc-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2, null, { timeout: 30000 });
  await openFromPanel(page, 'Pin block');
  await waitNote(page, (note) => note.written?.kind === 'result' && note.written.steps === 5, 'the part is kept by its tab');
  const pinTab = page.locator('#doc-tabs .doc-tab[aria-selected="true"]');
  await pinTab.locator('.doc-tab-close').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 1, null, { timeout: 30000 });
  await idle(page, 7);
  const before = (await summaries(page)).map(({ id, length, savedAt }) => ({ id, length, savedAt })).sort((a, b) => a.length - b.length);
  assert.deepEqual(before.map(({ length }) => length), [5, 7], 'the plate and the part are kept');
  await take(page);
  await insertPart(page, 'Pin block');
  assert.equal(await page.evaluate(() => Number(document.documentElement.dataset.partBuilds || 0)), 1, 'built once, in a hidden document');
  seen = await take(page);
  assert.ok(seen.cache.some((note) => note.read?.kind === 'result' && note.read.steps === 5), `the hidden document read the part's kept shapes: ${JSON.stringify(seen.cache)}`);
  assert.ok(seen.timings.some((timing) => timing.cached === 5 && timing.replayed === 0), `the part was not rebuilt: ${JSON.stringify(seen.timings)}`);
  // Its engine was set up to read only (the tabs' engines are told nothing of the kind), and it wrote nothing.
  assert.deepEqual(seen.cache.filter((note) => note.configured).map((note) => note.configured), [{ on: true, readOnly: true }], `the hidden document's engine only reads: ${JSON.stringify(seen.cache)}`);
  assert.ok(!seen.cache.some((note) => note.written?.steps === 5), 'the hidden document wrote nothing');
  // The host's own entry may be written after the insert (it is the open document); the part's and the plate's are as they were.
  await page.waitForTimeout(1500);
  const after = (await summaries(page)).filter(({ length }) => length === 5 || length === 7).map(({ id, length, savedAt }) => ({ id, length, savedAt })).sort((a, b) => a.length - b.length);
  assert.deepEqual(after, before, 'nothing of the open documents was replaced or pushed out');
  assert.deepEqual(await readingLocks(page), [], 'no lock of the cache is held once the hidden document is gone');
  log('a linked part built in a hidden document reads the shapes kept for it (no rebuild) but writes none, and holds no lock once disposed');
  await page.close();
}
