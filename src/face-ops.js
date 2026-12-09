// Face-level Modify commands (Fusion: Modify > Offset Face, Draft, Scale, Split Face, Replace Face, Delete, Remove). Pure data, no DOM or kernel.
//
//   { id, type: 'offset-face', body, faces: [faceRef], distance }
//       moves the faces along their own normals by a signed distance (positive = out of the body); neighbours extend or trim.
//   { id, type: 'draft', body, faces: [faceRef], pull: planeRef, angle, flip?, sides: 'one' | 'two' | 'symmetric', angle2? }
//       Fixed Plane draft: the pull direction is the plane's normal (flipped by `flip`), the plane is the neutral plane where the
//       faces keep their place, and each face leans `angle` degrees (positive: the body narrows along the pull direction). Two
//       Sides splits the faces at the plane and leans the far side by `angle2`; Symmetric uses `angle` on both sides.
//   { id, type: 'scale', bodies: [id], point: [x, y, z], pointLabel?, kind: 'uniform' | 'non-uniform', factor?, factors? }
//       about a fixed point; uniform `factor`, or X/Y/Z `factors` (non-uniform turns analytic surfaces into B-splines).
//   { id, type: 'split-face', body, faces: [faceRef], tool, extend }
//       tool: { kind: 'plane', ref } (origin/construction plane or flat face as a plane) | { kind: 'face', body, index, center,
//       source? } (an exact face of any body; `extend` grows it past its edges) | { kind: 'sketch', sketch } (the curves of a sketch,
//       projected along the sketch normal).
//   { id, type: 'delete-face', body, faces: [faceRef] }
//       deletes the faces and heals the gap by extending the neighbours (defeaturing: a fillet, a hole, a boss).
//   { id, type: 'replace-face', body, faces: [faceRef], tool }
//       replaces the faces by a target: tool { kind: 'plane', ref } or { kind: 'face', body, index, center, source? } (any body's
//       face, extended past its edges); the neighbours extend or trim to meet it.
//   { id, type: 'move-face', body, faces: [faceRef], translation: [dx, dy, dz], rotation?: { axis: [x, y, z], point: [x, y, z], angle } }
//       moves the faces rigidly (translated, then turned `angle` degrees about the axis through the point, right-handed); flat and
//       curved faces alike, the neighbours extend or trim to meet them (Fusion: Move with Faces selected).
//   { id, type: 'remove', bodies: [id] }
//       takes bodies out of the model from this point of the timeline on.
// A faceRef is the guarded exact face reference Shell uses ({ index, center, source? }; see shell.js), on the body before the step.
// `resolveFeatures` gives a draft its concrete `plane` and a plane split tool its `plane`.
import { isPlaneRef, isPointRef, resolvePoint, resolveSupport } from './construction.js';

export const FACE_OP_TYPES = ['offset-face', 'draft', 'scale', 'split-face', 'delete-face', 'replace-face', 'move-face', 'remove'];
export const isFaceOp = (feature) => FACE_OP_TYPES.includes(feature?.type);
export const DRAFT_SIDES = ['one', 'two', 'symmetric'];
export const SCALE_KINDS = ['uniform', 'non-uniform'];
export const MAX_FACE_OP_FACES = 128;
export const MAX_DRAFT_ANGLE = 89;
export const MIN_SCALE = 1e-4;
const SOURCE_NORMALS = new Set(['+x', '-x', '+y', '-y', '+z', '-z', '+r', '-r', '+u', '-u', '+n', '-n', 'free']);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isId = (value) => typeof value === 'string' && value.length > 0;
const LABELS = { 'offset-face': 'Offset Face', draft: 'Draft', scale: 'Scale', 'split-face': 'Split Face', 'delete-face': 'Delete Face', 'replace-face': 'Replace Face', 'move-face': 'Move Face', remove: 'Remove' };
export const faceOpLabel = (type) => LABELS[type] ?? type;

export function validateFaceRefs(faces, what = 'faces') {
  if (!Array.isArray(faces) || !faces.length) throw new Error(`Select the ${what}.`);
  if (faces.length > MAX_FACE_OP_FACES) throw new Error(`Select at most ${MAX_FACE_OP_FACES} faces.`);
  const seen = new Set();
  for (const face of faces) {
    if (!Number.isInteger(face?.index) || face.index < 0 || !isVector(face.center) || seen.has(face.index)) throw new Error('A face reference is invalid or repeated.');
    if (face.source !== undefined && (!isId(face.source?.feature) || !SOURCE_NORMALS.has(face.source.normal))) throw new Error('A face source is invalid.');
    seen.add(face.index);
  }
}
const validateBodies = (bodies, what) => {
  if (!Array.isArray(bodies) || !bodies.length || bodies.some((id) => !isId(id)) || new Set(bodies).size !== bodies.length) throw new Error(`Select the ${what}.`);
};

export function validateFaceOp(feature) {
  if (!isFaceOp(feature)) throw new Error('Unknown Modify step.');
  const { type } = feature;
  if (type === 'remove') { validateBodies(feature.bodies, 'bodies to remove'); return; }
  if (type === 'scale') {
    validateBodies(feature.bodies, 'bodies to scale');
    if (!isVector(feature.point)) throw new Error('Select the point to scale about.');
    if (feature.pointLabel !== undefined && typeof feature.pointLabel !== 'string') throw new Error('The scale point label is invalid.');
    // `at`: the point is a reference (a construction point, a vertex or a sketch point) that `point` follows.
    if (feature.at !== undefined && !isPointRef(feature.at)) throw new Error('The scale point must be a construction point, a vertex or a sketch point.');
    if (!SCALE_KINDS.includes(feature.kind)) throw new Error('Choose Uniform or Non Uniform scale.');
    if (feature.kind === 'uniform') {
      if (!Number.isFinite(feature.factor) || feature.factor < MIN_SCALE) throw new Error(`The scale factor must be at least ${MIN_SCALE}.`);
    } else if (!Array.isArray(feature.factors) || feature.factors.length !== 3 || feature.factors.some((value) => !Number.isFinite(value) || value < MIN_SCALE)) {
      throw new Error(`Each X, Y and Z scale factor must be at least ${MIN_SCALE}.`);
    }
    return;
  }
  if (!isId(feature.body)) throw new Error('Select the faces of a solid body.');
  if (type === 'offset-face') {
    validateFaceRefs(feature.faces, 'faces to offset');
    if (!Number.isFinite(feature.distance) || feature.distance === 0) throw new Error('The offset distance must be a non-zero number.');
    return;
  }
  if (type === 'delete-face') { validateFaceRefs(feature.faces, 'faces to delete'); return; }
  if (type === 'move-face') {
    validateFaceRefs(feature.faces, 'faces to move');
    if (!isVector(feature.translation)) throw new Error('The move distances must be numbers.');
    const r = feature.rotation;
    if (r !== undefined && (!r || !isVector(r.axis) || !(Math.hypot(...r.axis) > 0) || !isVector(r.point) || !Number.isFinite(r.angle) || Math.abs(r.angle) > 360)) throw new Error('The rotation needs an axis, a point and an angle of at most 360°.');
    if (!(Math.hypot(...feature.translation) > 0) && !(r && Math.abs(r.angle) > 0)) throw new Error('Move the faces: enter a distance or an angle.');
    return;
  }
  if (type === 'draft') {
    validateFaceRefs(feature.faces, 'faces to draft');
    if (!isPlaneRef(feature.pull)) throw new Error('Select the pull direction: an origin plane, a construction plane or a flat face.');
    if (!DRAFT_SIDES.includes(feature.sides)) throw new Error('Choose One Side, Two Sides or Symmetric.');
    if (feature.flip !== undefined && typeof feature.flip !== 'boolean') throw new Error('Flip must be on or off.');
    const angles = feature.sides === 'two' ? [feature.angle, feature.angle2] : [feature.angle];
    if (angles.some((value) => !Number.isFinite(value) || value === 0 || Math.abs(value) > MAX_DRAFT_ANGLE)) throw new Error(`The draft angle must be non-zero and at most ${MAX_DRAFT_ANGLE}°.`);
    return;
  }
  if (type === 'replace-face') {
    validateFaceRefs(feature.faces, 'faces to replace');
    validateTool(feature.tool, false, 'Select the target: a plane or a face of any body.');
    return;
  }
  if (type === 'split-face') {
    validateFaceRefs(feature.faces, 'faces to split');
    if (typeof feature.extend !== 'boolean') throw new Error('Extend Splitting Tool must be on or off.');
    validateTool(feature.tool, true, 'Select a splitting tool: a plane, a face or sketch curves.');
  }
}
function validateTool(tool, sketches, missing) {
  if (!tool || typeof tool !== 'object') throw new Error(missing);
  if (tool.kind === 'plane') { if (!isPlaneRef(tool.ref)) throw new Error('The plane must be an origin plane, a construction plane or a flat face.'); }
  else if (tool.kind === 'face') {
    if (!isId(tool.body) || !Number.isInteger(tool.index) || tool.index < 0 || !isVector(tool.center)) throw new Error('The splitting face reference is invalid.');
    if (tool.source !== undefined && (!isId(tool.source?.feature) || !SOURCE_NORMALS.has(tool.source.normal))) throw new Error('The splitting face source is invalid.');
  } else if (sketches && tool.kind === 'sketch') { if (!isId(tool.sketch)) throw new Error('The splitting sketch reference is invalid.'); }
  else throw new Error(missing);
}

// The concrete planes a step needs, resolved against the features before it.
export function resolveFaceOp(feature, ctx) {
  validateFaceOp(feature);
  if (feature.type === 'draft') return { ...feature, plane: resolveSupport(feature.pull, ctx) };
  if (feature.type === 'scale' && feature.at !== undefined) return { ...feature, point: resolvePoint(feature.at, ctx) };
  if ((feature.type === 'split-face' || feature.type === 'replace-face') && feature.tool.kind === 'plane') return { ...feature, plane: resolveSupport(feature.tool.ref, ctx) };
  return feature;
}

const sorted = (key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item);
const recipe = (feature) => { const { id, name, timelineSuppressed, plane, ...rest } = feature; return JSON.stringify(rest, sorted); };
export const faceOpEqual = (a, b) => Boolean(a && b) && a.type === b.type && recipe(a) === recipe(b);

export function describeFaceOp(feature, format = String) {
  const count = (list, one, many) => `${list.length} ${list.length === 1 ? one : many}`;
  switch (feature.type) {
    case 'offset-face': return `Offset Face · ${format(feature.distance)} mm · ${count(feature.faces, 'face', 'faces')}`;
    case 'delete-face': return `Delete Face · ${count(feature.faces, 'face', 'faces')}`;
    case 'draft': {
      const angle = feature.sides === 'two' ? `${format(feature.angle)}° / ${format(feature.angle2)}°` : `${format(feature.angle)}°`;
      return `Draft · ${angle}${feature.sides === 'one' ? '' : feature.sides === 'two' ? ' · Two Sides' : ' · Symmetric'} · ${count(feature.faces, 'face', 'faces')}`;
    }
    case 'scale': return `Scale · ${feature.kind === 'uniform' ? `× ${format(feature.factor)}` : `× ${feature.factors.map(format).join(', ')}`} · ${count(feature.bodies, 'body', 'bodies')}`;
    case 'split-face': {
      const tool = feature.tool.kind === 'plane' ? (feature.tool.ref.origin ? `${feature.tool.ref.origin} plane` : 'Plane') : feature.tool.kind === 'face' ? 'Face' : 'Sketch';
      return `Split Face · ${tool} · ${count(feature.faces, 'face', 'faces')}`;
    }
    case 'replace-face': {
      const tool = feature.tool.kind === 'plane' ? (feature.tool.ref.origin ? `${feature.tool.ref.origin} plane` : 'Plane') : 'Face';
      return `Replace Face · ${tool} · ${count(feature.faces, 'face', 'faces')}`;
    }
    case 'move-face': {
      const parts = [];
      if (Math.hypot(...feature.translation) > 0) parts.push(`Δ ${feature.translation.map(format).join(', ')} mm`);
      if (feature.rotation && feature.rotation.angle) parts.push(`${format(feature.rotation.angle)}°`);
      return `Move Face · ${parts.join(' · ')} · ${count(feature.faces, 'face', 'faces')}`;
    }
    case 'remove': return `Remove · ${count(feature.bodies, 'body', 'bodies')}`;
    default: return LABELS[feature.type] ?? 'Modify';
  }
}
