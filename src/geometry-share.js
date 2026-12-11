// Shared geometry: the geometry cache's entries (geometry-cache.js) travel through the project store (deploy/store.py, the shared
// geometry cache entries of docs/PROJECT_STORE.md), so a project one computer has built opens on every other computer that uses the
// same release and the same store without replaying its steps. It lives in the modeling worker beside the cache and changes
// nothing of it: the cache is given a wrapped store (`wrap`), and the worker asks `fill` before the cache's own lookup.
//
// - What travels: an entry as opaque bytes (geometry-share-codec.js, gzip-compressed with CompressionStream; the store keeps them
//   as they are) plus its index key: the engine build, the cache format, the encoding, and the step-key hash and count (the
//   cache's own entry id, <hash>.<steps>). The key holds the engine build, so entries only serve browsers of the same release.
// - Which project: the page says (kernel-client.js `share`, store-ui.js geometryShare): the store project a tab is bound to or is
//   being opened from, or none (no store, an unsaved document, a hidden document's engine): then nothing here does anything.
// - Fetching (`fill`): before an evaluation that would read the cache, when the store holds a longer matching entry than this
//   browser does (chooseEntry, the cache's own rule), it is downloaded with its progress ({ phase: 'fetch', done, total }),
//   decoded, checked as the cache checks a local entry before it reads one (entryProblem: format, engine, every step key; the
//   seal against the record the uploader sent) and put into this browser's cache (its own room rules, evictionPlan). The cache's
//   lookup then reads it exactly as one of its own: every check it makes (the seal again, the shapes that must read back, the
//   mark held while it reads) guards it, and anything doubtful is deleted and the document rebuilt. An entry found doubtful here,
//   or by the cache (`settle`), is also deleted from the store (only while it still holds those bytes). Any failure, a store
//   that does not answer within LOOKUP_MS, a download with nothing for IDLE_MS, or one going so slowly that it would take longer
//   than the steps took to build (after GRACE_MS) gives up quietly: the document is rebuilt, and no error is shown.
// - Uploading: when the cache writes an entry (the wrapped store's put), it is sent in the background once the worker is idle,
//   unless the store already keeps one at that address. One at a time; a newer entry replaces one still waiting.
// - A transfer stops when its project is no longer the one configured, and with the worker (the tab is closed).
// `report(note)` posts { shared: { fetched | uploaded | skipped | failed | rejected | dropped } } beside the cache's own notes.
import { CACHE_FORMAT, MAX_BYTES, MAX_ENTRIES, approxBytes, chooseEntry, entryId, entryProblem, entrySeal, evictionPlan } from './geometry-cache.js';
import { ENTRY_CODEC, packEntry, unpackEntry } from './geometry-share-codec.js';

export const LOOKUP_MS = 5000; // the store's list of entries, and the start of a download
export const IDLE_MS = 15000; // a download that receives nothing for this long stops
export const GRACE_MS = 3000; // a download is judged slow only after this long
export const SLOW_FLOOR_MS = 5000; // ... and only when it would take longer than this, and longer than the steps took to build
export const MAX_SHARED = 256 * 1024 * 1024; // the store's limit for one entry as sent
const HASH = /^[0-9a-f]{16}$/;

// The store's record of an entry as a cache summary (chooseEntry's input), or null when it is not one this engine could use.
export function remoteSummary(record, { engine, cacheFormat = CACHE_FORMAT, codec = ENTRY_CODEC }) {
  const [hash, steps] = String(record?.key ?? '').split('.');
  if (!HASH.test(hash ?? '') || Number(steps) !== record.steps || !Number.isSafeInteger(record.steps) || record.steps < 1) return null;
  if (record.engine !== engine || record.cacheFormat !== cacheFormat || record.codec !== codec || !['result', 'failure'].includes(record.kind)) return null;
  if (!Number.isSafeInteger(record.size) || !Number.isSafeInteger(record.bytes) || !HASH.test(record.seal ?? '')) return null;
  return { id: entryId(hash, record.steps), engine, hash, length: record.steps, kind: record.kind, record };
}

// Whether a download that has received `done` of `total` bytes after `elapsed` ms should give up: it would take longer than the
// steps took to build where they were built (`costMs`), and longer than SLOW_FLOOR_MS.
export function tooSlow({ done, total, elapsed, costMs, graceMs = GRACE_MS, floorMs = SLOW_FLOOR_MS }) {
  if (!(elapsed >= graceMs) || !(done > 0) || !(total > 0)) return false;
  return elapsed * (total / done) > Math.max(Number(costMs) || 0, floorMs);
}

// `client`: store-client.js. `store`: this browser's cache store (geometry-cache.js), not wrapped. `evaluator`: kernel.js (its
// replayEstimate). `busy()`: is the worker handling a request (an upload waits). `machine`: comes with the configuration.
export function createGeometryShare({
  client, store, evaluator, engine, report = () => {}, busy = () => false, cacheFormat = CACHE_FORMAT, maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES,
  lookupMs = LOOKUP_MS, idleMs = IDLE_MS, graceMs = GRACE_MS, floorMs = SLOW_FLOOR_MS, waitMs = 250, now = () => performance.now(), clock = Date.now,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  let config = null; // { project, machine }
  let closed = false;
  const transfers = new Set(); // { project, controller }
  let waiting = null; // the upload waiting its turn: { project, machine, summary, entry }
  let uploading = null; // the running upload (a promise)
  const note = (shared) => report({ shared });
  const begin = (project) => { const transfer = { project, controller: new AbortController() }; transfers.add(transfer); return transfer; };
  const end = (transfer) => transfers.delete(transfer);
  const message = (cause) => String(cause?.message || cause?.name || cause);

  // Put a fetched entry into this browser's cache, making room as the cache does (its least recently used first).
  async function keepLocally(summary, entry) {
    const bytes = approxBytes(entry);
    if (bytes > maxBytes) throw new Error('the entry is larger than this browser keeps');
    const local = { id: summary.id, engine, hash: summary.hash, length: summary.length, kind: summary.kind, bytes, seal: summary.record.seal, savedAt: clock(), usedAt: clock() };
    for (const id of evictionPlan(await store.list(), { incoming: bytes, engine, maxEntries, maxBytes, keep: local.id })) await store.delete(id).catch(() => {});
    await store.put(local, entry);
  }

  async function fill(features, { onProgress = null } = {}) {
    const project = config?.project;
    if (closed || !project) return null;
    const { keys, start } = evaluator.replayEstimate(features);
    let have = start;
    try { have = Math.max(have, chooseEntry(await store.list(), { engine, keys, from: start })?.length ?? 0); } catch { return null; }
    if (have >= keys.length) return null;
    const transfer = begin(project);
    const { signal } = transfer.controller;
    const started = now();
    let summary = null;
    try {
      const { entries } = await client.geometryEntries(project, { engine, cacheFormat, codec: ENTRY_CODEC, signal, ms: lookupMs });
      summary = chooseEntry(entries.map((record) => remoteSummary(record, { engine, cacheFormat })).filter(Boolean), { engine, keys, from: have });
      if (!summary) return null;
      const { record } = summary;
      if (record.size > maxBytes || record.bytes > MAX_SHARED) { note({ skipped: 'the entry is larger than this browser keeps' }); return null; }
      // The download: its start within LOOKUP_MS, then something at least every IDLE_MS, and never so slow that building is quicker.
      let done = 0, why = '';
      const stop = (reason) => { if (!why) { why = reason; transfer.controller.abort(new Error(reason)); } };
      let idle = setTimeout(() => stop('the store did not start sending the entry'), lookupMs);
      let opened;
      try { opened = await client.openGeometryEntry(project, record.key, { signal }); } finally { clearTimeout(idle); }
      if (!opened) return null;
      if (opened.sha256 !== record.sha256 || opened.bytes !== record.bytes) { void opened.body?.cancel().catch(() => {}); note({ skipped: 'the entry changed in the store meanwhile' }); return null; }
      const total = opened.bytes;
      let reported = 0;
      onProgress?.({ phase: 'fetch', done: 0, total });
      idle = setTimeout(() => stop('the store stopped sending the entry'), idleMs);
      const counted = opened.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          done += chunk.byteLength;
          clearTimeout(idle);
          idle = setTimeout(() => stop('the store stopped sending the entry'), idleMs);
          const elapsed = now() - started;
          if (tooSlow({ done, total, elapsed, costMs: record.costMs, graceMs, floorMs })) stop('the store sends the entry more slowly than the steps would build');
          if (elapsed - reported >= 100 || done === total) { reported = elapsed; onProgress?.({ phase: 'fetch', done, total }); }
          controller.enqueue(chunk);
        },
      }));
      let entry;
      try { entry = await unpackEntry(counted, { size: record.size, signal }); }
      catch (cause) { if (why || signal.aborted) throw new Error(why || message(signal.reason ?? 'stopped')); throw Object.assign(new Error(message(cause)), { doubtful: true }); }
      finally { clearTimeout(idle); }
      // Checked as the cache checks a local entry before it reads its shapes; the cache checks it all again when it reads it.
      const problem = entryProblem(entry, { engine, keys }) || (entry.kind !== record.kind || entry.keys.length !== record.steps ? 'the entry is not what its record says'
        : entrySeal(entry) === record.seal ? '' : 'the entry does not match its record');
      if (problem) throw Object.assign(new Error(problem), { doubtful: true });
      await keepLocally(summary, entry);
      note({ fetched: { kind: record.kind, steps: record.steps, bytes: total, size: record.size, ms: Math.round(now() - started) } });
      return { project, key: record.key, id: summary.id, sha256: record.sha256, steps: record.steps };
    } catch (cause) {
      if (cause?.doubtful && summary) { note({ rejected: message(cause) }); void drop(project, summary.record); }
      else if (!closed) note({ failed: message(cause), during: 'fetch' });
      return null;
    } finally { end(transfer); }
  }

  // A doubtful entry also leaves the store, unless it holds other bytes by now (If-Match).
  async function drop(project, record) {
    try { await client.dropGeometryEntry(project, record.key, record.sha256); note({ dropped: record.key }); } catch { /* the next upload replaces it */ }
  }

  // After the cache's lookup (`found`: what restore resolved) of a document `fill` fetched an entry for: if the cache did not use
  // that entry and deleted it (it found it doubtful), it leaves the store too.
  async function settle(fetched, found) {
    if (!fetched || found?.failure || found?.kept === fetched.steps) return;
    try {
      if ((await store.list()).some((summary) => summary.id === fetched.id)) return; // not deleted: something else went wrong here
    } catch { return; }
    note({ rejected: 'the cache could not use the fetched entry' });
    await drop(fetched.project, { key: fetched.key, sha256: fetched.sha256 });
  }

  async function upload() {
    while (waiting && !closed) {
      const job = waiting;
      waiting = null;
      while (busy() && !closed && waiting === null) await sleep(waitMs);
      if (closed || waiting !== null || job.project !== config?.project) continue;
      const { summary } = job;
      const key = `${summary.hash}.${summary.length}`;
      const transfer = begin(job.project);
      const { signal } = transfer.controller;
      const started = now();
      try {
        const { entries } = await client.geometryEntries(job.project, { engine, cacheFormat, codec: ENTRY_CODEC, signal, ms: lookupMs });
        if (entries.some((record) => record.key === key)) { note({ skipped: 'the store keeps this entry already' }); continue; }
        const { entry } = job;
        job.entry = null;
        const { blob, size } = await packEntry(entry, { signal });
        if (blob.size > MAX_SHARED) { note({ skipped: 'the entry is larger than the store keeps' }); continue; }
        const costMs = entry.kind === 'result' ? entry.stepMs.reduce((sum, ms) => sum + ms, 0) : 0;
        const record = { engine, cacheFormat, codec: ENTRY_CODEC, kind: entry.kind, steps: summary.length, seal: summary.seal, size, costMs };
        const answer = await client.putGeometryEntry(job.project, key, blob, record, { machine: job.machine || undefined, signal });
        note(answer.conflict ? { skipped: 'the store keeps another entry for these steps' } : { uploaded: { kind: entry.kind, steps: summary.length, bytes: blob.size, size, ms: Math.round(now() - started) } });
      } catch (cause) {
        if (!closed) note({ failed: message(cause), during: 'upload' });
      } finally { end(transfer); }
    }
  }

  // One upload loop at a time; one that ends just as an entry arrives starts again for it.
  const kick = () => { uploading ??= upload().finally(() => { uploading = null; if (waiting && !closed) kick(); }); };

  return {
    // { project, machine } or null: the store project this engine's document belongs to. Transfers of another project stop.
    configure(next) {
      config = next?.project ? { project: String(next.project), machine: String(next.machine ?? '') } : null;
      for (const transfer of transfers) if (transfer.project !== config?.project) transfer.controller.abort(new Error('the document is no longer that project'));
      if (waiting && waiting.project !== config?.project) waiting = null;
    },
    get project() { return config?.project ?? null; },
    fill,
    settle,
    // The cache's store, whose puts are also uploaded (for the configured project).
    wrap(inner) {
      return {
        ...inner,
        async put(summary, entry) {
          await inner.put(summary, entry);
          if (closed || !config) return;
          waiting = { project: config.project, machine: config.machine, summary, entry };
          kick();
        },
      };
    },
    // Settles once no upload is running (tests).
    async whenIdle() { while (uploading) await uploading; },
    close() { closed = true; waiting = null; for (const transfer of transfers) transfer.controller.abort(new Error('closed')); },
  };
}
