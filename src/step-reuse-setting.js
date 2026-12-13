// The step reuse switch (docs/STEP_REUSE.md), read by the kernel client on every evaluation, so it needs no rebuild of the app:
// - Engine > Rebuild Only What Changed (engine-status.js) stores it in this browser; turning it off restarts the geometry engine, so the
//   next change replays every step plainly (no recorded step results, no checkpoints or kept shapes built with them).
// - `?stepReuse=off` (or `=on`) in the page address overrides the stored setting (tests, a quick check).
// - Development builds only: `?stepReuseCheck` (or the stored `idea-foundry.step-reuse-check` = `on`) makes the engine rebuild
//   every evaluation that reused a step again in full, after answering, and report any difference (kernel.worker.js).
const KEY = 'idea-foundry.step-reuse';
const CHECK_KEY = 'idea-foundry.step-reuse-check';
const params = () => (typeof location !== 'undefined' ? new URLSearchParams(location.search) : null);
const stored = (key) => { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } };

// Read by the kernel client when it starts an engine (kernel-client.js): an engine keeps the setting it started with until it is
// restarted, and the switch restarts every engine of the page (restartEngines).
export function stepReuseEnabled() {
  const flag = params()?.get('stepReuse');
  if (flag === 'off') return false;
  if (flag === 'on') return true;
  return stored(KEY) !== 'off';
}
export function setStepReuse(on) {
  try { if (on) globalThis.localStorage?.removeItem(KEY); else globalThis.localStorage?.setItem(KEY, 'off'); } catch { /* no storage: this page only */ }
}
// `development`: whether this is a development build (import.meta.env.DEV, given by the caller).
export function stepReuseCheck(development) {
  if (!development) return false;
  return Boolean(params()?.has('stepReuseCheck')) || stored(CHECK_KEY) === 'on';
}
// The options of one evaluation with the switch applied: `stepReuse: false` when it is off, `stepReuseCheck: true` when checking.
// `enabled`: the setting the engine started with.
export function withStepReuse(options, development, enabled = stepReuseEnabled()) {
  if (!enabled) return { ...(options ?? {}), stepReuse: false };
  if (stepReuseCheck(development)) return { ...(options ?? {}), stepReuseCheck: true };
  return options;
}

// The switch turned to `on`: stored, then every engine of the page restarted, so none keeps checkpoints, step results or kept-shape
// writes of the other setting. `engines`: [{ kernel, abort }] (engine-status.js: every document's engine and editor, and the hidden documents
// that build linked parts). The kept shapes stay: they are kept apart by setting (kernel-client.js cache-config `plain`).
export function restartEngines(on, engines) {
  setStepReuse(on);
  for (const engine of engines) {
    engine.kernel.restart({ keepCache: true });
    engine.abort?.();
  }
}

// The self-check's comparison of an incremental result with a full replay of the same document: the first difference, or null. A
// preview carries the verdict of each Features pattern that combined its Booleans or not (mesh.patternBooleans); a pattern resumed
// from a checkpoint has none, so each verdict the preview has must be the full replay's for that pattern (`verdicts`), and the rest
// of the two meshes must be the same.
export function replayDifference(mesh, full, verdicts = {}) {
  if (!mesh || !full) return firstDifference(mesh, full);
  for (const [id, verdict] of Object.entries(mesh.patternBooleans ?? {})) if (verdicts[id] !== verdict) return `.patternBooleans.${id}`;
  const a = { ...mesh }, b = { ...full };
  delete a.patternBooleans; delete b.patternBooleans; delete a.timing; delete b.timing;
  return firstDifference(a, b);
}

// The self-check itself (kernel.worker.js): `features` replayed in full with the kernel's `evaluateDocument`, its Features patterns'
// verdicts read with `patternBooleanReport` (cleared first of what earlier evaluations logged), compared with the incremental `mesh`.
export function checkAgainstReplay(features, mesh, { evaluateDocument, patternBooleanReport }) {
  patternBooleanReport();
  const full = evaluateDocument(features);
  return replayDifference(mesh, full, patternBooleanReport());
}

// The first place two results differ, as a path ("bodies[3].volume"), or null when they are the same. Plain data and typed arrays.
export function firstDifference(a, b, path = '') {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return path || '(value)';
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor || a.length !== b.length) return `${path}(array)`;
    for (let index = 0; index < a.length; index++) if (!Object.is(a[index], b[index])) return `${path}[${index}]`;
    return null;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return path || '(value)';
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${path}.length`;
    for (let index = 0; index < a.length; index++) { const found = firstDifference(a[index], b[index], `${path}[${index}]`); if (found) return found; }
    return null;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) return `${path}.${key}`;
    const found = firstDifference(a[key], b[key], `${path}.${key}`);
    if (found) return found;
  }
  return null;
}
