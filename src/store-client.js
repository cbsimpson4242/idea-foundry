// The app's client for the project store service (deploy/store.py, reached at /api/store/; docs/PROJECT_STORE.md is
// the contract). Plain functions over an injectable `fetch`, so the module runs the same in the page and in Node's test runner
// against a real store.py. No DOM, no app state: store-ui.js decides what to do with the answers.
//
// - Every write carries `X-Foundry-Store: 1`; the text headers (name, machine, note) are percent-encoded UTF-8.
// - Project and draft bodies are gzip-compressed into a Blob with CompressionStream before they are sent: the store needs a
//   Content-Length, so a streaming request body is never used. The source string is wrapped in one Blob and not kept.
// - Every request has a timeout and takes an AbortSignal. A body download resets its timeout on every chunk it receives, so a
//   slow but moving download of a large project is never cut off, and reports its progress.
// - Failures are StoreError with `kind`: 'unreachable' (no answer, or serve.py without a store behind it), 'timeout', 'aborted'
//   (the caller's signal), 'gone' (404), 'deleted' (410), 'full' (507), 'too-large' (413), 'limit' (409 for a count limit),
//   'refused' (400/403/411/415/428), 'uncertain' (500 {uncertain}: the store could not confirm a save's commit), 'held' (503 from the
//   store itself: the project is held until the service restarts), 'damaged' (500 {damaged}: a stored body is damaged), 'improper'
//   (an answer that is not the store's: a 404 or 410 without the store's JSON, as a proxy in front of it might give) or 'server'.
//   `message` is the store's own `error` text when it sent one. An upload that was stopped or timed out after its request had
//   started has `sent: true`: the store may have received the whole body and kept it.
// - Arguments are checked before anything is sent; a bad one rejects the returned promise (StoreError 'refused'), never throws.
// - A save against a base that is not the latest save does not throw: it resolves { conflict: true, latest } (409).

export const STORE_BASE = '/api/store/';
export const STORE_API = 1;
export const DETECT_TIMEOUT = 5000;
const REQUEST_TIMEOUT = 30000;
// Uploads cannot report progress through fetch: their timeout grows with the size (at least a minute, then 2 s per MB).
const uploadTimeout = (bytes) => Math.max(60000, Math.ceil(bytes / 1048576) * 2000 + 30000);
// A download fails only after this long without receiving anything.
const IDLE_TIMEOUT = 60000;
export const LONG_POLL_WAIT = 25;
export const PROJECT_ID = /^[a-z0-9]{16,32}$/;
export const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;

export class StoreError extends Error {
  constructor(message, { kind = 'server', status = 0, body = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'StoreError';
    this.kind = kind;
    this.status = status;
    this.body = body;
  }
}

const kindOf = (status, body) => {
  if (status === 404 && body?.store === false) return 'unreachable'; // serve.py without --store
  if (status === 500 && body?.uncertain === true) return 'uncertain';
  if (status === 500 && body?.damaged === true) return 'damaged';
  if (status === 503 && typeof body?.error === 'string') return 'held';
  if (status === 502 || status === 503 || status === 504) return 'unreachable';
  // The store answers every error with JSON {error}; a 5xx without it comes from a proxy in front that could not reach the store
  // (the Vite dev server's proxy answers 500 then).
  if (status >= 500 && typeof body?.error !== 'string') return 'unreachable';
  // Only the store's own JSON says a project is gone or deleted; a bare 404 or 410 comes from something in front of it.
  if ((status === 404 || status === 410) && typeof body?.error !== 'string') return 'improper';
  if (status === 404) return 'gone';
  if (status === 410) return 'deleted';
  if (status === 507) return 'full';
  if (status === 413) return 'too-large';
  if (status === 409) return 'limit';
  if (status >= 500) return 'server';
  return 'refused';
};

// A random id for a draft session (22 base64url characters).
export function newSessionId(crypto = globalThis.crypto) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// `source` (a string or a Blob) gzip-compressed into a Blob. `onProgress(done, total)` follows the uncompressed bytes read.
export async function gzipBlob(source, { onProgress = null, signal } = {}) {
  const input = typeof source === 'string' ? new Blob([source]) : source;
  const total = input.size;
  let done = 0;
  let stream = input.stream();
  if (onProgress) {
    stream = stream.pipeThrough(new TransformStream({ transform(chunk, controller) { done += chunk.byteLength; onProgress(done, total); controller.enqueue(chunk); } }));
  }
  const packed = stream.pipeThrough(new CompressionStream('gzip'), signal ? { signal } : undefined);
  return new Response(packed).blob();
}

const anySignal = (signals) => {
  const list = signals.filter(Boolean);
  if (list.length < 2) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const controller = new AbortController();
  for (const signal of list) {
    if (signal.aborted) { controller.abort(signal.reason); break; }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
};
const header = (value) => encodeURIComponent(String(value ?? ''));
const decodeHeader = (value) => { try { return decodeURIComponent(value ?? ''); } catch { return value ?? ''; } };
const segment = (value) => encodeURIComponent(String(value));
const checkId = (id) => { if (!PROJECT_ID.test(String(id))) throw new StoreError('That is not a store project id.', { kind: 'refused' }); return id; };
const checkSession = (session) => { if (!SESSION_ID.test(String(session))) throw new StoreError('That is not a draft session id.', { kind: 'refused' }); return session; };
export const ENTRY_KEY = /^[0-9a-f]{16}\.[1-9][0-9]{0,6}$/;
const checkEntryKey = (key) => { if (!ENTRY_KEY.test(String(key))) throw new StoreError('That is not a geometry entry address.', { kind: 'refused' }); return key; };
const draftPath = (id, session) => (id ? `projects/${checkId(id)}/drafts/${checkSession(session)}` : `drafts/${checkSession(session)}`);

// `fetch`: the page's fetch (or Node's in tests). `base`: where the API lives ('/api/store/' in the page, a full URL in tests).
export function createStoreClient({ fetch = globalThis.fetch?.bind(globalThis), base = STORE_BASE, timeout = REQUEST_TIMEOUT, compress = gzipBlob } = {}) {
  const url = (path) => `${base}${path}`;

  // One request. `ms` is the timeout; a download passes `idle` instead and handles its own timer. Resolves the Response for any
  // HTTP status (the caller reads `ok`); a failure to get an answer throws StoreError.
  async function send(method, path, { headers = {}, body, signal, ms = timeout } = {}) {
    const timer = new AbortController();
    const handle = ms ? setTimeout(() => timer.abort(new DOMException('timeout', 'TimeoutError')), ms) : null;
    const all = { ...headers };
    if (method !== 'GET' && method !== 'HEAD') all['X-Foundry-Store'] = '1';
    try {
      return { response: await fetch(url(path), { method, headers: all, body, signal: anySignal([signal, timer.signal]), cache: 'no-store', credentials: 'same-origin' }), timer, handle };
    } catch (cause) {
      if (handle) clearTimeout(handle);
      throw failure(cause, signal, timer.signal);
    }
  }
  function failure(cause, signal, timerSignal) {
    if (cause instanceof StoreError) return cause;
    if (signal?.aborted) return new StoreError('Stopped.', { kind: 'aborted', cause });
    if (timerSignal?.aborted) return new StoreError('the project store did not answer in time', { kind: 'timeout', cause });
    return new StoreError('the project store could not be reached', { kind: 'unreachable', cause });
  }
  async function errorFrom(response) {
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    const text = typeof body?.error === 'string' && body.error ? body.error : `the store answered ${response.status}`;
    return new StoreError(text, { kind: kindOf(response.status, body), status: response.status, body });
  }
  // A JSON request: resolves the parsed answer, or throws StoreError for any error status.
  async function json(method, path, { value, headers = {}, signal, ms } = {}) {
    const extra = value === undefined ? headers : { 'Content-Type': 'application/json', ...headers };
    const { response, handle, timer } = await send(method, path, { headers: extra, body: value === undefined ? undefined : JSON.stringify(value), signal, ms });
    try {
      if (!response.ok) throw await errorFrom(response);
      return await response.json();
    } catch (cause) { throw failure(cause, signal, timer.signal); } finally { if (handle) clearTimeout(handle); }
  }
  // A body upload (project, draft): the source is compressed first (unless `encoded`: a Blob that is gzip already), then sent with
  // its length.
  async function upload(method, path, { body, encoded = false, headers = {}, signal, onProgress = null }) {
    let blob = body;
    if (!encoded) {
      try { blob = await compress(body, { signal, onProgress: onProgress ? (done, total) => onProgress({ phase: 'compress', done, total }) : null }); } catch (cause) {
        if (signal?.aborted) throw new StoreError('Stopped.', { kind: 'aborted', cause });
        throw cause;
      }
    }
    if (signal?.aborted) throw new StoreError('Stopped.', { kind: 'aborted' });
    onProgress?.({ phase: 'upload', done: 0, total: blob.size });
    let answer;
    try { answer = await send(method, path, { headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...headers }, body: blob, signal, ms: uploadTimeout(blob.size) }); } catch (cause) {
      // The request had started: fetch cannot say how much of the body went out, so the store may have it all.
      if (cause instanceof StoreError && (cause.kind === 'aborted' || cause.kind === 'timeout')) cause.sent = true;
      throw cause;
    }
    const { response, handle, timer } = answer;
    try {
      if (response.status === 409 && method === 'PUT' && path.startsWith('projects/') && !path.includes('/drafts/') && !path.endsWith('/geometry')) {
        let answer = null;
        try { answer = await response.json(); } catch { answer = null; }
        if (answer?.latest) return { conflict: true, latest: answer.latest, error: answer.error ?? '' };
        throw new StoreError(answer?.error || 'the store refused the save', { kind: 'limit', status: 409, body: answer });
      }
      if (!response.ok) throw await errorFrom(response);
      return { ...(await response.json()), compressedBytes: blob.size };
    } catch (cause) {
      const error = failure(cause, signal, timer.signal);
      // Stopped while the answer was on its way: the store had the whole body.
      if (error.kind === 'aborted' || error.kind === 'timeout') error.sent = true;
      throw error;
    } finally { if (handle) clearTimeout(handle); }
  }
  // A body download (a save or a draft) as text, or as a Blob (`asBlob`: the page then never holds the text). `expected` (bytes,
  // when known) lets `onProgress` give a fraction.
  async function download(path, { signal, onProgress = null, expected = 0, asBlob = false } = {}) {
    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(), IDLE_TIMEOUT);
    const poke = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), IDLE_TIMEOUT); };
    const both = anySignal([signal, idle.signal]);
    try {
      let response;
      try { response = await fetch(url(path), { method: 'GET', signal: both, cache: 'no-store', credentials: 'same-origin' }); } catch (cause) { throw failure(cause, signal, idle.signal); }
      poke();
      if (!response.ok) throw await errorFrom(response);
      const meta = {
        save: Number(response.headers.get('X-Foundry-Save')) || null,
        name: decodeHeader(response.headers.get('X-Foundry-Name')),
        savedAt: response.headers.get('X-Foundry-Saved-At') || null,
        machine: decodeHeader(response.headers.get('X-Foundry-Machine')),
        sha256: response.headers.get('X-Foundry-Sha256') || null,
        baseSave: Number(response.headers.get('X-Foundry-Base-Save')) || null,
        deleted: response.headers.get('X-Foundry-Deleted') === '1',
      };
      let text, blob = null;
      if (!response.body || !onProgress) { if (asBlob) blob = await response.blob(); else text = await response.text(); }
      else {
        const reader = response.body.getReader();
        const chunks = [];
        let done = 0;
        for (;;) {
          let step;
          try { step = await reader.read(); } catch (cause) { throw failure(cause, signal, idle.signal); }
          if (step.done) break;
          poke();
          chunks.push(step.value);
          done += step.value.byteLength;
          onProgress({ phase: 'download', done, total: expected });
        }
        // The chunks become one Blob and are let go before the text is made, so at most the bytes and the text exist at once.
        blob = new Blob(chunks, { type: 'application/json' });
        chunks.length = 0;
        if (!asBlob) { text = await blob.text(); blob = null; }
      }
      return asBlob ? { blob, ...meta } : { text, ...meta };
    } catch (cause) { throw failure(cause, signal, idle.signal); } finally { clearTimeout(timer); }
  }
  // The numbers of the store's lists are made sure of here, since pages put them into their HTML: an entry whose save number (or
  // another `keys` number) is not a whole number is dropped, a count that is not one is 0, and a list of uses keeps only
  // { id, save } with a whole save (null stays null: not known).
  const whole = (value) => Number.isSafeInteger(value) && value >= 0;
  const cleanUses = (uses) => (uses === null ? null : Array.isArray(uses) ? uses.filter((use) => use && typeof use.id === 'string' && whole(use.save) && use.save > 0).map(({ id, save }) => ({ id, save })) : []);
  const numbered = (items, keys = ['save']) => (Array.isArray(items) ? items : []).filter((item) => item && typeof item === 'object' && keys.every((key) => whole(item[key])))
    .map((item) => ({ ...item, ...('usedInCount' in item ? { usedInCount: whole(item.usedInCount) ? item.usedInCount : 0 } : {}), ...('uses' in item ? { uses: cleanUses(item.uses) } : {}) }));
  // The store projects a save links to (linked parts), as X-Foundry-Uses; nothing is sent for a document without links.
  const usesHeaders = (uses) => (Array.isArray(uses) && uses.length ? { 'X-Foundry-Uses': header(JSON.stringify(uses.map(({ id, save }) => ({ id: checkId(id), save: Number(save) })))) } : {});
  const machineHeaders = ({ machine, note, session, name } = {}) => ({
    ...(machine ? { 'X-Foundry-Machine': header(machine) } : {}),
    ...(note ? { 'X-Foundry-Note': header(note) } : {}),
    ...(session ? { 'X-Foundry-Session': checkSession(session) } : {}),
    ...(name ? { 'X-Foundry-Name': header(name) } : {}),
  });

  const api = {
    base,
    // { api, mirror, data, time } or throws.
    status: ({ signal, ms } = {}) => json('GET', 'status', { signal, ms }),
    // The store's status when one answers with a supported API, else null (no store here: today's file-only app).
    async detect({ signal, ms = DETECT_TIMEOUT } = {}) {
      try {
        const answer = await json('GET', 'status', { signal, ms });
        return answer && answer.api === STORE_API ? answer : null;
      } catch { return null; }
    },
    // What GET status says about this origin: { state: 'store', status } (a store with a supported API), { state: 'none' } (a
    // definite answer that there is no store: {"store": false} with 404 or 200, or a server that knows nothing of /api/store/: a
    // 404 or a page that is not the store's JSON) or { state: 'down', error } (no answer, a timeout, a 5xx: something that should
    // reach a store could not). `seen`: a store has answered at this origin before; then only {"store": false} means none.
    async probe({ signal, ms = DETECT_TIMEOUT, seen = false } = {}) {
      let sent;
      try { sent = await send('GET', 'status', { signal, ms }); } catch (error) { return { state: 'down', error }; }
      const { response, handle, timer } = sent;
      try {
        let body = null;
        try { body = await response.json(); } catch { body = null; }
        if (body && body.store === false) return { state: 'none' };
        if (response.ok && body && body.api === STORE_API) return { state: 'store', status: body };
        const error = new StoreError(`the store answered ${response.status}`, { kind: response.status >= 500 ? 'unreachable' : 'improper', status: response.status, body });
        // A newer store's API, or a server without any store behind it: there is no store this page can use.
        if (!seen && (response.status === 404 || response.ok)) return { state: 'none' };
        return { state: 'down', error };
      } catch (cause) { return { state: 'down', error: failure(cause, signal, timer.signal) }; } finally { if (handle) clearTimeout(handle); }
    },
    list: async ({ signal } = {}) => numbered((await json('GET', 'projects', { signal })).projects),
    listDeleted: async ({ signal } = {}) => numbered((await json('GET', 'deleted', { signal })).projects),
    // body: the project text (or a Blob of it; `encoded`: a Blob that is gzip-compressed already). Resolves { id, name, folder,
    // save: 1, savedAt }.
    create: ({ body, encoded, name, machine, note, session, uses, signal, onProgress } = {}) => upload('POST', 'projects', { body, encoded, signal, onProgress, headers: { ...machineHeaders({ machine, note, session, name: name || 'Untitled' }), ...usesHeaders(uses) } }),
    // base: the save this body was edited from, or 'force'. Resolves { id, save, savedAt, unchanged? } or { conflict: true, latest }.
    save: (id, { body, encoded, base, machine, note, session, uses, signal, onProgress } = {}) => {
      if (base !== 'force' && !(Number.isInteger(base) && base > 0)) throw new StoreError('A save needs the save it was based on.', { kind: 'refused' });
      return upload('PUT', `projects/${checkId(id)}`, { body, encoded, signal, onProgress, headers: { 'X-Foundry-Base-Save': String(base), ...machineHeaders({ machine, note, session }), ...usesHeaders(uses) } });
    },
    // A part's built solids at save N (linked parts): { text, save, name, deleted }, or null when the store keeps none for that save
    // (derived data: it may be absent). `put` keeps them: { id, save, bytes, sha256, unchanged? }.
    async geometry(id, save, { signal, onProgress, expected } = {}) {
      if (!(Number.isInteger(save) && save > 0)) throw new StoreError('A save number is needed.', { kind: 'refused' });
      try { return await download(`projects/${checkId(id)}/saves/${save}/geometry`, { signal, onProgress, expected }); } catch (error) {
        if (error instanceof StoreError && error.status === 404 && error.body?.geometry === false) return null;
        throw error;
      }
    },
    // The first geometry kept for a save wins: other bytes resolve { conflict: true } (nothing changed), unless `replace` (the app
    // proved the kept copy bad: X-Foundry-Replace-Geometry).
    async putGeometry(id, save, text, { signal, replace = false } = {}) {
      if (!(Number.isInteger(save) && save > 0)) throw new StoreError('A save number is needed.', { kind: 'refused' });
      try { return await upload('PUT', `projects/${checkId(id)}/saves/${save}/geometry`, { body: text, signal, headers: replace ? { 'X-Foundry-Replace-Geometry': '1' } : {} }); } catch (error) {
        if (error instanceof StoreError && error.status === 409 && error.body?.conflict === true) return { conflict: true, error: error.message };
        throw error;
      }
    },
    // Shared geometry cache entries (geometry-share.js; deploy/store.py EntryCache). `geometryEntries`: { entries, off? } of a
    // project, only those of `engine`, `cacheFormat` and `codec` when given. `openGeometryEntry`: { body (a ReadableStream the
    // caller reads or cancels), bytes, sha256, record } or null when none is kept; it has no timeout of its own (the caller's
    // signal stops it). `putGeometryEntry`: `blob` kept as it is (compressed by the caller; `record` carries its sha256, which the
    // store checks, and the save it was built from), resolves the record, { conflict: true } (another entry is kept there;
    // `replace` replaces it) or { refused: true } (these bytes were proved bad). `dropGeometryEntry`: the entry proved bad: deleted
    // only while it still holds `sha256`, whose bytes the store refuses from then on (also when it answers 404 or 412).
    geometryEntries: async (id, { engine, cacheFormat, codec, signal, ms } = {}) => {
      const query = new URLSearchParams({ ...(engine ? { engine } : {}), ...(cacheFormat ? { cacheFormat: String(cacheFormat) } : {}), ...(codec ? { codec: String(codec) } : {}) });
      const answer = await json('GET', `projects/${checkId(id)}/geometry-cache?${query}`, { signal, ms });
      return { entries: Array.isArray(answer?.entries) ? answer.entries.filter((entry) => entry && typeof entry === 'object') : [], off: answer?.off === true };
    },
    async openGeometryEntry(id, key, { signal } = {}) {
      const { response } = await send('GET', `projects/${checkId(id)}/geometry-cache/${checkEntryKey(key)}`, { signal, ms: 0 });
      if (response.status === 404) {
        const error = await errorFrom(response);
        if (error.body?.entry === false) return null;
        throw error;
      }
      if (!response.ok) throw await errorFrom(response);
      let record = null;
      try { record = JSON.parse(decodeURIComponent(response.headers.get('X-Foundry-Entry') ?? '')); } catch { record = null; }
      return { body: response.body, bytes: Number(response.headers.get('Content-Length')) || 0, sha256: /^"([0-9a-f]{64})"$/.exec(response.headers.get('ETag') ?? '')?.[1] ?? null, record };
    },
    async putGeometryEntry(id, key, blob, record, { machine, replace = false, signal } = {}) {
      const headers = { 'Content-Type': 'application/octet-stream', 'X-Foundry-Entry': header(JSON.stringify(record)), ...machineHeaders({ machine }), ...(replace ? { 'X-Foundry-Replace-Entry': '1' } : {}) };
      const { response, handle, timer } = await send('PUT', `projects/${checkId(id)}/geometry-cache/${checkEntryKey(key)}`, { headers, body: blob, signal, ms: uploadTimeout(blob.size) });
      try {
        if (!response.ok) {
          const error = await errorFrom(response);
          if (error.status === 409 && error.body?.conflict === true) return { conflict: true };
          if (error.status === 409 && error.body?.refused === true) return { refused: true };
          throw error;
        }
        return await response.json();
      } catch (cause) { throw failure(cause, signal, timer.signal); } finally { if (handle) clearTimeout(handle); }
    },
    dropGeometryEntry: (id, key, sha256, { signal } = {}) => json('DELETE', `projects/${checkId(id)}/geometry-cache/${checkEntryKey(key)}`, { headers: sha256 ? { 'If-Match': `"${sha256}"` } : {}, signal }),
    // The live projects whose latest save links to this one: [{ id, name, save, pinned }].
    usedIn: async (id, { signal } = {}) => numbered((await json('GET', `projects/${checkId(id)}/used-in`, { signal })).usedIn, ['save', 'pinned']),
    // The latest save (save: null) or save N, as { text, save, name, savedAt, machine, sha256, deleted } (`asBlob`: { blob, ... }).
    open: (id, { save = null, signal, onProgress, expected, asBlob } = {}) => download(save ? `projects/${checkId(id)}/saves/${Number(save)}` : `projects/${checkId(id)}`, { signal, onProgress, expected, asBlob }),
    saves: async (id, { signal } = {}) => { const answer = await json('GET', `projects/${checkId(id)}/saves`, { signal }); return { ...answer, saves: numbered(answer.saves) }; },
    rename: (id, name, { signal } = {}) => json('POST', `projects/${checkId(id)}/rename`, { value: { name }, signal }),
    duplicate: (id, name, { machine, signal } = {}) => json('POST', `projects/${checkId(id)}/duplicate`, { value: { name }, headers: machineHeaders({ machine }), signal }),
    remove: (id, { signal } = {}) => json('DELETE', `projects/${checkId(id)}`, { signal }),
    restore: (id, { signal } = {}) => json('POST', `deleted/${checkId(id)}/restore`, { signal }),
    // Drafts: `id` null for a project that was never saved.
    drafts: async (id = null, { signal } = {}) => (await json('GET', id ? `projects/${checkId(id)}/drafts` : 'drafts', { signal })).drafts ?? [],
    putDraft: (id, session, { body, encoded, base = null, machine, name, signal } = {}) => upload('PUT', draftPath(id, session), { body, encoded, signal, headers: { ...(id && base ? { 'X-Foundry-Base-Save': String(base) } : {}), ...machineHeaders({ machine, name }) } }),
    getDraft: (id, session, { signal, onProgress, expected, asBlob } = {}) => download(draftPath(id, session), { signal, onProgress, expected, asBlob }),
    deleteDraft: (id, session, { signal } = {}) => json('DELETE', draftPath(id, session), { signal }),
    exports: async (id, { signal } = {}) => (await json('GET', `projects/${checkId(id)}/exports`, { signal })).exports ?? [],
    // `data`: the file's bytes (Uint8Array or Blob). An STL or STEP file is sent compressed; a 3MF is a zip already.
    async putExport(id, file, data, { signal } = {}) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const packed = /\.(stl|step)$/i.test(file) ? await compress(blob, { signal }) : blob;
      const { response, handle, timer } = await send('PUT', `projects/${checkId(id)}/exports/${segment(file)}`, {
        headers: { 'Content-Type': 'application/octet-stream', ...(packed === blob ? {} : { 'Content-Encoding': 'gzip' }) }, body: packed, signal, ms: uploadTimeout(packed.size),
      });
      try {
        if (!response.ok) throw await errorFrom(response);
        return { ...(await response.json()), created: response.status === 201 };
      } catch (cause) { throw failure(cause, signal, timer.signal); } finally { if (handle) clearTimeout(handle); }
    },
    exportUrl: (id, file) => url(`projects/${checkId(id)}/exports/${segment(file)}`),
    // The change feed: { cursor, reset, changes, retryAfter? }. Without `since` it answers the current cursor. `wait` (s) long-polls;
    // `retryAfter` (s) says to wait that long before asking again (too many long polls are waiting).
    changes: (since = '', { wait = 0, signal } = {}) => json('GET', `changes?${new URLSearchParams({ ...(since ? { since } : {}), ...(wait ? { wait: String(wait) } : {}) })}`, { signal, ms: (wait + 15) * 1000 }),
  };
  // Every request method answers through its promise, also for an argument it refuses (a caller attaches .catch once).
  for (const [key, value] of Object.entries(api)) {
    if (typeof value !== 'function' || key === 'exportUrl') continue;
    api[key] = (...args) => { try { return Promise.resolve(value(...args)); } catch (cause) { return Promise.reject(cause); } };
  }
  return api;
}
