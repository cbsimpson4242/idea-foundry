// The exact edge geometry of one body state, worked out once and shared by everything that needs it: the Fillet / Chamfer step
// (kernel.js roundBodies: which edges can be rounded, and where their two faces run), the display's edge records (the roundable
// edges with their handle frames) and the selection edge records (every exact edge, with its samples and reference data).
//
// The table is plain data (no OpenCascade handles), indexed by the body's own face and edge lists, so it can be kept beside the
// body's display record (which is shared by every clone of the same exact shape) and bound to a shape again later: `bindEdgeTable`
// gives back the items roundBodies works with, with fresh handles from the shape it is given.
//
// How each value is found (and why it equals what the kernel computed before, value for value):
// - The face and edge lists (`shapeFaces`, `shapeEdges`) are replicad's `shape.faces` / `shape.edges`: OpenCascade's explorer order,
//   each sub-shape once at its first occurrence. replicad drops repeats by comparing every item with every one kept so far
//   (quadratic); here they are bucketed by OpenCascade's shape hash first and compared only within a bucket. Same order, same items.
// - Points, ends, tangents and samples are evaluated on one curve adaptor per edge at exactly the parameters replicad's pointAt /
//   tangentAt use (first + (last - first) * position), so they are bit for bit the same numbers, without a new adaptor per point.
// - The two face normals at an edge's midpoint come from the edge's own curve on each face (its pcurve, OpenCascade's 2D curve of
//   the edge in the face's (u, v) parameters) and the face's surface derivatives there, instead of projecting the 3D midpoint onto
//   each surface again (an iterative search, most of the old cost). The surface point the pcurve gives is checked against the 3D
//   midpoint; if they differ by more than PCURVE_MATCH (an edge whose 2D and 3D curves are not parametrised alike), the old
//   projection is used for that face. On the repository's models the two agree within 1e-9 of a unit normal (tests/edge-table).
import { Curve, cast, getOC } from 'replicad';
import { cross as cross3, dot as dot3, orderFaces, setbackFactor, unit as unit3 } from './round-section.js';
import { orderedEnds } from './round.js';
import { circleThrough } from './move-kernel.js';

const HASH_CODE_MAX = 2147483647; // replicad's own bound for shape hash codes
const UNROUNDABLE = new Set(['OTHER_CURVE']);
export const EDGE_SAMPLES = 48;
const FLAT_ANGLE = 0.9995;
// How far (mm) the surface point of the pcurve may be from the 3D midpoint before the normal is found by projection instead.
export const PCURVE_MATCH = 1e-7;

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const pointTuple = (point) => { try { return [point.X(), point.Y(), point.Z()]; } finally { point.delete(); } };

// replicad's `shape.faces` / `shape.edges` (explorer order, first occurrence of each sub-shape), without the quadratic search.
function exploreUnique(shape, kind) {
  const oc = getOC();
  const explorer = new oc.TopExp_Explorer(shape.wrapped ?? shape, oc.TopAbs_ShapeEnum[`TopAbs_${kind}`], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const buckets = new Map();
  const out = [];
  try {
    while (explorer.More()) {
      const item = explorer.Current();
      const hash = oc.ReplicadShapeHasher.HashCode(item, HASH_CODE_MAX);
      const bucket = buckets.get(hash);
      if (bucket?.some((kept) => kept.wrapped.IsSame(item))) item.delete();
      else {
        const wrapped = cast(item);
        item.delete();
        out.push(wrapped);
        if (bucket) bucket.push(wrapped); else buckets.set(hash, [wrapped]);
      }
      explorer.Next();
    }
    return out;
  } catch (error) {
    free(out);
    throw error;
  } finally { explorer.delete(); }
}
export const shapeFaces = (shape) => exploreUnique(shape, 'FACE');
export const shapeEdges = (shape) => exploreUnique(shape, 'EDGE');

// Finds a sub-shape of a list by identity (IsSame), through hash buckets.
function identityIndex(list) {
  const oc = getOC();
  const buckets = new Map();
  list.forEach((item, index) => {
    const hash = oc.ReplicadShapeHasher.HashCode(item.wrapped, HASH_CODE_MAX);
    (buckets.get(hash) ?? buckets.set(hash, []).get(hash)).push(index);
  });
  return (item) => {
    const hash = oc.ReplicadShapeHasher.HashCode(item.wrapped, HASH_CODE_MAX);
    return buckets.get(hash)?.find((index) => list[index].wrapped.IsSame(item.wrapped)) ?? -1;
  };
}

// One edge's curve, evaluated the way replicad's pointAt / tangentAt / startPoint / endPoint do.
function curveOf(edge) {
  const oc = getOC();
  const curve = new Curve(new oc.BRepAdaptor_Curve(edge.wrapped));
  const adaptor = curve.wrapped;
  const first = adaptor.FirstParameter();
  const last = adaptor.LastParameter();
  const parameter = (position) => first + (last - first) * position;
  return {
    kind: curve.curveType,
    parameter,
    at: (position) => pointTuple(adaptor.Value(parameter(position))),
    start: () => pointTuple(adaptor.Value(adaptor.FirstParameter())),
    end: () => pointTuple(adaptor.Value(adaptor.LastParameter())),
    tangent(position) {
      const point = new oc.gp_Pnt(), derivative = new oc.gp_Vec();
      try { adaptor.D1(parameter(position), point, derivative); return [derivative.X(), derivative.Y(), derivative.Z()]; } finally { point.delete(); derivative.delete(); }
    },
    delete: () => curve.delete(),
  };
}

// Display and pick samples of an edge: lines are exact with two points, circles and ellipses take EDGE_SAMPLES, any other curve
// (a coil's helical edges, which can run many turns) about one sample per 0.5 mm, between EDGE_SAMPLES and 4096.
export function edgeSteps(edge, kind) {
  if (kind === 'LINE') return 1;
  if (kind === 'CIRCLE' || kind === 'ELLIPSE') return EDGE_SAMPLES;
  let length = 0;
  try { length = edge.length; } catch { length = 0; }
  return Math.max(EDGE_SAMPLES, Math.min(4096, Math.ceil(length / 0.5) || EDGE_SAMPLES));
}
function samples(curve, steps) {
  const points = [];
  for (let step = 0; step <= steps; step++) points.push(...curve.at(step / steps));
  return points;
}

// Centre, axis and radius of a circular edge, and how far round it goes (from three points of the edge).
function circleOfCurve(curve) {
  const [p, q, r] = [0, 1 / 3, 2 / 3].map((at) => curve.at(at));
  const ab = q.map((value, axis) => value - p[axis]);
  const ac = r.map((value, axis) => value - p[axis]);
  const n = cross3(ab, ac);
  const nn = dot3(n, n);
  const toCentre = cross3(n, ab).map((value, axis) => (value * dot3(ac, ac) + cross3(ac, n)[axis] * dot3(ab, ab)) / (2 * nn));
  const centre = p.map((value, axis) => value + toCentre[axis]);
  const radius = Math.hypot(...toCentre);
  const first = curve.start();
  const last = curve.end();
  const closed = Math.hypot(...first.map((value, axis) => value - last[axis])) <= 1e-7 * Math.max(1, radius);
  const middle = curve.at(0.5);
  const angle = (from, to) => { const x = unit3(from.map((value, axis) => value - centre[axis])); const y = unit3(to.map((value, axis) => value - centre[axis])); return Math.acos(Math.max(-1, Math.min(1, dot3(x, y)))); };
  return { centre, axis: unit3(n), radius, closed, sweep: closed ? 2 * Math.PI : angle(first, middle) + angle(middle, last) };
}

// The unit normal of `face` at the edge's midpoint (position 0.5), from the edge's curve on that face. `faceProps` is the face's
// BRepGProp_Face (oriented like the face). `edge` is the edge as it occurs in that face's boundary.
function normalOnFace(face, faceProps, edge, middle, stats) {
  const oc = getOC();
  let pcurve = null;
  const point = new oc.gp_Pnt(), normal = new oc.gp_Vec();
  try {
    pcurve = new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped);
    const first = pcurve.FirstParameter();
    const uv = pcurve.Value(first + (pcurve.LastParameter() - first) * 0.5);
    const [u, v] = [uv.X(), uv.Y()];
    uv.delete();
    faceProps.Normal(u, v, point, normal);
    const gap = Math.hypot(point.X() - middle[0], point.Y() - middle[1], point.Z() - middle[2]);
    if (gap <= PCURVE_MATCH && [normal.X(), normal.Y(), normal.Z()].some((value) => value !== 0)) {
      if (stats) stats.pcurve++;
      return unit3([normal.X(), normal.Y(), normal.Z()]);
    }
  } catch { /* no curve on the face: projected below */ } finally { pcurve?.delete(); point.delete(); normal.delete(); }
  if (stats) stats.projected++;
  const n = face.normalAt(middle);
  try { return unit3(n.toTuple()); } finally { n.delete(); }
}

// Where the two faces of an edge leave it, at its midpoint, in the direction they run away from the edge (into each face). Face A
// is the one leaving more horizontally; `k` turns a circular fillet radius into the distance from the edge at which the blend
// touches each face (1 for a right angle). `sides`: [{ face, n, backward }] in body face order.
function edgeFrame(tangent, sides) {
  const ordered = sides.map(({ face, n, backward }) => {
    const along = backward ? tangent.map((value) => -value) : tangent;
    return { face, n, u: unit3(cross3(n, along)) };
  });
  if (!orderFaces(ordered[0].u, ordered[1].u)) ordered.reverse();
  const [first, second] = ordered;
  return { faces: [first.face, second.face], u: [first.u, second.u], n: [first.n, second.n], convex: dot3(first.u, second.n) < 0, k: setbackFactor(first.u, second.u) };
}

// For a stem meeting a flat annulus, both faces have an unambiguous opposite
// rim. Measure the trimmed faces outside the surface cache: a later cut can change
// a rim without changing the underlying cylinder, plane or shared edge.
function rimFrame(frame, indices, faceAt) {
  const result = { ...frame, faces: frame.faces.map((side) => indices[side]) };
  if (frame.convex || !frame.circle?.closed) return result;
  const { centre, axis, radius } = frame.circle;
  const radial = unit3(frame.middle.map((v, i) => v - centre[i]));
  const room = [];
  for (const [side, index] of result.faces.entries()) {
    const face = faceAt(index);
    const flat = face.geomType === 'PLANE';
    if (flat ? dot3(frame.u[side], radial) < 1 - 1e-8
      : face.geomType !== 'CYLINDRE' || Math.abs(dot3(frame.u[side], axis)) < 1 - 1e-8) return result;
    const edges = shapeEdges(face);
    try {
      let count = 0;
      for (const edge of edges) {
        const curve = curveOf(edge);
        try {
          if (!flat && curve.kind === 'LINE') continue; // cylinder seam
          if (curve.kind !== 'CIRCLE') return result;
          const rim = circleOfCurve(curve);
          if (!rim.closed || Math.abs(dot3(rim.axis, axis)) < 1 - 1e-8) return result;
          const delta = rim.centre.map((v, i) => v - centre[i]);
          const span = flat ? rim.radius - radius : dot3(delta, frame.u[side]);
          const off = flat ? delta : delta.map((v, i) => v - span * frame.u[side][i]);
          if (Math.hypot(...off) > 1e-6 || (!flat && Math.abs(rim.radius - radius) > 1e-6)) return result;
          if (span > 1e-6) room[side] = span;
          count++;
        } finally { curve.delete(); }
      }
      if (count !== 2 || !room[side]) return result;
    } finally { free(edges); }
  }
  if (Math.abs(dot3(...frame.u)) < 1e-8) result.rimRoom = room;
  return result;
}

// How one edge meets its two faces, or null when it cannot be rounded (a curve OpenCascade cannot round, or faces that meet flat).
// `sides`: the two faces [{ face, props, local }] in body face order (`local`: the edge as it occurs in that face's boundary). The
// frame's `faces` are sides (0, 1), A first; computeEdgeTable turns them into the body's face indices.
function roundableEdge(edge, sides, stats) {
  const curve = curveOf(edge);
  try {
    if (UNROUNDABLE.has(curve.kind)) return null;
    const middle = curve.at(0.5);
    const normals = sides.map(({ face, props, local }) => normalOnFace(face, props(), local, middle, stats));
    const [first, second] = normals;
    const sum = first.map((value, axis) => value + second[axis]);
    const length = Math.hypot(...sum);
    if (dot3(first, second) > FLAT_ANGLE || length < 1e-3) return null;
    const [a, b] = orderedEnds(curve.start(), curve.end());
    const tangent = unit3(curve.tangent(0.5));
    const frame = { ...edgeFrame(tangent, sides.map(({ local }, side) => ({ face: side, n: normals[side], backward: local.orientation === 'backward' }))), kind: curve.kind, middle, a, b };
    if (curve.kind === 'LINE') frame.tangent = unit3(b.map((value, axis) => value - a[axis]));
    else if (curve.kind === 'CIRCLE') frame.circle = circleOfCurve(curve);
    return { a, b, m: middle, d: sum.map((value) => -value / length), frame, points: samples(curve, curve.kind === 'LINE' ? 1 : EDGE_SAMPLES) };
  } finally { curve.delete(); }
}
// What selection and Move / Align references read of every body edge.
function edgeRow(edge) {
  const curve = curveOf(edge);
  try {
    const start = curve.start(), end = curve.end();
    const [a, b] = orderedEnds(start, end);
    const row = { a, m: curve.at(0.5), b, sa: a === start, kind: curve.kind };
    // As move-kernel.js edgeReferenceData: a circular edge too short to define its circle from three points (a sliver arc) is
    // still an edge, just not a centre or an axis.
    if (curve.kind === 'CIRCLE') {
      let circle = null;
      try { circle = circleThrough(curve.at(0), curve.at(1 / 3), curve.at(2 / 3)); } catch { circle = null; }
      if (circle && [...circle.center, circle.radius].every(Number.isFinite)) row.circle = circle;
    }
    return row;
  } finally { curve.delete(); }
}
function edgeSamples(edge) {
  const curve = curveOf(edge);
  try { return samples(curve, edgeSteps(edge, curve.kind)); } finally { curve.delete(); }
}

// The whole table of a shape. `options.stats` (an object) counts how the normals were found ({ pcurve, projected });
// `options.cache` (createRecordCache) serves what an identical edge with identical faces had before.
// `options.only`: a part of the table, for finding a named reference (reference-names-kernel.js), tablePart below.
// -> { faceCount, edgeCount, roundable: [...], edges: [...] }, plain data:
//   roundable[i] = { edge (index in the body's edge list), faceIndices, a, m, b, d, frame: { faces (face indices, A first), u, n,
//                    convex, k, kind, middle, a, b, tangent? | circle? }, points (its display samples) }, in the order the kernel
//                    always listed them;
//   edges[j]     = { a, m, b, sa (whether `a` is the edge's start), kind, circle?, points? } for every body edge (samples only for
//                    edges that are not roundable: a roundable edge's selection record keeps its roundable record's samples).
// Values may be shared with the cache (frozen): read them, never change them.
export function computeEdgeTable(shape, options = {}) {
  const oc = getOC();
  const { stats = null, cache = null, only = null } = options;
  if (only) return tablePart(shape, only, options);
  const cached = (kind, handles, compute) => (cache ? cache.get(kind, handles, compute) : compute());
  const faces = shapeFaces(shape);
  const edges = shapeEdges(shape);
  const owned = [];
  const props = new Map();
  const keys = new Map();
  try {
    const edgeIndex = identityIndex(edges);
    // Each edge with the faces it bounds (each face once), grouped as the kernel always grouped them (by hash, in first-seen order).
    const buckets = new Map();
    faces.forEach((face, faceIndex) => {
      const local = shapeEdges(face);
      owned.push(...local);
      for (const edge of local) {
        const hash = oc.ReplicadShapeHasher.HashCode(edge.wrapped, HASH_CODE_MAX);
        const bucket = buckets.get(hash) ?? [];
        let entry = bucket.find((item) => item.edge.wrapped.IsSame(edge.wrapped));
        if (!entry) { entry = { edge, local: [], indices: [] }; bucket.push(entry); buckets.set(hash, bucket); }
        entry.local.push(edge);
        entry.indices.push(faceIndex);
      }
    });
    const faceProps = (index) => props.get(index) ?? props.set(index, new oc.BRepGProp_Face(faces[index].wrapped, false)).get(index);
    const faceKey = (index) => keys.get(index) ?? keys.set(index, cache ? surfaceKey(faces[index]) ?? faces[index] : null).get(index);
    const roundable = [];
    const isRoundable = new Set();
    for (const bucket of buckets.values()) {
      for (const { edge, local, indices } of bucket) {
        if (indices.length !== 2 || indices[0] === indices[1]) continue;
        // The key: the edge as each face holds it (which also gives its curve on each face's surface) and each face's surface where
        // it is placed (surfaceKey), or for a surface that is not analytic the face itself.
        const found = cached('frame', [edge, ...local, ...indices.map(faceKey)],
          () => roundableEdge(edge, indices.map((index, side) => ({ face: faces[index], props: () => faceProps(index), local: local[side] })), stats));
        if (!found) continue;
        const index = edgeIndex(edge);
        if (index < 0) throw new Error('an edge of a face is not an edge of its body');
        isRoundable.add(index);
        roundable.push({ ...found, edge: index, faceIndices: indices, frame: rimFrame(found.frame, indices, (i) => faces[i]) });
      }
    }
    const all = edges.map((edge, index) => {
      const row = cached('edge', [edge], () => edgeRow(edge));
      return isRoundable.has(index) ? row : { ...row, points: cached('samples', [edge], () => edgeSamples(edge)) };
    });
    return { faceCount: faces.length, edgeCount: edges.length, roundable, edges: all };
  } finally {
    free([...props.values()]);
    free([...keys.values()].filter((key) => key instanceof SurfaceKey));
    free(owned);
    free(faces);
    free(edges);
  }
}

// A part of the table (computeEdgeTable with `options.only`): `roundable` holds the roundable edges whose two faces are as `only`
// says, the very records of the whole table in its order, and `edges` the rows of those edges and of the edges `only.edges` (edge
// indices), without samples; every other entry of `edges` is empty, and `edges.length` is still the body's edge count. `only`:
//   { faces: Set }            the edges with a face among `faces`;
//   { pairs: [[Set, Set]] }   the edges with one face in the first set of a pair and the other in its second;
//   edges: Set (optional)     the edge indices whose rows are wanted besides.
// The body is walked as the whole table walks it (every face's edges, each sub-shape once, in OpenCascade's explorer order), but by
// hash and identity alone: only the edges the part holds, their faces and the edges whose rows are wanted are made into replicad
// shapes, measured and looked up in the record cache. -> { faceCount, edgeCount, roundable, edges, partial: true }.
function tablePart(shape, only, { stats = null, cache = null } = {}) {
  const oc = getOC();
  const cached = (kind, handles, compute) => (cache ? cache.get(kind, handles, compute) : compute());
  const hashOf = (item) => oc.ReplicadShapeHasher.HashCode(item, HASH_CODE_MAX);
  const raw = [];
  const owned = [];
  const props = new Map();
  const keys = new Map();
  const wrap = (item) => { const shaped = cast(item); owned.push(shaped); return shaped; };
  const takes = only.faces ? (indices) => indices.some((index) => only.faces.has(index))
    : (indices) => only.pairs.some(([first, second]) => (first.has(indices[0]) && second.has(indices[1])) || (second.has(indices[0]) && first.has(indices[1])));
  const near = only.faces ? (index) => only.faces.has(index) : (index) => only.pairs.some(([first, second]) => first.has(index) || second.has(index));
  try {
    // Each sub-shape of `of` once, at its first occurrence (exploreUnique's order), as OpenCascade shapes (held in `raw`).
    const unique = (of, kind) => {
      const explorer = new oc.TopExp_Explorer(of, oc.TopAbs_ShapeEnum[`TopAbs_${kind}`], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
      const buckets = new Map();
      const out = [];
      try {
        while (explorer.More()) {
          const item = explorer.Current();
          const hash = hashOf(item);
          const bucket = buckets.get(hash);
          if (bucket?.some((kept) => kept.IsSame(item))) item.delete();
          else { raw.push(item); out.push({ item, hash }); if (bucket) bucket.push(item); else buckets.set(hash, [item]); }
          explorer.Next();
        }
      } finally { explorer.delete(); }
      return out;
    };
    const faces = unique(shape.wrapped ?? shape, 'FACE').map(({ item }) => item);
    // The edges of the faces the part is about, by hash: each with every face it bounds (in face order), as the whole table groups
    // them (by hash, in first-seen order, then by identity).
    const entries = new Map();
    faces.forEach((face, faceIndex) => {
      if (!near(faceIndex)) return;
      for (const { item, hash } of unique(face, 'EDGE')) {
        const bucket = entries.get(hash) ?? entries.set(hash, []).get(hash);
        if (!bucket.some((entry) => entry.first.IsSame(item))) bucket.push({ first: item, hash, local: [], indices: [], seen: Infinity });
      }
    });
    const hashSeen = new Map();
    let position = 0;
    faces.forEach((face, faceIndex) => {
      for (const { item, hash } of unique(face, 'EDGE')) {
        position++;
        if (!hashSeen.has(hash)) hashSeen.set(hash, position);
        const entry = entries.get(hash)?.find((candidate) => candidate.first.IsSame(item));
        if (!entry) continue;
        entry.seen = Math.min(entry.seen, position);
        entry.local.push(item);
        entry.indices.push(faceIndex);
      }
    });
    // The body's edges: the index of each edge of the part, and the rows asked for.
    const wanted = new Map(); // hash -> entries of the part
    const parted = [...entries.values()].flat().filter((entry) => entry.indices.length === 2 && entry.indices[0] !== entry.indices[1] && takes(entry.indices));
    for (const entry of parted) (wanted.get(entry.hash) ?? wanted.set(entry.hash, []).get(entry.hash)).push(entry);
    const rowsWanted = only.edges ?? new Set();
    const bodyEdges = new Map(); // edge index -> its OpenCascade shape
    const edgeList = unique(shape.wrapped ?? shape, 'EDGE');
    edgeList.forEach(({ item, hash }, index) => {
      const entry = wanted.get(hash)?.find((candidate) => candidate.first.IsSame(item));
      if (entry) entry.index = index;
      if (entry || rowsWanted.has(index)) bodyEdges.set(index, item);
    });
    const faceOf = new Map();
    const faceAt = (index) => faceOf.get(index) ?? faceOf.set(index, wrap(faces[index])).get(index);
    const faceProps = (index) => props.get(index) ?? props.set(index, new oc.BRepGProp_Face(faceAt(index).wrapped, false)).get(index);
    const faceKey = (index) => keys.get(index) ?? keys.set(index, cache ? surfaceKey(faceAt(index)) ?? faceAt(index) : null).get(index);
    // In the whole table's order: by the first occurrence of the edge's hash, then of the edge.
    parted.sort((x, y) => hashSeen.get(x.hash) - hashSeen.get(y.hash) || x.seen - y.seen);
    const roundable = [];
    const isRoundable = new Set();
    for (const entry of parted) {
      if (entry.index === undefined) throw new Error('an edge of a face is not an edge of its body');
      const local = entry.local.map(wrap);
      const edge = local[0];
      const { indices } = entry;
      const found = cached('frame', [edge, ...local, ...indices.map(faceKey)],
        () => roundableEdge(edge, indices.map((index, side) => ({ face: faceAt(index), props: () => faceProps(index), local: local[side] })), stats));
      if (!found) continue;
      isRoundable.add(entry.index);
      roundable.push({ ...found, edge: entry.index, faceIndices: indices, frame: rimFrame(found.frame, indices, faceAt) });
    }
    const rows = new Array(edgeList.length);
    for (const index of new Set([...isRoundable, ...rowsWanted])) {
      if (!bodyEdges.has(index)) continue;
      const edge = wrap(bodyEdges.get(index));
      rows[index] = cached('edge', [edge], () => edgeRow(edge));
    }
    return { faceCount: faces.length, edgeCount: edgeList.length, roundable, edges: rows, partial: true };
  } finally {
    free([...props.values()]);
    free([...keys.values()].filter((key) => key instanceof SurfaceKey));
    free(owned);
    free(raw);
  }
}

// ---- Records of unchanged faces and edges ----------------------------------------------------------------------------------------
// Most of a part is untouched by a preview's operation: a fillet makes a few new faces and edges and leaves every other face and edge
// the very same OpenCascade sub-shape (the same TShape, at the same location, with the same orientation). What the display and the
// edge table work out from such a sub-shape alone (or from an edge and its two faces' surfaces) is kept here and served again by
// identity: each entry holds handles on the sub-shapes it was made from and is found only for sub-shapes IsEqual to them (a handle
// held keeps its TShape alive, so an identity can never be reused by another shape). Values are frozen when stored.
// Bounded: entries not used by the last `keep` evaluations that asked anything are released (an evaluation that only reads
// checkpoints asks nothing), at most `maxEntries` entries and `maxNumbers` sampled coordinates are held (beyond that a value is
// computed and not kept), and `prune` / `dispose` release on demand (kernel.js: the end of an edit session, and the evaluator's
// disposal).

// What a frame reads of a face: its surface where the face puts it. A face's normal at a point of its boundary is the normal of
// its surface (at the edge's pcurve on that surface: the curve the edge holds for this surface and location, or for a plane one made
// from the edge's own 3D curve), placed by the
// face's location and turned by its orientation; for an analytic surface (plane, cylinder, cone, sphere, torus) it does not depend
// on where the face is trimmed. So a face an operation trimmed (a new face on the same surface object) gives the frames of its
// untouched edges again. A B-spline or other surface is evaluated within the face's bounds (its span choice at a knot can depend on
// them), so there the face itself stays the key. The surface is held through OpenCascade's reference-counted handle (an embind smart
// pointer), so a held key keeps it alive and its identity cannot be reused.
const ANALYTIC = new Set(['PLANE', 'CYLINDRE', 'CONE', 'SPHERE', 'TORUS']);
class SurfaceKey {
  constructor(surface, location, orientation) { Object.assign(this, { surface, location, orientation }); }
  get hashPart() { return 'S'; }
  same(other) { return other instanceof SurfaceKey && this.orientation === other.orientation && this.surface.isAliasOf(other.surface) && this.location.IsEqual(other.location); }
  hold() { return new SurfaceKey(this.surface.clone(), new (getOC().TopLoc_Location)(this.location), this.orientation); }
  delete() { this.surface.delete(); this.location.delete(); }
}
function surfaceKey(face) {
  if (!ANALYTIC.has(face.geomType)) return null;
  const oc = getOC();
  const location = new oc.TopLoc_Location();
  try { return new SurfaceKey(oc.BRep_Tool.Surface(face.wrapped, location), location, face.wrapped.Orientation()); }
  catch { location.delete(); return null; }
}
// A key part: an OpenCascade sub-shape (matched IsEqual: the same TShape, location and orientation) or a SurfaceKey.
const partHash = (part) => (part instanceof SurfaceKey ? part.hashPart : getOC().ReplicadShapeHasher.HashCode(part.wrapped, HASH_CODE_MAX));
const partSame = (held, part) => (held instanceof SurfaceKey ? held.same(part) : !(part instanceof SurfaceKey) && held.wrapped.IsEqual(part.wrapped));
const partHold = (part) => (part instanceof SurfaceKey ? part.hold() : part.clone());

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze); }
  return value;
};
const numbersIn = (value) => (Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.values(value).reduce((sum, item) => sum + numbersIn(item), 0) : 1);
export function createRecordCache({ keep = 3, maxEntries = 40000, maxNumbers = 2000000 } = {}) {
  const buckets = new Map();
  let entries = 0, numbers = 0, generation = 0, started = false;
  let counts = {};
  const release = (entry) => { free(entry.held); entries--; numbers -= entry.numbers; };
  const prune = (keepCount) => {
    for (const [key, bucket] of buckets) {
      const kept = bucket.filter((entry) => { if (keepCount > 0 && entry.used > generation - keepCount) return true; release(entry); return false; });
      if (kept.length) buckets.set(key, kept); else buckets.delete(key);
    }
  };
  return {
    // A new evaluation: the first lookup in it starts a generation (and releases entries too old to keep).
    begin() { started = false; counts = {}; },
    get(kind, handles, compute) {
      if (!started) { started = true; generation++; prune(keep); }
      const key = `${kind}:${handles.map(partHash).join(',')}`;
      const count = counts[kind] ??= { hits: 0, misses: 0 };
      const bucket = buckets.get(key);
      const hit = bucket?.find((entry) => entry.held.every((held, index) => partSame(held, handles[index])));
      if (hit) { hit.used = generation; count.hits++; return hit.value; }
      count.misses++;
      const value = deepFreeze(compute());
      const size = numbersIn(value);
      if (entries < maxEntries && numbers + size <= maxNumbers) {
        const entry = { held: handles.map(partHold), value, used: generation, numbers: size };
        if (bucket) bucket.push(entry); else buckets.set(key, [entry]);
        entries++; numbers += size;
      }
      return value;
    },
    // Keep only what the last `keepCount` generations used (0: release everything).
    prune(keepCount = 1) { prune(keepCount); },
    // This evaluation's hits and misses by kind, and what is held.
    report: () => ({ ...structuredClone(counts), entries, numbers }),
    dispose() { prune(0); buckets.clear(); },
  };
}

// The table's roundable edges as roundBodies works with them, with handles on `shape` (the caller frees them with `release`).
// The table must have been computed from this very shape (kernel.js edgeTableOf checks its hash; the list sizes are checked here).
export function bindEdgeTable(table, shape) {
  const faces = shapeFaces(shape);
  const edges = shapeEdges(shape);
  const release = () => { free(faces); free(edges); };
  try {
    if (faces.length !== table.faceCount || edges.length !== table.edgeCount) throw new Error('the edge table is not of this shape');
    const found = table.roundable.map((item) => {
      const edge = edges[item.edge];
      return {
        edge, a: item.a, b: item.b, m: item.m, d: item.d, faceIndices: item.faceIndices,
        frame: { ...item.frame, faces: item.frame.faces.map((index) => faces[index]) },
      };
    });
    return { found, faces, edges, release };
  } catch (error) { release(); throw error; }
}
