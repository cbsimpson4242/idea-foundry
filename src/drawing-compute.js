// Computing drawing views (docs/DRAWINGS.md): one view at a time in the drawing worker (kernel-client.js drawView), each result kept
// by its key (the model's geometry token and the view's request: drawing-views.js viewRequest), so a view is computed once per state of
// the model, Undo and Redo find earlier results again, and settings that only change how lines are drawn never recompute. No DOM.
//
// A slot is one view of one sheet of one document ('<document>/<sheet id>/<view id>', drawing-ui.js; ids are never reused while
// a document is open). While its current key has no result, the slot shows its last result marked out of date ('stale'), then
// 'waiting' / 'computing' once it is asked for, and 'current' when the new result arrives. Keys and slots start with their
// document ('<document>|…', '<document>/…'), so `release` drops everything of a document that closed.
//
// The results kept are bounded by count and by an estimate of their size in memory (resultBytes); the least recently used go first.
// Keys held (`hold`: an export collecting every view of its sheets) are never evicted while held, even past the bounds; when the last
// hold on them ends the bounds apply again.
export const RESULT_LIMIT = 200;
export const RESULT_BYTES = 64 * 1024 * 1024;

// An estimate of the memory a result takes: 8 bytes a number, 2 a character, 16 for every array and object (drawing-kernel.js
// results are curves of numbers, centre marks and small records).
export function resultBytes(value) {
  let bytes = 0;
  const stack = [value];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === 'number' || typeof item === 'boolean') bytes += 8;
    else if (typeof item === 'string') bytes += 16 + 2 * item.length;
    else if (Array.isArray(item)) { bytes += 16; for (const child of item) stack.push(child); }
    else if (ArrayBuffer.isView(item)) bytes += 16 + item.byteLength;
    else if (item && typeof item === 'object') { bytes += 16; for (const [key, child] of Object.entries(item)) { bytes += 2 * key.length; stack.push(child); } }
  }
  return bytes;
}

// `onChange(kind)`: something a view shows changed (kind undefined), or only the running view's progress ('progress': the status
// line's words, nothing on the sheet).
export function createDrawingCompute({ draw, cancel = () => {}, onChange = () => {}, limit = RESULT_LIMIT, bytes: byteLimit = RESULT_BYTES }) {
  const results = new Map();          // key -> result (insertion order = least recently used first)
  const sizes = new Map();            // key -> resultBytes
  let total = 0;
  const latest = new Map();           // slot -> { key, result }: the last result each slot showed
  const failures = new Map();         // key -> message
  let queue = [];                     // [{ slot, key, features, request }]
  let running = null;                 // the job in the worker
  let progress = null;                // { phase, current?, total? } of the running job
  let done = 0, planned = 0;          // jobs finished and asked for since the queue was last empty
  let stopped = false;
  let serial = 0;
  const held = new Map();             // key -> number of holds

  const drop = (key) => {
    if (!results.delete(key)) return;
    total -= sizes.get(key) ?? 0;
    sizes.delete(key);
    // A slot does not hold on to a result the store let go of.
    for (const [slot, last] of latest) if (last.key === key) latest.delete(slot);
  };
  const remember = (key, result) => {
    drop(key);
    const size = resultBytes(result);
    results.set(key, result);
    sizes.set(key, size);
    total += size;
    trim();
  };
  // Least recently used first, but never a held key, and never the newest result even when it alone is over the limit (the view on
  // screen needs it).
  function trim() {
    if (results.size <= limit && total <= byteLimit) return;
    const keys = [...results.keys()];
    const newest = keys.at(-1);
    for (const key of keys) {
      if (results.size <= limit && total <= byteLimit) break;
      if (key !== newest && !held.has(key)) drop(key);
    }
  }
  const touch = (key) => { const result = results.get(key); if (result) { results.delete(key); results.set(key, result); } return result; };

  async function pump() {
    if (running || stopped || !queue.length) return;
    const job = queue.shift();
    if (results.has(job.key)) { latest.set(job.slot, { key: job.key, result: touch(job.key) }); done++; onChange(); void pump(); return; }
    const mine = ++serial;
    running = job;
    progress = { phase: 'preparing' };
    onChange();
    try {
      const result = await draw(job.features, job.request, { onProgress: (update) => { if (mine === serial) { progress = update; onChange('progress'); } } });
      if (!job.released) remember(job.key, result);
      failures.delete(job.key);
    } catch (error) {
      if (mine === serial && !stopped) failures.set(job.key, error instanceof Error ? error.message : String(error));
    }
    if (mine !== serial) return;
    running = null;
    progress = null;
    done++;
    if (results.has(job.key)) {
      latest.set(job.slot, { key: job.key, result: results.get(job.key) });
      // Other slots waiting for the same key share it.
      for (const other of queue) if (other.key === job.key) latest.set(other.slot, { key: job.key, result: results.get(job.key) });
      queue = queue.filter((other) => other.key !== job.key);
    }
    if (!queue.length) done = planned = 0;
    onChange();
    void pump();
  }

  return {
    // The views that should be current now: [{ slot, key, features, request }], in the order they should be computed. Waiting jobs
    // that are no longer asked for are dropped (a running one finishes: its result is kept for its key). A failed key is not retried
    // until `retry`.
    want(jobs) {
      stopped = false;
      const wanted = jobs.filter((job) => !failures.has(job.key));
      for (const job of wanted) if (results.has(job.key)) latest.set(job.slot, { key: job.key, result: touch(job.key) });
      const pending = wanted.filter((job) => !results.has(job.key) && job.key !== running?.key);
      const before = queue.map((job) => `${job.slot}|${job.key}`).join('\n');
      queue = pending;
      if (queue.map((job) => `${job.slot}|${job.key}`).join('\n') !== before) {
        planned = done + queue.length + (running ? 1 : 0);
        onChange();
      }
      void pump();
    },
    // Keep the results of these keys (when they arrive) out of eviction until the returned function is called: an export needs every
    // view of its sheets at once, however many there are and however large.
    hold(keys) {
      const mine = [...new Set(keys)];
      for (const key of mine) held.set(key, (held.get(key) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        for (const key of mine) { const count = (held.get(key) ?? 1) - 1; if (count > 0) held.set(key, count); else held.delete(key); }
        trim();
      };
    },
    // Forget the failures of these keys (the user asked to try again).
    retry(keys) { keys.forEach((key) => failures.delete(key)); },
    // Stop: the running view is abandoned (its worker replaced) and nothing more is computed until the next `want`.
    stop() {
      if (!running && !queue.length) return;
      stopped = true;
      serial++;
      queue = [];
      running = null;
      progress = null;
      done = planned = 0;
      cancel();
      onChange();
    },
    // What a slot shows for the view's current key: { state, result, error }.
    entry(slot, key) {
      if (results.has(key)) return { state: 'current', result: results.get(key), error: '' };
      const last = latest.get(slot);
      const result = last?.result ?? null;
      if (failures.has(key)) return { state: 'failed', result, error: failures.get(key) };
      if (running?.key === key) return { state: 'computing', result, error: '' };
      if (queue.some((job) => job.key === key)) return { state: 'waiting', result, error: '' };
      return { state: result ? 'stale' : 'waiting', result, error: '' };
    },
    // Whether a slot has a result for exactly this key (without computing anything).
    has: (key) => results.has(key),
    lastKey: (slot) => latest.get(slot)?.key ?? null,
    // { busy, view, views, slot, progress } for the status line: view `view` of `views` asked for is running; `progress` is its own
    // report (analysis-client.js phases, drawing-kernel.js drawingHide / drawingLink).
    status() {
      if (!running) return { busy: false };
      return { busy: true, view: Math.min(planned, done + 1), views: Math.max(planned, 1), slot: running.slot, progress: progress ?? {} };
    },
    // Wait until every wanted view has a result or failed (exports). Resolves false when stopped.
    async settled(poll = (resolve) => setTimeout(resolve, 50)) {
      while (running || queue.length) {
        if (stopped) return false;
        await new Promise(poll);
      }
      return !stopped;
    },
    // Forget what every slot showed last (another document is shown): results stay, found again by their keys.
    forget() { latest.clear(); },
    // Drop every result, failure, slot and waiting job of a document (its tab closed, or a project was opened in its place). A
    // running job of it is abandoned without a cancel (its engine is going away with the document).
    release(document) {
      const key = `${document}|`, slot = `${document}/`;
      for (const name of [...results.keys()]) if (name.startsWith(key)) drop(name);
      for (const name of [...failures.keys()]) if (name.startsWith(key)) failures.delete(name);
      for (const name of [...latest.keys()]) if (name.startsWith(slot)) latest.delete(name);
      queue = queue.filter((job) => !job.key.startsWith(key));
      if (running?.key.startsWith(key)) { running.released = true; serial++; running = null; progress = null; done = planned = 0; void pump(); }
      onChange();
    },
    // { results, bytes, held } kept now (tests, the status of a long session).
    size: () => ({ results: results.size, bytes: total, held: held.size }),
    clear() { results.clear(); sizes.clear(); total = 0; latest.clear(); failures.clear(); queue = []; },
  };
}

// The status line's words for a running computation.
export function computeText(status) {
  if (!status.busy) return '';
  const which = status.views > 1 ? `view ${status.view} of ${status.views}` : 'the view';
  const { phase, current, total } = status.progress ?? {};
  if (phase === 'engine') return `Drawing ${which}: starting the drawing engine…`;
  if (phase === 'rebuild' && total) return `Drawing ${which}: rebuilding the model (step ${Math.min(total, (current ?? 0) + 1)} of ${total})…`;
  if (phase === 'handover') return `Drawing ${which}: taking the model's exact bodies…`;
  if (phase === 'drawingHide') return `Drawing ${which}: removing hidden lines…`;
  if (phase === 'drawingLink' && total) return `Drawing ${which}: tracing edges (body ${current + 1} of ${total})…`;
  if (phase === 'previous') return `Drawing ${which}: waiting for the previous calculation…`;
  return `Drawing ${which}…`;
}

// A short fixed-length name for a long text (the model's geometry token), for result keys: two 53-bit hashes, so two different
// models sharing a key is not a practical concern.
export function hashText(text) {
  const hash = (seed) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };
  return `${hash(1)}.${hash(2)}.${text.length.toString(36)}`;
}
