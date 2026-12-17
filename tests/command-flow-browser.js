import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { exactlyOne, nowhere, onlyIn } from './message-places.js';

// Moving between Solid commands the way Fusion does, with the real mouse and keyboard: starting a command while another is open
// accepts the open one first (one timeline step each), a command with nothing to commit is cancelled quietly, one whose inputs fail
// stays open and its panel says why (only there: docs/MESSAGES.md); a blocked command says why in the status line (or the open
// command's panel), the palette, the radial menu and the tooltip; Delete removes the selected body; Repeat starts the last command again; the radial menu offers OK and Cancel during a
// command; the Browser's body menu has Isolate, Edit Feature and Remove. `shots` names the screenshots taken on the way.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const types = async (page) => (await features(page)).map((feature) => feature.type);
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 60000 });
const visible = (page, selector) => page.locator(selector).isVisible();
const blocked = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').dataset.blocked ?? ''), pattern.source, { timeout: 30000 });
// The keys go to the canvas, as after a click on it: a focused field would take the letter as text.
const focusCanvas = (page) => page.evaluate(() => document.querySelector('#viewport').focus({ preventScroll: true }));

async function makeBox(page, { a = [0, 0], b = [30, 20] } = {}) {
  const before = (await features(page)).length;
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await pickPlane(page, 'XY');
  const first = await pointerTo(page, 'XY', a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, 'XY', b);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.keyboard.press('Enter');
  await accepted(page, before + 1);
  await page.mouse.move(8, 8);
}
// Clicks an edge of the 30 x 20 x 25 box at its middle `at`: the top edge on the x = 30 side by default; each step rounds another.
async function clickEdge(page, { at = [30, 10, 25], selected = 1 } = {}) {
  const project = await createProjector(page);
  const near = project(at);
  await page.mouse.move(near.x + 4, near.y);
  await page.mouse.move(near.x, near.y);
  if (selected) await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 5000 }).catch(() => {});
  await page.mouse.click(near.x, near.y);
  if (selected) await page.waitForFunction((count) => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === count, selected, { timeout: 10000 });
}
const roundDraft = async (page) => JSON.parse(await status(page).getAttribute('data-round-draft') || 'null');
async function typeRadius(page, value) {
  const field = page.getByLabel('Radius A', { exact: true });
  await field.fill(String(value));
  await field.dispatchEvent('input');
}
const paletteRow = (page, label) => page.locator('#command-palette-list [role="option"]').filter({ has: page.locator('.cp-label', { hasText: new RegExp(`^${label}$`) }) }).first();
async function openPalette(page, query) {
  await focusCanvas(page);
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette').waitFor({ state: 'visible' });
  await page.keyboard.type(query);
}
async function closePalette(page) {
  await page.keyboard.press('Escape');
  await page.locator('#command-palette').waitFor({ state: 'hidden' });
}
// In a Fillet session a right click accepts it (as in Plasticity), so there the menu is opened with a right press that moves.
async function openRadial(page, at = { x: 700, y: 560 }) {
  if (await page.evaluate(() => document.querySelector('#status').dataset.rounding === 'true')) {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(at.x + 30, at.y, { steps: 4 });
    await page.mouse.up({ button: 'right' });
  } else await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.waitForFunction(() => !document.querySelector('#radial-menu').hidden, null, { timeout: 10000 });
  return page.evaluate(() => [...document.querySelectorAll('#radial-ring .radial-item')].map((node) => ({ key: node.dataset.command, label: node.querySelector('.radial-label').textContent, disabled: node.getAttribute('aria-disabled') === 'true', fixed: node.dataset.fixed === 'true' })));
}
async function closeRadial(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#radial-menu').hidden, null, { timeout: 10000 });
}

export async function exerciseCommandFlow(page, { shot = async () => {} } = {}) {
  await ready(page);

  // 1. A blocked command says why: in the status line after its key, in the palette and in its tooltip.
  await focusCanvas(page);
  await page.keyboard.press('f');
  await blocked(page, /^Needs a body with edges$/);
  assert.match(await status(page).innerText(), /Needs a body with edges/, 'F with no model says what Fillet needs');
  await onlyIn(page, '#status', /Needs a body with edges/);
  await shot('status-blocked-key');
  assert.match(await page.locator('#tool-round').getAttribute('title'), /Not available now: Needs a body with edges/, 'the ribbon tooltip gives the reason');
  await openPalette(page, 'fillet');
  const filletRow = paletteRow(page, 'Fillet');
  await filletRow.waitFor();
  assert.equal(await filletRow.getAttribute('aria-disabled'), 'true');
  assert.equal(await page.locator('#command-palette-hint').innerText(), 'Not available now · Needs a body with edges', 'the palette row shows the reason, not a static title');
  await shot('palette-blocked-reason');
  await closePalette(page);
  await page.mouse.click(700, 560);
  await page.waitForFunction(() => !document.querySelector('#status').dataset.blocked, null, { timeout: 10000 });
  assert.doesNotMatch(await status(page).innerText(), /Needs a body with edges/, 'a click ends the notice');
  await nowhere(page, /Needs a body with edges/);

  // 2. Fillet open with an edge and a valid size; M accepts the fillet (one step) and starts Move.
  await makeBox(page);
  await clickEdge(page);
  await focusCanvas(page);
  await page.keyboard.press('f');
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await typeRadius(page, 2);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.previewFeature && JSON.parse(s.dataset.previewFeature).type === 'round'; }, null, { timeout: 60000 });
  assert.equal(await page.locator('#tool-move').isEnabled(), true, 'Move stays available while Fillet is open: starting it accepts the fillet');
  assert.equal(await page.locator('#tool-round').getAttribute('aria-pressed'), 'true', 'the open command still shows as pressed');
  await focusCanvas(page);
  await page.keyboard.press('m');
  await accepted(page, 2);
  assert.deepEqual(await types(page), ['box', 'round'], 'the fillet is in the timeline');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '#round-panel'), false, 'Fillet closed');
  assert.match(await status(page).innerText(), /^Move/, 'Move is open');

  // 3. Move has nothing selected, so F cancels it quietly and Fillet opens empty, waiting for edges (as Shell does).
  await focusCanvas(page);
  await page.keyboard.press('f');
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '#move-panel'), false, 'the empty Move was cancelled');
  assert.equal((await features(page)).length, 2, 'cancelling added nothing');
  assert.deepEqual((await roundDraft(page))?.edges ?? [], [], 'Fillet opened with no edges');
  assert.equal(await page.locator('#round-edges').innerText(), '0 edges');

  // 4. The radial menu during a command: Repeat in the first slot, then OK and Cancel of the open command.
  const ring = await openRadial(page);
  assert.equal(ring[0].key, 'repeat-command');
  assert.equal(ring[0].label, 'Repeat Fillet', 'the last command started was Fillet');
  assert.equal(ring[1].key, 'command-ok');
  assert.match(ring[1].label, /^OK · Fillet/);
  assert.equal(ring[2].key, 'command-cancel');
  assert.ok(ring.slice(0, 3).every((item) => item.fixed), 'they are the fixed slots');
  await shot('radial-during-command');
  await closeRadial(page);

  // 5. A radius too large for the edge: the error shows, M is refused with the reason, Fillet stays open, Move does not start.
  await clickEdge(page, { at: [30, 0, 12.5], selected: 0 });
  await page.waitForFunction(() => document.querySelector('#round-edges').textContent === '1 edge', null, { timeout: 10000 });
  await typeRadius(page, 40);
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error', null, { timeout: 60000 });
  assert.equal(await page.locator('#tool-shell').isDisabled(), true, 'with an error showing, other commands cannot accept Fillet');
  assert.match(await page.locator('#tool-shell').getAttribute('title'), /Not available now: Fillet can't be applied/);
  await focusCanvas(page);
  await page.keyboard.press('m');
  await blocked(page, /^Fillet can't be applied: .+ Fix it or press Esc\.$/);
  await onlyIn(page, '#round-error', /Fillet can't be applied/);
  assert.doesNotMatch(await status(page).innerText(), /can't be applied|too large/, 'the status line does not repeat it');
  assert.equal(await visible(page, '#round-panel'), true, 'Fillet stays open');
  assert.equal(await visible(page, '#move-panel'), false, 'Move did not start');
  assert.equal((await features(page)).length, 2, 'nothing was committed');

  // 6. The radial's OK of a valid fillet is the panel's OK: one more round step.
  await typeRadius(page, 1);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.previewFeature; }, null, { timeout: 60000 });
  await nowhere(page, /can't be applied|too large/);
  await openRadial(page);
  await page.locator('#radial-ring .radial-item[data-command="command-ok"]').click();
  await accepted(page, 3);
  assert.deepEqual(await types(page), ['box', 'round', 'round']);
  assert.equal(await visible(page, '#round-panel'), false);

  // 7. Clicking another ribbon command accepts too: Shell opens empty, Fillet (valid) is accepted first.
  await clickEdge(page, { at: [0, 0, 12.5] });
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await typeRadius(page, 1.5);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.previewFeature; }, null, { timeout: 60000 });
  await page.locator('#tool-shell').click();
  await accepted(page, 4);
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.deepEqual(await types(page), ['box', 'round', 'round', 'round'], 'one step per command');
  // Starting Shell again while it is open changes nothing.
  await page.locator('#tool-shell').click();
  assert.equal(await visible(page, '#shell-panel'), true);
  assert.equal((await features(page)).length, 4);
  await page.keyboard.press('Escape');
  await page.locator('#shell-panel').waitFor({ state: 'hidden' });

  // 8. Repeat starts the last command started (Shell) from the palette.
  await openPalette(page, 'repeat');
  const repeatRow = paletteRow(page, 'Repeat Shell');
  await repeatRow.waitFor();
  await page.keyboard.press('Enter');
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#shell-panel').waitFor({ state: 'hidden' });
  // Repeat in the radial menu, when nothing is open.
  const idleRing = await openRadial(page);
  assert.equal(idleRing[0].label, 'Repeat Shell');
  assert.equal(idleRing.some((item) => item.key === 'command-ok'), false, 'no OK with nothing open');
  await page.locator('#radial-ring .radial-item[data-command="repeat-command"]').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#shell-panel').waitFor({ state: 'hidden' });

  // 8b. Measure is read-only: another command closes it and starts. Measure itself never ends an open command (Fusion runs it inside
  // one; here it waits): during Shell, I says why.
  await focusCanvas(page);
  await page.keyboard.press('i');
  await page.locator('#measure-panel').waitFor({ state: 'visible' });
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '#measure-panel'), false, 'Measure closed');
  assert.equal((await features(page)).length, 4, 'closing Measure changed nothing');
  await focusCanvas(page);
  await page.keyboard.press('i');
  await blocked(page, /^Finish or cancel Shell first$/);
  await onlyIn(page, '#shell-note', /Finish or cancel Shell first/);
  assert.equal(await visible(page, '#measure-panel'), false);
  assert.equal(await visible(page, '#shell-panel'), true, 'Shell stays open');
  await page.keyboard.press('Escape');
  await page.locator('#shell-panel').waitFor({ state: 'hidden' });

  // 9. Delete with an edge selected says why it does nothing; with the body selected it removes the body (one Remove step).
  await clickEdge(page, { at: [15, 0, 25] });
  await focusCanvas(page);
  await page.keyboard.press('Delete');
  await blocked(page, /edge cannot be deleted on its own/);
  await onlyIn(page, '#status', /edge cannot be deleted on its own/);
  assert.equal((await features(page)).length, 4, 'an edge has no Delete of its own');
  await page.keyboard.press('Escape');
  await page.locator('.body-row').first().click();
  await page.waitForFunction(() => document.querySelector('.body-row')?.getAttribute('aria-selected') === 'true', null, { timeout: 10000 });
  await page.keyboard.press('Backspace');
  assert.equal((await features(page)).length, 4, 'Backspace is not Delete');
  await page.keyboard.press('Delete');
  await accepted(page, 5);
  assert.equal((await features(page)).at(-1).type, 'remove', 'Delete ran Remove');
  await page.waitForFunction(() => !(Number(document.querySelector('#status').dataset.bodies) > 0), null, { timeout: 30000 });
  assert.equal(await visible(page, '#modify-panel'), false, 'the Remove command closed again');
  await page.locator('#timeline').scrollIntoViewIfNeeded().catch(() => {});
  await shot('timeline-after-delete');
  await page.keyboard.press('Control+z');
  await accepted(page, 4);
  await page.waitForFunction(() => document.querySelector('#status').dataset.bodies === '1', null, { timeout: 30000 });

  // 10. The Browser's body menu: Isolate, Edit Feature and Remove.
  await makeBox(page, { a: [40, 0], b: [60, 20] });
  const row = page.locator('.body-row').first();
  await row.click({ button: 'right' });
  const menu = page.locator('#body-context');
  await menu.waitFor({ state: 'visible' });
  for (const label of ['Isolate', 'Edit Feature', 'Remove']) assert.equal(await menu.getByRole('menuitem', { name: label, exact: true }).isEnabled(), true, `${label} is offered`);
  await shot('browser-body-menu');
  // Isolate is temporary: the other body is dimmed in the Browser and not drawn, but the document does not hide it.
  await menu.getByRole('menuitem', { name: 'Isolate', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.body-row[data-isolation-hidden="true"]').length === 1, null, { timeout: 30000 });
  assert.equal(await page.locator('.body-row').first().getAttribute('data-isolation-hidden'), null, 'the body itself stays shown');
  assert.equal(await page.locator('.body-row[data-hidden="true"]').count(), 0, 'no body is hidden in the document');
  await page.locator('.body-row').first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Show All Bodies', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.body-row[data-isolation-hidden="true"]') && !document.querySelector('#viewport').dataset.isolated, null, { timeout: 30000 });
  await page.locator('.body-row').first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Edit Feature', exact: true }).click();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  assert.equal(await status(page).getAttribute('data-editing'), 'true', 'the box step is open for editing, as from its tile');
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  const steps = (await features(page)).length;
  await page.locator('.body-row').nth(1).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await accepted(page, steps + 1);
  assert.equal((await features(page)).at(-1).type, 'remove');
  await page.keyboard.press('Control+z');
  await accepted(page, steps);
}

// A blocked command's reason lands in exactly one visible place, whatever command is open: the open panel's line when it has one,
// else the status line, never nowhere (docs/MESSAGES.md). Walks every command that opens on a plain box, clicks the unavailable
// Thread button in each (it needs a cylindrical face) and checks the place and the one live region. Returns the places seen.
const COMMANDS = [
  { name: 'Box', button: '#create-box' },
  { name: 'Extrude', button: '#tool-extrude' },
  { name: 'Revolve', button: '#tool-revolve' }, { name: 'Sweep', button: '#tool-sweep' }, { name: 'Loft', button: '#tool-loft' },
  { name: 'Hole', button: '#tool-hole' }, { name: 'Mirror', button: '#tool-mirror' },
  { name: 'Press Pull', button: '#tool-press-pull' },
  { name: 'Fillet', button: '#tool-round' }, { name: 'Chamfer', button: '#tool-chamfer' },
  { name: 'Pattern', button: '#tool-pattern' }, { name: 'Shell', button: '#tool-shell' }, { name: 'Split Body', button: '#tool-split' },
  { name: 'Move', button: '#tool-move' }, { name: 'Offset Plane', button: '#tool-plane' }, { name: 'Measure', button: '#tool-measure' },
  { name: 'Sketch', button: '#create-sketch' },
  { name: 'Draft', menu: '#modify-menu-button', button: '#modify-menu-draft' }, { name: 'Scale', menu: '#modify-menu-button', button: '#modify-menu-scale' },
  { name: 'Offset Face', menu: '#modify-menu-button', button: '#modify-menu-offset-face' },
  { name: 'Replace Face', menu: '#modify-menu-button', button: '#modify-menu-replace-face' },
  { name: 'Split Face', menu: '#modify-menu-button', button: '#modify-menu-split-face' },
  { name: 'Delete Face', menu: '#modify-menu-button', button: '#modify-menu-delete-face' },
  { name: 'Align', menu: '#modify-menu-button', button: '#modify-menu-align' },
  { name: 'Appearance', menu: '#modify-menu-button', button: '#modify-menu-appearance' },
  { name: 'Physical Material', menu: '#modify-menu-button', button: '#modify-menu-material' },
  { name: 'Section Analysis', menu: '#inspect-menu-button', item: 'Section Analysis' },
];
const openKind = (page) => page.locator('#status').getAttribute('data-open-command');
async function closeAll(page) {
  for (let attempt = 0; attempt < 4 && await openKind(page); attempt++) {
    await focusCanvas(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    // A command Esc does not end here (an analysis): its panel's Close or Cancel.
    if (attempt >= 2) {
      const close = page.locator('section:not([hidden]) button').filter({ hasText: /^(Close|Cancel)$/ }).first();
      if (await close.count()) await close.click().catch(() => {});
    }
  }
  await page.waitForFunction(() => !document.querySelector('#status').dataset.openCommand, null, { timeout: 15000 });
}
export async function exerciseBlockedPanels(page) {
  await makeBox(page);
  const thread = page.locator('#tool-thread');
  const seen = [];
  for (const command of COMMANDS) {
    await closeAll(page);
    await page.mouse.move(8, 8);
    if (command.menu) { await page.locator(command.menu).click(); }
    const button = command.item ? page.locator('[role="menuitem"]').filter({ hasText: new RegExp(`^${command.item}$`) }).first() : page.locator(command.button);
    await button.waitFor({ state: 'visible', timeout: 10000 });
    if (await button.isDisabled()) { if (command.menu) await page.keyboard.press('Escape'); seen.push(`${command.name}: unavailable`); continue; }
    await button.click();
    await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.openCommand), null, { timeout: 15000 }).catch(() => {});
    const kind = await openKind(page);
    // A sketch shows its own ribbon instead of the Solid one: no Solid button to click (the routing is unit-tested for it).
    if (!await thread.isVisible()) { seen.push(`${command.name} (${kind ?? '-'}): Solid ribbon hidden`); continue; }
    assert.equal(await thread.isDisabled(), true, `${command.name}: Thread is unavailable on a plain box`);
    const box = await thread.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.blocked), null, { timeout: 10000 });
    const reason = await page.locator('#status').getAttribute('data-blocked');
    const pattern = new RegExp(reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const place = await exactlyOne(page, pattern, `${command.name} (${kind ?? 'nothing open'}): "${reason}"`);
    seen.push(`${command.name} (${kind ?? '-'}): ${place}`);
  }
  await closeAll(page);
  return seen;
}
