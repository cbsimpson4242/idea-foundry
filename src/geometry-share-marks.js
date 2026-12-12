// What this browser remembers about shared geometry entries (geometry-share.js), apart from the geometry cache itself: which fetched
// entry an engine is reading right now, which reads were interrupted, and which entries this browser skips. Kept in its own small
// IndexedDB database, so Restart geometry engine (which deletes the cache's database) does not forget them. Never told to the store.
//
// A record per entry and engine build, by the build and the sha256 of its bytes as the store keeps them: { engine, sha256, project,
// key, state, count?, stops?, why?, at }. `engine`: the engine build that wrote it, so two builds of the app open in one browser keep
// their own marks side by side; a build never judges or deletes another's, and a mark of another build untouched for MARK_DAYS is
// dropped (geometry-share.js). `state`:
//   'reading'      an engine is reading the entry's shapes, or one went while reading them (geometry-share.js tells the two apart
//                  with a Web Lock held while it reads, as the cache does for its own mark); `count`, `stops`: as below, before this read;
//   'interrupted'  reads of it were interrupted `count` times in a row for a reason nobody knew (a reload, a closed tab), or stopped
//                  `stops` times in a row by the user (Stop, a cancel that replaced the engine);
//   'bad'          this browser skips the entry (an engine crashed reading it, it was interrupted or stopped too often, or its
//                  content failed a check here).
// At most MAX_MARKS are kept, the newest. Without IndexedDB the marks live as long as the engine (createMemoryShareMarks).
export const SHARE_DATABASE = 'idea-foundry-geometry-share';
export const MAX_MARKS = 64;
export const MARK_DAYS = 30;
const MARKS = 'marks';
const VERSION = 2; // 1 keyed marks by sha256 alone
const id = (record) => `${record.engine ?? ''}\n${record.sha256}`;

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('the browser refused a geometry-sharing record'));
});
const finished = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('the browser refused a geometry-sharing record'));
});
const newest = (records) => [...records].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

export function createMemoryShareMarks() {
  const records = new Map();
  return {
    async list() { return [...records.values()].map((record) => ({ ...record })); },
    async put(record) {
      records.set(id(record), { ...record });
      for (const old of newest(records.values()).slice(MAX_MARKS)) records.delete(id(old));
    },
    // `which`: { engine, sha256 } of the mark.
    async delete(which) { records.delete(id(which)); },
    close() {},
  };
}

// Marks in IndexedDB. When the database cannot be used as this build's version (another tab's connection blocks the upgrade, a
// newer build has upgraded it: VersionError, or the browser refuses it), the marks live in memory for this engine instead
// (createMemoryShareMarks), quietly; an open that succeeds only after that is closed at once, so it holds no connection.
export function createIndexedShareMarks({ indexedDB = globalThis.indexedDB, name = SHARE_DATABASE, version = VERSION } = {}) {
  if (!indexedDB) throw new Error('this browser keeps no records');
  let opening = null;
  let memory = null;
  // The open database, or null: use the marks in memory.
  const database = () => {
    if (opening) return opening;
    const promise = new Promise((resolve) => {
      let settled = false;
      const settle = (db) => {
        if (settled) { db?.close(); return; }
        settled = true;
        resolve(db);
      };
      let request;
      try { request = indexedDB.open(name, version); } catch { settle(null); return; }
      request.onupgradeneeded = () => {
        // Version 1 kept one mark per sha256 for whichever build wrote it last: those marks are dropped (they only ever cost a fetch).
        if (request.result.objectStoreNames.contains(MARKS)) request.result.deleteObjectStore(MARKS);
        request.result.createObjectStore(MARKS, { keyPath: ['engine', 'sha256'] });
      };
      request.onsuccess = () => {
        const db = request.result;
        // A newer build upgrading the database: this connection gives way, and the next use opens it again (or falls back).
        db.onversionchange = () => { db.close(); if (opening === promise) opening = null; };
        settle(db);
      };
      request.onerror = (event) => { event?.preventDefault?.(); settle(null); };
      request.onblocked = () => settle(null);
    });
    opening = promise;
    return promise;
  };
  const open = database;
  const fallback = () => (memory ??= createMemoryShareMarks());
  const run = async (mode, work) => {
    const db = await open();
    if (!db) return null;
    const transaction = db.transaction(MARKS, mode);
    const result = work(transaction.objectStore(MARKS));
    await finished(transaction);
    return { result: await result };
  };
  return {
    async list() { return (await run('readonly', (store) => done(store.getAll())))?.result ?? fallback().list(); },
    async put(record) {
      if (!(await open())) return fallback().put(record);
      const all = await this.list();
      const ran = await run('readwrite', (store) => {
        store.put({ ...record, engine: record.engine ?? '' });
        for (const old of newest([...all.filter((item) => id(item) !== id(record)), record]).slice(MAX_MARKS)) store.delete([old.engine ?? '', old.sha256]);
      });
      return ran ? undefined : fallback().put(record);
    },
    async delete(which) {
      const ran = await run('readwrite', (store) => store.delete([which.engine ?? '', which.sha256]));
      return ran ? undefined : fallback().delete(which);
    },
    // Whether the marks are kept in IndexedDB (false: in memory, for this engine only).
    async persistent() { return Boolean(await open()); },
    close() { void opening?.then((db) => db?.close()); opening = null; },
  };
}
