// What an Inspect analysis is doing while its panel waits, in plain words: which of the three stages (start the analysis engine,
// prepare the exact model, compute) and how far into it. The updates come from analysis-client.js and the analysis worker:
//   { phase: 'engine' }                       the analysis engine is starting
//   { phase: 'handover' }                     the modeling engine's exact bodies are being copied to it
//   { phase: 'preparing' }                    an earlier request is getting this document's exact model ready
//   { phase: 'rebuild', current, total }      no copy was available: the engine rebuilds the model, step `current` of `total`
//   { phase: 'previous' }                     an earlier calculation is finishing first
//   { phase: <analysis>, current, total, queryIndex?, queryCount? }   the analysis itself (solid-analysis.js and friends)
const WORK = {
  section: 'Cutting bodies',
  interference: 'Checking body pairs',
  surface: 'Sampling bodies',
  isocurves: 'Tracing curves',
  sampling: 'Sampling faces',
  accessibility: 'Checking samples',
  designAdvice: 'Checking samples',
  fastenerStacks: 'Checking fasteners',
  localSimilarity: 'Comparing library components',
};
const of = (current, total) => `${Math.min(current, total).toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`;
const counted = ({ current, total }) => Number.isFinite(current) && Number.isFinite(total) && total > 0;

// -> e.g. "Step 2 of 3 · Rebuilding the model for analysis: step 120 of 300…". Nothing said yet: "Step 3 of 3 · Computing…" (a
// prepared model goes straight to the analysis; every stage before it is announced as it starts).
export function analysisProgressText(update = {}) {
  const { phase } = update;
  if (phase === 'engine') return 'Step 1 of 3 · Starting the analysis engine…';
  if (phase === 'handover') return 'Step 2 of 3 · Copying the exact model from the modeling engine…';
  if (phase === 'preparing') return 'Step 2 of 3 · Preparing the exact model…';
  if (phase === 'rebuild') return 'Step 2 of 3 · Rebuilding the model for analysis' + (counted(update) ? `: step ${of(update.current, update.total)}…` : '…');
  if (phase === 'previous') return 'Finishing an earlier calculation first…';
  const work = WORK[phase] ?? 'Computing';
  const part = Number.isFinite(update.queryCount) && update.queryCount > 1 && Number.isFinite(update.queryIndex) ? ` (analysis ${update.queryIndex + 1} of ${update.queryCount})` : '';
  return `Step 3 of 3 · ${work}${counted(update) ? ': ' + of(update.current, update.total) : ''}${part}…`;
}
