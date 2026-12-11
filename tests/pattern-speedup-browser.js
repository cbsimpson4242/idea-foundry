// Speed Up Pattern in the app (src/pattern-speedup-ui.js), real kernel and real input, in the pattern browser runner:
// 1. A plate with a pocket patterned one Boolean per instance and a later Extrude on a pocket wall named by its face number: the
//    command palette's Speed Up Patterns checks it, refuses (the wall is renumbered) and changes nothing; the note says why and
//    is dismissed. An existing step re-opened in the Pattern panel keeps One per instance.
// 2. A new Features pattern made in the panel commits Combined (the Booleans row offers both); a pattern of a step that cannot
//    combine (a new body) is not offered Combined and stores no choice, so the file keeps its version.
// 3. The generated 100-slot circular cut pattern (tests/pattern-speedup-benchmark.js) opens slowly one by one: one quiet hint. Its
//    check is cancelled by the note's Cancel while an edit waits behind it (the edit goes first, nothing else changes), then by Esc;
//    the status bar's Stop of the waiting edit replaces the engine during a check, which ends it with a note instead of starting it
//    over. The timeline step menu's Speed Up Pattern converts it as one Undo step with the same volume; the converted document opens
//    faster. The times are logged.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectVersionFor, serializeProject } from '../src/project.js';
import { CHECK_CANCELLED, ENGINE_REPLACED } from '../src/pattern-speedup-session.js';
import { armFileChooser } from './file-chooser.js';
import { features, ready, statusData } from './pattern-axis-model.js';

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 100, width: 60, height: 10, ...rest });
const plate = box('f1');
const pocket = box('f2', { operation: 'cut', u: 5, v: 5, length: 10, width: 10, height: 6, lift: 5 });
const pockets = { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f2'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }, { reference: { origin: 'Y' }, count: 4, spacing: 14 }] };
// The left wall of the second pocket (x = 20) is face 12 of the plate one Boolean per instance, and another number combined
// (tests/pattern-speedup.test.js checks the renumbering).
const fill = { id: 'f4', type: 'extrude', body: 'f1', plane: { axis: 'x', sign: 1, offset: 20 }, pivot: [20, 10, 7.5], faceRef: { index: 12, center: [20, 10, 7.5] }, distance: 2, operation: 'join' };
const slots = [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 200, height: 20 },
  { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 94, v: -1, length: 8, width: 2, height: 22, lift: -1 },
  { id: 'f3', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['f2'], compute: 'identical', suppressed: [], axis: { origin: 'Z' }, count: 100, angle: 360 },
  { id: 'f4', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 22, lift: -1 },
];
const note = (page) => page.locator('#pattern-speedup-note').evaluate((node) => ({ hidden: node.hidden, kind: node.dataset.kind ?? '', text: node.querySelector('.speedup-text').textContent }));
const waitNote = (page, kind, timeout = 300000) => page.waitForFunction((kind) => { const node = document.querySelector('#pattern-speedup-note'); return node && !node.hidden && node.dataset.kind === kind; }, kind, { timeout });
const states = async (page) => JSON.parse(await statusData(page, 'feature-states') ?? 'null');

// Opens `recipe` as a project file through File > Open (a fresh page session: no hint has been given yet). Resolves the time from
// choosing the file to the model being ready, in ms.
async function openProject(page, directory, name, recipe) {
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, serializeProject({ name, features: recipe }));
  await page.reload();
  await ready(page);
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  const started = Date.now();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features ?? '[]').length === n; }, recipe.length, { timeout: 300000 });
  const ms = Date.now() - started;
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
  return ms;
}

export async function exercisePatternSpeedup(page, mode, evidence) {
  const directory = await mkdtemp(join(tmpdir(), 'pattern-speedup-'));
  try {
    // 1. A later reference by face number: the palette's check refuses, nothing changes.
    await openProject(page, directory, 'pockets', [plate, pocket, pockets, fill]);
    const volume = Number(await statusData(page, 'volume'));
    assert.ok(Math.abs(volume - (100 * 60 * 10 - 24 * 500 + 2 * 10 * 5)) < 1e-6, `the fill builds on the wall: ${volume}`);
    assert.equal(await page.locator('#modify-menu-pattern-speedup').isDisabled(), false, 'Speed Up Patterns is offered');
    await page.keyboard.press('Control+k');
    await page.keyboard.type('speed up');
    await page.keyboard.press('Enter');
    await waitNote(page, 'summary');
    const refused = await note(page);
    assert.match(refused.text, /^Pattern 1 was left as it is: Extrude 1 would fail: .*no longer matches/);
    assert.equal((await features(page))[2].booleans, undefined, 'the step is unchanged');
    assert.equal(await page.locator('#undo').isDisabled(), true, 'no Undo step was made');
    await page.screenshot({ path: `${evidence}/${mode}-speedup-refused.png` });
    await page.locator('#pattern-speedup-note .speedup-close').click();
    assert.equal((await note(page)).hidden, true, 'the note is dismissed');
    // The existing step re-opened in the panel keeps one Boolean per instance.
    await page.locator('.timeline-feature[data-id="f3"]').dblclick();
    await page.locator('#pattern-panel').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#pattern-booleans').inputValue(), 'per-instance');
    await page.keyboard.press('Escape');
    await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
    await ready(page);

    // 2. A new Features pattern combines by default; the row still offers one per instance.
    const separate = box('f3', { u: 200, length: 5, width: 5, height: 5 });
    await openProject(page, directory, 'pocket', [plate, pocket, separate]);
    await page.locator('#tool-pattern').click();
    await page.locator('#pattern-panel').waitFor({ state: 'visible' });
    await page.locator('#pattern-object-type').selectOption('features');
    assert.equal(await page.locator('#pattern-booleans').isVisible(), true, 'the Booleans row is shown for Features');
    assert.deepEqual(await page.locator('#pattern-booleans option').evaluateAll((options) => options.map((option) => option.value)), ['per-instance', 'combined']);
    await page.locator('.timeline-feature[data-id="f2"]').click();
    await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects?.[0] === 'f2');
    // A Cut step is picked: Combined applies, and is the default.
    await page.waitForFunction(() => document.querySelector('#pattern-booleans').value === 'combined');
    assert.equal(await page.locator('#pattern-booleans option[value="combined"]').isDisabled(), false);
    await page.locator('#pattern-ok').click();
    await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
    await ready(page);
    const made = (await features(page)).at(-1);
    assert.deepEqual({ type: made.type, objectType: made.objectType, objects: made.objects, booleans: made.booleans }, { type: 'pattern', objectType: 'features', objects: ['f2'], booleans: 'combined' });
    assert.ok(Math.abs(Number(await statusData(page, 'volume')) - (100 * 60 * 10 - 3 * 500 + 125)) < 1e-6, 'three pockets');
    // A pattern of a new body cannot combine: Combined is not offered and nothing is stored.
    await page.locator('#tool-pattern').click();
    await page.locator('#pattern-panel').waitFor({ state: 'visible' });
    await page.locator('#pattern-object-type').selectOption('features');
    await page.locator('.timeline-feature[data-id="f3"]').click();
    await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects?.[0] === 'f3');
    assert.equal(await page.locator('#pattern-booleans').inputValue(), 'per-instance', 'what applies is shown');
    assert.equal(await page.locator('#pattern-booleans option[value="combined"]').isDisabled(), true, 'Combined is not offered');
    await page.locator('#pattern-ok').click();
    await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
    await ready(page);
    const all = await features(page);
    assert.equal(all.at(-1).booleans, undefined, 'the new body pattern stores no choice');
    assert.equal(projectVersionFor(all.slice(0, -2)), projectVersionFor([...all.slice(0, -2), all.at(-1)]), 'it does not raise the file version');

    // 3. The slow pattern: one hint, then the timeline menu converts it.
    const slowOpen = await openProject(page, directory, 'slots', slots);
    await waitNote(page, 'hint', 10000);
    const hint = await note(page);
    assert.match(hint.text, /^Pattern 1 took \d+(\.\d)? s to build, one Boolean per instance\./);
    await page.screenshot({ path: `${evidence}/${mode}-speedup-hint.png` });
    const before = Number(await statusData(page, 'volume'));
    const original = await features(page);
    const stepMenu = async (id, action) => {
      await page.locator(`.timeline-feature[data-id="${id}"]`).click({ button: 'right' });
      await page.locator(`#timeline-menu [data-action="${action}"]`).click();
    };
    const suppressed = (yes) => page.waitForFunction((yes) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Boolean(JSON.parse(s.dataset.features)[3].timelineSuppressed) === yes; }, yes, { timeout: 300000 });
    // The note's Cancel stops the check; an edit made while it ran (Suppress the bore) waits behind it and then goes first.
    await page.locator('#pattern-speedup-note .speedup-run').click();
    await waitNote(page, 'checking');
    assert.equal(await page.locator('#pattern-speedup-note .speedup-cancel').isVisible(), true, 'the check can be cancelled');
    assert.equal(await page.locator('#pattern-speedup-note .speedup-close').isVisible(), false);
    await stepMenu('f4', 'suppress');
    const cancelled = Date.now();
    await page.locator('#pattern-speedup-note .speedup-cancel').click();
    await waitNote(page, 'summary');
    assert.equal((await note(page)).text, CHECK_CANCELLED);
    await suppressed(true);
    const editMs = Date.now() - cancelled;
    assert.equal((await features(page))[2].booleans, undefined, 'the pattern is unchanged');
    await page.locator('#undo').click();
    await suppressed(false);
    assert.deepEqual(await features(page), original, 'only the edit was made, and undone');
    assert.equal(await page.locator('#undo').isDisabled(), true);
    // Esc stops it the same way.
    await stepMenu('f3', 'speedup');
    await waitNote(page, 'checking');
    await page.keyboard.press('Escape');
    await waitNote(page, 'summary');
    assert.equal((await note(page)).text, CHECK_CANCELLED);
    assert.deepEqual(await features(page), original);
    // Stopping the waiting edit replaces the engine during the check: the check ends with a note and is not started over.
    await stepMenu('f3', 'speedup');
    await waitNote(page, 'checking');
    await stepMenu('f4', 'suppress');
    await page.locator('#kernel-stop').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('#kernel-stop').click();
    await waitNote(page, 'summary');
    assert.equal((await note(page)).text, ENGINE_REPLACED);
    await ready(page);
    assert.deepEqual(await features(page), original, 'neither the check nor the stopped edit changed anything');
    assert.equal(await page.locator('#undo').isDisabled(), true);
    await page.locator('#pattern-speedup-note .speedup-close').click();
    await page.locator('.timeline-feature[data-id="f3"]').click({ button: 'right' });
    const item = page.locator('#timeline-menu [data-action="speedup"]');
    assert.equal(await item.isVisible(), true);
    assert.equal(await item.isDisabled(), false);
    const started = Date.now();
    await item.click();
    await waitNote(page, 'summary');
    await ready(page);
    const convertMs = Date.now() - started;
    assert.match((await note(page)).text, /^Pattern 1 now combines its Booleans/);
    assert.equal((await features(page))[2].booleans, 'combined');
    const after = Number(await statusData(page, 'volume'));
    assert.ok(Math.abs(after - before) <= 1e-9 * before, `the same volume: ${after} != ${before}`);
    assert.ok((await states(page) ?? []).every((state) => state.status === 'active'), 'every step builds');
    assert.equal(await page.locator('#modify-menu-pattern-speedup').isDisabled(), true, 'nothing is left to speed up');
    await page.screenshot({ path: `${evidence}/${mode}-speedup-done.png` });
    // One Undo step back to one by one, and Redo.
    await page.locator('#undo').click();
    await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features)[2].booleans === undefined; }, null, { timeout: 300000 });
    assert.equal(await page.locator('#undo').isDisabled(), true, 'one Undo step');
    await page.locator('#redo').click();
    await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features)[2].booleans === 'combined'; }, null, { timeout: 300000 });
    const converted = await features(page);
    const fastOpen = await openProject(page, directory, 'slots-combined', converted);
    assert.equal((await note(page)).hidden, true, 'no hint for a combined pattern');
    assert.ok(Math.abs(Number(await statusData(page, 'volume')) - before) <= 1e-9 * before);
    console.log(`TIMING ${mode}: 100-slot circular cut pattern: open one by one ${slowOpen} ms, Speed Up Pattern ${convertMs} ms, open combined ${fastOpen} ms; an edit waiting behind a cancelled check done ${editMs} ms after Cancel`);
    console.log(`PASS ${mode}: Speed Up Pattern refuses a renumbered face reference from the palette, new Features patterns combine only where they can, one hint for a slow pattern, Cancel and Esc stop the check and let a waiting edit go first, an engine replaced mid-check ends it with a note, timeline menu converts it as one Undo step with the same volume`);
  } finally { await rm(directory, { recursive: true, force: true }); }
}
