import { formatMm } from './box-params.js';
import { MIN_ROUND_SIZE } from './round.js';
import { ROUND_FIRST_SIZE } from './round-drag.js';

// The size a new Fillet / Chamfer opens with. Pure: no DOM.
//
// A new round (F, the ribbon, Modify menu, Press Pull on an edge, the palette or radial menu), and a new edge set, starts small:
// 1 mm, the first rung of the handle drag (round-drag.js), so the preview is a small round and a drag carries on from it. It
// never starts at the size of an earlier round, which on another edge can be far too large (an 18.5 mm fillet remembered from a
// big part opened on a 1.5 mm wall). Re-editing a round opens it with its own stored sizes, which this module never touches.
//
// When 1 mm will not fit, the start is smaller:
//   - no more than ROUND_START_SHARE of the narrowest face beside a picked edge (a fillet or chamfer of both edges of a thin wall
//     must leave some of the wall between them), measured across the face away from the edge on the model before the round;
//   - and when the kernel still refuses the start, the next of ROUND_START_FALLBACKS that is smaller is tried (main.js), as long
//     as the size has not been set by hand.
// The face width is read from the display mesh of the faces beside the edge. That only picks a starting value: the round itself
// is built and checked by OpenCascade like any other size.
export const ROUND_START_SIZE = ROUND_FIRST_SIZE;
export const ROUND_START_SHARE = 0.4;
export const ROUND_START_FALLBACKS = [0.5, 0.2, 0.1];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

// How far a face of `mesh` (a kernel mesh: vertices, triangles, faces [{ body, index, start, count }]) reaches from `origin`
// along the unit direction `dir`: the largest distance of its vertices along it, or NaN when the face is not in the mesh.
export function faceReach(mesh, face, origin, dir) {
  if (!face || !mesh?.vertices || !mesh?.triangles) return Number.NaN;
  let reach = -Infinity;
  for (let triangle = face.start; triangle < face.start + face.count; triangle++) {
    for (let corner = 0; corner < 3; corner++) {
      const vertex = mesh.triangles[triangle * 3 + corner] * 3;
      const along = (mesh.vertices[vertex] - origin[0]) * dir[0] + (mesh.vertices[vertex + 1] - origin[1]) * dir[1] + (mesh.vertices[vertex + 2] - origin[2]) * dir[2];
      if (along > reach) reach = along;
    }
  }
  return Number.isFinite(reach) ? reach : Number.NaN;
}

// The room an edge record (kernel edgeRecords: m, u, k, faces, body) leaves for a round's size: for each of the two faces beside
// it, how far that face runs away from the edge along its own direction `u`, divided by how far the round reaches along that face
// per mm of size (a fillet's `k`, a chamfer's 1). The record says which two faces meet at the edge and the two directions, not
// which direction belongs to which face: each face goes with the direction it runs further along. Infinity when unknown.
export function edgeRoom(record, mesh, kind = 'fillet', faceOf = null) {
  if (!record || !isVector(record.m) || !Array.isArray(record.u) || record.u.length !== 2 || !record.u.every(isVector) || !Array.isArray(record.faces) || record.faces.length !== 2) return Infinity;
  const find = faceOf ?? ((body, index) => (mesh?.faces ?? []).find((face) => face.body === body && face.index === index));
  const faces = record.faces.map((index) => find(record.body, index));
  if (faces.some((face) => !face)) return Infinity;
  const units = record.u.map((u) => { const length = Math.sqrt(dot(u, u)); return length > 1e-12 ? u.map((value) => value / length) : null; });
  if (units.some((unit) => !unit)) return Infinity;
  const reach = faces.map((face) => units.map((unit) => faceReach(mesh, face, record.m, unit)));
  if (reach.flat().some((value) => !Number.isFinite(value))) return Infinity;
  const widths = reach[0][0] + reach[1][1] >= reach[0][1] + reach[1][0] ? [reach[0][0], reach[1][1]] : [reach[0][1], reach[1][0]];
  const per = kind === 'fillet' && Number.isFinite(record.k) && record.k > 0 ? record.k : 1;
  return Math.max(0, Math.min(...widths)) / per;
}

// The start size for the picked edges `records` of a new round of `kind` on `mesh` (the model before the round): 1 mm, or less
// where a face beside an edge is narrow, rounded down to a tenth of a millimetre and never below MIN_ROUND_SIZE. With no edges
// yet (a command opened with nothing selected) it is 1 mm.
export function roundStartSize(records, mesh, kind = 'fillet') {
  const byFace = new Map((mesh?.faces ?? []).map((face) => [`${face.body}|${face.index}`, face]));
  const faceOf = (body, index) => byFace.get(`${body}|${index}`);
  let room = Infinity;
  for (const record of records ?? []) room = Math.min(room, edgeRoom(record, mesh, kind, faceOf));
  const size = Math.min(ROUND_START_SIZE, ROUND_START_SHARE * room);
  if (size >= ROUND_START_SIZE) return ROUND_START_SIZE;
  const tenths = Math.floor(size * 10 + 1e-9) / 10;
  return Math.max(MIN_ROUND_SIZE, tenths);
}

// The next smaller start to try when the kernel refuses `size`, or null when there is none.
export function smallerRoundStart(size) {
  if (!Number.isFinite(size)) return null;
  return ROUND_START_FALLBACKS.find((value) => value < size - 1e-9) ?? null;
}

// The size texts { a, b, end, angle } a round session's set opens with. A made round (`made`: a re-edit, or a stored further
// edge set) shows its own sizes, as typed (`expressions`: the round's expressions of this set's inputs, by input name: size,
// size2, endSize, angle) or as stored; B shows A when the sizes are equal and the end radius A when it has none. A new one has
// no size yet (startedRoundTexts gives it the start size); the chamfer angle starts at 45°.
export function roundTexts(set, made, expressions = {}) {
  const size = expressions.size ?? formatMm(set.size);
  return {
    a: made ? size : '', b: made ? expressions.size2 ?? (set.size2 === undefined ? size : formatMm(set.size2)) : '',
    end: made && Number.isFinite(set.endSize) ? expressions.endSize ?? formatMm(set.endSize) : made ? size : '',
    angle: Number.isFinite(set.angle) ? expressions.angle ?? formatMm(set.angle) : '45',
  };
}

// `texts` with A at the start `size`, and B and the end radius too while they follow A (not `touched`: set on their own).
export function startedRoundTexts(texts, touched, size) {
  const text = formatMm(size);
  return { ...texts, a: text, ...(touched?.b ? {} : { b: text }), ...(touched?.end ? {} : { end: text }) };
}
