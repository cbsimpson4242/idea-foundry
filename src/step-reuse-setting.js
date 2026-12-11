// The step reuse switch (docs/STEP_REUSE.md), read by the kernel client on every evaluation, so it needs no rebuild of the app:
// - Engine > Rebuild Only What Changed (main.js) stores it in this browser; turning it off restarts the geometry engine, so the
//   next change replays every step plainly (no recorded step results, no checkpoints or kept shapes built with them).
// - `?stepReuse=off` (or `=on`) in the page address overrides the stored setting (tests, a quick check).
// - Development builds only: `?stepReuseCheck` (or the stored `idea-foundry.step-reuse-check` = `on`) makes the engine rebuild
//   every evaluation that reused a step again in full, after answering, and report any difference (kernel.worker.js).
const KEY = 'idea-foundry.step-reuse';
const CHECK_KEY = 'idea-foundry.step-reuse-check';
const params = () => (typeof location !== 'undefined' ? new URLSearchParams(location.search) : null);
const stored = (key) => { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } };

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
export function withStepReuse(options, development) {
  if (!stepReuseEnabled()) return { ...(options ?? {}), stepReuse: false };
  if (stepReuseCheck(development)) return { ...(options ?? {}), stepReuseCheck: true };
  return options;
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
