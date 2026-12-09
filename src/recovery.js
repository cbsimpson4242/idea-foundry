// Recovery copies: the latest unsaved state of each open page, kept in this browser's IndexedDB so a crash, a reload or a closed
// tab does not lose the session. A copy is not a project file: it stays in this browser on this PC, and it is deleted as soon as
// the project is saved (or replaced by a clean document). This module is pure (no DOM): recovery-ui.js wires it to the page.
//
// A record is keyed by the page that wrote it: `<tab>.<page>`, where the tab id lives in sessionStorage (it survives a reload of
// the same tab) and the page id is new for every load, so a reloaded page never overwrites the copy it is about to offer, and two
// tabs never overwrite each other. Each page holds a Web Lock named after its key for its lifetime; a record whose lock nobody
// holds belongs to no live page and is offered on the next start.
//
// Records are stored as structured-clone objects (never as JSON text), so a document with an embedded imported mesh is not
// turned into a second huge string. A small summary is stored beside each document so the start-up scan never loads documents.
import { DEFAULT_PROJECT_NAME, cleanProjectName, validateProjectDocument } from './project.js';
import { storeBinding, validSession } from './store-model.js';

export const RECOVERY_DATABASE = 'idea-foundry-recovery';
export const RECOVERY_LOCK_PREFIX = 'idea-foundry-recovery:';
export const RECOVERY_TAB_KEY = 'idea-foundry-recovery-tab';
const SUMMARIES = 'summaries';
const DOCUMENTS = 'documents';

const message = (cause) => cause instanceof Error ? cause.message : String(cause ?? 'unknown error');
const randomId = (crypto = globalThis.crypto) => crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

// This tab's id (kept in sessionStorage, so a reload keeps it) and a fresh key for this page load.
export function pageIdentity({ sessionStorage = globalThis.sessionStorage, crypto = globalThis.crypto } = {}) {
  let tab = null;
  try { tab = sessionStorage?.getItem(RECOVERY_TAB_KEY) ?? null; } catch { /* storage blocked: the tab id lives for this page only */ }
  if (!tab || !/^[\w-]{1,64}$/.test(tab)) {
    tab = randomId(crypto).replace(/[^\w-]/g, '').slice(0, 36);
    try { sessionStorage?.setItem(RECOVERY_TAB_KEY, tab); } catch { /* see above */ }
  }
  return { tab, key: `${tab}.${randomId(crypto).replace(/[^\w-]/g, '').slice(0, 12)}` };
}
export const lockName = (key) => `${RECOVERY_LOCK_PREFIX}${key}`;

// The record a page writes: what the offer bar needs (summary) and the accepted document, plus the open sketch when there is one
// ({ index: null for a new sketch inserted at the marker, or the index of the sketch step being edited; feature }). `session`: the
// document's project store draft session (store-ui.js), when it has one, so the work comes back under the same draft. `store`: the
// project store project and save the document was edited from (store-model.js storeBinding), so recovered work is linked to it again.
export function recoveryRecord({ key, tab, name, named = false, features, metadata = {}, timelinePosition, sketch = null, session = null, store = null, now = Date.now() }) {
  const binding = storeBinding(store);
  const summary = { id: key, tab, name: cleanProjectName(name) || DEFAULT_PROJECT_NAME, named: Boolean(named), savedAt: now, steps: features.length, sketch: Boolean(sketch),
    ...(validSession(session) ? { session } : {}), ...(binding ? { store: { ...binding, session: validSession(session) } } : {}) };
  return { summary, document: { features, metadata, timelinePosition, sketch: sketch ? { index: sketch.index ?? null, feature: sketch.feature } : null } };
}
// The draft session and store binding of a stored summary, checked again as they are read back (the record may be damaged or from
// another version): { session, store }, each null when absent or not valid.
export function recoveredBinding(summary) {
  const session = validSession(summary?.session);
  const store = storeBinding(summary?.store);
  return { session, store: store ? { ...store, session } : null };
}

// A copy this page wrote: its own key, or the key of one of its documents (document tabs: `<key>.<n>`).
export const ownRecord = (id, key) => id === key || (typeof id === 'string' && id.startsWith(`${key}.`));

// Records no live page owns, newest first. `live` is the set of held lock names, or null when the browser cannot say (no Web
// Locks): then every record except this page's own is offered.
export function orphanedRecords(summaries, { key, live = null }) {
  return summaries.filter((summary) => summary && typeof summary.id === 'string' && !ownRecord(summary.id, key) && (live === null || !live.has(lockName(summary.id))))
    .sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
}

const twoDigits = (value) => String(value).padStart(2, '0');
// "14:32" today, "26 Nov 14:32" another day this year, "26 Nov 2025 14:32" before that.
export function recoveryTime(savedAt, now = Date.now()) {
  const at = new Date(savedAt), today = new Date(now);
  const clock = `${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}`;
  if (at.toDateString() === today.toDateString()) return clock;
  const month = at.toLocaleString('en-GB', { month: 'short' });
  return `${at.getDate()} ${month}${at.getFullYear() === today.getFullYear() ? '' : ` ${at.getFullYear()}`} ${clock}`;
}
// `Unsaved work from 14:32 found: "Bracket", 12 steps and an open sketch.`
export function describeRecovery(summary, now = Date.now()) {
  const steps = `${summary.steps} ${summary.steps === 1 ? 'step' : 'steps'}`;
  return `Unsaved work from ${recoveryTime(summary.savedAt, now)} found: "${cleanProjectName(summary.name) || DEFAULT_PROJECT_NAME}", ${steps}${summary.sketch ? ' and an open sketch' : ''}.`;
}

// The open sketch as a finished sketch step: a new sketch is inserted at the marker (as Finish would), an edited one replaces its step.
function withSketch(accepted, { index = null, feature } = {}) {
  if (!feature || typeof feature !== 'object' || feature.type !== 'sketch') throw new Error('the open command was not a sketch.');
  const features = accepted.features.slice();
  if (index === null) {
    features.splice(accepted.timelinePosition, 0, feature);
    return { features, metadata: accepted.metadata, timelinePosition: accepted.timelinePosition + 1 };
  }
  if (!Number.isInteger(index) || features[index]?.id !== feature.id || features[index]?.type !== 'sketch') throw new Error('the sketch being edited is no longer in the project.');
  features[index] = feature;
  return { features, metadata: accepted.metadata, timelinePosition: accepted.timelinePosition };
}

// A stored record as a project to load, validated exactly like a project file. { project, accepted, sketch, sketchError } or
// { error }: `project` includes the open sketch when it validates ('restored'); otherwise it is the accepted document alone and
// `sketch` is 'dropped' with the reason. `accepted` is the document without the sketch, for a retry when the sketch will not load.
export function recoveredProject(summary, stored) {
  const name = cleanProjectName(summary?.name) || DEFAULT_PROJECT_NAME;
  let accepted;
  try {
    if (!stored || typeof stored !== 'object') throw new Error('the copy is empty.');
    accepted = validateProjectDocument({ features: stored.features, metadata: stored.metadata ?? {}, timelinePosition: stored.timelinePosition });
  } catch (cause) { return { error: `The recovery copy is damaged: ${message(cause)}` }; }
  const plain = { name, ...accepted };
  if (!stored.sketch) return { project: plain, accepted: plain, sketch: null };
  try {
    return { project: { name, ...validateProjectDocument(withSketch(accepted, stored.sketch)) }, accepted: plain, sketch: 'restored' };
  } catch (cause) { return { project: plain, accepted: plain, sketch: 'dropped', sketchError: message(cause) }; }
}

// Why recovery copies are off, in words for the status line.
export function storageProblem(cause) {
  const name = cause?.name ?? '';
  if (name === 'QuotaExceededError' || /quota/i.test(message(cause))) return 'this browser has no room left for site data';
  if (name === 'SecurityError' || name === 'InvalidStateError') return 'this browser blocks site storage here (private window or blocked site data)';
  if (!cause) return 'this browser does not provide IndexedDB';
  return message(cause);
}

// ---- Stores: { list() -> summaries, get(id) -> document | null, put(record), delete(id), close() } ---------------------------
export function createMemoryRecoveryStore(initial = []) {
  const summaries = new Map(), documents = new Map();
  for (const record of initial) { summaries.set(record.summary.id, structuredClone(record.summary)); documents.set(record.summary.id, structuredClone(record.document)); }
  return {
    async list() { return [...summaries.values()].map((summary) => structuredClone(summary)); },
    async get(id) { return documents.has(id) ? structuredClone(documents.get(id)) : null; },
    async put({ summary, document }) { summaries.set(summary.id, structuredClone(summary)); documents.set(summary.id, structuredClone(document)); },
    async delete(id) { summaries.delete(id); documents.delete(id); },
    async close() {},
  };
}

export function createIndexedRecoveryStore({ indexedDB = globalThis.indexedDB, name = RECOVERY_DATABASE } = {}) {
  if (!indexedDB) throw Object.assign(new Error('this browser does not provide IndexedDB'), { name: 'NotSupportedError' });
  const database = new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(name, 1); } catch (cause) { reject(cause); return; }
    request.onupgradeneeded = () => { request.result.createObjectStore(SUMMARIES); request.result.createObjectStore(DOCUMENTS); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('could not open the recovery store'));
    request.onblocked = () => reject(new Error('another window is upgrading the recovery store'));
  });
  database.catch(() => {});
  const transact = async (stores, mode, operation) => {
    const db = await database;
    return new Promise((resolve, reject) => {
      let tx, result;
      try {
        tx = db.transaction(stores, mode);
        const request = operation(tx);
        if (request) request.onsuccess = () => { result = request.result; };
        // A write asks to commit at once instead of when its success events have been handled: a copy written as the page is
        // being left (recovery-ui.js) must not depend on this page still running its event loop.
        if (mode === 'readwrite') tx.commit?.();
      } catch (cause) { reject(cause); return; }
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('recovery storage failed'));
    });
  };
  return {
    list: () => transact([SUMMARIES], 'readonly', (tx) => tx.objectStore(SUMMARIES).getAll()).then((items) => items ?? []),
    get: (id) => transact([DOCUMENTS], 'readonly', (tx) => tx.objectStore(DOCUMENTS).get(id)).then((item) => item ?? null),
    // One transaction: the summary and its document are written (or deleted) together.
    put: ({ summary, document }) => transact([SUMMARIES, DOCUMENTS], 'readwrite', (tx) => { tx.objectStore(DOCUMENTS).put(document, summary.id); tx.objectStore(SUMMARIES).put(summary, summary.id); }),
    delete: (id) => transact([SUMMARIES, DOCUMENTS], 'readwrite', (tx) => { tx.objectStore(SUMMARIES).delete(id); tx.objectStore(DOCUMENTS).delete(id); }),
    async close() { try { (await database).close(); } catch { /* never opened */ } },
  };
}

// ---- Keeper: writes this page's copy after accepted changes, deletes it when the project is clean -------------------------------
const defaultTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle),
  // Off the critical path: the snapshot (one copy of the document) runs when the page is idle, at most a couple of seconds late.
  idle: (callback) => (typeof globalThis.requestIdleCallback === 'function' ? globalThis.requestIdleCallback(callback, { timeout: 2000 }) : setTimeout(callback, 0)),
};

// `read(force)` takes the snapshot (called once per write, when it runs): { name, named, features, metadata, timelinePosition, sketch }
// or null when there is nothing to keep. `force` is true for flush({ force: true }) (Ctrl+R / F5): the reader then also returns a
// document that is saved in a file, so the reload can bring it back; that copy is not removed again by observe(). `observe()` is cheap and is called on every render: it compares the document id, the
// name, the dirty flag and the open sketch's identity, and schedules a write at most every `delay` ms (`sketchDelay` while only
// the open sketch changes; `binding` is any string that changes when the document's store binding does). Any storage failure turns the keeper off and reports once through `onError`; `onStored(stored)` follows
// every write and delete.
//
// `discard()` (the document was closed) deletes the copy and stops the keeper for good: nothing is written after it.
export function createRecoveryKeeper({ store, key, tab, read, delay = 1500, sketchDelay = 4000, timers = defaultTimers, now = Date.now, onError = () => {}, onStored = () => {} }) {
  let off = !store, stored = false, timer = null, due = Infinity, seen = null, tail = Promise.resolve(), writes = 0, savedAt = null;
  let closed = false;
  let queued = false; // a write is scheduled and has not started (waiting for its timer, or for the page to be idle)
  let held = false; // a forced copy is stored for the reload that follows: a clean document does not remove it
  const serial = (task) => { const result = tail.then(task); tail = result.catch(() => {}); return result; };
  const cancel = () => { if (timer !== null) timers.clear(timer); timer = null; due = Infinity; queued = false; };
  const fail = (cause) => { if (off) return; off = true; cancel(); onError(cause); };
  const remove = async () => {
    if (!stored) return true;
    try { await store.delete(key); stored = false; savedAt = null; onStored(false); return true; } catch (cause) { fail(cause); return false; }
  };
  const write = (force = false) => serial(async () => {
    queued = false;
    if (off || closed) return false;
    let snapshot;
    try { snapshot = read(force); } catch (cause) { fail(cause); return false; }
    if (!snapshot) return remove();
    try {
      const record = recoveryRecord({ ...snapshot, key, tab, now: now() });
      await store.put(record);
      stored = true; savedAt = record.summary.savedAt; writes++; if (force) held = true; onStored(true);
      return true;
    } catch (cause) { fail(cause); return false; }
  });
  const schedule = (ms) => {
    const at = now() + ms;
    if (timer !== null && due <= at) return;
    cancel();
    due = at;
    queued = true;
    timer = timers.set(() => { timer = null; due = Infinity; timers.idle(() => { void write(); }); }, ms);
  };
  return {
    observe({ documentId, dirty, name, sketch = null, binding = '' }) {
      if (off || closed) return;
      if (!dirty && !sketch) {
        if (held || (seen === null && !stored)) return;
        seen = null; cancel();
        void serial(remove);
        return;
      }
      held = false;
      const documentChanged = !seen || seen.documentId !== documentId || seen.name !== name || seen.dirty !== dirty || seen.binding !== binding;
      if (!documentChanged && seen.sketch === sketch) return;
      seen = { documentId, name, dirty, sketch, binding };
      schedule(documentChanged ? delay : sketchDelay);
    },
    // Write now (a recovered document, a page being hidden). Resolves true when a copy was written or nothing needed keeping.
    // `force` (Ctrl+R / F5): the reader is asked for the open document even when it is saved in a file.
    flush({ force = false } = {}) { if (off || closed) return Promise.resolve(false); cancel(); return write(force); },
    discard() { closed = true; cancel(); if (!store) return Promise.resolve(true); return serial(remove); },
    get off() { return off; },
    get stored() { return stored; },
    // When the copy now stored was written (its summary's savedAt), or null with none stored.
    get savedAt() { return stored ? savedAt : null; },
    get writes() { return writes; },
    get pending() { return queued; },
    idle: () => tail,
  };
}
