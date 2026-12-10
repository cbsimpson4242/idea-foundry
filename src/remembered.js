// Values the user keeps retyping, remembered in the browser's own storage (per browser profile, never in a project): the last
// committed value of a command's field becomes its default the next time the command opens ("shell.inside", "extrude.distance"), and
// view choices (the grid, the selection mode, Select Through) survive a reload. Pure apart from the storage it is given.
//
// Stored as one JSON object per key, { version: 1, values: { name: value } }, where a value is a short string (a field's text as
// typed, an expression included: "3", "wall / 2"), a finite number or a boolean. Nothing that describes the document is stored:
// no ids, faces, bodies or geometry, only what the user typed or chose. Storage that is missing, blocked, full or holds something
// unreadable is never an error: reads fall back to the caller's built-in default and writes are simply forgotten.
export const LAST_VALUES_KEY = 'idea-foundry.last-values';
export const VIEW_PREFERENCES_KEY = 'idea-foundry.view-preferences';
export const MAX_TEXT_LENGTH = 120;
export const MAX_VALUES = 64;

// Blocked site data makes even reading `localStorage` throw.
export const defaultStorage = () => { try { return globalThis.localStorage; } catch { return undefined; } };

const NAME = /^[a-z][\w.-]{0,63}$/i;
// A value worth keeping: a one-line text of reasonable length, a finite number or a boolean.
export function storableValue(value) {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TEXT_LENGTH && !/[\r\n]/.test(value);
}

function readAll(storage, key) {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!saved || typeof saved !== 'object' || saved.version !== 1 || !saved.values || typeof saved.values !== 'object' || Array.isArray(saved.values)) return {};
    return Object.fromEntries(Object.entries(saved.values).filter(([name, value]) => NAME.test(name) && storableValue(value)).slice(0, MAX_VALUES));
  } catch { return {}; }
}

// `get(name, fallback, accept)`: the stored value when there is one and `accept(value)` agrees (the caller's own check: a text
// that is a valid field value, one of a list of choices), else `fallback`. `set(name, value)`: true when stored. `remove(name)`.
export function createRemembered({ storage = defaultStorage(), key = LAST_VALUES_KEY } = {}) {
  return {
    get(name, fallback, accept = () => true) {
      const values = readAll(storage, key);
      if (!Object.hasOwn(values, name)) return fallback;
      const value = values[name];
      try { return accept(value) ? value : fallback; } catch { return fallback; }
    },
    set(name, value) {
      if (!NAME.test(String(name)) || !storableValue(value)) return false;
      try {
        const values = readAll(storage, key);
        if (values[name] === value) return true;
        delete values[name];
        values[name] = value;
        // The newest names are kept when there are too many (the oldest written first go).
        const entries = Object.entries(values).slice(-MAX_VALUES);
        storage.setItem(key, JSON.stringify({ version: 1, values: Object.fromEntries(entries) }));
        return true;
      } catch { return false; }
    },
    remove(name) {
      try {
        const values = readAll(storage, key);
        delete values[name];
        storage.setItem(key, JSON.stringify({ version: 1, values }));
        return true;
      } catch { return false; }
    },
  };
}

// The texts a committed feature leaves for its command's fields: { name: text } for each `fields` entry [name, path] whose value
// is set, taken from the expression typed for `path` when there is one (feature.expressions), else the number as `format` writes
// it. Paths are the feature's own input names ("size", "insideThickness").
export function committedTexts(feature, fields, format = String) {
  const texts = {};
  for (const [name, path] of fields) {
    const expression = feature?.expressions?.[path];
    const value = feature?.[path];
    if (typeof expression === 'string' && storableValue(expression)) texts[name] = expression.trim();
    else if (typeof value === 'number' && Number.isFinite(value)) texts[name] = format(value);
  }
  return texts;
}
