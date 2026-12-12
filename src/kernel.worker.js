import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { getOC } from 'replicad';
import { initializeKernel, createDocumentEvaluator, evaluateDocument, patternBooleanReport } from './kernel.js';
import { checkAgainstReplay } from './step-reuse-setting.js';
import { fetchFonts, fontsMissing, receiveFont } from './sketch-text-font-worker.js';
import { brokenInstance, failureMessage, instanceHealthy } from './kernel-failure.js';
import { readExactBodies, transferList, writeExactBodies } from './brep-transfer.js';
import { createGeometryCache, createIndexedGeometryStore, engineKey, keptFailure } from './geometry-cache.js';
import { createGeometryShare, dropLocalEntries } from './geometry-share.js';
import { createIndexedShareMarks, createMemoryShareMarks } from './geometry-share-marks.js';
import { createStoreClient } from './store-client.js';
import { FONT_URLS } from './sketch-text-font-urls.js';

// Start-up reports its progress so the client can time out a stalled start, not a slow download (kernel-client.js):
// { type: 'progress', loaded, total } while the engine file downloads, { type: 'compiled' } once it is compiled, then
// { type: 'ready', execution } or { type: 'fatal', error }. A fatal message after ready means the instance is unusable.
const fatal = (error) => self.postMessage({ type: 'fatal', error });
let aborted = '';
const onAbort = (what) => { aborted = String(what ?? '') || 'abort'; };

// Emscripten's own loader streams the file into the compiler; this does the same with the original response (so the browser's
// compiled-code cache still applies) and counts the bytes on a copy of the stream.
const instantiateWasm = (url) => (imports, receive) => {
  (async () => {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`the engine file could not be downloaded (HTTP ${response.status})`);
    const total = Number(response.headers.get('content-length')) || 0;
    let compiled = false;
    if (response.body && response.clone) {
      void (async () => {
        const reader = response.clone().body.getReader();
        let loaded = 0, last = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done || compiled) { if (!done) void reader.cancel().catch(() => {}); break; }
          loaded += value.byteLength;
          const now = Date.now();
          if (now - last >= 200) { last = now; self.postMessage({ type: 'progress', loaded, total }); }
        }
        if (!compiled) self.postMessage({ type: 'progress', loaded, total: total || loaded });
      })().catch(() => {});
    }
    let result;
    try {
      if (typeof WebAssembly.instantiateStreaming !== 'function') throw new Error('no streaming compiler');
      result = await WebAssembly.instantiateStreaming(response, imports);
    } catch {
      // A server that labels the file wrongly (not application/wasm) defeats streaming; compile from the bytes instead.
      const bytes = await (await fetch(url, { credentials: 'same-origin' })).arrayBuffer();
      result = await WebAssembly.instantiate(bytes, imports);
    }
    compiled = true;
    self.postMessage({ type: 'compiled' });
    receive(result.instance, result.module);
  })().catch((error) => fatal(`OCCT initialization failed: ${error instanceof Error ? error.message : String(error)}`));
  return {};
};

let nativePool;
try {
  self.postMessage({ type: 'progress', loaded: 0, total: 0 });
  const parallel = self.crossOriginIsolated && self.name === 'occt-model';
  if (parallel) {
    const { default: initMulti } = await import(/* @vite-ignore */ new URL(__OCCT_MULTI_JS__, self.location.origin).href);
    const multiWasm = new URL(__OCCT_MULTI_WASM__, self.location.origin).href;
    await initializeKernel({ locateFile: () => multiWasm, onAbort, instantiateWasm: instantiateWasm(multiWasm) }, initMulti);
    const oc = getOC();
    const count = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1));
    nativePool = oc.OSD_ThreadPool.DefaultPool(count);
    nativePool.SetNbDefaultThreadsToLaunch(count);
    oc.BOPAlgo_Options.SetParallelMode(true);
  } else await initializeKernel({ locateFile: () => wasmUrl, onAbort, instantiateWasm: instantiateWasm(new URL(wasmUrl, self.location.href).href) });
  const oc = getOC();
  const evaluator = createDocumentEvaluator();
  let broken = '';
  // After a failure: is the instance still usable? If not, nothing more is computed here and the client replaces this worker.
  const unusable = (error) => {
    broken = brokenInstance(error, aborted) || (instanceHealthy(oc) ? '' : 'the geometry engine no longer answers correctly');
    if (broken) fatal(`The geometry engine failed: ${broken}`);
    return Boolean(broken);
  };
  // The modeling engine's geometry cache (geometry-cache.js); the analysis engine (same script, unnamed) has none.
  const modeling = self.name === 'occt-model' || self.name === 'occt-single';
  let cache = null, cacheStore = null, cacheEngine = null;
  // Shared geometry (geometry-share.js): the store project the page says this document belongs to ({ project, machine, save,
  // command, fetch } or null).
  let share = null, shareConfig = null;
  // Requests are handled one at a time and in order; one that must read the cache first waits for it, and so do those behind it.
  const queue = [];
  let handling = false;
  // Development self-check (step-reuse-setting.js, `stepReuseCheck`): evaluations that reused step results, rebuilt again in full
  // once the queue is empty, newest last; a difference is reported to the page (kernel-client.js logs it).
  const checks = [];
  const runChecks = () => {
    while (checks.length && !queue.length && !broken) {
      const { features, mesh, reused } = checks.shift();
      const started = performance.now();
      let path = null, error = '';
      try {
        path = checkAgainstReplay(features, mesh, { evaluateDocument, patternBooleanReport });
      } catch (cause) { error = cause?.message ?? String(cause); path = '(the full replay failed)'; }
      self.postMessage({ type: 'step-reuse-check', ok: !path, path, error, steps: features.length, reused, ms: Math.round(performance.now() - started) });
    }
  };
  // `readOnly`: an engine of a hidden document (linked parts) reads kept shapes but never writes or evicts any (geometry-cache.js).
  // `plain`: this engine runs with step reuse off (step-reuse-setting.js): it reads and writes only kept shapes built the same way
  // (its own engine key), and evaluations of the other setting neither read nor write any.
  let plain = false;
  const cacheFor = (options) => ((options?.stepReuse === false) === plain ? cache : null);
  const configure = ({ worthMs, engine: extra = '', readOnly = false, plain: plainReplay = false } = {}) => {
    if (!modeling) return;
    // The cache it replaces lets go of its connection to the database first.
    void cache?.close();
    share?.close();
    cache = null;
    share = null;
    plain = Boolean(plainReplay);
    const tag = plain ? [extra, 'plain'].filter(Boolean).join('|') : extra;
    const engine = engineKey({ workerUrl: self.location.href, wasmUrl: parallel ? __OCCT_MULTI_WASM__ : wasmUrl, extra: tag, fonts: Object.values(FONT_URLS) });
    let store = null;
    try { store = engine ? createIndexedGeometryStore() : null; } catch { store = null; }
    const report = (note) => self.postMessage({ type: 'cache', note });
    cacheStore = store;
    cacheEngine = engine;
    if (store && !readOnly) {
      let marks;
      try { marks = createIndexedShareMarks(); } catch { marks = createMemoryShareMarks(); }
      share = createGeometryShare({ client: createStoreClient(), store, evaluator, engine, report, marks, busy: () => handling || queue.length > 0 });
      share.configure(shareConfig);
    }
    cache = store ? createGeometryCache({ evaluator, store: share ? share.wrap(store) : store, engine, brep: { write: writeExactBodies, read: readExactBodies }, ...(Number.isFinite(worthMs) ? { worthMs } : {}), readOnly: Boolean(readOnly), busy: () => handling || queue.length > 0, report }) : null;
  };
  configure();
  // Sketch text needs its fonts: the page sends each file once (sketch-text-font-worker.js), and a request that builds waits for
  // them. null when none is missing; else a promise that never rejects: '' once they are here, or the page's message when one
  // could not be loaded (the caller answers its request with it, unless it has answered already).
  const withFonts = (features) => {
    const fonts = Array.isArray(features) ? fontsMissing(features) : [];
    if (!fonts.length) return null;
    return fetchFonts(fonts, (ask) => self.postMessage(ask)).then(() => '', (error) => String(error?.message ?? error));
  };
  const handle = (message) => {
    const { id, kind, features, options, request, session, bodies, config } = message;
    if (broken) return;
    // An evaluation that may read kept or shared shapes asks for its fonts and reads those shapes meanwhile (neither the cache's
    // keys nor the shapes it reads depend on fonts); it waits for the fonts only before it evaluates (below). Every other request
    // that carries text waits for them first.
    const reads = !kind && !(options?.fromScratch && cache) && cacheFor(options)?.wanted(features, options);
    const fonts = reads ? null : withFonts(features);
    // Handled once they are here; what it returns (a Rebuild from scratch, a cache read) holds the queue as before.
    if (fonts) return fonts.then((failed) => { if (failed) { if (id !== undefined) self.postMessage({ id, error: failed }); return undefined; } return handle(message); });
    if (kind === 'cache-config') {
      configure(config);
      // Said back (kernel-client.js keeps it for tests): whether this engine's cache is on, and whether it only reads.
      self.postMessage({ type: 'cache', note: { configured: { on: Boolean(cache), readOnly: Boolean(cache && config?.readOnly), ...(plain ? { plain } : {}) } } });
      return;
    }
    if (kind === 'geometry-share') { shareConfig = config ?? null; share?.configure(shareConfig); return; }
    if (kind === 'end-session') { evaluator.endSession(session); return; }
    if (kind === 'analysis') {
      try {
        // What is reported is what really happens: a hand-over or a rebuild when the snapshot must be made, then the analysis.
        let lastProgress = 0;
        const result = evaluator.analyze(features, request, (progress) => {
          const now = Date.now();
          if (progress.current === undefined || progress.current === 0 || progress.current === progress.total || now - lastProgress >= 50) {
            lastProgress = now;
            self.postMessage({ id, progress });
          }
        }, bodies ?? null);
        if (aborted && unusable(null)) return;
        self.postMessage({ id, analysis: result });
      } catch (error) {
        if (unusable(error)) return;
        self.postMessage({ id, error: error instanceof Error ? error.message : String(error), stale: Boolean(error?.stale) });
      }
      return;
    }
    if (kind === 'exact-bodies') {
      // Inspect's hand-over (kernel.js exactBodies): this engine's exact bodies of `features`, or null. Nothing is replayed or cached.
      let inspect = null;
      try { inspect = evaluator.exactBodies(features); }
      catch (error) { if (unusable(error)) return; }
      self.postMessage({ id, inspect }, inspect ? transferList(inspect.bodies) : []);
      return;
    }
    if (kind === 'face-feature') {
      // Pattern > Features: which step made a face (kernel.js faceFeature). Read-only for the modeling caches.
      try {
        const inspect = evaluator.faceFeature(features, request);
        if (aborted && unusable(null)) return;
        self.postMessage({ id, inspect });
      } catch (error) {
        if (unusable(error)) return;
        self.postMessage({ id, error: failureMessage(error, { oc, prefix: 'OCCT face lookup failed: ' }), stale: Boolean(error?.stale) });
      }
      return;
    }
    if (kind === 'pattern-speedup') {
      // Speed Up Pattern (kernel.js patternSpeedup): the document and its candidate built and compared exactly.
      try {
        const inspect = evaluator.patternSpeedup(request.baseline, features, request);
        if (aborted && unusable(null)) return;
        self.postMessage({ id, inspect });
      } catch (error) {
        if (unusable(error)) return;
        self.postMessage({ id, error: failureMessage(error, { oc, prefix: 'OCCT pattern check failed: ' }), stale: Boolean(error?.stale) });
      }
      return;
    }
    if (kind === 'inspect') {
      // Inspect > Measure: plain exact data about the accepted document; the shared evaluation caches are untouched.
      try {
        const inspect = evaluator.inspect(features, request);
        if (aborted && unusable(null)) return;
        self.postMessage({ id, inspect });
      } catch (error) {
        if (unusable(error)) return;
        self.postMessage({ id, error: failureMessage(error, { oc, prefix: 'OCCT measure failed: ' }), stale: Boolean(error?.stale) });
      }
      return;
    }
    // A long operation's progress (evaluation-progress.js): one small message as each replayed step starts, then one for meshing.
    const progress = options?.progress ? (update) => self.postMessage({ id, progress: update }) : null;
    if (options?.accepted && options.preview !== true && !options.inferProfileOperation && !options.export) share?.accepted(features);
    // Rebuild from scratch (a fresh engine, kernel-client.js rebuild): neither this browser's kept shapes nor shared ones are read,
    // this browser's entries for the document are deleted, and its own build replaces the store's entry when it is uploaded.
    if (options?.fromScratch && cache) {
      share?.distrust();
      return dropLocalEntries({ store: cacheStore, evaluator, engine: cacheEngine, features }).catch(() => 0).then(() => { if (!broken) evaluate(id, features, options, progress, 0); });
    }
    // An evaluation with a long replay ahead looks for the document's shapes in the cache first (geometry-cache.js).
    if (reads) {
      // The fonts the text needs are asked for now and arrive while the shapes are read.
      const fonts = withFonts(features) ?? Promise.resolve('');
      // Shapes another computer built (the project store) come into this browser's cache first, when it has none as long.
      const fetched = share && !cache.off ? share.fill(features, { onProgress: progress }).catch(() => null) : Promise.resolve(null);
      let rejected = null;
      const restored = () => cache.restore(features, { onProgress: progress, onRejected: (what) => { rejected = what; } }).catch(() => null);
      return fetched.then((got) => restored().then(async (found) => {
        // A fetched entry the cache could not use is said with the opening (geometry-share.js settle).
        const unused = got ? await share?.settle(got, found, rejected).catch(() => null) : null;
        if (unused && progress) progress({ phase: 'shared', unused: unused.why, suspect: unused.suspect });
        // The fetched shapes' mark comes down as soon as the cache's read of them is over (read, or refused): an engine that goes
        // later (replaying the remaining steps, meshing, waiting for fonts) went for reasons of its own. One that dies while it
        // reads them leaves the mark up.
        if (got && !broken) await share?.release(got).catch(() => {});
        return { got, found };
      })).then(async ({ got, found }) => {
        if (broken) return undefined;
        // The document's rebuild fails there; with a round being edited the stricter checks may refuse an earlier step instead.
        // The request is answered: a font that arrives (or fails) later says nothing more about it.
        const failure = keptFailure(found, options);
        if (failure) { self.postMessage({ id, featureId: failure.featureId, error: failure.error }); return undefined; }
        // Whether the evaluation touches the text's outlines (steps after the kept ones, a profile of a sketch with text) cannot be
        // told before it runs: it waits for the fonts.
        const failed = await fonts;
        if (broken) return undefined;
        if (failed) { self.postMessage({ id, error: failed }); return undefined; }
        // `from`: the shapes came from the store (the computer that sent them, and the save they were built from).
        const from = got && found?.kept === got.steps ? { from: { machine: got.machine, save: got.save } } : {};
        if (found?.kept && progress) progress({ phase: 'kept', steps: found.kept, of: features.length, ...from });
        evaluate(id, features, options, progress, found?.kept ?? 0);
        return undefined;
      });
    }
    evaluate(id, features, options, progress, 0);
    return;
  };
  const evaluate = (id, features, options, progress, kept) => {
    const started = performance.now();
    try {
      const result = evaluator.evaluate(features, options, progress);
      // An abort that the modeling code caught and recovered from still leaves the instance unusable: its result is not trusted.
      if (aborted && unusable(null)) return;
      const mesh = options?.inferProfileOperation ? result.mesh : result;
      // Copied before its buffers are handed over: the self-check compares it with a full replay later.
      const reused = evaluator.lastStepReuse();
      if (options?.stepReuseCheck && !options.inferProfileOperation && reused > 0 && mesh && !mesh.step) {
        checks.push({ features, mesh: structuredClone(mesh), reused });
        if (checks.length > 4) checks.shift();
      }
      // A timed evaluation (benchmarks) also measures the hand-over: the reply is stamped as it leaves.
      if (mesh?.timing) { mesh.timing.postedAt = performance.timeOrigin + performance.now(); if (kept) mesh.timing.kept = kept; }
      // A STEP export (step-export-kernel.js) answers with the file's bytes instead of a mesh, its body list with no arrays at all.
      self.postMessage({ id, mesh: result }, mesh?.step ? [mesh.step.bytes.buffer] : mesh?.vertices ? [mesh.vertices.buffer, mesh.normals.buffer, mesh.triangles.buffer] : []);
      if (options?.accepted && options.preview !== true && !options.inferProfileOperation) cacheFor(options)?.noteResult(features);
    } catch (error) {
      if (unusable(error)) return;
      const message = failureMessage(error, { features, oc });
      self.postMessage({ id, featureId: error?.featureId, error: message });
      // A refusal of the step being edited (options.edited: the stricter round checks) says nothing about the document rebuilt.
      if (error?.featureId && options?.accepted && options.preview !== true && !options.inferProfileOperation && !options.edited) cacheFor(options)?.noteFailure(features, { featureId: error.featureId, error: message }, performance.now() - started);
    }
  };
  const pump = async () => {
    if (handling) return;
    handling = true;
    try {
      while (queue.length && !broken) {
        const pending = handle(queue.shift());
        if (pending) await pending;
      }
    } catch (error) {
      // Something no handler caught reaches the page as the worker's own error, as it did before requests were queued.
      setTimeout(() => { throw error; });
    } finally { handling = false; }
    if (!broken) runChecks();
    if (!broken) cache?.idle();
  };
  self.onmessage = ({ data }) => {
    // A font the page sent (sketch-text-font-worker.js): taken at once, since the request waiting for it holds the queue.
    if (data?.kind === 'font') { receiveFont(data); return; }
    queue.push(data);
    cache?.interrupt();
    void pump();
  };
  self.postMessage({ type: 'ready', execution: parallel ? 'parallel-cpu' : 'single-cpu' });
} catch (error) {
  fatal(`OCCT initialization failed: ${error instanceof Error ? error.message : String(error)}`);
}
