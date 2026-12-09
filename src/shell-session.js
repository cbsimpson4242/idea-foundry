// Shell command session: pure data and geometry helpers, no DOM, viewport, editor or kernel.
//
// A session is { field, body, faces, direction, kind, tangentChain, texts: { inside, outside }, notice, inputMesh,
// inputRevision, drag }. `faces` are exact face references (shell.js shellFaceReference) into `inputMesh`, the model
// as it was BEFORE the shell: the preview removes the picked faces, so they can only be picked, shown and
// re-resolved on that frozen mesh. An empty `faces` with a body means a closed, hollow body.
import { faceKey } from './face-selection.js';
import { MIN_SHELL_THICKNESS, shellFaceReference } from './shell.js';
import { expressionRecorder, fieldNumber } from './expression-field.js';

export const DEFAULT_SHELL_THICKNESS = 2;
export const SHELL_FIELDS = ['faces', 'body'];
const FACE_MATCH = 1e-3;
const toNumber = (text) => fieldNumber(text, 'mm');
const sideActive = (direction, side) => direction === side || direction === 'both';
const sortFaces = (faces) => [...faces].sort((a, b) => a.index - b.index);
const textOf = (value) => String(Math.round(value * 1e6) / 1e6);

// One entry of the mesh's face list, exactly: body id plus the exact face's position in that body's face list.
export const faceId = (face) => `${face.body}|${face.index}`;
export const isShellFace = (face) => Boolean(face) && typeof face.body === 'string' && Number.isInteger(face.index) && face.index >= 0 &&
  Array.isArray(face.center) && face.center.length === 3 && face.center.every(Number.isFinite);
// Shell needs an exact solid: mesh and surface bodies cannot be hollowed.
export const isShellBody = (mesh, id) => {
  const body = mesh?.bodies?.find((item) => item.id === id);
  return Boolean(body) && body.kind !== 'mesh' && body.kind !== 'surface';
};

// `expressions` are the shell's stored expressions (parameters.js): a thickness field shows its expression.
export function newShellSession({ body = '', faces = [], direction = 'inside', kind = 'sharp', tangentChain = true, inside, outside, inputMesh = null, expressions = {} } = {}) {
  const usable = (value) => (Number.isFinite(value) && value >= MIN_SHELL_THICKNESS ? textOf(value) : textOf(DEFAULT_SHELL_THICKNESS));
  return {
    field: 'faces', body, faces: sortFaces(faces.map((face) => structuredClone(face))), direction, kind, tangentChain: Boolean(tangentChain),
    texts: { inside: expressions.insideThickness ?? usable(inside), outside: expressions.outsideThickness ?? usable(outside) },
    notice: '', inputMesh, inputRevision: 0, drag: null,
  };
}
export const sessionFromFeature = (feature, inputMesh = null) => newShellSession({
  body: feature.body, faces: feature.faces, direction: feature.direction, kind: feature.kind, tangentChain: feature.tangentChain,
  inside: feature.insideThickness, outside: feature.outsideThickness, inputMesh, expressions: feature.expressions ?? {},
});

// The feature a session stands for; thicknesses come from the typed texts (NaN while a text is empty or not a number). The side
// a direction does not use is saved as 0 so both fields always hold a finite, nonnegative number.
export function shellOfSession(session, id) {
  const r = expressionRecorder();
  const side = (name) => (sideActive(session.direction, name) ? r.num(`${name}Thickness`, session.texts[name]) : 0);
  return r.attach({
    ...(id === undefined ? {} : { id }), type: 'shell', body: session.body, faces: session.faces.map((face) => structuredClone(face)),
    direction: session.direction, insideThickness: side('inside'), outsideThickness: side('outside'), kind: session.kind, tangentChain: Boolean(session.tangentChain),
  });
}

// Is a preview of `preview` still the right picture for `candidate`? Selection and body must match exactly; thickness, direction
// and type may lag by one pending preview, so dragging a handle never flashes the unshelled model.
export const samePicture = (preview, candidate) => Boolean(preview && candidate) && preview.body === candidate.body &&
  JSON.stringify(preview.faces) === JSON.stringify(candidate.faces);

// ---- Picking --------------------------------------------------------------------------
// Faces belong to one body. Clicking a face toggles it; a face of another body starts a new selection on that body.
export function pickFace(session, face) {
  if (!isShellFace(face)) return { ...session, notice: 'That face cannot be shelled: pick a face of an exact solid.' };
  let reference;
  try { reference = shellFaceReference(face); } catch { return { ...session, notice: 'That face cannot be shelled: pick a face of an exact solid.' }; }
  if (session.inputMesh && !isShellBody(session.inputMesh, face.body)) return { ...session, notice: 'Shell needs an exact solid body, not a mesh or surface.' };
  if (session.body && session.body !== face.body) {
    return { ...session, body: face.body, faces: [reference], notice: 'Shell works on one body: the selection moved to the body you picked.' };
  }
  const has = session.faces.some((item) => item.index === face.index);
  const faces = has ? session.faces.filter((item) => item.index !== face.index) : sortFaces([...session.faces, reference]);
  return { ...session, body: face.body, faces, notice: '' };
}
// Picking a body (canvas in Body mode, or its Browser row) hollows the whole body with no opening; picking the chosen closed body again clears it.
export function pickBody(session, id) {
  if (typeof id !== 'string' || !id) return { ...session, notice: '' };
  if (session.inputMesh && !isShellBody(session.inputMesh, id)) return { ...session, notice: 'Shell needs an exact solid body, not a mesh or surface.' };
  if (session.body === id && !session.faces.length) return { ...session, body: '', notice: '' };
  return { ...session, body: id, faces: [], notice: '' };
}

// ---- Resolving references against the frozen input mesh ----------------------------------
// The mesh face record a stored reference points at, or null when the body no longer has that exact face where it was.
export function resolveFace(mesh, body, reference) {
  if (reference.source) {
    const matches = (mesh?.faces ?? []).filter(item => item.body === body && item.ref?.feature === reference.source.feature && item.ref?.normal === reference.source.normal);
    if (matches.length === 1) return matches[0];
  }
  const face = (mesh?.faces ?? []).find((item) => item.body === body && item.index === reference.index);
  if (!face || !Array.isArray(face.center)) return null;
  return face.center.every((value, axis) => Math.abs(value - reference.center[axis]) <= FACE_MATCH * Math.max(1, Math.abs(value))) ? face : null;
}
export const resolveFaces = (mesh, body, references) => references.map((reference) => resolveFace(mesh, body, reference));

// Idle face selection (coplanar pieces share a key) becomes exact faces: every piece of each selected face, on the first body.
export function exactFacesOf(records, mesh) {
  const found = [];
  const body = records.find(isShellFace)?.body;
  for (const record of records) {
    if (record.body !== body) continue;
    for (const face of mesh?.faces ?? []) {
      if (face.body === body && isShellFace(face) && !found.some((item) => item.index === face.index) &&
        (face.index === record.index || (record.plane && face.plane && faceKey(face) === faceKey(record)))) found.push(face);
    }
  }
  return found;
}

// ---- Handle placement ----------------------------------------------------------------------
// Where the thickness handles stand: on the face, at the triangle nearest its exact centre (a cylinder's centre lies on its axis, off
// the surface), pointing along that triangle's outward normal. Returns { point, normal } or null.
export function faceAnchor(mesh, face) {
  if (!mesh?.vertices || !mesh.triangles || !mesh.normals || !face || !(face.count > 0)) return null;
  const { vertices, triangles, normals } = mesh;
  let best = null;
  for (let at = face.start; at < face.start + face.count; at++) {
    const corners = [0, 1, 2].map((corner) => triangles[at * 3 + corner]);
    const centroid = [0, 1, 2].map((axis) => (vertices[corners[0] * 3 + axis] + vertices[corners[1] * 3 + axis] + vertices[corners[2] * 3 + axis]) / 3);
    const target = face.center ?? centroid;
    const distance = Math.hypot(...centroid.map((value, axis) => value - target[axis]));
    if (!best || distance < best.distance) best = { distance, centroid, corners };
  }
  if (!best) return null;
  const sum = [0, 1, 2].map((axis) => best.corners.reduce((total, vertex) => total + normals[vertex * 3 + axis], 0));
  const length = Math.hypot(...sum);
  if (length < 1e-9) return null;
  return { point: best.centroid, normal: sum.map((value) => value / length) };
}
// The largest face of a body by bounds: where a closed (openingless) shell puts its handles.
export function mainFace(mesh, body) {
  let best = null;
  for (const face of mesh?.faces ?? []) {
    if (face.body !== body || !isShellFace(face) || !(face.count > 0)) continue;
    const size = Math.hypot(...face.bounds.max.map((value, axis) => value - face.bounds.min[axis]));
    if (!best || size > best.size) best = { face, size };
  }
  return best?.face ?? null;
}
// Anchor for the session's handles: the first resolved picked face, else the body's main face.
export function handleAnchor(session) {
  const mesh = session.inputMesh;
  if (!mesh || !session.body) return null;
  const first = resolveFaces(mesh, session.body, session.faces).find(Boolean) ?? mainFace(mesh, session.body);
  return first ? faceAnchor(mesh, first) : null;
}

// Thickness handles for the gizmo: inside grows against the outward normal, outside along it. Only the sides the direction uses.
export function shellHandles(session, anchor, formatValue = String) {
  if (!anchor) return [];
  return ['inside', 'outside'].filter((side) => sideActive(session.direction, side)).map((side) => {
    const value = toNumber(session.texts[side]);
    const shown = Number.isFinite(value) ? Math.max(0, value) : 0;
    return {
      id: side, anchor: anchor.point, dir: anchor.normal.map((component) => (side === 'inside' ? -component : component)), value: shown,
      label: shown >= MIN_SHELL_THICKNESS ? `${side === 'inside' ? 'Inside' : 'Outside'} · ${formatValue(shown)} mm` : '',
    };
  });
}

// Setting a direction keeps both texts usable: a side that becomes active with an empty or tiny text takes the default.
export function withDirection(session, direction) {
  const texts = { ...session.texts };
  for (const side of ['inside', 'outside']) {
    if (sideActive(direction, side) && !(toNumber(texts[side]) >= MIN_SHELL_THICKNESS)) texts[side] = textOf(DEFAULT_SHELL_THICKNESS);
  }
  return { ...session, direction, texts };
}
