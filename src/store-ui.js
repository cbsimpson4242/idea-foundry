// The app side of the project store (store-client.js; deploy/store.py is the service). When the page starts, the store is looked
// for (GET /api/store/status). A definite "no store here" ({"store": false}, or a server that knows nothing of /api/store/ at an
// address where no store was ever seen) leaves this module off: the File menu works with files exactly as before, and nothing
// waits for the answer except a Ctrl+S or Ctrl+O pressed before it came. When the store does not answer (it is restarting, a
// proxy in front cannot reach it, it is slower than the detection's timeout), or answers anything else at an address where a
// store has been seen before (remembered in this browser), the page is in store-expected mode: it keeps asking in the background,
// with growing pauses, says that the store is unreachable, keeps every tab's link to its project, and switches to full store
// behaviour the moment the store answers. With one, the store is every project's home, as Autodesk Fusion's cloud is:
//
// - Each document tab may be bound to a store project: `doc.project.store` is { id, save, savedAt, name }, the project and the
//   save the document was opened from or last saved as (project-ui.js keeps the rest of the record). "Unsaved" keeps its meaning:
//   the document differs from the state last saved.
// - Save (Ctrl+S) sends the document as a new save based on that save number; a newer save made elsewhere answers 409 and the
//   conflict dialog lets the user save theirs as the newest (every earlier save is kept), save it as a new project, open the newer
//   one in another tab, or cancel. A document that is not in the store yet asks its name and becomes a new project. Save As makes
//   a new project and binds the tab to it. Rename renames the project in the store. Files are import and export: Open from File and
//   Save a Copy to File keep the browser's pickers.
// - The change feed (long polling) tells an open bound document about a newer save, a rename or a deletion made elsewhere; the
//   Projects panel (store-panel.js) refreshes from it too. Polling stops while the page has been hidden for a while.
// - Unsaved work is also sent to the store as a draft (store-drafts.js decides when), so another computer can pick it up after a
//   crash here. A draft never delays a save: a save stops every draft upload first.
// - Every failure is said in plain words and loses nothing: the document stays unsaved, its recovery copy in this browser stays,
//   and File ▸ Save a Copy to File still works. A save that was stopped or timed out after it was sent may still have been kept:
//   the store is asked (the sha256 of what was sent against its saves) and the tab is linked to that save when it was.
// - Nothing that arrives after a wait replaces a document that changed meanwhile: every load into a tab checks, just before the
//   editor loads, that the tab is still the one it was when the action started.
// - Every question is asked in turn (dialog-queue.js), each naming the project it is about.
// - Long saves and opens show their progress in `#store-activity` with a Cancel button. Reading and writing bodies (parse,
//   validation, serialisation, gzip) runs in a worker (project-offload.js), so a project of tens of MB does not hold up the page.
import { DEFAULT_PROJECT_NAME, MAX_PROJECT_BYTES, cleanProjectName } from './project.js';
import { createProjectOffload } from './project-offload.js';
import { DETECT_TIMEOUT, newSessionId } from './store-client.js';
import { createDraftScheduler } from './store-drafts.js';
import { askInTurn } from './dialog-queue.js';
import { usesOf } from './part-model.js';
import { keptWords } from './evaluation-progress.js';
import { describeConflict, describeDraft, documentStatus, draftCopyName, draftToOffer, exactTime, formatBytes, readMachineName, relativeTime, storeBinding, storeFailure, writeMachineName, cleanMachineName } from './store-model.js';

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const HIDDEN_STOP = 60000; // the change feed stops after the page has been hidden this long, and resumes when it is shown
const POLL_PENDING = 3000; // the store's status is asked this often while a backup copy is pending or the store is unreachable
const POLL_SLOW = 15000; // ... this often while the backup folder itself cannot be reached (nothing is being copied)
const POLL_PANEL = 10000; // ... and this often while the Projects panel is open
const LIST_EVERY = 10000; // while other changes wait for the backup copy, the list (which says which project is copied) at most this often
const FEED_RETRY = [1000, 2000, 5000, 10000, 20000, 30000];
const DETECT_RETRY = [1000, 2000, 5000, 10000, 20000, 30000]; // asking an unreachable store again: growing pauses
export const SEEN_KEY = 'idea-foundry-store-seen'; // localStorage: a store has answered at this address
// A test may pause just before a downloaded project is loaded into its tab (window.__foundryStoreTest.beforeLoad).
const testPause = (stage, doc) => globalThis.__foundryStoreTest?.[stage]?.(doc);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const mb = (bytes) => formatBytes(bytes);

// `host` (project-ui.js): documents, record(doc), isDirty(doc, state?), loadInto(doc, project, apply, { guard }), targetTab(),
// dropTarget(t), askName({ title, action, note, doc, value }), paint(), notify(text, kind, doc), openWork(), saveCopy(doc), openFile(),
// storeChanged() (the store was found, or found to be absent: the File menu follows).
// `client`: store-client.js. `storage`: localStorage (the machine name). `container`: where the notice bar goes (the viewport).
export function createStoreUI({ host, client, storage = globalThis.localStorage, container = document.body, statusBar = null, now = () => Date.now(), offload = createProjectOffload() }) {
  let mode = 'detecting'; // 'detecting', 'none' (no store here), 'store' or 'expected' (a store should answer and has not yet)
  let available = false; // store behaviour is on: 'store' or 'expected'
  let status = null; // the store's last status answer
  let reachable = true;
  let detectedNow;
  const detected = new Promise((resolve) => { detectedNow = resolve; });
  const seen = () => { try { return storage?.getItem(SEEN_KEY) === '1'; } catch { return false; } };
  const remember = (value) => { try { if (value) storage?.setItem(SEEN_KEY, '1'); else storage?.removeItem(SEEN_KEY); } catch { /* storage blocked */ } };
  let machine = readMachineName(storage);
  let panel = null; // store-panel.js, once attached
  let savesInFlight = 0;
  // Linked parts (parts-ui.js) follow the change feed and this page's own saves; `extraFeed()` keeps the feed running while a
  // document links to store projects even when no tab is bound to one.
  const listeners = new Set();
  const tell = (event) => { for (const listener of listeners) { try { listener(event); } catch (error) { console.warn('Idea Foundry: a store listener failed', error); } } };
  let extraFeed = () => false;
  const per = new WeakMap(); // doc -> its store session state (below)
  const { documents } = host;
  const record = (doc) => host.record(doc);
  // A failure about `doc` (null: about no document, as an open that failed): it stays with that document (document-switching.js fileNotify), also
  // when another tab is shown by the time it is said. `flags.save`: a failed save, kept until a save of `doc` works.
  const fail = (text, doc, flags) => host.notify(text, true, doc, flags);
  const failedSave = (text, doc) => fail(text, doc, { save: true });
  // `doc` is saved (or holds the store's content now): its failed save goes, whichever tab is shown; `text` is said over its own tab.
  const savedNow = (doc, text, kind = false) => host.notify(doc === documents.active ? text : '', doc === documents.active ? kind : false, doc, { saved: true });

  function stateOf(doc) {
    let entry = per.get(doc);
    if (entry) return entry;
    entry = {
      scheduler: createDraftScheduler({ now }), timer: null, draft: null /* AbortController of the upload */, draftKey: null, stored: null /* { id, session } */, stoppedKey: undefined,
      deferred: [], newer: null /* { save, machine, savedAt } */, backup: null /* 'pending' | 'current' | 'off' */, failed: false, notice: null, opening: false, size: 0, adopted: null,
      // A save on its way ({ sha256, documentId }), and one that was stopped or timed out after it was sent and may have been kept
      // ({ id (null: a new project), base, sha256, documentId, name, startedAt }) until the store says.
      sending: null, doubt: null,
      // A save the store could not confirm ('uncertain': its restart keeps it): { id, sha256, documentId }, so a later conflict
      // with it is known to be this tab's own save.
      uncertain: null,
      // A tab back from a reload whose save could not be fetched yet: { binding, startId, resolve }.
      waiting: null,
    };
    per.set(doc, entry);
    return entry;
  }
  const sessionOf = (doc) => { const p = record(doc); p.session ??= newSessionId(); return p.session; };
  const bound = (doc) => record(doc).store ?? null;
  const ownSessions = () => new Set(documents.list.map((doc) => record(doc).session).filter(Boolean));
  const findBound = (id) => {
    const docs = documents.list.filter((doc) => !doc.closed && bound(doc)?.id === id);
    return docs.find((doc) => !host.isDirty(doc)) ?? docs[0] ?? null;
  };

  // ---- Small UI pieces: the activity line, the notice bar, dialogs ---------------------------------------------------------
  const activityBox = document.createElement('span');
  activityBox.id = 'store-activity';
  activityBox.hidden = true;
  activityBox.innerHTML = '<progress max="1"></progress><span class="store-activity-text"></span><button type="button" class="status-action" id="store-activity-cancel">Cancel</button>';
  const activityText = activityBox.querySelector('.store-activity-text');
  const activityBar = activityBox.querySelector('progress');
  const activityCancel = activityBox.querySelector('button');
  (statusBar?.parentElement ?? document.body).insertBefore(activityBox, statusBar?.nextSibling ?? null);
  const activities = [];
  function showActivity() {
    const top = activities.at(-1);
    activityBox.hidden = !top;
    if (!top) return;
    activityText.textContent = top.text;
    if (top.fraction === null) activityBar.removeAttribute('value'); else activityBar.value = top.fraction;
    activityCancel.hidden = !top.cancel;
    activityBox.dataset.kind = top.kind;
  }
  activityCancel.addEventListener('click', () => { activities.at(-1)?.cancel?.(); });
  function startActivity(kind, text, cancel = null) {
    const item = { kind, text, fraction: null, cancel };
    activities.push(item);
    showActivity();
    return {
      update(next, fraction = null) { item.text = next; item.fraction = fraction; showActivity(); },
      done() { const at = activities.indexOf(item); if (at >= 0) activities.splice(at, 1); showActivity(); },
    };
  }
  const progressText = (label, step) => {
    if (step.phase === 'compress') return [`${label} · preparing ${Math.round((step.done / Math.max(1, step.total)) * 100)}%`, step.total ? step.done / step.total : null];
    if (step.phase === 'upload') return [`${label} · sending ${mb(step.total)}…`, null];
    if (step.phase === 'download') return [`${label} · ${mb(step.done)}${step.total ? ` of ${mb(step.total)}` : ''}`, step.total ? Math.min(1, step.done / step.total) : null];
    return [label, null];
  };

  const notice = document.createElement('div');
  notice.id = 'store-notice';
  notice.hidden = true;
  notice.setAttribute('role', 'status');
  container.append(notice);
  // The notice of the shown document: { kind, text, actions: [{ label, run, primary }] }.
  function showNotice() {
    const doc = documents.active;
    const item = doc ? stateOf(doc).notice : null;
    notice.hidden = !item || !available;
    if (notice.hidden) { notice.replaceChildren(); delete notice.dataset.kind; return; }
    if (notice.dataset.for === `${doc.id}:${item.kind}:${item.text}`) return;
    notice.dataset.for = `${doc.id}:${item.kind}:${item.text}`;
    notice.dataset.kind = item.kind;
    const text = document.createElement('span');
    text.className = 'store-notice-text';
    text.textContent = item.text;
    const buttons = item.actions.map((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.dataset.action = action.id;
      if (action.primary) button.classList.add('primary');
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => { void action.run(); });
      return button;
    });
    notice.replaceChildren(text, ...buttons);
  }
  function setNotice(doc, item) { stateOf(doc).notice = item; notice.dataset.for = ''; showNotice(); host.paint(); }

  function makeDialog(id) {
    const dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.className = 'store-dialog';
    dialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
    document.body.append(dialog);
    return dialog;
  }
  // A dialog of choices, asked in turn: resolves the chosen value, or `cancel` for Esc (and without being shown when `valid()` is
  // false by its turn: its tab was closed). `choices`: [{ value, label, note, primary }]. `focus`: the choice focused first (Enter
  // presses the focused button).
  function choose(dialog, { title, text, note = '', choices, cancel = 'cancel', focus = null, valid = () => true }) {
    return askInTurn(() => showChoices(dialog, { title, text, note, choices, cancel, focus }), { valid, cancelled: cancel });
  }
  function showChoices(dialog, { title, text, note, choices, cancel, focus }) {
    dialog.innerHTML = `<form method="dialog"><h2>${escapeHtml(title)}</h2><p class="store-dialog-text">${escapeHtml(text)}</p>${note ? `<p class="muted">${escapeHtml(note)}</p>` : ''}`
      + `<div class="store-choices">${choices.map((choice) => `<button type="submit" value="${choice.value}" data-choice="${choice.value}"${choice.primary ? ' class="primary"' : ''}><span>${escapeHtml(choice.label)}</span>${choice.note ? `<small>${escapeHtml(choice.note)}</small>` : ''}</button>`).join('')}</div></form>`;
    const before = document.activeElement;
    return new Promise((resolve) => {
      const done = () => { dialog.removeEventListener('close', done); resolve(choices.some((choice) => choice.value === dialog.returnValue) ? dialog.returnValue : cancel); if (before?.isConnected && !document.querySelector('dialog[open]')) before.focus?.(); };
      dialog.addEventListener('close', done);
      dialog.returnValue = '';
      dialog.showModal();
      dialog.querySelector(`[data-choice="${focus ?? choices.find((choice) => choice.primary)?.value ?? choices[0].value}"]`)?.focus();
    });
  }
  const conflictDialog = makeDialog('store-conflict-dialog');
  const draftDialog = makeDialog('store-draft-dialog');
  const confirmDialog = makeDialog('store-confirm-dialog');
  const unreachableDialog = makeDialog('store-unreachable-dialog');
  // `destructive`: the action cannot be undone. Cancel then has the focus (Enter cancels) and the action is not the default.
  const confirm = (title, text, action, { note = '', destructive = false } = {}) => choose(confirmDialog, {
    title, text, note, choices: [{ value: 'ok', label: action, primary: !destructive }, { value: 'cancel', label: 'Cancel', primary: destructive }], focus: destructive ? 'cancel' : 'ok',
  }).then((value) => value === 'ok');

  // This computer's name, asked once before the first save to the store (and editable in the Projects panel).
  const machineDialog = makeDialog('machine-dialog');
  machineDialog.innerHTML = '<form method="dialog"><h2>Name this computer</h2><p>Every save in the store says which computer made it, so you can tell your PCs apart in the list of saves. You can change it later in the Projects panel.</p>'
    + '<label>Computer name<input id="machine-dialog-name" type="text" maxlength="100" autocomplete="off" spellcheck="false" placeholder="Workshop PC"></label>'
    + '<footer><button type="submit" value="ok" class="primary" id="machine-dialog-ok">Continue</button><button type="button" id="machine-dialog-cancel">Cancel</button></footer></form>';
  const machineField = machineDialog.querySelector('#machine-dialog-name');
  machineDialog.querySelector('#machine-dialog-cancel').addEventListener('click', () => machineDialog.close('cancel'));
  function askMachine({ title = 'Name this computer', action = 'Continue' } = {}) {
    return askInTurn(() => showMachine({ title, action }));
  }
  function showMachine({ title, action }) {
    machineDialog.querySelector('h2').textContent = title;
    machineDialog.querySelector('#machine-dialog-ok').textContent = action;
    machineField.value = machine;
    return new Promise((resolve) => {
      const done = () => {
        machineDialog.removeEventListener('close', done);
        const value = machineDialog.returnValue === 'ok' ? cleanMachineName(machineField.value) : null;
        resolve(value || null);
      };
      machineDialog.addEventListener('close', done);
      machineDialog.returnValue = '';
      machineDialog.showModal();
      machineField.focus();
      machineField.select();
    });
  }
  async function ensureMachine() {
    if (machine) return machine;
    const typed = await askMachine();
    if (!typed) return null;
    setMachine(typed);
    return machine;
  }
  function setMachine(name) {
    machine = cleanMachineName(name);
    writeMachineName(storage, machine);
    panel?.render();
  }

  // ---- Reachability and the backup copy ----------------------------------------------------------------------------------------
  let pollTimer = null;
  let unreachableTries = 0;
  const retryPause = () => DETECT_RETRY[Math.min(unreachableTries++, DETECT_RETRY.length - 1)];
  function setReachable(value) {
    if (reachable === value) return;
    reachable = value;
    if (value) {
      unreachableTries = 0;
      // "Store unreachable" was about the store, not about a document: it is answered now.
      for (const doc of documents.list) stateOf(doc).failed = false;
    }
    host.paint();
    panel?.render();
    if (!value) pollSoon(retryPause());
    else void storeIsBack();
    tell({ kind: 'reachable', reachable: value });
  }
  // A failed request says whether the store itself could not be reached.
  const noteFailure = (error) => { if (unreachableKind(error)) setReachable(false); };
  function noteSuccess() {
    // Any answer of the store's own ends store-expected mode.
    if (mode === 'expected') { mode = 'store'; remember(true); markMode(); pollSoon(0); }
    setReachable(true);
  }
  // The store answered again: what waited for it goes on (tabs back from a reload that could not be loaded, saves in doubt, the
  // change feed).
  async function storeIsBack() {
    follow();
    for (const doc of documents.list) {
      if (doc.closed) continue;
      const entry = stateOf(doc);
      if (entry.waiting) void loadWaiting(doc);
      if (entry.doubt) void settleDoubt(doc);
    }
  }
  // Store behaviour on or off, and the File menu with it.
  function markMode() {
    document.documentElement.dataset.store = mode === 'store' ? 'on' : mode === 'expected' ? 'expected' : 'off';
    tell({ kind: 'mode', mode });
    host.storeChanged?.();
    host.paint();
  }
  // Ctrl+S, Ctrl+O while the store is not answering: it is asked once more (briefly) before the user is told.
  async function ensureReachable() {
    if (reachable) return true;
    const answer = await client.probe({ seen: true, ms: 3000 });
    if (answer.state === 'store') { found(answer.status); return true; }
    noteFailure(answer.error);
    return false;
  }
  const waitingBackup = (doc) => stateOf(doc).backup === 'pending' || stateOf(doc).backup === 'failing';
  const wantsPolling = () => !reachable || panel?.open || documents.list.some(waitingBackup);
  function pollSoon(ms) {
    if (!available) return;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => { pollTimer = null; void pollStatus(); }, ms);
  }
  let listedAt = -Infinity;
  async function pollStatus() {
    // A page hidden for a while asks nothing; it asks again when it is shown.
    if (hiddenSince !== null && now() - hiddenSince > HIDDEN_STOP) return;
    // Store-expected mode: the same question as at the start, so a server that turns out to have no store is let go.
    if (mode === 'expected') {
      const answer = await client.probe({ seen: seen() });
      if (answer.state === 'store') found(answer.status);
      else if (answer.state === 'none') { none(); return; } else { noteFailure(answer.error); pollSoon(retryPause()); return; }
    }
    try {
      status = await client.status();
      noteSuccess();
      const pending = documents.list.filter((doc) => waitingBackup(doc) && bound(doc));
      const mirror = status.mirror ?? {};
      // Every save this page waits for was journalled before its answer came: nothing waiting means all of them are copied. A copy
      // thread in trouble ('error') is "not working", not merely pending.
      for (const doc of pending) stateOf(doc).backup = mirror.state === 'error' ? 'failing' : 'pending';
      if (mirror.state === 'off') for (const doc of pending) stateOf(doc).backup = 'off';
      else if (mirror.state === 'ok' && !mirror.pending) for (const doc of pending) stateOf(doc).backup = 'current';
      else if (pending.length && mirror.state === 'pending' && now() - listedAt >= LIST_EVERY) {
        listedAt = now();
        const list = await client.list();
        for (const doc of pending) {
          const item = list.find((project) => project.id === bound(doc)?.id);
          if (item?.mirrored && item.save >= bound(doc).save) stateOf(doc).backup = 'current';
        }
      }
      panel?.statusChanged(status);
      host.paint();
    } catch (error) { noteFailure(error); }
    const waiting = documents.list.some(waitingBackup);
    if (wantsPolling()) pollSoon(!reachable ? retryPause() : waiting ? (status?.mirror?.state === 'unreachable' ? POLL_SLOW : POLL_PENDING) : POLL_PANEL);
  }
  const backupAfterSave = () => (status?.mirror?.state === 'off' ? 'off' : status?.mirror?.state === 'error' ? 'failing' : 'pending');

  // ---- The change feed -----------------------------------------------------------------------------------------------------------
  let cursor = '';
  let feed = null; // { controller } while a poll runs
  let feedFailures = 0;
  let hiddenSince = null;
  const wantsFeed = () => available && (panel?.open || documents.list.some((doc) => bound(doc)) || extraFeed()) && !(hiddenSince !== null && now() - hiddenSince > HIDDEN_STOP);
  function follow() {
    if (feed || !wantsFeed()) return;
    const controller = new AbortController();
    feed = { controller };
    void (async () => {
      try {
        while (wantsFeed() && !controller.signal.aborted) {
          try {
            const answer = await client.changes(cursor, { wait: cursor ? 25 : 0, signal: controller.signal });
            feedFailures = 0;
            noteSuccess();
            const first = !cursor;
            // The cursor moves on only once the list has been compared again: a re-sync that fails is asked again (the old cursor
            // answers reset again), so a change made while the store was away is never skipped.
            if (answer.reset && !first && !await resync()) throw Object.assign(new Error('the list of projects could not be read again'), { kind: 'resync' });
            cursor = answer.cursor;
            for (const change of answer.changes) handleChange(change);
            // Too many long polls are waiting at the store: ask again after the time it gives.
            if (Number(answer.retryAfter) > 0) await pause(Math.min(60, Number(answer.retryAfter)) * 1000, controller.signal);
          } catch (error) {
            if (controller.signal.aborted) break;
            noteFailure(error);
            await pause(FEED_RETRY[Math.min(feedFailures++, FEED_RETRY.length - 1)], controller.signal);
          }
        }
      } finally { if (feed?.controller === controller) feed = null; }
    })();
  }
  function pause(ms, signal) {
    return new Promise((resolve) => { const timer = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); });
  }
  function stopFeed() { feed?.controller.abort(); feed = null; }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = now();
      setTimeout(() => { if (hiddenSince !== null && now() - hiddenSince >= HIDDEN_STOP) stopFeed(); }, HIDDEN_STOP + 50);
    } else { hiddenSince = null; follow(); if (wantsPolling()) pollSoon(0); }
  });
  window.addEventListener('focus', () => { const wasHidden = hiddenSince !== null; hiddenSince = null; follow(); if (wasHidden && wantsPolling()) pollSoon(0); });
  // The cursor is from an earlier run of the store or too old: compare every bound document with the list instead. Resolves false
  // when the list could not be read.
  async function resync() {
    let list = [];
    try { list = await client.list(); } catch (error) { noteFailure(error); return false; }
    panel?.refresh();
    for (const doc of documents.list) {
      const binding = bound(doc);
      if (!binding) continue;
      const item = list.find((project) => project.id === binding.id);
      if (!item) handleChange({ id: binding.id, kind: 'deleted' });
      else {
        if (item.name !== binding.name) handleChange({ id: binding.id, kind: 'renamed', name: item.name });
        if (item.save > binding.save) handleChange({ id: binding.id, kind: 'saved', save: item.save, name: item.name });
      }
    }
    return true;
  }
  function handleChange(change) {
    panel?.changed(change);
    tell({ kind: 'change', change });
    for (const doc of documents.list) {
      if (doc.closed || bound(doc)?.id !== change.id) continue;
      const entry = stateOf(doc);
      // A save of this document is on its way: its own save must not be taken for someone else's. Looked at again afterwards.
      if (record(doc).saving || entry.opening || entry.waiting) { entry.deferred.push(change); continue; }
      applyChange(doc, change);
    }
  }
  function applyDeferred(doc) {
    const entry = stateOf(doc);
    for (const change of entry.deferred.splice(0)) if (bound(doc)?.id === change.id) applyChange(doc, change);
  }
  function applyChange(doc, change) {
    const p = record(doc);
    const binding = p.store;
    if (!binding) return;
    if ((change.kind === 'renamed' || change.kind === 'saved') && change.name && change.name !== binding.name) {
      binding.name = change.name;
      p.name = change.name;
      p.savedName = change.name;
      host.paint();
      if (change.kind === 'renamed' && doc === documents.active) host.notify(`This project was renamed to "${change.name}" in the store`);
    }
    if (change.kind === 'saved' && change.save > binding.save) void newerSave(doc, change.save);
    if (change.kind === 'deleted') {
      p.store = null;
      p.savedId = null; // it is unsaved work now: nothing in the store holds it as a live project
      const entry = stateOf(doc);
      entry.newer = null;
      entry.backup = null;
      setNotice(doc, {
        kind: 'deleted', text: `"${p.name}" was deleted from the store (it is in Deleted Projects). This tab keeps it as unsaved work: save it to put it in the store as a new project.`,
        actions: [{ id: 'dismiss', label: 'Dismiss', run: () => setNotice(doc, null) }],
      });
      host.notify('', false, doc); // the store bar above says it, once (docs/MESSAGES.md); only this source's own message about it goes
      host.paint();
    }
  }
  async function newerSave(doc, save) {
    const entry = stateOf(doc);
    entry.newer = { save, machine: '', savedAt: null };
    host.paint();
    try {
      const { saves } = await client.saves(bound(doc).id);
      const latest = saves.at(-1);
      if (latest && entry.newer?.save === save) entry.newer = { save: latest.save, machine: latest.machine, savedAt: latest.savedAt };
    } catch (error) { noteFailure(error); }
    if (!bound(doc) || !entry.newer || entry.newer.save <= bound(doc).save) return;
    showNewer(doc);
  }
  function showNewer(doc) {
    const entry = stateOf(doc);
    const { save, machine: who, savedAt } = entry.newer;
    const p = record(doc);
    const dirty = host.isDirty(doc);
    const from = `${who ? ` on ${who}` : ''}${savedAt ? ` ${relativeTime(savedAt, now())}` : ''}`;
    setNotice(doc, {
      kind: 'newer', text: `A newer save of "${p.name}" was made${from} (save ${save}; this tab has save ${p.store.save}).${dirty ? ' Your changes here are not saved.' : ''}`,
      actions: [
        dirty ? { id: 'open-newer', label: 'Open the newer save in a new tab', primary: true, run: () => openNewer(doc, { elsewhere: true }) }
          : { id: 'open-newer', label: 'Open the newer save', primary: true, run: () => openNewer(doc, { elsewhere: false }) },
        { id: 'dismiss', label: 'Dismiss', run: () => setNotice(doc, null) },
      ],
    });
  }
  async function openNewer(doc, { elsewhere }) {
    const binding = bound(doc);
    if (!binding) return;
    // In place only while this tab still has nothing unsaved; otherwise the newer save gets a tab of its own.
    if (!elsewhere && !host.isDirty(doc) && !record(doc).saving) {
      setNotice(doc, null);
      const documentId = doc.editor.state.documentId;
      const opened = await downloadInto(doc, { id: binding.id, name: binding.name, label: `"${binding.name}"`, guard: () => !doc.closed && doc.editor.state.documentId === documentId && !host.isDirty(doc) && bound(doc) === binding && !record(doc).saving });
      if (opened === true) { stateOf(doc).newer = null; host.paint(); return; }
      if (opened !== 'refused') return;
      host.notify('This tab changed while the newer save was on its way: it opens in a new tab instead');
    }
    setNotice(doc, null);
    await openProject({ id: binding.id, name: binding.name }, { newTab: true, skipOffer: true });
  }

  // ---- Saving -----------------------------------------------------------------------------------------------------------------
  // The document as it is now. Editor states are immutable, so holding the state is a snapshot; it is validated and written when
  // it is sent (`body`), in the worker.
  const snapshot = (doc) => ({ state: doc.editor.state, documentId: doc.editor.state.documentId });
  // { blob (gzip), bytes, sha256, steps } of the snapshot under `name`, or throws (a document that would not reopen is never sent).
  // `signal` stops it at once (an AbortError).
  const body = (snap, name, { urgent = true, signal = null, size = 0 } = {}) => offload.prepare(snap.state, name, { urgent, signal, size });
  // Only a store that cannot be reached makes the status line say so; any other failure is said by the message alone.
  const unreachableKind = (error) => error?.kind === 'unreachable' || error?.kind === 'timeout' || error?.kind === 'improper';
  // Stopped or timed out after the request had started: the store may have kept the save.
  const doubtful = (error) => (error?.kind === 'aborted' || error?.kind === 'timeout') && error.sent === true;
  const stoppedError = () => Object.assign(new Error('Stopped.'), { kind: 'aborted' });
  const preparing = (error) => (error?.name === 'AbortError' ? stoppedError() : error);
  // Every draft upload is stopped while a save runs, so it has the network to itself.
  function pauseDrafts() {
    savesInFlight++;
    for (const doc of documents.list) {
      const entry = stateOf(doc);
      entry.scheduler.setSaving(true);
      if (entry.draft) { entry.draft.abort(); entry.stoppedKey = entry.draftKey; }
    }
  }
  function resumeDrafts() {
    savesInFlight = Math.max(0, savesInFlight - 1);
    if (savesInFlight) return;
    for (const doc of documents.list) { stateOf(doc).scheduler.setSaving(false); scheduleDraft(doc); }
  }
  // After a save of `doc`: the store removed this session's draft under the keys in `cleared` (the project saved, or the
  // never-saved drafts for a new project). A draft this tab kept under another key (the project it was bound to before a Save As)
  // and one that was stopped half-way by the save (it may still have landed) are removed here.
  async function dropStaleDraft(doc, cleared) {
    const entry = stateOf(doc);
    const session = record(doc).session;
    const keys = new Set();
    if (entry.stored && !cleared.includes(entry.stored.id)) keys.add(entry.stored.id);
    if (entry.stoppedKey !== undefined) keys.add(entry.stoppedKey);
    entry.stored = null;
    entry.stoppedKey = undefined;
    if (session) for (const key of keys) await client.deleteDraft(key, session).catch(() => {});
  }
  // The work adopted from another computer's draft is in a save now: that draft is not offered again.
  async function dropAdopted(doc) {
    const entry = stateOf(doc);
    if (!entry.adopted) return;
    const { id, session } = entry.adopted;
    entry.adopted = null;
    await client.deleteDraft(id, session).catch(() => {});
  }

  // Ctrl+S / File ▸ Save, and Save As (`as`). Resolves true when the document is saved.
  async function save(doc, { as = false } = {}) {
    const p = record(doc);
    if (p.saving) { host.notify(`"${p.name}" is being saved already`); return false; }
    if (stateOf(doc).waiting) { fail(`"${p.name}" is not loaded yet: the project store cannot be reached. It loads by itself when the store is back.`, doc); return false; }
    // Store-expected mode, or a store that stopped answering: said plainly, with the way to keep the work now.
    if (!reachable && !await ensureReachable()) return cannotSave(doc);
    if (!as && p.store && !host.isDirty(doc) && !stateOf(doc).doubt) { savedNow(doc, `"${p.name}" is saved · save ${p.store.save}`); return true; }
    const snap = snapshot(doc);
    if (!as && p.store) return saveBound(doc, snap, { base: p.store.save });
    const suggested = as ? p.name : (p.named || p.name !== DEFAULT_PROJECT_NAME ? p.name : '');
    const typed = await host.askName({
      title: as ? `Save "${p.name}" as a new project` : `Save "${p.name}" to the project store`, action: 'Save', doc, value: suggested,
      note: as ? `A new project in the store; "${p.name}"${p.store ? ' stays as it was last saved' : ' is not changed'}. This tab then works on the new project.`
        : 'The project goes into the project store, where every computer that opens the app finds it. Every save is kept.',
    });
    if (typed === null || doc.closed) { host.notify('Save cancelled.'); return false; }
    return createFrom(doc, snap, typed, { as });
  }
  // The store cannot be reached: nothing is sent, and the work is kept in this browser. The dialog is the one place that says so
  // (it offers a choice: a copy to a file now, or not), not the canvas notice as well (docs/MESSAGES.md); the save state line
  // keeps saying "Store unreachable" after it is answered.
  async function cannotSave(doc) {
    const p = record(doc);
    const choice = await choose(unreachableDialog, {
      title: `"${p.name}" cannot be saved to the store right now`,
      text: 'The project store cannot be reached. Your work is kept in this browser (in its recovery copy) and stays unsaved; save again once the store is back. To keep a copy on this computer now, save a copy to a file.',
      choices: [{ value: 'copy', label: 'Save a Copy to File…', note: 'The project itself stays unsaved.', primary: true }, { value: 'cancel', label: 'Cancel' }],
      valid: () => !doc.closed,
    });
    if (choice === 'copy' && !doc.closed) await host.saveCopy(doc);
    return false;
  }

  // A save that was stopped or timed out after it was sent: the store is asked whether it has it. `doubt`: entry.doubt.
  // Resolves the save ({ id, save, savedAt, name }) when the store has it, null when it has not; throws when the store cannot say.
  async function findDoubt(doubt) {
    if (doubt.id) {
      const { saves } = await client.saves(doubt.id);
      const found = saves.filter((entry) => entry.save > (Number(doubt.base) || 0) && entry.sha256 === doubt.sha256).at(-1);
      return found ? { id: doubt.id, save: found.save, savedAt: found.savedAt, name: null } : null;
    }
    // A new project: one this computer made since the save started whose first save is what was sent.
    const list = await client.list();
    const since = (doubt.startedAt || 0) - 10 * 60000;
    for (const item of list.filter((project) => (!project.machine || project.machine === machine) && Date.parse(project.savedAt) >= since)) {
      const { saves } = await client.saves(item.id);
      if (saves[0]?.sha256 === doubt.sha256) return { id: item.id, save: saves[0].save, savedAt: saves[0].savedAt, name: item.name };
    }
    return null;
  }
  // `found` (findDoubt) is this tab's own save: the tab is linked to it, and is saved when it still holds what was sent.
  function adoptOwnSave(doc, found, doubt) {
    const p = record(doc);
    const entry = stateOf(doc);
    if (doubt.id) {
      if (p.store?.id !== doubt.id) return false;
      if (found.save > p.store.save) { p.store.save = found.save; p.store.savedAt = found.savedAt; }
    } else {
      if (p.store) return false;
      p.store = { id: found.id, save: found.save, savedAt: found.savedAt, name: found.name };
      p.name = found.name; p.named = true; p.handle = null;
    }
    // The save is recorded against what was sent: changes made since stay unsaved.
    if (doubt.documentId) { p.savedId = doubt.documentId; if (!doubt.id || p.name === doubt.name) p.savedName = p.name; }
    entry.unconfirmed = false;
    entry.backup = backupAfterSave();
    entry.scheduler.savedAs(null);
    observe(doc);
    follow();
    host.paint();
    return true;
  }
  async function settleDoubt(doc) {
    const entry = stateOf(doc);
    const doubt = entry.doubt;
    if (!doubt || doubt.checking || doc.closed) return;
    doubt.checking = true;
    try {
      const found = await findDoubt(doubt);
      noteSuccess();
      if (entry.doubt !== doubt || doc.closed) return;
      entry.doubt = null;
      const p = record(doc);
      if (found && adoptOwnSave(doc, found, doubt)) {
        savedNow(doc, `The save of "${p.name}" had reached the store · save ${found.save}${host.isDirty(doc) ? ' · changes made since are not saved yet' : ''}`);
      } else failedSave(`The save of "${doubt.name}" did not reach the store · your changes are not saved yet; save again`, doc);
    } catch (error) {
      noteFailure(error); // still in doubt: asked again when the store answers
    } finally { doubt.checking = false; host.paint(); }
  }
  // A save that went wrong after it was sent: kept in doubt and checked.
  function doubtSave(doc, { id, base, written, snap, name, startedAt, error }) {
    stateOf(doc).doubt = { id, base, sha256: written.sha256, documentId: snap.documentId, name, startedAt };
    fail(`The save of "${name}" ${error.kind === 'timeout' ? 'timed out' : 'was stopped'} after it was sent: it may not have been saved. The store is being asked; your changes are kept in this browser.`, doc, { save: true });
    void settleDoubt(doc);
  }

  // A new store project from the document (Save of an unsaved document, Save As, "save mine as a new project"). The tab is bound to it.
  async function createFrom(doc, snap, name, { as = false, note = '' } = {}) {
    const p = record(doc);
    if (!await ensureMachine()) { host.notify('Save cancelled.'); return false; }
    if (doc.closed) return false;
    const previous = p.store;
    const entry = stateOf(doc);
    const controller = new AbortController();
    const label = `Saving "${name}" to the store`;
    const activity = startActivity('save', `${label}…`, () => controller.abort());
    const startedAt = Date.now();
    p.saving = true;
    entry.failed = false;
    pauseDrafts();
    host.paint();
    let made, written;
    try {
      activity.update(`${label} · preparing…`);
      try { written = await body(snap, name, { signal: controller.signal, size: entry.size }); } catch (cause) { throw preparing(cause); }
      snap.steps = written.steps;
      entry.sending = { sha256: written.sha256, documentId: snap.documentId };
      made = await client.create({ body: written.blob, encoded: true, name, machine, note, session: sessionOf(doc), uses: usesOf(snap.state.features), signal: controller.signal, onProgress: (step) => activity.update(...progressText(label, step)) });
      noteSuccess();
    } catch (error) {
      noteFailure(error);
      if (!doc.closed) {
        if (doubtful(error) && written) doubtSave(doc, { id: null, base: 0, written, snap, name, startedAt, error });
        else {
          entry.failed = unreachableKind(error);
          entry.unconfirmed = unconfirmedKind(error);
          if (error.kind === 'aborted') host.notify(`Save of "${name}" stopped · nothing was saved; your changes are kept in this browser`); // asked for: information, as Save as Part says it
          else failedSave(savedNothing(name, error), doc);
        }
      }
      return false;
    } finally { p.saving = false; entry.sending = null; activity.done(); resumeDrafts(); host.paint(); applyDeferred(doc); }
    if (doc.closed) return true;
    p.store = { id: made.id, save: made.save, savedAt: made.savedAt, name: made.name };
    entry.unconfirmed = false; entry.doubt = null;
    p.name = made.name; p.named = true; p.handle = null; p.savedId = snap.documentId; p.savedName = made.name;
    entry.size = written.bytes; entry.newer = null; entry.backup = backupAfterSave(); entry.notice = null;
    entry.scheduler.savedAs(null, { size: written.bytes });
    // The draft this tab kept for the project it was bound to before (Save As) is not unsaved work of that project any more.
    await dropStaleDraft(doc, [null, made.id]);
    await dropAdopted(doc);
    showNotice();
    observe(doc);
    savedNow(doc, `Saved "${made.name}" to the store · save 1 · ${plural(snap.steps, 'step', 'steps')}${as && previous ? ` · "${previous.name}" is unchanged` : ''}${openNote(doc)}`, openWork(doc) ? 'note' : false);
    pollSoon(1500);
    follow();
    tell({ kind: 'saved', doc, id: made.id, save: made.save, name: made.name, documentId: snap.documentId, created: true });
    return true;
  }
  const openWork = (doc) => (doc === documents.active ? host.openWork() : null);
  const openNote = (doc) => { const open = openWork(doc); return open ? ` · the open ${open === 'sketch' ? 'sketch is' : 'command is'} not saved until you finish it` : ''; };
  const savedNothing = (name, error) => (error?.kind === 'uncertain'
    ? `The store could not confirm the save of "${name}": it may or may not have been kept, and the store holds the project until its service is restarted. Your changes stay unsaved here, with the recovery copy in this browser; use File ▸ Save a Copy to File to keep them now.`
    : error?.kind === 'held' ? `Could not save "${name}": ${storeFailure(error)}. Your changes stay unsaved here, with the recovery copy in this browser; use File ▸ Save a Copy to File to keep them now.`
      : `Could not save "${name}": ${storeFailure(error)}. Nothing was saved; your changes are kept in this browser. Try again, or use File ▸ Save a Copy to File.`);
  const unconfirmedKind = (error) => error?.kind === 'uncertain' || error?.kind === 'held';

  // A new save of a bound document. `base`: the save it was edited from, or 'force' (save as the newest, keeping every earlier save).
  async function saveBound(doc, snap, { base, note = '' }) {
    const p = record(doc);
    if (!await ensureMachine()) { host.notify('Save cancelled.'); return false; }
    if (doc.closed || !p.store) return false;
    const binding = p.store;
    const name = p.name;
    const entry = stateOf(doc);
    const controller = new AbortController();
    const label = `Saving "${name}" to the store`;
    const activity = startActivity('save', `${label}…`, () => controller.abort());
    const startedAt = Date.now();
    p.saving = true;
    entry.failed = false;
    pauseDrafts();
    host.paint();
    let result, written;
    try {
      activity.update(`${label} · preparing…`);
      // Cancel works at once, also while the body is being prepared.
      try { written = await body(snap, name, { signal: controller.signal, size: entry.size }); } catch (cause) { throw preparing(cause); }
      snap.steps = written.steps;
      entry.size = written.bytes;
      entry.sending = { sha256: written.sha256, documentId: snap.documentId };
      result = await client.save(binding.id, { body: written.blob, encoded: true, base, machine, note, session: sessionOf(doc), uses: usesOf(snap.state.features), signal: controller.signal, onProgress: (step) => activity.update(...progressText(label, step)) });
      noteSuccess();
    } catch (error) {
      noteFailure(error);
      if (!doc.closed) {
        if (error.kind === 'deleted' || error.kind === 'gone') {
          // The store says the project went while this tab had it open: keep the work, unbound, and say how to keep it.
          if (p.store === binding) { p.store = null; p.savedId = null; entry.doubt = null; }
          fail(`Could not save "${name}": ${storeFailure(error)}. Your changes are kept in this tab; save again to put them in the store as a new project.`, doc, { save: true });
        } else if (doubtful(error) && written) doubtSave(doc, { id: binding.id, base: base === 'force' ? binding.save : base, written, snap, name, startedAt, error });
        else {
          entry.failed = unreachableKind(error);
          entry.unconfirmed = unconfirmedKind(error);
          if (error.kind === 'uncertain' && written) entry.uncertain = { id: binding.id, sha256: written.sha256, documentId: snap.documentId };
          if (error.kind === 'aborted') host.notify(`Save of "${name}" stopped · nothing was saved; your changes are kept in this browser`); // asked for: information, as Save as Part says it
          else failedSave(savedNothing(name, error), doc);
        }
      }
      return false;
    } finally { p.saving = false; entry.sending = null; activity.done(); resumeDrafts(); host.paint(); applyDeferred(doc); }
    if (result.conflict) return resolveConflict(doc, snap, result.latest, { written, binding, note, name });
    if (!doc.closed && p.store === binding) {
      binding.save = result.save; binding.savedAt = result.savedAt;
      entry.unconfirmed = false; entry.doubt = null; entry.uncertain = null;
      // The save is what was sent: changes made while it was on its way stay unsaved, and so does a name changed meanwhile.
      p.savedId = snap.documentId;
      if (p.name === name) p.savedName = name;
      entry.backup = backupAfterSave();
      if (entry.newer && entry.newer.save <= result.save) { entry.newer = null; if (entry.notice?.kind === 'newer') entry.notice = null; }
      entry.scheduler.savedAs(null, { size: entry.size });
      await dropStaleDraft(doc, [binding.id]);
      await dropAdopted(doc);
      showNotice();
      observe(doc);
      savedNow(doc, result.unchanged ? `"${name}" is saved · it already matched save ${result.save}${openNote(doc)}` : `Saved "${name}" · save ${result.save} · ${plural(snap.steps, 'step', 'steps')}${openNote(doc)}`, openWork(doc) ? 'note' : false);
      pollSoon(1500);
      if (!result.unchanged) tell({ kind: 'saved', doc, id: binding.id, save: result.save, name: binding.name, documentId: snap.documentId, created: false });
    }
    host.paint();
    return true;
  }

  // 409: a newer save exists. Nothing was written. When the newer save is this tab's own (a save that was stopped, timed out or cut
  // off by a reload, and was kept after all: its sha256 is one this tab sent), the tab is linked to it without asking; otherwise
  // the user decides.
  async function resolveConflict(doc, snap, latest, { written = null, binding = null, note = '', name = record(doc).name } = {}) {
    const p = record(doc);
    const entry = stateOf(doc);
    // The project was deleted meanwhile (a change that waited for this save): the work stays as unsaved work, as for any deletion.
    if (!p.store || (binding && p.store !== binding)) { fail(`Could not save "${p.name}": its project was deleted from the store, or this tab was linked to another one meanwhile. Your changes are kept in this tab.`, doc, { save: true }); return false; }
    // Saves this tab sent that may be in the store: one in doubt, one the store could not confirm.
    const sentBefore = [entry.doubt, entry.uncertain].filter((item) => item?.id === p.store.id);
    const mine = [written?.sha256, ...sentBefore.map((item) => item.sha256)].filter(Boolean);
    if (mine.length) {
      try {
        const { saves } = await client.saves(p.store.id);
        noteSuccess();
        const own = saves.filter((item) => item.save > p.store.save && mine.includes(item.sha256)).at(-1);
        if (own && !doc.closed && p.store === binding) {
          entry.doubt = null; entry.uncertain = null; entry.unconfirmed = false;
          p.store.save = own.save; p.store.savedAt = own.savedAt;
          const same = own.sha256 === written?.sha256 || sentBefore.some((item) => item.sha256 === own.sha256 && item.documentId === snap.documentId);
          if (same) {
            p.savedId = snap.documentId; if (p.name === name) p.savedName = name;
            entry.backup = backupAfterSave(); entry.scheduler.savedAs(null); observe(doc); host.paint();
            savedNow(doc, `"${p.name}" is saved · save ${own.save} (an earlier save of this tab had reached the store)`);
            return true;
          }
          // This tab's own save is the newest: what changed since goes on top of it, without a question.
          if (own.save === saves.at(-1).save) return saveBound(doc, snap, { base: own.save, note });
          const last = saves.at(-1);
          latest = { save: last.save, savedAt: last.savedAt, machine: last.machine };
        }
      } catch (error) { noteFailure(error); }
    }
    const id = p.store.id;
    const base = p.store.save;
    const words = describeConflict({ name: p.name, base, latest, now: now() });
    const choice = await choose(conflictDialog, {
      title: words.title, text: words.text,
      choices: [
        { value: 'force', label: words.choices.force.label, note: words.choices.force.note },
        { value: 'new', label: words.choices.new.label, note: words.choices.new.note },
        { value: 'open', label: words.choices.open.label, note: words.choices.open.note },
        { value: 'cancel', label: words.choices.cancel.label, note: words.choices.cancel.note, primary: true },
      ],
      // Asked in turn: by then the tab may be closed, or linked elsewhere.
      valid: () => !doc.closed && p.store?.id === id,
    });
    if (doc.closed) return false;
    if (choice !== 'cancel' && p.store?.id !== id) { fail(`"${p.name}" was deleted from the store meanwhile · your changes are kept in this tab; save again to put them in the store as a new project`, doc, { save: true }); return false; }
    if (choice === 'force') return saveBound(doc, snap, { base: 'force', note: `Saved over save ${latest.save} from save ${base}` });
    if (choice === 'new') {
      const typed = await host.askName({ title: `Save "${p.name}" as a new project`, action: 'Save', doc, value: `${p.name} (mine)`, note: `"${p.name}" stays as it is, with save ${latest.save} as its newest.` });
      if (typed === null || doc.closed) { host.notify('Save cancelled · your changes are not saved yet'); return false; }
      return createFrom(doc, snap, typed, { as: true });
    }
    if (choice === 'open') {
      host.notify(`Opening save ${latest.save} of "${p.name}" in another tab · your changes stay unsaved here`);
      await openProject({ id, name: p.store.name }, { newTab: true, skipOffer: true });
      return false;
    }
    host.notify('Save cancelled · your changes are not saved yet');
    return false;
  }

  // File ▸ Rename on a bound document renames the project in the store.
  // Not while the tab is being saved: the save's name would come back over the new one.
  const savingNow = (doc) => { const p = record(doc); if (!p.saving) return false; fail(`"${p.name}" is being saved: rename it once the save is done`, doc); return true; };
  async function rename(doc) {
    const p = record(doc);
    const binding = p.store;
    if (savingNow(doc)) return false;
    const typed = await host.askName({ title: `Rename "${p.name}"`, action: 'Rename', doc, value: p.name, note: 'The project is renamed in the store, for every computer. Earlier saves keep their names.' });
    if (typed === null || doc.closed || typed === p.name || p.store !== binding || savingNow(doc)) return false;
    try {
      const answer = await client.rename(binding.id, typed);
      noteSuccess();
      if (p.store !== binding) return false;
      // The store holds the new name now: it is not an unsaved change.
      binding.name = answer.name;
      p.name = answer.name;
      p.savedName = answer.name;
      host.paint();
      host.notify(`Renamed to "${answer.name}" in the store`);
      panel?.refresh();
      return true;
    } catch (error) {
      noteFailure(error);
      fail(`Could not rename "${p.name}": ${storeFailure(error)}. The name is unchanged.`, doc);
      return false;
    }
  }

  // ---- Opening ----------------------------------------------------------------------------------------------------------------
  // Downloads a body into `doc` and loads it through the editor's validated load. `draft` names a draft to load instead of a
  // save; `save` a save number (default the latest). `asCopy`: an unbound copy named `copyName`. Resolves true when it opened.
  // `guard()`: whether the tab may still be replaced. It is asked once the body is here and again just before the editor loads
  // it; by default the tab must be the one it was when the open started (nothing accepted in it since). When it says no, nothing
  // is loaded: with `retarget()` (another tab to use, as targetTab gives) the project goes there instead, else it resolves 'refused'.
  // `onOpened(doc)`: called with the tab it opened in.
  async function downloadInto(doc, { id, name, save = null, draft = null, asCopy = false, copyName = null, expected = 0, label, guard = null, retarget = null, onOpened = null }) {
    const p = record(doc);
    const entry = stateOf(doc);
    const controller = new AbortController();
    const shown = asCopy ? copyName : name;
    const title = `Opening ${label}`;
    const startId = doc.editor.state.documentId;
    const allowed = guard ?? (() => !doc.closed && doc.editor.state.documentId === startId);
    const activity = startActivity('open', `${title}…`, () => controller.abort());
    entry.opening = true;
    // While it loads, the tab's engine may fetch the shapes another computer built for this project (geometryShare).
    entry.sharing = id ?? null;
    p.incoming = shown;
    host.paint();
    let settled = false;
    const release = () => { if (settled) return false; settled = true; entry.opening = false; entry.sharing = null; p.incoming = null; activity.done(); return true; };
    const settle = () => { if (release()) { host.paint(); applyDeferred(doc); } };
    let got;
    try {
      const onProgress = (step) => activity.update(...progressText(title, step));
      got = draft ? await client.getDraft(draft.project, draft.session, { signal: controller.signal, onProgress, expected, asBlob: true })
        : await client.open(id, { save, signal: controller.signal, onProgress, expected, asBlob: true });
      noteSuccess();
    } catch (error) {
      noteFailure(error);
      settle();
      if (error.kind === 'aborted') host.notify(`Opening ${label} stopped`);
      else if ((error.kind === 'damaged' || error.kind === 'held') && id) {
        failOpen(`Could not open ${label}: ${storeFailure(error)}. Its earlier saves are listed in the Projects panel: open one of them as a copy instead.`);
        // Shown once the tab made for it is closed again.
        setTimeout(() => panel?.show({ select: id, saves: true }), 0);
      } else failOpen(`Could not open ${label}: ${storeFailure(error)}`);
      return false;
    }
    if (!allowed() && !retarget) { settle(); return 'refused'; }
    activity.update(`${title} · reading…`, null);
    let project, size;
    try {
      ({ project, bytes: size } = await offload.parse(got.blob, { signal: controller.signal }));
    } catch (cause) {
      settle();
      if (cause?.name === 'AbortError') host.notify(`Opening ${label} stopped`); else failOpen(`Could not open ${label}: ${cause.message}`);
      return false;
    }
    got.blob = null;
    const storeName = cleanProjectName(asCopy ? copyName : (got.name || name)) || DEFAULT_PROJECT_NAME;
    project.name = storeName;
    activity.update(`${title} · rebuilding the model…`, null);
    const fill = (target) => (record) => {
      record.name = storeName; record.named = true; record.handle = null;
      if (asCopy) { record.store = null; record.savedId = target.editor.state.documentId; }
      else if (draft) { record.store = id ? { id, save: got.baseSave || save || 1, savedAt: null, name: storeName } : null; record.savedId = null; }
      // A deleted project's save can be read but not saved to: the tab keeps it as unsaved work.
      else if (got.deleted) { record.store = null; record.savedId = null; }
      else { record.store = { id, save: got.save, savedAt: got.savedAt, name: storeName }; record.savedId = target.editor.state.documentId; }
      record.savedName = storeName;
    };
    let result;
    try {
      await testPause('beforeLoad', doc);
      result = await host.loadInto(doc, project, fill(doc), { guard: allowed });
      // The tab changed while the project was on its way: it goes into another tab, and this one is left exactly as it is.
      if (result.refused && retarget) {
        settle();
        const next = await retarget();
        if (!next) return false;
        const other = next.doc;
        const otherId = other.editor.state.documentId;
        record(other).incoming = shown;
        stateOf(other).opening = true;
        stateOf(other).sharing = id ?? null;
        try { result = await host.loadInto(other, project, fill(other), { guard: () => !other.closed && other.editor.state.documentId === otherId }); } finally { stateOf(other).opening = false; stateOf(other).sharing = null; record(other).incoming = null; }
        if (!result.ok) { if (!result.closed) failOpen(`Could not open ${label}: ${result.error}`); await host.dropTarget(next); return false; }
        if (other === documents.active) host.notify(`The tab changed while ${label} was on its way: it opened in a new tab instead`);
        return finishOpen(other, { project, size, got, draft, asCopy, id, name, save, storeName, result, quiet: true, onOpened });
      }
    } finally { release(); }
    if (result.closed) return false;
    if (result.refused) { host.paint(); applyDeferred(doc); return 'refused'; }
    if (!result.ok) { failOpen(`Could not open ${label}: ${result.error}`); host.paint(); applyDeferred(doc); return false; }
    return finishOpen(doc, { project, size, got, draft, asCopy, id, name, save, storeName, result, onOpened });
  }
  // What follows a successful open into `doc`.
  function finishOpen(doc, { project, size, got, draft, asCopy, id, name, save, storeName, result, quiet = false, onOpened = null }) {
    const entry = stateOf(doc);
    entry.size = size;
    entry.newer = null;
    entry.notice = null;
    entry.failed = false;
    entry.backup = null;
    // The content came from the store: what the status line said about an earlier save of this tab does not apply to it.
    entry.unconfirmed = false;
    entry.doubt = null;
    entry.uncertain = null;
    entry.scheduler.savedAs(null, { size });
    if (draft && !asCopy) entry.adopted = draft.project ? { id, session: draft.session } : null;
    showNotice();
    const steps = project.features.length;
    // Steps that could not be rebuilt are named by the canvas notice and marked in the timeline (messages.js), not here.
    if (doc === documents.active && !quiet) {
      host.notify(asCopy && draft ? `Opened the unsaved work of "${name}" as a copy, "${storeName}" · it is not in the store until you save it`
        : asCopy ? `Opened save ${save} of "${name}" as a copy, "${storeName}" · it is not in the store until you save it`
          : draft ? `Opened the unsaved work of "${storeName}" · not saved yet`
            : `Opened "${storeName}" · save ${got.save} · ${plural(steps, 'step', 'steps')}${keptWords(result)}${got.deleted ? ' · it is in Deleted Projects' : ''}`, false, doc, { saved: true });
    } else host.notify('', false, doc, { saved: true }); // the tab holds the store's content now: what failed before in it is over
    onOpened?.(doc);
    host.paint();
    applyDeferred(doc);
    follow();
    // Anything that happened while it downloaded (a newer save, a rename) is caught by asking once.
    if (!asCopy && record(doc).store) void checkLatest(doc);
    return true;
  }
  // An open that failed is about the file, not a tab: it is said once (document-switching.js fileNotify), also after the tab made for it is
  // closed again, and never becomes the failure of the tab shown then.
  const failOpen = (text) => fail(text, null);
  const dropAndSay = (target) => host.dropTarget(target);
  async function checkLatest(doc) {
    const binding = bound(doc);
    if (!binding) return;
    try {
      const list = await client.list();
      const item = list.find((project) => project.id === binding.id);
      if (item && item.save > binding.save && bound(doc) === binding) handleChange({ id: binding.id, kind: 'saved', save: item.save, name: item.name });
    } catch (error) { noteFailure(error); }
  }
  const retargetTab = () => host.targetTab();

  // Opens a store project (from the Projects panel, the conflict dialog, a newer-save notice). An open tab of it is shown instead,
  // unless `newTab`. Offers another session's unsaved work edited from the latest save first, unless `skipOffer`.
  async function openProject(summary, { newTab = false, skipOffer = false } = {}) {
    if (!reachable && !await ensureReachable()) return cannotOpen();
    if (!newTab) {
      const open = findBound(summary.id);
      if (open) {
        const switched = await documents.activate(open);
        if (switched.ok) host.notify(`"${record(open).name}" is already open · showing its tab`);
        return switched.ok;
      }
    }
    let choice = 'save', offer = null;
    if (!skipOffer) {
      try {
        const drafts = await client.drafts(summary.id);
        offer = draftToOffer(drafts, { latestSave: summary.save ?? null, own: ownSessions() });
      } catch (error) { noteFailure(error); offer = null; }
      while (offer) {
        choice = await choose(draftDialog, {
          title: `Unsaved work of "${summary.name}" found`, text: describeDraft(offer, { name: summary.name, now: now() }),
          choices: [
            { value: 'draft', label: 'Open the unsaved work', note: 'It opens unsaved; save it to keep it.', primary: true },
            { value: 'save', label: `Open the last save${summary.save ? ` (save ${summary.save})` : ''}`, note: 'The unsaved work stays in the store.' },
            { value: 'discard', label: 'Discard the unsaved work…', note: 'You are asked first; then it is removed from the store and the last save opens.' },
          ],
          cancel: 'cancel',
        });
        if (choice === 'cancel') return false;
        if (choice !== 'discard') break;
        if (!await confirmDiscard(summary, offer)) continue; // back to the question
        try { await client.deleteDraft(summary.id, offer.session); host.notify('The unsaved work was discarded'); } catch (error) { noteFailure(error); fail(`Could not discard the unsaved work: ${storeFailure(error)}`); return false; }
        choice = 'save';
        break;
      }
    }
    const target = await host.targetTab();
    if (!target) return false;
    const opened = await downloadInto(target.doc, {
      id: summary.id, name: summary.name, label: `"${summary.name}"`, expected: choice === 'draft' ? offer.bytes : summary.bytes,
      draft: choice === 'draft' ? { project: summary.id, session: offer.session } : null, retarget: retargetTab,
    });
    if (!opened) await dropAndSay(target);
    return opened === true;
  }
  // Discarding another computer's unsaved work cannot be undone: always asked first, naming whose and when; Cancel is the default.
  const confirmDiscard = (summary, draft) => confirm(`Discard the unsaved work of "${summary.name}"?`,
    `The unsaved work ${draft.machine ? `from ${draft.machine}` : 'from another browser'}, kept ${relativeTime(draft.savedAt, now())} (${exactTime(draft.savedAt)})${draft.baseSave ? `, based on save ${draft.baseSave}` : ''}, is removed from the store. It was never saved, so it cannot be brought back.`,
    'Discard it', { destructive: true });
  // The Projects panel's "Unsaved work" of a project: another session's draft opened as an unbound copy ("Bracket (unsaved work,
  // Laptop, save 3)"), or discarded after asking.
  async function openDraftCopy(summary, draft) {
    if (!reachable && !await ensureReachable()) return cannotOpen();
    const target = await host.targetTab();
    if (!target) return false;
    const who = draft.machine ? `from ${draft.machine}` : 'from another browser';
    const opened = await downloadInto(target.doc, {
      id: summary.id, name: summary.name, draft: { project: summary.id, session: draft.session }, asCopy: true, copyName: draftCopyName(summary.name, draft), expected: draft.bytes,
      label: `the unsaved work of "${summary.name}" ${who}`, retarget: retargetTab,
    });
    if (!opened) await dropAndSay(target);
    return opened === true;
  }
  async function discardDraft(summary, draft) {
    if (!await confirmDiscard(summary, draft)) return false;
    try { await client.deleteDraft(summary.id, draft.session); noteSuccess(); host.notify(`The unsaved work of "${summary.name}" was discarded`); return true; } catch (error) { noteFailure(error); fail(`Could not discard the unsaved work: ${storeFailure(error)}`); return false; }
  }
  // Ctrl+O while the store is not answering: said plainly, with the way to open a file now, by the dialog alone (docs/MESSAGES.md).
  async function cannotOpen() {
    const choice = await choose(unreachableDialog, {
      title: 'The project store cannot be reached',
      text: 'The list of projects cannot be shown until the store answers again. You can open a project file from this computer now; it is not in the store until you save it there.',
      choices: [{ value: 'file', label: 'Open from File…', primary: true }, { value: 'cancel', label: 'Cancel' }],
    });
    if (choice === 'file') await host.openFile();
    return false;
  }
  // File ▸ Open Project (Ctrl+O): the Projects panel, or what to do while the store cannot be reached.
  async function showProjects(options = {}) {
    if (!reachable && !await ensureReachable()) return cannotOpen();
    panel?.show(options);
    return true;
  }
  // Earlier saves: save N as an unbound copy named "<name> (save N)".
  async function openSaveCopy(summary, entry) {
    const target = await host.targetTab();
    if (!target) return false;
    const opened = await downloadInto(target.doc, { id: summary.id, name: summary.name, save: entry.save, asCopy: true, copyName: `${summary.name} (save ${entry.save})`, expected: entry.bytes, label: `save ${entry.save} of "${summary.name}"`, retarget: retargetTab });
    if (!opened) await dropAndSay(target);
    return opened === true;
  }
  // Earlier saves: save N becomes the newest save (a forced save of that body), after a confirmation that says what it does.
  async function makeNewest(summary, entry, latestSave) {
    const ok = await confirm(`Make save ${entry.save} of "${summary.name}" the newest?`,
      `Save ${entry.save} of "${summary.name}" (${exactTime(entry.savedAt)}${entry.machine ? `, ${entry.machine}` : ''}) is saved again as save ${latestSave + 1}, the newest. Save ${latestSave} and every earlier save are kept.`,
      `Make save ${entry.save} the newest`);
    if (!ok) return false;
    if (!await ensureMachine()) return false;
    const controller = new AbortController();
    const activity = startActivity('save', `Making save ${entry.save} of "${summary.name}" the newest…`, () => controller.abort());
    try {
      const got = await client.open(summary.id, { save: entry.save, signal: controller.signal, asBlob: true });
      const result = await client.save(summary.id, { body: got.blob, base: 'force', machine, note: `Made from save ${entry.save}`, uses: entry.uses ?? [], signal: controller.signal });
      noteSuccess();
      host.notify(result.unchanged ? `Save ${entry.save} already matches the newest save of "${summary.name}"` : `Save ${entry.save} of "${summary.name}" is now the newest, as save ${result.save}`);
      panel?.refresh();
      return true;
    } catch (error) {
      noteFailure(error);
      fail(`Could not make save ${entry.save} the newest: ${storeFailure(error)}`);
      return false;
    } finally { activity.done(); }
  }
  // Unsaved work of a project that was never saved (the Projects panel's "Unsaved work").
  async function openUnsavedDraft(draft) {
    const open = documents.list.find((doc) => record(doc).session === draft.session);
    if (open) { await documents.activate(open); host.notify('That unsaved work is open in this tab'); return true; }
    const target = await host.targetTab();
    if (!target) return false;
    const name = draft.name || DEFAULT_PROJECT_NAME;
    const opened = await downloadInto(target.doc, {
      id: null, name, draft: { project: null, session: draft.session }, asCopy: false, expected: draft.bytes, label: `the unsaved work "${name}"`, retarget: retargetTab,
      onOpened: (doc) => {
        // It is still not in the store: the tab is unsaved work, and its draft is removed once it is saved as a project.
        const p = record(doc);
        p.store = null; p.savedId = null; p.named = Boolean(draft.name);
        stateOf(doc).adopted = { id: null, session: draft.session };
      },
    });
    if (!opened) await dropAndSay(target);
    return opened === true;
  }

  // ---- Imports ----------------------------------------------------------------------------------------------------------------
  // Several .foundry.json files become store projects, one by one; each is validated like File ▸ Open first. Resolves one result
  // per file: { file, ok, name, id, error }.
  async function importFiles(files) {
    if (!files.length) return [];
    if (!await ensureMachine()) return null;
    const results = [];
    const controller = new AbortController();
    const activity = startActivity('import', `Importing ${plural(files.length, 'file', 'files')}…`, () => controller.abort());
    try {
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) { results.push({ file: file.name, ok: false, error: 'stopped before it was imported' }); continue; }
        activity.update(`Importing ${file.name} (${index + 1} of ${files.length})…`, index / files.length);
        let project;
        if (file.size > MAX_PROJECT_BYTES) { results.push({ file: file.name, ok: false, error: `the file is too large (${Math.round(file.size / 1048576)} MB; the limit is ${Math.round(MAX_PROJECT_BYTES / 1048576)} MB)` }); continue; }
        let written, name, uses = [];
        try {
          // Off the page's thread, beside any save: a save never stops an import.
          ({ project } = await offload.parse(file, { signal: controller.signal }));
          name = project.name;
          uses = usesOf(project.features);
          written = await offload.prepare(project, name, { signal: controller.signal, size: file.size });
          project = null;
        } catch (cause) { results.push({ file: file.name, ok: false, error: cause?.name === 'AbortError' ? 'stopped before it was imported' : cause.message }); continue; }
        try {
          const made = await client.create({ body: written.blob, encoded: true, name, machine, note: `Imported from ${file.name}`, uses, signal: controller.signal });
          noteSuccess();
          results.push({ file: file.name, ok: true, name: made.name, id: made.id });
        } catch (error) {
          noteFailure(error);
          results.push({ file: file.name, ok: false, error: storeFailure(error) });
        }
      }
    } finally { activity.done(); }
    const done = results.filter((item) => item.ok).length;
    if (done === results.length) host.notify(`Imported ${plural(done, 'project', 'projects')} into the store`);
    else fail(`Imported ${done} of ${plural(results.length, 'file', 'files')} · see the Projects panel for why the others were not`);
    panel?.refresh();
    return results;
  }

  // ---- Drafts -----------------------------------------------------------------------------------------------------------------
  let pointerHeld = false;
  window.addEventListener('pointerdown', () => { pointerHeld = true; }, { capture: true });
  const released = () => { if (!pointerHeld) return; pointerHeld = false; const doc = documents.active; if (doc) observe(doc, doc.editor.state); };
  window.addEventListener('pointerup', released, { capture: true });
  window.addEventListener('pointercancel', released, { capture: true });

  // Called on every change of a document (cheap): tells its scheduler what it is now.
  function observe(doc, state = doc.editor.state) {
    if (!doc.closed) host.shareChanged?.(doc);
    if (!available || doc.closed || doc.restoring) return;
    const p = record(doc);
    const entry = stateOf(doc);
    if (entry.opening || p.incoming) return;
    const dirty = host.isDirty(doc, state);
    entry.scheduler.setBusy(Boolean(state.pending || state.draft) || (doc === documents.active && pointerHeld));
    entry.scheduler.change(dirty ? `${state.documentId}|${p.name}|${p.store?.id ?? ''}|${p.store?.save ?? ''}` : null);
    // Undo back to the saved state: the draft says nothing the store does not have any more.
    if (!dirty && entry.stored && !entry.draft && !p.saving) {
      const { id, session } = entry.stored;
      entry.stored = null;
      void client.deleteDraft(id, session).catch(() => {});
    }
    scheduleDraft(doc);
  }
  function scheduleDraft(doc) {
    const entry = stateOf(doc);
    if (entry.timer !== null) { clearTimeout(entry.timer); entry.timer = null; }
    if (!available || doc.closed || savesInFlight) return;
    const at = entry.scheduler.dueAt();
    if (at === null) return;
    entry.timer = setTimeout(() => { entry.timer = null; void sendDraft(doc); }, Math.max(0, at - now()) + 20);
  }
  async function sendDraft(doc) {
    const entry = stateOf(doc);
    const p = record(doc);
    if (doc.closed || savesInFlight || p.saving || entry.opening) return;
    // The latest pointer and command state, read now: a drag that began since the last change postpones the draft.
    entry.scheduler.setBusy(Boolean(doc.editor.state.pending || doc.editor.state.draft) || (doc === documents.active && pointerHeld));
    if (!host.isDirty(doc)) { entry.scheduler.change(null); return; }
    if (!entry.scheduler.due()) { scheduleDraft(doc); return; }
    const target = p.store ? { id: p.store.id, base: p.store.save } : { id: null, base: null };
    const session = sessionOf(doc);
    const name = p.name;
    const snap = snapshot(doc);
    entry.scheduler.started();
    const controller = new AbortController();
    entry.draft = controller;
    entry.draftKey = target.id;
    host.paint();
    try {
      let written;
      // A document that would not reopen is not sent; a save stops this draft (AbortError) and it waits.
      try { written = await body(snap, name, { urgent: false, signal: controller.signal, size: entry.size }); } catch (cause) { throw Object.assign(cause, { kind: cause?.name === 'AbortError' ? 'aborted' : 'invalid' }); }
      if (controller.signal.aborted) throw Object.assign(new Error('Stopped.'), { kind: 'aborted' });
      await client.putDraft(target.id, session, { body: written.blob, encoded: true, base: target.base, machine, name, signal: controller.signal });
      noteSuccess();
      entry.scheduler.finished({ ok: true, size: written.bytes });
      // A draft kept under another key (the project this tab was bound to before) is not this tab's any more.
      if (entry.stored && entry.stored.id !== target.id) void client.deleteDraft(entry.stored.id, entry.stored.session).catch(() => {});
      entry.stored = { id: target.id, session };
      // The document was saved, closed or rebound while this draft was on its way: the draft is stale.
      if (doc.closed || (record(doc).store?.id ?? null) !== target.id || !host.isDirty(doc)) {
        entry.stored = null;
        void client.deleteDraft(target.id, session).catch(() => {});
      }
    } catch (error) {
      if (error.kind === 'aborted') entry.scheduler.stopped();
      else { entry.scheduler.finished({ ok: false }); if (error.kind !== 'invalid') noteFailure(error); }
    } finally {
      if (entry.draft === controller) entry.draft = null;
      host.paint();
      if (!doc.closed) scheduleDraft(doc);
    }
  }

  // A tab closed: its draft goes (closing with "Don't Save" means the work is not wanted; a saved tab has no draft), and its feed
  // interest with it. Closing the browser keeps drafts, on purpose: that is what they are for.
  async function closed(doc) {
    const entry = stateOf(doc);
    if (entry.waiting) { const { resolve } = entry.waiting; entry.waiting = null; resolve({ ok: false, closed: true, why: 'its tab was closed' }); }
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    entry.draft?.abort();
    const session = record(doc).session;
    const keys = new Set();
    if (entry.stored) keys.add(entry.stored.id);
    if (entry.draft) keys.add(entry.draftKey);
    if (entry.stoppedKey !== undefined) keys.add(entry.stoppedKey);
    entry.stored = null;
    entry.stoppedKey = undefined;
    if (session) for (const key of keys) await client.deleteDraft(key, session).catch(() => {});
    if (!wantsFeed()) stopFeed();
    showNotice();
  }

  // ---- Reload (Ctrl+R / F5) and recovery copies ---------------------------------------------------------------------------------
  // The binding a reload note or a recovery copy carries for `doc`, or null: its project and save, its draft session, and a save on
  // its way or in doubt (`pending`: its sha256, and whether the document now is exactly what was sent).
  function bindingOf(doc) {
    if (!available || !bound(doc)) return null;
    const entry = stateOf(doc);
    const sent = entry.sending ?? (entry.doubt?.id === bound(doc).id ? entry.doubt : null);
    const { id, save, savedAt, name } = bound(doc);
    return { id, save, savedAt, name, session: sessionOf(doc), ...(sent ? { pending: { sha256: sent.sha256, same: sent.documentId === doc.editor.state.documentId } } : {}) };
  }
  // A string that changes whenever the binding does (the recovery copy is written again then).
  // A never-saved document gets its draft session with its first draft: the copy is written again then, so it carries it too.
  const bindingKey = (doc) => {
    if (!available) return '';
    const b = bound(doc);
    const entry = stateOf(doc);
    return `${b?.id ?? ''}|${b?.save ?? ''}|${entry.sending?.sha256 ?? entry.doubt?.sha256 ?? ''}|${record(doc).session ?? ''}`;
  };
  // Resolves once the first detection has an answer (at most `ms`).
  const whenDetected = (ms = DETECT_TIMEOUT + 2000) => (mode !== 'detecting' ? Promise.resolve(mode) : Promise.race([detected, new Promise((resolve) => setTimeout(() => resolve(mode), ms))]));
  // A tab whose work came back from a recovery copy (a reload's, or one recovered from the offer bar after a crash): linked to its
  // store project again. Only a definite answer from the store that the project is not there (any more) leaves it unlinked; while
  // the store cannot be asked, the tab keeps the link it had and the store's own answer to the next save is the check. Resolves
  // true (linked and checked), 'unchecked' (linked, the store could not be asked) or false.
  async function rebind(doc, value) {
    const binding = storeBinding(value);
    if (!binding) return false;
    const p = record(doc);
    if (binding.session) p.session = binding.session;
    await whenDetected();
    if (doc.closed) return false;
    if (!available) { fail(`"${p.name}" came back as unsaved work: there is no project store here, so it is not linked to its project.`, doc); return false; }
    const entry = stateOf(doc);
    p.store = { id: binding.id, save: binding.save, savedAt: binding.savedAt, name: binding.name };
    // A save that was on its way when the page went: the store is asked whether it kept it.
    if (binding.pending) entry.doubt = { id: binding.id, base: binding.save, sha256: binding.pending.sha256, documentId: binding.pending.same ? doc.editor.state.documentId : null, name: p.name, startedAt: 0 };
    host.paint();
    const linked = p.store;
    try {
      const list = await client.list();
      noteSuccess();
      if (doc.closed || p.store !== linked) return false;
      const item = list.find((project) => project.id === binding.id);
      if (!item) {
        p.store = null; entry.doubt = null; host.paint();
        fail(`"${p.name}" came back as unsaved work: its project was deleted from the store (it is in Deleted Projects).`, doc);
        return false;
      }
      linked.name = item.name;
      if (item.name !== p.name) p.name = item.name;
      if (entry.doubt) await settleDoubt(doc);
      host.paint();
      follow();
      if (item.save > linked.save) handleChange({ id: binding.id, kind: 'saved', save: item.save, name: item.name });
      return true;
    } catch (error) {
      noteFailure(error);
      if (error.kind === 'gone' || error.kind === 'deleted') { p.store = null; entry.doubt = null; host.paint(); fail(`"${p.name}" came back as unsaved work, not linked to its project: ${storeFailure(error)}.`, doc); return false; }
      return 'unchecked';
    }
  }
  // A clean bound tab that comes back from a reload: its save is fetched from the store. Resolves { ok, why }. When the store
  // cannot be reached the tab keeps its link and waits ({ ok: false, waiting: true, later }): it loads by itself once the store
  // answers, and `later` resolves as this would have.
  async function restoreFromStore(doc, value) {
    const binding = storeBinding(value);
    if (!binding) return { ok: false, why: 'its reload note was damaged' };
    const p = record(doc);
    if (binding.session) p.session = binding.session;
    // What the tab held when it was made for the reload: it is replaced only if nothing was accepted in it since.
    const startId = doc.restoringId ?? doc.editor.state.documentId;
    await whenDetected();
    if (doc.closed) return { ok: false, closed: true, why: 'its tab was closed' };
    if (!available) return { ok: false, why: 'there is no project store here any more' };
    const answer = await fetchInto(doc, binding, startId);
    if (answer.ok || !answer.unreachable) return answer;
    p.store = { id: binding.id, save: binding.save, savedAt: binding.savedAt, name: binding.name };
    host.paint();
    const later = new Promise((resolve) => { stateOf(doc).waiting = { binding, startId, resolve }; });
    return { ok: false, waiting: true, why: storeFailure(answer.error), later };
  }
  // Fetches save `binding.save` into `doc` (a tab waiting for it). { ok, deleted, failed } or { ok: false, why, unreachable, error }.
  async function fetchInto(doc, binding, startId) {
    let got;
    try { got = await client.open(binding.id, { save: binding.save, asBlob: true }); noteSuccess(); } catch (error) {
      noteFailure(error);
      if (unreachableKind(error) || error.kind === 'server') return { ok: false, unreachable: true, error, why: storeFailure(error) };
      return { ok: false, why: error.kind === 'gone' ? 'it is no longer in the store' : error.kind === 'damaged' ? `${storeFailure(error)}; open one of its earlier saves from File ▸ Open Project` : storeFailure(error) };
    }
    let project;
    try { ({ project } = await offload.parse(got.blob)); } catch (cause) { return { ok: false, why: cause.message }; }
    got.blob = null;
    const name = cleanProjectName(got.name) || binding.name;
    project.name = name;
    const fill = (target) => (record) => {
      record.name = name; record.named = true; record.handle = null; record.savedName = name;
      if (got.deleted) { record.store = null; record.savedId = null; } else { record.store = { id: binding.id, save: binding.save, savedAt: got.savedAt, name }; record.savedId = target.editor.state.documentId; }
    };
    let target = doc;
    let result = await host.loadInto(doc, project, fill(doc), { guard: () => !doc.closed && doc.editor.state.documentId === startId });
    if (result.refused) {
      // Work was started in the tab while its project was on its way: that work stays in it, as a new Untitled document, and the
      // project opens in a tab of its own.
      const p = record(doc);
      Object.assign(p, { store: null, name: DEFAULT_PROJECT_NAME, named: false, savedName: DEFAULT_PROJECT_NAME, savedId: null });
      doc.restoring = null;
      doc.restoringStore = null;
      const next = await documents.open({ reuse: () => false });
      if (!next.doc) return { ok: false, kept: true, why: 'its tab was changed before the project arrived, and no other tab could be opened for it' };
      target = next.doc;
      const otherId = target.editor.state.documentId;
      result = await host.loadInto(target, project, fill(target), { guard: () => !target.closed && target.editor.state.documentId === otherId });
      if (!result.ok) return { ok: false, kept: true, why: result.error };
    }
    if (!result.ok) return { ok: false, why: result.error, closed: result.closed };
    const entry = stateOf(target);
    entry.scheduler.savedAs(null);
    entry.unconfirmed = false;
    entry.doubt = null;
    follow();
    if (!got.deleted) void checkLatest(target);
    // `steps`, `kept`/`of`: said as for any open (evaluation-progress.js keptWords): how many steps, and how many came back from the
    // shapes kept on this computer instead of being rebuilt.
    return { ok: true, deleted: got.deleted, failed: result.failed ?? [], moved: target !== doc ? target : null, steps: project.features.length, ...(result.kept ? { kept: result.kept, of: result.of, ...(result.from ? { from: result.from } : {}) } : {}), ...(result.unused ? { unused: result.unused } : {}) };
  }
  // The store answers again: a tab that waited for its save loads it now.
  async function loadWaiting(doc) {
    const entry = stateOf(doc);
    const waiting = entry.waiting;
    if (!waiting || waiting.loading) return;
    waiting.loading = true;
    try {
      const answer = await fetchInto(doc, waiting.binding, waiting.startId);
      if (answer.unreachable && !doc.closed) return; // still not answering: it waits on
      entry.waiting = null;
      waiting.resolve(answer);
      applyDeferred(doc);
    } finally { waiting.loading = false; host.paint(); }
  }

  // ---- Exports ----------------------------------------------------------------------------------------------------------------
  // Saves an exported file into the bound project's Exports. Resolves { name, created } or throws a StoreError.
  async function saveExport(doc, fileName, bytes) {
    const binding = bound(doc);
    if (!binding) throw new Error('the project is not in the store');
    const controller = new AbortController();
    const activity = startActivity('export', `Saving ${fileName} into "${binding.name}"…`, () => controller.abort());
    try {
      const answer = await client.putExport(binding.id, fileName, bytes, { signal: controller.signal });
      noteSuccess();
      panel?.refresh();
      return answer;
    } catch (error) { noteFailure(error); throw error; } finally { activity.done(); }
  }

  // ---- Start ----------------------------------------------------------------------------------------------------------------------
  // The store answered with its status: full store behaviour.
  function found(answer) {
    status = answer;
    const was = mode;
    mode = 'store';
    available = true;
    remember(true);
    if (was !== 'store') markMode();
    if (reachable) follow(); else setReachable(true);
  }
  // A definite answer that there is no store here: off, exactly as without one.
  function none() {
    mode = 'none';
    available = false;
    reachable = true;
    status = null;
    remember(false);
    if (pollTimer !== null) { clearTimeout(pollTimer); pollTimer = null; }
    stopFeed();
    markMode();
  }
  // Looks for the store once at the start (main.js does not wait for it). Resolves the mode: 'store', 'expected' or 'none'.
  async function detect() {
    const answer = await client.probe({ seen: seen() });
    if (answer.state === 'store') found(answer.status);
    else if (answer.state === 'none') none();
    else {
      // A store should be here and did not answer: store-expected mode, asking again in the background.
      mode = 'expected';
      available = true;
      reachable = false;
      markMode();
      pollSoon(retryPause());
    }
    detectedNow(mode);
    return mode;
  }

  // What a document's status line says (store-model.js documentStatus), or null without a store.
  function describe(doc) {
    if (!available) return null;
    const p = record(doc);
    const entry = stateOf(doc);
    return documentStatus({
      bound: Boolean(p.store), dirty: host.isDirty(doc), saving: Boolean(p.saving), failed: entry.failed, unconfirmed: Boolean(entry.unconfirmed), doubt: Boolean(entry.doubt), reachable,
      backup: entry.backup, newer: entry.newer && p.store && entry.newer.save > p.store.save ? entry.newer.save : null, opening: Boolean(p.incoming || doc.restoring), waiting: Boolean(entry.waiting),
    });
  }

  return {
    detect, whenDetected, save, rename, openProject, openSaveCopy, openDraftCopy, discardDraft, makeNewest, openUnsavedDraft, importFiles, observe, closed, describe, bindingOf, bindingKey, rebind, restoreFromStore, saveExport,
    askMachine, setMachine, confirm, showNotice, pollSoon, follow, startActivity,
    // Linked parts (parts-ui.js): every change of the feed, this page's own saves ({ kind: 'saved', doc, id, save, documentId }),
    // the store found or gone, reachable or not. Returns the way to stop listening.
    listen(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // Keep following the change feed while `wanted()` says so (a document links to store projects), besides the bound tabs.
    followAlso(wanted) { extraFeed = wanted; follow(); },
    attachPanel(value) { panel = value; },
    // File ▸ Open Project (and Import Files, `importing`): the Projects panel, or, while the store cannot be reached, a way to open a file.
    showProjects,
    // 'detecting', 'none', 'store' or 'expected'.
    get mode() { return mode; },
    // The store project whose shared geometry `doc`'s engine reads and adds to (kernel-client.js `share`, geometry-share.js): the
    // project the tab is bound to or is being opened from, while a store answers here; else null (nothing is shared). `save`: the
    // store save the tab is unchanged from (only that document's shapes are uploaded), null while it has unsaved changes or is
    // opening; `command`: the user is in a command (nothing is uploaded meanwhile).
    geometryShare(doc) {
      if (mode !== 'store' || !doc || doc.closed) return null;
      const binding = bound(doc);
      const project = binding?.id ?? per.get(doc)?.sharing ?? null;
      if (!project) return null;
      const state = doc.editor?.state;
      const save = binding && !doc.restoring && !record(doc).incoming && !host.isDirty(doc) && Number.isSafeInteger(binding.save) ? binding.save : null;
      // `opening`: the project is being opened into this tab (the engine asks the store for its shapes again, geometry-share.js).
      const opening = Boolean(per.get(doc)?.opening || record(doc).incoming || doc.restoring);
      return { project, machine, save, command: Boolean(state?.draft), opening };
    },
    // A project chosen in the Projects panel without opening it (for a later linked-parts command), or null.
    pickProject: (options) => panel?.pick(options) ?? Promise.resolve(null),
    get available() { return available; },
    get reachable() { return reachable; },
    get status() { return status; },
    get machine() { return machine; },
    get client() { return client; },
    stateOf, findBound,
    // The store projects open in tabs here.
    boundIds: () => new Set(documents.list.filter((doc) => !doc.closed && bound(doc)).map((doc) => bound(doc).id)),
    // Draft sessions of this page's documents (never offered back to it).
    ownSessions,
    noteFailure, noteSuccess,
    panelOpened() { follow(); pollSoon(0); },
    panelClosed() { if (!wantsFeed()) stopFeed(); },
  };
}
