// OK on a mixed Extrude whose Objects are still the default (command-lifecycle.js confirm): the list committed must be the one the kernel worked out for
// the candidate being committed, not one left from before the last pick. Pure: extrude-ui.js and command-lifecycle.js hand in the session and its requests.

// Keeps the request that works the Objects out on the session (`inferring`: the key of the candidate it is for, without its
// Objects, and its promise, which resolves true when the preview built). A request that resolves false (superseded, the engine
// restarted, the preview failed) or throws is dropped again, so the next OK asks anew instead of waiting on a dead answer.
// Returns the promise.
export function recordInference(session, key, promise) {
  const entry = { key, promise };
  session.inferring = entry;
  const drop = () => { if (session.inferring === entry) session.inferring = null; };
  promise.then((ok) => { if (!ok) drop(); }, drop);
  return promise;
}

// Waits for the request of the current candidate (asking for one when none is on its way), again if the candidate changed
// meanwhile or a newer request for it replaced the one waited for. `key()`: the current candidate's key, or null when its Objects are
// not worked out (nothing to wait for); `request()`: asks for the preview and records it (recordInference); `alive()`: whether the
// session can still commit. -> true when the current candidate's Objects are known, false when nothing should be committed.
export async function settleInference(session, { key: keyOf, request, alive }) {
  for (;;) {
    const key = keyOf();
    if (key === null) return true;
    const waited = session.inferring?.key === key ? session.inferring.promise : request();
    let ok = false;
    try { ok = await waited; } catch { ok = false; }
    if (!alive()) return false;
    if (keyOf() !== key) continue;
    if (!ok && session.inferring?.key === key && session.inferring.promise !== waited) continue;
    return ok;
  }
}

// OK on a face or mixed Extrude commits once at a time: `run()` commits (its code before its first await runs at once, while
// `confirming` is already set); a second OK while it runs waits for it (`session.commit`) instead of starting another, without
// seeing its error again. However the commit ends, a throw included, a session still `open()` afterwards is no longer confirming and
// is drawn again (`settled()`), so a later OK can try again. With no session there is nothing to guard: `run()` alone.
// `session.commit` is set before `run()` starts, so an OK re-entered from its first synchronous stretch waits for it too.
// -> the commit's promise (it rejects with the commit's error).
export function commitOnce(session, run, { open, settled }) {
  if (!session) return (async () => run())();
  if (session.confirming) return Promise.resolve(session.commit).catch(() => {});
  session.confirming = true;
  let done;
  const commit = new Promise((resolve, reject) => { done = { resolve, reject }; });
  session.commit = commit;
  (async () => {
    try { await run(); } finally { if (open()) { session.confirming = false; settled(); } }
  })().then(done.resolve, done.reject);
  return commit;
}
