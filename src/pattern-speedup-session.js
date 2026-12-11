// Speed Up Pattern, the command: for one chosen pattern step (timeline menu) or every eligible one (Modify menu, command palette), build
// the document with that step's Booleans combined, compare it exactly with the document as it is (kernel.js patternSpeedup), and
// commit only the steps that pass, together, as ONE Undo step. A step that fails the check is left as it is and named in the summary.
// Talks to the editor through its public API and to the kernel client through `patternSpeedup`; no DOM (pattern-speedup-ui.js).
import { featureName } from './document.js';
import { prepareParameters } from './parameters.js';
import { timelinePlan } from './timeline.js';
import { combinedDocument, speedupCandidates, speedupRefusal, speedupSummary } from './pattern-speedup.js';

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
export const CHECK_CANCELLED = 'The check was cancelled, so nothing was changed.';
export const ENGINE_REPLACED = 'The check stopped because the geometry engine was restarted, so nothing was changed. Run Speed Up Pattern again to check from the start.';
// `ids`: the steps to convert (null: every eligible one). `onStep({ id, name, done, total })` hears of each check as it starts.
// `onCommit()`: the check passed and the change is being committed (the editor's own operation from then on: Esc stops it as any).
// `signal` cancels the check (kernel-client.js: the worker's own cancellation; an edit waiting behind it goes first) and nothing is
// changed. The check is never started over on a fresh engine without the user knowing: when the engine is replaced or restarted
// while it runs, it ends with ENGINE_REPLACED.
// -> { converted: [id], refused: [{ id, reason }], summary, committed, cancelled? }
export async function speedUpPatterns({ editor, kernel, ids = null, onStep = () => {}, onCommit = () => {}, signal = null }) {
  const state = editor.state;
  const result = (converted, refused, stopped = '') => {
    const names = (id) => state.features.find((feature) => feature.id === id)?.name || featureName(state.features, id);
    return { converted, refused, committed: converted.length > 0, summary: speedupSummary({ converted: converted.map(names), refused: refused.map(({ id, reason }) => ({ name: names(id), reason })), stopped }) };
  };
  if (state.pending || state.draft) return result([], [], 'Finish the current command first.');
  const { features, featureStates: states, metadata, documentId } = state;
  const name = (id) => features.find((feature) => feature.id === id)?.name || featureName(features, id);
  const refused = [];
  let targets;
  if (ids) {
    targets = [];
    for (const id of ids) {
      const index = features.findIndex((feature) => feature.id === id);
      const reason = index < 0 ? 'It is no longer in the document.' : speedupRefusal(features, index, states);
      if (reason) refused.push({ id, reason: lower(reason) }); else targets.push(id);
    }
  } else targets = speedupCandidates(features, states).map((index) => features[index].id);
  if (!targets.length) return result([], refused);
  // The whole document, every step (the marker does not matter: every later step must still build), with its expressions applied.
  const prepared = prepareParameters(features, metadata);
  const document = prepared.features;
  const failures = new Map(prepared.failures);
  features.forEach((feature, index) => { if (states[index]?.status === 'error' && !failures.has(feature.id)) failures.set(feature.id, states[index].error); });
  const appearances = metadata?.appearance?.faces ?? [];
  const accepted = [];
  const ended = (stopped) => ({ ...result([], [], stopped), cancelled: stopped === CHECK_CANCELLED });
  let engine = null; // the engine that answered the last check (its checkpoints hold the builds the next one reuses)
  for (const [done, id] of targets.entries()) {
    if (signal?.aborted) return ended(CHECK_CANCELLED);
    onStep({ id, name: name(id), done, total: targets.length });
    for (;;) {
      const baseline = timelinePlan(document, document.length, failures).resolved;
      const candidate = timelinePlan(combinedDocument(document, [...accepted, id]), document.length, failures).resolved;
      if (engine !== null && kernel.engine !== engine) return ended(ENGINE_REPLACED);
      let check;
      try { check = await kernel.patternSpeedup(baseline, candidate, { patterns: [id], appearances }, { signal }); }
      catch (error) {
        if (signal?.aborted) return ended(CHECK_CANCELLED);
        if (error?.cancelled || error?.crashed || error?.replaced) return ended(ENGINE_REPLACED);
        refused.push({ id, reason: `the check could not run (${error instanceof Error ? error.message : String(error)}).` });
        break;
      }
      if (signal?.aborted) return ended(CHECK_CANCELLED);
      engine = kernel.engine;
      if (editor.state.documentId !== documentId) return result([], refused, 'The document changed while the patterns were being checked, so nothing was changed.');
      // A step after the marker that fails in the document as it is fails in both: leave it out of both builds, as a rebuild does.
      if (check.failed?.side === 'baseline' && check.failed.featureId && !failures.has(check.failed.featureId)) { failures.set(check.failed.featureId, check.failed.error); continue; }
      if (check.failed) {
        const step = check.failed.featureId;
        refused.push({ id, reason: step && step !== id ? `${name(step)} would fail: ${check.failed.error}` : `it would fail: ${check.failed.error}` });
      } else if (check.ok) accepted.push(id);
      else refused.push({ id, reason: check.problems.length > 1 ? `${check.problems[0].text} (and ${check.problems.length - 1} more difference${check.problems.length > 2 ? 's' : ''})` : check.problems[0]?.text ?? 'the result would differ.' });
      break;
    }
  }
  if (signal?.aborted) return ended(CHECK_CANCELLED);
  if (!accepted.length) return result([], refused);
  const now = editor.state;
  if (now.documentId !== documentId || now.pending || now.draft) return result([], refused, 'The document changed while the patterns were being checked, so nothing was changed.');
  // One transaction: the same steps in the same order, only those patterns' Booleans changed (editor.replaceDocument: one Undo step).
  onCommit();
  const committed = await editor.replaceDocument(combinedDocument(features, accepted));
  if (!committed) return result([], refused, `Nothing was changed: ${editor.state.error || 'the change could not be committed.'}`);
  return result(accepted, refused);
}
