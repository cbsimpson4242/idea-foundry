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

// The whole table of a shape. `options.stats` (an object) counts how the normals were found ({ pcurve, projected }).
// -> { faceCount, edgeCount, roundable: [...], edges: [...] }, plain data:
//   roundable[i] = { edge (index in the body's edge list), faceIndices, a, m, b, d, frame: { faces (face indices, A first), u, n,
//                    convex, k, kind, middle, a, b, tangent? | circle? } }, in the order the kernel always listed them;
//                    points: its display samples;
//   edges[j]     = { a, m, b, sa (whether `a` is the edge's start), kind, circle?, points? } for every body edge (samples only for
//                    edges that are not roundable: a roundable edge's selection record keeps its roundable record's samples).
export function computeEdgeTable(shape, options = {}) {
  const oc = getOC();
  const faces = shapeFaces(shape);
  const edges = shapeEdges(shape);
  const owned = [];
  const props = new Map();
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
    const roundable = [];
    const isRoundable = new Set();
    for (const bucket of buckets.values()) {
      for (const { edge, local, indices } of bucket) {
        if (indices.length !== 2 || indices[0] === indices[1]) continue;
        const curve = curveOf(edge);
        try {
          if (UNROUNDABLE.has(curve.kind)) continue;
          const middle = curve.at(0.5);
          const normals = indices.map((faceIndex, side) => normalOnFace(faces[faceIndex], faceProps(faceIndex), local[side], middle, options.stats));
          const [first, second] = normals;
          const sum = first.map((value, axis) => value + second[axis]);
          const length = Math.hypot(...sum);
          if (dot3(first, second) > FLAT_ANGLE || length < 1e-3) continue;
          const [a, b] = orderedEnds(curve.start(), curve.end());
          const tangent = unit3(curve.tangent(0.5));
          const sides = indices.map((faceIndex, side) => ({ face: faceIndex, n: normals[side], backward: local[side].orientation === 'backward' }));
          const frame = { ...edgeFrame(tangent, sides), kind: curve.kind, middle, a, b };
          if (curve.kind === 'LINE') frame.tangent = unit3(b.map((value, axis) => value - a[axis]));
          else if (curve.kind === 'CIRCLE') frame.circle = circleOfCurve(curve);
          const index = edgeIndex(edge);
          if (index < 0) throw new Error('an edge of a face is not an edge of its body');
          isRoundable.add(index);
          roundable.push({ edge: index, faceIndices: indices, a, b, m: middle, d: sum.map((value) => -value / length), frame,
            points: samples(curve, curve.kind === 'LINE' ? 1 : EDGE_SAMPLES) });
        } finally { curve.delete(); }
      }
    }
    // Every body edge: what selection and Move / Align references read of it.
    const all = edges.map((edge, index) => {
      const curve = curveOf(edge);
      try {
        const start = curve.start(), end = curve.end();
        const [a, b] = orderedEnds(start, end);
        const record = { a, m: curve.at(0.5), b, sa: a === start, kind: curve.kind };
        // As move-kernel.js edgeReferenceData: a circular edge too short to define its circle from three points (a sliver arc) is
        // still an edge, just not a centre or an axis.
        if (curve.kind === 'CIRCLE') {
          let circle = null;
          try { circle = circleThrough(curve.at(0), curve.at(1 / 3), curve.at(2 / 3)); } catch { circle = null; }
          if (circle && [...circle.center, circle.radius].every(Number.isFinite)) record.circle = circle;
        }
        if (!isRoundable.has(index)) record.points = samples(curve, edgeSteps(edge, curve.kind));
        return record;
      } finally { curve.delete(); }
    });
    return { faceCount: faces.length, edgeCount: edges.length, roundable, edges: all };
  } finally {
    free([...props.values()]);
    free(owned);
    free(faces);
    free(edges);
  }
}

// The table's roundable edges as roundBodies works with them, with handles on `shape` (the caller frees them with `release`).
// The table must have been computed from this very shape or one IsSame with it (the caller checks; the list sizes are checked here).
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
