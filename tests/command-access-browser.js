import assert from 'node:assert/strict';
import { originPlane } from './origin-pick.js';

// Custom keys, the available-now view, the radial menu and the selection modes, by real keys and the real mouse.
// Leaves an empty workspace with default keys, pins, filters and the ribbon shown.
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const palette = (page) => page.evaluate(() => {
  const root = document.querySelector('#command-palette');
  const row = (node) => ({ label: node.querySelector('.cp-label').textContent, key: node.dataset.command, shortcut: node.querySelector('kbd')?.textContent ?? '', custom: node.querySelector('kbd')?.dataset.custom === 'true', pinned: node.querySelector('.cp-pin')?.dataset.pinned === 'true', disabled: node.getAttribute('aria-disabled') === 'true', selected: node.getAttribute('aria-selected') === 'true' });
  return { open: !root.hidden, capture: root.dataset.capture === 'true', view: root.dataset.view, value: document.querySelector('#command-palette-input').value, rows: [...document.querySelectorAll('#command-palette-list [role="option"]')].map(row), hint: document.querySelector('#command-palette-hint').textContent };
});
const radial = (page) => page.evaluate(() => {
  const root = document.querySelector('#radial-menu');
  const box = root.getBoundingClientRect();
  return {
    open: !root.hidden, x: box.left, y: box.top, centre: document.querySelector('#radial-centre').textContent,
    items: [...document.querySelectorAll('#radial-ring .radial-item')].map((node) => { const r = node.getBoundingClientRect(); return { key: node.dataset.command, label: node.querySelector('.radial-label').textContent, x: r.left + r.width / 2, y: r.top + r.height / 2, selected: node.getAttribute('aria-selected') === 'true', disabled: node.getAttribute('aria-disabled') === 'true' }; }),
  };
});
const options = async (page) => JSON.parse(await page.locator('#viewport').getAttribute('data-select-options'));
const onFilters = async (page) => Object.entries((await options(page)).filters).filter(([, on]) => on).map(([id]) => id);
const modes = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#select-modes [data-select-mode]')].map((b) => [b.dataset.selectMode, b.getAttribute('aria-pressed') === 'true'])));
const boxPanel = (page) => page.locator('#box-panel');
const find = async (page, text) => { await page.keyboard.press('Control+k'); await page.keyboard.type(text); return palette(page); };
const CANVAS = { x: 640, y: 520 };

export async function exerciseCustomKeys(page, { reload }) {
  // Tab on a palette row asks for a key; the key then runs the command from anywhere.
  let state = await find(page, 'box');
  assert.equal(state.rows[0].label, 'Box');
  assert.equal(state.rows[0].shortcut, '');
  await page.keyboard.press('Tab');
  state = await palette(page);
  assert.equal(state.capture, true);
  assert.match(state.hint, /^Press the key for Box/);
  await page.keyboard.press('Shift');
  assert.equal((await palette(page)).capture, true, 'a modifier alone keeps waiting');
  await page.keyboard.press('b');
  state = await palette(page);
  assert.equal(state.capture, false);
  assert.equal(state.open, true, 'assigning a key does not run the command');
  assert.equal(state.rows.find((row) => row.label === 'Box').shortcut, 'B');
  assert.equal(state.rows.find((row) => row.label === 'Box').custom, true);
  assert.equal(state.rows.find((row) => row.selected).label, 'Box', 'the row stays highlighted');
  assert.match(state.hint, /^B now runs Box/);
  assert.equal(state.value, 'box', 'the key was not typed into the search box');
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'BOX');
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // A reserved key is refused; a custom key can replace a built-in one, and the built-in comes back when it is removed.
  state = await find(page, 'cylinder');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  state = await palette(page);
  assert.match(state.hint, /Enter keeps its fixed meaning/);
  assert.equal(state.rows[0].shortcut, '');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  state = await palette(page);
  assert.equal(state.capture, false);
  assert.equal(state.open, true, 'Esc cancels the key request, not the palette');
  await page.keyboard.press('Tab');
  await page.keyboard.press('m');
  state = await palette(page);
  assert.match(state.hint, /^M now runs Cylinder · instead of Move\/Copy/);
  await page.keyboard.press('Escape');
  state = await find(page, 'move');
  assert.equal(state.rows.find((row) => row.label === 'Move/Copy').shortcut, '', 'the built-in key is no longer shown on the command that lost it');
  await page.keyboard.press('Escape');
  await page.keyboard.press('m');
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'CYLINDER', 'the custom key wins over the built-in M');
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // Giving B to another command moves it; the keys survive a reload.
  state = await find(page, 'sphere');
  await page.keyboard.press('Tab');
  await page.keyboard.press('b');
  assert.match((await palette(page)).hint, /^B now runs Sphere · it no longer runs Box/);
  await page.keyboard.press('Escape');
  await reload();
  state = await find(page, 'sphere');
  assert.equal(state.rows[0].shortcut, 'B', 'custom keys are remembered');
  await page.keyboard.press('Escape');
  // A custom key does not type into a field or fire while a field has focus.
  await page.keyboard.press('b');
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'SPHERE');
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // Backspace in the key request removes the key (also by right-click on the row).
  state = await find(page, 'sphere');
  await page.locator('#command-palette-list [role="option"]').first().click({ button: 'right' });
  assert.equal((await palette(page)).capture, true, 'a right-click on a row asks for its key');
  await page.keyboard.press('Backspace');
  state = await palette(page);
  assert.match(state.hint, /^B no longer runs Sphere/);
  assert.equal(state.rows[0].shortcut, '');
  await page.keyboard.press('Escape');
  state = await find(page, 'cylinder');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  state = await find(page, 'move');
  assert.equal(state.rows.find((row) => row.label === 'Move/Copy').shortcut, 'M', 'the built-in key shows again');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => localStorage.getItem('idea-foundry.keymap')), null, 'no custom keys are left');
  await page.keyboard.press('b');
  await frames(page);
  assert.equal(await boxPanel(page).isVisible(), false, 'B does nothing again');
}

export async function exerciseAvailableView(page) {
  // Shift+Space lists only what would run right now.
  await page.locator('#viewport').click({ position: { x: 500, y: 500 } });
  await page.keyboard.press('Shift+Space');
  let state = await palette(page);
  assert.equal(state.open, true);
  assert.equal(state.view, 'available');
  assert.ok(state.rows.length > 3);
  assert.equal(state.rows.some((row) => row.disabled), false, 'nothing unavailable is listed');
  const labels = state.rows.map((row) => row.label);
  assert.ok(labels.includes('Box') && labels.includes('Create Sketch'));
  assert.ok(!labels.includes('Fillet') && !labels.includes('Extrude'), 'commands that need a selection are left out of an empty workspace');
  assert.ok(!labels.includes('Save Project') && !labels.includes('Undo'), 'File, Edit and View entries are left out');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  state = await palette(page);
  assert.equal(state.view, 'all');
  assert.ok(state.rows.some((row) => row.disabled), 'the full list comes back');
  await page.keyboard.press('Escape');
}

export async function exerciseRadialMenu(page) {
  // A right-click on the canvas opens the ring of pinned commands at the pointer.
  await page.mouse.click(CANVAS.x, CANVAS.y, { button: 'right' });
  let menu = await radial(page);
  assert.equal(menu.open, true);
  assert.ok(Math.abs(menu.x - CANVAS.x) <= 1 && Math.abs(menu.y - CANVAS.y) <= 1, 'centred on the pointer');
  // Repeat has the first slot (command flow), then come the pins.
  assert.equal(menu.items[0].key, 'repeat-command', 'Repeat sits in the first slot');
  assert.deepEqual(menu.items.slice(1).map((item) => item.label), ['Create Sketch', 'Extrude', 'Press Pull', 'Fillet', 'Move/Copy', 'Box', 'Shell', 'Measure'], 'the default solid pins');
  assert.ok(Math.abs(menu.items[0].x - CANVAS.x) <= 1 && menu.items[0].y < CANVAS.y - 60, 'the first sits straight up');
  assert.equal(menu.items.find((item) => item.label === 'Fillet').disabled, true, 'unavailable commands are shown as unavailable');
  assert.equal(await page.locator('#viewport').getAttribute('data-select-state').then((v) => JSON.parse(v).body.length), 0);
  // Pointing in a direction highlights that command, even well past it.
  const box = menu.items.find((item) => item.label === 'Box');
  await page.mouse.move(CANVAS.x + (box.x - CANVAS.x) * 1.8, CANVAS.y + (box.y - CANVAS.y) * 1.8, { steps: 4 });
  menu = await radial(page);
  assert.equal(menu.items.find((item) => item.selected)?.label, 'Box');
  assert.equal(menu.centre, 'Box');
  // Esc closes it without touching anything else.
  await page.keyboard.press('Escape');
  assert.equal((await radial(page)).open, false);
  assert.equal(await boxPanel(page).isVisible(), false);

  // Click a command.
  await page.mouse.click(CANVAS.x, CANVAS.y, { button: 'right' });
  menu = await radial(page);
  const target = menu.items.find((item) => item.label === 'Box');
  await page.mouse.click(target.x, target.y);
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'BOX');
  assert.equal((await radial(page)).open, false);
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // Press, move, release: one gesture.
  await page.mouse.move(CANVAS.x, CANVAS.y);
  await page.mouse.down({ button: 'right' });
  menu = await radial(page);
  assert.equal(menu.open, true);
  const sketch = menu.items.find((item) => item.label === 'Box');
  await page.mouse.move(sketch.x, sketch.y, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await boxPanel(page).waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // While another command is open the gesture is off: the menu opens and stays, and that command is untouched.
  await page.locator('#create-box').click();
  await boxPanel(page).waitFor({ state: 'visible' });
  await page.mouse.move(CANVAS.x, CANVAS.y);
  await page.mouse.down({ button: 'right' });
  menu = await radial(page);
  const cylinderless = menu.items.find((item) => item.label === 'Create Sketch');
  await page.mouse.move(cylinderless.x, cylinderless.y, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  menu = await radial(page);
  assert.equal(menu.open, true, 'release does not run a command while the Box is open');
  assert.equal(await page.locator('#panel-title').innerText(), 'BOX');
  await page.keyboard.press('Escape');
  assert.equal((await radial(page)).open, false);
  assert.equal(await boxPanel(page).isVisible(), true, 'Esc closed the menu only');
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // An unavailable command does not run; a click in the middle or outside the ring's directions dismisses.
  await page.mouse.click(CANVAS.x, CANVAS.y, { button: 'right' });
  menu = await radial(page);
  const fillet = menu.items.find((item) => item.label === 'Fillet');
  await page.mouse.click(fillet.x, fillet.y);
  menu = await radial(page);
  assert.equal(menu.open, true, 'an unavailable command leaves the menu open');
  assert.match(menu.centre, /Fillet · Needs a body with edges/, 'the centre says why');
  await page.mouse.click(CANVAS.x, CANVAS.y);
  assert.equal((await radial(page)).open, false, 'a click in the middle dismisses');

  // The ` key opens it at the pointer; number keys pick; arrows and Enter work too.
  await page.mouse.move(CANVAS.x + 60, CANVAS.y - 40);
  await page.keyboard.press('Backquote');
  menu = await radial(page);
  assert.equal(menu.open, true);
  assert.ok(Math.abs(menu.x - (CANVAS.x + 60)) <= 1);
  await page.keyboard.press('7');
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'BOX', 'the sixth pin, after Repeat');
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });

  // Pins are managed in the palette: Ctrl+Enter or the row's pin.
  let state = await find(page, 'torus');
  assert.equal(state.rows[0].pinned, false);
  await page.keyboard.press('Control+Enter');
  state = await palette(page);
  assert.equal(state.rows[0].pinned, true);
  assert.match(state.hint, /Torus is pinned to the radial menu/);
  await page.keyboard.press('Escape');
  state = await find(page, 'shell');
  assert.equal(state.rows[0].pinned, true);
  await page.locator('#command-palette-list [role="option"] .cp-pin').first().click();
  state = await palette(page);
  assert.equal(state.rows[0].pinned, false);
  assert.equal(state.open, true, 'the pin does not run the command');
  await page.keyboard.press('Escape');
  await page.mouse.click(CANVAS.x, CANVAS.y, { button: 'right' });
  menu = await radial(page);
  assert.deepEqual(menu.items.slice(1).map((item) => item.label), ['Create Sketch', 'Extrude', 'Press Pull', 'Fillet', 'Move/Copy', 'Box', 'Measure', 'Torus']);
  await page.keyboard.press('Escape');
  // Put the defaults back.
  await page.evaluate(() => localStorage.removeItem('idea-foundry.radial-pins'));
}

export async function exerciseRadialInSketch(page) {
  // Inside a sketch the ring carries the pinned sketch commands.
  await page.locator('#create-sketch').click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.mouse.click(CANVAS.x, CANVAS.y, { button: 'right' });
  let menu = await radial(page);
  assert.equal(menu.open, true);
  assert.deepEqual(menu.items.map((item) => item.label), ['Line', '2-Point Rectangle', 'Center Circle', '3-Point Arc', 'Trim', 'Offset', 'Sketch Dimension', 'Finish Sketch']);
  const circle = menu.items.find((item) => item.label === 'Center Circle');
  await page.mouse.click(circle.x, circle.y);
  assert.equal((await radial(page)).open, false);
  assert.equal(await page.locator('#sketch-ribbon button[data-sketch-tool="circle"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#sketch-panel').isVisible(), true, 'still in the sketch');
  await page.locator('#sketch-cancel').click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
}

export async function exerciseSelectionModes(page) {
  const ALL = ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch', 'construction', 'canvases'];
  assert.deepEqual(await onFilters(page), ALL);
  assert.deepEqual(await modes(page), { vertex: false, edge: false, face: false, body: false, all: true });
  // 3: faces only. The strip and the SELECT filters both show it.
  await page.keyboard.press('3');
  assert.deepEqual(await onFilters(page), ['faces']);
  assert.deepEqual(await modes(page), { vertex: false, edge: false, face: true, body: false, all: false });
  await page.keyboard.press('2');
  assert.deepEqual(await onFilters(page), ['edges', 'sketch']);
  await page.keyboard.press('1');
  assert.deepEqual(await onFilters(page), ['vertices']);
  await page.keyboard.press('4');
  assert.deepEqual(await onFilters(page), ['bodies']);
  // Shift mixes kinds in and out.
  await page.keyboard.press('Shift+3');
  assert.deepEqual(await onFilters(page), ['bodies', 'faces']);
  assert.deepEqual(await modes(page), { vertex: false, edge: false, face: true, body: true, all: false });
  await page.keyboard.press('Shift+4');
  assert.deepEqual(await onFilters(page), ['faces']);
  await page.keyboard.press('Shift+3');
  assert.deepEqual(await onFilters(page), ['faces'], 'the last kind stays on');
  // The strip's buttons do the same; 5 restores everything.
  await page.locator('#select-modes [data-select-mode="edge"]').click();
  assert.deepEqual(await onFilters(page), ['edges', 'sketch']);
  await page.locator('#select-modes [data-select-mode="body"]').click({ modifiers: ['Shift'] });
  assert.deepEqual(await onFilters(page), ['bodies', 'edges', 'sketch']);
  await page.keyboard.press('5');
  assert.deepEqual(await onFilters(page), ALL);
  assert.deepEqual(await modes(page), { vertex: false, edge: false, face: false, body: false, all: true });
  // While a command is open the keys belong to it: typing a size does not change the mode.
  await page.locator('#create-box').click();
  await boxPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#select-modes [data-select-mode="face"]').isDisabled(), true);
  await page.keyboard.press('3');
  assert.deepEqual(await onFilters(page), ALL);
  await page.keyboard.press('Escape');
  await boxPanel(page).waitFor({ state: 'hidden' });
}

export async function exerciseViewAndSelectCommands(page) {
  const { box } = await import('./component-inspect-helpers.js');
  const camera = () => page.locator('#viewport canvas').getAttribute('data-camera').then(JSON.parse);
  const direction = async () => { const [position, target] = await camera(); const d = position.map((v, i) => v - target[i]); const n = Math.hypot(...d); return d.map((v) => Math.round((v / n) * 1000) / 1000 + 0); }; // + 0 turns -0 into 0
  // The view change is animated: wait until the camera looks along the wanted direction (or `test` accepts it).
  const lookingAlong = (expected) => page.waitForFunction((want) => {
    const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
    const d = position.map((v, i) => v - target[i]);
    const n = Math.hypot(...d);
    return d.every((v, i) => Math.abs(v / n - want[i]) < 1e-5);
  }, expected, { timeout: 10000 });
  const along = async (expected, message) => { const d = await direction(); assert.ok(d.every((v, i) => Math.abs(v - expected[i]) <= 0.001), `${message}: ${d}`); };
  const selectedBodies = async () => JSON.parse(await page.locator('#viewport').getAttribute('data-select-state')).body;
  const bodyCount = () => page.locator('#status').getAttribute('data-bodies').then(Number);
  const run = async (text, label) => { const state = await find(page, text); assert.equal(state.rows[0].label, label); assert.equal(state.rows[0].disabled, false, `${label} is available`); await page.keyboard.press('Enter'); };

  // Numpad views, and the same views by name from the palette.
  for (const [key, expected] of [['Numpad1', [0, -1, 0]], ['Numpad3', [1, 0, 0]], ['Numpad7', [0, 0, 1]], ['Control+Numpad1', [0, 1, 0]], ['Control+Numpad7', [0, 0, -1]]]) {
    await page.keyboard.press(key);
    await lookingAlong(expected).catch(() => {});
    await along(expected, `${key} looks along ${expected}`);
  }
  await run('left view', 'Left View');
  await lookingAlong([-1, 0, 0]).catch(() => {});
  await along([-1, 0, 0], 'Left View from the palette');
  let state = await find(page, 'front view');
  assert.equal(state.rows[0].shortcut, 'Num1', 'the view key is shown');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Numpad0');
  await page.waitForFunction(() => { const [p, t] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera); return p[0] - t[0] > 1 && p[1] - t[1] < -1 && p[2] - t[2] > 1; }, null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(600);
  const home = await direction();
  assert.ok(home[0] > 0 && home[1] < 0 && home[2] > 0, 'Home is the isometric view');

  // With nothing in the model the selection commands are listed as unavailable.
  state = await find(page, 'select all');
  assert.equal(state.rows[0].label, 'Select All Bodies');
  assert.equal(state.rows[0].disabled, true);
  await page.keyboard.press('Escape');

  // Two boxes.
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  assert.equal(await bodyCount(), 2);
  const ids = Object.keys(JSON.parse(await page.locator('#status').getAttribute('data-body-bounds')));

  await run('select all', 'Select All Bodies');
  assert.deepEqual((await selectedBodies()).sort(), [...ids].sort());
  await run('deselect', 'Deselect All');
  assert.deepEqual(await selectedBodies(), []);
  // Select one from the Browser, invert to the other.
  await page.locator('.body-row').first().click();
  const first = await selectedBodies();
  assert.equal(first.length, 1);
  await run('invert', 'Invert Selection');
  const other = await selectedBodies();
  assert.equal(other.length, 1);
  assert.notEqual(other[0], first[0]);

  // Isolate shows only the selected body for now: the other is no longer drawn, the document's visibility is not written (no Undo
  // step), and Show All Bodies ends it.
  const hiddenIds = async () => JSON.parse(await page.locator('#status').getAttribute('data-assembly') || '{}').hiddenBodies ?? [];
  const waitHidden = (count) => page.waitForFunction((want) => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === want, count, { timeout: 30000 });
  const drawn = () => page.locator('#viewport').getAttribute('data-shown-bodies').then((text) => (text ? text.split(',') : []));
  const undoEnabled = await page.locator('#undo').isEnabled();
  await run('isolate', 'Isolate Selected');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.isolated, null, { timeout: 30000 });
  assert.deepEqual(await drawn(), other, 'only the isolated body is drawn');
  assert.deepEqual(await hiddenIds(), [], 'Isolate writes no visibility to the document');
  assert.equal(await page.locator('#undo').isEnabled(), undoEnabled, 'and adds no Undo step');
  assert.equal(await page.locator('#isolate-banner').isVisible(), true, 'the banner says how to leave');
  state = await find(page, 'show all');
  assert.equal(state.rows[0].disabled, false, 'Show All Bodies ends Isolate');
  await page.keyboard.press('Escape');
  await run('show all', 'Show All Bodies');
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated, null, { timeout: 30000 });
  assert.deepEqual((await drawn()).sort(), [...ids].sort(), 'every body is drawn again');
  await waitHidden(0);
  // Hide Selected is the V key's command.
  await page.locator('.body-row').first().click();
  const picked = await selectedBodies();
  state = await find(page, 'hide selected');
  assert.equal(state.rows[0].shortcut, 'V');
  await page.keyboard.press('Enter');
  await waitHidden(1);
  assert.deepEqual(await hiddenIds(), picked);
  await run('show all', 'Show All Bodies');
  await waitHidden(0);
  assert.equal(await bodyCount(), 2, 'visibility never changes the model');
}
