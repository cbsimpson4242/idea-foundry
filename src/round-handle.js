// Which Fillet / Chamfer handles a round session shows, and where. Pure maths: no DOM, no kernel.
//
// One handle by default, as in Plasticity: it sits by the first edge of the active edge set, on the line that bisects the two
// faces meeting there, and points out of the material (the average of the two faces' outward normals). Dragging it outwards
// makes a fillet, back through the edge into the material a chamfer; its one value sets both sides of the edge. The line is a
// model direction, so what a drag means never depends on how the camera is turned, and one millimetre of size is one millimetre
// of travel along it, so the handle stays under the pointer (round-drag.js).
//
// Two handles, A and B, one along each face (A on the face that leaves the edge more horizontally, round-section.js orderFaces),
// when the round has two different sizes (an elliptical fillet) or its type needs two values (a Two Distances chamfer). Each
// sets the size along its own face. The panel keeps every option; this only decides what the canvas offers.

const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return l > 1e-12 ? v.map((x) => x / l) : null; };

// The unit direction out of the material, halfway between the two faces of an edge. `frame` is { u: [uA, uB], convex } (u: the
// directions the two faces leave the edge in); `d` (optional) is the edge record's unit direction into the material, used when
// the frame does not say whether the edge is convex. -> [x, y, z] or null when the faces are (nearly) opposite.
export function roundBisector(frame, d = null) {
  const u = frame?.u;
  if (Array.isArray(u) && u.length === 2) {
    const into = unit([u[0][0] + u[1][0], u[0][1] + u[1][1], u[0][2] + u[1][2]]);
    if (into) {
      // A convex edge's two faces enclose the material, so the wedge between them is material and outwards is away from it; a
      // concave edge's two faces enclose the empty corner, which is where outwards points.
      const convex = typeof frame.convex === 'boolean' ? frame.convex : Array.isArray(d) ? into[0] * d[0] + into[1] * d[1] + into[2] * d[2] > 0 : true;
      return convex ? into.map((x) => -x + 0) : into;
    }
  }
  return Array.isArray(d) && d.length === 3 ? unit(d.map((x) => -x)) : null;
}

// Does a session (its kind, chamferType, radiusType and the active set's size texts { a, b }) show the two handles A and B? Only
// a Constant fillet with two different sizes and a Two Distances chamfer do; every other round has the one bisector handle.
// `same(a, b)` says whether two size texts are the same size (the caller's parser; defaults to comparing the trimmed text).
export function roundShowsPair({ kind, chamferType, radiusType }, texts, same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim()) {
  if (kind === 'chamfer') return chamferType === 'two';
  if (radiusType !== 'constant') return false;
  return !same(texts?.a, texts?.b);
}

// The handles of the first edge that has a frame, as round-gizmo.js takes them. A handle's value is signed: a fillet's size, or
// minus a chamfer's. `sizes` is { a, b } in millimetres (NaN or missing: none yet); `pair` chooses A and B over the one handle.
//   single: [{ id: 'a', anchor, dir: the outward bisector (a unit vector), value, single: true }]
//   pair:   [{ id: 'a', ... dir: face A's direction × reach }, { id: 'b', ... }] (reach: a fillet radius's setback factor `k`)
export function roundHandleSpecs({ edges, frames, kind, sizes, pair }) {
  const at = (frames ?? []).findIndex(Boolean);
  const edge = at >= 0 ? edges?.[at] : null;
  if (!edge?.m) return [];
  const frame = frames[at];
  const magnitude = (id) => { const size = sizes?.[id]; return Number.isFinite(size) ? Math.max(0, size) : 0; };
  const signed = (id) => (kind === 'chamfer' ? -magnitude(id) : magnitude(id)) + 0;
  if (!pair) {
    const dir = roundBisector(frame, edge.d);
    return dir ? [{ id: 'a', anchor: edge.m, dir, value: signed('a'), size: magnitude('a'), single: true }] : [];
  }
  if (!Array.isArray(frame.u) || frame.u.length !== 2) return [];
  const reach = kind === 'fillet' ? frame.k ?? 1 : 1;
  return ['a', 'b'].map((id, index) => ({ id, anchor: edge.m, dir: frame.u[index].map((x) => x * reach), value: signed(id), size: magnitude(id), single: false }));
}
