// Dimensions measured on the exact model (docs/DRAWINGS.md, "Dimensions and notes"), the pure part: each reference of a sheet's
// dimensions and notes found again in a view's result (its model table: drawing-kernel.js modelTable, exact geometry from the kernel),
// by its persistent topology name first and by its stored index and geometry as the fallback, and the value measured from that exact
// geometry, never from the drawn lines. No DOM, no OpenCascade.
//
// The names are stored and resolved exactly as every other picker's (docs/TOPOLOGY_NAMING.md, "Which names a reference was stored
// against"): the model table's records carry the names the mesh's records carry (`name`, marked `full: 23` or `full` where an earlier
// version of the file names the item otherwise, with `mainName` and `priorName` for those versions' names), a pick stores the record's name as the other pickers do (round-ui.js edgeReferenceOf,
// face-names.js storedFaceName), and the stored name's mark chooses the names it is matched against. An edge by topology-names.js
// resolveEdgeIn (the stored name among the edges' names, its order among edges of the same names; then today's exact match of its
// ends and midpoint, round.js edgeMatches), a face by face-names.js faceCandidates and pickCandidate (the stored name, then its stored
// centre). An edge the resolver finds only as the clearly nearest of several with its name (an edge split in two since) is not taken:
// a round may take it, but a dimension would silently measure something else. A reference not found is lost: never another edge or
// face.
//
// Measuring rules (the doc says the same):
//   - Horizontal, Vertical and Aligned distances, and distances between parallel edges, are measured in the view's plane: the
//     distance between the model points (or lines) projected into it, in model millimetres, whatever the view's scale.
//   - The length of a straight edge is its true length. Where the edge is not parallel to the view's plane (foreshortened on the
//     paper) the value is still its true length and is marked TL; the projected length is the Aligned distance between its ends.
//   - Angles are measured in the view's plane, between the drawn lines, in the sector (of the four the two lines make) the label is in.
//   - In a pictorial or inclined view (one not looking along a model axis), a distance or an angle whose geometry does not lie in a
//     plane parallel to the view's is a projected size, not a true one: it is marked PROJ (`projected`). Where the geometry does lie
//     parallel to the view, the value is the true size and gets no mark; a length keeps TL. In a view along a model axis nothing is
//     marked PROJ (a principal view's distances are read as such, ISO 129-1).
//   - A diameter or radius is the exact circle's: of a circle seen along its axis (drawn as a circle), or of a cylinder seen from the
//     side (its two silhouettes); a circle seen at a slant (an ellipse on the paper) is not dimensioned. A circle, an arc or a cylinder
//     covering some direction about its axis together with its opposite (more than half a turn, or a shaft's two lands between two
//     flats) is given its diameter, otherwise (a fillet's face, a slot's half-round end) its radius, when it is picked
//     (drawing-dimension-tool.js isDiameter), counting the union of the body's pieces of the circle or cylinder (drawing-kernel.js
//     modelTable `q`); the kind is stored with the dimension and measured as stored.
import { edgeResolver, resolveEdgeIn } from './topology-names.js';
import { faceCandidates, faceRecordIndex, pickCandidate, storedFaceName } from './face-names.js';
import { EDGE_MATCH, edgeMatches } from './round.js';
import { sheetFrames, viewScale } from './drawing-views.js';
import { paperSize } from './drawing-sheet.js';
import { annotationsOf, styleOf, valueText } from './drawing-annotations.js';

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm3 = (a) => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const length = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = length(a); return l > 0 ? [a[0] / l, a[1] / l] : null; };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const closeTo = (p, q) => Array.isArray(p) && Array.isArray(q) && p.every((value, axis) => Math.abs(value - q[axis]) <= 1e-9 * Math.max(1, Math.abs(value), Math.abs(q[axis])));
export const PARALLEL = 1e-9;     // |sin| of the angle between two drawn lines below which they are parallel in the view
export const ALONG_AXIS = 1e-9;   // |cos| tolerance of a circle's axis along the view direction (drawn as a circle)

// ---- The model table of a view result, indexed once per result ---------------------------------------------------------------------
// Per body: its edges indexed by face name (topology-names.js edgeResolver) and its faces by name (face-names.js faceRecordIndex), built
// the first time a reference to the body is resolved in this result and shared by every annotation of every view on it.
const indexes = new WeakMap(); // result -> Map(body id -> { table, edges, faceIndex } | null)
function bodyTable(result, bodyId) {
  if (!result || typeof result !== 'object') return null;
  let cache = indexes.get(result);
  if (!cache) { cache = new Map(); indexes.set(result, cache); }
  if (cache.has(bodyId)) return cache.get(bodyId);
  const table = result.model?.[bodyId] ?? null;
  let made = null;
  if (table) {
    let edges = null, faceIndex;
    made = {
      table,
      get edges() { return (edges ??= edgeResolver(table.edges)); },
      get faceIndex() { return faceIndex === undefined ? (faceIndex = faceRecordIndex(table.faces)) : faceIndex; },
    };
  }
  cache.set(bodyId, made);
  return made;
}

// Which of a stored reference's finds count: by name (unique, or by its stored order), or by its exact coordinates. The clearly nearest
// of several edges with its name ('name-near': the edge was split, or the edges of its names changed) is not the edge it measured.
export const EDGE_CHANGED = 'its edge was split or changed';
// The edge or face a reference means in this result: { geometry (the table's record), index, by } or { lost: why }.
export function resolveRef(result, ref) {
  const body = bodyTable(result, ref.b);
  if (!body) return { lost: 'its body is not drawn in this view' };
  if (ref.e !== undefined) {
    const candidates = body.table.edges;
    // An exact match of the ends and middle is an exact match of the curve too, except where three points do not fix it (a full
    // circle's ends are one point: two circles of a diameter in different planes; a line and a curve through three points of a line;
    // a circle and an ellipse through the same three points): the curve's kind, and a circle's centre, axis and radius, must agree.
    const matches = (candidate, stored) => edgeMatches(candidate, stored) && sameCurve(candidate, ref.g);
    const found = resolveEdgeIn({ a: ref.g.a, m: ref.g.m, b: ref.g.b, ...(ref.n ? { name: ref.n } : {}) }, body.edges, matches);
    if (!found) return { lost: 'its edge is gone from the model' };
    if (found.by === 'name-near') return { lost: EDGE_CHANGED };
    return { geometry: candidates[found.index], index: found.index, by: found.by };
  }
  const faces = body.table.faces;
  if (ref.n && body.faceIndex) {
    const candidates = faceCandidates(ref.n, body.faceIndex, (index) => faces[index].c);
    if (candidates) {
      const items = candidates.faces.map((index) => ({ index, center: faces[index].c }));
      const found = pickCandidate(items, { index: ref.f, center: ref.g.c }, { guarded: Boolean(candidates.guarded) });
      if (found) return { geometry: faces[found.index], index: found.index, by: 'name' };
    }
  }
  // Without a name, or a name that decides nothing: the face still exactly where it was, on the same surface (a box's centre alone
  // does not tell coaxial cylinders of one length apart, a tube's wall from its bore, nor concentric faces in one plane). Its stored
  // index first; then, only for a reference without a name, any one such face. A reference with a name whose name finds nothing
  // takes no face but the one at its stored index (as the kernel's own guard, face-names.js faceStillStored).
  const at = (face) => Boolean(face) && closeTo(face.c, ref.g.c) && sameSurface(face, ref.g);
  if (at(faces[ref.f])) return { geometry: faces[ref.f], index: ref.f, by: 'coordinates' };
  if (!ref.n) {
    const there = faces.map((face, index) => (at(face) ? index : -1)).filter((index) => index >= 0);
    if (there.length === 1) return { geometry: faces[there[0]], index: there[0], by: 'coordinates' };
  }
  return { lost: 'its face is gone from the model' };
}

// ---- The same surface, the same curve (the fallback's checks) --------------------------------------------------------------------
// Both from the kernel's exact geometry: an unchanged item gives the same numbers, so the tolerances only absorb rounding. A face's box
// is widened by the face's tolerance, which a rebuild may change: its size is compared to EDGE_MATCH (as an edge's ends are).
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const SAME = 1e-9;
const sameNumber = (x, y, tolerance = SAME) => Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(x), Math.abs(y));
const parallel3 = (u, v) => norm3(cross3(u, v)) <= SAME * norm3(u) * norm3(v);
// Whether point q lies on the line through p along x.
const onAxis = (q, p, x) => norm3(cross3(sub3(q, p), x)) / norm3(x) <= SAME * Math.max(1, ...q.map(Math.abs), ...p.map(Math.abs));
const sameSize = (s, t) => Array.isArray(s) && Array.isArray(t) && s.length === 3 && t.length === 3 && s.every((value, axis) => Math.abs(value - t[axis]) <= EDGE_MATCH);
// One cylinder: the same radius and axis line.
const sameCylinder = (y, z) => Boolean(y && z) && sameNumber(y.r, z.r) && parallel3(y.x, z.x) && onAxis(z.p, y.p, y.x);
// One plane: the same normal (either way) and offset.
const samePlane = (pl, ql) => Boolean(pl && ql) && parallel3(pl.x, ql.x) && Math.abs(dot3(sub3(ql.p, pl.p), pl.x)) / norm3(pl.x) <= SAME * Math.max(1, ...pl.p.map(Math.abs), ...ql.p.map(Math.abs));
// Is the table's face `face` on the surface a stored face geometry `g` names: the same kind of surface; a cylinder the same radius
// and axis line; a plane the same plane, and any face but a cylinder the same size of box (two faces of one plane about one centre:
// a disc and the ring around it). Every face reference stores its kind and size (drawing-annotations.js validateGeometry); one without
// them (data that bypassed validation) is on no face.
export function sameSurface(face, g) {
  if (g.k === undefined) return false;
  const kind = face.k ?? (face.y ? 'cylinder' : undefined);
  if (kind !== g.k) return false;
  if (g.k === 'cylinder') return sameCylinder(face.y, g.y);
  if (g.k === 'plane' && !samePlane(face.pl, g.pl)) return false;
  return sameSize(face.s, g.s);
}
// Is the table's edge `edge` the curve a stored edge geometry `g` names: the same kind; a circle the same centre, axis line and radius
// (to EDGE_MATCH, the tolerance its ends are matched to).
export function sameCurve(edge, g) {
  if (edge.k !== g.k) return false;
  if (g.k !== 'circle') return true;
  return Math.abs(edge.r - g.r) <= EDGE_MATCH && norm3(sub3(edge.c, g.c)) <= EDGE_MATCH && parallel3(edge.x, g.x);
}

// The geometry a reference stores of a table record (model mm): an edge's ends, middle and kind (a circle's centre, axis and radius),
// a face's centre, surface kind and box size (a cylinder's axis, a point on it and radius; a plane's normal and a point of it).
const edgeGeometry = (edge) => ({ a: edge.a, m: edge.m, b: edge.b, k: edge.k, ...(edge.k === 'circle' ? { c: edge.c, x: edge.x, r: edge.r } : {}) });
const faceGeometry = (face) => ({
  c: face.c, ...(face.k ? { k: face.k } : {}), ...(face.s ? { s: face.s } : {}),
  ...(face.y ? { y: { x: face.y.x, p: face.y.p, r: face.y.r } } : {}), ...(face.pl ? { pl: { x: face.pl.x, p: face.pl.p } } : {}),
});
// The name a pick on a record stores: the record's name as the other pickers store it (round-ui.js edgeReferenceOf copies an edge's;
// face-names.js storedFaceName a face's), its mark included.
const storedName = (record, face) => (record?.name ? (face ? storedFaceName(record.name) : structuredClone(record.name)) : undefined);

// A reference brought up to date with what it resolved to (its index, name and geometry now): what a dimension stores when the user
// edits it, so its fallback is where the edge or face is now (as a round's references are refreshed when it is edited). An item found
// without a name of its own keeps the name the reference had (as topology-names.js refreshEdgeRefs keeps it).
export function refreshedRef(ref, found) {
  if (!found?.geometry) return ref;
  const { geometry } = found;
  const face = ref.e === undefined;
  const name = storedName(geometry, face) ?? (ref.n ? structuredClone(ref.n) : undefined);
  const { n: _name, ...rest } = ref;
  if (!face) {
    // A point keeps the end it was picked on (the edge may have been rebuilt the other way round).
    const flipped = ref.p === 'a' || ref.p === 'b' ? dot3(sub3(ref.g.b, ref.g.a), sub3(geometry.b, geometry.a)) < 0 : false;
    const p = flipped ? (ref.p === 'a' ? 'b' : 'a') : ref.p;
    return { ...rest, e: found.index, ...(name ? { n: name } : {}), ...(p ? { p } : {}), g: structuredClone(edgeGeometry(geometry)) };
  }
  return { ...rest, f: found.index, ...(name ? { n: name } : {}), g: structuredClone(faceGeometry(geometry)) };
}

// A reference made from a view result's source link (drawing-kernel.js curve `s`) and its model table: what a pick stores.
// `p`: a point of the edge ('a', 'b', 'c'); `u`: a place along a straight edge (a leader).
export function refFromSource(result, source, { p, u } = {}) {
  const body = bodyTable(result, source?.b);
  if (!body) return null;
  if (source.e !== undefined) {
    const edge = body.table.edges[source.e];
    if (!edge) return null;
    const name = storedName(edge, false);
    return structuredClone({ b: source.b, e: source.e, ...(name ? { n: name } : {}), ...(p ? { p } : {}), ...(u !== undefined ? { u } : {}), g: edgeGeometry(edge) });
  }
  const face = body.table.faces[source.f];
  if (!face) return null;
  const name = storedName(face, true);
  return structuredClone({ b: source.b, f: source.f, ...(name ? { n: name } : {}), g: faceGeometry(face) });
}
// The table record of a source link (what a hover shows before anything is stored).
export function sourceGeometry(result, source) {
  const body = bodyTable(result, source?.b);
  if (!body) return null;
  return source.e !== undefined ? body.table.edges[source.e] ?? null : body.table.faces[source.f] ?? null;
}

// ---- Measuring ----------------------------------------------------------------------------------------------------------------------------
// The view's projection: a model point to its view-plane position (x along right, y along up), model mm.
export const projector = (frame) => (p) => [dot3(p, frame.right), dot3(p, frame.up)];
const direction2 = (frame, v) => [dot3(v, frame.right), dot3(v, frame.up)];

// A point of an edge reference on the edge's geometry `g` (the table's record, or the stored geometry of a lost one).
export function edgePoint(ref, g) {
  if (ref.p === 'c') return g.k === 'circle' ? g.c : null;
  const stored = sub3(ref.g.b, ref.g.a), now = sub3(g.b, g.a);
  const flipped = norm3(stored) > 0 && norm3(now) > 0 && dot3(stored, now) < 0;
  return (ref.p === 'a') !== flipped ? g.a : g.b;
}

// Whether a view looks along a model axis (front, top, right, ...): a view that does not is pictorial or inclined (an isometric view,
// a view of the current model orientation, a view projected diagonally), where sizes in the view's plane are projected sizes.
export const PRINCIPAL = 1e-9;
export function isPrincipalView(frame) {
  const n = frame?.normal;
  if (!Array.isArray(n) || norm3(n) <= 0) return true;
  return Math.max(...n.map(Math.abs)) / norm3(n) >= 1 - PRINCIPAL;
}
// Whether model points lie in one plane parallel to the view's (the same depth along its normal), to 1e-9 of their size.
function sameDepth(frame, points) {
  const n = frame.normal, length = norm3(n);
  const depths = points.map((point) => dot3(point, n) / length);
  const size = Math.max(1, ...points.flat().map(Math.abs));
  return Math.max(...depths) - Math.min(...depths) <= 1e-9 * size;
}
// Whether a model direction is parallel to the view's plane, to 1e-9.
const inPlane = (frame, d) => { const l = norm3(d) * norm3(frame.normal); return l > 0 && Math.abs(dot3(d, frame.normal)) / l <= 1e-9; };

// The paper-angle spans ([start, length] radians, counter-clockwise on the paper) of the pieces of a circle seen along its axis, or
// null where they cover the whole turn. Each piece (a table record or a stored edge geometry) runs from its start `a` right-handed about
// its axis `x` for its sweep (`w`, or twice the turn from its start to its middle where it stores none), so on the paper from `a` where
// the axis points at the viewer and from `b` where it points away (as drawing-kernel.js centresOf reads it).
export function circleSpans(pieces, frame) {
  const P = projector(frame);
  const spans = [];
  for (const g of pieces) {
    if (g?.k !== 'circle' || !Array.isArray(g.a) || !Array.isArray(g.c)) continue;
    let sweep = Number.isFinite(g.w) ? g.w : NaN;
    if (!Number.isFinite(sweep) && Array.isArray(g.m) && Array.isArray(g.x)) {
      const va = sub3(g.a, g.c), vm = sub3(g.m, g.c), x = g.x;
      let turn = Math.atan2(dot3(cross3(va, vm), x) / (norm3(x) || 1), dot3(va, vm));
      if (turn <= 0) turn += 2 * Math.PI;
      sweep = Math.min(2 * Math.PI, 2 * turn);
    }
    if (!(sweep > 0)) continue;
    if (sweep >= 2 * Math.PI - 1e-9) return null;
    const from = dot3(g.x, frame.normal) > 0 ? g.a : g.b;
    const c = P(g.c), f = P(from);
    spans.push([Math.atan2(f[1] - c[1], f[0] - c[0]), sweep]);
  }
  if (!spans.length) return null;
  return wholeTurn(spans) ? null : spans;
}
// The paper-angle spans of a cylinder's pieces about its axis, as seen from the side: which of its two silhouettes (the directions
// ±n across the axis on the paper) it reaches. -> { p: bool, q: bool } for the silhouette at -n (p) and +n (q), or null where it is whole
// (or the pieces do not say: stored geometry keeps no turn).
export function cylinderSides(pieces, frame, n) {
  const N = [0, 1, 2].map((i) => frame.right[i] * n[0] + frame.up[i] * n[1]);
  const spans = [];
  let axis = null;
  for (const y of pieces) {
    if (!y || !Array.isArray(y.a) || !Number.isFinite(y.w) || !Array.isArray(y.x)) return null;
    if (y.w >= 2 * Math.PI - 1e-9) return null;
    axis ??= y.x.map((value) => value / norm3(y.x));
    const x = y.x.map((value) => value / norm3(y.x));
    // The turn about `axis` from the piece's start direction: right-handed about its own axis when `n` is 1, the other way when -1.
    const start = Math.atan2(dot3(cross3(axisFirst(axis), y.a), axis), dot3(axisFirst(axis), y.a));
    const forward = (y.n ?? 1) * dot3(x, axis) > 0;
    spans.push([forward ? start : start - y.w, y.w]);
  }
  if (!spans.length || !axis) return null;
  if (wholeTurn(spans)) return null;
  const angleOf = (d) => Math.atan2(dot3(cross3(axisFirst(axis), d), axis), dot3(axisFirst(axis), d));
  return { p: covers(spans, angleOf(N.map((value) => -value))), q: covers(spans, angleOf(N)) };
}
// A fixed direction across an axis, to measure turns from.
function axisFirst(axis) {
  const helper = Math.abs(axis[0]) < 0.6 ? [1, 0, 0] : Math.abs(axis[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  const u = cross3(axis, helper);
  return u.map((value) => value / norm3(u));
}
const TURN = 2 * Math.PI;
const SPAN_SLACK = 1e-6; // rad: a direction this close to a span's end is on it
// Whether the angle `t` is in one of the spans.
export function covers(spans, t) {
  return spans.some(([start, length]) => {
    const along = (((t - start) % TURN) + TURN) % TURN;
    return along <= length + SPAN_SLACK || along >= TURN - SPAN_SLACK;
  });
}
// Whether spans cover the whole turn (pieces that meet end to end within 1e-9 of a turn).
function wholeTurn(spans) {
  const pieces = [];
  for (const [start, length] of spans) {
    if (length >= TURN - 1e-9) return true;
    const from = ((start % TURN) + TURN) % TURN, to = from + length;
    if (to > TURN) pieces.push([from, TURN], [0, to - TURN]); else pieces.push([from, to]);
  }
  pieces.sort((x, y) => x[0] - y[0]);
  let reach = 0;
  for (const [a, b] of pieces) { if (a > reach + 1e-9 * TURN) return false; reach = Math.max(reach, b); }
  return reach >= TURN - 1e-9 * TURN;
}

// One annotation measured on `geometries` (per reference: the record it resolved to, or its stored geometry when it is lost).
// -> { value, trueLength?, projected?, shape, anchor, problem? } in view-plane model mm; `problem`: why it cannot be measured in this
// view. `projected`: a distance or angle measured in a pictorial or inclined view on geometry not parallel to its plane (isPrincipalView).
// shape: { type: 'linear', p, q, dir, half? } | { type: 'radial', c, r, diameter, arcs? } | { type: 'angle', v, d: [d1, d2], segments }
//      | { type: 'note', target: { kind: 'point', p } | { kind: 'circle', c, r } | { kind: 'band', a: point on axis, axis, r } | null }
// A diameter of a circle that is not drawn whole has `arcs` (circleSpans: what of it is drawn, as paper angles about its centre), and
// one of a cylinder seen from the side whose pieces reach only one silhouette `half`: 'p' or 'q', the side that is drawn; the layout
// then draws a single arrow to the side that is there and a dimension line shortened past the centre (ISO 129-1). `pieces`: the
// table records of every piece of the circle or cylinder (the body's), where they are known; else the one measured.
export function measureAnnotation(annotation, geometries, frame, at, { pieces = null } = {}) {
  const P = projector(frame);
  const pictorial = !isPrincipalView(frame);
  const [r1, r2] = annotation.refs;
  const [g1, g2] = geometries;
  const fail = (problem, extra = {}) => ({ value: NaN, problem, shape: null, anchor: null, ...extra });
  const lineOf = (g) => (g?.k === 'line' ? [P(g.a), P(g.b)] : null);
  switch (annotation.kind) {
    case 'length': {
      if (g1?.k !== 'line') return fail('its edge is no longer straight');
      const d3 = sub3(g1.b, g1.a), value = norm3(d3);
      const [p, q] = lineOf(g1);
      const dir = unit(sub(q, p));
      if (!dir || length(sub(q, p)) <= 1e-9 * Math.max(1, value)) return fail('its edge is seen end-on in this view');
      const trueLength = value > 0 && Math.abs(dot3(d3, frame.normal)) / value > 1e-9;
      return { value, trueLength, shape: { type: 'linear', p, q, dir }, anchor: mid(p, q) };
    }
    case 'distance': {
      const A = edgePoint(r1, g1), B = edgePoint(r2, g2);
      if (!A || !B) return fail('a point it measures from is gone');
      const p = P(A), q = P(B);
      const orient = annotation.orient;
      const dir = orient === 'horizontal' ? [1, 0] : orient === 'vertical' ? [0, 1] : unit(sub(q, p));
      if (!dir) return fail('its two points lie on one another in this view');
      const projected = pictorial && !sameDepth(frame, [A, B]);
      return { value: Math.abs(dot(sub(q, p), dir)), ...(projected ? { projected } : {}), shape: { type: 'linear', p, q, dir }, anchor: mid(p, q) };
    }
    case 'parallel': {
      const L1 = lineOf(g1), L2 = lineOf(g2);
      if (!L1 || !L2) return fail('an edge it measures is no longer straight');
      const d1 = unit(sub(L1[1], L1[0])), d2 = unit(sub(L2[1], L2[0]));
      if (!d1 || !d2) return fail('an edge it measures is seen end-on in this view');
      if (Math.abs(cross(d1, d2)) > PARALLEL) return fail('its edges are no longer parallel in this view');
      const m2 = mid(L2[0], L2[1]);
      const foot = add(L1[0], scale(d1, dot(sub(m2, L1[0]), d1)));
      const dir = unit(sub(m2, foot));
      if (!dir) return fail('its edges lie on one line in this view');
      const projected = pictorial && !sameDepth(frame, [g1.a, g1.b, g2.a, g2.b]);
      return { value: length(sub(m2, foot)), ...(projected ? { projected } : {}), shape: { type: 'linear', p: foot, q: m2, dir }, anchor: mid(foot, m2) };
    }
    case 'diameter':
    case 'radius': {
      if (r1.f !== undefined) {
        const cylinder = g1?.y;
        if (!cylinder) return fail('its face is no longer a cylinder');
        if (Math.abs(dot3(cylinder.x, frame.normal)) > ALONG_AXIS) return fail('its cylinder is not seen from the side in this view');
        const axis = unit(direction2(frame, cylinder.x));
        if (!axis) return fail('its cylinder is not seen from the side in this view');
        const p0 = P(cylinder.p), c = P(g1.c);
        const a = add(p0, scale(axis, dot(sub(c, p0), axis)));
        const n = [-axis[1], axis[0]];
        if (annotation.kind === 'diameter') {
          // A part of a cylinder that reaches only one of its silhouettes (a fillet's face given Ø): one arrow, to the side drawn.
          const sides = cylinderSides((pieces ?? [g1]).map((face) => face?.y), frame, n);
          const half = sides && sides.p !== sides.q ? (sides.p ? 'p' : 'q') : null;
          return { value: 2 * cylinder.r, shape: { type: 'linear', p: sub(a, scale(n, cylinder.r)), q: add(a, scale(n, cylinder.r)), dir: n, ...(half ? { half } : {}) }, anchor: a };
        }
        // A radius of a part of a cylinder (a fillet's face): from its axis to its silhouette on the side the face is (its centre's).
        const side = dot(sub(c, a), n) < 0 ? -1 : 1;
        const q = add(a, scale(n, side * cylinder.r));
        return { value: cylinder.r, shape: { type: 'linear', p: a, q, dir: scale(n, side) }, anchor: mid(a, q) };
      }
      if (g1?.k !== 'circle') return fail('its edge is no longer circular');
      if (Math.abs(Math.abs(dot3(g1.x, frame.normal)) - 1) > ALONG_AXIS) return fail('its circle is not seen along its axis in this view');
      const c = P(g1.c);
      const diameter = annotation.kind === 'diameter';
      const arcs = diameter ? circleSpans(pieces ?? [g1], frame) : null;
      return { value: diameter ? 2 * g1.r : g1.r, shape: { type: 'radial', c, r: g1.r, diameter, ...(arcs ? { arcs } : {}) }, anchor: c };
    }
    case 'angle': {
      const L1 = lineOf(g1), L2 = lineOf(g2);
      if (!L1 || !L2) return fail('an edge it measures is no longer straight');
      const d1 = unit(sub(L1[1], L1[0])), d2 = unit(sub(L2[1], L2[0]));
      if (!d1 || !d2) return fail('an edge it measures is seen end-on in this view');
      const den = cross(d1, d2);
      if (Math.abs(den) <= PARALLEL) return fail('its edges are parallel in this view');
      const t = cross(sub(L2[0], L1[0]), d2) / den;
      const v = add(L1[0], scale(d1, t));
      // The sector the label is in (`at`, sheet mm from the vertex: the sheet's axes are the view's) chooses the angle measured: of the
      // four sectors the two lines make, the one between the half-lines ±d1 and ±d2 whose positive combination is the label's direction
      // (toward = a d1 + b d2; the signs of a and b). The arc, its extension lines and the text are all drawn in that sector.
      // A label on the vertex has no direction: the sector stored when the angle was placed or last dragged (`sector`, the signs along
      // the stored edges' directions, so an edge rebuilt the other way round keeps it) decides; without one, d1 + d2.
      const f1 = turned(r1, g1), f2 = turned(r2, g2);
      let s1, s2;
      if (at && length(at) > ON_VERTEX) [s1, s2] = sectorSigns(at, d1, d2, den);
      else if (validSector(annotation.sector)) [s1, s2] = [annotation.sector[0] * f1, annotation.sector[1] * f2];
      else [s1, s2] = sectorSigns(add(d1, d2), d1, d2, den);
      const v1 = scale(d1, s1), v2 = scale(d2, s2);
      const value = Math.acos(Math.max(-1, Math.min(1, dot(v1, v2)))) * 180 / Math.PI;
      const projected = pictorial && !(inPlane(frame, sub3(g1.b, g1.a)) && inPlane(frame, sub3(g2.b, g2.a)));
      return { value, ...(projected ? { projected } : {}), sector: [s1 * f1, s2 * f2], shape: { type: 'angle', v, d: [v1, v2], segments: [L1, L2] }, anchor: v };
    }
    case 'note': {
      if (!r1) return { value: NaN, shape: { type: 'note', target: null }, anchor: null };
      return { value: NaN, shape: { type: 'note', target: noteTarget(r1, g1, frame) }, anchor: null };
    }
    default: return fail('it is of an unknown kind');
  }
}
// A label closer to an angle's vertex than this (sheet mm) has no direction of its own.
export const ON_VERTEX = 1e-6;
const sectorSigns = (toward, d1, d2, den) => [cross(toward, d2) / den >= 0 ? 1 : -1, cross(d1, toward) / den >= 0 ? 1 : -1];
const validSector = (sector) => Array.isArray(sector) && sector.length === 2 && sector.every((sign) => sign === 1 || sign === -1);
// -1 where an edge now runs the other way round from the geometry its reference stored, else 1.
const turned = (ref, g) => {
  if (!ref?.g || !g || ref.g === g) return 1;
  return dot3(sub3(ref.g.b, ref.g.a), sub3(g.b, g.a)) < 0 ? -1 : 1;
};
// The sector an angle annotation stores (drawing-annotations.js `sector`): the one its label is in, measured on its stored geometry in
// its view of `sheet`, or the one it stores already when its label is on the vertex. null for any other annotation, or where it cannot
// be measured. `before` (optional): the references the stored sector was stored along, where `annotation` has new ones (a drag that
// brings them up to date): each sign is turned where its edge's stored direction is reversed between the two, so a label on the vertex
// keeps the same sector of the same lines.
export function angleSector(sheet, annotation, before = null) {
  if (annotation?.kind !== 'angle') return null;
  let frame;
  try { frame = sheetFrames(sheet).get(annotation.view); } catch { return null; }
  if (!frame) return null;
  try {
    const sector = validSector(annotation.sector) && before?.length === 2 && annotation.refs?.length === 2
      ? annotation.sector.map((sign, at) => sign * turned(before[at], annotation.refs[at].g)) : annotation.sector;
    const measured = measureAnnotation({ ...annotation, ...(sector ? { sector } : {}) }, annotation.refs.map((ref) => ref.g), frame, annotation.at);
    return measured.problem ? null : measured.sector;
  } catch { return null; }
}
// An angle of two nearly parallel lines meets far away: its vertex (and its label, placed from it) further from its view than this many
// widths of the paper is not drawn, as no sheet or export can show it.
export const FAR_SHEETS = 100;
export const VERTEX_FAR = 'its lines meet too far off the sheet';
export function vertexTooFar(sheet, view, point) {
  let width;
  try { width = paperSize(sheet)[0]; } catch { return false; }
  return Number.isFinite(width) && Math.hypot(point[0] - view.at[0], point[1] - view.at[1]) > FAR_SHEETS * width;
}
function noteTarget(ref, g, frame) {
  const P = projector(frame);
  if (!g) return null;
  if (ref.f !== undefined) {
    if (g.y && Math.abs(dot3(g.y.x, frame.normal)) <= ALONG_AXIS) {
      const axis = unit(direction2(frame, g.y.x)), p0 = P(g.y.p), c = P(g.c);
      if (!axis) return { kind: 'point', p: c };
      return { kind: 'band', a: add(p0, scale(axis, dot(sub(c, p0), axis))), axis, r: g.y.r };
    }
    return { kind: 'point', p: P(g.c) };
  }
  if (ref.p) { const point = edgePoint(ref, g); return point ? { kind: 'point', p: P(point) } : null; }
  if (g.k === 'circle' && Math.abs(Math.abs(dot3(g.x, frame.normal)) - 1) <= ALONG_AXIS) return { kind: 'circle', c: P(g.c), r: g.r };
  if (g.k === 'line') {
    const u = ref.u ?? 0.5;
    return { kind: 'point', p: P([0, 1, 2].map((axis) => g.a[axis] + (g.b[axis] - g.a[axis]) * u)) };
  }
  return { kind: 'point', p: P(g.m) };
}

// Every annotation of a sheet measured against its view's result, one pass per view: view id -> its result entry ({ result, state }).
// -> Map(annotation id -> { annotation, view, state: 'ok' | 'lost' | 'waiting', reason?, value, text, trueLength?, shape, anchor,
//    place (view-plane point -> sheet point), k (sheet mm per model mm) }). `last`: annotation id -> what it measured before it was
// lost ({ value, trueLength? }, model mm or degrees: the session's memory, formatted here with the sheet's style as it is now);
// without it a lost dimension shows the value of its stored geometry.
// `memo`: a WeakMap kept by the caller (result -> refs -> resolutions), so a sheet redrawn while nothing but positions changed (a
// dimension dragged, a view moved) does not resolve its references again; a new result (the model changed) resolves each once.
//
// States: 'waiting' only while the view's result is still to come (being computed, or not asked for yet); a view that has a result
// drawing no bodies (state 'empty': every body it draws deleted or hidden, the timeline at its start; or a result without exact
// bodies: only meshes) makes its dimensions and leaders 'lost' (its view draws no bodies now), and a view that failed and has no
// result (state 'failed', after a tab switch or a reload) the same (its view could not be drawn): drawn from their stored geometry,
// and counted; a note without a leader is drawn as always (it needs only its view's position). One annotation that cannot be measured (data
// no validation lets in, a geometry that cannot be drawn) is 'lost' with why; it never stops the others.
export const NO_BODIES = 'its view draws no bodies now';
export const VIEW_FAILED = 'its view could not be drawn';
export function measureSheet(sheet, results, { last = null, memo = null } = {}) {
  const out = new Map();
  // (Anything in the list that is not an annotation at all cannot be shown or selected: left out.)
  const list = annotationsOf(sheet);
  const annotations = Array.isArray(list) ? list.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : [];
  if (!annotations.length) return out;
  let frames;
  try { frames = sheetFrames(sheet); } catch { frames = new Map(); }
  const style = styleOf(sheet);
  const byView = new Map();
  for (const annotation of annotations) {
    const viewId = annotation.view;
    (byView.get(viewId) ?? byView.set(viewId, []).get(viewId)).push(annotation);
  }
  for (const [viewId, list] of byView) {
    const view = (sheet.views ?? []).find((item) => item.id === viewId);
    const frame = frames.get(viewId);
    const entry = results?.get?.(viewId);
    const result = entry?.result ?? null;
    // A view that failed and has no result to show (after a tab switch or a reload) draws nothing either, until it is computed again.
    const failed = entry?.state === 'failed' && !result;
    const drawsNothing = failed || entry?.state === 'empty' || Boolean(result && !result.anchor);
    const waiting = !drawsNothing && !result?.anchor;
    let k = 1, anchor = null, place = null;
    if (view && frame) {
      k = viewScale(sheet, view);
      // A view drawing no bodies has no anchor of its own (its bodies' centre): its annotations are placed about the centre of their
      // stored geometry, so they stay about where they were (on the screen and in every export alike).
      anchor = result?.anchor ?? storedCentre(list, frame);
      place = (p) => [view.at[0] + k * (p[0] - anchor[0]), view.at[1] + k * (p[1] - anchor[1])];
    }
    for (const annotation of list) {
      const id = annotation?.id;
      try {
        if (!view || !frame) { out.set(id, lostEntry(annotation, viewId, view ? 'its view cannot be placed' : 'its view is not on the sheet')); continue; }
        const free = annotation.kind === 'note' && !annotation.refs.length;
        if (waiting && !free) { out.set(id, { annotation, view: viewId, state: 'waiting', value: NaN, text: '', shape: null, anchor: null }); continue; }
        let found;
        if (waiting || drawsNothing) found = annotation.refs.map(() => ({ lost: failed ? VIEW_FAILED : NO_BODIES }));
        else {
          let byResult = memo?.get(result);
          if (memo && !byResult) { byResult = new WeakMap(); memo.set(result, byResult); }
          found = byResult?.get(annotation.refs);
          if (!found) { found = annotation.refs.map((ref) => resolveRef(result, ref)); byResult?.set(annotation.refs, found); }
        }
        const lostRef = found.find((item) => item.lost);
        const geometries = found.map((item, index) => item.geometry ?? annotation.refs[index].g);
        const pieces = annotation.kind === 'diameter' && !lostRef && found[0]?.geometry ? piecesOf(result, annotation.refs[0], found[0].geometry) : null;
        const measured = measureAnnotation(annotation, geometries, frame, annotation.at, { pieces });
        let state = 'ok', reason = '';
        if (lostRef) { state = 'lost'; reason = lostRef.lost; } else if (measured.problem) { state = 'lost'; reason = measured.problem; }
        // An angle whose lines now meet too far off the sheet to be drawn (nearly parallel).
        const tooFar = (item) => item?.shape?.type === 'angle' && finitePoint(item.shape.v) && vertexTooFar(sheet, view, place(item.shape.v));
        if (state === 'ok' && tooFar(measured)) { state = 'lost'; reason = VERTEX_FAR; }
        let shape = measured.shape, anchorPoint = measured.anchor, value = measured.value, trueLength = measured.trueLength, projected = measured.projected;
        // Where a lost dimension's value comes from: 'session' (the last value it measured while it was found, kept in memory for this
        // session only) or 'stored' (the geometry saved with it: what it measured when placed, last dragged or re-attached).
        let valueFrom;
        if (state === 'lost') {
          // Drawn where it was, from the geometry it stored, with its last value (not drawn where that too meets too far away).
          const stored = measureAnnotation(annotation, annotation.refs.map((ref) => ref.g), frame, annotation.at);
          shape = stored.shape; anchorPoint = stored.anchor; value = stored.value; trueLength = stored.trueLength; projected = stored.projected;
          valueFrom = 'stored';
          if (tooFar(stored)) { shape = null; anchorPoint = null; }
        }
        if (!drawable(shape) || (anchorPoint !== null && !finitePoint(anchorPoint))) {
          // Nothing that can be drawn (degenerate or non-finite numbers): kept and listed, not drawn.
          if (state === 'ok') { state = 'lost'; reason = 'its geometry cannot be drawn in this view'; }
          shape = null; anchorPoint = null;
        }
        const remembered = state === 'lost' && annotation.kind !== 'note' ? last?.get(id) : null;
        if (remembered && Number.isFinite(remembered.value)) {
          // The user can switch Ø/R while the reference is lost. The cached value still has the previous kind.
          const radial = (kind) => kind === 'diameter' || kind === 'radius';
          if (remembered.kind === undefined || remembered.kind === annotation.kind) {
            value = remembered.value; trueLength = remembered.trueLength; projected = remembered.projected; valueFrom = 'session';
          } else if (radial(remembered.kind) && radial(annotation.kind)) {
            value = remembered.value * (annotation.kind === 'diameter' ? 2 : 0.5);
            valueFrom = 'session';
          }
        }
        if (annotation.kind === 'note') valueFrom = undefined;
        const text = annotation.kind === 'note' ? annotation.text : valueText(annotation.kind, value, style, { trueLength, projected });
        out.set(id, { annotation, view: viewId, state, ...(reason ? { reason } : {}), ...(valueFrom ? { valueFrom } : {}), value, text, trueLength: Boolean(trueLength), projected: Boolean(projected), shape, anchor: anchorPoint, place, k, found });
      } catch {
        out.set(id, { ...lostEntry(annotation, viewId, 'its stored data cannot be measured'), place, k });
      }
    }
  }
  // In the sheet's order (the order they are drawn and listed in).
  return new Map(annotations.map((annotation) => [annotation.id, out.get(annotation.id)]));
}
// The pieces of the circle or cylinder a diameter's reference resolved to: every record of its body's table on the same circle (centre,
// axis line, radius) or the same cylinder (axis line, radius, material side), so a circle drawn as two half arcs is whole. Kept per
// record (a result's table does not change).
const piecesMemo = new WeakMap();
function piecesOf(result, ref, record) {
  if (piecesMemo.has(record)) return piecesMemo.get(record);
  const table = bodyTable(result, ref.b)?.table;
  let pieces = [record];
  if (table && ref.e !== undefined && record.k === 'circle' && !(record.t >= 2 * Math.PI - 1e-9)) {
    pieces = table.edges.filter((edge) => edge === record || (edge.k === 'circle' && sameNumber(edge.r, record.r) && parallel3(edge.x, record.x) && norm3(sub3(edge.c, record.c)) <= SAME * Math.max(1, ...record.c.map(Math.abs))));
  } else if (table && ref.f !== undefined && record.y && !(record.y.w >= 2 * Math.PI - 1e-9)) {
    // Only the pieces at the dimension line can supply a silhouette. A complete ring farther along the same shaft cannot.
    const station = record.c;
    pieces = table.faces.filter((face) => {
      if (face === record) return true;
      const y = face.y;
      if (!y?.v || (y.o ?? 0) !== (record.y.o ?? 0) || !sameCylinder(y, record.y)) return false;
      const along = dot3(sub3(station, y.p), y.x) / norm3(y.x);
      return along >= Math.min(...y.v) - 1e-6 && along <= Math.max(...y.v) + 1e-6;
    });
  }
  piecesMemo.set(record, pieces);
  return pieces;
}
const lostEntry = (annotation, view, reason) => ({ annotation, view, state: 'lost', reason, value: NaN, text: annotation?.kind === 'note' && typeof annotation.text === 'string' ? annotation.text : '?', trueLength: false, projected: false, shape: null, anchor: null, place: null, k: 1, found: [] });
const finitePoint = (p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
// Whether a measured shape can be laid out: every number in it finite (a note without a leader has no shape to check).
function drawable(shape) {
  if (shape === null) return true;
  const numbers = [];
  const walk = (value) => { if (typeof value === 'number') numbers.push(value); else if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') Object.values(value).forEach(walk); };
  walk(shape);
  return numbers.every(Number.isFinite);
}
// The centre (view plane, model mm) of the stored geometry of a view's annotations: where they are placed about when the view draws no
// bodies. [0, 0] when they store none (notes without leaders, which do not need it).
function storedCentre(list, frame) {
  const P = projector(frame);
  const points = [];
  for (const annotation of list) for (const ref of annotation?.refs ?? []) {
    for (const key of ['a', 'm', 'b', 'c']) if (Array.isArray(ref?.g?.[key]) && ref.g[key].length === 3 && ref.g[key].every(Number.isFinite)) points.push(P(ref.g[key]));
  }
  if (!points.length) return [0, 0];
  const lo = [0, 1].map((axis) => Math.min(...points.map((p) => p[axis]))), hi = [0, 1].map((axis) => Math.max(...points.map((p) => p[axis])));
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
}
