// The marks module (src/geometry-share-marks.js) as the first release with shared geometry had it (database version 1), unchanged
// but for this comment: tests/share-marks-browser.js opens it next to the current one, as a tab still running that build would.
// What this browser remembers about shared geometry entries (geometry-share.js), apart from the geometry cache itself: which fetched
// entry an engine is reading right now, which reads were interrupted, and which entries this browser skips. Kept in its own small
// IndexedDB database, so Restart geometry engine (which deletes the cache's database) does not forget them. Never told to the store.
//
// A record per entry, by the sha256 of its bytes as the store keeps them: { sha256, project, key, engine, state, count?, why?, at }.
// `engine`: the engine build that wrote it; a mark of another build has expired (geometry-share.js deletes it). `state`:
//   'reading'      an engine is reading the entry's shapes, or one went while reading them (geometry-share.js tells the two apart
//                  with a Web Lock held while it reads, as the cache does for its own mark); `count`: interruptions before this read;
//   'interrupted'  reads of it were interrupted `count` times in a row, for a reason nobody knew (a reload, a closed tab);
//   'bad'          this browser skips the entry (an engine crashed reading it, it was interrupted too often, or its content failed a
//                  check here).
// At most MAX_MARKS are kept, the newest. Without IndexedDB the marks live as long as the engine (createMemoryShareMarks).
export const SHARE_DATABASE = 'idea-foundry-geometry-share';
export const MAX_MARKS = 64;
const MARKS = 'marks';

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
      records.set(record.sha256, { ...record });
      for (const old of newest(records.values()).slice(MAX_MARKS)) records.delete(old.sha256);
    },
    async delete(sha256) { records.delete(sha256); },
    close() {},
  };
}

export function createIndexedShareMarks({ indexedDB = globalThis.indexedDB, name = SHARE_DATABASE } = {}) {
  if (!indexedDB) throw new Error('this browser keeps no records');
  let opening = null;
  const database = () => (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(MARKS)) request.result.createObjectStore(MARKS, { keyPath: 'sha256' }); };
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
        store.put({ ...record });
        for (const old of newest([...all.filter((item) => item.sha256 !== record.sha256), record]).slice(MAX_MARKS)) store.delete(old.sha256);
      });
    },
    async delete(sha256) { await run('readwrite', (store) => store.delete(sha256)); },
    close() { void opening?.then((db) => db.close(), () => {}); opening = null; },
  };
}
