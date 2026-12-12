// Shared geometry: the geometry cache's entries (geometry-cache.js) travel through the project store (deploy/store.py, the shared
// geometry cache entries of docs/PROJECT_STORE.md), so a project one computer has built and saved opens on every other computer that
// uses the same release and the same store without replaying its steps. It lives in the modeling worker beside the cache and changes
// nothing of it: the cache is given a wrapped store (`wrap`), and the worker asks `fill` before the cache's own lookup.
//
// - What travels: an entry as opaque bytes (geometry-share-codec.js, gzip-compressed with CompressionStream; the store keeps them
//   as they are, with their sha256) plus its index key: the engine build, the cache format, the encoding, and the step-key hash and
//   count (the cache's own entry id, <hash>.<steps>); and where it came from: the project save it was built from and the label of
//   the computer that sent it. The key holds the engine build, so entries only serve browsers of the same release.
// - Which project: the page says (kernel-client.js `share`, store-ui.js geometryShare): { project, machine, save, command, fetch }:
//   the store project a tab is bound to or is being opened from, or none (no store, an unsaved document, a hidden document's engine):
//   then nothing here does anything. `save`: the store save the document is unchanged from (null while it has unsaved changes);
//   `command`: the user is in a command; `fetch: false`: this page no longer fetches for the project (an entry of it crashed or
//   hung an engine, or Rebuild from scratch).
// - Fetching (`fill`): before an evaluation that would read the cache, when the store holds a longer matching entry than this
//   browser does (chooseEntry, the cache's own rule), it is downloaded whole with its progress ({ phase: 'fetch', done, total,
//   from }), its sha256 checked, decoded, checked as the cache checks a local entry before it reads one (entryProblem: format,
//   engine, every step key; the seal against the record the uploader sent) and put into this browser's cache (its own room rules,
//   evictionPlan). The cache's lookup then reads it exactly as one of its own: every check it makes (the seal again, the shapes
//   that must read back, the mark held while it reads) guards it.
//   - Only bytes that arrived whole and match the store's sha256 can prove an entry bad: then content that does not decode
//     (isDamaged), fails a check, or that the cache could not use (`settle`) deletes it from the store, which refuses those bytes
//     from then on. A transfer that fails, stalls or is cut short, bytes that do not match the sha256 (damaged on the way, or on the
//     store's disk: the store notices that itself), or memory this browser could not get, change nothing in the store: the document
//     is rebuilt and the entry tried again next time.
//   - The read is marked (geometry-share-marks.js), with a Web Lock held, from before the shapes go to OCCT's reader until the
//     evaluation that uses them has finished (`release`). A mark still up while nobody holds its lock means an engine crashed, hung
//     and was stopped, or was closed while reading those shapes: the next fill of any engine of this browser reports the entry bad
//     to the store (deleted and refused there), remembers it as bad here, and does not fetch for that project again (the page is
//     told: { shared: { crashed } }, and stops asking for this page's life).
//   - Worth it or not: a fetch is given up, and the document rebuilt, when it would take longer than building the steps did where
//     they were built (the record's costMs), counting READ_MS_PER_MB for reading the shapes: judged from this engine's last measured
//     link speed before it starts, and from the transfer's own pace after GRACE_MS. A store that does not answer within LOOKUP_MS,
//     or a download with nothing for IDLE_MS, also gives up quietly; no error is shown.
// - Uploading: only the entry of the document as saved to the store (config `save`, for the last accepted document the worker was
//   asked for), once that entry is in this browser's cache, when the worker is idle and the user is not in a command; one at a time
//   per project (a Web Lock across this browser's engines), the newest wanted one replacing one still waiting, and not when the
//   store keeps an entry at that address already (except after Rebuild from scratch: then this computer's own build replaces it).
//   A command that starts stops a running upload; it is tried again afterwards.
// - A transfer stops when its project is no longer the one configured, and with the worker (the tab is closed).
// `report(note)` posts { shared: { fetched | uploaded | skipped | failed | rejected | dropped | crashed } } beside the cache's notes.
import { CACHE_FORMAT, MAX_BYTES, MAX_ENTRIES, approxBytes, chooseEntry, entryId, entryProblem, entrySeal, evictionPlan, prefixHashes } from './geometry-cache.js';
import { ENTRY_CODEC, isDamaged, packEntry, unpackEntry } from './geometry-share-codec.js';
import { createMemoryShareMarks } from './geometry-share-marks.js';

export const LOOKUP_MS = 5000; // the store's list of entries, and the start of a download
export const IDLE_MS = 15000; // a download that receives nothing for this long stops
export const GRACE_MS = 1500; // a download's own pace is judged only after this long
export const SLOW_FLOOR_MS = 2000; // ... and it is never refused as slow when all of it would take less than this
export const READ_MS_PER_MB = 60; // reading and checking a fetched entry, per MB of its decoded size (measured: docs/PROJECT_STORE.md)
export const MAX_SHARED = 256 * 1024 * 1024; // the store's limit for one entry as sent
const HASH = /^[0-9a-f]{16}$/;
const SHA = /^[0-9a-f]{64}$/;
const LOCKS = 'idea-foundry-geometry-share';

// The store's record of an entry as a cache summary (chooseEntry's input), or null when it is not one this engine could use.
export function remoteSummary(record, { engine, cacheFormat = CACHE_FORMAT, codec = ENTRY_CODEC }) {
  const [hash, steps] = String(record?.key ?? '').split('.');
  if (!HASH.test(hash ?? '') || Number(steps) !== record.steps || !Number.isSafeInteger(record.steps) || record.steps < 1) return null;
  if (record.engine !== engine || record.cacheFormat !== cacheFormat || record.codec !== codec || !['result', 'failure'].includes(record.kind)) return null;
  if (!Number.isSafeInteger(record.size) || !Number.isSafeInteger(record.bytes) || !HASH.test(record.seal ?? '') || !SHA.test(record.sha256 ?? '')) return null;
  return { id: entryId(hash, record.steps), engine, hash, length: record.steps, kind: record.kind, record };
}

// How long reading and checking a fetched entry of `size` decoded bytes takes, about.
export const readMs = (size) => (Number(size) / 1048576) * READ_MS_PER_MB;

// Whether fetching `total` bytes is not worth it: at the measured pace (`done` bytes in `elapsed` ms, judged after `graceMs`) or the
// link speed measured before (`rate`, bytes per ms), it would take longer, with reading the shapes (`readMs`), than building the steps
// took where they were built (`costMs`), and longer than `floorMs`.
export function tooSlow({ done = 0, total, elapsed = 0, rate = 0, costMs, readMs: reading = 0, graceMs = GRACE_MS, floorMs = SLOW_FLOOR_MS }) {
  if (!(total > 0)) return false;
  let fetchMs;
  if (elapsed >= graceMs && done > 0) fetchMs = elapsed * (total / done);
  else if (elapsed === 0 && rate > 0) fetchMs = total / rate;
  else return false;
  return fetchMs + reading > Math.max(Number(costMs) || 0, floorMs);
}

const sha256 = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// Rebuild from scratch: this browser's cache entries for `features` (any length that matches them) are deleted.
export async function dropLocalEntries({ store, evaluator, engine, features }) {
  const { keys } = evaluator.replayEstimate(features);
  let listed = await store.list(), gone = 0;
  for (let found; (found = chooseEntry(listed, { engine, keys, from: 0 }));) {
    await store.delete(found.id).catch(() => {});
    listed = listed.filter((summary) => summary.id !== found.id);
    gone++;
  }
  return gone;
}

// `client`: store-client.js. `store`: this browser's cache store (geometry-cache.js), not wrapped. `evaluator`: kernel.js (its
// replayEstimate). `busy()`: is the worker handling a request (an upload waits). `marks`: geometry-share-marks.js. `locks`: the
// Web Locks API, or null (then a mark left up is judged only at this engine's first fill, as the cache does).
export function createGeometryShare({
  client, store, evaluator, engine, report = () => {}, busy = () => false, cacheFormat = CACHE_FORMAT, maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES,
  marks = createMemoryShareMarks(), locks = globalThis.navigator?.locks ?? null,
  lookupMs = LOOKUP_MS, idleMs = IDLE_MS, graceMs = GRACE_MS, floorMs = SLOW_FLOOR_MS, waitMs = 250, now = () => performance.now(), clock = Date.now,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  let config = null; // { project, machine, save, command, fetch }
  let closed = false;
  let judged = false; // marks left up have been judged once (without Web Locks: only then)
  let rate = 0; // bytes per ms of this engine's last transfer
  const noFetch = new Set(); // projects this engine fetches nothing for
  const distrusted = new Set(); // projects whose shared entries this engine's own build replaces (Rebuild from scratch)
  const held = new Map(); // sha256 -> release of the lock held while this engine reads that fetched entry
  const transfers = new Set(); // { project, controller, upload }
  let accepted = null; // the last accepted document the worker was asked for (`accepted`)
  let saved = null; // { project, save, id }: the cache entry id of the document as saved to the store
  const uploadedIds = new Set(); // `${project}|${id}` sent (or found kept) by this engine
  let waiting = null; // the upload waiting its turn: { project, machine, save, id }
  let uploading = null; // the running upload loop (a promise)
  const note = (shared) => report({ shared });
  const begin = (project, upload = false) => { const transfer = { project, controller: new AbortController(), upload }; transfers.add(transfer); return transfer; };
  const end = (transfer) => transfers.delete(transfer);
  const message = (cause) => String(cause?.message || cause?.name || cause);
  const lockName = (kind, name) => `${LOCKS}:${kind}:${name}`;
  const idOf = (features) => {
    const { keys } = evaluator.replayEstimate(features);
    return keys.length ? entryId(prefixHashes(engine, keys, [keys.length]).get(keys.length), keys.length) : null;
  };
  // Holds lock `name` until the returned release is called (resolves once it is held). Without Web Locks: nothing to hold.
  const hold = async (name) => {
    if (!locks?.request) return () => {};
    let release, acquired;
    const gotten = new Promise((resolve) => { acquired = resolve; });
    void locks.request(name, () => { acquired(); return new Promise((resolve) => { release = resolve; }); }).catch(() => acquired());
    await gotten;
    return () => release?.();
  };

  // ---- Bad entries -------------------------------------------------------------------------------------------------------------
  // An entry proved bad (`record`: { key, sha256 }): remembered here, deleted from the store and refused there from then on.
  async function condemn(project, record, why) {
    note({ rejected: why });
    try { await marks.put({ sha256: record.sha256, project, key: record.key, state: 'bad', at: clock() }); } catch { /* the store still learns it */ }
    try { await client.dropGeometryEntry(project, record.key, record.sha256); note({ dropped: record.key }); }
    catch (cause) { if (cause?.status === 404 || cause?.status === 412) note({ dropped: record.key }); /* else told again by the next start that finds the mark */ }
  }
  // Marks left up by an engine that stopped while reading a fetched entry (nobody holds their lock): that entry is bad.
  async function judgeMarks() {
    let listed;
    try { listed = await marks.list(); } catch { return []; }
    const crashed = [];
    for (const mark of listed.filter((item) => item.state === 'reading' && !held.has(item.sha256))) {
      const abandoned = locks?.request
        ? await locks.request(lockName('reading', mark.sha256), { ifAvailable: true }, async (lock) => Boolean(lock)).catch(() => false)
        : !judged;
      if (!abandoned) continue;
      crashed.push(mark);
      noFetch.add(mark.project);
      note({ crashed: { project: mark.project, key: mark.key } });
      await condemn(mark.project, mark, 'the engine stopped while it was reading shapes fetched from the store');
    }
    judged = true;
    return crashed;
  }
  const badShas = async () => { try { return new Set((await marks.list()).filter((mark) => mark.state === 'bad').map((mark) => mark.sha256)); } catch { return new Set(); } };

  // ---- Fetching ----------------------------------------------------------------------------------------------------------------
  // Put a fetched entry into this browser's cache, making room as the cache does (its least recently used first).
  async function keepLocally(summary, entry) {
    const bytes = approxBytes(entry);
    if (bytes > maxBytes) throw new Error('the entry is larger than this browser keeps');
    const local = { id: summary.id, engine, hash: summary.hash, length: summary.length, kind: summary.kind, bytes, seal: summary.record.seal, savedAt: clock(), usedAt: clock() };
    for (const id of evictionPlan(await store.list(), { incoming: bytes, engine, maxEntries, maxBytes, keep: local.id })) await store.delete(id).catch(() => {});
    await store.put(local, entry);
  }

  // Download `record`'s bytes whole (with progress and the pace rules): a Uint8Array, or a throw (a transfer failure: says nothing
  // about the entry).
  async function download(project, record, { signal, stop, why, onProgress, from }) {
    const started = now();
    let idle = setTimeout(() => stop('the store did not start sending the entry'), lookupMs);
    let opened;
    try { opened = await client.openGeometryEntry(project, record.key, { signal }); } finally { clearTimeout(idle); }
    if (!opened) return null;
    if (opened.sha256 !== record.sha256 || opened.bytes !== record.bytes) { void opened.body?.cancel().catch(() => {}); note({ skipped: 'the entry changed in the store meanwhile' }); return null; }
    const total = opened.bytes, bytes = new Uint8Array(total), reader = opened.body.getReader();
    let done = 0, reported = -Infinity;
    onProgress?.({ phase: 'fetch', done: 0, total, from });
    const rearm = () => { clearTimeout(idle); idle = setTimeout(() => stop('the store stopped sending the entry'), idleMs); };
    rearm();
    const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        if (done + value.byteLength > total) throw new Error('the store sent more than the entry holds');
        bytes.set(value, done);
        done += value.byteLength;
        rearm();
        const elapsed = now() - started;
        if (tooSlow({ done, total, elapsed, costMs: record.costMs, readMs: readMs(record.size), graceMs, floorMs })) stop('the store sends the entry more slowly than the steps would build');
        if (elapsed - reported >= 100 || done === total) { reported = elapsed; onProgress?.({ phase: 'fetch', done, total, from }); }
      }
      if (signal.aborted) throw signal.reason ?? new Error('stopped');
    } catch (cause) {
      void reader.cancel().catch(() => {});
      throw new Error(why() || (signal.aborted ? message(signal.reason ?? 'stopped') : `the transfer failed: ${message(cause)}`));
    } finally { clearTimeout(idle); signal.removeEventListener('abort', cancel); }
    if (done !== total) throw new Error('the store sent less than the entry holds');
    const elapsed = now() - started;
    if (elapsed > 0) rate = total / elapsed;
    return bytes;
  }

  async function fill(features, { onProgress = null } = {}) {
    const project = config?.project;
    if (closed || !project) return null;
    await judgeMarks();
    if (closed || config?.project !== project || config.fetch === false || noFetch.has(project)) return null;
    const { keys, start } = evaluator.replayEstimate(features);
    let have = start;
    try { have = Math.max(have, chooseEntry(await store.list(), { engine, keys, from: start })?.length ?? 0); } catch { return null; }
    if (have >= keys.length) return null;
    const transfer = begin(project);
    const { signal } = transfer.controller;
    const started = now();
    let summary = null, bytes = null;
    let why = '';
    const stop = (reason) => { if (!why) { why = reason; transfer.controller.abort(new Error(reason)); } };
    try {
      const { entries } = await client.geometryEntries(project, { engine, cacheFormat, codec: ENTRY_CODEC, signal, ms: lookupMs });
      const bad = await badShas();
      summary = chooseEntry(entries.filter((record) => !bad.has(record.sha256)).map((record) => remoteSummary(record, { engine, cacheFormat })).filter(Boolean), { engine, keys, from: have });
      if (!summary) return null;
      const { record } = summary;
      if (record.size > maxBytes || record.bytes > MAX_SHARED) { note({ skipped: 'the entry is larger than this browser keeps' }); return null; }
      // Not worth it on the link measured last: rebuilding is quicker.
      if (tooSlow({ total: record.bytes, rate, costMs: record.costMs, readMs: readMs(record.size), graceMs, floorMs })) { note({ skipped: 'the link to the store is slower than building the steps here' }); return null; }
      const from = { machine: typeof record.machine === 'string' ? record.machine : '', save: Number.isSafeInteger(record.save) ? record.save : null };
      bytes = await download(project, record, { signal, stop, why: () => why, onProgress, from });
      if (!bytes) return null;
      // Only bytes that are exactly what the store keeps can prove anything about the entry.
      if (await sha256(bytes) !== record.sha256) { note({ failed: 'the entry arrived damaged; it is tried again next time', during: 'fetch' }); return null; }
      let entry;
      try { entry = await unpackEntry(bytes, { size: record.size, signal }); }
      catch (cause) {
        if (isDamaged(cause) && !signal.aborted) { await condemn(project, record, message(cause)); return null; }
        throw cause;
      }
      bytes = null;
      // Checked as the cache checks a local entry before it reads its shapes; the cache checks it all again when it reads it.
      const problem = entryProblem(entry, { engine, keys }) || (entry.kind !== record.kind || entry.keys.length !== record.steps ? 'the entry is not what its record says'
        : entrySeal(entry) === record.seal ? '' : 'the entry does not match its record');
      if (problem) { await condemn(project, record, problem); return null; }
      await keepLocally(summary, entry);
      // Marked from before OCCT reads the shapes until the evaluation using them has finished (`release`).
      const release = await hold(lockName('reading', record.sha256));
      held.set(record.sha256, release);
      try { await marks.put({ sha256: record.sha256, project, key: record.key, state: 'reading', at: clock() }); } catch { /* the mark is a precaution */ }
      note({ fetched: { kind: record.kind, steps: record.steps, bytes: record.bytes, size: record.size, ms: Math.round(now() - started), machine: from.machine, save: from.save } });
      return { project, key: record.key, id: summary.id, sha256: record.sha256, steps: record.steps, kind: record.kind, machine: from.machine, save: from.save };
    } catch (cause) {
      if (!closed) note({ failed: message(cause), during: 'fetch' });
      return null;
    } finally { end(transfer); }
  }

  // After the cache's lookup (`found`: what restore resolved) of a document `fill` fetched an entry for: if the cache did not use
  // that entry and deleted it (its shapes did not read back, or a check failed), it is bad.
  async function settle(fetched, found) {
    if (!fetched || found?.failure || found?.kept === fetched.steps) return;
    try {
      if ((await store.list()).some((summary) => summary.id === fetched.id)) return; // not deleted: something else went wrong here
    } catch { return; }
    await condemn(fetched.project, fetched, 'the cache could not use the fetched entry');
  }

  // The evaluation that used the fetched entry has finished (or it was not used): its mark comes down.
  async function release(fetched) {
    if (!fetched) return;
    try { await marks.delete(fetched.sha256); } catch { /* left up, it would be judged as a crash: try once more */ try { await marks.delete(fetched.sha256); } catch { /* */ } }
    held.get(fetched.sha256)?.();
    held.delete(fetched.sha256);
  }

  // ---- Uploading ---------------------------------------------------------------------------------------------------------------
  const wanted = () => (!closed && config?.project && config.save && saved?.project === config.project && saved.save === config.save && saved.id
    && !uploadedIds.has(`${config.project}|${saved.id}`) ? { project: config.project, machine: config.machine, save: config.save, id: saved.id } : null);
  const still = (job) => !closed && !config?.command && config?.project === job.project && config.save === job.save && saved?.id === job.id;
  // Ask for the upload of the saved document's entry (when there is one to send): it waits for its turn.
  function want() {
    const job = wanted();
    if (!job) return;
    if (waiting?.id === job.id && waiting.project === job.project) return;
    waiting = job;
    kick();
  }

  async function uploadOne(job) {
    const listed = await store.list();
    const summary = listed.find((item) => item.id === job.id);
    if (!summary) return; // not in this browser's cache (yet): the cache's write asks again (wrap)
    const transfer = begin(job.project, true);
    const { signal } = transfer.controller;
    const started = now();
    const release = await hold(lockName('upload', job.project));
    try {
      if (!still(job)) return;
      const key = `${summary.hash}.${summary.length}`;
      const { entries } = await client.geometryEntries(job.project, { engine, cacheFormat, codec: ENTRY_CODEC, signal, ms: lookupMs });
      const kept = entries.find((record) => record.key === key);
      const replace = distrusted.has(job.project);
      if (kept && !replace) { uploadedIds.add(`${job.project}|${job.id}`); note({ skipped: 'the store keeps this entry already' }); return; }
      const entry = await store.get(job.id);
      if (!entry || entrySeal(entry) !== summary.seal) return;
      const { blob, size } = await packEntry(entry, { signal });
      if (blob.size > MAX_SHARED) { uploadedIds.add(`${job.project}|${job.id}`); note({ skipped: 'the entry is larger than the store keeps' }); return; }
      const digest = await sha256(await blob.arrayBuffer());
      if (kept && kept.sha256 === digest) { uploadedIds.add(`${job.project}|${job.id}`); return; }
      if (!still(job)) return;
      const costMs = entry.kind === 'result' ? entry.stepMs.reduce((sum, ms) => sum + ms, 0) : 0;
      const record = { engine, cacheFormat, codec: ENTRY_CODEC, kind: entry.kind, steps: summary.length, seal: summary.seal, size, costMs, save: job.save, sha256: digest };
      const sending = now();
      const answer = await client.putGeometryEntry(job.project, key, blob, record, { machine: job.machine || undefined, replace, signal });
      if (now() > sending) rate = blob.size / (now() - sending);
      uploadedIds.add(`${job.project}|${job.id}`);
      note(answer.conflict ? { skipped: 'the store keeps another entry for these steps' } : answer.refused ? { skipped: 'the store refuses these bytes' }
        : { uploaded: { kind: entry.kind, steps: summary.length, bytes: blob.size, size, save: job.save, ms: Math.round(now() - started) } });
    } finally { release(); end(transfer); }
  }

  async function upload() {
    while (waiting && !closed) {
      const job = waiting;
      // Never while the worker is busy or the user is in a command; a newer wanted entry replaces this one meanwhile.
      while ((busy() || config?.command) && !closed && waiting === job) await sleep(waitMs);
      if (waiting !== job) continue;
      waiting = null;
      if (!still(job)) continue;
      try { await uploadOne(job); }
      catch (cause) {
        if (closed) return;
        // Stopped by a command or a newer document state: asked again when wanted.
        if (!still(job)) continue;
        note({ failed: message(cause), during: 'upload' });
        uploadedIds.add(`${job.project}|${job.id}`); // not again in this engine's life: the next save tries anew
      }
    }
  }
  // One upload loop at a time; one that ends just as an entry is wanted starts again for it.
  const kick = () => { uploading ??= upload().finally(() => { uploading = null; if (waiting && !closed) kick(); }); };

  return {
    // { project, machine, save, command, fetch } or null: the store project this engine's document belongs to. Transfers of another
    // project stop; a command that starts stops an upload.
    configure(next) {
      const was = config;
      config = next?.project ? {
        project: String(next.project), machine: String(next.machine ?? ''), save: Number.isSafeInteger(next.save) && next.save > 0 ? next.save : null,
        command: Boolean(next.command), fetch: next.fetch !== false,
      } : null;
      for (const transfer of transfers) {
        if (transfer.project !== config?.project) transfer.controller.abort(new Error('the document is no longer that project'));
        else if (transfer.upload && config?.command) transfer.controller.abort(new Error('a command started'));
      }
      if (waiting && waiting.project !== config?.project) waiting = null;
      // The document became the saved one (a save, Undo back to it, an open): the last accepted document asked for before this
      // configuration (the page sends it in order with the requests) is what was saved. Later accepted requests of a document that
      // stays unchanged (a marker move) do not change which entry is the saved one.
      if (!config?.save) saved = null;
      else if (accepted && (config.save !== was?.save || config.project !== was?.project || !saved)) saved = { project: config.project, save: config.save, id: idOf(accepted) };
      want();
    },
    // The worker was asked for an accepted evaluation of `features` (before it runs). A fresh engine told the document is the saved
    // one before it was asked for any (a reload, Rebuild from scratch, a restart) takes its first accepted document as that one; the
    // page says otherwise as soon as the document changes (`save` null), before the cache writes anything.
    accepted(features) {
      accepted = features;
      if (config?.save && !saved) saved = { project: config.project, save: config.save, id: idOf(features) };
    },
    get project() { return config?.project ?? null; },
    fill,
    settle,
    release,
    // Rebuild from scratch: no more fetching for the project in this engine, and its own build replaces the store's entry.
    distrust() { if (!config?.project) return; noFetch.add(config.project); distrusted.add(config.project); uploadedIds.clear(); },
    // The cache's store, whose puts of the saved document's entry are also uploaded.
    wrap(inner) {
      return {
        ...inner,
        async put(summary, entry) {
          await inner.put(summary, entry);
          if (!closed && summary.id === saved?.id) want();
        },
      };
    },
    // Settles once no upload is running (tests).
    async whenIdle() { while (uploading) await uploading; },
    close() {
      closed = true; waiting = null;
      for (const transfer of transfers) transfer.controller.abort(new Error('closed'));
      // Marks still up stay up: an engine closed while reading those shapes is judged by the next one. Their locks go with it.
      for (const release of held.values()) release();
      held.clear();
      marks.close?.();
    },
  };
}
