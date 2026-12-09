// Reading and writing project bodies for the project store off the page's thread (project-worker.js), with the same functions as
// project.js. `parse(source)` (a Blob or a string) resolves the validated project, `prepare(document, name)` resolves { blob (the
// file's text, gzip-compressed), bytes (its size uncompressed), sha256 (hex, of the uncompressed text: what the store records for
// a save), steps }. Both reject with the validation's own message.
//
// Two workers, each started on first use: one for saves (`urgent`), one for everything else (opens, reload restores, imports and
// drafts). A save never waits behind anything else, and nothing else is ever stopped for a save: opens, restores and imports always
// finish. A job takes an AbortSignal: when it fires, the job's promise rejects at once (AbortError); when its worker was on it, the
// worker is replaced and the other jobs are sent again to the new one. A job that gets no answer within a generous time that grows
// with the size (a worker that hangs) is done on the page instead, and its worker replaced. Where no worker can be started (or one fails to
// load, or cannot pass a message) the same work runs on the page, as before.
import { parseProject, prepareProject } from './project.js';
import { gzipBlob } from './store-client.js';

const aborted = () => Object.assign(new Error('Stopped.'), { name: 'AbortError', kind: 'aborted' });
// The longest wait for a worker's answer: two minutes, and 4 s more per MB (a test may shorten it with __foundryStoreTest).
const jobTimeout = (bytes) => (globalThis.__foundryStoreTest?.offloadTimeout ?? 120000) + Math.ceil((Number(bytes) || 0) / 1048576) * 4000;
const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
export const sha256Hex = async (blob) => hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));

// A test may ask for workers that never answer (__foundryStoreTest.silentWorker), to see the timeout work in the page.
const silentWorker = () => Object.assign(new EventTarget(), { postMessage() {}, terminate() {} });
const startWorker = () => (globalThis.__foundryStoreTest?.silentWorker ? silentWorker() : new Worker(new URL('./project-worker.js', import.meta.url), { type: 'module', name: 'project-io' }));

export function createProjectOffload({ makeWorker = startWorker, timeoutFor = jobTimeout } = {}) {
  let serial = 0;
  let broken = false; // a worker could not be started or loaded: everything runs on the page from then on
  const lanes = { save: { worker: null, jobs: new Map() }, other: { worker: null, jobs: new Map() } };

  // The lane's worker is let go; its jobs are sent again to a fresh one (or done on the page when `inline`).
  function replace(lane, { inline = false } = {}) {
    const jobs = [...lane.jobs.values()];
    lane.jobs.clear();
    lane.worker?.terminate();
    lane.worker = null;
    for (const job of jobs) { clearTimeout(job.timer); if (inline) job.inline(); else job.send(); }
  }
  function start(lane) {
    if (lane.worker || broken) return lane.worker;
    let worker;
    try { worker = makeWorker(); } catch { broken = true; return null; }
    lane.worker = worker;
    worker.addEventListener('message', (event) => {
      if (lane.worker !== worker) return;
      const { id, ok, error, ...result } = event.data ?? {};
      const job = lane.jobs.get(id);
      if (!job) return;
      lane.jobs.delete(id);
      clearTimeout(job.timer);
      if (ok) job.resolve(result); else job.reject(new Error(error));
    });
    // A worker that cannot load (or dies), or a message that cannot be read: its jobs are done on the page.
    const lost = (event) => {
      event.preventDefault?.();
      if (lane.worker !== worker) return;
      broken = true;
      replace(lane, { inline: true });
    };
    worker.addEventListener('error', lost);
    worker.addEventListener('messageerror', lost);
    return worker;
  }
  function run(message, inline, { urgent = false, signal = null, size = 0 } = {}) {
    if (signal?.aborted) return Promise.reject(aborted());
    const lane = urgent ? lanes.save : lanes.other;
    return new Promise((resolve, reject) => {
      const id = ++serial;
      let settled = false;
      const finish = (fn) => (value) => { if (settled) return; settled = true; signal?.removeEventListener('abort', stop); fn(value); };
      const job = { resolve: finish(resolve), reject: finish(reject), timer: null };
      job.inline = () => { lane.jobs.delete(id); clearTimeout(job.timer); Promise.resolve().then(inline).then(job.resolve, job.reject); };
      job.send = () => {
        const target = start(lane);
        if (!target) { job.inline(); return; }
        lane.jobs.set(id, job);
        // No answer in time: this job is done on the page, the others go to a fresh worker.
        job.timer = setTimeout(() => { if (lane.jobs.get(id) !== job) return; lane.jobs.delete(id); replace(lane); job.inline(); }, timeoutFor(size));
        try { target.postMessage({ id, ...message }); } catch { lane.jobs.delete(id); clearTimeout(job.timer); job.inline(); }
      };
      function stop() {
        if (settled) return;
        // The job the worker is on (the oldest it has): it may keep the worker busy for a long time yet, so the worker is
        // replaced and the jobs behind it go to the new one. A job still waiting its turn is simply dropped.
        const running = lane.jobs.keys().next().value === id;
        lane.jobs.delete(id);
        clearTimeout(job.timer);
        job.reject(aborted());
        if (running) replace(lane);
      }
      signal?.addEventListener('abort', stop, { once: true });
      job.send();
    });
  }
  return {
    parse: (source, options = {}) => run({ op: 'parse', source }, async () => {
      const text = typeof source === 'string' ? source : await source.text();
      return { project: parseProject(text), bytes: text.length };
    }, { ...options, size: options.size ?? (typeof source === 'string' ? source.length : source?.size) }),
    // `document`: { features, metadata, timelinePosition } (the editor's immutable state may be passed as it is). `size`: the
    // project's size when known (it sets the timeout).
    prepare: ({ features, metadata, timelinePosition }, name, options = {}) => run({ op: 'prepare', document: { features, metadata, timelinePosition }, name }, async () => {
      const prepared = prepareProject({ features, metadata, timelinePosition });
      const plain = new Blob([prepared.write(name)], { type: 'application/json' });
      return { blob: await gzipBlob(plain), bytes: plain.size, sha256: await sha256Hex(plain), steps: prepared.steps };
    }, options),
    get busy() { return lanes.save.jobs.size + lanes.other.jobs.size > 0; },
    dispose() {
      for (const lane of Object.values(lanes)) {
        lane.worker?.terminate(); lane.worker = null;
        for (const job of lane.jobs.values()) { clearTimeout(job.timer); job.reject(aborted()); }
        lane.jobs.clear();
      }
    },
  };
}
