// Step reuse: re-run only the steps whose inputs changed (kernel.js createDocumentEvaluator).
//
// Checkpoints (kernel.js, Checkpoints) are prefixes: a change to step 5 of 300 replays steps 5 to 300 although most of them work on
// other bodies. Here every step a replay runs is recorded with what it read and what it made, and a later replay that reaches the
// same step with the same inputs takes the recorded result instead of running OCCT. The result is exactly what running the step
// gives, because a step is a deterministic function of what it reads; the whole difficulty is knowing what it reads. That is
// declared per kind of step (stepReach below), audited against the kernel code, and checked again on every recording.
//
// What a step can read:
// - its own resolved feature: its key (kernel.js stepKey).
// - bodies. Each body record is immutable once made (a step that changes a body makes a new record), so a body's state is named
//   by a token: the same token, the same exact shape and record. A step reads a body fully when the body is named in its feature
//   (any string of the feature that is a body id), when the step reads every body ('all'), or, for a 'box' step, when the step's
//   exact Boolean actually reached it. A 'box' step (a Cut, Join or Intersect tool, a Features pattern of them, a Hole) tests every
//   other body by its reach box first (kernel.js reachBox / apart) and leaves a body whose box is apart from the tool's as it is,
//   unread; so such a body may change freely as long as its new box is still apart from every box it was tested against.
// - the body list's skeleton: ids, kinds, lineage and pattern layouts of every body, in order (id allocation, Boolean targets
//   found by lineage, the layouts every new body inherits).
// - history: the resolved features before the step that its feature names (and what those name, transitively), or all of them;
//   a pattern also reads every Move before it (a Move carries the tools it repeats).
// - reports: the re-projected sketches its feature names, the pattern records (kernel.js stepFacts) of the steps it repeats.
// - timeline order: a Shell and a face Extrude name faces after the step that made a face first in the timeline (topology-names.js
//   stableRoot, timelineRank(history)), so they read the order of the steps whose ids appear in the face names of the bodies they
//   read, whether or not their feature names those steps.
// Anything not declared reads everything (scope 'all'): it is reused only when every input is the same.
//
// A recording is refused (the step simply runs every time) when the step broke its declaration: a body it neither named nor reached
// came back changed, or a step that may not write reports wrote one. Never a guess: a case that cannot be shown independent replays.
//
// Tokens are made from the recording's key (a step run again with the same inputs gives its outputs the same tokens), so a cheap step
// that was not kept still lets the steps after it be reused. Memory: every kept result is a set of shape handles on shared OCCT
// geometry, counted by the evaluator's estimate and evicted with its checkpoints (kernel.js evict); see docs/STEP_REUSE.md.
import { isProfileExtrude } from './sketch-extrude.js';
import { isExtrude } from './extrude.js';
import { isForm } from './form-features.js';
import { isPipe } from './pipe.js';
import { isHole } from './hole.js';
import { isPattern } from './pattern.js';
import { isCombine } from './combine.js';
import { isRound } from './round.js';
import { isShell } from './shell.js';
import { isThread } from './thread.js';

// ---- Tokens ------------------------------------------------------------------------------------------------------------------------
// The state of a body record (or of a pattern record, kernel.js stepFacts). A record that has none yet (the first replay, a checkpoint
// read from the geometry cache) gets a new one, which no recording holds.
const bodyTokens = new WeakMap();
const factTokens = new WeakMap();
let serial = 0;
const fresh = () => `n${++serial}`;
export function tokenOf(body) {
  let token = bodyTokens.get(body);
  if (token === undefined) { token = fresh(); bodyTokens.set(body, token); }
  return token;
}
// A copy of a record that is the same state (a checkpoint's new handles on the same shapes) keeps its token.
export function carryToken(from, to) {
  const token = bodyTokens.get(from);
  if (token !== undefined) bodyTokens.set(to, token);
  return to;
}
export function factTokenOf(fact) {
  let token = factTokens.get(fact);
  if (token === undefined) { token = fresh(); factTokens.set(fact, token); }
  return token;
}
export function carryFactToken(from, to) {
  const token = factTokens.get(from);
  if (token !== undefined) factTokens.set(to, token);
  return to;
}

// ---- What a step reads ---------------------------------------------------------------------------------------------------------------
const PRIMITIVES = new Set(['box', 'cylinder', 'sphere', 'torus', 'coil']);
// Does any `extent` in the feature run to All (it reads the far side of every body)?
function runsToAll(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(runsToAll);
  for (const [key, item] of Object.entries(value)) {
    if (key === 'extent' && (item === 'all' || item?.type === 'all')) return true;
    if (runsToAll(item)) return true;
  }
  return false;
}
// The declared reach of one step (audited against the kernel code; see the header):
//   scope: 'box' (named bodies, and the bodies its Booleans reach), 'ids' (named bodies only) or 'all' (every body and report);
//   history: 'ids' (the features it names) or 'all'; moves: also every Move before it; facts: the pattern records of the steps it
//   repeats; decorate: 'pattern' when the bodies it leaves alone come back as new records (kernel.js patternKept); order: the
//   timeline order of the steps named in the face names of the bodies it reads (orderSig).
export function stepReach(feature) {
  const all = { scope: 'all', history: 'all', moves: false, facts: true, decorate: null };
  if (!feature || typeof feature !== 'object') return all;
  const named = (scope, extra = {}) => ({ scope, history: 'ids', moves: false, facts: false, decorate: null, ...extra });
  if (PRIMITIVES.has(feature.type)) return named(feature.operation === 'new' ? 'ids' : 'box');
  // A face Extrude names its sides after the earliest step among the names of the faces beside them: it also reads their order.
  if (isExtrude(feature)) return runsToAll(feature) ? all : named('box', { order: true });
  if (isProfileExtrude(feature) || isForm(feature) || isPipe(feature)) return runsToAll(feature) ? all : named('box');
  // A Hole Through All measures every body; a tapped hole looks for its bore wall in every body.
  if (isHole(feature)) return feature.extent === 'all' || feature.tap === 'tapped' || runsToAll(feature) ? all : named('box');
  if (isPattern(feature) && (feature.objectType === 'features' || feature.objectType === 'bodies')) return named('box', { moves: true, facts: feature.objectType === 'features', decorate: 'pattern' });
  // A Shell names its faces after the earliest step among a face's names (topology-names.js stableRoot): it also reads their order.
  if (isShell(feature)) return named('ids', { order: true });
  if (isRound(feature) || isCombine(feature) || isThread(feature) || feature.type === 'move') return named('ids');
  return all;
}

// Every string in a feature (its ids of bodies and features among them), kept per feature object.
const stringCache = new WeakMap();
function stringsOf(feature) {
  if (!feature || typeof feature !== 'object') return new Set();
  let found = stringCache.get(feature);
  if (found) return found;
  found = new Set();
  const walk = (value) => {
    if (typeof value === 'string') found.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') for (const item of Object.values(value)) walk(item);
  };
  walk(feature);
  stringCache.set(feature, found);
  return found;
}

// ---- Plain structural equality (records, not shapes) ---------------------------------------------------------------------------
function equalData(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || !a || !b || typeof a !== 'object') return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((item, index) => equalData(item, b[index]));
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equalData(a[key], b[key]));
}

// ---- The memo --------------------------------------------------------------------------------------------------------------------------
const STEP_COUNT = 8192;
// Interned keys kept before everything is dropped and interning starts again (numbers are never reused, so no token can repeat).
const INTERNED = 200000;
let evaluators = 0;

// `access`: what the kernel lends (kernel.js stepReuseAccess). `limits`: { stepCount, bytesOf(body) } (the evaluator's estimate of
// what one body retains, kernel.js retainedParts; without it recordings count as nothing), `internedKeys` (tests: the bound on
// interned keys).
export function createStepReuse(access, limits = {}) {
  const prefix = `e${++evaluators}.`;
  const countLimit = limits.stepCount ?? STEP_COUNT;
  const internedLimit = limits.internedKeys ?? INTERNED;
  const bytesOf = limits.bytesOf ?? (() => 0);
  // The estimated bytes every recording holds (each counted on its own: an over-estimate where two share a shape).
  let bytes = 0;
  // Recordings by base key (everything but the bodies read and the reach tests); a few may share one base key.
  const memo = new Map();
  let size = 0;
  // Interned strings -> small numbers, so keys stay short: step keys, skeletons, recording keys (which name the tokens they give).
  const interned = new Map();
  let internSerial = 0;
  const intern = (text) => { let id = interned.get(text); if (id === undefined) { id = ++internSerial; interned.set(text, id); } return id; };
  let stamp = 0;
  let origin = 'model';
  let sessionId = null;
  // peak: the most bytes recordings held after a step, before the trim (bound); over: the most they were above what the checkpoints
  // left them then (at most the step just recorded); held: the most bytes of checkpoints beside them; largest: the largest recording.
  const stats = { reused: 0, recorded: 0, refused: 0, peak: 0, over: 0, held: 0, largest: 0 };
  // Per evaluation: step keys of history items (by object), skeleton strings of bodies (by object).
  let historyKeys = new WeakMap();
  const skeletonOf = new WeakMap();
  const layoutIds = new WeakMap();
  const sigOf = new WeakMap();
  const sig = (value) => {
    if (!value || typeof value !== 'object') return JSON.stringify(value ?? null);
    let text = sigOf.get(value);
    if (text === undefined) { text = `${intern(JSON.stringify(value))}`; sigOf.set(value, text); }
    return text;
  };
  const layoutId = (layout) => { let id = layoutIds.get(layout); if (id === undefined) { id = sig(layout); layoutIds.set(layout, id); } return id; };
  const skeleton = (body) => {
    let text = skeletonOf.get(body);
    if (text === undefined) {
      text = [body.id, body.kind ?? '', body.shape ? 1 : 0, (body.lineage ?? []).join('\u0003'), (body.patterns ?? []).map(layoutId).join(',')].join('\u0001');
      skeletonOf.set(body, text);
    }
    return text;
  };
  const historyKey = (item) => {
    let key = historyKeys.get(item);
    if (key === undefined) { key = intern(access.stepKey(item)); historyKeys.set(item, key); }
    return key;
  };

  // The history a step reads: the features its feature names and, transitively, what those name; or every feature.
  function historySig(feature, reach, history) {
    if (reach.history === 'all') return `A${history.map(historyKey).join(',')}`;
    const byId = new Map(history.map((item) => [item.id, item]));
    const seen = new Set();
    const queue = [...stringsOf(feature)];
    while (queue.length) {
      const id = queue.pop();
      if (seen.has(id) || !byId.has(id)) continue;
      seen.add(id);
      queue.push(...stringsOf(byId.get(id)));
    }
    const named = [...seen].sort().map((id) => `${id}=${historyKey(byId.get(id))}`).join(',');
    const moves = reach.moves ? history.filter((item) => item?.type === 'move').map(historyKey).join(',') : '';
    return `I${named}|M${moves}`;
  }
  // The reports a step reads: re-projected sketches it names (all for 'all'), pattern records of what it repeats (all for 'all').
  function reportSig(feature, reach) {
    const projected = access.projected();
    const names = stringsOf(feature);
    const sketches = [...projected.keys()].filter((id) => reach.scope === 'all' || names.has(id)).sort().map((id) => `${id}=${sig(projected.get(id))}`).join(',');
    let facts = '';
    if (reach.facts) {
      const objects = new Set(reach.scope === 'all' ? [] : feature.objects ?? []);
      facts = [...access.facts()].sort((a, b) => a[0] - b[0]).filter(([, fact]) => reach.scope === 'all' || objects.has(fact.id) || fact.move).map(([, fact]) => `${fact.id}:${factTokenOf(fact)}`).join(',');
    }
    return `P${sketches}|F${facts}|B${access.booleans() ?? ''}`;
  }

  // The timeline order a step reads (reach.order): the ids of the steps before it that appear in the face names of the bodies it
  // reads, in timeline order. Every part of a name between `:`, `#` and `&` is taken as a possible id, which covers every step a
  // name's root can come from (more ids than are needed only make the key stricter).
  const nameParts = new WeakMap();
  const partsOf = (body) => {
    let parts = nameParts.get(body);
    if (!parts) {
      parts = new Set();
      for (const set of body?.names?.faces ?? []) for (const name of set ?? []) for (const part of name.split(/[:#&]/)) parts.add(part);
      nameParts.set(body, parts);
    }
    return parts;
  };
  function orderSig(reach, bodies, declared, history) {
    if (!reach.order) return '';
    const parts = declared.map((at) => partsOf(bodies[at]));
    return history.filter((item) => typeof item?.id === 'string' && parts.some((set) => set.has(item.id))).map((item) => item.id).join(',');
  }
  // The base key of step `index`, and the positions of the bodies it reads whatever happens (named, or every body).
  function baseOf(features, index, bodies, history, key, reach) {
    const feature = features[index];
    const names = stringsOf(feature);
    const declared = reach.scope === 'all' ? bodies.map((_, at) => at) : bodies.flatMap((body, at) => (names.has(body.id) ? [at] : []));
    const wants = { fact: access.wantsFact(feature), move: access.wantsMove(feature) };
    const shell = intern(bodies.map(skeleton).join('\u0002'));
    const base = [intern(key), shell, intern(historySig(feature, reach, history)), intern(reportSig(feature, reach)), `${wants.fact ? 1 : 0}${wants.move ? 1 : 0}`, intern(orderSig(reach, bodies, declared, history))].join('|');
    return { base, declared, wants, shell };
  }
  // A body a pattern left alone is a function of that body, the pattern's layout and the layouts of every input body (kernel.js
  // patternKept), all of which the token names: it keeps its token whatever else the pattern did.
  const decoratedToken = (body, layout, shell) => `${prefix}d${intern(`${tokenOf(body)}~${sig(layout)}~${shell}`)}`;

  // ---- Reuse ----
  function matches(entry, bodies, historyIds) {
    for (const [at, token] of entry.read) if (tokenOf(bodies[at]) !== token) return false;
    for (const [at, { token, tests }] of entry.far) {
      if (!tests.length || tokenOf(bodies[at]) === token) continue;
      const shape = bodies[at].shape;
      if (!shape) return false;
      const box = access.reachBox(shape);
      if (!box || !tests.every((other) => access.apart(other, box))) return false;
    }
    for (const id of entry.madeIds) if (historyIds.has(id)) return false;
    return true;
  }
  function reuse(entry, index, bodies) {
    const out = [];
    const made = [];
    const kept = new Set();
    try {
      for (const slot of entry.slots) {
        if (slot.made) {
          const body = { ...slot.made, shape: access.clone(slot.made.shape), display: slot.made.display };
          made.push(body);
          bodyTokens.set(body, slot.token);
          out.push(body);
        } else if (slot.decorated) {
          // A body the pattern left alone: made again exactly as the pattern makes it (a new handle on its shape, its layout).
          const body = access.patternKept(bodies[slot.at], entry.layout, bodies);
          made.push(body);
          bodyTokens.set(body, decoratedToken(bodies[slot.at], entry.layout, entry.shell));
          out.push(body);
        } else { out.push(bodies[slot.at]); kept.add(slot.at); }
      }
    } catch (error) { access.free(made.map((body) => body.shape).filter(Boolean)); throw error; }
    // What the step would have consumed: the shapes of the bodies it did not hand back.
    access.free(bodies.filter((body, at) => !kept.has(at) && body.shape).map((body) => body.shape));
    if (entry.fact) access.setFact(index, carryFactToken(entry.fact, access.copyFact(entry.fact)));
    if (entry.moveFact) access.setFact(index, carryFactToken(entry.moveFact, { ...entry.moveFact }));
    for (const [map, key, value] of entry.writes) access.reports()[map].set(key, value);
    for (const [key, value] of entry.log) access.log().set(key, value);
    entry.used = stamp;
    if (origin === 'model') entry.origin = 'model';
    stats.reused++;
    return out;
  }

  // ---- Recording ----
  // Watches a 'box' step's reach tests (kernel.js reachBox, apart and the pattern coincidence test) on its input bodies.
  // Several inputs may share one object the watcher goes by: the pieces of a split body share their parent's reach box array
  // (kernel.js cut), and bodies may hold handles on one shape. So every map here goes to ALL the positions that share the key, and a
  // test is counted for each of them. Any input whose box was taken but never tested apart is read.
  function watcher(bodies, held) {
    const add = (map, key, at) => { const list = map.get(key); if (!list) map.set(key, [at]); else if (!list.includes(at)) list.push(at); };
    const owners = new Map(); // input shape object -> positions
    const byHash = new Map(); // shape hash -> positions
    bodies.forEach((body, at) => {
      if (!body.shape) return;
      add(owners, body.shape, at);
      let hash;
      try { hash = body.shape.hashCode; } catch { return; }
      add(byHash, hash, at);
    });
    const boxOwners = new Map(); // reach box (corners array) -> positions
    const boxed = new Set(); // positions whose box was taken
    const near = new Set();
    const tests = new Map(); // position -> boxes it was found apart from
    // The inputs a shape is (the same object, or a new handle on the same shape: a pattern's working copy), once per shape.
    const known = new Map();
    const none = [];
    const ownersOf = (shape) => {
      if (!shape) return none;
      if (known.has(shape)) return known.get(shape);
      const found = [...(owners.get(shape) ?? none)];
      try {
        const hash = shape.hashCode;
        for (const at of byHash.get(hash) ?? none) if (!found.includes(at) && held[at] && shape.isSame(held[at])) found.push(at);
      } catch { /* not a live shape: no input */ }
      known.set(shape, found);
      return found;
    };
    return {
      near, tests,
      box(shape, corners) {
        for (const at of ownersOf(shape)) {
          boxed.add(at);
          if (!corners) near.add(at); else add(boxOwners, corners, at);
        }
      },
      apart(a, b, result) {
        const atA = (a && boxOwners.get(a)) || none, atB = (b && boxOwners.get(b)) || none;
        // Two inputs tested against each other: both read.
        if (atA.length && atB.length) { atA.forEach((at) => near.add(at)); atB.forEach((at) => near.add(at)); return; }
        for (const [list, other] of [[atA, b], [atB, a]]) {
          for (const at of list) {
            if (!result || !other) near.add(at);
            else { if (!tests.has(at)) tests.set(at, []); tests.get(at).push(other); }
          }
        }
      },
      // After the step: an input whose box was taken but that no apart test covered counts as read.
      settle() { for (const at of boxed) if (!tests.has(at)) near.add(at); },
    };
  }

  function record({ features, index, bodies, reach, base, declared, wants, shell, run }) {
    const feature = features[index];
    const decorating = reach.decorate === 'pattern';
    // New handles on the inputs' shapes while the step runs: the watcher and the decoration check compare with them after the step
    // has consumed its inputs.
    const held = reach.scope === 'box' || decorating ? bodies.map((body) => { try { return body.shape?.clone() ?? null; } catch { return null; } }) : [];
    const before = { projected: new Map(access.reports().projected), boundary: new Map(access.reports().boundary), joints: new Map(access.reports().joints), log: new Map(access.log()) };
    const watch = reach.scope === 'box' ? watcher(bodies, held) : null;
    const started = access.now();
    let next;
    try {
      access.watch(watch);
      try { next = run(); } finally { access.watch(null); }
      watch?.settle();
      const ms = access.now() - started;
      let entry;
      // The recording is only ever refused, never wrong: anything unexpected in it leaves the step to run every time.
      try { entry = analyse(); } catch { stats.refused++; entry = null; }
      return { next, entry };
      function analyse() {
        const refuse = () => { stats.refused++; return null; };
        // Positions are told apart by record and by id: inputs that share either are not recorded.
        if (new Set(bodies).size !== bodies.length || new Set(bodies.map((body) => body.id)).size !== bodies.length) return refuse();
        // Report writes: only a step that reads everything may write one (and then it is replayed with the result).
        const writes = [];
        for (const map of ['projected', 'boundary', 'joints']) {
          const now = access.reports()[map];
          for (const [name, value] of now) if (before[map].get(name) !== value) writes.push([map, name, value]);
          if ([...before[map].keys()].some((name) => !now.has(name))) return refuse();
        }
        if (writes.length && reach.scope !== 'all') return refuse();
        const log = [...access.log()].filter(([name, value]) => before.log.get(name) !== value);
        // Where each output came from: an input handed back as it is, an input the pattern left alone (decorated), or made.
        const position = new Map(bodies.map((body, at) => [body, at]));
        const byId = new Map(bodies.map((body, at) => [body.id, at]));
        let layout = null;
        if (decorating) layout = next.flatMap((body) => body.patterns ?? []).find((item) => item.id === feature.id) ?? null;
        const slots = [];
        const seen = new Set();
        for (const body of next) {
          if (position.has(body)) { const at = position.get(body); if (seen.has(at)) return refuse(); seen.add(at); slots.push({ at }); continue; }
          const at = byId.get(body.id);
          if (decorating && layout && at !== undefined && !seen.has(at) && keptByPattern(body, at, layout)) { seen.add(at); slots.push({ at, decorated: true }); continue; }
          slots.push({ body });
        }
        // What the step read: what it names (or everything), what its Booleans reached, every input it did not hand back, and any
        // input whose id a made body's lineage holds (its threads or its Boolean scope may have been read through it).
        const read = new Set(declared);
        watch?.near.forEach((at) => read.add(at));
        const lineage = new Set(slots.filter((slot) => slot.body).flatMap((slot) => slot.body.lineage ?? []));
        bodies.forEach((body, at) => { if (lineage.has(body.id)) read.add(at); });
        for (let at = 0; at < bodies.length; at++) {
          if (seen.has(at)) continue;
          // An input the step consumed must be one it read; anything else means the declaration missed a way the step reads.
          if (!read.has(at)) return refuse();
        }
        const far = new Map();
        for (let at = 0; at < bodies.length; at++) {
          if (read.has(at)) continue;
          far.set(at, { token: tokenOf(bodies[at]), tests: (watch?.tests.get(at) ?? []).filter((box, i, list) => list.indexOf(box) === i).map((box) => box.map((corner) => [...corner])) });
        }
        const readTokens = [...read].sort((a, b) => a - b).map((at) => [at, tokenOf(bodies[at])]);
        const tokens = `${prefix}${intern(`${base}#${readTokens.map(([at, token]) => `${at}=${token}`).join(',')}`)}`;
        // The outputs' tokens follow from the recording's key: the same inputs give the same tokens, kept or not.
        const madeIds = new Set();
        const inputIds = new Set(bodies.map((body) => body.id));
        slots.forEach((slot, j) => {
          if (slot.body) { bodyTokens.set(slot.body, `${tokens}#${j}`); if (!inputIds.has(slot.body.id)) madeIds.add(slot.body.id); }
          else if (slot.decorated) bodyTokens.set(next[j], decoratedToken(bodies[slot.at], layout, shell));
        });
        const fact = wants.fact ? access.facts().get(index) : null;
        if (wants.fact && (fact?.id !== feature.id || (!fact.record && !fact.failed))) return refuse();
        if (fact) factTokens.set(fact, `${tokens}:f`);
        const moveFact = wants.move ? access.facts().get(index) ?? null : null;
        if (moveFact) factTokens.set(moveFact, `${tokens}:m`);
        return { slots, read: readTokens, far, madeIds, tokens, layout, shell, writes, log, fact, moveFact, ms };
      }
    } finally { access.free(held.filter(Boolean)); }

    // Is `body` exactly what the pattern makes of input `at` when it leaves it alone (kernel.js patternKept)?
    function keptByPattern(body, at, layout) {
      if (!held[at]) return false;
      const stand = { ...bodies[at], shape: held[at] };
      let made;
      try { made = access.patternKept(stand, layout, bodies.map((item, i) => (i === at ? stand : item))); } catch { return false; }
      try {
        const keys = new Set([...Object.keys(made), ...Object.keys(body)]);
        for (const name of keys) {
          if (name === 'shape') { if (!body.shape || !body.shape.isSame(made.shape)) return false; continue; }
          if (name === 'display') { if (body.display !== made.display) return false; continue; }
          if (!equalData(body[name], made[name])) return false;
        }
        return true;
      } catch { return false; } finally { try { made.shape?.delete(); } catch { /* freed */ } }
    }
  }

  // Keep a recording: its made bodies as new handles the memo owns (sharing display records), its pattern records as copies.
  function keep(base, result) {
    const { slots } = result;
    const entry = {
      ...result,
      slots: slots.map((slot) => {
        if (!slot.body) return slot.decorated ? { at: slot.at, decorated: true } : { at: slot.at };
        const display = slot.body.display ??= {};
        return { made: { ...slot.body, shape: access.clone(slot.body.shape), display }, token: bodyTokens.get(slot.body) };
      }),
      fact: result.fact ? carryFactToken(result.fact, access.copyFact(result.fact)) : null,
      moveFact: result.moveFact ? carryFactToken(result.moveFact, { ...result.moveFact }) : null,
      used: stamp, origin, base, session: origin === 'preview' ? sessionId : null,
    };
    entry.bytes = entry.slots.reduce((sum, slot) => sum + (slot.made ? bytesOf(slot.made) : 0), 0);
    bytes += entry.bytes;
    if (entry.bytes > stats.largest) stats.largest = entry.bytes;
    const list = memo.get(base) ?? [];
    // A recording of the same inputs replaces an older one.
    const twin = list.findIndex((other) => other.tokens === entry.tokens);
    if (twin >= 0) { release(list[twin]); list.splice(twin, 1); size--; }
    list.push(entry);
    memo.set(base, list);
    size++;
    stats.recorded++;
  }
  function release(entry) {
    bytes -= entry.bytes ?? 0;
    access.free(entry.slots.flatMap((slot) => (slot.made?.shape ? [slot.made.shape] : [])));
    if (entry.fact) access.releaseFact(entry.fact);
  }
  function drop(entries) {
    const gone = new Set(entries);
    for (const [base, list] of memo) {
      const rest = list.filter((entry) => !gone.has(entry));
      if (rest.length !== list.length) { list.filter((entry) => gone.has(entry)).forEach(release); size -= list.length - rest.length; }
      if (rest.length) memo.set(base, rest); else memo.delete(base);
    }
  }
  const all = () => [...memo.values()].flat();
  // Least recently used first; of one evaluation's recordings, the cheapest to run again.
  const oldestFirst = (entries) => entries.sort((a, b) => a.used - b.used || a.ms - b.ms);

  return {
    // An evaluation starts: `preview` recordings are dropped at the end of the next evaluation that does not use them.
    begin({ preview = false, session = null } = {}) {
      stamp++;
      origin = preview ? 'preview' : 'model';
      sessionId = session;
      historyKeys = new WeakMap();
    },
    end() {
      drop(all().filter((entry) => entry.origin === 'preview' && entry.used !== stamp));
      if (size > countLimit) drop(oldestFirst(all()).slice(0, size - countLimit));
      // Base keys are made of interned numbers, so interned keys live as long as the recordings; past the bound both start again.
      if (interned.size > internedLimit) { drop(all()); interned.clear(); }
    },
    // One step of a replay: the recorded result when its inputs are unchanged, otherwise `run()` (kernel.js replayStep), recorded.
    // `historyIds`: the ids of every feature before the step. -> { bodies, reused }
    // `force`: run the step even when a recording matches (it is recorded all the same).
    step({ features, index, bodies, history, historyIds, key, run, force = false }) {
      // Once there are instance bodies, every step reads every body: a step that changes a definition body changes its instances
      // too (instance-kernel.js), whatever the step names.
      const reach = bodies.some((body) => body.instance) ? stepReach(null) : stepReach(features[index]);
      const { base, declared, wants, shell } = baseOf(features, index, bodies, history, key, reach);
      if (!force) for (const entry of memo.get(base) ?? []) {
        if (matches(entry, bodies, historyIds)) return { bodies: reuse(entry, index, bodies), reused: true, ms: entry.ms };
      }
      const { next, entry } = record({ features, index, bodies, reach, base, declared, wants, shell, run });
      if (entry) keep(base, entry);
      else next.forEach((body) => { if (!bodies.includes(body)) bodyTokens.set(body, fresh()); });
      return { bodies: next, reused: false, ms: entry?.ms };
    },
    // During an evaluation: while the recordings' estimate is above `limit` (what the checkpoints, `held` bytes, leave of the
    // evaluator's bound), drop the least useful, so a long replay never holds every intermediate shape until it ends. `recorded`:
    // called after a step (not after a new checkpoint shrank the room).
    bound(limit, held = 0, recorded = true) {
      // The true peak: what the step just recorded is held until this trim.
      if (bytes > stats.peak) stats.peak = bytes;
      if (recorded) stats.over = Math.max(stats.over, bytes - limit);
      stats.held = Math.max(stats.held, held);
      while (size && bytes > limit) drop(oldestFirst(all()).slice(0, Math.max(1, Math.ceil(size / 16))));
    },
    // An edit session ended (Apply or Cancel): what its previews recorded and no evaluation since has used goes.
    endSession(id) { drop(all().filter((entry) => entry.origin === 'preview' && entry.session === id)); },
    get bytes() { return bytes; },
    // Every body the memo holds (the evaluator's memory estimate counts each shape once, with its checkpoints).
    forEachBody(visit) { for (const entry of all()) for (const slot of entry.slots) if (slot.made) visit(slot.made); },
    get size() { return size; },
    // Evict while `over()` says the estimate is above its bound: recordings not used by the latest evaluation first
    // (`staleOnly`), then any; in chunks, since `over()` measures everything retained.
    evict(over, { staleOnly = false } = {}) {
      while (size && over()) {
        const pool = oldestFirst(all().filter((entry) => !staleOnly || entry.used !== stamp));
        if (!pool.length) return;
        drop(pool.slice(0, Math.max(1, Math.ceil(pool.length / 16))));
      }
    },
    // `interned`: how many keys are interned now (bounded by `internedKeys`).
    stats() { return { ...stats, size, bytes, interned: interned.size }; },
    dispose() { all().forEach(release); memo.clear(); size = 0; bytes = 0; interned.clear(); },
  };
}
