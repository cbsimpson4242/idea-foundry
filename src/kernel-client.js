import { createDisplayExchange } from './preview-display.js';
import { createAnalysisClient } from './analysis-client.js';
import { dropGeometryCache } from './geometry-cache.js';
import { stepReuseEnabled, withStepReuse } from './step-reuse-setting.js';
import { answerFontRequest } from './sketch-text-font-provider.js';

// The modeling worker. Its checkpoints (kernel.js createDocumentEvaluator) exist only inside it, so it is replaced only when it
// is in the way:
// - cancel() abandons the replies being waited for (their callers are told at once; a late reply is dropped) and keeps the
//   worker. The worker answers in order, so any later reply means an abandoned request has finished. One still running after
//   GRACE_MS gets the worker replaced as soon as something is waiting for it: requests sent meanwhile wait behind it and move to
//   the new worker. While nothing waits, the worker is left to finish (its checkpoints are worth more than an idle restart).
//   2 s: most previews finish well inside it, and it is about what a fresh engine needs to start (compile and initialize) before
//   it must also rebuild every step from the start, so waiting never costs much more than replacing would.
// - A request with a `signal` of its own (Speed Up Pattern's check, pattern-speedup-session.js) is cancelled by that signal only,
//   in the same way (abandoned, the worker kept unless something waits behind it after GRACE_MS), never by cancel(). It is never
//   sent again to a replacement worker (it would start over from cold unseen): a replacement while it runs rejects it with `replaced`.
//   While a request still wanted is ahead of every abandoned one, the worker is busy with it, so the grace period starts again.
//   So it does while the worker waits for a font file the page is still fetching (sketch-text-font-loader.js): it is not hung, and
//   a new worker would only wait for the same file. The fetch gives up by itself when it stalls (sketch-text-font-fetch.js).
// - stop() replaces the worker at once (the user asked to stop a long operation); requests sent while it starts wait for it.
// - A crash after start-up (an `error` event, or `fatal`: the instance is unusable, kernel-failure.js) rejects what was waiting
//   and restarts the worker once by itself. If that fails too, or the restarted worker crashes before it answers anything, the
//   client stays in the error state until restart().
// - Start-up times out only when it stalls: the worker reports download progress, compilation and ready (kernel.worker.js),
//   and each report restarts the clock, so a slow link never trips it.
// onState(state, error, detail): state is 'loading' | 'ready' | 'error'. detail: { progress: { loaded, total } } while loading;
// on ready { execution, single: '' | 'isolation' | 'fallback', restarted: '' | 'crash' | 'manual' }; on error { restartable, updated }.
export const GRACE_MS = 2000;
const FIRST_WORD_MS = 30000; // the worker script and its modules load before it can say anything
const STALL_MS = 30000; // no download progress for this long
const INIT_MS = { parallel: 20000, single: 40000 }; // compiled, not yet ready (the parallel build also starts its threads)
export const CANCELLED = 'Evaluation cancelled.';
const NOT_READY = 'The geometry engine is not ready yet. Please wait a moment.';
export const CRASHED = 'The geometry engine stopped unexpectedly and is being restarted. The model on screen is unchanged; try again in a moment.';
// render.js shows reload.js updatedText() in its place, which knows whether Ctrl+R would bring unsaved work back.
const UPDATED = 'The app was updated. Save your work, then press Ctrl+R to reload.';
export const REPLACED = 'The geometry engine was replaced while it was busy.';

// `cacheWrites: false`: this engine reads the shapes kept on this computer but never writes or evicts any (geometry-cache.js): the
// engines of hidden documents (open-documents.js createHiddenDocument) that build linked parts in the background.
// `share()`: the store project whose shared geometry this engine reads and adds to ({ project, machine, save, command } or null;
// geometry-share.js), asked before every evaluation and by `shareChanged()`, and told to the worker when it changes (and to every new
// worker). A project whose fetched shapes stopped an engine ({ shared: { crashed } }), or that was rebuilt from scratch, is fetched
// for no more in this page (`fetch: false`, for every document's engine).
// An engine reading shapes it fetched ({ shared: { reading } } until { shared: { read } }) that the user stops (Stop, Restart) is
// named in `stopped`, one the page closes or replaces on its own account (Rebuild from scratch, closing the document, the step
// reuse switch, the replacement after a cancel the engine did not answer within the grace period or before the next request) in
// `closed`, one that crashed or became unusable in `crashed`, to every later engine: geometry-share.js then knows
// why its mark is still up (a read stopped twice is one that hangs: that browser skips the entry). None is ever told to the store.
// Either way this page fetches that project's shapes no more (a hang the user stopped would only come back).
const noFetch = new Set();
const stoppedReads = new Set();
const closedReads = new Set();
const crashedReads = new Set();
const MAX_READS = 64;
const remember = (set, sha) => { set.add(sha); for (const old of [...set].slice(0, Math.max(0, set.size - MAX_READS))) set.delete(old); };
export function createKernelClient(onState, { graceMs = GRACE_MS, cacheWrites = true, share = null } = {}) {
  const analysis = createAnalysisClient();
  // Drawing views (drawing-compute.js) have their own analysis worker, started on first use, so a sheet's views never displace an
  // Inspect analysis or wait behind one.
  let drawing = null;
  const timed = typeof location !== 'undefined' && new URLSearchParams(location.search).has('timing');
  const cacheOptions = globalThis.__geometryCacheOptions ?? null;
  const isolated = Boolean(globalThis.crossOriginIsolated);
  let worker = null;
  let ready = false;
  // A deliberate replacement (stop, grace expiry): requests wait in `outbox` for the new worker instead of being refused.
  let queueing = false;
  let outbox = [];
  let disposed = false;
  let single = false;
  let fellBack = false;
  let restarting = '';
  let crashRestarts = 0; // automatic restarts since the engine last answered a request
  let startupTimer, graceTimer = null;
  // Font requests of the current worker the page has not answered yet (sketch-text-font-provider.js).
  let fontWaits = 0;
  // An abandoned request outlived the grace period while nothing was waiting: the worker goes when the next request needs it.
  let overdue = false;
  const exchange = createDisplayExchange();
  let nextId = 0;
  let generation = 0;
  // The step reuse switch as this engine started with it (step-reuse-setting.js): it changes only with restart().
  let reuse = stepReuseEnabled();
  let scratch = false; // Rebuild from scratch: the next accepted evaluation reads no kept or shared shapes
  let shared; // the share configuration this worker was last told (JSON), undefined for none yet
  let reading = null; // { sha256, project } of the fetched entry this worker is reading, or null
  const requests = new Map();
  const abandoned = new Set();
  const reject = (request, message, extra) => request.reject(Object.assign(new Error(message), extra));
  const rejectRequests = (message, extra = {}) => {
    for (const request of requests.values()) reject(request, message, extra);
    requests.clear();
    outbox = [];
  };
  const arm = (ms, current) => {
    clearTimeout(startupTimer);
    startupTimer = setTimeout(() => lost(current, 'it took too long to start'), ms);
  };
  // `how` the worker goes: 'stopped' by the user, 'closed' by the page, or 'crashed' (it failed by itself: lost).
  const terminate = (how) => {
    if (reading) { remember(how === 'crashed' ? crashedReads : how === 'stopped' ? stoppedReads : closedReads, reading.sha256); if (reading.project) noFetch.add(reading.project); }
    reading = null;
    clearTimeout(startupTimer);
    clearTimeout(graceTimer);
    graceTimer = null;
    overdue = false;
    abandoned.clear();
    fontWaits = 0;
    generation++;
    shared = undefined;
    ready = false;
    worker?.terminate();
    worker = null;
  };
  const post = (message) => {
    if (ready) worker.postMessage(message);
    else if (queueing) outbox.push(message);
  };
  // The engine answered request `id`: every request sent before it has finished too.
  const answered = (id) => {
    for (const old of abandoned) if (old <= id) abandoned.delete(old);
    if (!abandoned.size) { overdue = false; if (graceTimer !== null) { clearTimeout(graceTimer); graceTimer = null; } }
  };
  // Replace the worker on purpose. The requests still wanted are sent again to the new one (in order) once it is ready, except one
  // with a signal of its own that this worker had already been given. `how`: 'stopped' by the user (Stop), else the page's own
  // replacement of an engine still busy with an abandoned request ('closed': a cancel or a newer request is not a stop).
  const replace = (how = 'closed') => {
    for (const [id, request] of requests) if (request.own && request.on === generation) { requests.delete(id); reject(request, REPLACED, { replaced: true }); }
    const waiting = [...requests.entries()].sort(([a], [b]) => a - b).map(([, request]) => request.message);
    terminate(how);
    queueing = true;
    outbox = waiting;
    start();
  };
  // A new worker could not start (or crashed before it answered anything after a crash restart).
  const startFailed = async (current, detail, scriptError) => {
    if (!single && isolated) { single = true; fellBack = true; start(); return; }
    const wasRestarting = restarting;
    rejectRequests(`The geometry engine could not start: ${detail}.`);
    queueing = false;
    restarting = '';
    // A worker script that is no longer there: the installed release was replaced while this page was open.
    const updated = scriptError && await appReplaced();
    if (current !== generation - 1 || disposed || worker) return;
    onState('error', updated ? UPDATED : `The geometry engine could not ${wasRestarting ? 'be restarted' : 'start'}: ${detail}. Save your work, then use Restart geometry engine.`, { restartable: !updated, updated });
  };
  const lost = (current, detail, scriptError = false) => {
    if (current !== generation) return;
    const wasReady = ready;
    terminate('crashed');
    if (!wasReady) { void startFailed(current, detail, scriptError); return; }
    rejectRequests(CRASHED, { crashed: true });
    queueing = false;
    if (crashRestarts >= 1) {
      onState('error', `The geometry engine stopped unexpectedly again (${detail}). The model on screen is unchanged. Save your work, then use Restart geometry engine.`, { restartable: true });
      return;
    }
    crashRestarts++;
    restarting = 'crash';
    onState('loading', '', { restarting: true });
    start();
  };
  const start = () => {
    const current = generation;
    try {
      worker = new Worker(new URL('./kernel.worker.js', import.meta.url), { type: 'module', name: single ? 'occt-single' : 'occt-model' });
    } catch (error) {
      worker = null;
      setTimeout(() => lost(current, error instanceof Error ? error.message : String(error), true));
      return;
    }
    arm(FIRST_WORD_MS, current);
    worker.onerror = (event) => lost(current, event?.message ? `the worker failed (${event.message})` : 'the worker script could not be loaded or run', !ready);
    worker.onmessage = ({ data }) => {
      if (current !== generation) return;
      if (data.type === 'progress' || data.type === 'compiled') {
        if (ready) return;
        arm(data.type === 'compiled' ? INIT_MS[single || !isolated ? 'single' : 'parallel'] : STALL_MS, current);
        if (data.type === 'progress' && !queueing) onState('loading', '', { progress: { loaded: data.loaded, total: data.total }, restarting: Boolean(restarting) });
        return;
      }
      if (data.type === 'ready') {
        clearTimeout(startupTimer);
        ready = true;
        // The geometry cache's settings (geometry-cache.js): read-only for a hidden document's engine; tests also set the threshold
        // and an engine key of their own. Sent before any request, so the first evaluation already sees them.
        // With step reuse off the engine keeps its kept shapes apart from those built with it (`plain`).
        if (cacheOptions || !cacheWrites || !reuse) worker.postMessage({ kind: 'cache-config', config: { ...cacheOptions, ...(cacheWrites ? {} : { readOnly: true }), ...(reuse ? {} : { plain: true }) } });
        tellShare();
        const sending = outbox;
        outbox = [];
        queueing = false;
        for (const message of sending) { worker.postMessage(message); const request = requests.get(message.id); if (request) request.on = current; }
        const restarted = restarting;
        restarting = '';
        onState('ready', '', { execution: data.execution, single: data.execution === 'single-cpu' ? (fellBack ? 'fallback' : 'isolation') : '', restarted });
        return;
      }
      if (data.type === 'fatal') return lost(current, data.error.replace(/^The geometry engine failed: /, ''));
      // The engine needs fonts for sketch text: the page sends them (sketch-text-font-provider.js).
      if (data.type === 'font-request') {
        fontWaits++;
        void answerFontRequest(worker, data.files).then(() => { if (current === generation) fontWaits--; });
        return;
      }
      // What the geometry cache did (geometry-cache.js), kept for benchmarks and tests only.
      if (data.type === 'cache') {
        const note = data.note?.shared;
        if (typeof note?.reading?.sha256 === 'string') reading = { sha256: note.reading.sha256, project: String(note.reading.project ?? '') };
        if (typeof note?.read?.sha256 === 'string' && note.read.sha256 === reading?.sha256) reading = null;
        if (note?.crashed?.project) { noFetch.add(note.crashed.project); tellShare(); }
        if (timed || cacheOptions) (globalThis.__geometryCacheLog ??= []).push({ at: performance.now(), ...data.note });
        return;
      }
      // The development self-check of step reuse (step-reuse-setting.js): a difference from a full replay is an error in the console;
      // every check is kept on the page for tests.
      if (data.type === 'step-reuse-check') {
        (globalThis.__stepReuseChecks ??= []).push(data);
        if (!data.ok) console.error(`Step reuse self-check: the incremental result of ${data.steps} steps (${data.reused} reused) differs from a full replay at ${data.path}${data.error ? ` (${data.error})` : ''}. Turn off Engine > Rebuild Only What Changed to work with plain replays.`);
        return;
      }
      // How far a running evaluation is: it has not finished (an abandoned one is still running), so this answers nothing.
      if (data.progress) { requests.get(data.id)?.onProgress?.(data.progress); return; }
      answered(data.id);
      const request = requests.get(data.id);
      if (!request) return;
      requests.delete(data.id);
      crashRestarts = 0;
      if (data.error) request.reject(Object.assign(new Error(data.error), { featureId:data.featureId,...(data.stale?{stale:true}:{}) }));
      else {
        if (request.display) data.mesh = request.display.finish(data.mesh);
        const timing = (data.mesh?.mesh ?? data.mesh)?.timing;
        if (timing?.postedAt) { timing.transferMs = performance.timeOrigin + performance.now() - timing.postedAt; (globalThis.__kernelTimings ??= []).push(timing); }
        // `?timing` (benchmarks): the last model the engine sent, so runs can be compared body by body.
        if (timed && !request.inspect && data.mesh) globalThis.__kernelLastMesh = data.mesh?.mesh ?? data.mesh;
        request.resolve(request.inspect ? data.inspect : data.mesh);
      }
    };
  };
  const send = (message, { signal = null, ...extra } = {}) => {
    if (disposed) return Promise.reject(new Error('The geometry engine is closed.'));
    if (signal?.aborted) return Promise.reject(Object.assign(new Error(CANCELLED), { cancelled: true }));
    if (!ready && !queueing) return Promise.reject(new Error(NOT_READY));
    // The worker is still busy with a request abandoned more than a grace period ago: this one does not wait for it.
    if (overdue && abandoned.size && !fontWaits) replace();
    return new Promise((resolve, rejectRequest) => {
      const id = ++nextId;
      // A queued message is copied now: the caller may change its document before the new worker is ready.
      const request = { resolve, reject: rejectRequest, message: ready ? { id, ...message } : structuredClone({ id, ...message }), ...extra, own: Boolean(signal), on: ready ? generation : null };
      requests.set(id, request);
      post(request.message);
      signal?.addEventListener('abort', () => abandon([id]), { once: true });
    });
  };
  // The worker hears the share configuration before the request that follows (in order: the outbox, or the ready worker).
  const tellShare = () => {
    if (!share || (!ready && !queueing)) return;
    let text = 'null';
    try {
      const config = share() ?? null;
      const reads = { ...(stoppedReads.size ? { stopped: [...stoppedReads] } : {}), ...(closedReads.size ? { closed: [...closedReads] } : {}), ...(crashedReads.size ? { crashed: [...crashedReads] } : {}) };
      text = JSON.stringify(config?.project ? { ...config, ...(noFetch.has(config.project) ? { fetch: false } : {}), ...reads } : config);
    } catch { text = 'null'; }
    if (text === shared) return;
    shared = text;
    post({ kind: 'geometry-share', config: JSON.parse(text) });
  };
  // Abandon the replies of requests `ids` (cancel(), or a request's own signal). See the header for what happens to the worker.
  const abandon = (ids) => {
    const earliest = abandoned.size ? Math.min(...abandoned) : Infinity;
    for (const id of ids) {
      const request = requests.get(id);
      if (!request) continue;
      requests.delete(id);
      if (ready) abandoned.add(id);
      reject(request, CANCELLED, { cancelled: true });
    }
    outbox = outbox.filter((message) => message.id === undefined || requests.has(message.id));
    // The grace period runs from when the request the worker is busy with was abandoned.
    if (abandoned.size && Math.min(...abandoned) < earliest) { clearTimeout(graceTimer); graceOver(); }
  };
  const graceOver = () => {
    graceTimer = setTimeout(() => {
      graceTimer = null;
      if (!abandoned.size) return;
      if (fontWaits > 0) { graceOver(); return; }
      if (!requests.size) { overdue = true; return; }
      if (Math.min(...requests.keys()) < Math.min(...abandoned)) graceOver();
      else replace();
    }, graceMs);
  };
  // The modeling engine's exact bodies of `features` for the analysis worker, or null (brep-transfer.js; kernel.worker.js).
  const handover = (features) => send({ kind: 'exact-bodies', features }, { inspect: true }).catch(() => null);
  onState('loading', '', {});
  start();
  return {
    // Whether this engine reuses step results (the switch as it was when the engine last started).
    get stepReuse() { return reuse; },
    // `features` is the resolved document (each feature carries its concrete `plane`). `options` pass through to the worker's
    // evaluator as they are: `preview`, `session`, `inferProfileOperation` (with `inferTargets` and `keepOperation`), `export`, and `accepted` (the editor's accepted document,
    // whose result the worker keeps for Inspect and Export until the next accepted one; kernel.js createDocumentEvaluator).
    // `onProgress(update)` (never for a preview) hears how far the evaluation is while it runs (evaluation-progress.js).
    evaluate(features, options, { onProgress = null, shown = null } = {}) {
      // `?timing` in the page address (benchmarks only) asks the kernel where each evaluation's time went (kernel.js timing).
      if (timed && (ready || queueing)) { options = { ...options, timing: true }; globalThis.__kernelRequests = (globalThis.__kernelRequests ?? 0) + 1; (globalThis.__kernelRequestLog ??= []).push({ at: performance.now(), stack: new Error().stack }); }
      if (onProgress) options = { ...options, progress: true };
      // The step reuse switch, read now: turning it off needs no rebuild of the app (step-reuse-setting.js).
      options = withStepReuse(options, Boolean(import.meta.env?.DEV), reuse);
      if (scratch && options?.accepted && options.preview !== true && !options.inferProfileOperation && !options.export) { options = { ...options, fromScratch: true }; scratch = false; }
      tellShare();
      const display = exchange(options, shown);
      return send({ features, options: display?.options ?? options }, { onProgress, display });
    },
    // Inspect > Measure: an exact query about `features` (the resolved accepted document). It shares the worker with
    // evaluate but has its own reply path: a late or cancelled answer can never be mistaken for a mesh.
    inspect(features, query) {
      return send({ kind: 'inspect', features, request: query }, { inspect: true });
    },
    // Pattern > Features: which step of `features` (the resolved document before the pattern) made a face ({ body, face, n, center }),
    // or the faces a step made ({ feature }). Same reply path as inspect. -> { feature, faces } | { reason, features }
    faceFeature(features, query) {
      return send({ kind: 'face-feature', features, request: query }, { inspect: true });
    },
    // Speed Up Pattern: `baseline` and `candidate` (resolved documents) built and compared exactly (kernel.js patternSpeedup).
    // `request`: { patterns, appearances }. -> { ok, problems, combined, failed, ms }
    // `signal` cancels it (and only it; cancel() leaves it running). A replacement of the worker while it runs rejects it with `replaced`.
    patternSpeedup(baseline, candidate, request = {}, { signal = null } = {}) {
      return send({ kind: 'pattern-speedup', features: candidate, request: { ...request, baseline } }, { inspect: true, signal });
    },
    // Which worker serves the requests now: it changes whenever the worker is replaced or restarted.
    get engine() { return generation; },
    // Analysis cancellation never replaces the modeling worker or loses its preview cache. The analysis worker takes this
    // engine's exact bodies of `features` when it holds them (exactBodies: a read-only reply, never a replay), so it does not
    // rebuild a document that is already built; it rebuilds only when they are not here.
    analyze(features, request, options = {}) {
      if (!ready && !queueing) return Promise.reject(new Error(NOT_READY));
      return analysis.analyze(features, request, { ...options, handover });
    },
    // An Inspect panel opened: the analysis worker starts and takes the document now, so the first answer waits only for itself.
    prepareAnalysis(features) {
      if (disposed || (!ready && !queueing)) return;
      analysis.prepare(features, { handover });
    },
    // The editor's edit session ended: the worker releases that session's input checkpoint. Nothing replies. It queues behind
    // an abandoned evaluation like any request.
    endSession(session) { post({ kind: 'end-session', session }); },
    cancelAnalysis() { analysis.cancel(); },
    // One drawing view's line work (drawing-kernel.js), in the drawing worker; cancelDrawing stops it, releaseDrawing lets the worker go.
    drawView(features, request, options = {}) {
      if (!ready && !queueing) return Promise.reject(new Error(NOT_READY));
      drawing ??= createAnalysisClient();
      return drawing.analyze(features, request, { ...options, handover });
    },
    cancelDrawing() { drawing?.cancel(new Error('Drawing views stopped.')); },
    releaseDrawing() { drawing?.dispose(); drawing = null; },
    // The document's tab is no longer shown (document-switching.js): its analysis worker, and the exact bodies it holds, go; the next
    // analysis starts a fresh one. The modeling worker and its checkpoints stay.
    releaseAnalysis() { analysis.reset(); },
    // A newer answer is already known (the panel's own cache): the request still waiting is not needed. The worker is kept.
    dropAnalysis(tag) { analysis.drop(tag); },
    // Abandon every reply being waited for (but those with a signal of their own); keep the worker unless an abandoned request is
    // still running after the grace period.
    cancel() {
      abandon([...requests].filter(([, request]) => !request.own).map(([id]) => id));
    },
    // Stop now: the running operation is abandoned and the worker replaced at once (its checkpoints go with it).
    stop() {
      if (disposed || (!ready && !queueing)) return;
      rejectRequests(CANCELLED, { cancelled: true });
      replace('stopped');
    },
    // Start a fresh engine (the Restart geometry engine command), from any state. The shapes kept on this computer go too
    // (geometry-cache.js): if one of them ever misled the engine, a restart is what the user reaches for. The new engine opens the
    // cache only after the deletion has finished (IndexedDB runs them in order).
    // `keepCache` (the step reuse switch, step-reuse-setting.js restartEngines): the kept shapes stay.
    restart({ keepCache = false } = {}) {
      if (disposed) return;
      // The Restart command is the user's stop; the step reuse switch restarting every engine is the page's own (closed).
      terminate(keepCache ? 'closed' : 'stopped');
      if (!keepCache) void dropGeometryCache();
      reuse = stepReuseEnabled();
      rejectRequests('The geometry engine was restarted.', { cancelled: true });
      queueing = false;
      crashRestarts = 0;
      restarting = 'manual';
      analysis.reset();
      drawing?.reset();
      onState('loading', '', { restarting: true });
      start();
    },
    // The page's share configuration may have changed (a save, a command started or ended): told to the worker when it did.
    shareChanged() { tellShare(); },
    // Rebuild from scratch: a fresh engine (no checkpoints), whose next accepted evaluation reads neither the shapes kept on this
    // computer nor shared ones, deletes this computer's kept entries of the document, and whose build replaces the store's entry
    // when the saved document's entry is uploaded (geometry-share.js distrust). Shared shapes of the project are not fetched again
    // in this page. Requests waiting are answered "cancelled".
    rebuild() {
      if (disposed) return;
      try { const project = share?.()?.project; if (project) noFetch.add(project); } catch { /* no project */ }
      rejectRequests(CANCELLED, { cancelled: true });
      terminate('closed');
      queueing = true;
      outbox = [];
      crashRestarts = 0;
      start();
      scratch = true;
      // The drawing worker's copy of the bodies came from the engine before: it goes, and the next view takes the rebuilt ones.
      drawing?.dispose();
      drawing = null;
    },
    dispose() { disposed = true; terminate('closed'); rejectRequests(CANCELLED, { cancelled: true }); analysis.dispose(); drawing?.dispose(); },
  };
}

// The page's own module is gone from the server: a new release replaced the one this page was loaded from.
async function appReplaced() {
  try {
    if (typeof fetch !== 'function') return false;
    const response = await fetch(import.meta.url, { method: 'HEAD', cache: 'no-store' });
    return response.status === 404 || response.status === 410;
  } catch { return false; }
}
