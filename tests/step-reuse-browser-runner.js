// Step reuse in the real app (docs/STEP_REUSE.md): a generated multi-part assembly (tests/assembly-model.js) is opened through
// File > Open, an early step is re-edited from the timeline, previewed, committed, undone and redone, and another early step is
// suppressed and unsuppressed. Every model shown has exactly the volumes (in all and per body) of a fresh rebuild in Node, and the
// engine's timing (`?timing`) shows that the preview and the suppress ran only a few steps and reused the other parts.
// The switch (step-reuse-setting.js): Engine > Rebuild Only What Changed off (from the command palette) restarts every engine of the
// page (two document tabs here) and from then on each one replays every step, exactly; `?stepReuse=off` does the same from the page
// address. Kept shapes (geometry-cache.js) are kept apart by the setting: an engine with reuse off never reads those built with it,
// and reads its own. In development, `?stepReuseCheck` rebuilds every incremental result in full after answering and reports that it
// matched (production builds never check).
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { browserModes } from './browser-modes.js';
import { armFileChooser } from './file-chooser.js';
import { assemblyModel } from './assembly-model.js';

const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
const { resolveFeatures } = await import('../src/document.js');
const { serializeProject } = await import('../src/project.js');
await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });

// Project files number their steps f1, f2, ...: the generated ids (and every reference to them) are renumbered; `id` maps back.
const generated = assemblyModel({ parts: 10, count: 12, late: 3, patternAfter: [2, 8] });
const ids = new Map(generated.map((feature, index) => [feature.id, `f${index + 1}`]));
const renumber = (value) => (typeof value === 'string' ? ids.get(value) ?? value : Array.isArray(value) ? value.map(renumber) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renumber(item)])) : value);
const features = generated.map(renumber);
const id = (name) => ids.get(name);
const changed = (list, id, changes) => list.map((feature) => (feature.id === id ? { ...feature, ...changes } : feature));
const model = (list) => { const mesh = evaluateDocument(resolveFeatures(list)); return { volume: mesh.volume, bodies: mesh.bodies.map(({ id, volume }) => [id, volume]) }; };
const edited = changed(features, id('c0a'), { diameter: 7 });
const expected = { original: model(features), edited: model(edited), suppressed: model(edited.filter((feature) => feature.id !== id('c1b'))), larger: model(changed(edited, id('c0a'), { diameter: 7.5 })), narrow: model(changed(edited, id('c0a'), { diameter: 6.5 })) };
const directory = await mkdtemp(join(tmpdir(), 'step-reuse-'));
const path = join(directory, 'Assembly.foundry.json');
await writeFile(path, serializeProject({ name: 'Assembly', features, metadata: {}, timelinePosition: features.length }));

const status = (page) => page.locator('#status');
const indexOf = (name) => features.findIndex((feature) => feature.id === id(name));
const tile = (page, name) => page.locator('.timeline-feature').nth(indexOf(name));
const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
// The accepted model (or, with `preview`, the preview) has exactly the expected volumes, in all and body by body.
async function shows(page, want, preview = false) {
  await page.waitForFunction(([key, volume]) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && (key === 'previewVolume') === Boolean(s.dataset.previewFeature) && Math.abs(Number(s.dataset[key]) - volume) <= 1e-6 * Math.max(1, volume);
  }, [preview ? 'previewVolume' : 'volume', want.volume], { timeout: 180000 });
  const bodies = preview
    ? JSON.parse(await status(page).getAttribute('data-preview-body-volumes'))
    : Object.entries(JSON.parse(await status(page).getAttribute('data-body-volumes')));
  assert.deepEqual(bodies.map(([id]) => id), want.bodies.map(([id]) => id), 'the same bodies in the same order');
  bodies.forEach(([id, volume], index) => assert.ok(close(volume, want.bodies[index][1]), `${id}: ${volume} is ${want.bodies[index][1]}`));
}
// The engine's timings since `mark`: how many steps ran and how many were reused, per evaluation.
const timings = (page, mark) => page.evaluate((from) => (globalThis.__kernelTimings ?? []).slice(from).map((timing) => ({ ran: Object.keys(timing.steps ?? {}).length, reused: timing.reused ?? 0, cached: timing.cached ?? 0 })), mark);
const mark = (page) => page.evaluate(() => (globalThis.__kernelTimings ?? []).length);

async function open(page) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  // Opened a second time, the project comes up in a tab of its own: until that tab is there, the one already open (with the same
  // steps) would pass for it.
  const before = await page.evaluate(() => ({ tabs: document.querySelectorAll('#doc-tabs .doc-tab').length, steps: JSON.parse(document.querySelector('#status').dataset.features || '[]').length }));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction(({ count, before }) => {
    const s = document.querySelector('#status');
    const opened = before.steps !== count || document.querySelectorAll('#doc-tabs .doc-tab').length > before.tabs;
    return opened && s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === count;
  }, { count: features.length, before }, { timeout: 180000 });
  await shows(page, expected.original);
}

async function exercise(page) {
  await open(page);
  // Re-edit the first part's first hole: the preview runs that part's steps (and the late steps on it), the rest is reused.
  let from = await mark(page);
  await tile(page, 'c0a').dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('7');
  await shows(page, expected.edited, true);
  const previews = (await timings(page, from)).filter((timing) => timing.reused > 0);
  assert.ok(previews.length, `a preview reused steps: ${JSON.stringify(await timings(page, from))}`);
  assert.ok(previews.at(-1).ran <= 12, `the preview ran only the edited part's steps: ${JSON.stringify(previews.at(-1))}`);
  await page.keyboard.press('Enter');
  await page.waitForFunction((index) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.previewFeature && JSON.parse(s.dataset.features)[index].diameter === 7; }, indexOf('c0a'), { timeout: 180000 });
  await shows(page, expected.edited);
  assert.equal(await page.evaluate(() => globalThis.__kernelTimings.at(-1).reusedDisplay), true,
    'the accepted edit reused the settled preview display after checking the complete model');
  await page.locator('#undo').click();
  await shows(page, expected.original);
  await page.locator('#redo').click();
  await shows(page, expected.edited);

  // Suppress a hole of the second part from the timeline's menu: only that part's later steps run.
  from = await mark(page);
  await tile(page, 'c1b').click({ button: 'right' });
  await page.locator('#timeline-menu').waitFor({ state: 'visible' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Suppress', exact: true }).click();
  await shows(page, expected.suppressed);
  const suppress = (await timings(page, from)).at(-1);
  assert.ok(suppress.reused > 0 && suppress.ran <= 12, `the suppress reused the other parts: ${JSON.stringify(suppress)}`);
  await tile(page, 'c1b').click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Unsuppress', exact: true }).click();
  await shows(page, expected.edited);

}

const toggle = async (page) => {
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill('Rebuild Only What Changed');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
};
// Two previews of the shown document's early hole: the second would be served from the first's recordings by an engine that reuses
// steps; with the switch off it reuses none (and both are exactly a fresh rebuild).
async function plainPreviews(page, back) {
  await tile(page, 'c0a').dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('7.5');
  await shows(page, expected.larger, true);
  const from = await mark(page);
  await page.getByLabel('Diameter', { exact: true }).fill('6.5');
  await shows(page, expected.narrow, true);
  const plain = (await timings(page, from)).at(-1);
  // Checkpoints work as without step reuse (the edit session's input before the edited step).
  assert.ok(plain.reused === 0 && plain.ran + plain.cached === features.length && plain.ran >= features.length - indexOf('c0a'), `with the switch off nothing was reused, every step after the edit ran: ${JSON.stringify(plain)}`);
  await page.keyboard.press('Escape');
  await shows(page, back);
}

// The switch from the command palette with two documents open: both engines restart and replay every step from then on.
async function tabs(page, base) {
  await page.goto(`${base}/?timing`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await open(page);
  await open(page);
  assert.equal(await page.locator('#doc-tabs .doc-tab').count(), 2, 'the project is open in two tabs');
  await toggle(page);
  assert.equal(await page.locator('#step-reuse-toggle').getAttribute('aria-checked'), 'false');
  assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.step-reuse')), 'off');
  await plainPreviews(page, expected.original);
  await page.locator('#doc-tabs .doc-tab').first().click();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await plainPreviews(page, expected.original);
  await toggle(page);
  assert.equal(await page.locator('#step-reuse-toggle').getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.step-reuse')), null);
}

// Kept shapes, in a fresh browser profile with the "worth keeping" threshold at 0: an engine with reuse on keeps the project; one
// with `?stepReuse=off` finds nothing it may read (it replays every step) and keeps its own, which the next one with reuse off reads.
async function keptApart(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  try {
    await page.addInitScript(() => { window.__geometryCacheOptions = { worthMs: 0 }; });
    const notes = () => page.evaluate(() => globalThis.__geometryCacheLog ?? []);
    const written = () => page.waitForFunction((count) => (globalThis.__geometryCacheLog ?? []).some((note) => note.written?.steps === count), features.length, { timeout: 180000 });
    const visit = async (search) => {
      await page.goto(`${base}/${search}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await open(page);
      return (await notes()).filter((note) => note.read).map((note) => note.read.steps);
    };
    assert.deepEqual(await visit('?timing'), [], 'nothing kept yet');
    await written();
    assert.deepEqual(await visit('?timing&stepReuse=off'), [], 'reuse off: the shapes kept with reuse on are not read');
    const opened = (await page.evaluate(() => globalThis.__kernelTimings ?? [])).at(-1);
    assert.ok(Object.keys(opened?.steps ?? {}).length === features.length && !opened.kept, `every step replayed: ${JSON.stringify({ ran: Object.keys(opened?.steps ?? {}).length, kept: opened?.kept })}`);
    await written();
    assert.deepEqual(await visit('?timing&stepReuse=off'), [features.length], 'reuse off: its own kept shapes are read');
    assert.deepEqual(await visit('?timing'), [features.length], 'reuse on: so are those kept with reuse on');
  } finally { await page.close(); }
}

// `?stepReuse=off`: an early preview replays everything. `?stepReuseCheck` (development): incremental results are checked in full.
// In a browser profile of its own: a production build keeps the shapes of an open whose steps took WORTH_MS (geometry-cache.js) or
// more, which the earlier opens of this project reach on a loaded machine, and an open answered from kept shapes has recorded no
// step, so its first edit replays every step before it can reuse any (docs/STEP_REUSE.md). Here every open builds its steps.
async function flags(browser, mode, base, errors) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
  try {
    await checkFlags(page, mode, base);
  } catch (error) {
    console.error('STATUS (flags)', await page.locator('#status').evaluate((element) => ({ text: element.textContent, data: { ...element.dataset } })).catch(() => null));
    await page.screenshot({ path: `.cache/step-reuse-${mode}-flags-failure.png` }).catch(() => {});
    throw error;
  } finally { await page.close(); }
}
async function checkFlags(page, mode, base) {
  await page.goto(`${base}/?timing&stepReuse=off`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await open(page);
  let from = await mark(page);
  await tile(page, 'c0a').dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('7');
  await shows(page, expected.edited, true);
  const plain = (await timings(page, from)).at(-1);
  assert.ok(plain.reused === 0 && plain.ran === features.length, `?stepReuse=off: every step ran: ${JSON.stringify(plain)}`);
  assert.equal(await page.locator('#step-reuse-toggle').getAttribute('aria-checked'), 'false');
  await page.goto(`${base}/?timing&stepReuseCheck`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await open(page);
  const opened = await page.evaluate(() => { const timing = (globalThis.__kernelTimings ?? []).at(-1); return { ran: Object.keys(timing?.steps ?? {}).length, kept: timing?.kept ?? null }; });
  assert.ok(opened.ran === features.length && !opened.kept, `the open built every step (none kept by the reuse-off engine is read): ${JSON.stringify(opened)}`);
  from = await mark(page);
  await tile(page, 'c0a').dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('7');
  await shows(page, expected.edited, true);
  assert.ok((await timings(page, from)).some((timing) => timing.reused > 0), `the preview reused steps: ${JSON.stringify(await timings(page, from))}`);
  if (mode === 'development') {
    await page.waitForFunction(() => (globalThis.__stepReuseChecks ?? []).length > 0, null, { timeout: 180000 });
    const checks = await page.evaluate(() => globalThis.__stepReuseChecks);
    assert.ok(checks.every((check) => check.ok && check.reused > 0), `the self-check found every incremental result equal to a full replay: ${JSON.stringify(checks)}`);
  } else {
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => globalThis.__stepReuseChecks ?? null), null, 'a production build never checks');
  }
  await page.keyboard.press('Escape');
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const mode of browserModes()) {
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      const base = `http://127.0.0.1:${server.httpServer.address().port}`;
      await exercise(page);
      await flags(browser, mode, base, errors);
      await tabs(page, base);
      // The development server keeps no shapes (geometry-cache.js engineKey needs a built worker).
      if (mode === 'production') await keptApart(browser, base);
      assert.deepEqual(errors, []);
      console.log(`PASS step reuse ${mode}: ${features.length}-step assembly opened; an early hole re-edited (preview reused the other parts, exact), committed, Undo/Redo; an early hole suppressed and unsuppressed (other parts reused); Engine > Rebuild Only What Changed off and on from the command palette with two tabs open (neither engine reuses a step, exact); ?stepReuse=off replays every step${mode === 'production' ? ' and never reads kept shapes built with reuse' : ''}; ?stepReuseCheck ${mode === 'development' ? 'checked every incremental result against a full replay' : 'is ignored in a production build'}; every model exactly a fresh rebuild`);
    } catch (error) {
      console.error('STATUS', await page.locator('#status').evaluate((element) => ({ text: element.textContent, data: { ...element.dataset } })).catch(() => null));
      await page.screenshot({ path: `.cache/step-reuse-${mode}-failure.png` }).catch(() => {});
      throw error;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
