import { extrudeBodies, isExtrude } from './extrude.js';
import { isEdit, isReferenceFeature, isSketch, resolveFeatures, validateFeature } from './document.js';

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

// Build a resolvable prefix, keeping failed and suppressed recipes in the complete list.
// The caller supplies exact-kernel failures by feature id, then retries the remaining model.
export function timelinePlan(features, position, failures = new Map()) {
  const order = new Map(features.map((feature, index) => [feature.id, index]));
  const active = [];
  const accepted = new Set();
  const states = features.map((feature, index) => {
    if (index >= position) return { status: 'future', error: '' };
    if (feature.timelineSuppressed === true) return { status: 'suppressed', error: '' };
    let error = failures.get(feature.id) ?? '';
    // Only named sources must exist. Dependencies on prior body modifications
    // are advisory for deletion: the exact kernel decides whether a later operation
    // remains valid when an earlier modification is suppressed, deleted or failed.
    const missing = [...featureReferences(feature)].filter((id) => !accepted.has(id));
    if (!error && missing.some((id) => order.has(id) && order.get(id) >= index)) error = 'A reference points to a later feature in the timeline (circular or forward reference).';
    if (!error && missing.length) {
      const bodies = isExtrude(feature) ? extrudeBodies(feature) : feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : []);
      error = bodies.some((id) => missing.includes(sourceId(id)))
        ? `Body ${missing.join(', ')} no longer exists or is unavailable. Repair its source first.`
        : `Needs repair: source ${missing.join(', ')} no longer exists, is suppressed, or could not be rebuilt.`;
    }
    if (!error) {
      try {
        validateFeature(feature);
        resolveFeatures([...active, feature]);
      } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    }
    if (error) return { status: 'error', error };
    accepted.add(feature.id);
    active.push(feature);
    return { status: 'active', error: '' };
  });
  return { active, states, resolved: resolveFeatures(active) };
}
