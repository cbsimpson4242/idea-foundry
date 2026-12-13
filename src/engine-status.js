// The geometry engine in the status line: how far a long operation is, the busy spinner, Stop, Restart, Rebuild from Scratch and
// Rebuild Only What Changed. main.js calls installEngineStatus() where these listeners used to be registered.
import { REDRAW_MS, nextDetailChange, progressDetail } from './evaluation-progress.js';
import { setStatusWritten, setUnexpectedError, statusWritten } from './message-routing.js';
import { activeDoc, documentList, hiddenDocuments, kernel } from './open-documents.js';
import { restartEngines, stepReuseEnabled } from './step-reuse-setting.js';
import { status } from './app-elements.js';
import { render } from './app-hooks.js';
import { drawingUI, editor, kernelDetail, kernelState, setNotice } from './app-state.js';
const $ = (selector) => document.querySelector(selector);
// Long operations (editor.js abort): the status line says what is running and that Esc stops it; a Stop button joins it once the
// operation has run for STOP_DELAY_MS (quick ones never flash it). Restart appears when the engine is in an error state Restart can fix.
const stopButton = $('#kernel-stop');
const restartButton = $('#kernel-restart');
const STOP_DELAY_MS = 1000;
const OPERATION_TEXT = { rebuild: 'Rebuilding from scratch', undo: 'Undoing', redo: 'Redoing', marker: 'Moving the timeline marker', rename: 'Renaming', suppress: 'Suppressing', unsuppress: 'Unsuppressing', delete: 'Deleting', parameters: 'Applying the parameter change', change: 'Rebuilding the model', apply: 'Applying', open: 'Opening the project', export: 'Exporting' };
export const STOPPED_TEXT = { rebuild: 'Rebuild from scratch', undo: 'Undo', redo: 'Redo', marker: 'the timeline marker move', rename: 'Rename', suppress: 'Suppress', unsuppress: 'Unsuppress', delete: 'Delete', parameters: 'the parameter change', change: 'the change', apply: 'applying the command', open: 'opening the project', export: 'the export', preview: 'the preview' };
// How far it is (evaluation-progress.js): `runProgress` is the latest update of the pending operation, `runBegan` when it started.
// An update redraws only the status line (never the whole page), at most every REDRAW_MS; one timer covers what changes by itself
// (the count appearing, a slow step being named).
export let runProgress = null, runBegan = 0, runDrawn = 0, runTimer = null, runTimerAt = 0;
export function setRunProgress(value) { runProgress = value; }
export function setRunBegan(value) { runBegan = value; }
export function setRunTimer(value) { runTimer = value; }
// The step's name as the timeline gives it, from the document being built (the editor puts it in the update).
const stepName = (id) => (runProgress?.featureId === id ? runProgress.label ?? '' : '');
export const pendingText = (state) => {
  const detail = progressDetail(runProgress, { now: performance.now(), began: runBegan, name: stepName });
  return `${OPERATION_TEXT[state.operation] ?? 'Rebuilding the model'}…${detail ? ` ${detail}` : ''} · Esc stops it`;
};
export function trackPending(state) {
  const running = Boolean(state.pending && !state.draft && !state.exporting);
  if (running && !runBegan) runBegan = performance.now();
  if (!running) { runBegan = 0; runProgress = null; clearTimeout(runTimer); runTimer = null; }
}
export function drawProgress() {
  clearTimeout(runTimer); runTimer = null;
  if (!editor || !runBegan) return;
  const state = editor.state;
  // Only while the status line shows the pending operation: anything else that owns it (an error, a notice) is left alone.
  const hint = statusWritten.pendingHint;
  const shown = hint === null || hint === undefined ? null : pendingText(state) + hint;
  if (shown !== null && status.textContent !== shown) {
    status.textContent = shown; status.title = shown;
    setStatusWritten({ ...statusWritten, text: shown.trim() });
  }
  runDrawn = performance.now();
  const next = nextDetailChange(runProgress, { now: runDrawn, began: runBegan });
  if (next !== null) { runTimerAt = Math.max(runDrawn + REDRAW_MS, next); runTimer = setTimeout(drawProgress, runTimerAt - runDrawn); }
}
// The Drawing workspace's views computing change only its status words: while the line shows them they are rewritten in place, so
// a sheet of many views keeps its frames for panning and zooming; anything else on the line (an error, a notice) gets a full render.
export function drawingStatusChanged() {
  const hint = statusWritten.drawingHint;
  if (!drawingUI?.active || hint === null || hint === undefined) { render(editor.state); return; }
  const text = drawingUI.statusText() + hint;
  if (status.textContent !== text) { status.textContent = text; status.title = text; setStatusWritten({ ...statusWritten, text: text.trim() }); }
}
export function noteProgress(update) {
  if (!runBegan) return;
  const now = performance.now();
  runProgress = { ...update, at: now };
  const due = Math.max(now, runDrawn + REDRAW_MS);
  if (runTimer !== null && runTimerAt <= due) return;
  clearTimeout(runTimer); runTimer = null;
  if (due <= now) drawProgress();
  else { runTimerAt = due; runTimer = setTimeout(drawProgress, due - now); }
}
export function loadingText() {
  const { loaded = 0, total = 0 } = kernelDetail.progress ?? {};
  // A compressed download reports fewer bytes than it delivers: then only the amount so far is shown.
  const amount = !loaded ? '' : total >= loaded ? ` ${Math.round((loaded / total) * 100)}%` : ` ${(loaded / 1048576).toFixed(1)} MB`;
  return `${kernelDetail.restarting ? 'Restarting' : 'Loading'} geometry engine…${amount}`;
}
// ---- Busy -----------------------------------------------------------------------
// The engine is working: the status line's text says what runs from the start; once it has run for BUSY_DELAY_MS (a preview that
// takes longer than a moment, Confirming, Undo, a marker move, Open, an export) `data-busy` shows the small spinner too, so quick
// previews never flicker it. `data-state="working"` keeps its meaning (what is on screen is not the exact result yet).
const BUSY_DELAY_MS = 300;
let busySince = 0;
let busyTimer = null;
function syncBusy(busy) {
  if (!busy) {
    busySince = 0;
    clearTimeout(busyTimer);
    busyTimer = null;
    if (status.dataset.busy) delete status.dataset.busy;
    return;
  }
  const now = performance.now();
  if (!busySince) {
    busySince = now;
    busyTimer = setTimeout(() => { busyTimer = null; if (busySince) status.dataset.busy = 'true'; }, BUSY_DELAY_MS);
  } else if (now - busySince >= BUSY_DELAY_MS) status.dataset.busy = 'true';
}
let stopTimer = null;
export function syncEngineActions(state) {
  const busy = kernelState === 'ready' && (state.pending || state.previewPending);
  syncBusy(kernelState === 'ready' && Boolean(state.pending || state.previewPending || state.exporting));
  if (!busy) { clearTimeout(stopTimer); stopTimer = null; stopButton.hidden = true; }
  else if (stopButton.hidden && stopTimer === null) stopTimer = setTimeout(() => { stopTimer = null; stopButton.hidden = false; status.dataset.stoppable = 'true'; }, STOP_DELAY_MS);
  restartButton.hidden = !(kernelState === 'error' && kernelDetail.restartable);
  status.dataset.stoppable = String(!stopButton.hidden);
}
// Stop the running operation: nothing is changed (editor.js abort). An open command stays open.
export function stopOperation() {
  const stopped = editor.abort();
  if (!stopped) return false;
  setNotice(`Stopped ${STOPPED_TEXT[stopped] ?? 'the operation'}. Nothing was changed.`);
  render(editor.state);
  return true;
}
function restartKernel() {
  // The restart answers what was waiting with "cancelled"; abort then leaves the editor as it was before those requests.
  kernel.restart();
  editor.abort();
  setNotice('');
  setUnexpectedError('');
  render(editor.state);
}
// Rebuild from scratch: every step built again on a fresh engine, reading neither the shapes kept on this computer nor shapes shared
// through the project store (kernel-client.js rebuild; geometry-share.js). The model and its history are kept.
function rebuildFromScratch() {
  if (editor.state.pending || editor.state.draft) { setNotice('Finish the current command before rebuilding from scratch.'); render(editor.state); return; }
  activeDoc.kernel.rebuild();
  drawingUI?.rebuilt();
  setNotice('');
  void editor.rebuildModel().then((ok) => { if (ok) { setNotice('Rebuilt from scratch: every step was built again here.'); render(editor.state); } });
  render(editor.state);
}
export function installEngineStatus() {
  stopButton.addEventListener('click', () => { stopOperation(); });
  restartButton.addEventListener('click', restartKernel);
  $('#restart-kernel').addEventListener('click', restartKernel);
  // Engine > Rebuild Only What Changed (step-reuse-setting.js): either way every engine of the page restarts (every document's, and the
  // hidden ones building linked parts), so none keeps checkpoints or kept-shape writes of the other setting.
  const stepReuseToggle = $('#step-reuse-toggle');
  const showStepReuse = () => stepReuseToggle.setAttribute('aria-checked', String(stepReuseEnabled()));
  showStepReuse();
  stepReuseToggle.addEventListener('click', () => {
    restartEngines(!stepReuseEnabled(), [...documentList.docs.map((doc) => ({ kernel: doc.kernel, abort: () => doc.editor.abort() })), ...[...hiddenDocuments].map((hidden) => ({ kernel: hidden.kernel, abort: () => hidden.stop() }))]);
    showStepReuse();
    setUnexpectedError('');
    setNotice(stepReuseEnabled() ? 'Rebuild Only What Changed is on.' : 'Rebuild Only What Changed is off: every change now rebuilds every step.');
    render(editor.state);
  });
  $('#rebuild-from-scratch').addEventListener('click', rebuildFromScratch);
}
