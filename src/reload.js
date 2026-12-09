// Ctrl+R / F5 inside the app: reload at once and bring the unsaved work back. Pure rules only (no DOM, no storage of its own);
// recovery-ui.js wires them to the page and project-ui.js asks them whether leaving the page needs the browser's question.
//
// The keys write this page's newest recovery copy (recovery.js) and wait for the write (a document that is saved in a file is
// copied too, and the note says so, so it comes back without the unsaved mark); then a one-time note in sessionStorage
// names that exact copy and the page reloads without the browser's "Reload site?" question. The next start removes the note before
// anything else, and restores the copy it names by itself through the same validated load as Recover. When the copy cannot be
// written the reload is an ordinary one: the browser asks first if there is unsaved work, and the next start only offers copies.
// A reload any other way (the browser's menu or button, a crash) never leaves a note, so it keeps the ordinary behaviour.
//
// With a project store, a tab bound to a store project carries its binding in the note (`store`: { id, save, savedAt, name,
// session }, store-model.js storeBinding). A bound tab with unsaved work has its recovery copy as well and comes back from it,
// bound again; a bound tab with nothing unsaved needs no copy: its save is fetched from the store again.
import { storeBinding } from './store-model.js';

export const RELOAD_NOTE_KEY = 'idea-foundry-reload';
// How long the keys wait for the copy to be written before falling back to an ordinary reload.
export const RELOAD_WRITE_TIMEOUT = 2000;
// A note older than this is ignored: it was left by a reload that never reached this app (a server that was down, say).
export const RELOAD_NOTE_MAX_AGE = 10 * 60 * 1000;

// Ctrl+R, Ctrl+Shift+R, F5 and Ctrl+F5 (Cmd for Ctrl on a Mac keyboard), as the browser itself would take them. The letter comes
// from the typed key, so a layout with R elsewhere reloads where the browser would; the physical key decides only on a layout
// whose keys do not type Latin letters. Alt combinations are not reload keys.
export function isReloadKey(event) {
  if (!event || event.altKey) return false;
  const key = String(event.key ?? '');
  if (key === 'F5') return true;
  if (!(event.ctrlKey || event.metaKey)) return false;
  const letter = key.toLowerCase();
  if (letter === 'r') return true;
  return !/^[a-z]$/.test(letter) && event.code === 'KeyR';
}

// What the keys do once the copy has been dealt with. `outcome`: 'written' (this page's copy holds its newest state), 'nothing'
// (an empty workspace: nothing to bring back), 'failed' (copies are off or the write failed) or 'timeout' (it did not finish in time).
// `carried`: the id of a copy a previous key reload left for this page that is not restored yet (the engine is still starting),
// or null. Returns whether the browser's question may be skipped, and which copy the note names (null for no note).
export function reloadPlan({ outcome, ownId = null, carried = null }) {
  const kept = outcome === 'written' || outcome === 'nothing';
  // A copy still waiting to come back is named again, so a second press before the engine is ready still brings the model back;
  // this page's own copy (if any) stays on offer in the bar.
  const note = carried ?? (outcome === 'written' ? ownId : null);
  return { skipQuestion: kept, note };
}

// Whether leaving the page asks the browser's question first: with unsaved work or an open command, unless a key reload has just
// put everything into a recovery copy, or the browser is automated (test sessions must never hang on the question).
export function asksBeforeLeaving({ dirty, openWork = null, keyReload = false, webdriver = false }) {
  if (keyReload || webdriver) return false;
  return Boolean(dirty || openWork);
}

// The note's text in sessionStorage: which copy (its record id and write time), when the reload was asked for, and `saved` when
// the copy is of a document that had nothing unsaved (it then comes back as saved).
export function reloadNote({ id, tab, savedAt, saved = false, now = Date.now() }) {
  return JSON.stringify({ v: 1, id, tab, savedAt, at: now, ...(saved ? { saved: true } : {}) });
}
// With several documents open (document tabs) the note lists every tab in order: a copy ({ id, savedAt, saved?, store? }), a
// bound tab with nothing unsaved ({ store, saved: true }) or an empty Untitled tab ({ empty: true }), and which one was active.
export function documentsNote({ tab, docs, active = 0, now = Date.now() }) {
  const entries = docs.map((entry) => {
    if (entry.empty) return { empty: true };
    const store = storeBinding(entry.store);
    if (typeof entry.id !== 'string') return { store, saved: true };
    return { id: entry.id, savedAt: entry.savedAt, ...(entry.saved ? { saved: true } : {}), ...(store ? { store } : {}) };
  });
  return JSON.stringify({ v: 2, tab, at: now, active: Math.max(0, Math.min(entries.length - 1, active)), docs: entries });
}
const validEntry = (entry) => Boolean(entry) && (entry.empty === true || (typeof entry.id === 'string' && Number.isFinite(entry.savedAt) && (entry.store === undefined || Boolean(storeBinding(entry.store))))
  || (entry.id === undefined && Boolean(storeBinding(entry.store))));
export function parseReloadNote(text) {
  if (typeof text !== 'string' || !text) return null;
  try {
    const note = JSON.parse(text);
    if (!note || typeof note.tab !== 'string' || !Number.isFinite(note.at)) return null;
    if (note.v === 2) return Array.isArray(note.docs) && note.docs.length && note.docs.every(validEntry) && Number.isInteger(note.active) ? note : null;
    if (note.v !== 1 || typeof note.id !== 'string' || !Number.isFinite(note.savedAt)) return null;
    return note;
  } catch { return null; }
}

// The copy a note asks this start to restore, from the copies this start may offer (recovery.js orphanedRecords), or null: the note
// must be for this tab and recent, and name a copy that exists, with the write the note recorded or a newer one of the same page.
export function notedCopy(note, { tab, offers, now = Date.now(), maxAge = RELOAD_NOTE_MAX_AGE }) {
  if (!note || note.tab !== tab) return null;
  if (!(now - note.at <= maxAge) || note.at - now > 60000) return null;
  const summary = offers.find((item) => item?.id === note.id) ?? null;
  if (!summary || summary.tab !== tab || !(Number(summary.savedAt) >= note.savedAt)) return null;
  return summary;
}

// The tabs a note asks this start to bring back, in order: { docs: [{ summary, saved, store } | { store, saved: true } |
// { empty: true }], active } or null. Each copy must pass the same checks as notedCopy (this tab, recent, on offer with that write or
// a newer one); a copy that is gone is left out (it cannot come back by itself), and the active tab moves to its nearest remaining
// neighbour. A bound tab without a copy always comes back (from the store). A note naming nothing that can come back brings nothing
// back. A note of the one-document format (v1) reads as one tab.
export function notedDocuments(note, { tab, offers, now = Date.now(), maxAge = RELOAD_NOTE_MAX_AGE }) {
  if (!note || note.tab !== tab) return null;
  if (note.v !== 2) {
    const summary = notedCopy(note, { tab, offers, now, maxAge });
    return summary ? { docs: [{ summary, saved: Boolean(note.saved) }], active: 0 } : null;
  }
  if (!(now - note.at <= maxAge) || note.at - now > 60000) return null;
  const kept = [];
  let active = 0;
  note.docs.forEach((entry, index) => {
    let item = null;
    if (entry.empty) item = { empty: true };
    else if (entry.id === undefined) item = { store: storeBinding(entry.store), saved: true };
    else {
      const summary = offers.find((offer) => offer?.id === entry.id) ?? null;
      if (summary && summary.tab === tab && Number(summary.savedAt) >= entry.savedAt) item = { summary, saved: Boolean(entry.saved), ...(entry.store ? { store: storeBinding(entry.store) } : {}) };
    }
    if (index === note.active) active = item ? kept.length : Math.max(0, kept.length - 1);
    if (item) kept.push(item);
  });
  if (!kept.some((item) => item.summary || item.store)) return null;
  if (note.active >= note.docs.length) active = kept.length - 1;
  return { docs: kept, active: Math.min(active, kept.length - 1) };
}

// reloadPlan for every open document. `entries` in tab order: { outcome, ownId, savedAt, saved, carried, store } where `carried` is
// the copy ({ id, savedAt, saved, store }, id null for a bound tab without one) an earlier key reload left for that tab that is not
// back yet, or null, and `store` the tab's store binding or null. `outcome` 'bound' is a bound tab with nothing unsaved: it needs no
// copy. The question is skipped only when every document's work is kept; the note lists each tab that can come back (its own copy,
// the carried one, its store binding, or an empty Untitled tab) and the active one, or is null when no tab can come back.
export function documentsReloadPlan(entries, active = 0) {
  const skipQuestion = entries.every((entry) => entry.outcome === 'written' || entry.outcome === 'nothing' || entry.outcome === 'bound');
  const docs = [];
  let shown = 0;
  const bound = (store) => (storeBinding(store) ? { store: storeBinding(store) } : {});
  entries.forEach((entry, index) => {
    const carriedStore = entry.carried ? storeBinding(entry.carried.store) : null;
    const item = entry.carried ? (entry.carried.id ? { id: entry.carried.id, savedAt: entry.carried.savedAt, saved: Boolean(entry.carried.saved), ...bound(entry.carried.store) } : carriedStore ? { store: carriedStore, saved: true } : null)
      : entry.outcome === 'bound' && storeBinding(entry.store) ? { store: storeBinding(entry.store), saved: true }
        : entry.outcome === 'written' ? { id: entry.ownId, savedAt: entry.savedAt, saved: Boolean(entry.saved), ...bound(entry.store) }
          : entry.outcome === 'nothing' ? { empty: true } : null;
    if (index === active) shown = item ? docs.length : Math.max(0, docs.length - 1);
    if (item) docs.push(item);
  });
  return { skipQuestion, note: docs.some((item) => !item.empty) ? { docs, active: Math.min(shown, docs.length - 1) } : null };
}

// Where the app tells the user to reload after an update: the keys bring unsaved work back only while copies are kept.
export function updatedText({ copies = true } = {}) {
  return copies
    ? 'The app was updated. Press Ctrl+R to reload: your unsaved work comes back with it.'
    : 'The app was updated. Save your work, then press Ctrl+R to reload (recovery copies are off, so unsaved work would not come back).';
}
