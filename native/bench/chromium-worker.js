// Module worker for the Chromium column of the stage 0 benchmark (started by chromium-bench.js). It loads the threaded OCCT
// build exactly as the app's production kernel worker does in a cross-origin-isolated page (src/kernel.worker.js): the
// emitted dist/cad/replicad_multi-*.js loader and .wasm, OSD_ThreadPool::DefaultPool(min(4, hardwareConcurrency)) with all its
// threads launched by default, and BOPAlgo_Options.SetParallelMode(true). Then it runs workloads.js like wasm-bench.js does.
import { benchCase } from './workloads.js';

self.onmessage = async ({ data }) => {
  try {
    if (!self.crossOriginIsolated) throw new Error('the page is not cross-origin isolated, so the threaded build cannot run');
    const definition = await (await fetch(data.workloads)).json();
    const { default: initMulti } = await import(data.loader);
    const started = performance.now();
    const oc = await initMulti({ locateFile: () => data.wasm, print: () => {}, printErr: () => {} });
    const initMs = performance.now() - started;
    const count = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1));
    const pool = oc.OSD_ThreadPool.DefaultPool(count);
    pool.SetNbDefaultThreadsToLaunch(count);
    oc.BOPAlgo_Options.SetParallelMode(true);
    const result = benchCase(oc, definition, data.case, data.size, { warmup: data.warmup, repetitions: data.repetitions, now: () => performance.now() });
    self.postMessage({
      ok: true, ...result, threads: pool.NbThreads(), hardwareConcurrency: navigator.hardwareConcurrency,
      wasmHeapKib: Math.round(oc.wasmMemory.buffer.byteLength / 1024), initMs,
    });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? `${error.message}\n${error.stack}` : String(error) });
  }
};
