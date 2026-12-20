// Temporary Isolate: the DOM side of isolation.js (which has the rules). The Browser's body menu (Isolate), the SELECT menu
// (Isolate Selected) and Shift+I start it; a banner at the bottom of the canvas says what is isolated and has Exit Isolate. Exit
// Isolate, Shift+I again, Esc (once nothing else is left to close or clear) and Show All Bodies end it. Nothing here writes to the
// document: render.js draws with assembly() in place of the document's assembly, and the picture before Isolate comes back on exit.
//
// Options: `container` (the viewport element), `getState()` the editor state, `assemblyOf(metadata)`, `visibleBodyIds(assembly, ids)`
// the bodies the document shows, `bodyName(state, id)` for the banner, `say(text)` for the status line, `changed()` re-render.
import { hiddenByIsolation, isolatedAssembly, isolationPlan, isolationText, reconcileIsolation } from './isolation.js';

export function createIsolationUI({ container, getState, assemblyOf, visibleBodyIds, bodyName = (state, id) => id, say = () => {}, changed }) {
  const banner = document.createElement('div');
  banner.id = 'isolate-banner';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', 'Isolate');
  banner.hidden = true;
  const text = document.createElement('span');
  text.id = 'isolate-text';
  const keys = document.createElement('kbd');
  keys.textContent = 'Shift+I · Esc';
  const exitButton = document.createElement('button');
  exitButton.id = 'isolate-exit';
  exitButton.type = 'button';
  exitButton.textContent = 'Exit Isolate';
  exitButton.title = 'Show the other bodies again, as they were before Isolate (Shift+I, or Esc)';
  banner.append(text, keys, exitButton);
  container.append(banner);
  let isolation = null;

  const bodyIdsOf = (state) => state.mesh?.bodies.map(({ id }) => id) ?? [];
  const shownIdsOf = (state) => visibleBodyIds(assemblyOf(state.metadata), bodyIdsOf(state));
  // What isolating `targets` would do now: { isolation } or { error }.
  const plan = (targets, state = getState()) => isolationPlan({ targets, shownIds: shownIdsOf(state), historyId: state.historyId });

  function isolate(targets) {
    const next = plan(targets);
    if (next.error) { say(next.error); changed(); return false; }
    isolation = next.isolation;
    say('');
    changed();
    return true;
  }
  // `reason`: said in the status line (an isolation that ended by itself says why).
  function exit({ reason = '' } = {}) {
    if (!isolation) return false;
    isolation = null;
    if (banner.contains(document.activeElement)) container.focus({ preventScroll: true });
    say(reason);
    changed();
    return true;
  }
  // Every render: an isolation whose bodies are gone or hidden, or that belongs to another document, ends by itself.
  function sync(state) {
    if (!isolation) return;
    const outcome = reconcileIsolation(isolation, { historyId: state.historyId, bodyIds: bodyIdsOf(state), shownIds: shownIdsOf(state) });
    if (outcome === 'keep') return;
    isolation = null;
    if (banner.contains(document.activeElement)) container.focus({ preventScroll: true });
    say(outcome.end);
  }
  function render(state) {
    banner.hidden = !isolation;
    if (isolation) {
      const words = isolationText(isolation, { nameOf: (id) => bodyName(state, id) });
      if (text.textContent !== words) text.textContent = words;
      container.dataset.isolated = isolation.isolated.join(',');
    } else delete container.dataset.isolated;
    // Browser rows of bodies hidden by Isolate alone are dimmed; their eye still shows the document's own visibility.
    for (const row of document.querySelectorAll('.body-row[data-body]')) {
      if (hiddenByIsolation(isolation, row.dataset.body)) row.dataset.isolationHidden = 'true';
      else delete row.dataset.isolationHidden;
    }
  }
  // Shift+I: Isolate the selected bodies, or end Isolate. Esc: end Isolate (the caller asks only when nothing else takes Esc).
  function key(event, { selection = [], escape = false } = {}) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false;
    if (event.key === 'Escape' && escape && isolation) { event.preventDefault(); exit(); return true; }
    if (event.shiftKey && String(event.key).toLowerCase() === 'i') {
      if (isolation) { event.preventDefault(); exit(); return true; }
      if (selection.length) { event.preventDefault(); isolate(selection); return true; }
    }
    return false;
  }
  exitButton.addEventListener('click', () => exit());

  return {
    get active() { return Boolean(isolation); },
    get isolation() { return isolation; },
    // The assembly the canvas draws with (the document's when nothing is isolated).
    assembly: (assembly) => isolatedAssembly(assembly, isolation),
    canIsolate: (targets) => !plan(targets).error,
    isolate, exit, sync, render, key,
  };
}
