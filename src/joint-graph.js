// The joint graph of a document, as the timeline builds it. Pure; used by the kernel (which bodies a joint step moves) and by the UI
// (which joint a drag drives, which side a new joint moves, what grounding a component changes).
//
// Joints and rigid groups connect bodies. At a joint's step the bodies already connected to its first component (through earlier
// joints and rigid groups) form the first group and those connected to its second component the second. The moving group (the
// first, or the second with `moves: 2`) is carried by the joint's motion; later joints that reference geometry on it follow it on
// the next rebuild, so a chain or a tree of joints is solved by composing the joints in timeline order. When both components are
// already in one group the joint closes a loop: it is accepted only if the current positions already satisfy it (it then removes
// no freedom the loop does not already lack); closed chains are never solved numerically.
import { dofKeys, isJoint, isMotionLink, isRigidGroup } from './joint-math.js';

function unionFind() {
  const parent = new Map();
  const find = (id) => { let root = id; while (parent.has(root) && parent.get(root) !== root) root = parent.get(root); if (!parent.has(id)) parent.set(id, id); let at = id; while (parent.get(at) !== root) { const next = parent.get(at); parent.set(at, root); at = next; } return root; };
  const union = (ids) => { if (!ids.length) return; const root = find(ids[0]); for (const id of ids.slice(1)) parent.set(find(id), root); };
  const members = (ids) => { const roots = new Set(ids.map(find)); return [...parent.keys()].filter((id) => roots.has(find(id))); };
  return { find, union, members };
}
export const jointSide2 = (joint) => joint.bodies.filter((id) => !joint.bodies1.includes(id));

// One entry per joint and rigid group, in order: { id, index, kind, group1, group2, loop, moving, fixed }. `features` are the active
// features (raw or resolved) in timeline order.
export function assemblySteps(features) {
  const sets = unionFind();
  const steps = [];
  features.forEach((feature, index) => {
    if (isJoint(feature)) {
      const side1 = feature.bodies1, side2 = jointSide2(feature);
      sets.union(side1); sets.union(side2);
      const group1 = sets.members(side1), group2 = side2.length ? sets.members(side2) : [];
      const loop = group1.some((id) => group2.includes(id));
      const moving = feature.moves === 2 ? group2 : group1;
      const fixed = feature.moves === 2 ? group1 : group2;
      steps.push({ id: feature.id, index, kind: 'joint', group1, group2, loop, moving: loop ? [] : moving, fixed });
      sets.union(feature.bodies);
    } else if (isRigidGroup(feature)) {
      steps.push({ id: feature.id, index, kind: 'rigid-group', group1: sets.members(feature.bodies), group2: [], loop: false, moving: [], fixed: [] });
      sets.union(feature.bodies);
    }
  });
  return steps;
}
// The groups of bodies connected by the given features (each a list of body ids), bodies not in any joint excluded.
export function connectedGroups(features) {
  const sets = unionFind();
  for (const feature of features) if (isJoint(feature) || isRigidGroup(feature)) sets.union(feature.bodies);
  const groups = new Map();
  for (const feature of features) for (const id of (isJoint(feature) || isRigidGroup(feature)) ? feature.bodies : []) {
    const root = sets.find(id);
    if (!groups.has(root)) groups.set(root, new Set());
    groups.get(root).add(id);
  }
  return [...groups.values()].map((set) => [...set]);
}
// Bodies connected to `bodies` before step `index` (features before it only).
export function groupBefore(features, index, bodies) {
  const sets = unionFind();
  for (const feature of features.slice(0, index)) if (isJoint(feature) || isRigidGroup(feature)) sets.union(feature.bodies);
  return bodies.length ? sets.members(bodies) : [];
}

// A joint is locked when a later rigid group holds both of its components, or a motion link drives it (its value follows the link).
export function lockedBy(features, joint) {
  const at = features.findIndex((item) => item.id === joint.id);
  const group = features.slice(at + 1).find((item) => isRigidGroup(item) && joint.components.every((component) => item.components.includes(component)));
  if (group) return { kind: 'rigid-group', id: group.id };
  const link = features.find((item) => isMotionLink(item) && item.joints[1] === joint.id);
  if (link) return { kind: 'motion-link', id: link.id };
  return null;
}

// Which side a new (or re-edited) joint at `index` moves: 1 normally, 2 when the first side's group holds a grounded body.
// `grounded` is a set of grounded body ids. Throws when both sides are fixed (grounded, the root or the origin).
export function movingSideFor(features, index, joint, grounded) {
  const side2 = jointSide2(joint);
  const group1 = groupBefore(features, index, joint.bodies1);
  const group2 = groupBefore(features, index, side2);
  const fixed1 = group1.some((id) => grounded.has(id));
  const fixed2 = !side2.length || group2.some((id) => grounded.has(id));
  if (fixed1 && fixed2) throw new Error(side2.length ? 'Both components are grounded (or jointed to grounded components): unground one of them first.' : 'The first component is grounded and the second origin is fixed: unground the first component.');
  return fixed1 ? 2 : 1;
}

// The joint a drag of these bodies drives: the earliest joint whose moving group holds one of them and has a free motion. Returns
// { joint, step, sign } (sign -1 when the joint moves its second component), or { error } saying why nothing can be dragged.
export function drivingJoint(features, bodies, { grounded = new Set(), name = (id) => id } = {}) {
  if (bodies.some((id) => grounded.has(id))) return { error: 'This component is grounded: it cannot be dragged.' };
  // Members of a rigid group move together: a joint that carries any member drags the whole group.
  const together = new Set(bodies);
  for (let changed = true; changed;) {
    changed = false;
    for (const feature of features) if (isRigidGroup(feature) && feature.bodies.some((id) => together.has(id))) for (const id of feature.bodies) if (!together.has(id)) { together.add(id); changed = true; }
  }
  bodies = [...together];
  if (bodies.some((id) => grounded.has(id))) return { error: 'This component is locked in a rigid group with a grounded component: it cannot be dragged.' };
  const steps = assemblySteps(features);
  for (const step of steps) {
    if (step.kind !== 'joint' || !step.moving.some((id) => bodies.includes(id))) continue;
    const joint = features[step.index];
    if (!dofKeys(joint).length) continue;
    if (step.moving.some((id) => grounded.has(id))) return { error: `${name(joint.id)} would move a grounded component.` };
    const locked = lockedBy(features, joint);
    if (locked) return { error: `${name(joint.id)} is ${locked.kind === 'rigid-group' ? 'locked by' : 'driven by'} ${name(locked.id)}.` };
    return { joint, step, sign: joint.moves === 2 ? -1 : 1 };
  }
  const jointed = steps.some((step) => step.kind === 'joint' && [...step.group1, ...step.group2].some((id) => bodies.includes(id)));
  return { error: jointed ? 'No joint with a free motion moves this component: drag a component jointed to it, or use Drive Joints.' : 'This component has no joint: use Move to place it.' };
}

// What grounding a component changes. Every joint whose moving group holds one of `bodies` flips to move its other side, keeping
// the positions it gives (the fixed side keeps the transform it had: `applied[side]` from the kernel report). Returns
// { flips: [{ index, moves, anchor }] } or { error } when a joint would then have both sides fixed.
export function groundPlan(features, bodies, { grounded = new Set(), applied = () => null, name = (id) => id } = {}) {
  const fixedNow = new Set([...grounded, ...bodies]);
  const flips = [];
  for (const step of assemblySteps(features)) {
    if (step.kind !== 'joint' || step.loop || !step.moving.some((id) => bodies.includes(id))) continue;
    const joint = features[step.index];
    const other = step.fixed;
    if (!other.length || other.some((id) => fixedNow.has(id))) return { error: `${name(joint.id)} joins this component to ${other.length ? 'a grounded component' : 'a fixed origin'}: both sides would be fixed.` };
    const keep = joint.moves === 2 ? 2 : 1; // the side that stops moving keeps what it has now
    const anchor = applied(joint.id, keep);
    if (!anchor) return { error: `${name(joint.id)} has not been solved yet: rebuild the model and try again.` };
    flips.push({ index: step.index, moves: keep === 1 ? 2 : undefined, anchor });
  }
  return { flips };
}
