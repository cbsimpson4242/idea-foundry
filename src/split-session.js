// Split Body command session: pure data and rules, no DOM, viewport, editor or kernel.
//
// A session is { field, body, tool, angle, extend, notice, inputMesh, inputRevision, hover }. `field` says which pick stage is
// active ('body': the solid to split; 'tool': the splitting tool). `tool` is the stored tool of split.js (or null) and `angle`
// the typed text of an axis tool's angle. `inputMesh` is the model BEFORE the split: the body and the tool face are picked on
// it, because the preview has already divided the body and no longer contains the faces being picked.
import { expressionRecorder, fieldNumber } from './expression-field.js';
import { splitFaceReference } from './split.js';
import { resolveFace } from './shell-session.js';

export const SPLIT_FIELDS = ['body', 'tool'];
export const DEFAULT_SPLIT_ANGLE = '0';
const toNumber = (text) => fieldNumber(text, 'deg');
const textOf = (value) => String(Math.round(value * 1e6) / 1e6);
const find = (mesh, id) => mesh?.bodies?.find((body) => body.id === id);

// Only an exact solid can be split; a solid or an open surface can be a tool; a mesh is neither.
export const isSplittable = (mesh, id) => { const body = find(mesh, id); return Boolean(body) && body.kind !== 'mesh' && body.kind !== 'surface'; };
export const isToolBody = (mesh, id) => { const body = find(mesh, id); return Boolean(body) && body.kind !== 'mesh'; };

export function newSplitSession({ field, body = '', tool = null, angle, extend = true, inputMesh = null, expression = null } = {}) {
  const session = {
    field: field ?? (body ? 'tool' : 'body'), body, tool: tool ? structuredClone(tool) : null,
    angle: Number.isFinite(angle) ? textOf(angle) : DEFAULT_SPLIT_ANGLE, extend: Boolean(extend), notice: '', inputMesh, inputRevision: 0, hover: null,
  };
  if (tool?.kind === 'axis') session.angle = expression ?? textOf(tool.angle);
  return session;
}
export const sessionFromFeature = (feature, inputMesh = null) => newSplitSession({ field: 'tool', body: feature.body, tool: feature.tool, extend: feature.extend, inputMesh, expression: feature.expressions?.['tool.angle'] ?? null });

// A curved face is never extended: its effective Extend is off, whatever the checkbox remembers.
export const isCurvedFaceTool = (tool) => tool?.kind === 'face' && tool.planar === false;
export const effectiveExtend = (session) => (isCurvedFaceTool(session.tool) ? false : session.extend);

// The feature a session stands for; an axis angle comes from the typed text (NaN while empty or not a number).
export function splitOfSession(session, id) {
  const r = expressionRecorder();
  const tool = !session.tool ? undefined : session.tool.kind === 'axis' ? { ...structuredClone(session.tool), angle: r.num('tool.angle', session.angle, 'deg') } : structuredClone(session.tool);
  return r.attach({ ...(id === undefined ? {} : { id }), type: 'split', body: session.body, tool, extend: effectiveExtend(session) });
}
// Is a preview of `preview` still the right picture for `candidate`? Body and tool must match exactly; the angle may lag by one
// pending preview, so typing never flashes the undivided model.
export const samePicture = (preview, candidate) => Boolean(preview && candidate) && preview.body === candidate.body &&
  Boolean(preview.extend) === Boolean(candidate.extend) && preview.tool?.kind === candidate.tool?.kind &&
  JSON.stringify({ ...preview.tool, angle: 0 }) === JSON.stringify({ ...candidate.tool, angle: 0 });

// ---- Picking --------------------------------------------------------------------------
// Picking the body to split (canvas or Browser). The same body again clears it. A tool body equal to the new target is dropped.
export function pickBody(session, id) {
  if (typeof id !== 'string' || !id) return { ...session, notice: '' };
  if (session.inputMesh && !isSplittable(session.inputMesh, id)) return { ...session, notice: 'Split Body needs an exact solid body: a mesh or an open surface cannot be split.' };
  if (session.body === id) return { ...session, body: '', field: 'body', notice: '' };
  const tool = session.tool?.kind === 'body' && session.tool.body === id ? null : session.tool;
  return { ...session, body: id, tool, field: 'tool', notice: tool === session.tool ? '' : 'The splitting tool was cleared: a body cannot split itself.' };
}
// A Browser row while the tool field is active chooses that whole body as the splitting tool.
export function pickToolBody(session, id) {
  if (typeof id !== 'string' || !id) return { ...session, notice: '' };
  if (id === session.body) return { ...session, notice: 'A body cannot split itself: choose another body as the splitting tool.' };
  if (session.inputMesh && !isToolBody(session.inputMesh, id)) return { ...session, notice: 'A mesh body cannot be a splitting tool: use a solid or surface body.' };
  if (session.tool?.kind === 'body' && session.tool.body === id) return { ...session, tool: null, notice: '' };
  return { ...session, tool: { kind: 'body', body: id }, notice: '' };
}
// A face of the frozen model (flat or curved) as the splitting tool.
export function pickToolFace(session, face) {
  if (face?.kind === 'mesh') return { ...session, notice: 'A mesh face cannot be a splitting tool: use a face of a solid or surface body.' };
  let tool;
  try { tool = splitFaceReference(face); } catch { return { ...session, notice: 'That face cannot be a splitting tool: pick a face of an exact solid or surface body.' }; }
  if (session.inputMesh && !isToolBody(session.inputMesh, face.body)) return { ...session, notice: 'A mesh face cannot be a splitting tool: use a face of a solid or surface body.' };
  const same = session.tool?.kind === 'face' && session.tool.body === tool.body && session.tool.index === tool.index;
  if (same) return { ...session, tool: null, notice: '' };
  return { ...session, tool, notice: tool.planar ? '' : 'A curved face is used exactly as picked: Extend Splitting Tool does not apply to it.' };
}
// An origin plane or a construction plane.
export function pickToolPlane(session, ref) {
  const same = session.tool?.kind === 'plane' && JSON.stringify(session.tool.ref) === JSON.stringify(ref);
  return { ...session, tool: same ? null : { kind: 'plane', ref: structuredClone(ref) }, notice: '' };
}
// A straight edge or an origin axis: the plane through it, turned by the typed angle (0 until the user types one).
export function pickToolAxis(session, axis) {
  const same = session.tool?.kind === 'axis' && JSON.stringify(session.tool.axis) === JSON.stringify(axis);
  const angle = toNumber(session.angle);
  return { ...session, tool: same ? null : { kind: 'axis', axis: structuredClone(axis), angle: Number.isFinite(angle) ? angle : 0 }, notice: same ? '' : 'An axis alone does not define a plane: set the Angle of the splitting plane about it.' };
}
export const clearBody = (session) => ({ ...session, body: '', field: 'body', notice: '' });
export const clearTool = (session) => ({ ...session, tool: null, field: 'tool', notice: '' });

// ---- Display ----------------------------------------------------------------------------
// The face record of the frozen model a face tool points at, or null when that exact face is gone.
export function toolFaceRecord(session) {
  const tool = session.tool;
  return tool?.kind === 'face' && session.inputMesh ? resolveFace(session.inputMesh, tool.body, tool) : null;
}
// What the Splitting Tool field shows. `nameOf(id)` names a construction plane, `bodyName(id)` a body.
export function toolLabel(tool, { nameOf = (id) => id, bodyName = (id) => id } = {}) {
  if (!tool) return 'Select';
  if (tool.kind === 'plane') return tool.ref.origin ? `${tool.ref.origin} plane` : tool.ref.construction ? nameOf(tool.ref.construction) : 'Face plane';
  if (tool.kind === 'axis') return tool.axis.axis ? `${tool.axis.axis.toUpperCase()} axis` : tool.axis.construction ? nameOf(tool.axis.construction) : 'Edge axis';
  if (tool.kind === 'face') return `${bodyName(tool.body)} ${tool.planar === false ? 'curved' : 'flat'} face`;
  return bodyName(tool.body);
}
// Pre-selection when the command starts: the first selected solid is the body, a second selected body is the splitting tool.
export function seedSession({ mesh, selection = [], face = null }) {
  const bodies = [...new Set(selection)].filter((id) => isSplittable(mesh, id));
  let session = newSplitSession({ body: bodies[0] ?? '', inputMesh: mesh });
  const second = selection.find((id) => id !== bodies[0] && isToolBody(mesh, id));
  if (face) session = pickToolFace(session, face);
  else if (second && bodies[0]) session = pickToolBody(session, second);
  return { ...session, notice: face && session.tool ? session.notice : '' };
}
