import assert from 'node:assert/strict';
import { originPlane } from './origin-pick.js';

// The command palette by real keys and clicks: it lists what the ribbon menus offer, runs a command by name,
// keeps modeling shortcuts out while it is open, and works with the ribbon hidden. Leaves an empty workspace with the ribbon shown.
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const palette = (page) => page.evaluate(() => {
  const root = document.querySelector('#command-palette');
  const rows = [...document.querySelectorAll('#command-palette-list [role="option"]')];
  const row = (node) => ({ label: node.querySelector('.cp-label').textContent, group: node.querySelector('.cp-group').textContent, shortcut: node.querySelector('kbd')?.textContent ?? '', disabled: node.getAttribute('aria-disabled') === 'true', selected: node.getAttribute('aria-selected') === 'true' });
  return {
    open: !root.hidden, focused: document.activeElement?.id === 'command-palette-input', value: document.querySelector('#command-palette-input').value,
    rows: rows.map(row), hint: document.querySelector('#command-palette-hint').textContent, expanded: document.querySelector('#command-search').getAttribute('aria-expanded'),
  };
});
const labels = (state) => state.rows.map((row) => row.label);
const menuLabels = (page, selector) => page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((item) => !item.hidden).map((item) => [...item.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim()), selector);

export async function exerciseCommandPalette(page) {
  // Ctrl+K opens it with every ribbon command listed.
  await page.keyboard.press('Control+k');
  let state = await palette(page);
  assert.equal(state.open, true);
  assert.equal(state.focused, true, 'typing goes to the search box');
  assert.equal(state.expanded, 'true');
  for (const menu of ['create', 'modify', 'assemble', 'construct', 'inspect', 'insert']) {
    const wanted = await menuLabels(page, `#${menu}-menu button[role^="menuitem"]`);
    assert.ok(wanted.length > 0, `${menu} menu has items`);
    for (const label of wanted) assert.ok(labels(state).includes(label), `${menu} ▸ ${label} is listed`);
  }
  assert.ok(labels(state).includes('Undo') && labels(state).includes('Fit view') && labels(state).includes('Hide the ribbon'), 'app-bar and view commands are listed');
  assert.ok(!labels(state).includes('Finish Sketch'), 'sketch commands are not offered outside a sketch');
  const extrude = state.rows.find((row) => row.label === 'Extrude');
  assert.equal(extrude.shortcut, 'E', 'shortcuts come from the ribbon');
  assert.equal(extrude.disabled, true, 'an unavailable command is shown as unavailable');
  assert.equal(state.rows.filter((row) => row.selected).length, 1);

  // Keys typed here never reach a modeling shortcut.
  await page.keyboard.type('e');
  state = await palette(page);
  assert.equal(state.open, true);
  assert.equal(state.value, 'e');
  assert.equal(await page.locator('#extrude-panel, #box-panel').evaluateAll((nodes) => nodes.some((node) => !node.hidden)), false, 'E did not start a command');

  // An unavailable command stays put and says so.
  await page.locator('#command-palette-input').fill('fillet');
  state = await palette(page);
  assert.equal(state.rows[0].label, 'Fillet');
  await page.keyboard.press('Enter');
  state = await palette(page);
  assert.equal(state.open, true, 'Enter on an unavailable command does nothing');
  assert.match(state.hint, /^Not available now/);

  // Esc closes it and nothing else.
  await page.keyboard.press('Escape');
  state = await palette(page);
  assert.equal(state.open, false);
  assert.equal(state.expanded, 'false');

  // Type a name, Enter: the command starts exactly as from the ribbon.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('box');
  state = await palette(page);
  assert.equal(state.rows[0].label, 'Box');
  assert.equal(state.rows[0].disabled, false);
  await page.keyboard.press('Enter');
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'BOX');
  assert.equal((await palette(page)).open, false);
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });

  // S opens it outside a sketch, without typing the letter; the last command is offered first.
  await page.keyboard.press('s');
  state = await palette(page);
  assert.equal(state.open, true);
  assert.equal(state.value, '');
  assert.equal(state.rows[0].label, 'Box');
  assert.match(state.rows[0].group, /^Recent/);
  // Arrows move the highlight and wrap.
  await page.keyboard.press('ArrowDown');
  assert.equal((await palette(page)).rows.findIndex((row) => row.selected), 1);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  state = await palette(page);
  assert.equal(state.rows.findIndex((row) => row.selected), state.rows.length - 1);
  // A click outside closes it.
  await page.mouse.click(700, 600);
  assert.equal((await palette(page)).open, false);

  // Space opens it too, without typing the space, even while a button clicked with the mouse still has focus.
  await page.keyboard.press('Space');
  state = await palette(page);
  assert.equal(state.open, true, 'Space opens the palette');
  assert.equal(state.value, '');
  await page.keyboard.type('offset plane');
  assert.equal((await palette(page)).value, 'offset plane', 'a space typed in the search box is just a space');
  await page.keyboard.press('Escape');
  const gridBefore = await page.locator('#toggle-grid').getAttribute('aria-pressed');
  await page.locator('#toggle-grid').click();
  const gridClicked = await page.locator('#toggle-grid').getAttribute('aria-pressed');
  assert.notEqual(gridClicked, gridBefore);
  await page.keyboard.press('Space');
  assert.equal((await palette(page)).open, true, 'Space after a mouse click opens the palette');
  assert.equal(await page.locator('#toggle-grid').getAttribute('aria-pressed'), gridClicked, 'and does not press the clicked button again');
  await page.keyboard.press('Escape');
  await page.locator('#toggle-grid').click();
  // A control reached with Tab keeps Space as its own key.
  await page.locator('#command-search').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ribbon-toggle');
  await page.keyboard.press('Space');
  await frames(page);
  assert.equal((await palette(page)).open, false, 'Space on a keyboard-focused button presses that button');
  assert.equal(await page.locator('#ribbon').isVisible(), false);
  await page.keyboard.press('Space');
  await frames(page);
  assert.equal(await page.locator('#ribbon').isVisible(), true);
  await page.locator('#viewport').click({ position: { x: 500, y: 500 } });

  // The app-bar button opens it; a row runs on click.
  await page.locator('#command-search').click();
  await page.locator('#command-palette-input').fill('cyl');
  state = await palette(page);
  assert.equal(state.rows[0].label, 'Cylinder');
  await page.locator('#command-palette-list [role="option"]').first().click();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#panel-title').innerText(), 'CYLINDER');
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
}

export async function exercisePaletteWithoutRibbon(page) {
  // With the ribbon hidden the palette still reaches everything, including a new sketch.
  await page.keyboard.press('Control+F1');
  await frames(page);
  assert.equal(await page.locator('#ribbon').isVisible(), false);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('create sketch');
  let state = await palette(page);
  assert.equal(state.rows[0].label, 'Create Sketch');
  await page.keyboard.press('Enter');
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();

  // Inside a sketch S is the Select tool, and the palette lists the sketch commands instead of the solid ones.
  await page.keyboard.press('s');
  assert.equal((await palette(page)).open, false, 'S stays the sketch Select tool');
  await page.keyboard.press('Space');
  assert.equal((await palette(page)).open, true, 'Space opens the palette in a sketch');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  state = await palette(page);
  assert.equal(state.open, true);
  for (const label of ['Line', 'Finish Sketch', 'Cancel Sketch', 'Coincident']) assert.ok(labels(state).includes(label), `${label} is listed in a sketch`);
  assert.ok(!labels(state).includes('Box') && !labels(state).includes('Boundary Fill'), 'solid commands are not offered in a sketch');
  const sketchMenu = await menuLabels(page, '#sketch-create-menu button[role="menuitem"], #sketch-modify-menu button[role="menuitem"], #sketch-constraints-menu button[role="menuitem"]');
  for (const label of sketchMenu) assert.ok(labels(state).includes(label), `sketch ▸ ${label} is listed`);
  assert.equal(new Set(state.rows.map((row) => `${row.group}|${row.label}`)).size, state.rows.length, 'no command is listed twice');
  // P is Project in a sketch: Sketch Pattern must not claim it.
  const sketchPattern = state.rows.filter((row) => row.label === 'Sketch Pattern');
  assert.ok(sketchPattern.length, 'Sketch Pattern is listed in a sketch');
  for (const row of sketchPattern) assert.notEqual(row.shortcut, 'P', 'Sketch Pattern shows no P shortcut');

  // Pick a tool by name, then end the sketch by name.
  await page.keyboard.type('line');
  assert.equal((await palette(page)).rows[0].label, 'Line');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#sketch-ribbon button[data-sketch-tool="line"]').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('cancel sk');
  assert.equal((await palette(page)).rows[0].label, 'Cancel Sketch');
  await page.keyboard.press('Enter');
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });

  // The palette can bring the ribbon back.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('ribbon');
  state = await palette(page);
  assert.equal(state.rows[0].label, 'Show the ribbon');
  await page.keyboard.press('Enter');
  await frames(page);
  assert.equal(await page.locator('#ribbon').isVisible(), true);
  assert.equal((await palette(page)).open, false);
}
