import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';

// Navigation in a model: Search ▸ This model in the command palette (Ctrl+K) and keyed timeline rendering. Real keyboard and
// mouse; state is read from the data-* hooks on #status, #timeline and the canvas. Revealing must never move the marker, change
// what is hidden, add to history or move the camera, and a rename of one step must keep every other tile's DOM node, the focus
// and the strip's scroll position.
const box = (id, u, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 8, width: 8, height: 8, ...rest });
const idle = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  const t = document.querySelector('#timeline');
  return s.dataset.editing === 'false' && s.dataset.tool === 'idle' && t.dataset.busy === 'false' && ['ready', 'error'].includes(s.dataset.state);
}, null, { timeout: 60000 });

let directory = null;
async function openProject(page, name, document) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-navigation-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 12, app: 'test', name, savedAt: new Date(0).toISOString(), summary: { steps: document.features.length }, document }));
  // The browser's own file picker would not raise Playwright's file chooser: open through the plain file input.
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((count) => document.querySelector('#timeline').dataset.count === String(count), document.features.length, { timeout: 120000 });
  await idle(page);
}
// What a reveal must leave alone: the marker, history, hidden bodies, suppression and the camera.
const untouched = (page) => page.evaluate(() => ({
  position: document.querySelector('#timeline').dataset.position,
  undo: document.querySelector('#undo').disabled,
  redo: document.querySelector('#redo').disabled,
  features: document.querySelector('#status').dataset.features,
  assembly: document.querySelector('#status').dataset.assembly,
  camera: document.querySelector('#viewport canvas').dataset.camera,
}));
const search = async (page, text) => {
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').waitFor();
  await page.keyboard.type(text);
};
const modelRows = (page) => page.locator('#command-palette-list li.cp-model');
const hint = (page) => page.locator('#command-palette-hint').innerText();
const note = (page) => page.locator('#model-reveal-note').innerText();

export async function exerciseModelSearch(page) {
  // f1 and f2 share the name Bracket, f3 is suppressed, f4 is Lid, f5 fails (its body does not exist), f6 is after the marker.
  const features = [
    box('f1', 0, { name: 'Bracket' }), box('f2', 20, { name: 'Bracket' }), box('f3', 40, { timelineSuppressed: true }), box('f4', 60, { name: 'Lid' }),
    { id: 'f5', type: 'move', bodies: ['missing'], t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, box('f6', 80),
  ];
  await openProject(page, 'navigation', { features, timelinePosition: 5 });
  assert.equal(await page.locator('.timeline-feature[data-id="f5"]').getAttribute('data-status'), 'error');
  const before = await untouched(page);

  // 1. A distinct group under the commands; duplicate names are counted and told apart by step number.
  await search(page, 'bracket');
  await page.waitForFunction(() => document.querySelector('#command-palette').dataset.modelResults === '2');
  const commandCount = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
  assert.deepEqual(await page.locator('#command-palette-list li.cp-heading').allTextContents(), commandCount ? ['Commands', 'This model'] : ['This model']);
  assert.deepEqual(await modelRows(page).evaluateAll((rows) => rows.map((row) => row.dataset.command)), ['model:step:f1', 'model:step:f2']);
  assert.match(await modelRows(page).first().innerText(), /Bracket \(2 named so\)[\s\S]*Step 1/);
  assert.match(await modelRows(page).nth(1).innerText(), /Step 2/);
  // The model rows come after every command row: the command ranking is unchanged.
  const order = await page.locator('#command-palette-list li[role="option"]').evaluateAll((rows) => rows.map((row) => row.classList.contains('cp-model')));
  assert.deepEqual(order, [...order].sort((a, b) => Number(a) - Number(b)));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#command-palette').isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'command-search', 'Esc gives the focus back');

  // 2. Step numbers and statuses find steps; the row says why it cannot be highlighted or edited.
  for (const [query, key, detail] of [['#3', 'f3', /Suppressed/], ['failed', 'f5', /Failed/], ['future', 'f6', /After the marker/], ['step 4', 'f4', /Step 4/]]) {
    await search(page, query);
    await page.waitForFunction(() => Number(document.querySelector('#command-palette').dataset.modelResults) > 0);
    assert.equal(await modelRows(page).first().getAttribute('data-command'), `model:step:${key}`, query);
    assert.match(await modelRows(page).first().innerText(), detail);
    await page.keyboard.press('Escape');
  }

  // 3. Enter reveals a step on screen: its tile is marked, selected and focused, its body tinted; nothing else changes.
  await search(page, 'lid');
  await page.locator('#command-palette-list li.cp-model').first().waitFor();
  // Arrow down to the model row (any command rows come first), then Enter.
  const commandRows = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
  for (let i = 0; i < commandRows; i++) await page.keyboard.press('ArrowDown');
  assert.match(await hint(page), /Enter reveals it · Alt\+Enter edits it/);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-id="f4"]')?.dataset.revealed === 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.id), 'f4');
  assert.equal(await page.locator('#timeline').getAttribute('data-selected'), 'f4');
  assert.equal(await page.locator('#viewport').getAttribute('data-preselect-entity'), 'bodies:f4');
  assert.match(await note(page), /^Revealed step Lid$/);
  await page.screenshot({ path: '.cache/model-navigation-reveal.png' });
  assert.deepEqual(await untouched(page), before, 'reveal moved nothing');
  assert.equal(await page.locator('#status').getAttribute('data-editing'), 'false', 'reveal never opens an edit');

  // 4. Steps without geometry on screen: revealed with the reason, and the marker stays.
  for (const [query, reason] of [['future', /after the marker.*marker was not moved/], ['suppressed', /suppressed/], ['failed', /failed to rebuild/]]) {
    await search(page, query);
    await page.locator('#command-palette-list li.cp-model').first().waitFor();
    const skip = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
    for (let i = 0; i < skip; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#model-reveal-note').hidden);
    assert.match(await note(page), reason);
    assert.deepEqual(await untouched(page), before, `revealing a ${query} step moved nothing`);
  }

  // 5. A body: its Browser row is marked; Alt+Enter edits the step that made it, as a separate action.
  await search(page, 'body2');
  await page.locator('#command-palette-list li.cp-model').first().waitFor();
  assert.equal(await modelRows(page).first().getAttribute('data-command'), 'model:body:f2');
  const skipBody = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
  for (let i = 0; i < skipBody; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.body-row[data-body="f2"]')?.dataset.revealed === 'true');
  assert.equal(await page.locator('#viewport').getAttribute('data-preselect-entity'), 'bodies:f2');
  assert.deepEqual(await untouched(page), before);

  // 6. Ctrl+Enter and Tab on a model row are refused with a word (only commands are pinned or given keys); nothing is remembered.
  const recents = await page.evaluate(() => localStorage.getItem('idea-foundry.recent-commands'));
  await search(page, 'lid');
  await page.locator('#command-palette-list li.cp-model').first().waitFor();
  const skipLid = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
  for (let i = 0; i < skipLid; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+Enter');
  assert.match(await hint(page), /Only commands can be pinned/);
  await page.keyboard.press('Tab');
  assert.match(await hint(page), /Only commands can be given a key/);

  // 7. Alt+Enter edits the step; the edit context names it by its custom name and step number.
  await page.keyboard.press('Alt+Enter');
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('#edit-context').hidden);
  assert.equal(await page.locator('#edit-context .edit-context-name').innerText(), 'Editing Lid');
  assert.equal(await page.locator('#edit-context .edit-context-detail').innerText(), 'Step 4 · Box 4');
  assert.equal(await page.locator('#model-reveal-note').isHidden(), true, 'an earlier reveal note goes when the edit opens');
  await page.screenshot({ path: '.cache/model-navigation-edit-context.png' });
  assert.equal(await page.locator('#timeline').getAttribute('data-position'), before.position, 'editing an active step keeps the marker');
  assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.recent-commands')), recents, 'model rows are never recent commands');
  await page.keyboard.press('Escape');
  await idle(page);
  assert.equal(await page.locator('#edit-context').isHidden(), true);
  assert.deepEqual(await untouched(page), before, 'Esc from the edit restored everything');

  // 8. A suppressed step cannot be edited: Alt+Enter says why and keeps the palette open.
  await search(page, '#3');
  await page.locator('#command-palette-list li.cp-model').first().waitFor();
  const skipSuppressed = await page.locator('#command-palette-list li[role="option"]:not(.cp-model)').count();
  for (let i = 0; i < skipSuppressed; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Alt+Enter');
  assert.match(await hint(page), /Unsuppress/);
  assert.equal(await page.locator('#command-palette').isHidden(), false);
  await page.keyboard.press('Escape');

  // 9. Commands still rank and run as before: "box" still finds Create Box first.
  await search(page, 'box');
  const first = page.locator('#command-palette-list li[role="option"]').first();
  assert.match(await first.innerText(), /Box/);
  assert.equal(await first.evaluate((row) => row.classList.contains('cp-model')), false);
  await page.keyboard.press('Escape');
}

// Keyed timeline rendering: a 79-step assembly at 1280 px. Renaming one step (F2) and undoing it rebuild that one tile; every
// other tile keeps its node, the focus stays on the renamed step and the strip keeps its scroll position.
export async function exerciseTimelineKeyedRender(page) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: viewport.height });
  try {
    const features = Array.from({ length: 79 }, (_, index) => box(`f${index + 1}`, (index % 10) * 12, { v: Math.floor(index / 10) * 12, length: 6, width: 6, height: 6 }));
    await openProject(page, 'assembly-79', { features });
    const visible = await page.evaluate(() => {
      const strip = document.querySelector('#timeline-features').getBoundingClientRect();
      return [...document.querySelectorAll('.timeline-feature')].filter((tile) => { const box = tile.getBoundingClientRect(); return box.right > strip.left && box.left < strip.right; }).length;
    });
    assert.ok(visible > 10 && visible < 79, `${visible} of 79 tiles are in view`);
    // Select step 40 (scrolls it into view) and tag every tile node.
    await page.locator('.timeline-feature[data-id="f40"]').click();
    await page.evaluate(() => document.querySelectorAll('.timeline-feature').forEach((tile) => { tile.dataset.tag = tile.dataset.id; tile.__tag = tile.dataset.id; }));
    const scroll = await page.locator('#timeline-features').evaluate((strip) => strip.scrollLeft);
    assert.ok(scroll > 0, 'the strip is scrolled');
    const kept = () => page.evaluate(() => [...document.querySelectorAll('.timeline-feature')].filter((tile) => tile.__tag === tile.dataset.id).map((tile) => tile.dataset.id));

    await page.keyboard.press('F2');
    await page.locator('#timeline-rename-input').waitFor();
    await page.keyboard.type('Bracket');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.timeline-feature[data-id="f40"]')?.title.startsWith('Bracket'), null, { timeout: 30000 });
    await idle(page);
    const afterRename = await kept();
    assert.equal(afterRename.length, 78, 'every other tile kept its node');
    assert.ok(!afterRename.includes('f40'), 'the renamed tile was rebuilt');
    assert.equal(await page.locator('#timeline').getAttribute('data-tiles-built'), '1');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.id), 'f40', 'the focus stays on the renamed step');
    assert.equal(await page.locator('#timeline-features').evaluate((strip) => strip.scrollLeft), scroll, 'the strip did not scroll');
    assert.equal(await page.locator('.timeline-feature').count(), 79);

    // Undo the rename: again one tile; order and statuses stay right.
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !document.querySelector('.timeline-feature[data-id="f40"]')?.title.startsWith('Bracket'), null, { timeout: 30000 });
    await idle(page);
    assert.equal((await kept()).length, 78);
    assert.equal(await page.locator('#timeline').getAttribute('data-tiles-built'), '1');
    assert.deepEqual(await page.locator('.timeline-feature').evaluateAll((tiles) => tiles.map((tile) => tile.dataset.id)), features.map((feature) => feature.id));
    assert.deepEqual(await page.locator('.timeline-feature').evaluateAll((tiles) => tiles.map((tile) => tile.dataset.index)), features.map((_, index) => String(index)));

    // Suppress step 10 from its menu: one tile rebuilt with the new status; the rest keep their nodes.
    await page.locator('#timeline-features').evaluate((strip) => { strip.scrollLeft = 0; });
    await page.locator('.timeline-feature[data-id="f10"]').click({ button: 'right' });
    await page.locator('#timeline-menu [data-action="suppress"]').click();
    await page.waitForFunction(() => document.querySelector('.timeline-feature[data-id="f10"]')?.dataset.suppressed === 'true', null, { timeout: 60000 });
    await idle(page);
    assert.equal(await page.locator('#timeline').getAttribute('data-tiles-built'), '1');
    assert.equal((await kept()).length, 77, 'f10 and f40 were rebuilt, every other tile kept');
  } finally {
    await page.setViewportSize(viewport);
  }
}
