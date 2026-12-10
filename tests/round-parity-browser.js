import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { makeBox } from './round-browser.js';

// Fillet as in Plasticity, with the real mouse and keyboard on a 30 x 20 x 25 box: selecting edges starts Fillet by itself (Auto
// Fillet, on by default) while clicks, Ctrl+clicks and double-clicks keep selecting; the handle comes up where the edge was
// clicked; D and C make the size follow the pointer with no button held until a click, A the chamfer angle; T toggles tangent
// edges; a typed minus makes a chamfer; a right click accepts; Esc puts an armed Fillet away and keeps the selection, a second Esc
// clears it; Measure still takes the edge selection; with Auto Fillet off an edge selection is as it was. Targets are off-grid
// points along the edges. Read-only hooks: `#status[data-round-armed]`, `[data-rounding]`, `[data-round-draft]`, `[data-features]`,
// `#viewport[data-edges]`, `#round-gizmo[data-follow]`.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-round-draft') || 'null');
const selectedEdges = async (page) => JSON.parse(await page.locator('#viewport').getAttribute('data-edges') || '[]');
const armed = (page) => status(page).getAttribute('data-round-armed');
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', undefined, { timeout: 10000 });
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 10000 });
const accepted = (page, count) => until(page, (expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count);
const draftWhere = (page, test) => until(page, (source) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.roundDraft && new Function('d', `return ${source}`)(JSON.parse(s.dataset.roundDraft));
}, test);
const timelineTiles = (page) => page.locator('.timeline-feature').count();

// The one handle: its disc, the screen direction its size grows in, and its anchor on the edge (host pixels to client pixels).
async function grip(page) {
  return page.evaluate(() => {
    const host = document.querySelector('#round-gizmo');
    const element = host.querySelector('.rg-handle.rg-a');
    if (host.hasAttribute('hidden') || !element || element.hasAttribute('hidden')) return null;
    const disc = element.querySelector('.rg-disc');
    const guide = host.querySelector('.rg-guide.rg-a');
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length, anchor: { x: box.left + x1, y: box.top + y1 } };
  });
}
// Hover then click a model point (an edge), with modifiers held.
async function clickAt(page, at, modifiers = []) {
  await page.mouse.move(at.x + 4, at.y);
  await page.mouse.move(at.x, at.y);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(at.x, at.y);
  for (const key of modifiers.reverse()) await page.keyboard.up(key);
}
const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) <= px;
// A point of the canvas with nothing on it: near its lower left corner, clear of the panels.
const emptySpot = (page) => page.evaluate(() => {
  const box = document.querySelector('#viewport').getBoundingClientRect();
  for (const [fx, fy] of [[0.08, 0.85], [0.15, 0.8], [0.3, 0.9], [0.5, 0.92]]) {
    const x = box.left + box.width * fx, y = box.top + box.height * fy;
    if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') return { x, y };
  }
  throw new Error('no empty canvas spot');
});

export async function exerciseRoundParity(page) {
  await makeBox(page);
  await settled(page);
  assert.equal(await page.locator('#select-auto-fillet').getAttribute('aria-pressed'), 'true', 'Auto Fillet is on by default');
  let project = await createProjector(page);
  const tiles = await timelineTiles(page);

  // 1. A click on an edge starts Fillet: its panel and handle, the handle at the point clicked (not the midpoint), nothing in
  //    the timeline, no session open yet.
  const clickA = project([30, 3.1, 25]);
  await clickAt(page, clickA);
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');
  assert.equal(await page.locator('#round-panel').isVisible(), true, 'the Fillet panel comes up');
  assert.equal(await page.locator('#round-title').innerText(), 'FILLET');
  assert.equal(await page.locator('#round-edges').innerText(), '1 edge');
  assert.equal(await status(page).getAttribute('data-rounding'), null, 'armed, not a session: nothing is being edited');
  assert.equal((await features(page)).length, 1);
  assert.equal(await timelineTiles(page), tiles, 'nothing in the timeline');
  let handle = await grip(page);
  assert.ok(handle && near(handle.anchor, clickA, 3), `the handle sits where the edge was clicked (${JSON.stringify(handle?.anchor)} vs ${JSON.stringify(clickA)})`);
  const middle = project([30, 10, 25]);
  assert.ok(Math.hypot(clickA.x - middle.x, clickA.y - middle.y) > 8 && Math.hypot(handle.anchor.x - middle.x, handle.anchor.y - middle.y) > 2 * Math.hypot(handle.anchor.x - clickA.x, handle.anchor.y - clickA.y), 'not at the midpoint');
  assert.match(await status(page).innerText(), /1 edge selected · Fillet/);

  // 2. Measure still takes the edge selection (no Fillet in its way), and closing it leaves the selection.
  await page.keyboard.press('i');
  await until(page, () => {
    const measure = JSON.parse(document.querySelector('#viewport').dataset.measure || 'null');
    return document.querySelector('#status').dataset.measuring === 'true' && measure?.rows?.['s1.length'] === '20.000 mm';
  });
  assert.equal(await page.locator('#round-panel').isHidden(), true, 'the armed Fillet steps aside for Measure');
  assert.equal(await status(page).getAttribute('data-rounding'), null);
  await page.keyboard.press('Escape');
  await until(page, () => document.querySelector('#status').dataset.measuring !== 'true');
  // Measure may keep or clear what it was given; either way a click on the edge arms Fillet again.
  if (await armed(page) !== '1') {
    await clickAt(page, clickA);
    await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');
  }

  // 3. Ctrl+click adds an edge: the Fillet takes both, its handle moves to the new click.
  const clickB = project([17.3, 0, 25]);
  await clickAt(page, clickB, ['Control']);
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '2');
  assert.equal(await page.locator('#round-edges').innerText(), '2 edges');
  handle = await grip(page);
  assert.ok(near(handle.anchor, clickB, 3), 'the handle follows the last click');
  // Ctrl+click again takes it out.
  await clickAt(page, clickB, ['Control']);
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');

  // 4. Esc puts the armed Fillet away and keeps the selection; a second Esc clears it.
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('#status').dataset.roundArmed);
  assert.equal(await page.locator('#round-panel').isHidden(), true);
  assert.equal((await selectedEdges(page)).length, 1, 'the edge stays selected');
  await page.keyboard.press('Escape');
  await until(page, () => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 0);

  // 4b. A box (Edges mode, a right-to-left crossing box over the middle of the edge) arms Fillet too, with its handle at the
  //     edge's midpoint (no click point).
  await page.locator('#select-modes [data-select-mode="edge"]').click();
  const boxAt = project([30, 13.3, 25]);
  await page.mouse.move(boxAt.x + 6, boxAt.y + 6);
  await page.mouse.down();
  await page.mouse.move(boxAt.x - 6, boxAt.y - 6, { steps: 6 });
  await page.mouse.up();
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');
  handle = await grip(page);
  assert.ok(near(handle.anchor, project([30, 10, 25]), 3), `a box puts the handle at the midpoint (${JSON.stringify(handle.anchor)})`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await until(page, () => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 0);
  await page.locator('#select-modes [data-select-mode="all"]').click();

  // 5. D: the size follows the pointer with no button held, outwards a fillet; a click fixes it and selects nothing.
  await clickAt(page, clickA);
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');
  handle = await grip(page);
  const start = { x: handle.x + 30 * handle.dy, y: handle.y - 30 * handle.dx };
  await page.mouse.move(start.x, start.y);
  await page.keyboard.press('d');
  await until(page, () => document.querySelector('#round-gizmo').dataset.follow === 'fillet' && document.querySelector('#status').dataset.rounding === 'true');
  assert.equal((await features(page)).length, 1, 'still nothing committed');
  // Armed, it opens with no size, as Plasticity's does: not at the 1 mm start a Fillet opened with F gets (round-start.js).
  assert.ok(!((await draft(page))?.size > 0), `an armed Fillet opens with no size (${JSON.stringify(await draft(page))})`);
  await page.mouse.move(start.x + 40 * handle.dx, start.y + 40 * handle.dy, { steps: 5 });
  await draftWhere(page, "d.kind === 'fillet' && d.size > 0.5");
  const followed = (await draft(page)).size;
  await page.mouse.click(start.x + 40 * handle.dx, start.y + 40 * handle.dy);
  await until(page, () => !document.querySelector('#round-gizmo').dataset.follow);
  await page.mouse.move(start.x + 90 * handle.dx, start.y + 90 * handle.dy, { steps: 3 });
  await settled(page);
  assert.equal((await draft(page)).size, followed, 'the click fixed the size: moving on changes nothing');
  assert.equal((await draft(page)).edges.length, 1, 'the fixing click picked no edge');

  // 6. C: a chamfer of the same size, growing back through the edge.
  await page.mouse.move(start.x, start.y);
  await page.keyboard.press('c');
  await until(page, () => document.querySelector('#round-gizmo').dataset.follow === 'chamfer');
  await draftWhere(page, `d.kind === 'chamfer' && Math.abs(d.size - ${followed}) < 1e-9`);
  assert.equal(await page.locator('#round-title').innerText(), 'CHAMFER');
  await page.mouse.move(start.x - 20 * handle.dx, start.y - 20 * handle.dy, { steps: 4 });
  await draftWhere(page, `d.kind === 'chamfer' && d.size > ${followed} + 0.3`);
  // A digit fixes it and types into the handle's field.
  await page.keyboard.type('2');
  await until(page, () => !document.querySelector('#round-gizmo').dataset.follow);
  await draftWhere(page, "d.kind === 'chamfer' && d.size === 2");

  // 7. A: the chamfer angle follows the pointer turning about the handle, as a Distance and Angle chamfer.
  // A click on empty canvas leaves the typed field (and picks nothing), so the keys are the Fillet's again.
  const blank = await emptySpot(page);
  await page.mouse.click(blank.x, blank.y);
  await until(page, () => !document.querySelector('.gizmo-field')?.contains(document.activeElement));
  handle = await grip(page);
  await page.mouse.move(handle.anchor.x + 60, handle.anchor.y);
  await page.keyboard.press('a');
  await until(page, () => document.querySelector('#round-gizmo').dataset.follow === 'angle');
  await page.mouse.move(handle.anchor.x + 60 * Math.cos(0.4), handle.anchor.y - 60 * Math.sin(0.4), { steps: 4 });
  await draftWhere(page, "d.kind === 'chamfer' && d.chamferType === 'angle' && d.angle > 60 && d.angle < 75");
  await page.mouse.click(handle.anchor.x + 60 * Math.cos(0.4), handle.anchor.y - 60 * Math.sin(0.4));
  await until(page, () => !document.querySelector('#round-gizmo').dataset.follow);

  // 8. T toggles tangent edges, both ways.
  await page.keyboard.press('t');
  await draftWhere(page, 'd.chain === false');
  assert.equal(await page.locator('#round-chain').isChecked(), false);
  await page.keyboard.press('t');
  await draftWhere(page, 'd.chain === undefined');
  assert.equal(await page.locator('#round-chain').isChecked(), true);

  // 9. A typed minus in the panel's size field is a chamfer; the field keeps what is typed.
  await page.getByRole('button', { name: 'Fillet', exact: true }).click();
  await draftWhere(page, "d.kind === 'fillet'");
  const size = page.locator('#round-size');
  await size.click();
  await size.fill('');
  await page.keyboard.type('-1.7');
  await draftWhere(page, "d.kind === 'chamfer' && d.size === 1.7");
  assert.equal(await size.inputValue(), '-1.7', 'the field is not rewritten while typing');
  // Taking the minus away again gives the fillet back.
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await draftWhere(page, "d.kind === 'fillet' && d.size === 1.7");
  await page.keyboard.press('Home');
  await page.keyboard.type('-');
  await draftWhere(page, "d.kind === 'chamfer' && d.size === 1.7");
  await size.blur();

  // 10. A right press that moves opens the radial menu; a right click accepts: one feature, one Undo step.
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(empty.x + 40, empty.y + 10, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await until(page, () => !document.querySelector('#radial-menu').hidden);
  await page.keyboard.press('Escape');
  await until(page, () => document.querySelector('#radial-menu').hidden);
  assert.equal(await status(page).getAttribute('data-rounding'), 'true', 'the right drag did not accept');
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await accepted(page, 2);
  const made = (await features(page))[1];
  assert.deepEqual([made.type, made.kind, made.size, made.edges.length], ['round', 'chamfer', 1.7, 1]);
  assert.equal(await page.locator('#radial-menu').isHidden(), true, 'the accepting right click opens no menu');
  await page.keyboard.press('Control+z');
  await accepted(page, 1);

  // 11. Double-click on an edge still selects its tangent chain, and the armed Fillet covers the chain. First a fillet on the
  //     vertical corner edge (made from the panel of an armed Fillet), so the top edges and its arc form a chain.
  project = await createProjector(page);
  await clickAt(page, project([30, 0, 12.3]));
  await until(page, () => document.querySelector('#status').dataset.roundArmed === '1');
  await page.locator('#round-size').click();
  await page.keyboard.type('4');
  await draftWhere(page, "d.kind === 'fillet' && d.size === 4");
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  project = await createProjector(page);
  const chainAt = project([30, 13.7, 25]);
  await page.mouse.move(chainAt.x + 4, chainAt.y);
  await page.mouse.move(chainAt.x, chainAt.y);
  await page.mouse.dblclick(chainAt.x, chainAt.y);
  await until(page, () => Number(document.querySelector('#status').dataset.roundArmed) >= 3);
  const chain = (await selectedEdges(page)).length;
  assert.ok(chain >= 3, `the chain: both top edges and the arc between them (${chain})`);
  handle = await grip(page);
  assert.ok(near(handle.anchor, chainAt, 3), 'the handle sits where the edge was double-clicked');
  await page.mouse.move(handle.x + 30 * handle.dy, handle.y - 30 * handle.dx);
  await page.keyboard.press('d');
  await until(page, () => document.querySelector('#round-gizmo').dataset.follow === 'fillet');
  await page.keyboard.type('1.5');
  await draftWhere(page, `d.kind === 'fillet' && d.size === 1.5 && d.edges.length === ${chain}`);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  assert.equal((await features(page))[2].edges.length, chain, 'the fillet covers the whole chain');

  // 12. Auto Fillet off: an edge selection is a selection, with its handle, and one Esc clears it.
  await page.locator('#select-menu-button').click();
  await page.locator('#select-auto-fillet').click();
  assert.equal(await page.locator('#select-auto-fillet').getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Escape');
  project = await createProjector(page);
  await clickAt(page, project([0, 0, 11.3]));
  await until(page, () => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 1);
  assert.equal(await armed(page), null);
  assert.equal(await page.locator('#round-panel').isHidden(), true, 'no panel with Auto Fillet off');
  assert.ok(await grip(page), 'the edge still has its handle');
  await page.keyboard.press('d');
  assert.equal(await status(page).getAttribute('data-rounding'), null, 'D does not start Fillet with Auto Fillet off');
  await page.keyboard.press('Escape');
  await until(page, () => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 0);
  // Remembered in this browser; turned back on for whoever comes next.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('idea-foundry.view-preferences')).values.autoFillet), false);
  await page.locator('#select-menu-button').click();
  await page.locator('#select-auto-fillet').click();
  await page.keyboard.press('Escape');
}
