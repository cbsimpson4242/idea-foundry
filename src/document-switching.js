// Switching documents: leaving the open command or sketch first, each document's own view, the project note of a file operation,
// showing, opening and closing a tab, and the documents host the File commands and the tab strip (project-ui.js) work through.
import { analysisStore } from './browser-folders.js';
import { clearExtraSelection } from './canvas-selection.js';
import { canStartCommand, flowBusyText, flowEngine, leaveOpenCommand, openCommand, sayBlocked, setFlowNotice } from './command-flow-ui.js';
import { switchPlan } from './command-flow.js';
import { cancelAll, confirm } from './command-lifecycle.js';
import { hiddenPlanes, setHiddenPlanes } from './construction-ui.js';
import { closeTarget } from './documents.js';
import { drawProgress, runProgress, runTimer, setRunBegan, setRunProgress, setRunTimer } from './engine-status.js';
import { plainFailure } from './kernel-failure.js';
import { fileFailures, noticeFrom, projectNoteOwner, setNoticeFrom, setProjectNote, setProjectNoteOwner, setShownFileFailure, setUnexpectedError } from './message-routing.js';
import { activeDoc, createDocument, documentList, homePose, setActiveDoc, setSwitching, switching, whenReady } from './open-documents.js';
import { closeMenu } from './app-hooks.js';
import { appearanceUI, componentUI, drawingUI, editor, inspectUI, libraryUI, materialUI, notice, projectUI, recoveryUI, setHighlighted, setKernelDetail, setKernelError, setKernelState, setNotice, setPropertiesBody, sketchUI, solidAnalysisUI, viewport } from './app-state.js';
import { setCycleMemory, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList, setSelectionSignature } from './selection-state.js';
import { render } from './render.js';
// ---- Switching documents -------------------------------------------------------------------------------------------
// Leaving the shown document for another tab does what starting a new command does to the open one (Fusion's way, the command
// flow above): it is accepted, or cancelled quietly when it has nothing to commit, and a sketch is finished. A refused accept (an
// invalid value) keeps the tab and the status line says why. Measure, the analyses, Appearance and Physical Material just close.
// While the shown document runs anything but an Open it stays (Esc stops it); an Open may go on in the background.
async function leaveForSwitch() {
  closeMenu();
  componentUI?.closeMenu?.();
  const state = editor.state;
  if (state.pending && state.operation !== 'open') return { ok: false, reason: `Wait for ${flowBusyText(state)} to finish (Esc stops it)` };
  const open = openCommand(state);
  if (!open) return { ok: true };
  if (open.kind === 'jointDrag') return { ok: false, reason: 'Finish the joint drag first' };
  if (open.kind === 'library') { libraryUI?.closeSimilar({ restoreFocus: false }); libraryUI?.closeDialog(); return { ok: true }; }
  if (open.kind === 'sketch' || open.kind === 'profile-extrude') return leaveSketch();
  if (open.close) {
    // Measure over an edit closes back to that edit, which then leaves as any open command does.
    if (open.kind === 'measure' && inspectUI?.temporary) { inspectUI.close(); return openCommand(editor.state)?.kind === 'measure' ? { ok: false, reason: 'Close Measure first' } : leaveForSwitch(); }
    if (open.kind === 'measure') inspectUI?.close();
    else if (open.kind === 'analysis') solidAnalysisUI?.close();
    else if (open.kind === 'appearance') appearanceUI?.close();
    else if (open.kind === 'material') materialUI?.close();
    return { ok: true };
  }
  const plan = switchPlan({ open, target: '', busy: flowBusyText(state), engine: flowEngine() });
  if (plan.action === 'blocked') return { ok: false, reason: plan.reason };
  return leaveOpenCommand(open, plan.action);
}
// A sketch with nothing in it (still choosing its plane, or nothing drawn) closes quietly; one with geometry is finished.
async function leaveSketch() {
  if (!sketchUI?.active) return { ok: true };
  if (sketchUI.planePicking || (!sketchUI.openSketch && !sketchUI.extrudeOptions)) { sketchUI.cancel(); return { ok: true }; }
  await confirm();
  if (!sketchUI.active) return { ok: true };
  const reason = (editor.state.error && plainFailure(editor.state.error, { command: editor.state.draft?.type ?? '' })) || 'it could not be finished';
  return { ok: false, reason: `The sketch can't be finished: ${String(reason).replace(/[.\s]+$/, '')}. Fix it or press Esc` };
}
// The camera and what the Browser shows of a document, kept while its tab is not shown.
const captureView = () => ({ pose: viewport?.viewPose() ?? null, hiddenPlanes: [...hiddenPlanes], hiddenSketches: sketchUI?.hiddenIds?.() ?? [], tree: componentUI?.viewState?.() ?? null });
function applyView(view) {
  setHiddenPlanes(new Set(view?.hiddenPlanes ?? []));
  sketchUI?.setHidden?.(view?.hiddenSketches ?? []);
  componentUI?.restoreViewState?.(view?.tree ?? null);
}
// The notify(text, kind, doc, { save, saved }) of a file source (`owner`: 'project' for files and the store, 'recovery', 'parts').
// `kind`: true for a failure, 'note' for a note shown even while a command is open, false for information; `doc`: the document it
// is about (the shown one unless said; null: none, as for an open that failed); `save`: the failure is a failed save of `doc`;
// `saved`: `doc` was saved (its failed save goes). A message replaces only that source's own earlier one: '' clears it, and never
// another source's failure or a failure about another document (docs/MESSAGES.md).
export function fileNotify(owner) {
  return (text, kind = false, doc = activeDoc, { save = false, saved = false } = {}) => {
    // A document whose tab has closed keeps no entry (nothing would release it): its failure is about no document, said once.
    fileFailures.report(owner, doc && !doc.closed ? doc.id : null, { text, failed: kind === true, save, saved, shownId: activeDoc?.id ?? null });
    if (kind === 'note' && text) { setProjectNote(text); setProjectNoteOwner(owner); } else if (projectNoteOwner === owner) setProjectNote('');
    if (!kind && text) { setNotice(text); setNoticeFrom({ owner, text, doc }); } else if (noticeFrom?.owner === owner && noticeFrom.doc === doc && notice === noticeFrom.text) setNotice('');
    render(editor.state);
  };
}
// The file failure for the notice: the shown document's own as it is; another document's named with it.
export function fileErrorText() {
  const item = fileFailures.current(activeDoc?.id ?? null);
  setShownFileFailure(item?.key ?? null);
  if (!item) return '';
  if (item.docId === null || item.docId === activeDoc?.id) return item.text;
  const doc = documentList.docs.find((candidate) => candidate.id === item.docId);
  const name = doc ? projectUI?.nameOf(doc) ?? '' : '';
  return !name || item.text.includes(`"${name}"`) ? `In another tab: ${item.text}` : `In "${name}": ${item.text}`;
}
// The session state that belongs to the document on screen: selection, hover, notices and the analyses of the Browser.
export function clearSessionState() {
  setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]); setSelectedPlaneId(null); setPreselectKey(null); setPreselectEdgeKey(null); setCycleMemory(null);
  clearExtraSelection(); sketchUI?.clearProfileSelection(); sketchUI?.resetHidden();
  for (const item of analysisStore.list()) analysisStore.remove(item.id);
  setNotice(''); setProjectNote('');
}
// Show `doc` (the open command has been dealt with). Its engine state becomes the app's, its view comes back, and its model goes to
// the viewport as it is: nothing is rebuilt.
function showDocument(doc) {
  const previous = activeDoc;
  // Another document's failure was named here only as news: the tab shown next starts without it (file-failures.js).
  if (previous !== doc) fileFailures.seen();
  if (previous && previous !== doc && !previous.closed) {
    previous.view = captureView();
    // Analysis work for the document that is no longer shown is not wanted any more, nor its analysis worker (it is started again,
    // and given the exact bodies, by the next analysis there); its modeling engine is kept warm.
    previous.kernel.releaseAnalysis();
    previous.kernel.releaseDrawing();
  }
  if (previous !== doc) drawingUI?.reset();
  if (inspectUI?.active) inspectUI.close();
  if (solidAnalysisUI?.active) solidAnalysisUI.close();
  libraryUI?.closeSimilar({ restoreFocus: false });
  setPropertiesBody(null);
  documentList.setActive(doc);
  setActiveDoc(doc);
  setKernelState(doc.kernelState);
  setKernelError(doc.kernelError);
  setKernelDetail(doc.kernelDetail);
  setFlowNotice(null);
  setUnexpectedError('');
  // The progress shown was the other document's: this one's operation (an Open still running) shows its own, as far as it is.
  setRunBegan(0); setRunProgress(null); clearTimeout(runTimer); setRunTimer(null);
  if (doc.progress && editor.state.pending) { setRunBegan(doc.progressSince); setRunProgress(doc.progress); }
  clearSessionState();
  setNotice(doc.engineNotice);
  doc.engineNotice = '';
  applyView(doc.view);
  setHighlighted(undefined);
  setSelectionSignature(undefined);
  render(editor.state);
  if (runProgress) drawProgress();
  if (viewport) {
    if (doc.view?.pose && !doc.fitOnShow) viewport.restoreView(doc.view.pose);
    else if (doc.fitOnShow && editor.state.mesh) viewport.fit();
    else if (homePose) viewport.restoreView(homePose);
  }
  doc.fitOnShow = false;
}
async function activateDocument(doc) {
  if (!doc || doc.closed || !documentList.has(doc)) return { ok: false, reason: '' };
  if (doc === activeDoc) return { ok: true };
  if (switching) return { ok: false, reason: '' };
  setSwitching(true);
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return left; }
    if (doc.closed) return { ok: false, reason: '' };
    showDocument(doc);
    return { ok: true };
  } finally { setSwitching(false); }
}
// A tab for a project on its way in (File > New, Open, Recover): the shown one when `reuse(it)` says so, else a new one after the
// last tab. { doc, created } or { doc: null, reason } when the open command could not be left.
async function openDocumentTab({ reuse = () => false } = {}) {
  if (switching) return { doc: null, reason: '' };
  setSwitching(true);
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return { doc: null, reason: left.reason }; }
    if (reuse(activeDoc)) return { doc: activeDoc, created: false };
    const doc = createDocument();
    documentList.add(doc, { activate: false });
    projectUI?.attach(doc);
    showDocument(doc);
    return { doc, created: true };
  } finally { setSwitching(false); }
}
// Close a tab (its questions were asked by project-ui.js). The shown tab takes its open command with it; its neighbour is shown,
// and closing the last tab leaves a fresh Untitled one. The engine goes, and the recovery copy is deleted.
async function closeDocumentTab(doc) {
  if (!doc || doc.closed || !documentList.has(doc)) return;
  if (doc === activeDoc) {
    cancelAll();
    if (libraryUI?.active) { libraryUI.closeSimilar({ restoreFocus: false }); libraryUI.closeDialog(); }
    let next = closeTarget(documentList.docs, doc, doc);
    if (!next) { next = createDocument(); documentList.add(next, { activate: false }); projectUI?.attach(next); }
    showDocument(next);
  }
  documentList.remove(doc);
  doc.closed = true;
  fileFailures.release(doc.id); // its failures go with it; none becomes the shown tab's own
  if (activeDoc) render(editor.state); // a failure of it named over the shown tab goes now
  drawingUI?.release(doc.editor.state.historyId);
  for (const resolve of doc.readyWaiters.splice(0)) resolve(false);
  doc.kernel.dispose();
  projectUI?.documentChanged();
  await recoveryUI?.release(doc);
}
// The tabs a Ctrl+R / F5 reload brings back (recovery-ui.js), in order: each named at once and marked as waiting for its copy. The
// page's first tab is used for the first of them while it is untouched. Returns [{ doc, summary, saved }] for those with a copy.
function adoptRestoredTabs(entries, activeIndex) {
  const docs = entries.map((entry, index) => {
    let doc = index === 0 && documentList.size === 1 && projectUI.untouched(activeDoc) ? activeDoc : null;
    if (!doc) { doc = createDocument(); documentList.add(doc, { activate: false }); projectUI.attach(doc); }
    if (entry.restoring) {
      doc.restoring = entry.restoring;
      doc.restoringSaved = Boolean(entry.saved);
      doc.restoringStore = entry.store ?? null;
      doc.restoringId = doc.editor.state.documentId; // what the tab held: a restore replaces it only if nothing was accepted since
      Object.assign(doc.project, { name: entry.name, named: Boolean(entry.named), savedName: entry.name });
    }
    return doc;
  });
  const shown = docs[activeIndex] ?? docs[0];
  if (shown && shown !== activeDoc) void activateDocument(shown);
  projectUI.documentChanged();
  if (activeDoc) render(editor.state);
  // A bound tab without a copy (`restoring.fromStore`) comes back from the store: it has no summary.
  return docs.flatMap((doc, index) => (entries[index].restoring ? [{ doc, summary: entries[index].restoring.fromStore ? null : entries[index].restoring, saved: Boolean(entries[index].saved), store: entries[index].store ?? null }] : []));
}
export const documents = {
  get list() { return documentList.docs; },
  get active() { return activeDoc; },
  activate: activateDocument,
  open: openDocumentTab,
  close: closeDocumentTab,
  step: (delta) => { const next = documentList.step(delta); return next ? activateDocument(next) : Promise.resolve({ ok: false, reason: '' }); },
  move: (doc, index) => documentList.move(doc, index),
  whenReady,
  adopt: adoptRestoredTabs,
};
// What a document can take now: the shown one through the command flow's start check; any other one when its editor is idle.
export const documentIdle = (doc) => (doc === activeDoc ? canStartCommand() : !doc.editor.state.pending && !doc.editor.state.draft);
