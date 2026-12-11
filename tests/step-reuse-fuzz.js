// A seeded random run for step reuse (docs/STEP_REUSE.md): starting from a generated assembly (tests/assembly-model.js), a sequence
// of random edits, inserted steps, deletions, suppressions, reorders, Undo and Redo, each evaluated incrementally by one evaluator and
// compared with a fresh full rebuild (the whole mesh, or the same error). Used by tests/step-reuse.test.js (short) and
// tests/step-reuse-benchmark.js (FUZZ=<operations>, long).
//
// fuzzSteps({ kernel, resolveFeatures, seed, operations, model, evaluator, onStep }) -> { checked, reused, ran, failures }
// Throws an Error naming the seed and the operation when a result differs from the fresh rebuild.
import { isDeepStrictEqual } from 'node:util';
import { assemblyModel, partOrigin } from './assembly-model.js';

// mulberry32: a small seeded generator, the same sequence for the same seed on every platform.
export function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

const xy = { origin: 'XY' };
const DIMENSIONS = ['u', 'v', 'length', 'width', 'height', 'diameter'];
// The bodies that exist just before `index`: every new-body step's id before it, and the moves' targets. Good enough to name
// plausible bodies (a wrong one is simply a document that fails, compared like any other).
const bodiesBefore = (features, index) => features.slice(0, index).filter((feature) => !feature.timelineSuppressed && feature.operation === 'new').map((feature) => feature.id);

// One random change of `features` -> [description, next features] (null when nothing applies).
function mutate(rng, features, serial, parts) {
  const kind = rng.pick(['edit', 'edit', 'edit', 'insert-move', 'insert-cut', 'insert-box', 'delete', 'suppress', 'reorder']);
  const index = rng.int(features.length);
  const feature = features[index];
  const replace = (at, value) => features.map((item, i) => (i === at ? value : item));
  if (kind === 'edit') {
    const keys = DIMENSIONS.filter((key) => typeof feature[key] === 'number');
    if (feature.type === 'move') {
      const t = feature.t.map((value) => value + rng.int(41) - 20);
      return [`edit ${feature.id}.t`, replace(index, { ...feature, t })];
    }
    if (feature.type === 'pattern') return [`edit ${feature.id}.count`, replace(index, { ...feature, count: 2 + rng.int(5) })];
    if (!keys.length) return null;
    const key = rng.pick(keys);
    const value = key === 'u' || key === 'v' ? feature[key] + rng.int(31) - 15 : Math.max(1, Math.round(feature[key] * (0.6 + rng.next() * 0.8) * 10) / 10) * Math.sign(feature[key] || 1);
    return [`edit ${feature.id}.${key} ${feature[key]} -> ${value}`, replace(index, { ...feature, [key]: value })];
  }
  if (kind === 'insert-move') {
    const at = 1 + rng.int(features.length);
    const bodies = bodiesBefore(features, at);
    if (!bodies.length) return null;
    const moved = rng.pick(bodies);
    const move = { id: `m${serial}`, type: 'move', bodies: [moved], t: [rng.int(81) - 40, rng.int(81) - 40, 0], r: [0, 0, rng.chance(0.3) ? rng.int(90) : 0], pivot: [0, 0, 0] };
    return [`insert move of ${moved} at ${at}`, [...features.slice(0, at), move, ...features.slice(at)]];
  }
  if (kind === 'insert-cut' || kind === 'insert-box') {
    const at = 1 + rng.int(features.length);
    const [u, v] = partOrigin(rng.int(parts));
    const step = kind === 'insert-cut'
      ? { id: `n${serial}`, type: 'cylinder', operation: 'cut', placement: xy, u: u + 2 + rng.int(36), v: v + 2 + rng.int(36), diameter: 2 + rng.int(6), height: 30 }
      : { id: `n${serial}`, type: 'box', operation: rng.pick(['new', 'join', 'cut']), placement: xy, u: u + rng.int(60) - 10, v: v + rng.int(60) - 10, length: 4 + rng.int(20), width: 4 + rng.int(20), height: 4 + rng.int(12) };
    return [`insert ${step.type} ${step.operation} ${step.id} at ${at}`, [...features.slice(0, at), step, ...features.slice(at)]];
  }
  if (kind === 'delete') return features.length > 2 ? [`delete ${feature.id}`, features.filter((_, i) => i !== index)] : null;
  if (kind === 'suppress') {
    const next = { ...feature };
    if (next.timelineSuppressed) delete next.timelineSuppressed; else next.timelineSuppressed = true;
    return [`${next.timelineSuppressed ? 'suppress' : 'unsuppress'} ${feature.id}`, replace(index, next)];
  }
  if (index + 1 >= features.length) return null;
  return [`move ${feature.id} one later`, [...features.slice(0, index), features[index + 1], feature, ...features.slice(index + 2)]];
}

export function fuzzSteps({ kernel, resolveFeatures, seed = 1, operations = 100, model = { parts: 2, count: 4, late: 2, patternAfter: [0] }, evaluator = null, onStep = null }) {
  const rng = random(seed);
  const own = !evaluator;
  evaluator ??= kernel.createDocumentEvaluator();
  // The document history: Undo and Redo move through it as the editor's do.
  const history = [assemblyModel(model)];
  let cursor = 0;
  const stats = { checked: 0, reused: 0, ran: 0, failures: 0 };
  const active = (features) => features.filter((feature) => !feature.timelineSuppressed);
  // Fresh rebuilds of documents seen before (Undo and Redo come back to them), by their resolved JSON; a few dozen kept.
  const rebuilt = new Map();
  const rebuild = (resolved) => {
    const key = JSON.stringify(resolved);
    if (!rebuilt.has(key)) {
      let value;
      try { value = { mesh: kernel.evaluateDocument(structuredClone(resolved)) }; } catch (error) { value = { error }; }
      rebuilt.set(key, value);
      if (rebuilt.size > 48) rebuilt.delete(rebuilt.keys().next().value);
    }
    const { mesh, error } = rebuilt.get(key);
    if (error) throw error;
    return structuredClone(mesh);
  };
  const evaluate = (features) => {
    let resolved;
    try { resolved = resolveFeatures(active(features)); } catch { return null; } // a document the editor would refuse
    let mine = null, theirs = null, mineError = null, theirsError = null;
    try { mine = evaluator.evaluate(structuredClone(resolved), { timing: true }); } catch (error) { mineError = error; }
    try { theirs = rebuild(resolved); } catch (error) { theirsError = error; }
    const timing = mine?.timing;
    if (mine) delete mine.timing;
    return { mine, theirs, mineError, theirsError, timing };
  };
  const compare = (features, what, operation) => {
    try { return compareOnce(features, what, operation); } catch (error) { error.features ??= features; error.history ??= history.slice(0, cursor + 1); throw error; }
  };
  const compareOnce = (features, what, operation) => {
    const result = evaluate(features);
    if (!result) return null;
    const { mine, theirs, mineError, theirsError, timing } = result;
    const where = `step reuse fuzz: seed ${seed}, operation ${operation} (${what})`;
    if (theirsError || mineError) {
      if (!theirsError) throw new Error(`${where}: the evaluator failed (${mineError.message}), a fresh rebuild did not`);
      if (!mineError) throw new Error(`${where}: a fresh rebuild failed (${theirsError.message}), the evaluator did not`);
      if (mineError.message !== theirsError.message) throw new Error(`${where}: "${mineError.message}" instead of "${theirsError.message}"`);
      stats.failures++;
      stats.checked++;
      return 'failed';
    } else if (!isDeepStrictEqual(mine, theirs)) {
      const ids = (mesh) => mesh.bodies.map((body) => `${body.id}:${body.volume}`).join(' ');
      throw new Error(`${where}: the result differs from a fresh rebuild\n  evaluator: ${ids(mine)}\n  fresh:     ${ids(theirs)}`);
    }
    stats.checked++;
    stats.reused += timing?.reused ?? 0;
    stats.ran += Object.keys(timing?.steps ?? {}).length;
    onStep?.({ operation, what, timing });
    return 'built';
  };
  try {
    compare(history[0], 'the generated document', 0);
    for (let operation = 1; operation <= operations; operation++) {
      if (cursor > 0 && rng.chance(0.1)) { cursor--; compare(history[cursor], 'undo', operation); continue; }
      if (cursor + 1 < history.length && rng.chance(0.3)) { cursor++; compare(history[cursor], 'redo', operation); continue; }
      const change = mutate(rng, history[cursor], operation, model.parts ?? 40);
      if (!change) continue;
      const [what, next] = change;
      // A document that fails is compared, then refused (as the editor refuses such an Apply): it never becomes the current one.
      if (compare(next, what, operation) !== 'built') continue;
      history.splice(cursor + 1, Infinity, next);
      cursor++;
    }
  } finally { if (own) evaluator.dispose(); }
  return stats;
}
