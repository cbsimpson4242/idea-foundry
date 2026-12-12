// The marks of shared geometry in IndexedDB (src/geometry-share-marks.js) across its database versions, in a real browser: the
// development server serves the modules as they are, and the first release's module (database version 1) is opened next to the
// current one (version 2), as a tab still running that build would:
// - a version 1 database is upgraded: its marks are dropped (they only ever cost a fetch), and marks are kept again from then on;
// - an upgrade blocked by a version 1 connection that does not give way: the marks live in memory for that engine at once, quietly,
//   and when the upgrade can go on later its connection is closed at once (a newer version then opens unblocked);
// - the version 1 module on a version 2 database gets a VersionError on every call, at once (that build catches each one: its
//   engine keeps no marks, and nothing is shown); the current module on a database a newer build upgraded keeps its marks in memory;
// - nothing is written to the console.
import assert from 'node:assert/strict';

export async function exerciseShareMarks(page, { origin, log }) {
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const current = await import('/src/geometry-share-marks.js');
    const first = await import('/tests/fixtures/geometry-share-marks-v1.js');
    const name = (label) => `share-marks-test-${label}-${Math.random().toString(16).slice(2)}`;
    const mark = (sha, engine = 'build-a') => ({ engine, sha256: sha.repeat(64), project: 'p', key: 'k', state: 'bad', why: 'test', at: Date.now() });
    const version = async (db) => (await indexedDB.databases()).find((item) => item.name === db)?.version ?? null;
    const opens = (db, v) => new Promise((resolve) => {
      const request = indexedDB.open(db, v);
      let blocked = false;
      request.onblocked = () => { blocked = true; };
      request.onsuccess = () => { request.result.close(); resolve({ blocked, ok: true }); };
      request.onerror = (event) => { event.preventDefault(); resolve({ blocked, ok: false, error: request.error?.name }); };
    });
    const out = {};

    // A version 1 database with a mark: upgraded, its marks dropped; marks are kept from then on.
    const upgraded = name('upgrade');
    const old = first.createIndexedShareMarks({ name: upgraded });
    await old.put({ sha256: 'a'.repeat(64), project: 'p', key: 'k', engine: 'build-a', state: 'bad', at: Date.now() });
    out.oldListed = (await old.list()).length;
    old.close();
    const now = current.createIndexedShareMarks({ name: upgraded });
    out.afterUpgrade = (await now.list()).length;
    await now.put(mark('b'));
    await now.put(mark('b', 'build-c'));
    out.persistent = await now.persistent();
    out.kept = (await now.list()).map((item) => `${item.engine}:${item.sha256.slice(0, 1)}`).sort();
    out.upgradedVersion = await version(upgraded);
    // The version 1 module on it (a tab still running that build): every call refused at once with a VersionError.
    const stale = first.createIndexedShareMarks({ name: upgraded });
    out.staleList = await stale.list().then(() => 'listed', (error) => error?.name ?? String(error));
    out.stalePut = await stale.put(mark('d')).then(() => 'put', (error) => error?.name ?? String(error));
    stale.close();
    now.close();

    // An upgrade blocked by a version 1 connection that does not give way. Connections closed are counted (before any newer version
    // asks them to give way, which a connection left open would also do).
    const blockedName = name('blocked');
    const closed = [];
    const close = IDBDatabase.prototype.close;
    IDBDatabase.prototype.close = function () { closed.push(this.name); return close.call(this); };
    const holder = await new Promise((resolve) => {
      const request = indexedDB.open(blockedName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('marks', { keyPath: 'sha256' });
      request.onsuccess = () => resolve(request.result); // no onversionchange: it never closes by itself
    });
    const waiting = current.createIndexedShareMarks({ name: blockedName });
    const started = performance.now();
    await waiting.put(mark('e'));
    out.blockedListed = (await waiting.list()).map((item) => item.sha256.slice(0, 1));
    out.blockedPersistent = await waiting.persistent();
    out.blockedMs = Math.round(performance.now() - started);
    holder.close();
    // The upgrade goes on now; its connection is closed at once, so a newer version opens without being blocked.
    for (let tries = 0; tries < 50 && await version(blockedName) !== 2; tries++) await new Promise((done) => setTimeout(done, 20));
    out.blockedVersion = await version(blockedName);
    await new Promise((done) => setTimeout(done, 50));
    out.closedBeforeNewer = closed.filter((db) => db === blockedName).length;
    IDBDatabase.prototype.close = close;
    out.newerOpen = await opens(blockedName, 3);
    out.stillInMemory = (await waiting.list()).map((item) => item.sha256.slice(0, 1));
    waiting.close();

    // A database a newer build upgraded (version 3): the current module keeps its marks in memory.
    const newer = name('newer');
    await opens(newer, 3);
    const behind = current.createIndexedShareMarks({ name: newer });
    await behind.put(mark('f'));
    out.behindListed = (await behind.list()).map((item) => item.sha256.slice(0, 1));
    out.behindPersistent = await behind.persistent();
    await behind.delete({ engine: 'build-a', sha256: 'f'.repeat(64) });
    out.behindAfterDelete = (await behind.list()).length;
    behind.close();
    for (const db of [upgraded, blockedName, newer]) await new Promise((done) => { const request = indexedDB.deleteDatabase(db); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    return out;
  });
  assert.equal(result.oldListed, 1, 'the version 1 module kept a mark');
  assert.equal(result.afterUpgrade, 0, 'the upgrade drops version 1 marks');
  assert.equal(result.persistent, true);
  assert.deepEqual(result.kept, ['build-a:b', 'build-c:b'], 'one mark per build for the same entry');
  assert.equal(result.upgradedVersion, 2);
  assert.equal(result.staleList, 'VersionError', 'a version 1 build is refused, not blocked');
  assert.equal(result.stalePut, 'VersionError');
  assert.deepEqual(result.blockedListed, ['e'], 'a blocked upgrade: the marks live in memory');
  assert.equal(result.blockedPersistent, false);
  assert.ok(result.blockedMs < 2000, `nothing waits for the blocked upgrade (${result.blockedMs} ms)`);
  assert.equal(result.blockedVersion, 2, 'the upgrade went on once the old connection closed');
  assert.equal(result.closedBeforeNewer, 2, 'the old connection, and the upgrade\'s late connection closed at once');
  assert.deepEqual(result.newerOpen, { blocked: false, ok: true }, 'a newer version then opens unblocked');
  assert.deepEqual(result.stillInMemory, ['e'], 'this engine keeps using its marks in memory');
  assert.deepEqual(result.behindListed, ['f'], 'a database a newer build upgraded: the marks live in memory');
  assert.equal(result.behindPersistent, false);
  assert.equal(result.behindAfterDelete, 0);
  assert.deepEqual(errors, [], 'nothing on the console');
  log(`version 1 marks are dropped by the upgrade; a blocked upgrade falls back to memory at once (${result.blockedMs} ms) and leaves no connection open; a version 1 build gets a VersionError on each call; a database of a newer build falls back to memory; nothing on the console`);
}
