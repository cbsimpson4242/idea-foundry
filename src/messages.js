import { plainFailure } from './kernel-failure.js';

// Where every message goes, and what it says (docs/MESSAGES.md has the audit and the rules; Autodesk Fusion is the reference):
//
//   panel   a problem with the open command's input (a size that does not fit, a missing selection, a refused operation): in that
//           command's panel, next to the field it concerns where one can be told, and nowhere else. It clears as soon as the input
//           changes or the preview succeeds (the editor clears its error then), and with the command.
//   notice  one strip on the canvas for what no panel owns: a step that fails when the timeline is rebuilt (after an upstream edit,
//           on open: it names the step and offers Edit, the repair), a failed save or open, the geometry engine or the 3D view
//           stopping, an operation outside any command that was refused. It clears when its cause does, or with Dismiss.
//   status  the status line: transient information and progress only (what a tool expects next, a finished save, a count). An
//           error never shows there.
//   dialog  a decision the user must make (unsaved changes, a save conflict), never a plain error (dialog-queue.js).
//
// One failure has one text, taken from here (messageText, stepFailureText), whichever place shows it; the raw text stays in
// data-raw-error and the tooltip. The place that shows a message carries the live region (role="alert" on the panel line and the
// notice; the status line is role="status" and never repeats an error), so a screen reader announces it once.
//
// The rules are pure (routeMessages and friends, tested in Node: tests/messages.test.js); showPanelMessage and createCanvasNotice
// are the DOM side the commands and main.js call.

export const PLACES = Object.freeze({ panel: 'panel', notice: 'notice', status: 'status', dialog: 'dialog' });

// The sentence for a raw failure (kernel-failure.js plainFailure), for every place: `command` is the open command's id or the
// failed step's feature type, for the advice.
export function messageText(raw, { command = '' } = {}) {
  return plainFailure(String(raw ?? '').trim(), { command });
}

// The field a failure of `command` concerns, when the text tells it: a key the command maps to its input ('' when it cannot be
// told). Only the sizes a user types are named; a missing selection or a refused operation has no field.
const FIELD_RULES = {
  round: [[/^\s*(?:OCCT round failed:\s*)?Radius B\b|\bRadius B \(/, 'size2'], [/\bEnd Radius\b/, 'end'], [/\bangle\b/i, 'angle'],
    [/\b(?:radius|distance|sizes?|Radius A)\b[^.]*too large/i, 'size']],
  // `thickness`: a failure about the thickness that does not say which side (the kernel's own words for an offset that crossed itself
  // or split the body, an offset OpenCascade and the exact construction both refused, a result that is not a valid solid): usually
  // cured by another thickness, it goes under the thickness field the panel shows (main.js, Inside first).
  shell: [[/^\s*(?:OCCT shell failed:\s*)?(?:invalid or split solid|offset failed)\b/, 'thickness'], [/\bOutside Thickness\b|\boutward\b/, 'outside'],
    [/\bInside Thickness\b|leaves no room/i, 'inside'], [/\bthickness\b|\bcannot offset this body by\b|\bnot a valid solid\b/i, 'thickness']],
  extrude: [[/\btaper\b/i, 'taper'], [/\bdistance\b/i, 'distance']],
};
const FIELD_COMMAND = { fillet: 'round', chamfer: 'round', round: 'round', shell: 'shell', extrude: 'extrude', face: 'extrude' };
// Shell's kernel adds advice after most failures ("Try a smaller thickness, a different selection, …"), whatever failed, so its field
// is told by the failure's first sentence alone: a removed face that no longer exists is not about a thickness.
const FIRST_SENTENCE = new Set(['shell']);
const firstSentence = (text) => {
  const body = text.replace(/^\s*OCCT \w+ failed:\s*/, '');
  const end = body.search(/[.!?](?=\s|$)/);
  return end < 0 ? body : body.slice(0, end + 1);
};
export function fieldOf(command, raw) {
  const kind = FIELD_COMMAND[command] ?? command;
  const rules = FIELD_RULES[kind];
  let text = String(raw ?? '');
  if (!rules || !text) return '';
  if (FIRST_SENTENCE.has(kind)) text = firstSentence(text);
  for (const [pattern, field] of rules) if (pattern.test(text)) return field;
  return '';
}

// ---- Steps that fail when the timeline is rebuilt ------------------------------------------------------------------------------
// The failed steps of an editor state: [{ id, index, type, name, error, text }] in timeline order. `nameOf(id)` gives the name
// the timeline shows. `text` is the plain sentence the timeline's tooltip, Edit Feature and the notice all use.
export function failedSteps(state, nameOf = (id) => id) {
  const features = state?.features ?? [];
  const states = state?.featureStates ?? [];
  const out = [];
  features.forEach((feature, index) => {
    if (states[index]?.status !== 'error') return;
    const error = typeof states[index].error === 'string' ? states[index].error : '';
    out.push({ id: feature.id, index, type: feature.type ?? '', name: nameOf(feature.id) || feature.id, error, text: stepErrorText(error, feature.type) });
  });
  return out;
}
// What a failed step's own message says (the timeline tooltip, Edit Feature, the notice).
export function stepErrorText(error, type = '') {
  return messageText(error, { command: type }) || 'This step could not be rebuilt.';
}
// The notice for failed steps: it names the first (with its own message, word for word) and offers to edit it.
export function stepFailureText(steps) {
  if (!steps?.length) return '';
  const [first] = steps;
  return steps.length === 1 ? `${first.name} could not be rebuilt. ${first.text}` : `${steps.length} steps could not be rebuilt. ${first.name}: ${first.text}`;
}
// Identity of what the notice says about failed steps: Dismiss hides exactly this, a new or a different failure shows again.
export const stepsKey = (steps) => (steps?.length ? `steps:${steps.map((step) => `${step.id}=${step.error}`).join('|')}` : '');

// ---- Routing -------------------------------------------------------------------------------------------------------------------
// Decides the one place of every message there is now, from the state alone (never from what happens to be on the page at that
// instant, so the order the panels draw in does not matter). Inputs (all optional):
//   open        the open command ({ kind }) or null
//   editor      the editor's error: { raw, command } (raw '' when none)
//   panelText   what the open command's panel line shows for this state (message-routing.js panelLineText), '' when it has none
//   blocked     a blocked start's reason (command-flow.js), transient: it ends with the user's next action
//   blockedLine true when the open command's panel has a line the reason can take over (message-routing.js FLOW_LINES)
//   app         failures of the app, most important first: [{ kind: 'view' | 'engine' | 'project' | 'unexpected' | 'refused' | 'drawing', text, raw }]
//   steps       failedSteps(state)
//   dismissed   the keys of the notices the user dismissed (a Set, or one key)
//   info        what the status line would say otherwise (the tool's prompt, a count, progress)
// Returns { panel, notice, status, keys } where
//   panel  { text, raw, command, field } or null: what the open command's panel line carries (the panels draw it themselves);
//   notice { key, kind, text, raw, step } or null: the canvas notice (`step`: the failed step Edit opens);
//   status the status line's text (never an error, never the text the panel or the notice shows);
//   keys   the keys of every failure that lasts now, shown or not (a dismissed key no longer among them can be forgotten: its
//          failure went away or changed).
export function routeMessages({ open = null, editor = null, panelText = '', blocked = '', blockedLine = false, app = [], steps = [], dismissed = '', info = '' } = {}) {
  const raw = String(editor?.raw ?? '').trim();
  const command = editor?.command ?? '';
  let panel = null;
  let status = String(info ?? '');
  // The open command's panel shows the editor's error when its own line says it (an own notice of the panel can come first).
  const panelShows = Boolean(open && raw && sameError(panelText, raw, command));
  // A blocked start's reason: in the open command's panel line when it has one, else in the status line. Always one place.
  if (blocked && open && blockedLine) panel = { text: blocked, raw: '', command, field: '' };
  else if (blocked) status = blocked;
  else if (panelShows) panel = { text: messageText(raw, { command }), raw, command, field: fieldOf(command, raw) };
  // What no panel shows goes to the notice, the most important first; a dismissed one gives way to the next.
  const gone = dismissed instanceof Set ? dismissed : new Set(dismissed ? [dismissed] : []);
  const failures = app.filter((item) => item?.text).map((item) => ({ key: `${item.kind}:${item.text}`, kind: item.kind, text: item.text, raw: item.raw ?? '', step: null }));
  if (raw && !panelShows) failures.push({ key: `editor:${raw}`, kind: 'editor', text: messageText(raw, { command }), raw, step: null });
  const stepFailure = steps.length ? { key: stepsKey(steps), kind: 'steps', text: stepFailureText(steps), raw: steps[0].error, step: steps[0] } : null;
  // Failed steps wait while a command is open (its panel is where the user looks, and Edit would end it); they still last.
  const candidates = stepFailure && !open ? [...failures, stepFailure] : failures;
  const notice = candidates.find((item) => !gone.has(item.key)) ?? null;
  const keys = [...failures.map((item) => item.key), ...(stepFailure ? [stepFailure.key] : [])];
  // One text in one place: the status line never repeats what the panel or the notice says.
  if ((panel && sameText(status, panel.text)) || (notice && sameText(status, notice.text))) status = '';
  return { panel, notice, status, keys };
}
// Does a panel line's text say this failure (raw, or in its plain words; a line may add a lead-in such as "Preview unavailable: ")?
function sameError(text, raw, command) {
  const line = String(text ?? '').trim();
  if (!line) return false;
  const plain = messageText(raw, { command });
  return line === raw || line === plain || line.includes(plain) || line.includes(raw) || messageText(line, { command }) === plain;
}
const sameText = (a, b) => Boolean(a) && Boolean(b) && String(a).trim() === String(b).trim();

// ---- DOM: a panel's message line -----------------------------------------------------------------------------------------------
// Shows `text` (a raw failure or a plain note: messageText decides) in a command panel's error or note line; '' hides it. With
// `field` (the input it concerns) the line moves to just below that field's row and the field is marked aria-invalid and described
// by it; without, the line goes back to its own place. With `ok` (the panel's OK button) the button's description says why it
// cannot apply. Returns the text shown. Every panel line the commands write goes through here, so a line never keeps a message
// its command no longer has.
const homes = new WeakMap();
export function showPanelMessage(element, text, { command = '', field = null, ok = null } = {}) {
  if (!element) return '';
  const raw = String(text ?? '').trim();
  const shown = raw ? messageText(raw, { command }) : '';
  if (element.textContent !== shown) element.textContent = shown;
  element.hidden = !shown;
  if (element.dataset.message !== 'panel') element.dataset.message = 'panel';
  if (raw && shown !== raw) {
    if (element.dataset.rawError !== raw) element.dataset.rawError = raw;
    if (element.title !== raw) element.title = raw;
  } else if (element.dataset.rawError !== undefined) {
    // Only the tooltip this function set goes with it.
    if (element.title === element.dataset.rawError) element.removeAttribute('title');
    delete element.dataset.rawError;
  }
  placeBeside(element, shown ? field : null);
  describe(ok, element, shown);
  return shown;
}
// The line goes under the row of the field it concerns, and back to where the page put it otherwise.
function placeBeside(element, field) {
  if (!element.id) return;
  if (!homes.has(element)) homes.set(element, { parent: element.parentNode, next: element.nextSibling, field: null });
  const home = homes.get(element);
  const row = field?.closest?.('.panel-row');
  const panel = element.closest?.('section');
  if (home.field && home.field !== field) unmark(home.field, element);
  if (row && panel && panel.contains(row)) {
    if (row.nextSibling !== element) row.after(element);
    mark(field, element);
    home.field = field;
  } else {
    home.field = null;
    if (element.parentNode !== home.parent || element.nextSibling !== home.next) {
      if (home.next && home.next.parentNode === home.parent) home.parent?.insertBefore(element, home.next);
      else home.parent?.append(element);
    }
  }
}
const ids = (node, name) => (node.getAttribute(name) ?? '').split(/\s+/).filter(Boolean);
function mark(field, element) {
  if (field.dataset.messageInvalid !== element.id) {
    if (field.getAttribute('aria-invalid') !== 'true') { field.setAttribute('aria-invalid', 'true'); field.dataset.messageInvalid = element.id; }
  }
  const described = ids(field, 'aria-describedby');
  if (!described.includes(element.id)) field.setAttribute('aria-describedby', [...described, element.id].join(' '));
}
function unmark(field, element) {
  if (field.dataset.messageInvalid === element.id) { field.removeAttribute('aria-invalid'); delete field.dataset.messageInvalid; }
  const described = ids(field, 'aria-describedby').filter((id) => id !== element.id);
  if (described.length) field.setAttribute('aria-describedby', described.join(' ')); else field.removeAttribute('aria-describedby');
}
// OK says why it cannot apply: its accessible description is the message while one shows.
function describe(ok, element, shown) {
  if (!ok || !element.id) return;
  const described = ids(ok, 'aria-describedby');
  const has = described.includes(element.id);
  if (shown && !has) ok.setAttribute('aria-describedby', [...described, element.id].join(' '));
  else if (!shown && has) {
    const rest = described.filter((id) => id !== element.id);
    if (rest.length) ok.setAttribute('aria-describedby', rest.join(' ')); else ok.removeAttribute('aria-describedby');
  }
}

// ---- DOM: the canvas notice ----------------------------------------------------------------------------------------------------
// The one strip on the canvas (`element`, role="alert"): its text, the repair action (Edit <step>) when there is one, and Dismiss.
// `show(notice, { edit, dismiss })` with routeMessages' notice (null hides it): `edit(step)` opens the failed step's Edit Feature,
// `dismiss(notice)` hides it until its cause changes. Hooks: data-kind, data-key, data-raw-error.
// `above`: ids of other bars at the bottom of the same container (the store's and the linked parts' notices, which their modules
// add later): while one shows, the notice sits just above it instead of covering it, and it follows their size.
// `avoid`: ids of command panels the notice is drawn over (the Drawing workspace's panel, above the sheet): while one shows, the
// notice keeps clear of it, as the Design workspace's panels are never covered: left of a panel at the side, above one along the
// bottom (narrow windows), so its message line and OK stay visible.
export function createCanvasNotice(element, { above = [], avoid = [] } = {}) {
  if (!element) return { show() {} };
  const container = element.parentElement;
  const place = () => {
    if (element.hidden || !container) return;
    const frame = container.getBoundingClientRect();
    let lift = 0;
    for (const id of above) {
      const bar = document.getElementById(id);
      if (!bar || bar.hidden || bar.parentElement !== container) continue;
      const box = bar.getBoundingClientRect();
      if (box.height > 0) lift = Math.max(lift, frame.bottom - box.top + 6);
    }
    let room = null; // the width left of a side panel
    for (const id of avoid) {
      const panel = document.getElementById(id);
      if (!panel || panel.hidden || panel.closest('[hidden]') || !container.contains(panel)) continue;
      const box = panel.getBoundingClientRect();
      if (!box.height || !box.width) continue;
      const side = box.width < frame.width / 2 && box.left - frame.left >= 240;
      if (side) room = Math.min(room ?? Infinity, box.left - frame.left - 20);
      else lift = Math.max(lift, frame.bottom - box.top + 6);
    }
    lift = Math.min(lift, Math.max(0, frame.height - 60)); // never pushed out of the container
    element.style.bottom = lift ? `${Math.round(lift)}px` : '';
    if (room === null) { element.style.left = ''; element.style.width = ''; element.style.transform = ''; return; }
    element.style.left = '12px';
    element.style.transform = 'none';
    element.style.width = `${Math.round(Math.min(820, room))}px`;
  };
  const tracked = [...above, ...avoid];
  if (tracked.length && container && typeof ResizeObserver === 'function' && typeof MutationObserver === 'function') {
    const sizes = new ResizeObserver(place); // a bar or panel shown, hidden (display: none), resized; the container resized
    sizes.observe(container);
    const watched = new Set();
    const watch = () => {
      for (const id of tracked) {
        const bar = document.getElementById(id);
        if (bar && !watched.has(bar)) { watched.add(bar); sizes.observe(bar); }
      }
      place();
    };
    new MutationObserver(watch).observe(container, { childList: true });
    watch();
  }
  const text = document.createElement('span');
  text.className = 'canvas-notice-text';
  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.dataset.action = 'edit';
  const dismissButton = document.createElement('button');
  dismissButton.type = 'button';
  dismissButton.dataset.action = 'dismiss';
  dismissButton.textContent = 'Dismiss';
  for (const button of [editButton, dismissButton]) button.addEventListener('mousedown', (event) => event.preventDefault());
  element.replaceChildren(text, editButton, dismissButton);
  let shownKey = null;
  let handlers = {};
  let current = null;
  editButton.addEventListener('click', () => { if (current?.step) handlers.edit?.(current.step); });
  dismissButton.addEventListener('click', () => { if (current) handlers.dismiss?.(current); });
  return {
    place, // again, once the bars it stacks above have moved (bar-layout.js)
    show(notice, nextHandlers = {}) {
      handlers = nextHandlers;
      current = notice;
      const key = notice ? `${notice.key}\u0000${notice.text}` : null;
      if (key === shownKey) return;
      shownKey = key;
      element.hidden = !notice;
      place();
      if (!notice) { text.textContent = ''; delete element.dataset.kind; delete element.dataset.key; delete element.dataset.rawError; return; }
      element.dataset.kind = notice.kind;
      element.dataset.key = notice.key;
      if (notice.raw && notice.raw !== notice.text) element.dataset.rawError = notice.raw; else delete element.dataset.rawError;
      text.textContent = notice.text;
      text.title = notice.raw && notice.raw !== notice.text ? notice.raw : notice.text;
      editButton.hidden = !notice.step || !handlers.edit;
      editButton.textContent = notice.step ? `Edit ${notice.step.name}` : 'Edit';
      if (notice.step) editButton.title = `Edit ${notice.step.name} to repair it`;
    },
  };
}
