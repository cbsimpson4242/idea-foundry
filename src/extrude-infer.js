// OK on a mixed Extrude whose Objects are still the default (main.js): the list committed must be the one the kernel worked out for
// the candidate being committed, not one left from before the last pick. Pure: main.js hands in the session and its requests.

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
