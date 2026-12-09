// The recovery copies of this page's unsaved work (recovery.js), one per open document (document tab), and the offer bar for copies
// left by a crash, a reload or a closed browser tab. The bar is the `#doc-banner` element over the top of the canvas, so the on-canvas
// handles that avoid it keep doing so; it is hidden when there is nothing to offer. It never takes keyboard focus and owns no key:
// Enter and Esc keep their meaning in the rest of the app, and its buttons are only clicked. Recover opens the copy in the active
// tab while that is an untouched empty Untitled document, else in a new tab.
//
// Each document's copy is keyed `<page key>.<n>` and guarded by its own Web Lock, held while the document is open: closing a tab
// deletes its copy and releases the lock; a crash leaves the copies of every open tab behind, each offered on the next start.
//
// Ctrl+R / F5 (reload.js) are handled here: they write every open document's copy, leave a note naming them in tab order with the
// active one, and reload without the browser's question; the next start opens a tab for each and restores them by itself (as
// Recover would, the active tab first) instead of offering them in the bar. With a project store (store-ui.js, `storeSide()`), a tab
// bound to a store project carries its binding in the note: with unsaved work it comes back from its copy and is bound again; with
// nothing unsaved it needs no copy and its save is fetched from the store. A project that is gone or cannot be reached at restore
// time leaves the tab as unsaved work (or, without a copy, a plain Untitled tab), and the status line says why; one that cannot be
// reached keeps its link (a tab without a copy waits, linked, and loads by itself when the store answers again).
//
// A copy also carries its tab's store binding and draft session (checked again when it is read back), so work recovered from the
// offer bar after a crash is linked to its store project again, as after Ctrl+R, and keeps its draft: the next save removes it.
// Nothing is loaded into a tab that was changed while the copy was on its way (it goes into a new tab instead).
import { createIndexedRecoveryStore, createRecoveryKeeper, describeRecovery, lockName, orphanedRecords, ownRecord, pageIdentity, recoveredBinding, recoveredProject, storageProblem } from './recovery.js';
import { DEFAULT_PROJECT_NAME } from './project.js';
import { RELOAD_NOTE_KEY, RELOAD_WRITE_TIMEOUT, documentsNote, documentsReloadPlan, isReloadKey, notedDocuments, parseReloadNote } from './reload.js';
import { keptWords } from './evaluation-progress.js';

const DOCUMENT_DELAY = 400; // an accepted change is copied this soon after it (and at once when the page is being left)
const SKETCH_TICK = 3000; // how often an open sketch is checked for changes (an identity comparison)

// `documents` (main.js): list, active, open({ reuse }), close(doc), whenReady(doc), adopt(entries) for the tabs a reload brings back.
// `openSketch()`: the shown document's open sketch draft (its identity changes with every edit) when it has geometry, else null.
// `notify(text, kind)`: kind true for an error, 'note' for a note the status line shows even while a command is open.
export function createRecoveryUI({ documents, projectUI, banner, status, openSketch, notify, locks = globalThis.navigator?.locks, confirm = (text) => globalThis.confirm(text),
  sessionStorage = globalThis.sessionStorage, reload = () => globalThis.location.reload(), storeSide = () => null }) {
  const { tab, key } = pageIdentity({ sessionStorage });
  let offers = [], index = 0, busy = false, reported = false, ticker = null;
  // A note left by Ctrl+R / F5 in this tab is removed before anything else, so a restore that fails or a tab that dies on the way
  // leaves an ordinary start (the offer bar) next time. Until start() has read it, `note` is carried by another key press as it is.
  let note = null, reloading = false;
  try { note = parseReloadNote(sessionStorage?.getItem(RELOAD_NOTE_KEY)); sessionStorage?.removeItem(RELOAD_NOTE_KEY); } catch { /* storage blocked: no note */ }
  // The tabs a reload is bringing back that are not back yet (each document's `restoring` names its copy).
  let pendingRestores = 0, restoredCount = 0, restoreFailed = false, waitingRestores = 0;
  const text = document.createElement('span');
  text.className = 'recovery-text';
  const button = (label, action, title) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.title = title;
    item.dataset.recovery = action;
    item.tabIndex = -1;
    // A click must not leave focus on the bar, or the next Enter would press the button again.
    item.addEventListener('mousedown', (event) => event.preventDefault());
    return item;
  };
  const recoverButton = button('Recover', 'recover', 'Open this unsaved work in a tab (it stays unsaved until you save it)');
  const discardButton = button('Discard', 'discard', 'Delete this recovery copy');
  const nextButton = button('Next', 'next', 'Show the next recovery copy');
  const discardAllButton = button('Discard all', 'discard-all', 'Delete every recovery copy listed here');
  recoverButton.classList.add('primary');
  banner.replaceChildren(text, recoverButton, discardButton, nextButton, discardAllButton);
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', 'Unsaved work found');
  banner.hidden = true;

  const setState = (value) => { if (status) status.dataset.recovery = value; };
  // `#status[data-reload]`: 'waiting' while the tabs noted by Ctrl+R wait to come back, 'restored' once all are back, 'offered' when
  // one could not be restored by itself and is in the bar instead, 'store-waiting' while a tab waits for the project store.
  const setReload = (value) => { if (status) status.dataset.reload = value; };
  // Told once: the app keeps working, without copies.
  const off = (cause) => {
    setState('off');
    if (reported) return;
    reported = true;
    notify(`Recovery copies are off: ${storageProblem(cause)}. Save to a file to keep your work.`, 'note');
  };
  let store = null;
  try { store = createIndexedRecoveryStore(); } catch (cause) { queueMicrotask(() => off(cause)); }

  // ---- One keeper per open document ---------------------------------------------------------------------------------------
  // `#status[data-recovery]`: 'kept' while any open document has a copy stored, 'none' when none has, 'off' when copies are off.
  const keepers = new Map(); // doc -> { key, keeper, savedCopy, lastId, release }
  let serial = 0;
  const anyOff = () => [...keepers.values()].some((entry) => entry.keeper.off);
  const markStored = () => {
    if (!store || anyOff()) return;
    setState([...keepers.values()].some((entry) => entry.keeper.stored) ? 'kept' : 'none');
  };
  function entryOf(doc) {
    let entry = keepers.get(doc);
    if (entry) return entry;
    entry = { key: `${key}.${++serial}`, keeper: null, savedCopy: false, lastId: null, release: () => {} };
    // The snapshot, read once per write: the accepted document, and (for the shown document) the open sketch as Finish would commit
    // it. With nothing unsaved there is nothing to keep, except for Ctrl+R / F5 (`force`), which take the open document so the
    // reload can bring it back.
    const read = (force = false) => {
      if (doc.closed || doc.restoring) return null;
      const sketch = doc === documents.active ? openSketch() : null;
      const state = doc.editor.state;
      const open = sketch && state.draft?.type === 'sketch' ? { index: state.draftIndex, feature: structuredClone(sketch) } : null;
      const unsaved = projectUI.dirtyFor(doc, state.documentId) || Boolean(open);
      if (!unsaved && !(force && state.features.length)) return null;
      entry.savedCopy = !unsaved;
      // The binding first: it gives a bound document its draft session now, so the copy and the drafts share it from the start.
      const store = storeSide()?.bindingOf(doc) ?? null;
      return { name: projectUI.nameOf(doc), named: projectUI.namedOf(doc), features: state.features, metadata: state.metadata, timelinePosition: state.timelinePosition, sketch: open,
        session: projectUI.host?.record(doc).session ?? null, store };
    };
    entry.keeper = createRecoveryKeeper({ store, key: entry.key, tab, read, delay: DOCUMENT_DELAY, onError: off, onStored: markStored });
    // Every document holds a lock named after its key until it closes; Web Locks shows which are held.
    if (locks?.request) locks.request(lockName(entry.key), () => new Promise((resolve) => { entry.release = resolve; })).catch(() => {});
    keepers.set(doc, entry);
    return entry;
  }
  const observeNow = (doc, sketch) => {
    const entry = entryOf(doc);
    if (entry.lastId === null || doc.restoring) return;
    entry.keeper.observe({ documentId: entry.lastId, dirty: projectUI.dirtyFor(doc, entry.lastId), name: projectUI.nameOf(doc), sketch, binding: storeSide()?.bindingKey?.(doc) ?? '' });
  };

  // ---- The offer bar --------------------------------------------------------------------------------------------------------
  function show() {
    if (index >= offers.length) index = 0;
    const summary = offers[index];
    banner.hidden = !summary;
    banner.dataset.count = String(offers.length);
    if (!summary) return;
    const others = offers.length - 1;
    text.textContent = describeRecovery(summary) + (others ? ` ${others} other ${others === 1 ? 'copy' : 'copies'} (${index + 1} of ${offers.length}).` : '');
    nextButton.hidden = discardAllButton.hidden = !others;
    sync();
  }
  function sync() {
    const ready = !busy;
    if (recoverButton.disabled !== !ready) recoverButton.disabled = !ready;
    for (const item of [discardButton, nextButton, discardAllButton]) if (item.disabled !== busy) item.disabled = busy;
  }
  const drop = (summary) => { offers = offers.filter((item) => item !== summary); show(); };

  // Loads a copy into `doc` through the same validated load as Open: { ok: true, details, kind } (the status text after the name),
  // or { ok: false, manual, why, gone } with the reason as the bar says it (`manual`) and as part of a sentence (`why`).
  // `guard()`: the tab may still be replaced (asked just before the editor loads).
  async function load(summary, doc, { saved = false, guard = null } = {}) {
    let stored;
    try { stored = await store.get(summary.id); } catch (cause) {
      return { ok: false, manual: `Could not read the recovery copy: ${storageProblem(cause)}`, why: `the recovery copy could not be read (${storageProblem(cause)})` };
    }
    if (!stored) return { ok: false, gone: true, manual: 'That recovery copy is gone (another tab may have recovered or discarded it).', why: 'the recovery copy is gone (another tab may have recovered or discarded it)' };
    const prepared = recoveredProject(summary, stored);
    if (prepared.error) return { ok: false, manual: `${prepared.error} Discard it to remove the offer.`, why: prepared.error.replace(/^The /, 'the ').replace(/\.$/, '') };
    let sketch = prepared.sketch, reason = prepared.sketchError ?? '';
    // The draft session as stored may be damaged: a bad one is not used (the work gets a fresh session when it needs one).
    const { session, store: binding } = recoveredBinding(summary);
    let result = await projectUI.recover(prepared.project, { doc, named: summary.named, saved, session, guard });
    if (!result.ok && !result.closed && !result.refused && sketch === 'restored') {
      // The sketch passed validation but the document would not load with it: recover the accepted document alone.
      reason = result.error; sketch = 'dropped';
      result = await projectUI.recover(prepared.accepted, { doc, named: summary.named, session, guard });
    }
    if (!result?.ok) {
      const error = result?.error ?? 'unknown error';
      return { ok: false, closed: Boolean(result?.closed), refused: Boolean(result?.refused), manual: `Could not recover "${summary.name}": ${error}`, why: `it could not be loaded (${error.replace(/\.$/, '')})` };
    }
    // A copy from a page with a project store: the store's answer decides the words below.
    if (binding || session) await storeSide()?.whenDetected?.();
    const steps = doc.editor.state.features.length;
    const failed = result.failed?.length ? ` · ${result.failed.length} ${result.failed.length === 1 ? 'step' : 'steps'} could not be rebuilt and ${result.failed.length === 1 ? 'is' : 'are'} marked in the timeline` : '';
    const sketchText = sketch === 'restored' ? ' · the open sketch was restored as a finished sketch step'
      : sketch === 'dropped' ? ` · the open sketch could not be recovered (${reason.replace(/\.$/, '')})` : '';
    return { ok: true, details: `${steps} ${steps === 1 ? 'step' : 'steps'}${keptWords(result)}${sketchText}${failed}${!storeSide()?.available ? (saved ? ' · the next Save asks which file to save to' : ' · not saved yet: save it to a file to keep it') : saved ? ' · the next Save puts it in the project store' : ' · not saved yet'}`, kind: sketch === 'dropped' ? 'note' : false };
  }
  // The document's own copy is written first; only then is the recovered one deleted, so there is never a moment without a copy.
  async function replaceCopy(summary, doc) {
    const entry = entryOf(doc);
    entry.lastId = doc.editor.state.documentId;
    if (await entry.keeper.flush()) await store.delete(summary.id).catch(() => {});
  }
  // Recover (the offer bar): the copy in a tab, linked again to its store project when it had one, exactly as a reload does.
  async function recover() {
    const summary = offers[index];
    if (!summary || busy) return;
    busy = true; sync();
    try {
      let target = await projectUI.targetTab();
      if (!target) return;
      const untouchedAs = (doc) => { const id = doc.editor.state.documentId; return () => !doc.closed && doc.editor.state.documentId === id; };
      let done = await load(summary, target.doc, { guard: untouchedAs(target.doc) });
      // The reused tab was changed while the copy was read: it stays as it is, and the copy goes into a new tab.
      if (done.refused) {
        target = await projectUI.targetTab();
        if (!target) return;
        done = await load(summary, target.doc, { guard: untouchedAs(target.doc) });
      }
      if (!done.ok) {
        await projectUI.dropTarget(target);
        if (!done.closed) notify(done.manual, true);
        if (done.gone) drop(summary);
        return;
      }
      const { store: binding } = recoveredBinding(summary);
      let rebound = false;
      if (binding && !target.doc.closed) { try { rebound = await storeSide()?.rebind(target.doc, binding); } catch { rebound = false; } }
      projectUI.documentChanged(target.doc);
      if (target.doc === documents.active && (rebound || !binding)) notify(`Recovered "${projectUI.nameOf(target.doc)}" · ${done.details}${linkNote(rebound)}`, rebound === 'unchecked' ? 'note' : done.kind);
      await replaceCopy(summary, target.doc);
      drop(summary);
    } finally { busy = false; sync(); }
  }
  // What a recovered tab's link to its store project is, when the store could not be asked about it.
  const linkNote = (rebound) => (rebound === 'unchecked' ? ' · the project store cannot be reached right now: it stays linked to its project, and the store checks it when you save' : '');

  // ---- Ctrl+R / F5 restores: every noted tab, the active one first --------------------------------------------------------------
  // `items`: [{ doc, summary, saved }] whose documents already show the copy's name and wait for it (`doc.restoring`). A copy that
  // cannot come back by itself goes into the bar like any other, its tab becomes a plain Untitled one, and the status line says why.
  // Every tab has its own engine, so they are all restored at once, the shown one first.
  async function restoreTabs(items) {
    pendingRestores += items.length;
    setReload('waiting');
    const first = items.find((item) => item.doc === documents.active) ?? items[0];
    await Promise.all([first, ...items.filter((item) => item !== first)].map((item) => restoreOne(item)));
  }
  async function restoreOne({ doc, summary, saved, store: noted = null }) {
    if (!summary) { await restoreBound(doc, noted); return; }
    const binding = noted ?? recoveredBinding(summary).store;
    let done;
    // Nothing accepted in the tab since it was made for the reload: only then is it replaced.
    const startId = doc.restoringId ?? doc.editor.state.documentId;
    try { done = await load(summary, doc, { saved, guard: () => !doc.closed && doc.editor.state.documentId === startId }); } catch (cause) { done = { ok: false, why: cause?.message || String(cause) }; }
    doc.restoring = null;
    doc.restoringStore = null;
    // A bound tab's unsaved work is back from its copy: it is bound to its store project again when that is still there.
    let rebound = false;
    if (done.ok && binding && !doc.closed) { try { rebound = await storeSide()?.rebind(doc, binding); } catch { rebound = false; } }
    pendingRestores--;
    try {
      if (done.ok) {
        restoredCount++;
        if (doc === documents.active && (rebound || !binding)) notify(`Reloaded · "${projectUI.nameOf(doc)}" is back · ${done.details}${linkNote(rebound)}`, rebound === 'unchecked' ? 'note' : done.kind);
        await replaceCopy(summary, doc);
      } else if (done.refused) {
        // Work was started in the tab before its copy arrived: that work stays, as an Untitled document, and the copy is offered.
        restoreFailed = true;
        Object.assign(projectUI.host.record(doc), { name: DEFAULT_PROJECT_NAME, named: false, savedName: DEFAULT_PROJECT_NAME, savedId: null, store: null });
        offers = [summary, ...offers.filter((item) => item !== summary)]; index = 0;
        notify(`Reloaded, but "${summary.name}" did not come back by itself: its tab was changed before it arrived. What you did there is kept, and the copy is offered in the bar over the canvas.`, true);
      } else if (!done.closed) {
        restoreFailed = true;
        projectUI.forget(doc);
        if (!done.gone) { offers = [summary, ...offers.filter((item) => item !== summary)]; index = 0; }
        notify(`Reloaded, but "${summary.name}" did not come back by itself: ${done.why}.${done.gone ? '' : ' It is offered in the bar over the canvas.'}`, true);
      }
    } finally {
      if (!pendingRestores) {
        reloadState();
        if (!restoreFailed && !waitingRestores && restoredCount > 1) notify(`Reloaded · ${restoredCount} documents are back · "${projectUI.nameOf(documents.active)}" is shown`);
      }
      projectUI.documentChanged(doc);
      show();
    }
  }
  // A bound tab with nothing unsaved: its save comes back from the store (store-ui.js restoreFromStore).
  // A bound tab with nothing unsaved: its save comes back from the store (store-ui.js restoreFromStore). While the store cannot be
  // reached the tab keeps its name and its link, says it is not loaded yet, and loads by itself once the store answers.
  async function restoreBound(doc, binding) {
    let done;
    try { done = (await storeSide()?.restoreFromStore(doc, binding)) ?? { ok: false, why: 'the project store cannot be reached' }; } catch (cause) { done = { ok: false, why: cause?.message || String(cause) }; }
    pendingRestores--;
    if (done.waiting) {
      waitingRestores++;
      if (doc === documents.active || !pendingRestores) notify(`Reloaded, but "${binding?.name ?? 'a project'}" could not be loaded yet: ${String(done.why).replace(/\.$/, '')}. Its tab stays linked to the project and loads by itself when the store is back.`, true);
      reloadState();
      projectUI.documentChanged(doc);
      let later;
      try { later = await done.later; } catch (cause) { later = { ok: false, why: cause?.message || String(cause) }; }
      waitingRestores--;
      settleBound(doc, binding, later);
      return;
    }
    settleBound(doc, binding, done);
  }
  function settleBound(doc, binding, done) {
    doc.restoring = null;
    doc.restoringStore = null;
    try {
      if (done.ok) {
        restoredCount++;
        const shown = done.moved ?? doc;
        const failed = done.failed?.length ? ` · ${done.failed.length} ${done.failed.length === 1 ? 'step' : 'steps'} could not be rebuilt and ${done.failed.length === 1 ? 'is' : 'are'} marked in the timeline` : '';
        const moved = done.moved ? ' · its tab had been changed meanwhile, so it opened in a new tab and the changes stay in an Untitled one' : '';
        if (shown === documents.active || doc === documents.active) notify(`Reloaded · "${projectUI.nameOf(shown)}" is back · save ${binding.save} from the store${Number.isInteger(done.steps) ? ` · ${done.steps} ${done.steps === 1 ? 'step' : 'steps'}${keptWords(done)}` : ''}${done.deleted ? ' · its project was deleted, so it is unsaved work here' : ''}${moved}${failed}`, done.deleted || done.moved ? true : false);
      } else if (done.kept) {
        // Work started in the tab stays there; only its project did not arrive.
        notify(`"${binding?.name ?? 'a project'}" did not come back: ${String(done.why).replace(/\.$/, '')}. What you did in its tab is kept there.`, true);
      } else if (!done.closed) {
        restoreFailed = true;
        projectUI.forget(doc);
        notify(`Reloaded, but "${binding?.name ?? 'a project'}" did not come back: ${String(done.why).replace(/\.$/, '')}.`, true);
      }
    } finally {
      reloadState();
      projectUI.documentChanged(doc);
      show();
    }
  }
  // `#status[data-reload]` once no tab is on its way any more: 'store-waiting' while a tab waits for the store.
  function reloadState() {
    if (pendingRestores) return;
    setReload(restoreFailed ? 'offered' : waitingRestores ? 'store-waiting' : 'restored');
  }
  async function discard(list) {
    if (busy) return;
    busy = true; sync();
    try {
      for (const summary of list) {
        try { await store.delete(summary.id); } catch (cause) { notify(`Could not discard the recovery copy: ${storageProblem(cause)}`, true); return; }
        offers = offers.filter((item) => item !== summary);
      }
    } finally { busy = false; show(); }
  }
  recoverButton.addEventListener('click', () => { void recover(); });
  discardButton.addEventListener('click', () => { if (offers[index]) void discard([offers[index]]); });
  nextButton.addEventListener('click', () => { index = (index + 1) % Math.max(1, offers.length); show(); });
  discardAllButton.addEventListener('click', () => {
    if (offers.length && confirm(`Discard all ${offers.length} recovery copies? Their unsaved work cannot be brought back.`)) void discard(offers.slice());
  });

  // ---- Start: find copies no live page owns ---------------------------------------------------------------------------------
  async function liveLocks(summaries) {
    if (!locks?.query) return null;
    const held = new Set((await locks.query()).held?.map((lock) => lock.name) ?? []);
    // A page of this same tab can only be the one this reload replaced: give its locks a moment to be released (a duplicated
    // tab shares the tab id, and its page keeps holding them).
    await Promise.all(summaries.filter((summary) => summary.tab === tab && !ownRecord(summary.id, key) && held.has(lockName(summary.id))).map(async (summary) => {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(3000) : undefined;
      try { await locks.request(lockName(summary.id), { signal }, () => {}); held.delete(lockName(summary.id)); } catch { /* still held: a live page */ }
    }));
    return held;
  }
  async function start() {
    if (!store) return;
    let restores = [];
    try {
      const summaries = await store.list();
      let live = null;
      try { live = await liveLocks(summaries); } catch { live = null; }
      offers = orphanedRecords(summaries, { key, live });
      const plan = notedDocuments(note, { tab, offers });
      note = null;
      if (plan) {
        const noted = new Set(plan.docs.map((item) => item.summary).filter(Boolean));
        offers = offers.filter((summary) => !noted.has(summary));
        // The tabs come back at once, named, in their order; their documents follow one at a time.
        restores = documents.adopt(plan.docs.map((item) => (item.summary ? { name: item.summary.name, named: item.summary.named, restoring: item.summary, saved: item.saved, store: item.store ?? null }
          : item.store ? { name: item.store.name, named: true, restoring: { name: item.store.name, fromStore: true }, saved: true, store: item.store } : { empty: true })), plan.active);
      }
      index = 0;
      show();
      markStored();
    } catch (cause) { off(cause); }
    if (restores.length) void restoreTabs(restores);
  }
  const flushOnHide = () => { for (const entry of keepers.values()) if (entry.keeper.pending) void entry.keeper.flush(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushOnHide(); });
  window.addEventListener('pagehide', flushOnHide);
  // Before the "leave page?" question, so the newest step is written while the page is still alive.
  window.addEventListener('beforeunload', flushOnHide);

  // ---- Ctrl+R / F5: reload at once and bring every tab back --------------------------------------------------------------------
  // `outcome` for the plan: the copy is written now, and the keys wait for it (at most RELOAD_WRITE_TIMEOUT).
  async function writeForReload(entry) {
    if (!store || entry.keeper.off) return 'failed';
    let timer = null;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), RELOAD_WRITE_TIMEOUT); });
    const written = entry.keeper.flush({ force: true }).then((ok) => (ok ? (entry.keeper.stored ? 'written' : 'nothing') : 'failed'), () => 'failed');
    try { return await Promise.race([written, late]); } finally { clearTimeout(timer); }
  }
  async function reloadNow() {
    reloading = true;
    let text = null, skipQuestion = true;
    if (note) {
      // An earlier key reload's note that start() has not read yet (the store or the old page's locks are still being asked): it
      // is written again as it is, so pressing the keys twice still brings every tab back.
      text = JSON.stringify({ ...note, at: Date.now() });
    } else {
      const docs = documents.list;
      // A tab still waiting for its copy names that copy again (its own document is still empty). A bound tab with nothing unsaved
      // needs no copy: the note names its store project and save.
      const entries = await Promise.all(docs.map(async (doc) => {
        const entry = entryOf(doc);
        const carried = doc.restoring ? { id: doc.restoring.fromStore ? null : doc.restoring.id, savedAt: doc.restoring.savedAt, saved: Boolean(doc.restoringSaved), store: doc.restoringStore ?? null } : null;
        const binding = carried ? null : storeSide()?.bindingOf(doc) ?? null;
        const state = doc.editor.state;
        const unsaved = projectUI.dirtyFor(doc, state.documentId) || (doc === documents.active && state.draft?.type === 'sketch' && Boolean(openSketch()));
        const outcome = carried ? 'nothing' : binding && !unsaved ? 'bound' : await writeForReload(entry);
        return { outcome, ownId: entry.key, savedAt: entry.keeper.savedAt, saved: entry.savedCopy, carried, store: binding };
      }));
      const plan = documentsReloadPlan(entries, docs.indexOf(documents.active));
      skipQuestion = plan.skipQuestion;
      if (plan.note) text = documentsNote({ tab, docs: plan.note.docs, active: plan.note.active });
    }
    if (text) { try { sessionStorage?.setItem(RELOAD_NOTE_KEY, text); } catch { /* no note: the copies are offered in the bar instead */ } }
    // Skipping the question is safe only when everything unsaved is in a copy; otherwise the browser asks as for any reload, and
    // another press may try again if the user stays.
    if (skipQuestion) projectUI.leaveWithoutAsking();
    else reloading = false;
    reload();
  }
  // Capture on the window: the keys reach this before any field, panel, menu or dialog of the app can take them.
  window.addEventListener('keydown', (event) => {
    if (!isReloadKey(event)) return;
    event.preventDefault(); // the browser's own reload (and its question) must not run
    event.stopImmediatePropagation();
    if (event.repeat || reloading) return;
    void reloadNow();
  }, { capture: true });

  return {
    start,
    // Called on every change of a document (the shown one on every render): cheap comparisons only (the document is read when a
    // write runs, not here).
    observe(doc, state) {
      const entry = entryOf(doc);
      entry.lastId = state.documentId;
      const shown = doc === documents.active;
      observeNow(doc, shown && state.draft?.type === 'sketch' ? openSketch() : null);
      if (!shown) return;
      // Sketch edits do not pass through the editor; a slow tick notices them while a sketch is open.
      if (state.draft?.type === 'sketch' && ticker === null) ticker = setInterval(() => { const now = documents.active; if (now) observeNow(now, openSketch()); }, SKETCH_TICK);
      else if (state.draft?.type !== 'sketch' && ticker !== null) { clearInterval(ticker); ticker = null; }
      if (!banner.hidden) sync();
    },
    // A document was closed: its copy is deleted (its work was saved, or the user chose not to keep it) and its lock released.
    async release(doc) {
      const entry = keepers.get(doc);
      if (!entry) return;
      keepers.delete(doc);
      try { await entry.keeper.discard(); } finally { entry.release(); markStored(); }
    },
    get key() { return key; },
    get offers() { return offers.length; },
    // False when copies are off (storage refused or failed): Ctrl+R then reloads like the browser, asking first.
    get copiesOn() { return Boolean(store) && !anyOff(); },
  };
}
