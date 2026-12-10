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

// The unit direction of an edge at its handle's anchor, from its frame: the two faces leave the edge square to it (frame.u), so
// the edge runs along their cross product. The sign is arbitrary. -> [x, y, z] or null without a frame (or with opposite faces).
export function roundEdgeAlong(frame) {
  const u = frame?.u;
  if (!Array.isArray(u) || u.length !== 2) return null;
  const [p, q] = u;
  return unit([p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]);
}

// How many pixels a handle's disc sits out from its anchor along its line on screen when its size is zero. At least `min`, and
// far enough that the disc's centre is `clear` pixels from the edge's own line through the anchor, so the handle never lies on
// the edge it belongs to: a second click on that edge (a double-click selecting its tangent chain) still reaches the edge. The
// handle stays on its line, so where the line is seen close to the edge it moves further out, up to `max` (a line seen almost
// along the edge cannot leave it within reach). `line` and `along` are screen vectors ({ x, y }, any length) of the handle's
// direction and the edge's at the anchor; no `along`, or an edge seen end-on, keeps `min`. Depends only on the view, not on the
// size, so a drag never makes the handle jump.
export function roundHandleReach(line, along, { min, clear, max }) {
  const l = Math.hypot(line?.x ?? 0, line?.y ?? 0);
  const a = Math.hypot(along?.x ?? 0, along?.y ?? 0);
  if (l < 1e-9 || a < 1e-9) return min;
  const sine = Math.abs(line.x * along.y - line.y * along.x) / (l * a);
  return Math.min(max, Math.max(min, sine > 1e-9 ? clear / sine : max));
}

// Does a session (its kind, chamferType, radiusType and the active set's size texts { a, b }) show the two handles A and B? Only
// a Constant fillet with two different sizes and a Two Distances chamfer do; every other round has the one bisector handle.
// `same(a, b)` says whether two size texts are the same size (the caller's parser; defaults to comparing the trimmed text).
// `split`: a Constant fillet whose B is being given its own size (B set on its own, or its typed field opened with Tab) shows A
// and B even while the two sizes are still the same, so B can be reached and set without A changing with it.
export function roundShowsPair({ kind, chamferType, radiusType }, texts, same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim(), split = false) {
  if (kind === 'chamfer') return chamferType === 'two';
  if (radiusType !== 'constant') return false;
  return split || !same(texts?.a, texts?.b);
}

// Where on an edge a click landed, from its display samples (`points`: a flat world-space list x, y, z, x, y, z, ...) and a
// projection to the screen (`project(world) -> { x, y }`): the point of the polyline nearest the click on screen, taken back into
// the model along its segment, and that segment's unit direction. Only places a handle: nothing is measured from it.
//   -> { point: [x, y, z], tangent: [x, y, z] } or null (fewer than two samples, or a click that is not a point)
export function nearestOnEdge(points, project, at) {
  if (!Array.isArray(points) || points.length < 6 || !Number.isFinite(at?.x) || !Number.isFinite(at?.y)) return null;
  let best = null;
  for (let i = 0; i + 5 < points.length; i += 3) {
    const p = points.slice(i, i + 3), q = points.slice(i + 3, i + 6);
    const tangent = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
    if (!tangent) continue;
    const sp = project(p), sq = project(q);
    const dx = sq.x - sp.x, dy = sq.y - sp.y;
    const length2 = dx * dx + dy * dy;
    const t = length2 > 1e-12 ? Math.min(1, Math.max(0, ((at.x - sp.x) * dx + (at.y - sp.y) * dy) / length2)) : 0;
    const gap = Math.hypot(sp.x + dx * t - at.x, sp.y + dy * t - at.y);
    if (!best || gap < best.gap) best = { gap, point: p.map((value, axis) => value + (q[axis] - value) * t), tangent };
  }
  return best ? { point: best.point, tangent: best.tangent } : null;
}

// A vector turned by the smallest rotation that takes the unit direction `from` onto `to` (Rodrigues). An edge's tangent has no
// sign of its own, so `to` is first flipped to the side of `from`. Turning the face directions measured at an edge's midpoint by
// the turn of its tangent gives them where the edge was clicked: exactly for a circle (it turns about its own axis), closely for
// other smooth edges. Parallel tangents leave `v` as it is.
export function turnWithTangent(v, from, to) {
  if (!Array.isArray(v) || !Array.isArray(from) || !Array.isArray(to)) return v;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const target = dot(from, to) < 0 ? to.map((x) => -x) : to;
  const axis = [from[1] * target[2] - from[2] * target[1], from[2] * target[0] - from[0] * target[2], from[0] * target[1] - from[1] * target[0]];
  const sin = Math.hypot(axis[0], axis[1], axis[2]);
  const cos = dot(from, target);
  if (sin < 1e-9) return v;
  const k = axis.map((x) => x / sin);
  const kv = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  const kdv = dot(k, v);
  return v.map((x, i) => x * cos + kv[i] * sin + k[i] * kdv * (1 - cos) + 0);
}

// The frame (and `d`) of an edge moved from its midpoint to a clicked point with tangent `tangent` (turnWithTangent).
export function frameAt(frame, d, tangent) {
  const along = roundEdgeAlong(frame);
  if (!along || !Array.isArray(tangent)) return { frame, d };
  const turn = (v) => turnWithTangent(v, along, tangent);
  return { frame: { ...frame, u: frame.u.map(turn) }, d: Array.isArray(d) ? turn(d) : d };
}

// The handles of the first edge that has a frame, as round-gizmo.js takes them. A handle's value is signed: a fillet's size, or
// minus a chamfer's. `sizes` is { a, b } in millimetres (NaN or missing: none yet); `pair` chooses A and B over the one handle.
//   single: [{ id: 'a', anchor, dir: the outward bisector (a unit vector), along, value, single: true }]
//   pair:   [{ id: 'a', ... dir: face A's direction × reach }, { id: 'b', ... }] (reach: a fillet radius's setback factor `k`)
// `along` is the edge's direction at the anchor (roundEdgeAlong, null without a frame), which the gizmo keeps the handle off.
// `place` (optional) is { index, point, tangent }: the edge of the set that was clicked and where (nearestOnEdge); the handles
// sit there instead of at the first edge's midpoint, as in Plasticity (the handle comes up where the edge was clicked), when that
// edge has a frame.
export function roundHandleSpecs({ edges, frames, kind, sizes, pair, place = null }) {
  const placed = place && frames?.[place.index] && edges?.[place.index] && Array.isArray(place.point) ? place.index : -1;
  const at = placed >= 0 ? placed : (frames ?? []).findIndex(Boolean);
  const base = at >= 0 ? edges?.[at] : null;
  if (!base?.m) return [];
  const moved = placed >= 0 ? frameAt(frames[at], base.d, place.tangent) : { frame: frames[at], d: base.d };
  const edge = placed >= 0 ? { ...base, m: place.point, d: moved.d } : base;
  const frame = moved.frame;
  const magnitude = (id) => { const size = sizes?.[id]; return Number.isFinite(size) ? Math.max(0, size) : 0; };
  const signed = (id) => (kind === 'chamfer' ? -magnitude(id) : magnitude(id)) + 0;
  const along = roundEdgeAlong(frame);
  if (!pair) {
    const dir = roundBisector(frame, edge.d);
    return dir ? [{ id: 'a', anchor: edge.m, dir, along, value: signed('a'), size: magnitude('a'), single: true }] : [];
  }
  if (!Array.isArray(frame.u) || frame.u.length !== 2) return [];
  const reach = kind === 'fillet' ? frame.k ?? 1 : 1;
  return ['a', 'b'].map((id, index) => ({ id, anchor: edge.m, dir: frame.u[index].map((x) => x * reach), along, value: signed(id), size: magnitude(id), single: false }));
}
