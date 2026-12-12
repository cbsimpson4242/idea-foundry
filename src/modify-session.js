// Command sessions of the face-level Modify commands (Offset Face, Draft, Scale, Split Face, Delete, Remove): pure data and
// rules, no DOM, viewport, editor or kernel. The recipes are in face-ops.js.
//
// A session is { type, field, body, faces, bodies, pull, tool, point, pointLabel, texts, sides, flip, scaleKind, extend, notice,
// inputMesh, inputRevision, hover }. `field` is the active selection field. Faces and bodies are picked on `inputMesh`, the
// model before the step, because the preview has already changed the faces being picked.
import { shellFaceReference } from './shell.js';
import { resolveFace } from './shell-session.js';
import { clampOffsetDistance, moveFaceGroups, offsetCollapseReason, validateFaceOp } from './face-ops.js';
import { expressionRecorder } from './expression-field.js';
import { storedFaceName } from './face-names.js';

export const MODIFY_COMMANDS = {
  'offset-face': { title: 'OFFSET FACE', label: 'Offset Face', fields: ['faces'], prompt: { faces: 'Select faces to offset (click again to deselect)' } },
  'delete-face': { title: 'DELETE FACE', label: 'Delete', fields: ['faces'], prompt: { faces: 'Select faces to delete: a whole fillet, hole or boss (click again to deselect)' } },
  draft: { title: 'DRAFT', label: 'Draft', fields: ['pull', 'faces'], prompt: { pull: 'Select the pull direction: an origin plane, a construction plane or a flat face', faces: 'Select faces to draft (click again to deselect)' } },
  'split-face': { title: 'SPLIT FACE', label: 'Split Face', fields: ['faces', 'tool'], prompt: { faces: 'Select faces to split (click again to deselect)', tool: 'Select the splitting tool: a plane, a face or a sketch' } },
  'move-face': { title: 'MOVE FACE', label: 'Move Face', fields: ['faces'], prompt: { faces: 'Select faces to move, flat or curved, on one body or several (click again to deselect)' } },
  'replace-face': { title: 'REPLACE FACE', label: 'Replace Face', fields: ['faces', 'tool'], prompt: { faces: 'Select faces to replace (click again to deselect)', tool: 'Select the target: an origin or construction plane, or a face of any body' } },
  scale: { title: 'SCALE', label: 'Scale', fields: ['bodies', 'point'], prompt: { bodies: 'Select bodies to scale', point: 'Select the point to scale about: a vertex, or the origin' } },
  remove: { title: 'REMOVE', label: 'Remove', fields: ['bodies'], prompt: { bodies: 'Select bodies to remove' } },
};
export const isModifyType = (type) => Object.hasOwn(MODIFY_COMMANDS, type);
const DEFAULT_TEXTS = { distance: '1', angle: '3', angle2: '3', factor: '1', fx: '1', fy: '1', fz: '1', dx: '0', dy: '0', dz: '0', turn: '0' };
// Move Face turns about an origin axis direction through the centre of the faces it moves.
export const TURN_AXES = { none: null, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const textOf = (value) => (Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : '');
const find = (mesh, id) => mesh?.bodies?.find((body) => body.id === id);
// Faces belong to an exact solid; a mesh or open surface cannot be changed face by face.
export const isSolidBody = (mesh, id) => { const body = find(mesh, id); return Boolean(body) && body.kind !== 'mesh' && body.kind !== 'surface'; };

export function newModifySession(type, { inputMesh = null, field } = {}) {
  if (!isModifyType(type)) throw new Error(`Unknown Modify command ${type}.`);
  return {
    type, field: field ?? MODIFY_COMMANDS[type].fields[0], body: '', faces: [], bodies: [], pull: null, pullName: null, pullLabel: '', tool: null,
    point: [0, 0, 0], pointLabel: 'Origin', texts: { ...DEFAULT_TEXTS }, sides: 'one', flip: false, scaleKind: 'uniform', extend: true, turnAxis: 'none', turnPoint: null,
    notice: '', inputMesh, inputRevision: 0, hover: null,
  };
}

export function sessionFromFeature(feature, inputMesh = null) {
  const session = newModifySession(feature.type, { inputMesh });
  Object.assign(session, {
    body: feature.body ?? feature.bodyFaces?.[0]?.body ?? '', faces: faceListOf(feature), bodies: [...(feature.bodies ?? [])],
    pull: feature.pull ? structuredClone(feature.pull) : null, pullName: feature.pullName ? structuredClone(feature.pullName) : null, tool: feature.tool ? structuredClone(feature.tool) : null,
    point: feature.point ? [...feature.point] : [0, 0, 0], pointLabel: feature.pointLabel ?? (feature.point ? 'Point' : 'Origin'), ...(feature.at ? { at: structuredClone(feature.at) } : {}),
    sides: feature.sides ?? 'one', flip: Boolean(feature.flip), scaleKind: feature.kind ?? 'uniform', extend: feature.extend ?? true,
  });
  session.pullLabel = feature.pull?.origin ? `${feature.pull.origin} plane` : feature.pull?.construction ? 'Construction plane' : feature.pull ? 'Flat face' : '';
  const t = session.texts;
  // A field shows its expression when the input has one (parameters.js).
  const shown = (path, value) => feature.expressions?.[path] ?? textOf(value);
  if (feature.type === 'offset-face') t.distance = shown('distance', feature.distance);
  if (feature.type === 'move-face') {
    [t.dx, t.dy, t.dz] = feature.translation.map((value, i) => shown(`translation.${i}`, value));
    const axis = feature.rotation?.axis;
    session.turnAxis = axis ? (Object.entries(TURN_AXES).find(([, v]) => v && v.every((c, i) => Math.abs(c - axis[i] / Math.hypot(...axis)) < 1e-12))?.[0] ?? 'none') : 'none';
    session.turnPoint = feature.rotation ? [...feature.rotation.point] : null;
    t.turn = shown('rotation.angle', feature.rotation?.angle ?? 0);
  }
  if (feature.type === 'draft') { t.angle = shown('angle', feature.angle); if (feature.angle2 !== undefined) t.angle2 = shown('angle2', feature.angle2); }
  if (feature.type === 'scale') {
    if (feature.kind === 'uniform') t.factor = shown('factor', feature.factor);
    else [t.fx, t.fy, t.fz] = feature.factors.map((value, i) => shown(`factors.${i}`, value));
  }
  session.field = MODIFY_COMMANDS[feature.type].fields.at(-1);
  return session;
}

const faceRef = ({ body, ...face }) => face;
// A step's faces as session faces (each carries its body); a cross-body Move Face lists every body group's faces in order.
const faceListOf = (feature) => (feature.type === 'move-face' ? moveFaceGroups(feature) : [{ body: feature.body, faces: feature.faces }])
  .flatMap((group) => structuredClone(group.faces ?? []).map((face) => ({ ...face, body: group.body })));
// Move Face: the faces of one body as `body` and `faces`, of several bodies as `bodyFaces` groups (face-ops.js), bodies in the
// order their first face was picked.
export function moveFaceTarget(session) {
  const groups = [];
  for (const face of session.faces) {
    let group = groups.find((item) => item.body === face.body);
    if (!group) groups.push(group = { body: face.body, faces: [] });
    group.faces.push(faceRef(face));
  }
  return groups.length > 1 ? { bodyFaces: groups } : { body: session.body, faces: session.faces.map(faceRef) };
}
// One line per body of `groups` (facesByBody, or the face gizmo's own): 'Body1 · 2 faces'.
export const faceGroupLines = (groups, bodyName = (id) => id) => groups.map(({ body, count }) => `${bodyName(body)} · ${count} ${count === 1 ? 'face' : 'faces'}`);
// The session's faces grouped by body, in pick order: [{ body, count }].
export function facesByBody(session) {
  const groups = [];
  for (const face of session?.faces ?? []) {
    const group = groups.find((item) => item.body === face.body);
    if (group) group.count++; else groups.push({ body: face.body, count: 1 });
  }
  return groups;
}
// The feature a session stands for; numbers come from the typed texts, numbers or expressions (NaN while empty or invalid), and the
// feature keeps the expressions typed (expression-field.js).
export function featureOfSession(session, id) {
  const r = expressionRecorder();
  return r.attach(featureFromTexts(session, id, r.num));
}
function featureFromTexts(session, id, num) {
  const base = { ...(id === undefined ? {} : { id }), type: session.type };
  const t = session.texts;
  switch (session.type) {
    case 'offset-face': return { ...base, body: session.body, faces: session.faces.map(faceRef), distance: num('distance', t.distance) };
    case 'delete-face': return { ...base, body: session.body, faces: session.faces.map(faceRef) };
    case 'move-face': {
      const axis = TURN_AXES[session.turnAxis];
      // The turn's point: the one stored with the step, else the centre of the faces (fixed when the step is made).
      const centre = session.turnPoint ?? (session.faces.length ? [0, 1, 2].map((i) => session.faces.reduce((n, face) => n + face.center[i], 0) / session.faces.length) : [0, 0, 0]);
      return { ...base, ...moveFaceTarget(session), translation: [t.dx, t.dy, t.dz].map((text, i) => num(`translation.${i}`, text)), ...(axis ? { rotation: { axis: [...axis], point: centre, angle: num('rotation.angle', t.turn, 'deg') } } : {}) };
    }
    case 'draft': return {
      ...base, body: session.body, faces: session.faces.map(faceRef), pull: session.pull ?? undefined, ...(session.pull?.frame && session.pullName ? { pullName: structuredClone(session.pullName) } : {}), angle: num('angle', t.angle, 'deg'),
      ...(session.flip ? { flip: true } : {}), sides: session.sides, ...(session.sides === 'two' ? { angle2: num('angle2', t.angle2, 'deg') } : {}),
    };
    case 'split-face': return { ...base, body: session.body, faces: session.faces.map(faceRef), tool: session.tool ?? undefined, extend: session.tool?.kind === 'face' ? Boolean(session.extend) : true };
    case 'replace-face': return { ...base, body: session.body, faces: session.faces.map(faceRef), tool: session.tool ?? undefined };
    case 'scale': return {
      ...base, bodies: [...session.bodies], point: [...session.point], ...(session.pointLabel ? { pointLabel: session.pointLabel } : {}), ...(session.at ? { at: structuredClone(session.at) } : {}), kind: session.scaleKind,
      ...(session.scaleKind === 'uniform' ? { factor: num('factor', t.factor, '') } : { factors: [t.fx, t.fy, t.fz].map((text, i) => num(`factors.${i}`, text, '')) }),
    };
    case 'remove': return { ...base, bodies: [...session.bodies] };
    default: throw new Error('Unknown Modify command.');
  }
}
export function invalidReason(session) {
  try { validateFaceOp(featureOfSession(session, 'x')); } catch (cause) { return cause instanceof Error ? cause.message : String(cause); }
  return collapseReason(session);
}
// Offset Face: the collapse records of the selected faces (face-ops.js offsetLimits), from the model before the step.
const collapsesOf = (session) => faceRecords(session).map((face) => face.collapse ?? null);
// Why the typed or dragged distance collapses a selected face ('' when it does not, and for the other commands): a bore offset
// to zero radius is refused at once, before the kernel is asked, rather than wrapped through its axis.
export function collapseReason(session, format) {
  if (session?.type !== 'offset-face') return '';
  return offsetCollapseReason(collapsesOf(session), featureOfSession(session, 'x').distance, format);
}
// A dragged distance, held just short of where a selected face would collapse (`step`: the drag's snap step).
export const clampedDistance = (session, value, step = 0) => (session?.type === 'offset-face' ? clampOffsetDistance(value, collapsesOf(session), step) : value);
// Same body and selection (values may lag one pending preview, so typing never flashes the unchanged model).
const groupIndices = (feature) => feature.bodyFaces?.map((group) => [group.body, group.faces.map((face) => face.index)]);
export const samePicture = (a, b) => Boolean(a && b) && a.type === b.type && a.body === b.body &&
  JSON.stringify([a.faces?.map((face) => face.index), groupIndices(a), a.bodies, a.pull, a.tool, a.sides, a.kind]) === JSON.stringify([b.faces?.map((face) => face.index), groupIndices(b), b.bodies, b.pull, b.tool, b.sides, b.kind]);

// ---- Picking --------------------------------------------------------------------------------------
// A face of the frozen model toggles in the face list. All faces belong to one solid body (Move Face: to any solid bodies); a face
// of another body starts over on that body when nothing is selected yet, and is refused otherwise.
export function pickFace(session, face) {
  if (!face || !Number.isInteger(face.index)) return { ...session, notice: '' };
  if (face.kind === 'mesh' || face.kind === 'surface' || (session.inputMesh && !isSolidBody(session.inputMesh, face.body))) return { ...session, notice: 'Pick faces of an exact solid body: a mesh or an open surface cannot be changed.' };
  let reference;
  try { reference = { ...shellFaceReference(face), body: face.body }; } catch { return { ...session, notice: 'That face cannot be selected.' }; }
  const anyBody = session.type === 'move-face';
  if (session.faces.length && face.body !== session.body && !anyBody) return { ...session, notice: 'Select faces of one body at a time.' };
  const at = session.faces.findIndex((item) => item.index === reference.index && item.body === face.body);
  const faces = at >= 0 ? session.faces.filter((_, index) => index !== at) : [...session.faces, reference];
  // Move Face's `body` is the body of its first face (the single-body form's body).
  return { ...session, faces, body: faces.length ? (anyBody ? faces[0].body : face.body) : '', notice: '' };
}
// A body (canvas or Browser) toggles in the body list (Scale, Remove).
export function pickBody(session, id) {
  if (typeof id !== 'string' || !id) return { ...session, notice: '' };
  if (session.type === 'scale' && session.inputMesh && find(session.inputMesh, id)?.kind === 'mesh') return { ...session, notice: 'A mesh body cannot be scaled exactly; convert it to a solid first.' };
  const bodies = session.bodies.includes(id) ? session.bodies.filter((item) => item !== id) : [...session.bodies, id];
  return { ...session, bodies, notice: '' };
}
// Draft's pull direction: an origin plane, a construction plane or a flat face (as a plane reference). `name`: the persistent name
// of the face a fixed plane was picked on (pullNameOfFace), stored beside it as `pullName` so the pull direction follows the face.
export function pickPull(session, ref, label, name = null) {
  const same = JSON.stringify(session.pull) === JSON.stringify(ref);
  return { ...session, pull: same ? null : structuredClone(ref), pullName: same || !name ? null : structuredClone(name), pullLabel: same ? '' : label, field: same ? 'pull' : 'faces', notice: '' };
}
// A flat face as a plane reference: its primitive face when it has one (so it follows upstream edits), else a fixed plane.
export const planeRefOfFace = (face) => (face?.ref ? { face: structuredClone(face.ref) } : face?.plane ? { frame: structuredClone(face.plane) } : null);
// The name a fixed plane picked on a named face keeps (with its body, face-names.js), or null (a primitive's face follows it already).
export const pullNameOfFace = (face) => (!face?.ref && face?.plane ? storedFaceName(face.name, face.body) ?? null : null);
// Split Face's tool: a plane reference, an exact face, or a sketch.
export function pickTool(session, tool) {
  const same = JSON.stringify(session.tool) === JSON.stringify(tool);
  return { ...session, tool: same ? null : structuredClone(tool), notice: '' };
}
export const toolOfFace = (face) => ({ kind: 'face', body: face.body, index: face.index, center: [...face.center], ...(face.ref ? { source: structuredClone(face.ref) } : {}), ...(face.name ? { name: storedFaceName(face.name) } : {}) });
// `at`: an optional point reference (a construction point) the scale point then follows.
export function pickPoint(session, point, label, at = null) {
  return { ...session, point: [...point], pointLabel: label, at: at ? structuredClone(at) : null, notice: '' };
}
export const clearField = (session, field) => ({
  ...session, field, notice: '',
  ...(field === 'faces' ? { faces: [], body: '' } : field === 'bodies' ? { bodies: [] } : field === 'pull' ? { pull: null, pullName: null, pullLabel: '' } : field === 'tool' ? { tool: null } : field === 'point' ? { point: [0, 0, 0], pointLabel: 'Origin', at: null } : {}),
});

// Pre-selection when the command starts: selected faces fill the face list, selected bodies the body list.
export function seedSession(type, { mesh, faces = [], bodies = [] }) {
  let session = newModifySession(type, { inputMesh: mesh });
  if (MODIFY_COMMANDS[type].fields.includes('faces')) {
    for (const face of faces) session = pickFace(session, face);
    if (session.faces.length && (type === 'split-face' || type === 'replace-face')) session.field = 'tool';
    if (!session.faces.length && type !== 'draft' && bodies.length === 1 && isSolidBody(mesh, bodies[0])) session.body = '';
  }
  if (MODIFY_COMMANDS[type].fields.includes('bodies')) {
    const picked = bodies.length ? bodies : [...new Set(faces.map((face) => face.body))];
    for (const id of picked) if (find(mesh, id)) session = pickBody(session, id);
    if (session.bodies.length && type === 'scale') session.field = 'point';
  }
  return { ...session, notice: '' };
}

// ---- Display --------------------------------------------------------------------------------------
// The face records of the frozen model the session's faces point at (missing ones are left out).
export const faceRecords = (session) => (session.inputMesh ? session.faces.map((face) => resolveFace(session.inputMesh, face.body, face)).filter(Boolean) : []);
export function fieldLabel(session, field, { bodyName = (id) => id, nameOf = (id) => id } = {}) {
  if (field === 'faces') return session.faces.length ? `${session.faces.length} ${session.faces.length === 1 ? 'face' : 'faces'}` : 'Select';
  if (field === 'bodies') return session.bodies.length ? (session.bodies.length === 1 ? bodyName(session.bodies[0]) : `${session.bodies.length} bodies`) : 'Select';
  if (field === 'pull') return session.pull ? (session.pull.construction ? nameOf(session.pull.construction) : session.pullLabel || 'Plane') : 'Select';
  if (field === 'point') return session.pointLabel || 'Point';
  if (field === 'tool') {
    const tool = session.tool;
    if (!tool) return 'Select';
    if (tool.kind === 'plane') return tool.ref.origin ? `${tool.ref.origin} plane` : tool.ref.construction ? nameOf(tool.ref.construction) : 'Face plane';
    if (tool.kind === 'face') return `${bodyName(tool.body)} face`;
    return nameOf(tool.sketch);
  }
  return '';
}
