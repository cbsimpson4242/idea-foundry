// How far a long modeling operation is (Open, Undo, Redo, a marker move, Suppress, a parameter change, a recovery restore), in the
// status line's words. Pure rules; kernel.js reports, kernel.worker.js posts, engine-status.js shows.
//
// The evaluator (kernel.js createDocumentEvaluator evaluate) calls its `onProgress` with:
//   { phase: 'step', done, total, from, featureId }   a step starts: `done` of the `total` steps being replayed have finished;
//                                                     `from` steps before them came from a checkpoint and are not replayed
//   { phase: 'display' }                              every step is done: the bodies are being meshed for the screen
//   { phase: 'cache' }                                the shapes kept on this computer are being read (geometry-cache.js)
//   { phase: 'kept', steps, of, from? }               `steps` of the `of` steps came from them (the editor's load reports it);
//                                                     `from`: { machine, save } when they were fetched from the project store
//   { phase: 'fetch', done, total, from }             the shapes another computer built are downloading from the project store
//                                                     (geometry-share.js): `done` of `total` bytes; `from` as above
//   { phase: 'shared', unused, suspect }              the project store had shapes for the document that are not used, for
//                                                     the reason `unused`; `suspect`: this browser skips them as wrong (the
//                                                     editor's load reports it as `unused`; never shown as progress)
// The worker posts every update of an evaluation that asks for progress (never a preview): one small message as each step starts,
// because a step that turns out to be slow can only be named if its start was said (the worker cannot post while OCCT is inside a
// step), and a message saved by skipping a start could name the wrong step. The page draws at most every REDRAW_MS.
//
// What the status line says, after the operation's own words ("Opening the project…"):
//   nothing until COUNT_DELAY_MS have passed (a quick operation never flashes a count), then
//   "step 161 of 309"                when every step is replayed, or "step 3 of the last 9" when the first ones came from a checkpoint;
//   "step 161 of 309 (Fillet 4)"     once that one step has been running for NAME_AFTER_MS;
//   "preparing the display"          after the last step;
//   "reading the shapes kept from last time";
//   "fetching the shapes built on Workshop PC (1.2 of 3.1 MB)" (the label of the computer that sent them, as the store keeps it).
// After the open: " · shapes from Workshop PC (save 12)" when they came from the store (keptWords); " · the project store's shapes
// were not used: … (Engine ▸ Rebuild From Scratch replaces them)" when it had some that were not.
export const COUNT_DELAY_MS = 1000;
export const NAME_AFTER_MS = 1500;
export const REDRAW_MS = 250;

const count = (value) => Math.max(0, Math.round(value)).toLocaleString('en-US');

// `progress`: the latest update, with `at` (when the page received it); `began`: when the operation started; `name(featureId)`: the
// step's name as the timeline shows it. -> '' or the words to put after the operation's own ("step 161 of 309").
export function progressDetail(progress, { now, began, name = () => '' }) {
  if (!progress || !(now - began >= COUNT_DELAY_MS)) return '';
  if (progress.phase === 'display') return 'preparing the display';
  if (progress.phase === 'cache') return 'reading the shapes kept from last time';
  if (progress.phase === 'fetch') {
    const mb = (bytes) => (bytes / 1048576).toLocaleString('en-US', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 });
    const part = Number.isFinite(progress.total) && progress.total > 0 && Number.isFinite(progress.done) ? ` (${mb(Math.min(progress.done, progress.total))} of ${mb(progress.total)} MB)` : '';
    return `fetching the shapes built on ${sourceName(progress.from)}${part}`;
  }
  if (progress.phase !== 'step' || !Number.isFinite(progress.total) || progress.total <= 0) return '';
  const current = Math.min(progress.total, Math.max(1, (progress.done ?? 0) + 1));
  const of = progress.from > 0 ? `of the last ${count(progress.total)}` : `of ${count(progress.total)}`;
  const label = now - progress.at >= NAME_AFTER_MS ? String(name(progress.featureId) ?? '').trim() : '';
  return `step ${count(current)} ${of}${label ? ` (${label})` : ''}`;
}

// When the words can next change by themselves (a count appears, a step becomes named), so the page sets one timer and draws
// nothing in between; null when only a new update can change them.
export function nextDetailChange(progress, { now, began }) {
  if (!progress) return null;
  if (now - began < COUNT_DELAY_MS) return began + COUNT_DELAY_MS;
  if (progress.phase === 'step' && now - progress.at < NAME_AFTER_MS) return progress.at + NAME_AFTER_MS;
  return null;
}

// The computer that sent shared shapes, in words: its label as the store keeps it, or "another computer".
export function sourceName(from) {
  const label = typeof from?.machine === 'string' ? from.machine.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  return label || 'another computer';
}

// After "Opened "Name" · 309 steps": what came from the shapes kept on this computer (geometry-cache.js), from the editor's load
// result ({ kept, of }: steps read from the cache, of the steps built; `from`: they were fetched from the project store).
export function keptWords({ kept = 0, of = 0, from = null, unused = null } = {}) {
  return keptPart({ kept, of, from }) + unusedWords(unused);
}
function keptPart({ kept, of, from }) {
  if (!(kept > 0)) return '';
  if (from) {
    const save = Number.isSafeInteger(from.save) ? ` (save ${from.save})` : '';
    return kept >= of ? ` · shapes from ${sourceName(from)}${save}` : ` · ${count(kept)} of ${count(of)} steps from ${sourceName(from)}${save}`;
  }
  return kept >= of ? ' · shapes kept from last time' : ` · ${count(kept)} of ${count(of)} steps kept from last time`;
}

// The project store had shapes for the document that were not used (`unused`: { why, suspect }, geometry-share.js), said once with
// the open: why, and where to replace them with this computer's build.
export function unusedWords(unused) {
  if (!unused) return '';
  const why = String(unused.why ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 160);
  const what = unused.suspect ? 'this browser skips the project store\'s shapes as suspect' : 'the project store\'s shapes were not used';
  return ` · ${what}${why ? ` (${why})` : ''}; Engine ▸ Rebuild From Scratch replaces them with this computer's build`;
}
