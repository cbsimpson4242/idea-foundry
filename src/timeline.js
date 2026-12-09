import { extrudeBodies, isExtrude } from './extrude.js';
import { isEdit, isReferenceFeature, isSketch, resolveFeatureStep, stepReplacesResolved, validateFeature } from './document.js';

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
      if (referenceKeys.has(key) && typeof item === 'string') refs.add(sourceId(item));
      else if (referenceLists.has(key) && Array.isArray(item)) {
        for (const id of item) if (typeof id === 'string') refs.add(sourceId(id));
      } else if (typeof item === 'object') visit(item);
    }
  }
  visit(feature);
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
    const touches = (feature.type === 'thread' ? feature.faces.map(f=>f.body) : isExtrude(feature) ? extrudeBodies(feature) : null) ?? feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : feature.target ? [feature.target, ...(feature.tools ?? [])] : []);
    for (const body of touches) {
      const prior = lastTouch.get(body);
      if (prior) refs.add(prior);
    }
    // A Hole always cuts the bodies it reaches, like a Cut without a named target.
    const implicitStock = (feature.type === 'hole' || (feature.operation && feature.operation !== 'new')) && !feature.body && !feature.target;
    if (implicitStock) for (const id of stock) { refs.add(id); if (lastTouch.has(id)) refs.add(lastTouch.get(id)); }
    graph.set(feature.id, refs);
    if (!isSketch(feature) && !isReferenceFeature(feature)) {
      if (!isEdit(feature) && feature.operation === 'new' || feature.type === 'profile-extrude' && feature.operation === 'new' || ['mesh','fastener','import'].includes(feature.type) && !feature.targets?.length) stock.add(feature.id);
      for (const body of touches) lastTouch.set(body, feature.id);
      if (implicitStock) for (const id of stock) lastTouch.set(id, feature.id);
    }
  }
  return graph;
}

export function deletionImpact(features, index) {
  const feature = features[index];
  if (!feature) return { feature: null, dependents: [] };
  const removed = new Set([feature.id]);
  const graph = dependencyGraph(features);
  const dependents = [];
  features.forEach((item, i) => {
    if (i <= index || ![...graph.get(item.id)].some((id) => removed.has(id))) return;
    removed.add(item.id);
    dependents.push({ index: i, feature: structuredClone(item) });
  });
  return { feature: structuredClone(feature), dependents };
}

// The error of a step whose named sources were not accepted before it. Whether a source is a forward reference depends on the
// whole document's order, not only on the steps before it.
function missingError(feature, index, missing, order) {
  if (missing.some((id) => order.has(id) && order.get(id) >= index)) return 'A reference points to a later feature in the timeline (circular or forward reference).';
  const bodies = isExtrude(feature) ? extrudeBodies(feature) : feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : []);
  return bodies.some((id) => missing.includes(sourceId(id)))
    ? `Body ${missing.join(', ')} no longer exists or is unavailable. Repair its source first.`
    : `Needs repair: source ${missing.join(', ')} no longer exists, is suppressed, or could not be rebuilt.`;
}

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
  for (let index = 0; index < features.length; index++) {
    const feature = features[index];
    let state;
    if (index >= position) state = { status: 'future', error: '' };
    else if (feature.timelineSuppressed === true) state = { status: 'suppressed', error: '' };
    else {
      let error = failures.get(feature.id) ?? '';
      // Only named sources must exist. Dependencies on prior body modifications
      // are advisory for deletion: the exact kernel decides whether a later operation
      // remains valid when an earlier modification is suppressed, deleted or failed.
      if (!error) {
        const absent = [...featureReferences(feature)].filter((id) => !accepted.has(id));
        if (absent.length) error = missingError(feature, index, absent, order);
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
  }
  return { active, states, resolved };
}
