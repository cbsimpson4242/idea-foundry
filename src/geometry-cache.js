// The geometry cache: the finished exact shapes of a document, kept in this browser's IndexedDB so that reloading the page (Ctrl+R),
// reopening the app or opening the same unchanged project file again on this computer does not rebuild every step. It lives in the
// modeling worker (kernel.worker.js); nothing of it reaches the page except progress and a short note when an entry is written.
//
// What an entry is: a complete checkpoint of one document (kernel.js, Checkpoints): every body's exact shape as OCCT binary B-rep
// (brep-transfer.js) with its plain record and its display record (tessellation, faces, edges: what the screen mesh is made of), the
// document's sketch projections, boundary and joint reports, the pattern facts later Features patterns need (their tool shapes as
// B-rep too), and how long each step took to build. Or, for a document whose build fails at a step, that step and its message
// (a `failure` entry), so the editor goes straight to its retry without that step instead of replaying everything before it.
//
// The key: the document as the evaluator's own step keys (kernel.js stepKey: what the kernel reads of each resolved step) and the
// exact engine build. The build is told by the production worker's own file name, which carries a content hash of the whole worker
// bundle (Vite; the engine's WebAssembly file is named by its hash inside it), and the WebAssembly file in use (single- or
// multi-threaded), and the bundled font files (sketch-text-font-urls.js: separate assets, each named by its content hash, which sketch
// text is built from but the worker bundle no longer holds), as one digest of their names. A development build has no hash in its
// worker's name, or in a font's: there the cache is off. So any release that changes anything in the worker, or a font, rebuilds
// once. A lookup compares an index hash first and then every step key in full, so a wrong hit
// cannot happen. An entry also serves a longer document that starts with the same steps (the evaluator resumes after it).
//
// Writing: after a successful accepted evaluation (a commit, Undo, Redo, a marker move, opening) of a document whose cold rebuild
// took at least WORTH_MS (by the evaluator's own step times), once the worker has been idle for WRITE_IDLE_MS. The bodies are
// written one at a time, one task each; a request that arrives meanwhile abandons the write (it is tried again at the next idle).
// Reading: before an evaluation that would otherwise replay steps estimated at LOOKUP_MS or more (every step counts as expensive on
// a fresh engine), the longest matching entry is read, checked and handed to the evaluator as a checkpoint; the evaluation then
// resumes from it as from any checkpoint, so the result is made by the same code as after a rebuild. Anything doubtful (format,
// engine, keys, counts, a shape that does not read back, ids, sizes) deletes the entry and the document is rebuilt. An entry being
// read is marked first; one still marked at the next start (the engine crashed reading it) is deleted.
// Several engines share the database: every open document (tab) has its own modeling worker, and other windows of the app have
// theirs. So the index is read again before each lookup and each write (another engine may have written, evicted or cleared
// entries since), and the mark is held with a Web Lock while it is up: a mark whose lock is held is another engine reading the
// entry right now, not one that crashed, and it is left alone (where Web Locks are missing, marks are only judged at the start).
// The OCCT side (brep-transfer.js writeExactBodies / readExactBodies) is passed in as `brep: { write, read }`, so the page can use
// dropGeometryCache without loading the engine's code.
// Bounded: at most MAX_ENTRIES entries and MAX_BYTES in all, least recently used out. Without IndexedDB, or when storage fails or
// is full, the cache is quietly off (or the write is dropped). Restart geometry engine deletes the whole cache (kernel-client.js).

export const CACHE_DATABASE = 'idea-foundry-geometry';
// 2: a body's record may carry `shapeMarks` (kernel.js shapeMarks: its shape's inherited reach box and sound mark); entries of
// format 1 lack them and are rebuilt.
export const CACHE_FORMAT = 2;
export const WORTH_MS = 3000;
export const LOOKUP_MS = 1000;
export const WRITE_IDLE_MS = 1000;
export const MAX_ENTRIES = 4;
export const MAX_BYTES = 512 * 1024 * 1024;
const SUMMARIES = 'summaries';
const ENTRIES = 'entries';

// ---- The key ---------------------------------------------------------------------------------------------------------------------
// The engine build, or null where the cache must be off (no content hash in the worker's file name: a development build).
export function engineKey({ workerUrl, wasmUrl, extra = '', fonts = [] }) {
  let worker, wasm, files;
  try { worker = new URL(workerUrl); wasm = new URL(wasmUrl, worker); files = fonts.map((font) => new URL(font, worker).pathname); } catch { return null; }
  if (!/-[\w-]{8,}\.js$/.test(worker.pathname)) return null;
  if (files.some((file) => !/-[\w-]{8,}\.\w+$/.test(file))) return null;
  const typeface = files.length ? `|fonts:${prefixHashes('', files.slice().sort(), [files.length]).get(files.length)}` : '';
  return `${worker.pathname}|${wasm.pathname}${typeface}${extra ? `|${extra}` : ''}`;
}

// Index hashes of the first `length` keys for each wanted length, in one pass: two independent 32-bit lanes over the engine key and
// the step keys. They only find candidates; a hit compares every key.
export function prefixHashes(engine, keys, lengths) {
  const wanted = new Set(lengths), hashes = new Map();
  let a = 0x811c9dc5, b = 0x2545f491;
  const feed = (text) => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 0x01000193);
      b = Math.imul(b ^ code, 0x5bd1e995); b ^= b >>> 15;
    }
    a = Math.imul(a ^ 0xff, 0x01000193); b = Math.imul(b ^ 0xff, 0x5bd1e995); b ^= b >>> 13;
  };
  const digest = () => (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  feed(String(engine));
  if (wanted.has(0)) hashes.set(0, digest());
  const last = Math.max(0, ...wanted);
  for (let index = 0; index < Math.min(last, keys.length); index++) {
    feed(keys[index]);
    if (wanted.has(index + 1)) hashes.set(index + 1, digest());
  }
  return hashes;
}
export const entryId = (hash, length) => `${hash}.${length}`;

// The entry to read for `keys`: the longest of this engine that is not shorter than `from` (steps already held by the evaluator) and
// whose index hash matches; null when none. A failure entry only serves exactly its document.
export function chooseEntry(summaries, { engine, keys, from = 0 }) {
  const fits = summaries.filter((summary) => summary.engine === engine && summary.length > from && summary.length <= keys.length && (summary.kind !== 'failure' || summary.length === keys.length));
  if (!fits.length) return null;
  const hashes = prefixHashes(engine, keys, fits.map((summary) => summary.length));
  return fits.filter((summary) => hashes.get(summary.length) === summary.hash)
    .sort((x, y) => y.length - x.length || (x.kind === 'failure' ? -1 : 1))[0] ?? null;
}

// Which entries go to make room for one of `incoming` bytes: other engines' first, then the least recently used.
export function evictionPlan(summaries, { incoming, engine = null, maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES, keep = null }) {
  // The incoming entry replaces one of the same id (`keep`).
  const order = summaries.filter((summary) => summary.id !== keep)
    .sort((x, y) => Number(x.engine === engine) - Number(y.engine === engine) || (x.usedAt ?? 0) - (y.usedAt ?? 0));
  let count = order.length + 1, bytes = incoming;
  for (const summary of order) bytes += summary.bytes ?? 0;
  const out = [];
  for (const summary of order) {
    if (count <= maxEntries && bytes <= maxBytes) break;
    out.push(summary.id); count--; bytes -= summary.bytes ?? 0;
  }
  return out;
}

// About how many bytes a stored value takes (typed arrays exactly; numbers 8, strings 2 per character).
export function approxBytes(value, seen = new Set()) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return 8;
  if (typeof value === 'string') return 2 * value.length;
  if (typeof value === 'boolean') return 4;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (typeof value !== 'object' || seen.has(value)) return 0;
  seen.add(value);
  let bytes = 0;
  if (value instanceof Map) { for (const [k, v] of value) bytes += approxBytes(k, seen) + approxBytes(v, seen); return bytes; }
  if (Array.isArray(value)) { for (const item of value) bytes += approxBytes(item, seen); return bytes + 8; }
  for (const key of Object.keys(value)) bytes += 2 * key.length + approxBytes(value[key], seen);
  return bytes;
}

// ---- Display records: their big arrays are stored as typed arrays and come back as the type they were -------------------------------
const ARRAY_TYPES = { Float64Array, Float32Array, Uint32Array, Int32Array, Uint16Array };
function packArray(values) {
  if (ArrayBuffer.isView(values)) return { type: values.constructor.name, data: values.slice() };
  if (!Array.isArray(values) || !values.every((value) => typeof value === 'number')) throw new Error('a display array is not numeric');
  return { type: 'array', data: Float64Array.from(values) };
}
function unpackArray(packed) {
  if (!packed || !ArrayBuffer.isView(packed.data)) throw new Error('a display array is missing');
  if (packed.type === 'array') return Array.from(packed.data);
  const Type = ARRAY_TYPES[packed.type];
  if (!Type || !(packed.data instanceof Type)) throw new Error('a display array has an unknown type');
  return packed.data;
}
function packDisplay(display) {
  if (!display?.mesh || display.carried) throw new Error('a body has no display of its own');
  const { mesh, ...rest } = display;
  const { vertices, normals, triangles, ...meshRest } = mesh;
  return { ...structuredClone(rest), mesh: { ...structuredClone(meshRest), vertices: packArray(vertices), normals: packArray(normals), triangles: packArray(triangles) } };
}
function unpackDisplay(packed) {
  if (packed === null) return {};
  const { mesh, ...rest } = packed;
  const display = { ...rest, mesh: { ...mesh, vertices: unpackArray(mesh?.vertices), normals: unpackArray(mesh?.normals), triangles: unpackArray(mesh?.triangles) } };
  const { vertices, normals, triangles } = display.mesh;
  const points = vertices.length / 3;
  if (!points || vertices.length % 3 || normals.length !== vertices.length || !triangles.length || triangles.length % 3) throw new Error('a display mesh has inconsistent sizes');
  for (const index of triangles) if (!(index >= 0 && index < points && Number.isInteger(index))) throw new Error('a display mesh has a stray triangle');
  if (!Array.isArray(display.faces) || !display.faces.every((face) => face && Number.isInteger(face.start) && Number.isInteger(face.count) && face.start >= 0 && face.start + face.count <= triangles.length / 3)) throw new Error('a display face is out of range');
  if (!Array.isArray(display.edges)) throw new Error('a display has no edges');
  return display;
}

// ---- Entries ---------------------------------------------------------------------------------------------------------------------
const plainError = (error) => (error instanceof Error ? { message: error.message, props: structuredClone({ ...error }) } : { message: String(error), props: {} });
const realError = (stored) => Object.assign(new Error(String(stored?.message ?? 'unknown error')), stored?.props ?? {});

// A checkpoint the evaluator handed over (kernel.js cacheSource) as an entry, written one body (or pattern record) per task.
// `stop()` says when to give up (a request arrived): then null. Throws when something cannot be written.
export async function entryOf(source, { engine, brep, stop = () => false, pause = () => new Promise((done) => setTimeout(done, 0)) }) {
  const bodies = [];
  for (const body of source.bodies) {
    if (stop()) return null;
    const [written] = brep.write([body]);
    bodies.push({ ...written, display: body.kind === 'mesh' ? null : packDisplay(body.display) });
    await pause();
  }
  const facts = [];
  for (const [index, fact] of source.facts) {
    if (stop()) return null;
    if (fact.record) {
      const { shapes, ...record } = fact.record;
      const written = brep.write(shapes);
      facts.push([index, { id: fact.id, record: { ...structuredClone(record), shapes: written.map(({ body, brep: bytes }) => ({ item: body, brep: bytes })) } }]);
      await pause();
    } else if (fact.failed) facts.push([index, { id: fact.id, failed: true, error: plainError(fact.error) }]);
    else facts.push([index, structuredClone(fact)]);
  }
  if (stop()) return null;
  return {
    format: CACHE_FORMAT, engine, kind: 'result', keys: [...source.keys], bodies, facts,
    projected: structuredClone([...source.projected]), boundary: structuredClone([...source.boundary]), joints: structuredClone([...source.joints]),
    stepMs: source.stepMs.map((ms) => (Number.isFinite(ms) ? ms : 0)),
  };
}
// What a kept failure (restore's { failure }) answers for an evaluation with `options` (kernel.worker.js): the document's rebuild fails
// there, so the evaluation is answered with it, except one with a round being edited (`options.edited`): the stricter round checks
// may refuse an earlier step instead, so it is evaluated. -> the failure to answer with, or null.
export const keptFailure = (found, options) => (found?.failure && !options?.edited ? found.failure : null);
export const failureEntry = ({ engine, keys, failure }) => ({ format: CACHE_FORMAT, engine, kind: 'failure', keys: [...keys], failure: { featureId: String(failure.featureId), error: String(failure.error) } });

// A short fingerprint of an entry's parts (its kind, steps, every body's id and the sizes of its shape and display, every pattern
// record, the reports), kept in the index beside it: an entry that lost or changed a part no longer matches its index.
export function entrySeal(entry) {
  const parts = [entry?.kind, entry?.keys?.length];
  if (entry?.kind === 'failure') parts.push(entry.failure?.featureId, entry.failure?.error?.length);
  for (const item of entry?.bodies ?? []) parts.push(item?.body?.id, item?.brep?.length ?? -1, item?.display?.mesh?.vertices?.data?.length ?? -1, item?.display?.mesh?.triangles?.data?.length ?? -1, item?.display?.faces?.length ?? -1);
  for (const [index, fact] of entry?.facts ?? []) parts.push(index, fact?.id, fact?.record?.shapes?.map((shape) => shape?.brep?.length ?? -1).join('/') ?? '');
  for (const name of ['projected', 'boundary', 'joints']) parts.push(name, entry?.[name]?.length ?? -1);
  return prefixHashes('seal', parts.map((part) => String(part)), [parts.length]).get(parts.length);
}

const isPairs = (value) => Array.isArray(value) && value.every((pair) => Array.isArray(pair) && pair.length === 2);
// Why `entry` cannot serve `keys` on this engine, or '' when it can (before its shapes are read).
export function entryProblem(entry, { engine, keys }) {
  if (!entry || typeof entry !== 'object') return 'the entry is empty';
  if (entry.format !== CACHE_FORMAT) return 'the entry has another format';
  if (entry.engine !== engine) return 'the entry is of another engine build';
  if (!Array.isArray(entry.keys) || !entry.keys.length || entry.keys.length > keys.length) return 'the entry has no steps that fit';
  for (let index = 0; index < entry.keys.length; index++) if (entry.keys[index] !== keys[index]) return 'the entry is of another document';
  if (entry.kind === 'failure') {
    if (entry.keys.length !== keys.length) return 'a failure entry is of another document';
    return typeof entry.failure?.featureId === 'string' && typeof entry.failure.error === 'string' ? '' : 'a failure entry is damaged';
  }
  if (entry.kind !== 'result') return 'the entry is of an unknown kind';
  if (!Array.isArray(entry.bodies)) return 'the entry has no bodies';
  const ids = new Set();
  for (const item of entry.bodies) {
    if (!item || typeof item.body?.id !== 'string' || ids.has(item.body.id)) return 'a body has no id or a repeated one';
    ids.add(item.body.id);
    if (!(item.brep === null || item.brep instanceof Uint8Array) || (item.brep && !item.brep.byteLength)) return 'a body\'s shape is damaged';
    if (!(item.display === null || (item.display && typeof item.display === 'object'))) return 'a body\'s display is damaged';
    if (item.body.kind !== 'mesh' && (!item.brep || !item.display)) return 'a body has no shape or display';
  }
  if (!isPairs(entry.projected) || !isPairs(entry.boundary) || !isPairs(entry.joints) || !isPairs(entry.facts)) return 'the entry\'s reports are damaged';
  if (!entry.facts.every(([index, fact]) => Number.isInteger(index) && index >= 0 && index < entry.keys.length && typeof fact?.id === 'string')) return 'a pattern record is damaged';
  if (!Array.isArray(entry.stepMs) || entry.stepMs.length !== entry.keys.length || !entry.stepMs.every(Number.isFinite)) return 'the step times are damaged';
  return '';
}

// A result entry as a checkpoint the evaluator can resume from (kernel.js seedCheckpoint): its shapes read back and checked against
// their display records. The caller owns the shapes (`release()` frees them). Throws on anything that does not hold.
export function checkpointOf(entry, brep) {
  const made = [];
  const release = () => made.forEach((shape) => { try { shape.delete(); } catch { /* freed */ } });
  try {
    const bodies = [];
    for (const item of entry.bodies) {
      const [body] = brep.read([{ body: item.body, brep: item.brep }]);
      if (body.shape) made.push(body.shape);
      body.display = body.kind === 'mesh' ? {} : unpackDisplay(item.display);
      // The display was made from this very shape: the same number of faces, in the same order (face indices).
      const expected = body.display.faces?.[0]?.faceCount;
      if (body.shape && Number.isInteger(expected)) {
        let faces = [];
        try { faces = body.shape.faces; if (faces.length !== expected) throw new Error(`body ${body.id} does not read back as it was written`); }
        finally { faces.forEach((face) => face.delete()); }
      }
      if (body.display.faces && body.display.faces.some((face) => face.index !== null && !(face.index >= 0 && face.index < (expected ?? Infinity)))) throw new Error(`body ${body.id} has a face out of range`);
      bodies.push(body);
    }
    const facts = new Map();
    for (const [index, fact] of entry.facts) {
      if (fact.record) {
        const read = brep.read(fact.record.shapes.map((shape) => ({ body: shape.item, brep: shape.brep })));
        read.forEach((item) => { if (item.shape) made.push(item.shape); });
        if (read.some((item) => !item.shape)) throw new Error('a pattern record has no shape');
        facts.set(index, { id: fact.id, record: { ...fact.record, shapes: read } });
      } else if (fact.failed) facts.set(index, { id: fact.id, failed: true, error: realError(fact.error) });
      else facts.set(index, fact);
    }
    return { keys: entry.keys, bodies, facts, projected: new Map(entry.projected), boundary: new Map(entry.boundary), joints: new Map(entry.joints), stepMs: entry.stepMs, release };
  } catch (error) { release(); throw error; }
}

// ---- Stores: { list() -> summaries, get(id), put(summary, entry), touch(summary), delete(id), clear(), close() } ---------------------
export function createMemoryGeometryStore() {
  const summaries = new Map(), entries = new Map();
  return {
    async list() { return [...summaries.values()].map((summary) => ({ ...summary })); },
    async get(id) { return entries.has(id) ? structuredClone(entries.get(id)) : null; },
    async put(summary, entry) { summaries.set(summary.id, { ...summary }); entries.set(summary.id, structuredClone(entry)); },
    async touch(summary) { if (entries.has(summary.id)) summaries.set(summary.id, { ...summary }); },
    async delete(id) { summaries.delete(id); entries.delete(id); },
    async clear() { summaries.clear(); entries.clear(); },
    async close() {},
    entries, summaries,
  };
}

export function createIndexedGeometryStore({ indexedDB = globalThis.indexedDB, name = CACHE_DATABASE } = {}) {
  if (!indexedDB) throw new Error('this browser does not provide IndexedDB');
  // Opened at whatever version it has; a database without the two stores (made empty by someone else) gets them in a new version.
  const open = (version, resolve, reject) => {
    let request;
    try { request = version ? indexedDB.open(name, version) : indexedDB.open(name); } catch (cause) { reject(cause); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [SUMMARIES, ENTRIES]) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SUMMARIES) || !db.objectStoreNames.contains(ENTRIES)) {
        const next = db.version + 1;
        db.close();
        if (version) reject(new Error('the geometry cache could not be set up')); else open(next, resolve, reject);
        return;
      }
      // Someone is deleting the database (Restart geometry engine in this or another document's engine, dropGeometryCache): let go
      // of it so the deletion is not held up, and open the new, empty one at the next use.
      db.onversionchange = () => { db.close(); if (opened === db) { opened = null; database = null; } };
      opened = db;
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('could not open the geometry cache'));
    request.onblocked = () => reject(new Error('another window is upgrading the geometry cache'));
  };
  let database = null, opened = null;
  const connect = () => {
    if (!database) { database = new Promise((resolve, reject) => open(0, resolve, reject)); database.catch(() => {}); }
    return database;
  };
  connect();
  const transact = async (stores, mode, operation, again = true) => {
    const db = await connect();
    let tx;
    try { tx = db.transaction(stores, mode); } catch (cause) {
      // The connection was closed under it (a deletion by another engine's restart): once more on a new one.
      if (again && cause?.name === 'InvalidStateError') { if (opened === db || opened === null) { opened = null; database = null; } return transact(stores, mode, operation, false); }
      throw cause;
    }
    return new Promise((resolve, reject) => {
      let result;
      try {
        const request = operation(tx);
        if (request) request.onsuccess = () => { result = request.result; };
      } catch (cause) { reject(cause); return; }
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('geometry cache storage failed'));
    });
  };
  return {
    list: () => transact([SUMMARIES], 'readonly', (tx) => tx.objectStore(SUMMARIES).getAll()).then((items) => items ?? []),
    get: (id) => transact([ENTRIES], 'readonly', (tx) => tx.objectStore(ENTRIES).get(id)).then((item) => item ?? null),
    put: (summary, entry) => transact([SUMMARIES, ENTRIES], 'readwrite', (tx) => { tx.objectStore(ENTRIES).put(entry, summary.id); tx.objectStore(SUMMARIES).put(summary, summary.id); }),
    // Only while its entry is there: another engine may have evicted it meanwhile, and a summary without an entry would count.
    touch: (summary) => transact([SUMMARIES, ENTRIES], 'readwrite', (tx) => {
      const there = tx.objectStore(ENTRIES).count(summary.id);
      there.onsuccess = () => { if (there.result) tx.objectStore(SUMMARIES).put(summary, summary.id); };
    }),
    delete: (id) => transact([SUMMARIES, ENTRIES], 'readwrite', (tx) => { tx.objectStore(SUMMARIES).delete(id); tx.objectStore(ENTRIES).delete(id); }),
    clear: () => transact([SUMMARIES, ENTRIES], 'readwrite', (tx) => { tx.objectStore(SUMMARIES).clear(); tx.objectStore(ENTRIES).clear(); }),
    async close() { try { if (database) (await database).close(); } catch { /* never opened */ } },
  };
}

// The page side of Restart geometry engine: the whole cache goes (the next start rebuilds what it opens). Never throws.
export function dropGeometryCache({ indexedDB = globalThis.indexedDB, name = CACHE_DATABASE } = {}) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB?.deleteDatabase(name);
      if (!request) { resolve(false); return; }
      request.onsuccess = () => resolve(true);
      request.onerror = request.onblocked = () => resolve(false);
    } catch { resolve(false); }
  });
}

// ---- The worker's cache ------------------------------------------------------------------------------------------------------------
// `evaluator`: kernel.js createDocumentEvaluator. `store`: one of the stores above. `busy()`: is a request waiting (a write gives up).
// `report(note)`: posts { written | dropped | read | rejected } notes (kernel-client.js keeps them for benchmarks and tests).
// `locks`: the Web Locks API (navigator.locks), or null. `readOnly`: this engine reads entries but never writes or evicts any (the
// hidden documents that build linked parts, open-documents.js createHiddenDocument: a part built in the background must not push out the
// shapes of the documents the user has open).
export const readingLock = (id) => `${CACHE_DATABASE}:reading:${id}`;
export function createGeometryCache({ evaluator, store, engine, brep, worthMs = WORTH_MS, lookupMs = LOOKUP_MS, idleMs = WRITE_IDLE_MS, maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES, busy = () => false, report = () => {}, timers = { set: (callback, ms) => setTimeout(callback, ms), clear: (handle) => clearTimeout(handle) }, now = () => performance.now(), clock = Date.now, locks = globalThis.navigator?.locks ?? null, readOnly = false } = {}) {
  let summaries = null; // the index as last read
  let started = false; // the index has been read once
  let off = !store || !engine;
  // What to write, in order: failures of documents (small) and the latest accepted result ({ kind: 'result', features }).
  let pending = [];
  let timer = null;
  let writing = false;
  const quiet = (cause) => { report({ off: String(cause?.message ?? cause) }); off = true; summaries = []; };
  // Is the marked entry `summary` left by an engine that stopped while reading it (deleted, true), or being read right now?
  const abandoned = async (summary) => {
    if (!locks?.request) {
      if (started) return false;
      await store.delete(summary.id).catch(() => {});
      return true;
    }
    return locks.request(readingLock(summary.id), { ifAvailable: true }, async (lock) => {
      if (!lock) return false; // an engine holds it: reading it now
      // Nobody reads it: still marked (not unmarked just before the lock came free)? Then its reader stopped.
      const still = (await store.list()).find((item) => item.id === summary.id);
      if (still?.trying) { await store.delete(summary.id).catch(() => {}); return true; }
      return false;
    });
  };
  // The index, read again each time: other engines (tabs, windows) write, evict and clear entries too.
  const index = async () => {
    if (off) return summaries ?? [];
    try {
      const listed = await store.list();
      // An entry marked as being read when an engine stopped may be what stopped it.
      const gone = new Set();
      for (const summary of listed.filter((item) => item.trying)) if (await abandoned(summary).catch(() => false)) gone.add(summary.id);
      started = true;
      // One being read by another engine right now stays usable (this engine waits for its lock to read it).
      summaries = listed.filter((summary) => !gone.has(summary.id) && (!summary.trying || locks?.request));
    } catch (cause) { quiet(cause); }
    return summaries;
  };
  const forget = async (summary, why) => {
    summaries = (summaries ?? []).filter((item) => item.id !== summary.id);
    report({ rejected: why });
    await store.delete(summary.id).catch(() => {});
  };
  const schedule = () => {
    if (off || !pending.length || writing) return;
    timers.clear(timer);
    // The callback returns the write (a test's timers wait for it).
    timer = timers.set(() => { timer = null; return write(); }, idleMs);
  };
  async function save(summary, entry) {
    const listed = await index();
    for (const id of evictionPlan(listed, { incoming: summary.bytes, engine, maxEntries, maxBytes, keep: summary.id })) {
      await store.delete(id).catch(() => {});
      summaries = summaries.filter((item) => item.id !== id);
    }
    await store.put(summary, entry);
    summaries = [...summaries.filter((item) => item.id !== summary.id), summary];
  }
  async function write() {
    if (off || writing || !pending.length) return;
    if (busy()) { schedule(); return; }
    const job = pending.shift();
    writing = true;
    let source = null;
    try {
      await index();
      if (off) return;
      const started = now();
      let entry, keys;
      if (job.kind === 'failure') { keys = job.keys; entry = failureEntry({ engine, keys, failure: job.failure }); }
      else {
        source = evaluator.cacheSource(job.features);
        if (!source) return;
        keys = source.keys;
        const cost = source.stepMs.reduce((sum, ms) => sum + ms, 0);
        if (!(cost >= worthMs)) return;
        const hash = prefixHashes(engine, keys, [keys.length]).get(keys.length);
        if (summaries.some((summary) => summary.id === entryId(hash, keys.length) && summary.kind === 'result')) return;
        entry = await entryOf(source, { engine, brep, stop: busy });
        // A request arrived: try again when idle, unless a newer result has been noted meanwhile.
        if (!entry) { if (!pending.some((item) => item.kind === 'result')) pending.push(job); return; }
      }
      const hash = prefixHashes(engine, keys, [keys.length]).get(keys.length);
      const bytes = approxBytes(entry);
      if (bytes > maxBytes) { report({ dropped: 'too large', bytes }); return; }
      const summary = { id: entryId(hash, keys.length), engine, hash, length: keys.length, kind: entry.kind, bytes, seal: entrySeal(entry), savedAt: clock(), usedAt: clock() };
      const serialised = now() - started;
      await save(summary, entry);
      report({ written: { kind: entry.kind, steps: keys.length, bytes, bodies: entry.bodies?.length ?? 0, serialiseMs: Math.round(serialised), totalMs: Math.round(now() - started) } });
    } catch (cause) {
      // A full disk or a write the browser refuses: nothing is kept this time; the cache stays usable.
      report({ dropped: String(cause?.message ?? cause) });
    } finally {
      source?.release();
      writing = false;
      if (pending.length) schedule();
    }
  }
  return {
    get off() { return off; },
    // Should this evaluation look in the cache first? (Synchronous and cheap: a fresh engine, or a long replay ahead.)
    wanted(features, options = {}) {
      if (off || options.preview === true || options.inferProfileOperation || options.export || !features.length) return false;
      const { cost } = evaluator.replayEstimate(features);
      return cost >= lookupMs;
    },
    // Read the longest entry for `features` into the evaluator. -> { failure } (the document fails at that step: answer it),
    // { kept: steps } (the evaluator now holds a checkpoint of that many steps), or null (nothing usable: rebuild). `onRejected`
    // ({ id, why }) hears of the entry it chose and then deleted because it could not be used (geometry-share.js settle).
    async restore(features, { onProgress = null, onRejected = null } = {}) {
      const listed = await index();
      if (off || !listed.length) return null;
      const { keys, start } = evaluator.replayEstimate(features);
      const summary = chooseEntry(listed, { engine, keys, from: start });
      if (!summary) return null;
      const started = now();
      onProgress?.({ phase: 'cache' });
      let entry;
      try { entry = await store.get(summary.id); } catch (cause) { report({ rejected: String(cause?.message ?? cause) }); return null; }
      const problem = entryProblem(entry, { engine, keys }) || (entrySeal(entry) === summary.seal ? '' : 'the entry does not match its index');
      if (problem) { onRejected?.({ id: summary.id, why: problem }); await forget(summary, problem); return null; }
      const used = { ...summary, usedAt: clock() };
      if (entry.kind === 'failure') {
        summaries = summaries.map((item) => (item.id === summary.id ? used : item));
        void store.touch(used).catch(() => {});
        report({ read: { kind: 'failure', steps: keys.length, ms: Math.round(now() - started) } });
        return { failure: entry.failure };
      }
      // Marked while its shapes are read: if the engine dies here, the next start deletes it. The mark is held with a lock, so
      // another engine can tell a reader from a crash.
      const read = async () => {
        try { await store.touch({ ...summary, trying: clock() }); } catch { /* the mark is a precaution */ }
        let checkpoint;
        try { checkpoint = checkpointOf(entry, brep); }
        catch (cause) { onRejected?.({ id: summary.id, why: String(cause?.message ?? cause) }); await forget(summary, String(cause?.message ?? cause)); return false; }
        try { evaluator.seedCheckpoint(checkpoint); }
        catch (cause) { checkpoint.release(); onRejected?.({ id: summary.id, why: String(cause?.message ?? cause) }); await forget(summary, String(cause?.message ?? cause)); return false; }
        summaries = summaries.map((item) => (item.id === summary.id ? used : item));
        await store.touch(used).catch(() => {});
        return true;
      };
      if (!(locks?.request ? await locks.request(readingLock(summary.id), read) : await read())) return null;
      report({ read: { kind: 'result', steps: entry.keys.length, bodies: entry.bodies.length, bytes: summary.bytes, ms: Math.round(now() - started) } });
      return { kept: entry.keys.length };
    },
    // A successful accepted evaluation of `features`: kept when the worker has been idle a moment (if it is worth keeping).
    noteResult(features) { if (off || readOnly) return; pending = [...pending.filter((job) => job.kind !== 'result'), { kind: 'result', features }]; },
    // An accepted evaluation that failed at a step after `ms` of work.
    noteFailure(features, failure, ms) {
      if (off || readOnly || !(ms >= worthMs)) return;
      const { keys } = evaluator.replayEstimate(features);
      const same = (job) => job.kind === 'failure' && job.keys.length === keys.length && job.keys.every((key, index) => key === keys[index]);
      pending = [...pending.filter((job) => !same(job)), { kind: 'failure', keys, failure }].slice(-maxEntries - 1);
    },
    // The worker has no request left: write what is pending after a moment of quiet.
    idle() { schedule(); },
    // A request arrived: a waiting write waits longer (a running one gives up by itself through `busy`).
    interrupt() { if (timer !== null) { timers.clear(timer); timer = null; } },
    async clear() { pending = []; summaries = []; await store.clear().catch(() => {}); },
    // This cache is replaced (kernel.worker.js configure): nothing more is written, and its connection to the store is closed.
    async close() { off = true; pending = []; timers.clear(timer); timer = null; await store?.close?.().catch(() => {}); },
  };
}
