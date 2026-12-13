// What STEP and 3MF export share about instances (docs/INSTANCES.md, A3): which bodies of an export may be written as one shared
// part (STEP) or one shared mesh object (3MF) placed several times. Pure: no DOM, no OCCT.
//
// Bodies are grouped by evaluated instance identity, never by comparing geometry: the engine reports each instance body with its
// definition body and placement (instance-kernel.js: `instance: { of, place }`, `mesh.instances`). A definition and its instances
// form one family; within a family, bodies with the same appearance (body colour and face colours, by face index: a rigid
// placement keeps face order) form one group. A group of two or more bodies shares the geometry of its first body (its leader, the
// definition when it is written); every other member is placed by its placement relative to the leader. Bodies of another
// appearance form groups of their own, so no colour is lost. A Make Independent copy or a Move copy carries no instance record and
// so is never grouped. Each writer still checks that a member is faithfully its leader carried by that placement, and writes it as
// separate geometry when it is not.
import { compose, inverse, IDENTITY, moveOf, transformOfMove } from './joint-math.js';

const HEX = /^#[0-9a-f]{6}$/i;
const ROTATION_TOLERANCE = 1e-9;

// The placement the engine actually applied: kernel.js places an instance by moveOf(place) as a move, so the shape is carried by
// that move, rounded as it is (joint-math.js moveOf), not by the raw `place`.
export const appliedPlacement = (place) => transformOfMove(moveOf(place));

// Whether `place` ({ R, t }) is a finite rigid motion: R orthonormal with determinant +1 (no mirror, no scale).
export function isRigidPlacement(place) {
  const R = place?.R, t = place?.t;
  if (!Array.isArray(R) || R.length !== 3 || !Array.isArray(t) || t.length !== 3 || !t.every(Number.isFinite)) return false;
  if (!R.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))) return false;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const dot = R[0][i] * R[0][j] + R[1][i] * R[1][j] + R[2][i] * R[2][j];
      if (Math.abs(dot - (i === j ? 1 : 0)) > ROTATION_TOLERANCE) return false;
    }
  }
  const det = R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) - R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) + R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]);
  return Math.abs(det - 1) <= ROTATION_TOLERANCE;
}

// A body's appearance as one comparable value: its colour and its face colours ([index, #RRGGBB] pairs).
export function appearanceKey(color, faces = []) {
  const own = HEX.test(color ?? '') ? color.toUpperCase() : '';
  const list = [...faces].filter(([index, value]) => Number.isInteger(index) && HEX.test(value ?? '')).sort((a, b) => a[0] - b[0]);
  return `${own}|${list.map(([index, value]) => `${index}:${value.toUpperCase()}`).join(',')}`;
}

// The groups of shared geometry among `entries` (in the order they are written): each entry { id, of, place, appearance } where
// `of` is the definition body of an instance (null for any other body) and `place` its placement from the definition ({ R, t });
// a definition itself has `of` null. Returns [{ leader, members: [{ id, relative }] }] for each group of two or more bodies, in the
// order of their leaders, where `relative` ({ R, t }) carries the leader onto the member (the leader's own is the identity).
// Placements that are not rigid motions are not grouped.
export function placementGroups(entries) {
  const definitions = new Set(entries.filter((entry) => entry.of).map((entry) => entry.of));
  const groups = new Map();
  const order = [];
  for (const entry of entries) {
    // A definition belongs to its own family; an instance to its definition's.
    const family = entry.of ?? entry.id;
    const placed = entry.of ? entry.place : IDENTITY;
    if (entry.of && !isRigidPlacement(entry.place)) continue;
    // A body that is neither an instance nor the definition of a written instance has no family to share.
    if (!entry.of && !definitions.has(entry.id)) continue;
    const key = `${family}\u0000${entry.appearance ?? ''}`;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key).push({ id: entry.id, applied: entry.of ? appliedPlacement(placed) : IDENTITY });
  }
  const out = [];
  for (const key of order) {
    const members = groups.get(key);
    if (members.length < 2) continue;
    const [leader] = members;
    const back = inverse(leader.applied);
    out.push({ leader: leader.id, members: members.map((member) => ({ id: member.id, relative: member === leader ? IDENTITY : compose(member.applied, back) })) });
  }
  return out;
}

// The instance records of an export mesh or model (`mesh.instances`: [{ body, of, place }], place { R, t } or a move { t, r, pivot }),
// as a Map body -> { of, place: { R, t } }.
export function instanceMap(instances) {
  const map = new Map();
  for (const item of instances ?? []) {
    if (!item || typeof item.body !== 'string' || typeof item.of !== 'string') continue;
    const place = item.place?.R ? item.place : item.place?.r ? transformOfMove(item.place) : null;
    if (place) map.set(item.body, { of: item.of, place });
  }
  return map;
}
