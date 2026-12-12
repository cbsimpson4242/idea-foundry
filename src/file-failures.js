// File failures (save, open, export, recovery, the project store, linked parts), kept per document (docs/MESSAGES.md).
//
// One entry per document, keyed by the document's stable id and released when its tab closes. An entry holds two slots:
// - `save`: the document's last save failed. It lasts until a save of that document works, the user dismisses it, or the tab
//   closes; an edit, an Undo or another message does not make it untrue.
// - `other`: any other failure about the document (a rename, a restore, an insert). It goes with the next message of the same source
//   about that document, Dismiss, or the tab closing.
// A failure about no open document (an open that failed: the tab made for it is closed again) is `loose`: it is said once, until
// Dismiss or the same source's next message about no document or about the shown one (not a tab loading behind it), and never
// becomes another tab's own failure.
// A document's failure shows over its own tab. Over another tab it is named only while it is news: it happened while another tab was
// shown, and it is said there once. A shown tab's own failure comes first; another document's news is said, named, after it (when
// the own one is dismissed or cleared). News that has been said (`announce`: the notice showed it) ends with the next tab switch
// (`seen`); news not said yet is said over the next tab shown, after that tab's own. A tab never inherits another document's failure
// as its own. Dismiss on a named failure ends only its announcement: its document keeps it, shown plainly over its own tab.
//
// `report(owner, docId, { text, failed, save, saved, shownId })`: a message of source `owner` about document `docId` (null: no
// document), said while document `shownId` is shown. `failed` with `text` is a failure (`save`: a failed save); `saved` says the
// document was saved; anything else is information. `current(activeId)`: the failure the notice shows, { key, docId, text } or null:
// the loose one first (what the user just tried), then the shown document's own, then the newest failure of another document that
// is still news (`key.named`). `announce(key)`: the notice showed it. `seen()`: a tab switch. `dismiss(key)`, `release(docId)`,
// `of(docId)`.
export function createFileFailures() {
  const byDoc = new Map();
  let loose = null;
  let serial = 0;
  const slots = ['save', 'other'];
  const newest = (entry) => slots.map((slot) => entry[slot] && { slot, ...entry[slot] }).filter(Boolean).sort((a, b) => b.n - a.n)[0] ?? null;
  return {
    report(owner, docId, { text = '', failed = false, save = false, saved = false, shownId = null } = {}) {
      // A loose failure goes with that source's next word in front of the user: about no document, or about the tab shown. A message
      // about another document (a tab loading behind the shown one) or one without words (a tab now holds its file) leaves it.
      if (loose?.owner === owner && (docId == null || (text && docId === shownId))) loose = null;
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
      const pick = (docId, entry, named) => { const item = newest(entry); return item && { key: { docId, slot: item.slot, named }, docId, text: item.text, n: item.n }; };
      if (own) { const { key, docId, text } = pick(activeId, own, false); return { key, docId, text }; }
      const news = (entry) => ({ save: entry.save?.news ? entry.save : null, other: entry.other?.news ? entry.other : null });
      const others = [...byDoc].filter(([docId]) => docId !== activeId).map(([docId, entry]) => pick(docId, news(entry), true)).filter(Boolean).sort((a, b) => b.n - a.n);
      return others.length ? { key: others[0].key, docId: others[0].docId, text: others[0].text } : null;
    },
    dismiss(key) {
      if (!key) return;
      if (key.loose) { loose = null; return; }
      const entry = byDoc.get(key.docId);
      if (!entry?.[key.slot]) return;
      // Dismissed where it was named (another tab): the announcement ends, the document keeps its failure.
      if (key.named) { entry[key.slot].news = false; return; }
      entry[key.slot] = null;
      if (!entry.save && !entry.other) byDoc.delete(key.docId);
    },
    announce(key) {
      if (!key || key.loose) return;
      const item = byDoc.get(key.docId)?.[key.slot];
      if (item) item.said = true;
    },
    release(docId) { byDoc.delete(docId); },
    seen() { for (const entry of byDoc.values()) for (const slot of slots) if (entry[slot]?.said) entry[slot].news = false; },
    of(docId) { const entry = byDoc.get(docId); return entry ? { save: entry.save?.text ?? '', other: entry.other?.text ?? '' } : null; },
  };
}
