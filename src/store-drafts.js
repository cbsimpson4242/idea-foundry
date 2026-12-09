// When to send a document's unsaved work to the store as a draft (store-ui.js does the sending). Pure: the clock is passed in, so
// the rules are tested with a fake one.
//
// - Nothing is sent while nothing changed since the last draft (or the last save), while a command is open or being dragged, while
//   the document is being saved, or while this document's previous draft is still on its way: one upload in flight per document.
// - A draft goes no sooner than `quiet` after the last change (several seconds), and no sooner after the previous upload than a
//   gap that grows with how long that upload took (`factor` times) and with the size of the project (`perMegabyte`), so a large
//   project on a slow link sends drafts rarely and a small one every few seconds. A failed upload doubles the gap each time, up to
//   `maxGap`; a success resets it.
export const DRAFT_TIMING = Object.freeze({ quiet: 6000, minGap: 15000, factor: 10, perMegabyte: 400, maxGap: 10 * 60 * 1000 });

export function createDraftScheduler({ now = Date.now, timing = DRAFT_TIMING } = {}) {
  const t = { ...DRAFT_TIMING, ...timing };
  let revision = null; // the document's current revision (null: nothing to keep, e.g. a clean document)
  let sent = null; // the revision of the last draft stored (or of the last save)
  let changedAt = -Infinity;
  let busy = false; // a command is open or being dragged
  let saving = false;
  let flight = null; // { revision, startedAt }
  let lastEnd = -Infinity, lastTook = 0, failures = 0;
  let bytes = 0;

  const gap = () => Math.min(t.maxGap, Math.max(t.minGap, lastTook * t.factor, (bytes / 1048576) * t.perMegabyte) * 2 ** failures);
  return {
    // The document now is `next` (any value that changes with every accepted change, its name included), or null when it has
    // nothing unsaved. `size`: the project's size in bytes when known.
    change(next, { size = null } = {}) {
      if (next !== revision) { revision = next; changedAt = now(); }
      if (Number.isFinite(size) && size > 0) bytes = size;
    },
    setBusy(value) { busy = Boolean(value); },
    setSaving(value) { saving = Boolean(value); },
    // The document was saved (or opened) as `saved`: that state needs no draft.
    savedAs(saved, { size = null } = {}) { sent = saved; if (Number.isFinite(size) && size > 0) bytes = size; },
    // When the next draft is due (a time from `now`), or null when none is wanted now.
    dueAt() {
      if (revision === null || revision === sent || busy || saving || flight) return null;
      return Math.max(changedAt + t.quiet, lastEnd + gap());
    },
    due() { const at = this.dueAt(); return at !== null && at <= now(); },
    // An upload of the current revision starts; returns the revision it carries.
    started() { flight = { revision, startedAt: now() }; return revision; },
    // It finished. `ok`: the store kept it. `size`: the bytes sent, which sets the size for the next gap.
    finished({ ok, size = null } = {}) {
      if (!flight) return;
      lastTook = Math.max(0, now() - flight.startedAt);
      lastEnd = now();
      if (ok) { sent = flight.revision; failures = 0; } else failures = Math.min(failures + 1, 8);
      if (Number.isFinite(size) && size > 0) bytes = size;
      flight = null;
    },
    // A draft upload was stopped before it finished (a real save started): it does not count as sent or as a failure.
    stopped() { flight = null; },
    get inFlight() { return Boolean(flight); },
    get revision() { return revision; },
    get sent() { return sent; },
    get gap() { return gap(); },
  };
}
