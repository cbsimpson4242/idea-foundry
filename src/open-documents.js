// The open documents (document tabs): each with its own editor and geometry engine, the `kernel` facade that forwards to the shown
// one, and the hidden documents linked parts build in. main.js creates the first document;
// document-switching.js switches between them.
import { createDocumentList } from './documents.js';
import { dragFrameFits, scheduleDragRender } from './drag-frames.js';
import { createEditor } from './editor.js';
import { CRASHED, createKernelClient } from './kernel-client.js';
import { rememberCommitted } from './remembered-values.js';
import { editor, notice, patternSpeedupUI, projectUI, recoveryUI, setKernelDetail, setKernelError, setKernelState, setNotice, storeUI } from './app-state.js';
import { noteProgress } from './engine-status.js';
import { render } from './render.js';
// What the geometry engine's lifecycle tells the user (kernel-client.js): a restart after a crash, single-threaded mode (once).
const SINGLE_THREAD_TEXT = {
  isolation: 'The geometry engine is running single-threaded, so it is slower: this page is not cross-origin isolated, which the multi-threaded engine needs.',
  fallback: 'The geometry engine is running single-threaded, so it is slower: the multi-threaded engine could not start in this browser.',
};
let singleThreadNoted = false;

// ---- Documents (document tabs) --------------------------------------------------------------------------------------
// Several projects can be open at once, one per tab (Fusion's document tabs; documents.js has the order and its rules,
// project-ui.js the tab strip and the File commands). Every open document has its own editor (Undo/Redo, the timeline marker)
// and its own geometry engine, kept warm while its tab is not shown, so a switch never rebuilds anything: the shown document's
// mesh simply goes to the viewport. A document that is not shown never paints: its editor changes and engine reports reach only
// its tab and its recovery copy (`documentChanged`, `documentKernelState`).
//
// The rest of the app keeps the one `editor` and `kernel` it always had: both forward to the shown document. That keeps every
// module (each holds the references it was built with) untouched, and nothing has to be re-pointed on a switch. What could
// leak across is guarded where it starts: a switch first accepts (or cancels, or refuses) the open command through the command
// flow below, never happens while the shown document is running anything but an Open, and clears the session state (selection,
// hover, notices, Measure and the analyses). Per document it keeps its camera, hidden construction geometry and sketches, and the
// Browser's expanded component nodes (`view`).
export const documentList = createDocumentList();
export let activeDoc = null;
export function setActiveDoc(value) { activeDoc = value; }
let documentSerial = 0;
export let switching = false;
export function setSwitching(value) { switching = value; }
// The camera of a new document: the start-up view.
export let homePose = null;
export function setHomePose(value) { homePose = value; }
const KERNEL_METHODS = ['evaluate', 'inspect', 'faceFeature', 'analyze', 'prepareAnalysis', 'endSession', 'cancelAnalysis', 'dropAnalysis', 'cancel', 'stop', 'restart', 'drawView', 'cancelDrawing', 'releaseDrawing'];
export const kernel = Object.fromEntries(KERNEL_METHODS.map((name) => [name, (...args) => activeDoc.kernel[name](...args)]));
kernel.dispose = () => { for (const doc of documentList.docs) doc.kernel.dispose(); };
export function createDocument() {
  const doc = {
    id: `d${++documentSerial}`, kernel: null, editor: null, kernelState: 'loading', kernelError: '', kernelDetail: {}, readyWaiters: [],
    view: null, fitOnShow: false, restoring: null, restoringSaved: false, restoringStore: null, restoringId: null, engineNotice: '', closed: false, project: null,
    progress: null, progressSince: 0,
  };
  doc.kernel = createKernelClient((state, error, detail) => documentKernelState(doc, state, error, detail), { share: () => storeUI?.geometryShare(doc) ?? null });
  // Only the shown document's progress reaches the status line (noteProgress); another one's Open says nothing until it is shown,
  // and then says how far it is at once (its latest update is kept here until its operation ends: documentChanged).
  const own = createEditor(doc.kernel, (state) => documentChanged(doc, state), {
    onProgress: (update) => {
      if (doc.closed) return;
      const now = performance.now();
      if (!doc.progress) doc.progressSince = now;
      doc.progress = { ...update, at: now };
      patternSpeedupUI?.progress(doc, update);
      if (doc === activeDoc) noteProgress(update);
    },
  });
  // Every committed feature, from any command or module, leaves its values for next time (remembered.js).
  const applyFeature = own.apply;
  own.apply = async (feature, options) => {
    const applied = await applyFeature(feature, options);
    if (applied) { try { rememberCommitted(feature); } catch (error) { console.warn('Idea Foundry: a value could not be remembered', error); } }
    return applied;
  };
  doc.editor = own;
  return doc;
}
// The shown document draws; any other one only updates its tab and its recovery copy.
function documentChanged(doc, state) {
  if (doc.closed) return;
  if (!state.pending) { doc.progress = null; doc.progressSince = 0; patternSpeedupUI?.settled(doc, state); }
  // During a handle drag a new preview of the same command is drawn at the next frame, with the drag (drawDragFrame).
  if (doc === activeDoc) { if (dragFrameFits(state)) scheduleDragRender(); else render(state); return; }
  projectUI?.documentChanged(doc);
  recoveryUI?.observe(doc, state);
  storeUI?.observe(doc, state);
}
// What the geometry engine's lifecycle tells the user (kernel-client.js): a restart after a crash, single-threaded mode (once). A
// document that is not shown keeps its engine's report for when it is; its crash restart is handled the same way.
function documentKernelState(doc, state, error = '', detail = {}) {
  if (doc.closed) return;
  doc.kernelState = state;
  doc.kernelError = error;
  doc.kernelDetail = detail;
  if (state === 'ready' || state === 'error') for (const resolve of doc.readyWaiters.splice(0)) resolve(state === 'ready');
  const restartedText = detail.restarted === 'crash' ? 'The geometry engine stopped unexpectedly and was restarted. The model on screen is unchanged.' : 'The geometry engine was restarted, and the shapes kept on this computer were cleared. The model on screen is unchanged.';
  // The request the crash interrupted said it was restarting; it has.
  if (state === 'ready' && detail.restarted && doc.editor?.state.error === CRASHED) doc.editor.dismissError?.();
  if (doc !== activeDoc) {
    if (state === 'ready' && detail.restarted) doc.engineNotice = detail.restarted === 'crash' ? 'The geometry engine of this document stopped unexpectedly while its tab was in the background and was restarted. The model on screen is unchanged.' : restartedText;
    projectUI?.documentChanged(doc);
    return;
  }
  setKernelState(state);
  setKernelError(error);
  setKernelDetail(detail);
  if (state === 'ready' && detail.restarted) {
    setNotice(restartedText);
  }
  if (state === 'ready' && detail.single && !singleThreadNoted) { singleThreadNoted = true; if (!notice) setNotice(SINGLE_THREAD_TEXT[detail.single]); }
  if (editor) render(editor.state);
}
// Resolves true once `doc`'s engine is ready, false if it stops (or the tab closes) first.
export function whenReady(doc) {
  if (doc.closed) return Promise.resolve(false);
  if (doc.kernelState === 'ready') return Promise.resolve(true);
  if (doc.kernelState === 'error') return Promise.resolve(false);
  return new Promise((resolve) => { doc.readyWaiters.push(resolve); });
}
// A document no tab shows (linked parts build a store project's save in one, parts-ui.js): its own engine and editor, never drawn,
// never in the document list or the recovery copies, and disposed by its user.
export const hiddenDocuments = new Set(); // live, for the step reuse switch
export function createHiddenDocument() {
  let engine = 'loading';
  const waiters = [];
  // Its engine reads the shapes kept on this computer (a part built before comes back without a rebuild) but never writes any: a
  // part built in the background must not push out the kept shapes of the documents the user has open (geometry-cache.js).
  const own = createKernelClient((next) => { engine = next; if (next === 'ready' || next === 'error') for (const resolve of waiters.splice(0)) resolve(next === 'ready'); }, { cacheWrites: false });
  const hidden = createEditor(own, () => {});
  const handle = {
    editor: hidden, kernel: own,
    ready: () => (engine === 'ready' ? Promise.resolve(true) : engine === 'error' ? Promise.resolve(false) : new Promise((resolve) => waiters.push(resolve))),
    stop() { hidden.abort(); },
    dispose() { hiddenDocuments.delete(handle); own.dispose(); for (const resolve of waiters.splice(0)) resolve(false); },
  };
  hiddenDocuments.add(handle);
  return handle;
}
