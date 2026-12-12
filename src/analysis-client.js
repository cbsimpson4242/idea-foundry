// A lazy worker for expensive read-only analyses. Model previews keep their own worker and caches.
//
// The worker keeps one exact-body snapshot: the document of the request it last ran (kernel.js analyze). A request for another
// document needs that snapshot made first. `handover()` (kernel-client.js) asks the modeling engine for its own exact bodies of
// the document (it is given the request's copy of the features); when it has them they are sent along and read in about a second, instead of rebuilding every step here.
//
// Progress (`onProgress`) is what the request is waiting for, in order (analysis-progress.js words it):
//   { phase: 'engine' }     the worker is starting          { phase: 'handover' }  the exact bodies are being copied
//   { phase: 'rebuild', current, total }                     no hand-over: the worker rebuilds step `current` of `total`
//   { phase: 'previous' }   an older calculation is finishing first (the worker runs one at a time)
//   then the analysis's own phases.
// cancel() stops running or waiting work by replacing the worker; an idle worker (and its snapshot) is kept. reset() always replaces
// it. drop(tag) forgets the waiting request of that caller only (a newer answer is already known) and keeps the worker. A worker
// that sends nothing for `stallMs` while it starts is given up on, with a plain message, instead of waiting forever.
import { answerFontRequest } from './sketch-text-font-provider.js';

export const ENGINE_STALL_MS = 60000;
export const ENGINE_STALLED = 'The analysis engine did not start. The model is unchanged; try again, or use Restart geometry engine.';
const DOCUMENT_PHASES = new Set(['preparing', 'handover', 'rebuild']);

export function createAnalysisClient({ createWorker = () => new Worker(new URL('./kernel.worker.js', import.meta.url), { type: 'module' }), stallMs = ENGINE_STALL_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let worker = null;
  let ready = false;
  let disposed = false;
  let generation = 0;
  let nextId = 0;
  let active = null;
  let queued = null;
  // The document the worker's snapshot holds (the last one sent to it), '' when unknown.
  let held = '';
  let stall = null;
  const cancelled = (message = 'Analysis cancelled.') => new Error(message);
  const reject = (request, error) => {
    if (request && !request.settled) { request.settled = true; request.reject(error); }
  };
  const clearStall = () => { if (stall !== null) { clearTimer(stall); stall = null; } };
  const armStall = (current) => {
    clearStall();
    stall = setTimer(() => { stall = null; if (current === generation && !ready) reset(new Error(ENGINE_STALLED)); }, stallMs);
  };
  function reset(error = cancelled()) {
    generation++;
    ready = false;
    held = '';
    clearStall();
    worker?.terminate();
    worker = null;
    reject(active, error);
    reject(queued, error);
    active = queued = null;
  }
  // Running or waiting work is stopped (only a new worker can interrupt OCCT); an idle worker keeps its prepared document.
  function cancel(error = cancelled()) {
    if (!active && !queued) return;
    reset(error);
  }
  // A stage without a count is told once (a starting engine reports often; the panel's words would not change).
  const tell = (request, update) => {
    if (!request || request.settled || (update.current === undefined && request.told === update.phase)) return;
    request.told = update.phase;
    request.onProgress?.(update);
  };
  // What the waiting request is waiting for, before it reaches the worker.
  function report() {
    if (!queued || queued.settled) return;
    if (!ready) tell(queued, { phase: 'engine' });
    else if (queued.hand?.pending) tell(queued, { phase: 'handover' });
    else if (active) tell(queued, active.prepare && active.key === queued.key ? { phase: 'preparing' } : { phase: 'previous' });
  }
  function drain() {
    if (!ready || active || !queued || disposed || queued.hand?.pending) return;
    active = queued; queued = null;
    const bodies = active.hand?.bodies ?? null;
    if (active.hand) active.hand.bodies = null; // its buffers move to the worker
    held = active.key;
    const message = { id: active.id, kind: 'analysis', features: active.features, request: active.request };
    if (bodies) message.bodies = bodies;
    worker.postMessage(message, bodies ? bodies.flatMap((item) => (item.brep ? [item.brep.buffer] : [])) : []);
  }
  function start() {
    const current = generation;
    try { worker = createWorker(); }
    catch (error) { reset(error); return; }
    armStall(current);
    worker.onerror = (event) => { if (current === generation) reset(new Error(`Analysis worker failed: ${event.message}`)); };
    worker.onmessage = ({ data }) => {
      if (current !== generation) return;
      if (data.type === 'progress' || data.type === 'compiled') { if (!ready) { armStall(current); report(); } return; }
      if (data.type === 'ready') { clearStall(); ready = true; report(); drain(); return; }
      if (data.type === 'fatal') { reset(new Error(data.error)); return; }
      // The engine needs fonts for sketch text: the page sends them (sketch-text-font-provider.js).
      if (data.type === 'font-request') { answerFontRequest(worker, data.files); return; }
      if (!active || data.id !== active.id) return;
      if (data.progress) {
        if (!active.settled) tell(active, data.progress);
        // A superseded calculation still runs: the waiting request hears about the document it shares, else that it waits.
        else if (queued) tell(queued, DOCUMENT_PHASES.has(data.progress.phase) && queued.key === active.key ? data.progress : { phase: 'previous' });
        return;
      }
      const request = active;
      active = null;
      if (data.error) held = '';
      if (!request.settled) {
        request.settled = true;
        if (data.error) request.reject(Object.assign(new Error(data.error), data.stale ? { stale: true } : {}));
        else request.resolve(data.analysis);
      }
      report();
      drain();
    };
  }
  // Queue `request` (superseding whatever waits or runs), handing the modeling engine's bodies over unless the worker will
  // already hold this document by the time it runs.
  function enqueue(snapshot, { onProgress, handover, prepare = false, tag = null }, resolve, rejectRequest) {
    const key = JSON.stringify(snapshot.features);
    const previous = queued;
    reject(queued, cancelled('Analysis superseded by a newer request.'));
    reject(active, cancelled('Analysis superseded by a newer request.'));
    const request = { id: ++nextId, ...snapshot, key, prepare, tag, onProgress, resolve, reject: rejectRequest, settled: false, hand: null };
    const holds = (active ? active.key : worker ? held : '') === key;
    if (previous?.key === key && previous.hand) request.hand = previous.hand;
    else if (handover && !holds) {
      const hand = request.hand = { pending: true, bodies: null };
      Promise.resolve(snapshot.features).then(handover).then((answer) => { hand.bodies = answer?.bodies ?? null; }, () => { hand.bodies = null; })
        .finally(() => { hand.pending = false; report(); drain(); });
    }
    queued = request;
    if (!worker) start();
    report();
    drain();
  }
  const copy = (features, request) => ({ features: structuredClone(features), request: structuredClone(request) });
  return {
    // `tag` names the caller, for drop().
    analyze(features, request, { onProgress, handover, tag = null } = {}) {
      if (disposed) return Promise.reject(new Error('Analysis client is disposed.'));
      return new Promise((resolve, rejectRequest) => {
        let snapshot;
        try { snapshot = copy(features, request); }
        catch (error) { rejectRequest(error); return; }
        enqueue(snapshot, { onProgress, handover, tag }, resolve, rejectRequest);
      });
    },
    // Make the worker hold `features` ahead of the first request (an Inspect panel opened). Never displaces real work, and does
    // nothing when that document is already held or on its way.
    prepare(features, { handover } = {}) {
      if (disposed || queued) return;
      let snapshot;
      try { snapshot = copy(features, { op: 'prepare' }); } catch { return; }
      const key = JSON.stringify(snapshot.features);
      if (active ? active.key === key : worker && held === key) return;
      if (active) return; // real work is running; its own successor prepares what it needs
      enqueue(snapshot, { handover, prepare: true }, () => {}, () => {});
    },
    cancel,
    // The request `tag` still has waiting is no longer wanted (its answer is already known): it is dropped without touching the
    // worker, its prepared document or a calculation already running (which finishes privately, as a superseded one does). One
    // that carries a hand-over is kept: the document it brings is still wanted.
    drop(tag) {
      if (!queued || queued.tag === null || queued.tag !== tag || queued.hand) return;
      reject(queued, cancelled('Analysis superseded by a newer request.'));
      queued = null;
    },
    reset,
    dispose() { disposed = true; reset(); },
  };
}
