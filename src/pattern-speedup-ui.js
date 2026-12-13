// Speed Up Pattern in the app: the timeline step menu's *Speed Up Pattern* (one step), Modify ▸ *Speed Up Patterns* (every eligible
// step; the command palette lists it), and the quiet note at the bottom of the viewport that hints at it once per document per
// session when opening or rebuilding a document spent SLOW_PATTERN_MS or more in one eligible pattern, shows the check's progress
// and then its summary. The command itself is pattern-speedup-session.js; this module only wires it to the page.
import './pattern-speedup.css';
import { featureName } from './document.js';
import { createStepTimer, slowCandidates, speedupCandidates, speedupRefusal } from './pattern-speedup.js';
import { speedUpPatterns } from './pattern-speedup-session.js';
import { isPattern } from './pattern.js';

// `target()` -> { key, editor, kernel } of the shown document (`key`, an object, names it for the once-per-document hint; `editor` its editor,
// `kernel` its kernel client). `container` holds the note (the viewport); `menuItem` is the Modify menu's entry. `changed()` asks
// the page to render again (the menus' enabled states follow `running`); `closeMenus()` closes the ribbon menu the entry is in.
export function createPatternSpeedupUI({ target, container, menuItem = null, changed = () => {}, closeMenus = () => {} }) {
  const note = document.createElement('div');
  note.id = 'pattern-speedup-note';
  note.setAttribute('role', 'status');
  note.hidden = true;
  const text = document.createElement('span');
  text.className = 'speedup-text';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'primary speedup-run';
  action.textContent = 'Speed Up';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'speedup-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.title = 'Dismiss';
  close.textContent = '×';
  // While a check runs: it stops the check (the worker's own cancellation, kernel-client.js) and changes nothing.
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'speedup-cancel';
  stop.title = 'Stop the check (Esc). Nothing is changed.';
  stop.textContent = 'Cancel';
  note.append(text, action, stop, close);
  container.append(note);

  // Per document tab: its step timer, the note it shows ({ kind: 'hint'|'checking'|'summary', text, ids }) and the document it holds
  // (`roots`: the entry id of the state its history started from, a new or opened document: a state with nothing to undo or redo
  // outside any command). A document has its hint once (`hinted`, by that entry id; a tab's first document counts as its own).
  const timers = new WeakMap();
  const notes = new WeakMap();
  const roots = new WeakMap();
  const hinted = new Set();
  let running = null; // the key of the document being checked
  let controller = null; // aborts the running check; null once it is being committed (the editor's operation then)
  const timerOf = (key) => { if (!timers.has(key)) timers.set(key, createStepTimer()); return timers.get(key); };
  const nameOf = (features, id) => features.find((feature) => feature.id === id)?.name || featureName(features, id);

  function paint() {
    const { key, editor } = target();
    let shown = notes.get(key) ?? null;
    // A hint whose patterns were sped up (or deleted) in the meantime has nothing left to offer.
    if (shown?.kind === 'hint') {
      const { features, featureStates } = editor.state;
      const offered = new Set(speedupCandidates(features, featureStates).map((index) => features[index].id));
      if (!shown.ids.some((id) => offered.has(id))) { notes.delete(key); shown = null; }
    }
    note.hidden = !shown;
    if (!shown) return;
    note.dataset.kind = shown.kind;
    text.textContent = shown.text;
    action.hidden = shown.kind !== 'hint';
    action.disabled = Boolean(running) || Boolean(editor.state.pending) || Boolean(editor.state.draft);
    close.hidden = shown.kind === 'checking';
    stop.hidden = shown.kind !== 'checking' || !controller || running !== key;
  }
  // Stops the shown document's check (a check of another tab is not on screen, so Esc there leaves it alone).
  function cancel() {
    if (!controller || running !== target().key) return false;
    controller.abort();
    controller = null;
    paint();
    return true;
  }
  function refusalFor(state, ids) {
    if (running) return 'A pattern check is already running.';
    if (state.pending || state.draft) return 'Finish the current command first.';
    if (ids.length !== 1) return 'Choose one pattern step.';
    const index = state.features.findIndex((feature) => feature.id === ids[0]);
    return index < 0 ? 'The step is gone.' : speedupRefusal(state.features, index, state.featureStates);
  }
  async function run(ids = null) {
    const { key, editor, kernel } = target();
    if (running || editor.state.pending || editor.state.draft) return null;
    running = key;
    controller = new AbortController();
    const { signal } = controller;
    const show = (value) => { notes.set(key, value); paint(); changed(); };
    show({ kind: 'checking', text: 'Checking the patterns…', ids: [] });
    let outcome;
    try {
      outcome = await speedUpPatterns({
        editor, kernel, ids, signal,
        onCommit: () => { controller = null; show({ kind: 'checking', text: 'The patterns check out: applying the change…', ids: [] }); },
        onStep: ({ name, done, total }) => show({ kind: 'checking', text: `Checking ${name}${total > 1 ? ` (${done + 1} of ${total})` : ''}: building the document with its Booleans combined…`, ids: [] }),
      });
    } catch (error) {
      outcome = { converted: [], refused: [], committed: false, summary: `The patterns could not be checked: ${error instanceof Error ? error.message : String(error)}` };
    } finally { running = null; controller = null; }
    show({ kind: 'summary', text: outcome.summary, ids: outcome.converted });
    return outcome;
  }
  action.addEventListener('click', () => { const shown = notes.get(target().key); if (shown?.kind === 'hint') void run(shown.ids); });
  close.addEventListener('click', () => { notes.delete(target().key); paint(); });
  stop.addEventListener('click', () => { cancel(); });
  menuItem?.addEventListener('click', () => { closeMenus(); void run(null); });

  return {
    get running() { return Boolean(running); },
    // The timeline step menu's item (timeline-ui.js stepActions).
    menuAction: {
      shown: (ids) => { const { features } = target().editor.state; const step = ids.length === 1 ? features.find((feature) => feature.id === ids[0]) : null; return isPattern(step) && step.objectType === 'features' && step.booleans !== 'combined'; },
      refusal: (ids) => refusalFor(target().editor.state, ids),
      run: (ids) => run(ids),
    },
    run,
    // Stop the running check (the note's Cancel, or Esc with no command open). -> whether there was a check to stop.
    cancel,
    // The editor's progress of a long operation of document `key` (createDocument's onProgress).
    progress(key, update) { timerOf(key).progress(update); },
    // Document `key`'s operation has ended (its state is no longer pending): a slow eligible pattern gives its one hint.
    settled(key, state) {
      const times = timerOf(key).finish();
      if (!state.draft && !state.canUndo && !state.canRedo && roots.get(key) !== state.documentId) {
        // Another document opened in this tab: what was noted about the one before does not apply to it.
        if (roots.has(key) && notes.get(key)?.kind === 'hint') notes.delete(key);
        roots.set(key, state.documentId);
      }
      const document = roots.get(key) ?? key;
      if (hinted.has(document) || running === key || !Object.keys(times).length) return;
      const slow = slowCandidates(times, state.features, state.featureStates);
      if (!slow.length) return;
      hinted.add(document);
      const seconds = Math.round(slow[0].ms / 100) / 10;
      const name = nameOf(state.features, slow[0].id);
      const others = slow.length > 1 ? ` (and ${slow.length - 1} more pattern${slow.length > 2 ? 's' : ''})` : '';
      notes.set(key, { kind: 'hint', ids: slow.map((item) => item.id), text: `${name} took ${seconds} s to build${others}, one Boolean per instance. Combining them gives the same solids faster; nothing is changed unless they check out.` });
      if (target().key === key) paint();
    },
    // The page renders the shown document.
    render(state) {
      // Why it is unavailable is the command flow's (command-flow-ui.js FLOW_NEEDS 'pattern-speedup').
      if (menuItem) menuItem.disabled = Boolean(running) || Boolean(state.pending) || Boolean(state.draft) || !speedupCandidates(state.features, state.featureStates).length;
      paint();
    },
  };
}
