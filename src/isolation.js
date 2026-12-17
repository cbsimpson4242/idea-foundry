// Temporary Isolate (isolation-ui.js is its DOM side): the pure rules, testable in Node.
//
// Isolate shows only the chosen bodies for a while, as Fusion's Isolate does, without changing the document: the other bodies are
// hidden from the canvas (drawn, hit-tested and snapped to) through the same display filter as a hidden body, and nothing is
// written to the project's visibility, so there is no Undo step, no unsaved change and nothing to restore but the picture. Ending
// it (Exit Isolate, Shift+I, Esc with nothing else to close, Show All Bodies) shows exactly what was shown before.
//
// An isolation is { historyId, isolated: [ids], others: [ids] }: `others` are the bodies it hides, those shown when it began. A body
// added later (a new step, an Undo bringing one back) is not among them and stays shown; a deleted one is simply absent.

// Starts an isolation of `targets` among `shownIds` (the bodies the document shows). { isolation } or { error }.
export function isolationPlan({ targets = [], shownIds = [], historyId = null } = {}) {
  const shown = new Set(shownIds);
  const isolated = [...new Set(targets)].filter((id) => shown.has(id));
  if (!isolated.length) return { error: 'Isolate needs a shown body: show it first.' };
  const keep = new Set(isolated);
  const others = shownIds.filter((id) => !keep.has(id));
  if (!others.length) return { error: 'Nothing else is shown: there is nothing to hide.' };
  return { isolation: Object.freeze({ historyId, isolated: Object.freeze(isolated), others: Object.freeze(others) }) };
}

// What happens to an isolation when the document changes. `bodyIds`: the document's bodies now; `shownIds`: those it shows (its
// own visibility). 'keep', or { end: reason } when there is nothing left to isolate: another document, or every isolated body
// deleted or hidden.
export function reconcileIsolation(isolation, { historyId = null, bodyIds = [], shownIds = [] } = {}) {
  if (!isolation) return 'keep';
  if (isolation.historyId !== historyId) return { end: 'Isolate ended: another document is shown.' };
  const present = new Set(bodyIds);
  if (!isolation.isolated.some((id) => present.has(id))) return { end: 'Isolate ended: the isolated bodies no longer exist.' };
  const shown = new Set(shownIds);
  if (!isolation.isolated.some((id) => shown.has(id))) return { end: 'Isolate ended: the isolated bodies are hidden.' };
  return 'keep';
}

// The assembly the canvas draws: the document's, with the isolation's other bodies hidden too. The same object without an
// isolation, and the same derived object for the same inputs (callers key caches on it).
const derived = new WeakMap();
export function isolatedAssembly(assembly, isolation) {
  if (!isolation || !assembly) return assembly;
  let byIsolation = derived.get(assembly);
  if (!byIsolation) derived.set(assembly, byIsolation = new WeakMap());
  if (byIsolation.has(isolation)) return byIsolation.get(isolation);
  const hidden = new Set(assembly.hiddenBodies ?? []);
  for (const id of isolation.others) hidden.add(id);
  const result = { ...assembly, hiddenBodies: [...hidden] };
  byIsolation.set(isolation, result);
  return result;
}

// Whether `body` is hidden by the isolation alone (shown by the document).
export const hiddenByIsolation = (isolation, body) => Boolean(isolation?.others.includes(body));

// The banner's words: what is isolated and how to leave.
export function isolationText(isolation, { nameOf = (id) => id } = {}) {
  if (!isolation) return '';
  const names = isolation.isolated.map(nameOf);
  const what = names.length === 1 ? names[0] : names.length <= 3 ? names.join(', ') : `${names.length} bodies`;
  return `Isolated: ${what} · ${isolation.others.length} other ${isolation.others.length === 1 ? 'body' : 'bodies'} hidden for now`;
}
