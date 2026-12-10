// Which support a viewport click chooses from what lies under the pointer (viewport.js pickSupport).
//   face: { face, distance } | null  the body face record hit first (face.plane only for a flat face)
//   origin: { name, distance } | null, construction: { id, plane, distance } | null  the nearest patch of each kind
// Default: the nearest of face, construction patch and origin patch; a curved face in front yields null.
// planesFirst: the patches are drawn through bodies, so a patch under the pointer wins over any face (Section Analysis).
// facesOnly: the patches are ignored; only a flat face is chosen (Section Analysis with Shift held).
// Between patches the nearer wins, a construction patch on a tie.
// -> { kind: 'face', face } | { kind: 'construction', id, plane } | { kind: 'origin', name } | null
export function chooseSupport({ face = null, origin = null, construction = null } = {}, { planesFirst = false, facesOnly = false } = {}) {
  const flat = face?.face?.plane ? { kind: 'face', face: face.face } : null;
  if (facesOnly) return flat;
  const plane = construction && construction.distance <= (origin?.distance ?? Infinity) ? { kind: 'construction', id: construction.id, plane: construction.plane }
    : origin ? { kind: 'origin', name: origin.name } : null;
  if (planesFirst) return plane ?? flat;
  const nearest = Math.min(origin?.distance ?? Infinity, construction?.distance ?? Infinity);
  return face && face.distance <= nearest + 1e-6 * Math.max(1, nearest) ? flat : plane;
}

// The options of every other plane pick (a sketch plane, a box or construction plane support...): nearest by default, and with
// Shift held the patches first. The origin and construction patches are drawn through bodies, so Shift picks a plane a body covers
// (a part sitting on the origin corner hides all three origin planes) now that the Browser has no origin plane rows.
export const supportPickOptions = (shiftKey) => (shiftKey ? { planesFirst: true } : {});
