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

export function createIndexedShareMarks({ indexedDB = globalThis.indexedDB, name = SHARE_DATABASE } = {}) {
  if (!indexedDB) throw new Error('this browser keeps no records');
  let opening = null;
  const database = () => (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, VERSION);
    request.onupgradeneeded = () => {
      // Version 1 kept one mark per sha256 for whichever build wrote it last: those marks are dropped (they only ever cost a fetch).
      if (request.result.objectStoreNames.contains(MARKS)) request.result.deleteObjectStore(MARKS);
      request.result.createObjectStore(MARKS, { keyPath: ['engine', 'sha256'] });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = null; };
      resolve(db);
    };
    request.onerror = () => { opening = null; reject(request.error ?? new Error('the browser refused its records')); };
    request.onblocked = () => { opening = null; reject(new Error('the records are being replaced')); };
  }));
  const run = async (mode, work) => {
    const transaction = (await database()).transaction(MARKS, mode);
    const result = work(transaction.objectStore(MARKS));
    await finished(transaction);
    return result;
  };
  return {
    list() { return run('readonly', (store) => done(store.getAll())); },
    async put(record) {
      const all = await this.list();
      await run('readwrite', (store) => {
        store.put({ ...record, engine: record.engine ?? '' });
        for (const old of newest([...all.filter((item) => id(item) !== id(record)), record]).slice(MAX_MARKS)) store.delete([old.engine ?? '', old.sha256]);
      });
    },
    async delete(which) { await run('readwrite', (store) => store.delete([which.engine ?? '', which.sha256])); },
    close() { void opening?.then((db) => db.close(), () => {}); opening = null; },
  };
}
