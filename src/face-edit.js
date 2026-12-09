import { validateFaceReference, faceReferenceEqual } from './face-reference.js';
import { frameOf, isValidPlane } from './frames.js';

// A face edit is a feature that changes one flat face of one body:
//   { id, type: 'face', body, plane, pivot, distance, tilt: [about right, about up] }
// `plane` is the face as it is when the edit starts (the kernel finds that face on the body),
// `pivot` is a point on it (where the gizmo sits), `distance` pushes it along its own normal
// (positive = out, like Extrude) and `tilt` turns it, in degrees, about its own horizontal
// (`right`) then vertical (`up`) axis through the pushed pivot. Pure maths, no DOM or kernel.
export const MAX_TILT = 85;
export const isFaceEdit = (feature) => feature?.type === 'face';

const RAD = Math.PI / 180;
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const same = (a, b) => a.every((value, index) => value === b[index]);

// Rodrigues: `vector` turned by `degrees` about the unit `axis`.
export function turn(vector, axis, degrees) {
  const c = Math.cos(degrees * RAD);
  const s = Math.sin(degrees * RAD);
  const k = cross(axis, vector);
  const d = dot(axis, vector);
  return vector.map((value, index) => value * c + k[index] * s + axis[index] * d * (1 - c));
}

// The face's outward normal after the tilt: about its right axis first, then its up axis.
export function faceEditNormal(plane, [about, around]) {
  const { right, up, normal } = frameOf(plane);
  return turn(turn(normal, right, about), up, around);
}

export function validateFaceEdit(edit) {
  validateFaceReference(edit?.faceRef);
  if (!edit || typeof edit.body !== 'string' || !edit.body) throw new Error('Face edit requires a body.');
  if (typeof edit.plane === 'string' || !isValidPlane(edit.plane)) throw new Error('Face edit requires a flat face.');
  if (!isVector(edit.pivot)) throw new Error('Face edit requires a pivot on the face.');
  if (!Number.isFinite(edit.distance) || !Array.isArray(edit.tilt) || edit.tilt.length !== 2 || !edit.tilt.every(Number.isFinite)) {
    throw new Error('Face edit requires a finite distance and finite tilt angles.');
  }
  const { normal } = frameOf(edit.plane);
  const tilted = faceEditNormal(edit.plane, edit.tilt);
  if (edit.tilt.some((degrees) => Math.abs(degrees) > MAX_TILT) || Math.acos(Math.max(-1, Math.min(1, dot(normal, tilted)))) > (MAX_TILT + 1e-9) * RAD) {
    throw new Error(`Face tilt is limited to ${MAX_TILT}°.`);
  }
}

export const isIdentityFaceEdit = (edit) => edit.distance === 0 && edit.tilt.every((value) => value === 0);
export const faceEditEqual = (a, b) => Boolean(a && b) && a.body === b.body && JSON.stringify(a.plane) === JSON.stringify(b.plane) &&
  faceReferenceEqual(a.faceRef,b.faceRef) && same(a.pivot, b.pivot) && a.distance === b.distance && same(a.tilt, b.tilt);
