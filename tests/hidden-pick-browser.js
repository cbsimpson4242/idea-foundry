import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { bodies, box, ready } from './component-inspect-helpers.js';

// A hidden body is not in the viewport for any pick (hidden-pick.js). Two overlapping boxes: f1 (20 x 20 x 10 at the origin) lies
// wholly inside f2 (30 x 30 x 30 from -5), so with f2 shown nothing of f1 can be seen. With f2 hidden by its Browser eye: where only
// f2 was, a hover and a click meet nothing; f1 behind f2 is hovered, clicked and boxed through it; and Fillet, picking its edges on
// the model before the command, neither takes f2's edges nor lets f2 cover f1's faces. Real pointer and keyboard input only; reads
// the published hooks `#viewport[data-select-state]`, `[data-preselect-entity]`, `#status[data-assembly]`, `[data-rounding]`,
// `[data-round-draft]` and `canvas[data-hidden-bodies]`.
const viewport = (page) => page.locator('#viewport');
const selectState = async (page) => JSON.parse(await viewport(page).getAttribute('data-select-state') || '{}');
const selectedKeys = async (page) => Object.entries(await selectState(page)).flatMap(([kind, keys]) => keys.map((key) => `${kind}:${key}`));
const preselect = (page) => viewport(page).getAttribute('data-preselect-entity');
const roundDraft = async (page) => JSON.parse(await page.locator('#status').getAttribute('data-round-draft') || 'null');
const away = (page) => page.mouse.move(8, 8);
const settle = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
// The body a selection or preselection key belongs to (every key starts with `body|`, a body key is the id itself).
const bodyOf = (entity) => entity.slice(entity.indexOf(':') + 1).split('|')[0];
async function hover(page, point) {
  await page.mouse.move(point.x + 3, point.y + 2);
  await page.mouse.move(point.x, point.y);
  // Hover is worked out on the pointer move; give it a frame to publish.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function clearSelection(page) {
  await away(page);
  // An edge selection arms Fillet (Auto Fillet, as in Plasticity): the first Esc puts the armed Fillet away and keeps the
  // selection, the second clears it.
  if (await page.locator('#status').getAttribute('data-round-armed')) await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => Object.values(JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}')).every((keys) => !keys.length), null, { timeout: 5000 });
}

export async function exerciseHiddenPick(page, mode, shots) {
  await ready(page);
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 20, h: 10, count: 1 });
  await box(page, { x: -5, y: -5, z: -5, l: 30, w: 30, h: 30, count: 2 });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  const project = await createProjector(page);
  // The home view looks along -(1, -1.4, 1): the +x, -y and +z faces face the camera.
  const f2Top = project([10, 10, 25]); // on f2 only: the ray through it passes beside f1 (it leaves f2 at y > 20)
  const f1Top = project([10, 10, 10]); // on f1, with f2's top face in front of it
  const f1Edge = project([20, 10, 10]); // f1's top edge on its +x side, inside f2
  const f2Edge = project([25, 10, 25]); // f2's top edge on its +x side: nothing of f1 near it on screen

  // Shown, f2 covers f1: the click takes f2.
  await hover(page, f1Top);
  assert.equal(bodyOf(await preselect(page)), 'f2', 'with f2 shown it is in front of f1');
  await clearSelection(page);

  // Hide f2 with its Browser eye.
  await page.locator('.body-row[data-body="f2"] .eye-button').click();
  await page.waitForFunction(() => JSON.stringify(JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []) === '["f2"]', null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('canvas').dataset.hiddenBodies === 'f2', null, { timeout: 10000 });
  await settle(page);
  await page.screenshot({ path: `${shots}/hidden-pick-${mode}-f2-hidden.png` });

  // (a) Where only the hidden body is, a hover and a click meet nothing.
  for (const point of [f2Top, f2Edge]) {
    await hover(page, point);
    assert.equal(await preselect(page), '', 'nothing is pre-selected where only the hidden body is');
    await page.mouse.click(point.x, point.y);
    await settle(page);
    assert.deepEqual(await selectedKeys(page), [], 'a click where only the hidden body is selects nothing');
  }
  // A double-click there selects nothing either (no tangent chain of a hidden edge).
  await page.mouse.dblclick(f2Edge.x, f2Edge.y);
  await settle(page);
  assert.deepEqual(await selectedKeys(page), []);

  // (b) The hidden body hides nothing: f1's face and edge behind it are hovered and clicked through it.
  await hover(page, f1Top);
  assert.match(await preselect(page), /^face:f1\|/, 'the visible face behind the hidden body is pre-selected');
  await page.mouse.click(f1Top.x, f1Top.y);
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').face ?? []).length === 1, null, { timeout: 5000 });
  assert.ok((await selectedKeys(page)).every((key) => bodyOf(key) === 'f1'), (await selectedKeys(page)).join(' '));
  await clearSelection(page);
  await hover(page, f1Edge);
  assert.match(await preselect(page), /^edge:f1\|/, 'the visible edge behind the hidden body is pre-selected');
  await page.mouse.click(f1Edge.x, f1Edge.y);
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').edge ?? []).length === 1, null, { timeout: 5000 });
  assert.ok((await selectedKeys(page)).every((key) => bodyOf(key) === 'f1'));
  await clearSelection(page);

  // (c) A window around both bodies takes only the visible one.
  const corners = [-5, 25].flatMap((x) => [-5, 25].flatMap((y) => [-5, 25].map((z) => project([x, y, z]))));
  const left = Math.min(...corners.map((p) => p.x)) - 14;
  const right = Math.max(...corners.map((p) => p.x)) + 14;
  const top = Math.min(...corners.map((p) => p.y)) - 14;
  const bottom = Math.max(...corners.map((p) => p.y)) + 14;
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').body ?? []).length > 0, null, { timeout: 5000 });
  assert.deepEqual(await selectedKeys(page), ['body:f1'], 'the box does not take the hidden body');
  await clearSelection(page);

  // (d) Fillet picks edges on the model before the command: the hidden body's edges cannot be taken, and its faces do not cover
  // the visible body's.
  await page.locator('#tool-round').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true' && document.querySelector('#status').dataset.roundInput === 'true', null, { timeout: 30000 });
  await settle(page);
  const roundEdges = () => page.locator('#round-edges').innerText();
  for (const point of [f2Edge, f2Top]) {
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    await settle(page);
    assert.equal(await roundEdges(), '0 edges', 'no edge of the hidden body is taken');
  }
  // A click on f1's top face (f2's top face, hidden, is in front of it) takes the face's four edges, of f1: a typed radius previews
  // a fillet of f1.
  await page.mouse.move(f1Top.x, f1Top.y);
  await page.mouse.click(f1Top.x, f1Top.y);
  await page.waitForFunction(() => document.querySelector('#round-edges').textContent === '4 edges', null, { timeout: 10000 })
    .catch(async (error) => { throw new Error(`${error.message}\nround panel says ${await roundEdges()}`); });
  await page.locator('#round-size').fill('1');
  await page.locator('#round-size').press('Tab');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.roundDraft || 'null')?.body === 'f1', null, { timeout: 30000 })
    .catch(async (error) => { throw new Error(`${error.message}\nround draft ${JSON.stringify(await roundDraft(page))}`); });
  const draft = await roundDraft(page);
  assert.equal((draft.sets ?? [draft]).flatMap((set) => set.edges ?? []).length, 4, `the four edges of f1's top face (${JSON.stringify(draft)})`);
  await settle(page);
  await page.screenshot({ path: `${shots}/hidden-pick-${mode}-fillet.png` });
  await away(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 10000 });
  assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-features')).length, 2, 'Esc discards the fillet');

  // Shown again, f2 is pickable again (the rule follows visibility, it does not change the document).
  await page.locator('.body-row[data-body="f2"] .eye-button').click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.hiddenBodies === '', null, { timeout: 30000 });
  await settle(page);
  await hover(page, f2Top);
  assert.equal(bodyOf(await preselect(page)), 'f2');
  await away(page);
}
