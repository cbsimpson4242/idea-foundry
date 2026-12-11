// Computing drawing views (docs/DRAWINGS.md): one view at a time in the drawing worker (kernel-client.js drawView), each result kept
// by its key (the model's geometry token and the view's request: drawing-views.js viewRequest), so a view is computed once per state of
// the model, Undo and Redo find earlier results again, and settings that only change how lines are drawn never recompute. No DOM.
//
// A slot is one view of one sheet ('<sheet id>/<view id>'). While its current key has no result, the slot shows its last result
// marked out of date ('stale'), then 'waiting' / 'computing' once it is asked for, and 'current' when the new result arrives.
export const RESULT_LIMIT = 80;

export function createDrawingCompute({ draw, cancel = () => {}, onChange = () => {}, limit = RESULT_LIMIT }) {
  const results = new Map();          // key -> result (insertion order = least recently used first)
  const latest = new Map();           // slot -> { key, result }: the last result each slot showed
  const failures = new Map();         // key -> message
  let queue = [];                     // [{ slot, key, features, request }]
  let running = null;                 // the job in the worker
  let progress = null;                // { phase, current?, total? } of the running job
  let done = 0, planned = 0;          // jobs finished and asked for since the queue was last empty
  let stopped = false;
  let serial = 0;

  const remember = (key, result) => {
    results.delete(key);
    results.set(key, result);
    while (results.size > limit) results.delete(results.keys().next().value);
  };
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
      const result = await draw(job.features, job.request, { onProgress: (update) => { if (mine === serial) { progress = update; onChange(); } } });
      remember(job.key, result);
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
    clear() { results.clear(); latest.clear(); failures.clear(); queue = []; },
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
