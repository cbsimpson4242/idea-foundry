import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedSteps, fieldOf, messageText, routeMessages, showPanelMessage, stepErrorText, stepFailureText, stepsKey } from '../src/messages.js';
import { plainFailure } from '../src/kernel-failure.js';

// Where each message goes and what it says (src/messages.js, docs/MESSAGES.md): routing, clearing and de-duplication, without a DOM.

const FILLET = 'OCCT round failed: The radius is too large for these edges.';
const SHELL = 'OCCT shell failed: Inside Thickness 15 mm leaves no room for the cavity: the body is too thin for it somewhere. Use a smaller thickness.';
const fillet = { kind: 'round', id: 'fillet', name: 'Fillet' };
const shown = messageText(FILLET, { command: 'round' }); // what the Fillet panel's line says for FILLET

test('one text per failure: every place takes the sentence from messageText', () => {
  assert.equal(messageText(FILLET, { command: 'round' }), plainFailure(FILLET, { command: 'round' }));
  assert.doesNotMatch(messageText(FILLET), /OCCT/);
  assert.equal(messageText('Pick a face first.'), 'Pick a face first.', 'a plain note stays word for word');
  assert.equal(messageText(''), '');
  // A failed step says the same as the open command would.
  assert.equal(stepErrorText(FILLET, 'round'), messageText(FILLET, { command: 'round' }));
  assert.equal(stepErrorText('', 'box'), 'This step could not be rebuilt.');
});

test('the field a failure concerns, where the text tells it', () => {
  assert.equal(fieldOf('round', FILLET), 'size');
  assert.equal(fieldOf('fillet', 'OCCT round failed: Radius B (40 mm) is too large for this edge: the fillet would run past the face beside it.'), 'size2');
  assert.equal(fieldOf('shell', SHELL), 'inside');
  assert.equal(fieldOf('shell', 'OCCT shell failed: Outside Thickness 3 mm is too large.'), 'outside');
  // Shell's field is told by what failed, not by the advice its kernel adds after it.
  const advice = ' Try a smaller thickness, a different selection, or another offset type.';
  assert.equal(fieldOf('shell', `OCCT shell failed: A selected face no longer exists. Re-select the faces to remove.${advice}`), '', 'a removed face that is gone has no field');
  assert.equal(fieldOf('shell', `OCCT shell failed: Selected faces have merged. Re-select the faces to remove.${advice}`), '');
  assert.equal(fieldOf('shell', `OCCT shell failed: The thickness collapses the interior cavity.${advice}`), 'thickness');
  assert.equal(fieldOf('shell', `OCCT shell failed: A wall would be thinner than the thickness.${advice}`), 'thickness');
  assert.equal(fieldOf('shell', `OCCT shell failed: invalid or split solid${advice}`), 'thickness', 'the kernel\'s words for crossing walls are about the thickness');
  assert.equal(fieldOf('shell', 'OCCT shell failed: Inside Thickness 1.5 mm leaves no room for the cavity: the body is too thin for it somewhere. Use a smaller thickness.'), 'inside', 'a decimal point is not a sentence end');
  assert.equal(fieldOf('shell', 'OCCT shell failed: OpenCascade cannot offset this body outward by 2 mm, and no exact fallback applies. Try a smaller thickness, Rounded, or Inside.'), 'outside');
  assert.equal(fieldOf('shell', `OCCT shell failed: OpenCascade cannot offset this body by 2 mm, and the exact construction cannot either: the faces meet at a cone apex. Try Sharp, or a different thickness or selection.`), 'thickness', 'refused on both ways: the thickness field shown');
  assert.equal(fieldOf('shell', `OCCT shell failed: The shell is not a valid solid.${advice}`), 'thickness');
  assert.equal(fieldOf('shell', messageText(`OCCT shell failed: A selected face no longer exists. Re-select the faces to remove.${advice}`, { command: 'shell' })), '', 'the panel line\'s plain words too');
  assert.equal(fieldOf('extrude', 'OCCT extrude failed: OCCT cannot taper this profile at this angle.'), 'taper');
  assert.equal(fieldOf('extrude', 'The distance must not be 0.'), 'distance');
  assert.equal(fieldOf('round', 'OCCT round failed: chain'), '', 'Tangent Chain is not a typed size');
  assert.equal(fieldOf('combine', 'Join needs the target and every tool to form one connected solid.'), '', 'a refused operation has no field');
  assert.equal(fieldOf('round', ''), '');
});

test('an input problem shows in the open panel only: never in the status line or the notice', () => {
  const routed = routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: shown, info: 'Fillet 40 mm · 1 edge' });
  assert.deepEqual(routed.panel, { text: messageText(FILLET, { command: 'round' }), raw: FILLET, command: 'round', field: 'size' });
  assert.equal(routed.notice, null);
  assert.equal(routed.status, 'Fillet 40 mm · 1 edge', 'the status line keeps saying what the command does');
});

test('it clears as soon as the editor no longer has it (input changed, preview succeeded, command ended)', () => {
  const routed = routeMessages({ open: fillet, editor: { raw: '', command: 'round' }, panelText: '', info: 'Fillet 2 mm · 1 edge' });
  assert.equal(routed.panel, null);
  assert.equal(routed.notice, null);
  assert.equal(routeMessages({ open: null, editor: { raw: '' } }).notice, null, 'Cancel and Undo leave nothing behind');
});

test('an editor failure no panel shows goes to the one canvas notice (safety net)', () => {
  const undo = routeMessages({ open: null, editor: { raw: 'Fillet 1: The radius is too large. Nothing was changed.' }, info: '1 body' });
  assert.equal(undo.notice.kind, 'editor');
  assert.equal(undo.panel, null);
  assert.equal(undo.status, '1 body');
  // A command whose panel does not show its error (it has no line, or its own note comes first): the notice, not nowhere.
  const hidden = routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: '' });
  assert.equal(hidden.notice.kind, 'editor');
  assert.equal(hidden.notice.text, messageText(FILLET, { command: 'round' }));
  const noted = routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: 'Select edges or faces to round.' });
  assert.equal(noted.notice.kind, 'editor', 'the panel shows its own note instead');
  // The decision is the state's: a panel that says it with a lead-in (Thread: "Preview unavailable: …") counts.
  const thread = routeMessages({ open: { kind: 'thread' }, editor: { raw: FILLET, command: 'thread' }, panelText: `Preview unavailable: ${messageText(FILLET, { command: 'thread' })}` });
  assert.equal(thread.notice, null);
  assert.equal(thread.panel.raw, FILLET);
});

test('a blocked start: in the open panel\'s line when it has one, else the status line; always exactly one place', () => {
  const text = "Fillet can't be applied: The radius is too large for these edges. Fix it or press Esc.";
  const inPanel = routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: shown, blocked: text, blockedLine: true, info: 'Fillet' });
  assert.equal(inPanel.panel.text, text);
  assert.equal(inPanel.status, 'Fillet');
  assert.equal(inPanel.notice, null, 'the error the line showed is not moved to the notice for that moment');
  const inStatus = routeMessages({ open: null, blocked: 'Needs a body with edges', info: 'Empty workspace' });
  assert.equal(inStatus.status, 'Needs a body with edges');
  assert.equal(inStatus.panel, null);
  assert.equal(inStatus.notice, null);
  // A command whose panel has no line for it (Section Analysis, Measure, a sketch): the status line, never nowhere.
  for (const open of [{ kind: 'analysis' }, { kind: 'measure' }, { kind: 'sketch' }]) {
    const routed = routeMessages({ open, blocked: 'Needs a body with a cylindrical face', blockedLine: false, info: 'Section Analysis' });
    assert.equal(routed.status, 'Needs a body with a cylindrical face', open.kind);
    assert.equal(routed.panel, null, open.kind);
  }
  // Also while a sketch's own line shows an error of the editor: the reason still lands, and the error keeps its own place.
  const sketch = routeMessages({ open: { kind: 'sketch' }, editor: { raw: 'Close the profile first.', command: 'sketch' }, panelText: 'Close the profile first.', blocked: 'Needs a body to drill' });
  assert.equal(sketch.status, 'Needs a body to drill');
  assert.equal(sketch.notice, null, 'the sketch panel shows its error');
});

test('failed steps: one notice naming the first, with its repair; never while a command is open', () => {
  const state = {
    features: [{ id: 'f1', type: 'box' }, { id: 'f2', type: 'round' }, { id: 'f3', type: 'shell' }],
    featureStates: [{ status: 'active', error: '' }, { status: 'error', error: FILLET }, { status: 'error', error: SHELL }],
  };
  const steps = failedSteps(state, (id) => ({ f2: 'Fillet 1', f3: 'Shell 1' })[id]);
  assert.deepEqual(steps.map((step) => [step.id, step.index, step.name]), [['f2', 1, 'Fillet 1'], ['f3', 2, 'Shell 1']]);
  assert.equal(steps[0].text, stepErrorText(FILLET, 'round'));
  assert.equal(stepFailureText(steps.slice(0, 1)), `Fillet 1 could not be rebuilt. ${steps[0].text}`);
  assert.equal(stepFailureText(steps), `2 steps could not be rebuilt. Fillet 1: ${steps[0].text}`);
  const routed = routeMessages({ open: null, steps, info: 'OCCT 1 body · 6,000 mm³' });
  assert.equal(routed.notice.kind, 'steps');
  assert.equal(routed.notice.step.id, 'f2', 'Edit repairs the first failed step');
  assert.equal(routed.status, 'OCCT 1 body · 6,000 mm³', 'not in the status line as well');
  const open = routeMessages({ open: fillet, steps });
  assert.equal(open.notice, null, 'a command is open: its panel is where the user looks');
  assert.deepEqual(open.keys, [stepsKey(steps)], 'the failure still lasts while it waits, so a dismissal of it is kept');
  assert.equal(routeMessages({ open: null, steps: [] }).notice, null, 'a successful rebuild clears it');
});

test('Dismiss hides exactly what it was shown; a new failure shows again, the next one waiting shows at once', () => {
  const one = [{ id: 'f2', index: 1, name: 'Fillet 1', error: FILLET, text: 'x' }];
  const key = stepsKey(one);
  assert.equal(routeMessages({ steps: one, dismissed: key }).notice, null);
  const two = [...one, { id: 'f3', index: 2, name: 'Shell 1', error: SHELL, text: 'y' }];
  assert.equal(routeMessages({ steps: two, dismissed: new Set([key]) }).notice.kind, 'steps', 'another step failing is news');
  const changed = [{ ...one[0], error: 'OCCT round failed: chain' }];
  assert.equal(routeMessages({ steps: changed, dismissed: key }).notice.kind, 'steps', 'a different failure of the same step is news');
  // A dismissed failure of the app gives way to the failed steps behind it.
  const app = [{ kind: 'project', text: 'Could not save the project: disk full' }];
  const routed = routeMessages({ app, steps: one, dismissed: 'project:Could not save the project: disk full' });
  assert.equal(routed.notice.kind, 'steps');
  assert.deepEqual(routed.keys, ['project:Could not save the project: disk full', key]);
  // A dismissal lasts while its failure does: through an open command (Box, Measure) and back, the same failure stays hidden.
  const dismissed = new Set([key]);
  for (const open of [{ kind: 'tool' }, { kind: 'measure' }, null]) {
    const now = routeMessages({ open, steps: one, dismissed });
    for (const item of dismissed) if (!now.keys.includes(item)) dismissed.delete(item);
    assert.equal(now.notice, null, String(open?.kind));
  }
  assert.ok(dismissed.has(key), 'still dismissed after the command closed');
  // Once the failure goes away (a successful rebuild) the dismissal is forgotten: a later failure shows again.
  const fixed = routeMessages({ steps: [], dismissed });
  for (const item of dismissed) if (!fixed.keys.includes(item)) dismissed.delete(item);
  assert.equal(routeMessages({ steps: one, dismissed }).notice.kind, 'steps');
});

test('failures of the app: the most important one in the notice, one at a time', () => {
  const routed = routeMessages({
    open: null, editor: { raw: 'Rename refused.' },
    app: [{ kind: 'view', text: '' }, { kind: 'engine', text: 'The geometry engine could not be restarted.' }, { kind: 'project', text: 'Could not save the project: disk full' }],
    steps: [{ id: 'f1', index: 0, name: 'Box 1', error: '', text: 'This step could not be rebuilt.' }],
    info: 'OCCT 1 body',
  });
  assert.equal(routed.notice.kind, 'engine');
  assert.equal(routed.notice.text, 'The geometry engine could not be restarted.');
  assert.equal(routed.status, 'OCCT 1 body');
  const save = routeMessages({ app: [{ kind: 'project', text: 'Could not save the project: disk full' }], info: '' });
  assert.equal(save.notice.kind, 'project', 'a failed save is a notice, never a dialog or only the status line');
});

test('de-duplication: the status line never repeats the text the panel or the notice shows', () => {
  const text = messageText(FILLET, { command: 'round' });
  assert.equal(routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: shown, info: text }).status, '');
  assert.equal(routeMessages({ app: [{ kind: 'project', text: 'Could not open a.json: bad' }], info: 'Could not open a.json: bad' }).status, '');
  const routed = routeMessages({ open: fillet, editor: { raw: FILLET, command: 'round' }, panelText: shown, app: [], info: 'Fillet' });
  const places = [routed.panel?.text, routed.notice?.text, routed.status].filter((value) => value && value.includes('too large'));
  assert.equal(places.length, 1, 'exactly one place carries the failure');
});

// A small stand-in for the panel's message line, its field row and the panel (only what showPanelMessage touches).
function fakeNode(id = '') {
  const attributes = new Map();
  const node = {
    id, textContent: '', hidden: true, dataset: {}, title: '', parentNode: null, children: [],
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
    setAttribute: (name, value) => { attributes.set(name, String(value)); if (name === 'title') node.title = String(value); },
    removeAttribute: (name) => { attributes.delete(name); if (name === 'title') node.title = ''; },
    get nextSibling() { const list = node.parentNode?.children ?? []; return list[list.indexOf(node) + 1] ?? null; },
    append(child) { child.parentNode?.children.splice(child.parentNode.children.indexOf(child), 1); child.parentNode = node; node.children.push(child); },
    insertBefore(child, before) { child.parentNode?.children.splice(child.parentNode.children.indexOf(child), 1); child.parentNode = node; node.children.splice(node.children.indexOf(before), 0, child); },
    after(child) { const parent = node.parentNode; child.parentNode?.children.splice(child.parentNode.children.indexOf(child), 1); child.parentNode = parent; parent.children.splice(parent.children.indexOf(node) + 1, 0, child); },
    contains: (other) => { for (let at = other; at; at = at.parentNode) if (at === node) return true; return false; },
    closest: (selector) => { for (let at = node; at; at = at.parentNode) if (at.matches?.(selector)) return at; return null; },
  };
  return node;
}

test('showPanelMessage: plain words, raw text kept, cleared with its cause', () => {
  const line = fakeNode();
  assert.equal(showPanelMessage(line, FILLET, { command: 'round' }), messageText(FILLET, { command: 'round' }));
  assert.equal(line.hidden, false);
  assert.equal(line.dataset.message, 'panel', 'marked as the place that shows it');
  assert.equal(line.dataset.rawError, FILLET);
  assert.equal(line.title, FILLET);
  assert.equal(showPanelMessage(line, ''), '');
  assert.equal(line.hidden, true);
  assert.equal(line.textContent, '');
  assert.equal(line.dataset.rawError, undefined);
  assert.equal(line.title, '', 'the tooltip it set goes with it');
});

test('showPanelMessage: next to the field it concerns, the field marked; back home when it clears; OK says why', () => {
  const panel = fakeNode('round-panel'); panel.matches = (selector) => selector === 'section';
  const row = fakeNode(); row.matches = (selector) => selector === '.panel-row';
  const field = fakeNode('round-size');
  const footer = fakeNode();
  const line = fakeNode('round-error');
  const ok = fakeNode('round-ok');
  panel.append(row); row.append(field); panel.append(line); panel.append(footer); footer.append(ok);
  showPanelMessage(line, FILLET, { command: 'round', field, ok });
  assert.equal(row.nextSibling, line, 'the line sits right under the field\'s row');
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(field.getAttribute('aria-describedby'), 'round-error');
  assert.equal(ok.getAttribute('aria-describedby'), 'round-error', 'OK explains why it cannot apply');
  showPanelMessage(line, '', { command: 'round', field: null, ok });
  assert.deepEqual(panel.children.map((child) => child.id || 'node'), ['node', 'round-error', 'node'], 'back where the page put it');
  assert.equal(field.getAttribute('aria-invalid'), null);
  assert.equal(field.getAttribute('aria-describedby'), null);
  assert.equal(ok.getAttribute('aria-describedby'), null);
  // A field another module marked invalid itself stays marked.
  field.setAttribute('aria-invalid', 'true');
  showPanelMessage(line, FILLET, { command: 'round', field, ok });
  showPanelMessage(line, '', { command: 'round', ok });
  assert.equal(field.getAttribute('aria-invalid'), 'true');
});
