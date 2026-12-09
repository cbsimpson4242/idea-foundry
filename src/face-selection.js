// Idle face selection, Fusion style. Pure helpers: no DOM, viewport or kernel.
//
// A selected face is remembered by a key that survives re-tessellation: a flat face by its
// guarded exact index and center when available; legacy records use the plane. A curved face
// by its body and rounded bounds. Keys whose face no longer exists are dropped.
import { frameOf } from './frames.js';

const round = (value) => Math.round(value * 1e4) / 1e4;

export function faceKey(face) {
  if (!face) return null;
  if (Number.isInteger(face.index) && face.index >= 0 && Array.isArray(face.center) && face.center.length === 3 && face.center.every(Number.isFinite)) {
    return `${face.body}|face|${face.index}|${face.center.map(round).join(',')}`;
  }
  if (face.plane) {
    const { normal, origin } = frameOf(face.plane);
    const distance = normal.reduce((sum, value, axis) => sum + value * origin[axis], 0);
    return `${face.body}|plane|${[...normal, distance].map(round).join(',')}`;
  }
  const { min, max } = face.bounds;
  return `${face.body}|curved|${[...min, ...max].map(round).join(',')}`;
}

// key -> first face record with that key, worked out once per face list (a mesh's own, which never changes in place).
const keyMaps = new WeakMap();
export function facesByKey(faces) {
  let byKey = keyMaps.get(faces);
  if (byKey) return byKey;
  byKey = new Map();
  for (const face of faces) {
    const key = faceKey(face);
    if (!byKey.has(key)) byKey.set(key, face);
  }
  keyMaps.set(faces, byKey);
  return byKey;
}

// Face records (first piece of each) for the keys still present in `faces`, in key order.
export function resolveSelection(keys, faces) {
  const byKey = facesByKey(faces);
  return keys.filter((key) => byKey.has(key)).map((key) => byKey.get(key));
}

// Next selection after a click: on a face (`key`) or empty space (`key` null). A plain
// click replaces the selection; Ctrl/Shift/Cmd (`additive`) toggles that face in or out
// and leaves the rest alone. Clicking empty space clears, unless additive.
export function clickSelection(keys, key, additive = false) {
  if (!key) return additive ? keys : [];
  if (!additive) return [key];
  return keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key];
}
