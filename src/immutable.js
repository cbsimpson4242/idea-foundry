// The editor hands out its own documents, features, metadata and step states without copying them (editor.js). They are
// immutable by contract: a change makes new objects for what changed and shares the rest, so an Undo entry, the state a
// panel holds and the document the kernel receives may be the very same objects. Code that needs a private mutable copy
// makes one where it needs it (structuredClone, or a spread of what it changes).
//
// To keep that contract honest, the editor deep-freezes what it stores when freezing is on, so a stray mutation throws at
// the line that makes it instead of quietly changing the document or its history. Freezing is on everywhere (the dev
// server, production builds, Node): what ships is what the browser gate tested, and a mutation in a path no test reaches
// fails loudly instead of corrupting Undo history or a saved file. Each object is frozen once, when the editor first stores
// it. VITE_FREEZE_STATE=0 (at build time, or in Node's environment) turns it off, for measuring its cost;
// setStateFreezing() switches it within a unit test.
const viteEnv = import.meta.env ?? {};
const nodeEnv = globalThis.process?.env ?? {};
const setting = viteEnv.VITE_FREEZE_STATE ?? nodeEnv.VITE_FREEZE_STATE;
let freezing = setting !== '0';

export const stateFreezing = () => freezing;
// Unit tests switch freezing on and off around a case.
export function setStateFreezing(on) { freezing = Boolean(on); }

const frozen = new WeakSet();
// A long array of numbers (an imported mesh's vertices or triangles) is left unfrozen, like a typed array: freezing one makes the
// engine box every number (several times the memory, and slower to read), and walking it costs a pass over a million elements.
const NUMBER_ARRAY_LIMIT = 256;
const bulkNumbers = (value) => Array.isArray(value) && value.length > NUMBER_ARRAY_LIMIT && typeof value[0] === 'number';
// `value` frozen through every nested plain object and array (when freezing is on), returned. Typed arrays and other
// buffer views cannot be frozen and are left as they are, and so are long arrays of numbers. Shared parts that are already
// frozen are not walked again.
export function deepFreeze(value) {
  if (!freezing || value === null || typeof value !== 'object' || frozen.has(value) || ArrayBuffer.isView(value)) return value;
  frozen.add(value);
  if (bulkNumbers(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (const item of value) if (item !== null && typeof item === 'object') deepFreeze(item);
  } else {
    for (const key of Object.keys(value)) { const item = value[key]; if (item !== null && typeof item === 'object') deepFreeze(item); }
  }
  return value;
}

// JSON.stringify(a) === JSON.stringify(b) for plain data, without serialising either: parts the two share by identity are
// equal at once, so comparing two documents that differ in one feature costs about that feature. Same rules as JSON: key
// order counts, undefined and function members of objects are skipped, in arrays they (and non-finite numbers) read as null.
export function jsonEqual(a, b) {
  if (a === b) return true;
  const kind = (value) => (value === undefined || typeof value === 'function' || typeof value === 'symbol' ? 'skip'
    : typeof value === 'number' && !Number.isFinite(value) ? 'null' : value === null ? 'null' : typeof value);
  const ka = kind(a), kb = kind(b);
  if (ka !== kb) return false;
  if (ka !== 'object') return ka === 'skip' || ka === 'null' || a === b;
  if (typeof a.toJSON === 'function' || typeof b.toJSON === 'function') return JSON.stringify(a) === JSON.stringify(b);
  const arrays = Array.isArray(a);
  if (arrays !== Array.isArray(b)) return false;
  if (arrays) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (x === y) continue;
      const nx = kind(x) === 'skip' ? null : x, ny = kind(y) === 'skip' ? null : y;
      if (!jsonEqual(nx, ny)) return false;
    }
    return true;
  }
  const keys = (value) => Object.keys(value).filter((key) => kind(value[key]) !== 'skip');
  const ak = keys(a), bk = keys(b);
  if (ak.length !== bk.length) return false;
  for (let i = 0; i < ak.length; i++) if (ak[i] !== bk[i] || !jsonEqual(a[ak[i]], b[bk[i]])) return false;
  return true;
}
