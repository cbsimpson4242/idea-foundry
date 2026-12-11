// Speed Up Pattern (docs/PATTERN_CONTRACT.md, "Speeding up existing patterns"): an existing Features pattern that applies its
// instances one Boolean at a time is switched to Combined Booleans (`booleans: 'combined'`, pattern.js) only after the whole
// document has been built both ways and found to give the same solids, with every later step still building. This module is the
// pure part: which steps can be converted, the candidate document, the comparison of the exact signatures the kernel measures
// (pattern-speedup-kernel.js), the summary, and the timer that notices a slow pattern while a document opens or rebuilds. No DOM,
// no OCCT: it runs in the main thread, the worker and Node tests alike.
import { isPattern } from './pattern.js';

// What a new Features pattern does (pattern-ui.js): Combined wherever it is offered. The kernel uses it only when it provably gives
// the instance-by-instance solid, and otherwise applies the instances one by one; the Pattern panel's Booleans row still chooses.
// A step without `booleans` (every existing step) keeps meaning one Boolean per instance.
export const NEW_PATTERN_BOOLEANS = 'combined';
// A pattern step that takes at least this long to build (opening or rebuilding, wall time) is worth a hint.
export const SLOW_PATTERN_MS = 3000;
// How closely the two builds must agree. Relative to the body's size (its exact bounding box diagonal, at least 1 mm) for lengths,
// to the measured quantity for volumes and areas. The combined Boolean's own acceptance is 1e-6 of the volume (kernel.js); exact
// OCCT measurements of the same faces agree far closer than these.
export const SPEEDUP_TOLERANCE = Object.freeze({ length: 1e-6, volume: 1e-6, area: 1e-6 });

const isFeaturesPattern = (feature) => isPattern(feature) && feature.objectType === 'features';
// The operation one selected step applies at every instance, as the combined path reads it: 'cut', 'join' or null (anything else).
function stepOperation(feature) {
  if (!feature) return null;
  if (feature.type === 'hole') return feature.thread ? null : 'cut';
  return feature.operation === 'cut' || feature.operation === 'join' ? feature.operation : null;
}
// Whether a Features pattern of `objects` (step ids of `features`) can combine its Booleans at all: its steps are all Cut or all Join
// (a hole without a thread cuts). Only then does the Pattern panel offer Combined and a new pattern store it (pattern-ui.js), so a
// pattern of, say, a Fillet keeps the file version it had. The kernel may still apply the instances one by one (it reports why).
export function combinesBooleans(features, objects) {
  const operations = (objects ?? []).map((id) => stepOperation(features.find((item) => item.id === id)));
  return operations.length > 0 && operations.every(Boolean) && new Set(operations).size === 1;
}
// Why step `index` cannot be sped up, or '' when it can be offered. `states` are the editor's step states (index-aligned). The
// kernel still decides: the Combined path is used only when it provably gives the same result (kernel.js combinedPatternBodies).
export function speedupRefusal(features, index, states = []) {
  const feature = features[index];
  if (!isPattern(feature)) return 'It is not a pattern.';
  if (feature.objectType !== 'features') return 'Only a Features pattern applies Booleans; a Bodies pattern copies bodies.';
  if (feature.booleans === 'combined') return 'It already combines its Booleans.';
  if (feature.timelineSuppressed === true) return 'It is suppressed.';
  const status = states[index]?.status ?? 'active';
  if (status === 'error') return 'It does not build; repair it first.';
  if (status !== 'active') return 'It is after the timeline marker.';
  if (!combinesBooleans(features, feature.objects)) return 'Its steps are not all Cut or all Join, which only combine one by one.';
  return '';
}
// The steps that can be offered (indices, in timeline order).
export function speedupCandidates(features, states = []) {
  return features.flatMap((feature, index) => (isFeaturesPattern(feature) && !speedupRefusal(features, index, states) ? [index] : []));
}
// The document with the named pattern steps set to Combined Booleans: new objects only for those steps.
export function combinedDocument(features, ids) {
  const wanted = new Set(ids);
  return features.map((feature) => (wanted.has(feature.id) && isFeaturesPattern(feature) ? { ...feature, booleans: 'combined' } : feature));
}

// ---- Comparing two builds --------------------------------------------------------------------------------------------------
// A signature (pattern-speedup-kernel.js exactSignature) is, per body in document order:
//   { id, kind, valid, volume, area, center, bounds: [min, max], faces: [{ type, center, area }] (in the body's face order), edges }
// or { id, kind: 'mesh', vertices, triangles } for an imported mesh body. Everything is measured on the exact OCCT shapes.
const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const relClose = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
const pointsClose = (a, b, tolerance) => a.length === b.length && a.every((value, axis) => close(value, b[axis], tolerance));
const sizeOf = (body) => (body.bounds ? Math.max(1, Math.hypot(...body.bounds[1].map((value, axis) => value - body.bounds[0][axis]))) : 1);
const round = (value) => Number(value.toPrecision(6));
// Do the two lists hold the same faces (type, centre and area), whatever their order? Greedy matching within the tolerance, with
// the faces sorted by type and x so each face only looks at its neighbours.
function sameFaceSets(a, b, length, area) {
  if (a.length !== b.length) return false;
  const order = (list) => [...list].sort((p, q) => (p.type < q.type ? -1 : p.type > q.type ? 1 : p.center[0] - q.center[0]));
  const left = order(a), right = order(b);
  const used = new Uint8Array(right.length);
  let start = 0;
  for (const face of left) {
    while (start < right.length && (right[start].type < face.type || (right[start].type === face.type && right[start].center[0] < face.center[0] - length))) start++;
    let found = -1;
    for (let at = start; at < right.length && right[at].type === face.type && right[at].center[0] <= face.center[0] + length; at++) {
      if (!used[at] && pointsClose(right[at].center, face.center, length) && relClose(right[at].area, face.area, area)) { found = at; break; }
    }
    if (found < 0) return false;
    used[found] = 1;
  }
  return true;
}
// What differs between the bodies of two builds (plain sentences; empty when they are the same solids).
export function bodyDifferences(base, next, tolerance = SPEEDUP_TOLERANCE) {
  const out = [];
  if (base.length !== next.length) out.push(`The body count would change from ${base.length} to ${next.length}.`);
  const ids = (list) => list.map((body) => body.id).join('\u0000');
  if (!out.length && ids(base) !== ids(next)) out.push('The bodies would not keep their identities.');
  if (out.length) return out;
  for (const [index, a] of base.entries()) {
    const b = next[index];
    const name = `Body ${a.id}`;
    if (a.kind !== b.kind) { out.push(`${name} would change kind.`); continue; }
    if (a.kind === 'mesh') { if (a.vertices !== b.vertices || a.triangles !== b.triangles) out.push(`${name} (a mesh) would change.`); continue; }
    const length = tolerance.length * sizeOf(a);
    if (a.valid !== b.valid) out.push(`${name} would ${b.valid ? 'become' : 'no longer be'} a valid solid.`);
    if (!relClose(a.volume, b.volume, tolerance.volume)) out.push(`${name}: the volume would change from ${round(a.volume)} to ${round(b.volume)} mm³.`);
    if (!relClose(a.area, b.area, tolerance.area)) out.push(`${name}: the surface area would change from ${round(a.area)} to ${round(b.area)} mm².`);
    if (!pointsClose(a.bounds[0], b.bounds[0], length) || !pointsClose(a.bounds[1], b.bounds[1], length)) out.push(`${name}: the bounding box would change.`);
    if (!pointsClose(a.center, b.center, length)) out.push(`${name}: the centre of mass would move.`);
    if (a.faces.length !== b.faces.length || a.edges !== b.edges) out.push(`${name}: the face or edge count would change.`);
    else if (!sameFaceSets(a.faces, b.faces, length, tolerance.area)) out.push(`${name}: its faces would not be the same.`);
  }
  return out;
}
// Do two plain report values (sketch projections, joint and boundary reports) agree, numbers within a relative tolerance?
export function sameReport(a, b, tolerance = 1e-7) {
  if (typeof a === 'number' && typeof b === 'number') return relClose(a, b, tolerance);
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameReport(item, b[index], tolerance));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a).filter((key) => a[key] !== undefined).sort();
    const other = Object.keys(b).filter((key) => b[key] !== undefined).sort();
    return keys.length === other.length && keys.every((key, index) => key === other[index] && sameReport(a[key], b[key], tolerance));
  }
  return Object.is(a, b);
}
// What the reports of two builds disagree on: `reports` is { projections: { sketchId: ... }, joints: { id: ... }, boundary: { id: ... } }.
export function reportDifferences(base, next) {
  const out = [];
  const kinds = [['projections', 'projected sketch geometry'], ['joints', 'joint'], ['boundary', 'Boundary Fill cells']];
  for (const [key, what] of kinds) {
    const a = base?.[key] ?? {}, b = next?.[key] ?? {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameReport(a[id], b[id])) out.push({ id, text: `The ${what} of a later step would change.` });
  }
  return out;
}
// Face appearances (appearance.js: { body, index, center, n }) that would land on another face, or lose theirs. A reference applies
// to the face at its index while that face is at its centre or the body's face count is unchanged (faceAppearanceMap); combined
// Booleans keep the count, so a renumbered face would quietly pass its colour to another face.
export function appearanceShifts(refs, base, next, tolerance = SPEEDUP_TOLERANCE) {
  const byId = (list) => new Map(list.map((body) => [body.id, body]));
  const before = byId(base), after = byId(next);
  const target = (body, ref) => {
    const face = body?.faces?.[ref.index];
    if (!face) return null;
    const length = tolerance.length * sizeOf(body);
    return pointsClose(face.center, ref.center, length) || body.faces.length === ref.n ? face : null;
  };
  return (refs ?? []).filter((ref) => {
    const was = target(before.get(ref.body), ref), now = target(after.get(ref.body), ref);
    if (!was) return false;
    const length = tolerance.length * sizeOf(before.get(ref.body));
    return !now || now.type !== was.type || !pointsClose(now.center, was.center, length) || !relClose(now.area, was.area, tolerance.area);
  });
}
// The whole verdict on one candidate: `base` and `next` are { bodies, reports } as the kernel measured them, `combined` what each
// converted step did (kernel.js patternBooleanReport: 'combined' or why it fell back to one Boolean per instance).
export function speedupVerdict({ base, next, combined = {}, patterns = [], appearances = [] }) {
  const notFaster = patterns.filter((id) => combined[id] !== 'combined').map((id) => ({ id, text: `Combined Booleans would not apply: ${combined[id] ?? 'the pattern was not rebuilt'}.` }));
  if (notFaster.length) return { ok: false, problems: notFaster };
  const problems = [
    ...bodyDifferences(base.bodies, next.bodies).map((text) => ({ text })),
    ...reportDifferences(base.reports, next.reports),
  ];
  const shifted = appearanceShifts(appearances, base.bodies, next.bodies);
  if (shifted.length) problems.push({ text: `${shifted.length === 1 ? 'A face appearance' : `${shifted.length} face appearances`} would move to another face.` });
  return { ok: !problems.length, problems };
}

// ---- Summary -------------------------------------------------------------------------------------------------------------------
// `converted` are step names, `refused` [{ name, reason }]; `committed` false when nothing could be changed in the end.
export function speedupSummary({ converted = [], refused = [], stopped = '' }) {
  const parts = [];
  if (stopped) parts.push(stopped);
  if (converted.length) parts.push(`${listNames(converted)} now ${converted.length === 1 ? 'combines its' : 'combine their'} Booleans: the same solids, built faster.`);
  for (const { name, reason } of refused) parts.push(`${name} was left as it is: ${reason}`);
  if (!converted.length && !refused.length && !stopped) parts.push('No pattern can be sped up: every Features pattern already combines its Booleans or cannot.');
  return parts.join(' ');
}
const listNames = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// ---- Noticing a slow pattern ----------------------------------------------------------------------------------------------------
// Fed with the editor's progress updates of one long operation (evaluation-progress.js: { phase: 'step', featureId } as each replayed
// step starts, { phase: 'display' } before meshing), it measures how long each step took: from its start to the next update.
// `finish()` closes the last step and returns { featureId: ms } of the operation; `reset()` forgets it.
export function createStepTimer(now = () => performance.now()) {
  let current = null;
  let times = {};
  const close = (at) => { if (current) { times[current.id] = (times[current.id] ?? 0) + (at - current.at); current = null; } };
  return {
    progress(update) {
      if (!update) return;
      const at = now();
      close(at);
      if (update.phase === 'step' && typeof update.featureId === 'string') current = { id: update.featureId, at };
    },
    finish() { close(now()); const result = times; times = {}; return result; },
    reset() { current = null; times = {}; },
  };
}
// The slow steps of a finished operation that could be sped up: [{ id, index, ms }], slowest first.
export function slowCandidates(times, features, states, threshold = SLOW_PATTERN_MS) {
  const offered = new Set(speedupCandidates(features, states));
  return features.flatMap((feature, index) => (offered.has(index) && (times[feature.id] ?? 0) >= threshold ? [{ id: feature.id, index, ms: times[feature.id] }] : []))
    .sort((a, b) => b.ms - a.ms);
}
