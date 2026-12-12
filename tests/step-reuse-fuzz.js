// A seeded random run for step reuse (docs/STEP_REUSE.md): starting from a generated assembly (tests/assembly-model.js), a sequence
// of random edits, inserted steps, deletions, suppressions, reorders, Undo and Redo, each evaluated incrementally by one evaluator and
// compared with a fresh full rebuild (the whole mesh, or the same error). The inserted steps include cuts that sever a block in two,
// Moves of the pieces (some carried onto another part, into the reach of the Cuts after them), Moves with Create Copy, Bodies
// patterns, Mirrors, Intersects and Extrudes limited to listed bodies (Objects), on the bodies the current document really has,
// Fillets / Chamfers on a block's edges, and Extrudes of a block's top and a sketch profile together (a mixed Extrude) with edits of
// that sketch. A new or resized round is evaluated as the editor does, `edited` (the stricter round checks,
// kernel.js), and compared with a fresh rebuild given the same edited set; later evaluations rebuild it without.
// Used by tests/step-reuse-fuzz.test.js (short) and tests/step-reuse-benchmark.js (FUZZ=<operations>, long).
//
// fuzzSteps({ kernel, resolveFeatures, seed, operations, model, evaluator, onStep }) -> { checked, reused, ran, failures, edited, kinds }
// Throws an Error naming the seed and the operation when a result differs from the fresh rebuild (`error.operation`).
import { isDeepStrictEqual } from 'node:util';
import { assemblyModel, partOrigin } from './assembly-model.js';
import { rectangle } from './sketch-fixtures.js';
import { analyzeSketch } from '../src/sketch-profiles.js';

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
const DIMENSIONS = ['u', 'v', 'length', 'width', 'height', 'diameter', 'distance'];
// The bodies that exist just before `index`: every new-body step's id before it, and the moves' targets. Good enough to name
// plausible bodies (a wrong one is simply a document that fails, compared like any other).
const bodiesBefore = (features, index) => features.slice(0, index).filter((feature) => !feature.timelineSuppressed && feature.operation === 'new').map((feature) => feature.id);
// The part a body belongs to (its block `b<part>`, a piece `b<part>.2`, ...), or null.
const partOf = (id) => { const found = /^b(\d+)(\.|$)/.exec(id); return found ? Number(found[1]) : null; };
// Where in `features` a body of `part` (a piece of its block) surely exists: after the last step that severed it (`sv<n>p<part>`).
const afterSever = (features, part) => { let at = -1; features.forEach((feature, index) => { if (feature.id.endsWith(`p${part}`) && feature.id.startsWith('sv')) at = index; }); return at + 1; };
const KINDS = ['edit', 'edit', 'edit', 'insert-move', 'insert-cut', 'insert-box', 'delete', 'suppress', 'reorder',
  'sever', 'sever', 'move-piece', 'move-piece', 'copy', 'bodies-pattern', 'mirror', 'intersect', 'extrude-objects',
  'round', 'round', 'edit-round', 'edit-round', 'mixed-extrude', 'mixed-extrude'];
const HALF = Math.SQRT1_2;
// One edge of block `part` as a round names it (its ends, middle and the direction into the blend): a vertical corner edge or an
// edge of the top face (away from its holes, boss and pocket).
function blockEdge(rng, part) {
  const [u, v] = partOrigin(part);
  if (rng.chance(0.5)) {
    const [x, y] = [rng.pick([0, 40]), rng.pick([0, 40])];
    return { a: [u + x, v + y, 0], m: [u + x, v + y, 5], b: [u + x, v + y, 10], d: [x ? -HALF : HALF, y ? -HALF : HALF, 0] };
  }
  const y = rng.pick([0, 40]);
  return { a: [u, v + y, 10], m: [u + 20, v + y, 10], b: [u + 40, v + y, 10], d: [0, y ? -HALF : HALF, -HALF] };
}

// One random change of `features` -> [description, next features] (null when nothing applies). `bodies`: the ids the current
// document's result has.
function mutate(rng, features, serial, parts, bodies = []) {
  const kind = rng.pick(KINDS);
  const insert = (at, step, what) => [what, [...features.slice(0, at), step, ...features.slice(at)], kind];
  const later = (from) => from + rng.int(features.length - from + 1);
  if (kind === 'sever') {
    // A slab through a block (and anything on it): the block becomes two pieces, `b<part>` and `b<part>.2`.
    const part = rng.int(parts);
    const [u, v] = partOrigin(part);
    const at = features.findIndex((feature) => feature.id === `b${part}`) + 1 + rng.int(8);
    if (at <= 0) return null;
    const step = { id: `sv${serial}p${part}`, type: 'box', operation: 'cut', placement: { origin: 'XY', offset: -1 }, u: u + 10 + rng.int(20), v: v - 5, length: 1 + rng.int(2), width: 50, height: 30 };
    return insert(Math.min(at, features.length), step, `sever b${part} with ${step.id} at ${at}`);
  }
  if (kind === 'move-piece') {
    const pieces = bodies.filter((id) => partOf(id) !== null && id.includes('.'));
    if (!pieces.length) return null;
    const piece = rng.pick(pieces);
    const part = partOf(piece);
    // Half the time onto another part, where its cuts (and the late cuts on its block) reach the piece.
    const onto = rng.chance(0.5) ? partOrigin(rng.int(parts)) : null;
    const [u, v] = partOrigin(part);
    const t = onto ? [onto[0] - u + rng.int(11) - 5, onto[1] - v + rng.int(11) - 5, 0] : [rng.int(41) - 20, rng.int(41) - 20, 0];
    const move = { id: `m${serial}`, type: 'move', bodies: [piece], t, r: [0, 0, 0], pivot: [0, 0, 0] };
    return insert(later(afterSever(features, part)), move, `move piece ${piece} by ${t}${onto ? ' onto another part' : ''}`);
  }
  // A mixed Extrude (extrude.js isMixedExtrude): the block's top and a rectangle of a new sketch on XY across its right wall, in one
  // step (`g<n>` the sketch, `y<n>` the step); and an edit of such a sketch (its rectangle moved and resized, the profile key kept).
  const mixedSketches = kind === 'mixed-extrude' ? features.filter((feature) => feature.type === 'sketch' && /^g\d+$/.test(feature.id)) : [];
  if (mixedSketches.length && rng.chance(0.5)) {
    const sketch = rng.pick(mixedSketches);
    const { u, v } = sketch.points.find((point) => point.id === 'p1');
    const next = rectangle(4 + rng.int(12), 4 + rng.int(12), { id: sketch.id, u: u + rng.int(9) - 4, v: v + rng.int(9) - 4 });
    return [`edit sketch ${sketch.id}`, features.map((item) => (item === sketch ? next : item)), 'edit-mixed-sketch'];
  }
  if (kind === 'mixed-extrude') {
    const blocks = bodies.filter((id) => partOf(id) !== null && !id.includes('.'));
    if (!blocks.length) return null;
    const body = rng.pick(blocks);
    const part = partOf(body);
    const [u, v] = partOrigin(part);
    const at = later(features.findIndex((feature) => feature.id === `b${part}`) + 1);
    const sketch = rectangle(10, 10, { id: `g${serial}`, u: u + 34, v: v + 14 });
    const distance = rng.chance(0.5) ? 3 + rng.int(5) : -(2 + rng.int(5));
    const step = { id: `y${serial}`, type: 'extrude', body, plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [u + 20, v + 20, 10], sketch: sketch.id,
      profiles: analyzeSketch(sketch).profiles.map((profile) => profile.key), distance, operation: distance > 0 ? 'join' : 'cut', targets: [body] };
    return [`mixed extrude ${step.operation} ${step.id} of ${body}'s top and sketch ${sketch.id} at ${at}`, [...features.slice(0, at), sketch, step, ...features.slice(at)], kind];
  }
  if (kind === 'copy' || kind === 'bodies-pattern' || kind === 'mirror' || kind === 'extrude-objects') {
    const blocks = bodies.filter((id) => partOf(id) !== null);
    if (!blocks.length) return null;
    const body = rng.pick(blocks);
    const part = partOf(body);
    const [u, v] = partOrigin(part);
    const at = later(body.includes('.') ? afterSever(features, part) : features.findIndex((feature) => feature.id === `b${part}`) + 1);
    if (kind === 'copy') {
      const move = { id: `m${serial}`, type: 'move', bodies: [body], t: [rng.int(81) - 40, rng.int(81) - 40, rng.chance(0.5) ? 20 : 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
      return insert(at, move, `copy ${body} at ${at}`);
    }
    if (kind === 'bodies-pattern') {
      const pattern = { id: `q${serial}`, type: 'pattern', kind: 'circular', objectType: 'bodies', objects: [body], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [u + 20 + rng.int(60) - 30, v - 60 - rng.int(40), 0] }, count: 2 + rng.int(3), angle: 360 };
      return insert(at, pattern, `bodies pattern of ${body} at ${at}`);
    }
    if (kind === 'mirror') {
      const mirror = { id: `r${serial}`, type: 'mirror', objectType: 'bodies', objects: [body], plane: { kind: 'plane', ref: { origin: rng.pick(['YZ', 'XZ']) } }, operation: 'new' };
      return insert(at, mirror, `mirror of ${body} at ${at}`);
    }
    // The top of the block pushed up (Join) or into it (Cut), taking only the listed bodies.
    const listed = rng.chance(0.5) ? [body] : [body, rng.pick(blocks)];
    const extrude = { id: `e${serial}`, type: 'extrude', body, plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [u + 20, v + 20, 10], distance: rng.chance(0.5) ? 3 + rng.int(5) : -(2 + rng.int(5)), operation: 'join', targets: [...new Set(listed)] };
    if (extrude.distance < 0) extrude.operation = 'cut';
    return insert(at, extrude, `extrude ${extrude.operation} of ${body} (Objects ${extrude.targets}) at ${at}`);
  }
  if (kind === 'round') {
    // A new round is edited (editor.js): it gets the stricter checks.
    const blocks = bodies.filter((id) => partOf(id) !== null);
    if (!blocks.length) return null;
    const body = rng.pick(blocks);
    const part = partOf(body);
    const edges = [blockEdge(rng, part)];
    if (rng.chance(0.3)) edges.push(blockEdge(rng, part));
    const round = rng.chance(0.6) ? { kind: 'fillet', size: 1 + rng.int(3) } : { kind: 'chamfer', size: 1 + rng.int(2) };
    const step = { id: `f${serial}`, type: 'round', body, edges, ...round };
    const at = later(body.includes('.') ? afterSever(features, part) : features.findIndex((feature) => feature.id === `b${part}`) + 1);
    return [...insert(at, step, `${round.kind} ${step.id} of ${body} (${edges.length} edges, size ${round.size}) at ${at}`), [step.id]];
  }
  if (kind === 'edit-round') {
    const rounds = features.filter((feature) => feature.type === 'round');
    if (!rounds.length) return null;
    const round = rng.pick(rounds);
    const size = round.kind === 'fillet' ? 0.5 + rng.int(8) / 2 : 0.5 + rng.int(5) / 2;
    return [`resize ${round.id} ${round.size} -> ${size}`, features.map((item) => (item === round ? { ...round, size } : item)), kind, [round.id]];
  }
  if (kind === 'intersect') {
    const part = rng.int(parts);
    const [u, v] = partOrigin(part);
    const step = { id: `i${serial}`, type: 'cylinder', operation: 'intersect', placement: xy, u: u + 20 + rng.int(11) - 5, v: v + 20 + rng.int(11) - 5, diameter: 20 + rng.int(40), height: 30 };
    return insert(later(1), step, `intersect ${step.id} near part ${part}`);
  }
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
  const bodies = [[]]; // the body ids of each document's result
  let cursor = 0;
  const stats = { checked: 0, reused: 0, ran: 0, failures: 0, edited: 0, kinds: {} };
  const active = (features) => features.filter((feature) => !feature.timelineSuppressed);
  // Fresh rebuilds of documents seen before (Undo and Redo come back to them), by their resolved JSON; a few dozen kept. With rounds
  // being edited (`options.edited`), a fresh evaluator's cold replay with the same options.
  const rebuilt = new Map();
  const rebuild = (resolved, options) => {
    const key = JSON.stringify([resolved, options]);
    if (!rebuilt.has(key)) {
      let value;
      const cold = options ? kernel.createDocumentEvaluator({ stepReuse: false }) : null;
      try { value = { mesh: cold ? cold.evaluate(structuredClone(resolved), options) : kernel.evaluateDocument(structuredClone(resolved)) }; } catch (error) { value = { error }; } finally { cold?.dispose(); }
      if (value.mesh) delete value.mesh.patternBooleans; // a preview's report of its own patterns: none for steps it resumed past
      rebuilt.set(key, value);
      if (rebuilt.size > 48) rebuilt.delete(rebuilt.keys().next().value);
    }
    const { mesh, error } = rebuilt.get(key);
    if (error) throw error;
    return structuredClone(mesh);
  };
  const evaluate = (features, options) => {
    let resolved;
    try { resolved = resolveFeatures(active(features)); } catch { return null; } // a document the editor would refuse
    let mine = null, theirs = null, mineError = null, theirsError = null;
    try { mine = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true }); } catch (error) { mineError = error; }
    try { theirs = rebuild(resolved, options); } catch (error) { theirsError = error; }
    const timing = mine?.timing;
    if (mine) { delete mine.timing; delete mine.patternBooleans; }
    return { mine, theirs, mineError, theirsError, timing };
  };
  const compare = (features, what, operation, options = null) => {
    try { return compareOnce(features, what, operation, options); } catch (error) { error.features ??= features; error.history ??= history.slice(0, cursor + 1); error.operation ??= operation; throw error; }
  };
  const compareOnce = (features, what, operation, options) => {
    const result = evaluate(features, options);
    if (!result) return null;
    const { mine, theirs, mineError, theirsError, timing } = result;
    const where = `step reuse fuzz: seed ${seed}, operation ${operation} (${what})`;
    if (theirsError || mineError) {
      if (!theirsError) throw new Error(`${where}: the evaluator failed (${mineError.message}), a fresh rebuild did not`);
      if (!mineError) throw new Error(`${where}: a fresh rebuild failed (${theirsError.message}), the evaluator did not`);
      if (mineError.message !== theirsError.message) throw new Error(`${where}: "${mineError.message}" instead of "${theirsError.message}"`);
      stats.failures++;
      stats.checked++;
      return { state: 'failed' };
    } else if (!isDeepStrictEqual(mine, theirs)) {
      const ids = (mesh) => mesh.bodies.map((body) => `${body.id}:${body.volume}`).join(' ');
      throw new Error(`${where}: the result differs from a fresh rebuild\n  evaluator: ${ids(mine)}\n  fresh:     ${ids(theirs)}`);
    }
    stats.checked++;
    if (options) stats.edited++;
    stats.reused += timing?.reused ?? 0;
    stats.ran += Object.keys(timing?.steps ?? {}).length;
    onStep?.({ operation, what, timing });
    return { state: 'built', bodies: mine.bodies.map((body) => body.id) };
  };
  try {
    bodies[0] = compare(history[0], 'the generated document', 0)?.bodies ?? [];
    for (let operation = 1; operation <= operations; operation++) {
      if (cursor > 0 && rng.chance(0.1)) { cursor--; compare(history[cursor], 'undo', operation); continue; }
      if (cursor + 1 < history.length && rng.chance(0.3)) { cursor++; compare(history[cursor], 'redo', operation); continue; }
      const change = mutate(rng, history[cursor], operation, model.parts ?? 40, bodies[cursor]);
      if (!change) continue;
      const [what, next] = change;
      const kind = change[2] ?? what.split(' ')[0];
      // A new or resized round: previewed or applied as the editor does, with its stricter checks.
      const options = change[3] ? { edited: change[3], ...(rng.chance(0.5) ? { preview: true } : { accepted: true }) } : null;
      // A document that fails is compared, then refused (as the editor refuses such an Apply): it never becomes the current one.
      const result = compare(next, options ? `${what} (edited${options.preview ? ', preview' : ''})` : what, operation, options);
      stats.kinds[kind] = (stats.kinds[kind] ?? 0) + 1;
      if (result?.state !== 'built') continue;
      history.splice(cursor + 1, Infinity, next);
      bodies.splice(cursor + 1, Infinity, result.bodies);
      cursor++;
    }
  } finally { if (own) evaluator.dispose(); }
  return stats;
}
