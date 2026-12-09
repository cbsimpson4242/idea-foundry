// The edge records as the kernel made them before src/edge-table-kernel.js (each face normal found by projecting the edge's
// midpoint onto the surface, every point through replicad's own pointAt), kept as the reference the new table is compared with
// (tests/edge-table-kernel.test.js), and the comparison itself.
import { getOC } from 'replicad';
import { edgeReferenceData } from '../src/move-kernel.js';
import { cross as cross3, dot as dot3, orderFaces, setbackFactor, unit as unit3 } from '../src/round-section.js';
import { edgeKey, orderedEnds } from '../src/round.js';
import { computeEdgeTable, shapeEdges, shapeFaces } from '../src/edge-table-kernel.js';

const UNROUNDABLE = new Set(['OTHER_CURVE']);
const EDGE_SAMPLES = 48;
const FLAT_ANGLE = 0.9995;

function edgeFrame(edge, faces, edges, middle) {
  const tangent = unit3(edge.tangentAt(0.5).toTuple());
  const sides = faces.map((face, index) => {
    const n = unit3(face.normalAt(middle).toTuple());
    const along = edges[index].orientation === 'backward' ? tangent.map((value) => -value) : tangent;
    return { face, n, u: unit3(cross3(n, along)) };
  });
  if (!orderFaces(sides[0].u, sides[1].u)) sides.reverse();
  const [first, second] = sides;
  return { faces: [first.face, second.face], u: [first.u, second.u], n: [first.n, second.n], convex: dot3(first.u, second.n) < 0, k: setbackFactor(first.u, second.u) };
}
function circleOfEdge(edge) {
  const [p, q, r] = [0, 1 / 3, 2 / 3].map((at) => edge.pointAt(at).toTuple());
  const ab = q.map((value, axis) => value - p[axis]);
  const ac = r.map((value, axis) => value - p[axis]);
  const n = cross3(ab, ac);
  const nn = dot3(n, n);
  const toCentre = cross3(n, ab).map((value, axis) => (value * dot3(ac, ac) + cross3(ac, n)[axis] * dot3(ab, ab)) / (2 * nn));
  const centre = p.map((value, axis) => value + toCentre[axis]);
  const radius = Math.hypot(...toCentre);
  const first = edge.startPoint.toTuple();
  const last = edge.endPoint.toTuple();
  const closed = Math.hypot(...first.map((value, axis) => value - last[axis])) <= 1e-7 * Math.max(1, radius);
  const middle = edge.pointAt(0.5).toTuple();
  const angle = (from, to) => { const x = unit3(from.map((value, axis) => value - centre[axis])); const y = unit3(to.map((value, axis) => value - centre[axis])); return Math.acos(Math.max(-1, Math.min(1, dot3(x, y)))); };
  return { centre, axis: unit3(n), radius, closed, sweep: closed ? 2 * Math.PI : angle(first, middle) + angle(middle, last) };
}
export function referenceRoundableEdges(shape) {
  const buckets = new Map();
  const faceList = shape.faces;
  faceList.forEach((face, faceIndex) => {
    for (const edge of face.edges) {
      const bucket = buckets.get(edge.hashCode) ?? [];
      let entry = bucket.find((item) => item.edge.isSame(edge));
      if (!entry) { entry = { edge, faces: [], edges: [], indices: [] }; bucket.push(entry); buckets.set(edge.hashCode, bucket); }
      entry.faces.push(face);
      entry.edges.push(edge);
      entry.indices.push(faceIndex);
    }
  });
  const found = [];
  for (const bucket of buckets.values()) {
    for (const { edge, faces, edges, indices } of bucket) {
      if (UNROUNDABLE.has(edge.geomType) || faces.length !== 2 || faces[0].isSame(faces[1])) continue;
      const middle = edge.pointAt(0.5);
      const first = unit3(faces[0].normalAt(middle).toTuple());
      const second = unit3(faces[1].normalAt(middle).toTuple());
      const sum = first.map((value, axis) => value + second[axis]);
      const length = Math.hypot(...sum);
      if (dot3(first, second) > FLAT_ANGLE || length < 1e-3) continue;
      const [a, b] = orderedEnds(edge.startPoint.toTuple(), edge.endPoint.toTuple());
      const frame = { ...edgeFrame(edge, faces, edges, middle), kind: edge.geomType, middle: middle.toTuple(), a, b };
      if (edge.geomType === 'LINE') frame.tangent = unit3(b.map((value, axis) => value - a[axis]));
      else if (edge.geomType === 'CIRCLE') frame.circle = circleOfEdge(edge);
      found.push({ edge, a, b, m: middle.toTuple(), d: sum.map((value) => -value / length), frame, faceIndices: indices });
    }
  }
  return { found, faceList };
}
const edgeSteps = (edge) => {
  if (edge.geomType === 'LINE') return 1;
  if (edge.geomType === 'CIRCLE' || edge.geomType === 'ELLIPSE') return EDGE_SAMPLES;
  let length = 0;
  try { length = edge.length; } catch { length = 0; }
  return Math.max(EDGE_SAMPLES, Math.min(4096, Math.ceil(length / 0.5) || EDGE_SAMPLES));
};
export function referenceSelectionEdgeRecords(body, roundable) {
  const byKey = new Map(roundable.map(edge => [edge.key, edge]));
  const found = new Map();
  const all = body.shape.edges;
  all.forEach((edge, index) => {
    const [a, b] = orderedEnds(edge.startPoint.toTuple(), edge.endPoint.toTuple());
    const m = edge.pointAt(0.5).toTuple();
    const key = edgeKey(body.id, a, m, b);
    if (found.has(key)) return;
    let record = byKey.get(key);
    if (!record) {
      const points = [];
      const steps = edgeSteps(edge);
      for (let step = 0; step <= steps; step++) points.push(...edge.pointAt(step / steps).toTuple());
      record = { key, body: body.id, a, m, b, points, moved: Boolean(body.moved), roundable: false };
    }
    found.set(key, { ...record, ...edgeReferenceData(edge, index, all.length) });
  });
  return [...found.values()];
}
export function referenceEdgeRecords(body, found) {
  return found.map(({ edge, a, m, b, d, frame, faceIndices }) => {
    const steps = edge.geomType === 'LINE' ? 1 : EDGE_SAMPLES;
    const points = [];
    for (let step = 0; step <= steps; step++) points.push(...edge.pointAt(step / steps).toTuple());
    return { key: edgeKey(body.id, a, m, b), body: body.id, a, m, b, d, u: frame.u, k: frame.k, convex: frame.convex, points, moved: Boolean(body.moved), faces: faceIndices, curve: frame.kind };
  });
}

// Compares the table of `shape` with the reference. Every value must be identical (the same numbers, bit for bit) except those
// that depend on the face normals (d, u, n, k), which must agree within `tolerance`. Returns what was compared and the largest
// normal-dependent difference, or throws with the first difference.
// Unit vectors: the largest difference of a component (about the angle between them, without acos's loss of precision near 0).
const angleOf = (x, y) => Math.max(...x.map((value, axis) => Math.abs(value - y[axis])));
export function compareWithReference(shape, { tolerance = 1e-9, id = 'body' } = {}) {
  const stats = { pcurve: 0, projected: 0 };
  const table = computeEdgeTable(shape, { stats });
  const { found, faceList } = referenceRoundableEdges(shape);
  const fail = (what) => { throw new Error(`${id}: ${what}`); };
  const same = (x, y, what) => { if (JSON.stringify(x) !== JSON.stringify(y)) fail(`${what} differs: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`); };
  let worst = 0;
  const near = (x, y, what) => {
    const delta = angleOf(x, y);
    worst = Math.max(worst, delta);
    if (!(delta <= tolerance)) fail(`${what} differs by ${delta}`);
  };
  const kinds = new Map();
  try {
    // The lists in replicad's order.
    const fastFaces = shapeFaces(shape), fastEdges = shapeEdges(shape), edgeList = shape.edges;
    try {
      same(fastFaces.length, faceList.length, 'face count');
      fastFaces.forEach((face, index) => { if (!face.wrapped.IsEqual(faceList[index].wrapped)) fail(`face ${index} is not replicad's`); });
      same(fastEdges.length, edgeList.length, 'edge count');
      fastEdges.forEach((edge, index) => { if (!edge.wrapped.IsEqual(edgeList[index].wrapped)) fail(`edge ${index} is not replicad's`); });
    } finally { [...fastFaces, ...fastEdges, ...edgeList].forEach((item) => item.delete()); }
    same(table.roundable.length, found.length, 'roundable edge count');
    found.forEach((item, index) => {
      const mine = table.roundable[index];
      same([mine.a, mine.m, mine.b, mine.faceIndices], [item.a, item.m, item.b, item.faceIndices], `roundable ${index} position`);
      same([mine.frame.kind, mine.frame.middle, mine.frame.a, mine.frame.b, mine.frame.tangent, mine.frame.circle, mine.frame.convex],
        [item.frame.kind, item.frame.middle, item.frame.a, item.frame.b, item.frame.tangent, item.frame.circle, item.frame.convex], `roundable ${index} frame`);
      same(mine.frame.faces, item.frame.faces.map((face) => faceList.findIndex((other) => other.isSame(face))), `roundable ${index} face order`);
      near(mine.d, item.d, `roundable ${index} d`);
      [0, 1].forEach((side) => { near(mine.frame.u[side], item.frame.u[side], `roundable ${index} u`); near(mine.frame.n[side], item.frame.n[side], `roundable ${index} n`); });
      const k = Math.abs(mine.frame.k - item.frame.k) / Math.max(1, Math.abs(item.frame.k));
      worst = Math.max(worst, k);
      if (!(k <= tolerance || mine.frame.k === item.frame.k)) fail(`roundable ${index} k differs by ${k}`);
      const key = `${item.frame.kind} ${item.frame.convex ? 'convex' : 'concave'}`;
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    });
    const body = { id, shape };
    const reference = referenceEdgeRecords(body, found);
    const selection = referenceSelectionEdgeRecords(body, reference);
    const strip = (record) => { const { d, u, k, ...rest } = record; void d; void u; void k; return rest; };
    // The kernel's records are made from these rows (kernel.js edgeRecords / selectionEdgeRecords): every value but the
    // normal-dependent ones must be the old one.
    let seams = 0;
    const oc = getOC();
    for (const record of selection) {
      const row = table.edges[record.index];
      if (!row) fail(`edge ${record.index} is missing from the table`);
      same([row.a, row.m, row.b, row.sa, row.circle ?? null, row.kind === 'LINE'], [record.a, record.m, record.b, record.sa, record.circle ?? null, Boolean(record.line)], `edge ${record.index}`);
      const roundable = table.roundable.find((item) => item.edge === record.index);
      same(roundable ? roundable.points : row.points, record.points, `edge ${record.index} samples`);
    }
    // Seams: edges a face meets on both sides (a cylinder's or a sphere's), never roundable but always selectable.
    const bodyEdges = shape.edges;
    try {
      bodyEdges.forEach((edge, index) => {
        if (faceList.some((face) => oc.BRep_Tool.IsClosed(edge.wrapped, face.wrapped))) {
          seams++;
          if (table.roundable.some((item) => item.edge === index)) fail(`seam ${index} is listed as roundable`);
          if (!selection.some((record) => record.index === index) && !selection.some((record) => record.key === edgeKey(id, table.edges[index].a, table.edges[index].m, table.edges[index].b))) fail(`seam ${index} is not selectable`);
        }
      });
    } finally { bodyEdges.forEach((edge) => edge.delete()); }
    return { stats, worst, seams, kinds: Object.fromEntries(kinds), roundable: found.length, edges: table.edges.length, reference: reference.map(strip), selection, table };
  } finally { faceList.forEach((face) => face.delete()); }
}
