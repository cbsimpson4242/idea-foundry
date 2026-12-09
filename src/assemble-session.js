// Pure rules of the Assemble panels (assemble-ui.js): what each command's session stands for as a feature, and what is missing or
// wrong. No DOM. `ctx` supplies the document: { componentBodies(id) -> body ids, features (active, before the step), grounded (body
// ids), position (the step index), stored (the feature being re-edited, or null) }.
import { IDENTITY, MOTIONS, compose, dofsOf, driveValue, inverse, isIdentityTransform, limitProblem, motionOptions, moveOf, transformOfMove } from './joint-math.js';
import { movingSideFor } from './joint-graph.js';
import { expressionRecorder, fieldNumber, readField } from './expression-field.js';

export const ASSEMBLE_COMMANDS = ['component', 'joint', 'as-built', 'joint-origin', 'rigid-group', 'drive', 'limits', 'link'];
export const COMMAND_TITLES = { component: 'NEW COMPONENT', joint: 'JOINT', 'as-built': 'AS-BUILT JOINT', 'joint-origin': 'JOINT ORIGIN', 'rigid-group': 'RIGID GROUP', drive: 'DRIVE JOINTS', limits: 'JOINT LIMITS', link: 'MOTION LINK' };
// A typed number or expression (expression-field.js) in `unit`: blank is not zero. Without a unit, a length, an angle or a plain number.
export const numberOf = (text, unit = null) => (unit !== null ? fieldNumber(text, unit) : [readField(text, 'mm'), readField(text, 'deg'), readField(text, '')].find((read) => !read.error && Number.isFinite(read.value))?.value ?? NaN);
const unitOfDof = (dof) => (dof.kind === 'angle' ? 'deg' : 'mm');
// What a field of a stored joint or joint origin shows: its expression (parameters.js), else the number.
const shown = (feature, path, value) => feature.expressions?.[path] ?? String(value);
const clean = (value) => Math.round(value * 1e9) / 1e9 + 0;

export function newSession(command, seed = {}) {
  return {
    command, index: null, draftId: null, field: { component: 'bodies', joint: 'snap1', 'as-built': 'components', 'joint-origin': 'snap', 'rigid-group': 'components', drive: 'joint', limits: 'joint', link: 'joint' }[command] ?? null,
    snap1: null, snap2: null, position: null, snap: null, face1: null, face2: null, components: [], bodies: [], joint: null, joint2: null,
    motion: command === 'as-built' ? 'revolute' : 'rigid', axis: 'z', slide: 'x', flip: false, mode: 'simple',
    texts: { angle: '0', ox: '0', oy: '0', oz: '0', v0: '0', v1: '0', v2: '0', min: '', max: '', rest: '', l0: '360', l1: '10', name: '' },
    limitDof: null, limits: {}, linkDofs: [null, null], reverse: false, componentType: seed.bodies?.length ? 'bodies' : 'empty', parent: 'root',
    notice: '', hover: null, ...seed,
  };
}
// The session a re-edit of a stored feature starts from (picks show as "selected" with their stored references).
export function sessionFromFeature(feature, index) {
  const session = newSession(feature.type === 'joint' ? (feature.asBuilt ? 'as-built' : 'joint') : feature.type === 'joint-origin' ? 'joint-origin' : feature.type === 'rigid-group' ? 'rigid-group' : 'link');
  Object.assign(session, { index, draftId: feature.id, field: null });
  if (feature.type === 'joint') {
    Object.assign(session, { motion: feature.motion, axis: feature.axis ?? 'z', slide: feature.slide ?? 'x', flip: Boolean(feature.flip), components: [...feature.components] });
    session.texts.angle = shown(feature, 'angle', feature.angle ?? 0);
    [session.texts.ox, session.texts.oy, session.texts.oz] = (feature.offset ?? [0, 0, 0]).map((value, i) => shown(feature, `offset.${i}`, value));
    dofsOf(feature.motion, feature).forEach((dof, i) => { session.texts[`v${i}`] = shown(feature, `drive.${dof.key}`, driveValue(feature, dof.key)); });
    session.limits = structuredClone(feature.limits ?? {});
    if (feature.asBuilt) session.position = feature.origin ? { origin: feature.origin, label: 'Selected', point: null, body: null } : null;
    else {
      session.snap1 = { origin: feature.origin1, label: 'Selected', point: null, body: feature.origin1.point?.body ?? feature.origin1.axis?.body ?? null, component: feature.components[0] };
      session.snap2 = { origin: feature.origin2, label: 'Selected', point: null, body: feature.origin2.point?.body ?? feature.origin2.axis?.body ?? null, component: feature.components[1] };
    }
  } else if (feature.type === 'joint-origin') {
    Object.assign(session, { mode: feature.mode ?? 'simple', flip: Boolean(feature.flip), snap: { origin: feature.origin, label: 'Selected', point: null, body: null } });
    if (feature.between) [session.face1, session.face2] = feature.between.map((ref) => ({ ref, label: 'Face' }));
    session.texts.angle = shown(feature, 'angle', feature.angle ?? 0);
    [session.texts.ox, session.texts.oy, session.texts.oz] = (feature.offset ?? [0, 0, 0]).map((value, i) => shown(feature, `offset.${i}`, value));
  } else if (feature.type === 'rigid-group') session.components = [...feature.components];
  else {
    Object.assign(session, { joint: feature.joints[0], joint2: feature.joints[1], linkDofs: [...feature.dofs], reverse: Boolean(feature.reverse) });
    [session.texts.l0, session.texts.l1] = feature.values.map(String);
  }
  return session;
}

// `num(path, text, unit)` reads a field and remembers an expression for the stored input `path` (an expression recorder's num).
const plainNum = (_path, text, unit) => numberOf(text, unit);
const offsetOf = (session, num = plainNum) => [session.texts.ox, session.texts.oy, session.texts.oz].map((text, i) => num(`offset.${i}`, text, 'mm'));
const driveOf = (session, feature, num = plainNum) => Object.fromEntries(dofsOf(feature.motion, feature).map((dof, i) => [dof.key, num(`drive.${dof.key}`, session.texts[`v${i}`], unitOfDof(dof))]));
const sideBodies = (ctx, component) => (component === 'root' ? [] : ctx.componentBodies(component));

// pose(of)⁻¹ · pose(body): where `body` sits relative to `of` now (as-built joints and rigid groups keep it). Null when it is the
// identity (nothing has moved either body), so nothing extra is stored.
function relativePose(ctx, body, of) {
  const pose = (id) => { const move = id ? ctx.poseOf?.(id) : null; return move ? transformOfMove(move) : IDENTITY; };
  const relative = compose(inverse(pose(of)), pose(body));
  return isIdentityTransform(relative, 1e-9) ? null : moveOf(relative);
}

// The joint (or as-built joint) the session describes, or throws a message naming what is missing. It keeps the expressions typed
// into its angle, offset and motion value fields.
export function jointOfSession(session, ctx, id) {
  const r = expressionRecorder();
  return r.attach(jointFromTexts(session, ctx, id, r.num));
}
function jointFromTexts(session, ctx, id, num) {
  const asBuilt = session.command === 'as-built';
  if (!MOTIONS.includes(session.motion)) throw new Error('Choose a motion type.');
  let components;
  if (asBuilt) {
    if (session.components.length < 2) throw new Error(session.components.length ? 'Select the second component.' : 'Select the two components.');
    components = session.components.slice(0, 2);
  } else {
    if (!session.snap1) throw new Error('Select a joint origin on the first component (it moves).');
    if (!session.snap2) throw new Error('Select a joint origin on the second component.');
    components = [session.snap1.component, session.snap2.component ?? 'root'];
  }
  if (!components[0] || components[0] === 'root') throw new Error('The first selection must be on a component: make one from the body first (Assemble > New Component).');
  if (components[0] === components[1]) throw new Error('Both selections are on the same component: pick the second origin on another component.');
  const bodies1 = sideBodies(ctx, components[0]);
  const bodies2 = sideBodies(ctx, components[1]).filter((body) => !bodies1.includes(body));
  if (!bodies1.length) throw new Error('The first component has no bodies here.');
  if (sideBodies(ctx, components[1]).some((body) => bodies1.includes(body))) throw new Error('One component is inside the other: joint two separate components.');
  const options = motionOptions(session.motion);
  const feature = { id, type: 'joint', motion: session.motion, ...(asBuilt ? { asBuilt: true } : {}), components, bodies: [...bodies1, ...bodies2], bodies1 };
  if (asBuilt) {
    if (session.motion !== 'rigid') { if (!session.position) throw new Error('Select the joint position.'); feature.origin = session.position.origin; }
    const stored = ctx.stored?.type === 'joint' && JSON.stringify(ctx.stored.components) === JSON.stringify(components) ? ctx.stored.relative : undefined;
    const relative = ctx.stored ? stored : relativePose(ctx, bodies1[0], bodies2[0]);
    if (relative) feature.relative = relative;
  }
  else { feature.origin1 = session.snap1.origin; feature.origin2 = session.snap2.origin; }
  if (options.axis && session.axis !== 'z') feature.axis = session.axis;
  if (options.slide) { if (session.slide === (session.axis ?? 'z')) throw new Error('The slide direction must differ from the rotation axis.'); if (session.slide !== 'x') feature.slide = session.slide; }
  if (!asBuilt) {
    const angle = num('angle', session.texts.angle, 'deg');
    if (!Number.isFinite(angle)) throw new Error('Enter the angle.');
    if (angle) feature.angle = clean(angle);
    const offset = offsetOf(session, num);
    if (!offset.every(Number.isFinite)) throw new Error('Enter the X, Y and Z offsets.');
    if (offset.some(Boolean)) feature.offset = offset.map(clean);
    if (session.flip) feature.flip = true;
  }
  const drive = driveOf(session, feature, num);
  for (const [key, value] of Object.entries(drive)) {
    if (!Number.isFinite(value)) throw new Error('Enter every motion value.');
    if (value) (feature.drive ??= {})[key] = clean(value);
  }
  const limits = Object.fromEntries(Object.entries(session.limits ?? {}).filter(([key, limit]) => dofsOf(feature.motion, feature).some((dof) => dof.key === key) && Object.keys(limit).length));
  if (Object.keys(limits).length) feature.limits = limits;
  for (const key of Object.keys(feature.limits ?? {})) { const problem = limitProblem(feature, key, driveValue(feature, key)); if (problem) throw new Error(problem); }
  // Which side moves: kept on a re-edit (grounding may have re-anchored it), else away from grounded components.
  const stored = ctx.stored;
  if (stored && stored.type === 'joint' && JSON.stringify(stored.components) === JSON.stringify(components)) {
    if (stored.moves === 2) feature.moves = 2;
    if (stored.anchor) feature.anchor = stored.anchor;
  } else if (movingSideFor(ctx.features, ctx.position, feature, ctx.grounded) === 2) feature.moves = 2;
  return feature;
}
export function jointOriginOfSession(session, id) {
  const r = expressionRecorder();
  return r.attach(jointOriginFromTexts(session, id, r.num));
}
function jointOriginFromTexts(session, id, num) {
  if (!session.snap) throw new Error('Select where the joint origin snaps.');
  const feature = { id, type: 'joint-origin', origin: session.snap.origin };
  if (session.mode === 'between') {
    if (!session.face1 || !session.face2) throw new Error('Select the two faces.');
    feature.mode = 'between';
    feature.between = [session.face1.ref, session.face2.ref];
  }
  const angle = num('angle', session.texts.angle, 'deg');
  if (!Number.isFinite(angle)) throw new Error('Enter the angle.');
  if (angle) feature.angle = clean(angle);
  const offset = offsetOf(session, num);
  if (!offset.every(Number.isFinite)) throw new Error('Enter the X, Y and Z offsets.');
  if (offset.some(Boolean)) feature.offset = offset.map(clean);
  if (session.flip) feature.flip = true;
  return feature;
}
export function rigidGroupOfSession(session, ctx, id) {
  if (session.components.length < 2) throw new Error('Select at least two components to lock together.');
  const bodies = [...new Set(session.components.flatMap((component) => ctx.componentBodies(component)))];
  if (!bodies.length) throw new Error('The components have no bodies here.');
  const lists = session.components.map((component) => ctx.componentBodies(component));
  if (lists.some((list) => !list.length)) throw new Error('Every component of a rigid group needs a body here.');
  const stored = ctx.stored?.type === 'rigid-group' ? ctx.stored : null;
  const members = session.components.map((component, i) => {
    const kept = stored?.members?.find((member) => member.component === component);
    const relative = i === 0 ? null : stored && kept && stored.components[0] === session.components[0] ? kept.relative : relativePose(ctx, lists[i][0], lists[0][0]);
    return { component, bodies: lists[i], ...(relative ? { relative } : {}) };
  });
  return { id, type: 'rigid-group', components: [...session.components], bodies, members };
}
export function linkOfSession(session, ctx, id) {
  if (!session.joint || !session.joint2) throw new Error('Select the two joints to link.');
  if (session.joint === session.joint2) throw new Error('Select two different joints.');
  const [a, b] = [session.joint, session.joint2].map((joint) => ctx.features.find((item) => item.id === joint));
  if (!a || !b) throw new Error('A selected joint is not in the model here.');
  const dofs = [a, b].map((joint, i) => session.linkDofs[i] ?? dofsOf(joint.motion, joint)[0]?.key ?? null);
  if (!dofs[0] || !dofs[1]) throw new Error('Both joints need a free motion (a rigid joint cannot be linked).');
  const values = [numberOf(session.texts.l0), numberOf(session.texts.l1)];
  if (!values.every(Number.isFinite)) throw new Error('Enter both link values.');
  if (values[0] === 0) throw new Error('The first link value cannot be zero.');
  return { id, type: 'motion-link', joints: [a.id, b.id], dofs, values, ...(session.reverse ? { reverse: true } : {}) };
}
// Drive Joints and Joint Limits re-edit a stored joint: only its drive values or its limits change.
export function drivenJoint(session, joint) {
  const r = expressionRecorder();
  for (const [path, text] of Object.entries(joint.expressions ?? {})) if (!path.startsWith('drive.')) r.note(path, text);
  return r.attach(drivenFromTexts(session, joint, r.num));
}
function drivenFromTexts(session, joint, num) {
  const next = structuredClone(joint);
  const drive = driveOf(session, joint, num);
  delete next.drive;
  for (const [key, value] of Object.entries(drive)) {
    if (!Number.isFinite(value)) throw new Error('Enter every motion value.');
    const problem = limitProblem(joint, key, value);
    if (problem) throw new Error(problem);
    if (value) (next.drive ??= {})[key] = clean(value);
  }
  return next;
}
export function limitedJoint(session, joint) {
  const next = structuredClone(joint);
  const limits = Object.fromEntries(Object.entries(session.limits).filter(([, limit]) => Object.keys(limit).length));
  delete next.limits;
  if (Object.keys(limits).length) next.limits = limits;
  for (const key of Object.keys(limits)) {
    const limit = limits[key];
    if (Number.isFinite(limit.min) && Number.isFinite(limit.max) && !(limit.min < limit.max)) throw new Error('The minimum must be less than the maximum.');
    if (Number.isFinite(limit.rest) && limitProblem(next, key, limit.rest)) throw new Error('The rest value must lie between the minimum and the maximum.');
    const problem = limitProblem(next, key, driveValue(next, key));
    if (problem) throw new Error(`The joint's current value is outside these limits: drive it inside them first. ${problem}`);
  }
  return next;
}
// The limit being edited from its three fields ("" = no limit); numbers or expressions in `unit` (evaluated, stored as numbers).
export function limitFromTexts(texts, unit = null) {
  const limit = {};
  for (const part of ['min', 'max', 'rest']) {
    const text = String(texts[part] ?? '').trim();
    if (!text) continue;
    const value = numberOf(text, unit);
    if (!Number.isFinite(value)) throw new Error(`Enter a number for the ${part === 'rest' ? 'rest value' : part === 'min' ? 'minimum' : 'maximum'}, or leave it blank.`);
    limit[part] = clean(value);
  }
  return limit;
}
