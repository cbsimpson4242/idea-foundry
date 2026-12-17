import { extrudeBodies, isExtrude } from './extrude.js';
import { multiBodyIds } from './face-ops.js';
import { isEdit, isReferenceFeature, isSketch, resolveFeatureStep, stepReplacesResolved, validateFeature } from './document.js';
import { isComponentPattern } from './pattern.js';

// References are named feature/body sources, never incidental strings such as labels or
// sketch entity ids. Pattern instance bodies retain the id of their generating feature.
const sourceId = (id) => typeof id === 'string' ? id.split(/[:.]/)[0] : null;
const referenceKeys = new Set(['feature', 'body', 'construction', 'sketch', 'target']);
const referenceLists = new Set(['bodies', 'tools', 'objects', 'targets', 'sketches', 'joints']);
export function featureReferences(feature) {
  const refs = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      // A mesh's numeric buffers cannot name steps. Still visit its links, placement and any other metadata.
      if (value === feature && feature.type === 'mesh' && (key === 'vertices' || key === 'triangles')) continue;
      if (referenceKeys.has(key) && typeof item === 'string') refs.add(sourceId(item));
      else if (referenceLists.has(key) && Array.isArray(item)) {
        for (const id of item) if (typeof id === 'string') refs.add(sourceId(id));
      } else if (typeof item === 'object') visit(item);
    }
  }
  // A Components pattern's `objects` are component ids (metadata, not steps): its sources are its `bodies`.
  visit(isComponentPattern(feature) ? { ...feature, objects: [] } : feature);
  refs.delete(feature.id);
  return refs;
}

// Besides explicit sources, a body modification depends on the preceding modifications
// of that body. Boolean tools without a named target consume the stock before them.
// These stock dependencies are conservative; deletion always presents them for a choice.
export function dependencyGraph(features) {
  const graph = new Map();
  const stock = new Set();
  const lastTouch = new Map();
  for (const feature of features) {
    const refs = featureReferences(feature);
    const touches = (feature.type === 'thread' ? feature.faces.map(f=>f.body) : isExtrude(feature) ? extrudeBodies(feature) : multiBodyIds(feature)) ?? feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : feature.target ? [feature.target, ...(feature.tools ?? [])] : []);
    for (const body of touches) {
      const prior = lastTouch.get(body);
      if (prior) refs.add(prior);
    }
    // A Hole always cuts the bodies it reaches, like a Cut without a named target.
    const implicitStock = (feature.type === 'hole' || (feature.operation && feature.operation !== 'new')) && !feature.body && !feature.target;
    if (implicitStock) for (const id of stock) { refs.add(id); if (lastTouch.has(id)) refs.add(lastTouch.get(id)); }
    graph.set(feature.id, refs);
    // An instance step makes its instance bodies (`<step>:<body>`) and changes none of the bodies it places again.
    if (feature.type === 'instance') { for (const body of feature.bodies) lastTouch.set(`${feature.id}:${body}`, feature.id); continue; }
    // So does a Components pattern (its instance bodies `<pattern>:<key>:<body>` are found by their step's id).
    if (isComponentPattern(feature)) continue;
    if (!isSketch(feature) && !isReferenceFeature(feature)) {
      if (!isEdit(feature) && feature.operation === 'new' || feature.type === 'profile-extrude' && feature.operation === 'new' || ['mesh','fastener','import'].includes(feature.type) && !feature.targets?.length) stock.add(feature.id);
      for (const body of touches) lastTouch.set(body, feature.id);
      if (implicitStock) for (const id of stock) lastTouch.set(id, feature.id);
    }
  }
  return graph;
}

// What deleting step `index` (or the steps `index` lists, deleted together as one change) takes with it: every later step that
// depends on one of them, directly or through another dependent. Deleted steps are never their own dependents.
export function deletionImpact(features, index) {
  const indices = [...new Set(Array.isArray(index) ? index : [index])].filter((i) => features[i]).sort((a, b) => a - b);
  if (!indices.length) return { feature: null, features: [], dependents: [] };
  const chosen = new Set(indices);
  const removed = new Set(indices.map((i) => features[i].id));
  const graph = dependencyGraph(features);
  const dependents = [];
  features.forEach((item, i) => {
    if (i <= indices[0] || chosen.has(i) || ![...graph.get(item.id)].some((id) => removed.has(id))) return;
    removed.add(item.id);
    dependents.push({ index: i, feature: structuredClone(item) });
  });
  return { feature: structuredClone(features[indices[0]]), features: indices.map((i) => ({ index: i, feature: structuredClone(features[i]) })), dependents };
}

// The error of a step whose named sources were not accepted before it. Whether a source is a forward reference depends on the
// whole document's order, not only on the steps before it.
function missingError(feature, index, missing, order) {
  if (missing.some((id) => order.has(id) && order.get(id) >= index)) return 'A reference points to a later feature in the timeline (circular or forward reference).';
  const bodies = isExtrude(feature) ? extrudeBodies(feature) : multiBodyIds(feature) ?? feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : []);
  return bodies.some((id) => missing.includes(sourceId(id)))
    ? `Body ${missing.join(', ')} no longer exists or is unavailable. Repair its source first.`
    : `Needs repair: source ${missing.join(', ')} no longer exists, is suppressed, or could not be rebuilt.`;
}

// The steps of the last plan, so that the next one (the editor plans the same document again to build it, and every preview of a
// command plans a document that differs from the last one only from the edited step on) starts at the first step that differs.
// A step is taken over only when it is the same frozen feature object (the editor's documents are immutable and deep-frozen,
// immutable.js), lies before both positions and has the same exact-kernel failure: its outcome then depends only on the steps
// before it, which are taken over too. Each record keeps the resolved list after its step as an array and a length; a run only
// appends to its own current array or copies it, so that prefix of the array never changes afterwards.
let last = null;
const reusable = (feature) => feature !== null && typeof feature === 'object' && Object.isFrozen(feature);

// Build a resolvable prefix, keeping failed and suppressed recipes in the complete list.
// The caller supplies exact-kernel failures by feature id, then retries the remaining model.
// Each step is resolved once, against the resolved steps accepted before it: the same result as resolving the accepted prefix
// and the step together (resolveFeatures), whose earlier steps resolve exactly as when they were accepted, without the
// quadratic cost of resolving that prefix again for every step. The ids that resolution sees are the accepted steps and this
// one, as in that call (they only word a missing-reference error).
export function timelinePlan(features, position, failures = new Map()) {
  const order = new Map(features.map((feature, index) => [feature.id, index]));
  const active = [];
  const accepted = new Set();
  let resolved = [];
  const states = [];
  const steps = [];
  let index = 0;
  if (last) {
    const limit = Math.min(features.length, position, last.steps.length, last.position);
    for (; index < limit; index++) {
      const feature = features[index];
      let step = last.steps[index];
      if (step.feature !== feature || !reusable(feature) || (failures.get(feature.id) ?? '') !== step.failure) break;
      if (step.missing) {
        const error = missingError(feature, index, step.missing, order);
        if (error !== step.error) step = { ...step, error };
      }
      steps.push(step);
      states.push({ status: step.status, error: step.error });
      if (step.status === 'active') { accepted.add(feature.id); active.push(feature); }
    }
    if (index) resolved = steps[index - 1].resolved.slice(0, steps[index - 1].length);
  }
  for (; index < features.length; index++) {
    const feature = features[index];
    let state, missing = null;
    const failure = failures.get(feature.id) ?? '';
    if (index >= position) state = { status: 'future', error: '' };
    else if (feature.timelineSuppressed === true) state = { status: 'suppressed', error: '' };
    else {
      let error = failure;
      // Only named sources must exist. Dependencies on prior body modifications
      // are advisory for deletion: the exact kernel decides whether a later operation
      // remains valid when an earlier modification is suppressed, deleted or failed.
      if (!error) {
        const absent = [...featureReferences(feature)].filter((id) => !accepted.has(id));
        if (absent.length) { missing = absent; error = missingError(feature, index, absent, order); }
      }
      if (!error) {
        // A step that replaces earlier entries works on a copy, so a failure leaves the accepted state as it was.
        const target = stepReplacesResolved(feature) ? resolved.slice() : resolved;
        const length = target.length;
        const known = accepted.has(feature.id);
        accepted.add(feature.id);
        try {
          validateFeature(feature);
          resolveFeatureStep(feature, target, accepted);
          resolved = target;
        } catch (cause) {
          error = cause instanceof Error ? cause.message : String(cause);
          if (!known) accepted.delete(feature.id);
          target.length = length;
        }
      }
      if (error) state = { status: 'error', error };
      else {
        accepted.add(feature.id);
        active.push(feature);
        state = { status: 'active', error: '' };
      }
    }
    states.push(state);
    steps.push({ feature, failure, status: state.status, error: state.error, missing, resolved, length: resolved.length });
  }
  last = { steps, position };
  return { active, states, resolved: resolved.slice() };
}
