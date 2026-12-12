// File failures (save, open, export, recovery, the project store, linked parts), kept per document (docs/MESSAGES.md).
//
// One entry per document, keyed by the document's stable id and released when its tab closes. An entry holds two slots:
// - `save`: the document's last save failed. It lasts until a save of that document works, the user dismisses it, or the tab
//   closes; an edit, an Undo or another message does not make it untrue.
// - `other`: any other failure about the document (a rename, a restore, an insert). It goes with the next message of the same source
//   about that document, Dismiss, or the tab closing.
// A failure about no open document (an open that failed: the tab made for it is closed again) is `loose`: it is said once, until
// Dismiss or the same source's next message, and never becomes another tab's own failure.
// A document's failure shows over its own tab. Over another tab it is named only while it is news: when it happened while that other
// tab was shown, until the next tab switch (`seen`). A new tab, or one switched to, never inherits another document's failure.
//
// `report(owner, docId, { text, failed, save, saved, shownId })`: a message of source `owner` about document `docId` (null: no
// document), said while document `shownId` is shown. `failed` with `text` is a failure (`save`: a failed save); `saved` says the
// document was saved; anything else is information. `current(activeId)`: the failure the notice shows, { key, docId, text } or null:
// the loose one first (what the user just tried), then the shown document's own, then the newest failure of another document that
// is still news. `seen()`: a tab switch. `dismiss(key)`, `release(docId)`, `of(docId)`.
export function createFileFailures() {
  const byDoc = new Map();
  let loose = null;
  let serial = 0;
  const slots = ['save', 'other'];
  const newest = (entry) => slots.map((slot) => entry[slot] && { slot, ...entry[slot] }).filter(Boolean).sort((a, b) => b.n - a.n)[0] ?? null;
  return {
    report(owner, docId, { text = '', failed = false, save = false, saved = false, shownId = null } = {}) {
      if (loose?.owner === owner) loose = null;
      if (failed && text) {
        const item = { text, owner, n: ++serial, news: docId != null && docId !== shownId };
        if (docId == null) { loose = item; return; }
        const entry = byDoc.get(docId) ?? { save: null, other: null };
        entry[save ? 'save' : 'other'] = item;
        byDoc.set(docId, entry);
        return;
      }
      const entry = docId == null ? null : byDoc.get(docId);
      if (!entry) return;
      if (entry.other?.owner === owner) entry.other = null;
      if (saved && entry.save?.owner === owner) entry.save = null;
      if (!entry.save && !entry.other) byDoc.delete(docId);
    },
    current(activeId) {
      if (loose) return { key: { loose: true }, docId: null, text: loose.text };
      const own = activeId == null ? null : byDoc.get(activeId);
      const pick = (docId, entry) => { const item = newest(entry); return item && { key: { docId, slot: item.slot }, docId, text: item.text, n: item.n }; };
      if (own) { const { key, docId, text } = pick(activeId, own); return { key, docId, text }; }
      const news = (entry) => ({ save: entry.save?.news ? entry.save : null, other: entry.other?.news ? entry.other : null });
      const others = [...byDoc].filter(([docId]) => docId !== activeId).map(([docId, entry]) => pick(docId, news(entry))).filter(Boolean).sort((a, b) => b.n - a.n);
      return others.length ? { key: others[0].key, docId: others[0].docId, text: others[0].text } : null;
    },
    dismiss(key) {
      if (!key) return;
      if (key.loose) { loose = null; return; }
      const entry = byDoc.get(key.docId);
      if (!entry) return;
      entry[key.slot] = null;
      if (!entry.save && !entry.other) byDoc.delete(key.docId);
    },
    release(docId) { byDoc.delete(docId); },
    seen() { for (const entry of byDoc.values()) for (const slot of slots) if (entry[slot]) entry[slot].news = false; },
    of(docId) { const entry = byDoc.get(docId); return entry ? { save: entry.save?.text ?? '', other: entry.other?.text ?? '' } : null; },
  };
}
