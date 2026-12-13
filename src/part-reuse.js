// Linked-part reuse (docs/INSTANCES.md, A3): inserting a linked part whose save is already in the document places the existing
// insertion again as an instance step (instance.js) instead of embedding a second copy of the same exact solids. Pure: no DOM, no
// kernel, no store; parts-ui.js drives it and checks the result exactly in the engine before anything is committed.
//
// - The definition is an insertion of the same part at the same save (part-model.js insertionsOf) that can still be updated
//   (insertionState: before the marker, not suppressed, its bodies those its last step made, one placement) and whose last step
//   carries exactly the part's solids and body names (any order). Its bodies must all be carried by one rigid motion since (`pose`,
//   kernel.js; reported as mesh.assembly.poses) and must still have the part's volumes and face counts: a definition edited in this
//   document (a fillet, a cut, a face moved) would place the wrong part, so that insertion is not reused. The quick checks here are
//   followed by the exact one in the engine (part-geometry.js partCompare: every placed body against the part's solid, by the exact
//   symmetric difference at identity), and only a match is committed.
// - The instance's placement is the inverse of everything that carried the definition since its solids were read (its import
//   transforms, then its pose): the new placement lands exactly where a new insertion of the part lands (the part's own origin), what
//   Insert Part has always done, however the first insertion was moved or turned. The Move that follows places it from there.
// - Nothing new is stored: the step is an ordinary instance step and its component an ordinary component (project version 25, as for
//   any instance). The new component gets the looks the part gives its bodies, as a new insertion's does.
import { IDENTITY, compose, inverse, moveOf, transformOfMove } from './joint-math.js';
import { createWithBodies } from './component-model.js';
import { MAX_INSTANCE_BODIES, instanceBodyId } from './instance.js';
import { linkedParts, withPartLooks } from './part-model.js';

const close = (a, b, scale = 1) => Math.abs(a - b) <= Math.max(1e-6, 1e-7 * Math.abs(scale));
const sameTransform = (a, b) => a.t.every((value, i) => close(value, b.t[i], value)) && a.R.every((row, i) => row.every((value, j) => Math.abs(value - b.R[i][j]) <= 1e-9));

// The pose of a body in an evaluated model: the rigid motion it was carried by since it was made (identity when none is reported).
export function poseOf(mesh, id) {
  const move = mesh?.assembly?.poses?.[id];
  return move ? transformOfMove(move) : IDENTITY;
}

// Which body of the insertion's last step holds which solid of the part: for each part body (in its order) the index of the same
// exact string with the same name, each used once. -> [index] or null.
export function solidOrder(feature, geometry) {
  const strings = feature.geometry ?? [];
  const names = feature.bodyNames ?? [];
  if (strings.length !== geometry.bodies.length || names.length !== strings.length) return null;
  const used = new Set();
  const order = [];
  for (const body of geometry.bodies) {
    const at = strings.findIndex((text, index) => !used.has(index) && names[index] === body.name && text === body.brep);
    if (at < 0) return null;
    used.add(at);
    order.push(at);
  }
  return order;
}

// The instance placement that puts the definition's bodies back where the part's own coordinates are: the inverse of its import
// transforms (applied first to last) followed by its pose.
export function reusePlacement(transforms, pose) {
  const carried = transforms.reduce((motion, move) => compose(transformOfMove(move), motion), IDENTITY);
  return moveOf(inverse(compose(pose, carried)));
}

// May this insertion be placed again for `geometry` (the part's save about to be inserted)? -> { plan } or { reason } (plain words).
function check(insertion, geometry, mesh) {
  const state = insertion.state;
  if (!state.ok) return { reason: state.reason };
  if (!state.component) return { reason: 'its bodies belong to no component' };
  const order = solidOrder(insertion.feature, geometry);
  if (!order) return { reason: 'it holds other solids or body names than this save of the part (an older document or another build of the save)' };
  if (order.length > MAX_INSTANCE_BODIES) return { reason: `it has more than ${MAX_INSTANCE_BODIES} bodies` };
  const bodies = order.map((index) => insertion.bodies[index]);
  const records = new Map((mesh?.bodies ?? []).map((body) => [body.id, body]));
  const faces = new Map();
  for (const face of mesh?.faces ?? []) if (!faces.has(face.body) && Number.isInteger(face.faceCount)) faces.set(face.body, face.faceCount);
  for (const [k, id] of bodies.entries()) {
    const record = records.get(id);
    const part = geometry.bodies[k];
    if (!record || record.kind === 'mesh') return { reason: `body ${part.name} is not there as inserted` };
    if (!Number.isFinite(record.volume) || !close(record.volume, part.volume, part.volume) || faces.get(id) !== part.faces) return { reason: `body ${part.name} was changed in this project after it was inserted` };
  }
  const poses = bodies.map((id) => poseOf(mesh, id));
  if (poses.some((pose) => !sameTransform(pose, poses[0]))) return { reason: 'its bodies were moved apart from each other after it was inserted' };
  return { plan: { insertion, bodies, order, component: state.component, componentName: state.componentName, transform: reusePlacement(state.placement, poses[0]) } };
}

// The insertion `geometry` can be placed again from, in the model `state` ({ features, mesh, metadata, timelinePosition }) at the
// marker. -> { plan: { insertion, bodies (definition bodies, in the part's order), order, component, componentName, transform } }, or
// { plan: null, reason } where an insertion of the part is in the document but cannot be reused (null when the part is not, or only at
// other saves: then `saves` lists them).
export function reusePlan(state, geometry, { featureNames } = {}) {
  const parts = linkedParts(state.features ?? [], { bodies: state.mesh?.bodies ?? [], metadata: state.metadata ?? {}, position: state.timelinePosition ?? Infinity, featureNames });
  const part = parts.find((item) => item.id === geometry.project.id);
  if (!part) return { plan: null, reason: null };
  const same = part.insertions.filter((insertion) => insertion.version === geometry.project.save);
  if (!same.length) return { plan: null, reason: null, saves: part.versions };
  let reason = null;
  for (const insertion of same) {
    const found = check(insertion, geometry, state.mesh);
    if (found.plan) return { plan: found.plan, reason: null };
    reason ??= `${insertion.state.componentName}: ${found.reason}`;
  }
  return { plan: null, reason };
}

// The instance step of a plan (its id is given by the editor).
export const reuseStep = (plan) => ({ type: 'instance', of: plan.component, bodies: [...plan.bodies], transform: structuredClone(plan.transform) });
export const reuseBodies = (id, plan) => plan.bodies.map((body) => instanceBodyId(id, body));

// The metadata of the placement: one new component named `name` holding the instance bodies of step `id`, with the looks the part
// gives its bodies (the same ids the definition's bodies were given).
export function reuseMetadata(metadata, geometry, { id, plan, name, allIds }) {
  const ids = reuseBodies(id, plan);
  const made = createWithBodies(metadata, { name, bodies: ids }, [...allIds, ...ids]);
  return { metadata: withPartLooks(made.metadata, geometry.bodies, ids), component: made.component };
}

// What the message says when a part already in the document gets its own copy instead (`found`: reusePlan's answer).
export function ownCopyText(found) {
  if (found?.reason) return `its own copy of the solids (the existing insertion is not placed again: ${found.reason})`;
  if (found?.saves?.length) return `its own copy of the solids (this project uses ${found.saves.length === 1 ? `save ${found.saves[0]}` : `saves ${found.saves.join(', ')}`} of it)`;
  return '';
}
