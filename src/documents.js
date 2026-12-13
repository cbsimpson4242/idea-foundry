// The open documents (Fusion's document tabs): their order, which one is active, and the rules around them. Pure (no DOM, no
// editor): open-documents.js keeps one record per open document (its own editor, geometry engine, file and view state) in this list, and
// project-ui.js / document-tabs.js draw and drive it.
//
// - A new document goes after the last tab and becomes active.
// - Closing the active tab activates its right-hand neighbour, or the left one when it was the last tab; closing another tab keeps
//   the active one. Closing the last tab leaves no tab: the caller opens a fresh Untitled one in its place.
// - Next / Previous wrap around.
// - Open reuses the active tab instead of adding one only while it is an untouched, empty Untitled document.

export function createDocumentList() {
  let docs = [];
  let active = null;
  const at = (doc) => docs.indexOf(doc);
  return {
    // The records in tab order (a new array after every change, so a caller may keep the one it read).
    get docs() { return docs; },
    get active() { return active; },
    get size() { return docs.length; },
    indexOf: at,
    has: (doc) => docs.includes(doc),
    byId: (id) => docs.find((doc) => doc.id === id) ?? null,
    // Adds `doc` after the last tab (or at `index`). It becomes active when `activate` is set or when it is the only one.
    add(doc, { index = docs.length, activate = true } = {}) {
      if (docs.includes(doc)) return doc;
      const place = Math.max(0, Math.min(docs.length, Number.isInteger(index) ? index : docs.length));
      docs = [...docs.slice(0, place), doc, ...docs.slice(place)];
      if (activate || !active) active = doc;
      return doc;
    },
    setActive(doc) {
      if (!docs.includes(doc)) return false;
      active = doc;
      return true;
    },
    // Removes `doc`; when it was active the neighbour closeTarget names becomes active (null when it was the last tab).
    remove(doc) {
      if (!docs.includes(doc)) return active;
      const next = closeTarget(docs, doc, active);
      docs = docs.filter((item) => item !== doc);
      active = next;
      return active;
    },
    // Moves `doc` to `index` (clamped), keeping the active one.
    move(doc, index) {
      const from = at(doc);
      if (from < 0) return false;
      const next = moveItem(docs, from, index);
      if (next === docs) return false;
      docs = next;
      return true;
    },
    // The document `delta` tabs after the active one (wrapping), or null with one tab or none.
    step(delta) { return stepFrom(docs, active, delta); },
  };
}

// Which document is active after `closing` is closed: the active one stays unless it is the one closing; then its right-hand
// neighbour, or the left one when it was the last tab; null when no tab is left.
export function closeTarget(docs, closing, active) {
  const index = docs.indexOf(closing);
  if (index < 0) return active;
  if (closing !== active) return active;
  if (docs.length === 1) return null;
  return index < docs.length - 1 ? docs[index + 1] : docs[index - 1];
}

// `list` with the item at `from` moved to `to` (clamped); the same array when nothing moves.
export function moveItem(list, from, to) {
  if (!Number.isInteger(from) || from < 0 || from >= list.length) return list;
  const target = Math.max(0, Math.min(list.length - 1, Number.isInteger(to) ? to : from));
  if (target === from) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item);
  return next;
}

// The neighbour `delta` tabs from `active`, wrapping; null when there is no other tab.
export function stepFrom(docs, active, delta) {
  if (docs.length < 2 || !Number.isInteger(delta) || delta === 0) return null;
  const index = Math.max(0, docs.indexOf(active));
  return docs[(((index + delta) % docs.length) + docs.length) % docs.length];
}

// The tab a drag drops onto: the index the dragged tab takes when its centre is at `x`, given the other tabs' centres (left to
// right, in client pixels) without the dragged one.
export function dropIndex(centres, x) {
  let index = 0;
  for (const centre of centres) if (x > centre) index++;
  return index;
}

// An untouched, empty Untitled document: never named, saved or opened from a file, no steps, no Undo or Redo history, nothing
// unsaved, nothing running and nothing on its way in (an Open or a restore). File > Open and Recover use it instead of a new tab.
export function isUntouched({ named = false, handle = null, dirty = false, steps = 0, canUndo = false, canRedo = false, busy = false } = {}) {
  return !named && !handle && !dirty && steps === 0 && !canUndo && !canRedo && !busy;
}

// The open document whose file is `handle` (a FileSystemFileHandle), or null. Only handles that say they are the same entry
// (FileSystemHandle.isSameEntry) count: a file opened without a handle (a plain file chooser) is never taken for an open one,
// because its name alone does not say it is the same file. `entries`: [{ doc, handle }].
export async function findOpenFile(entries, handle) {
  if (!handle || typeof handle.isSameEntry !== 'function') return null;
  for (const { doc, handle: other } of entries) {
    if (!other) continue;
    if (other === handle) return doc;
    try { if (await handle.isSameEntry(other)) return doc; } catch { /* a handle that cannot be compared is not the same file */ }
  }
  return null;
}
