import { getOC } from 'replicad';
import { shapeEdges, shapeFaces } from './edge-table-kernel.js';
import { namesOf } from './topology-names-kernel.js';
import { edgeRecordNames, publicNames } from './topology-names.js';
import { faceRecordNames } from './face-names.js';
import { validateViewRequest } from './drawing-views.js';

// Drawing views (docs/DRAWINGS.md): the exact line work of one view of the model, by OpenCascade's hidden-line removal
// (HLRBRep_Algo with an orthographic HLRAlgo_Projector), run in the analysis worker on the exact bodies (kernel.js analyze ->
// solid-analysis.js), never on the display mesh.
//
// request: { op: 'drawingView', normal, right, bodies: [ids] | null }   normal: towards the viewer; right: the view's x axis
// (the view's y axis, up, is normal x right). Every class of line is computed at once, so the per-view display settings (hidden
// lines dashed or off, tangent edges off, thin or full) never need a new computation.
// -> {
//   curves: [{ c: class, g: curve, s: source }]   in model millimetres on the view plane (x along right, y along up)
//     class: 'visible' | 'hidden' (sharp edges), 'smooth' | 'smooth-hidden' (tangent edges between G1 faces),
//            'outline' | 'outline-hidden' (silhouettes of curved faces). Seams (RgN) and isolines are not drawn.
//     curve: drawing.js raw curves: { kind: 'line', a, b } | { kind: 'conic', c, u, v, sweep, start, end } | { kind: 'bezier', p }
//     source: { b: body id, e: edge index, n?: edge name } for edges, { b, f: face index, n?: face names } for silhouettes,
//             plus `alt` (how many other model edges or faces project onto the same place) when the match was not unique;
//             null when no model edge could be found (never expected; reported in `stats.unlinked`).
//   centres: [{ kind: 'mark', c, r, s }  a circle seen along its axis (its centre and radius),
//             { kind: 'line', a, b, s }  the axis of a cylinder seen from the side, between the ends of the cylinder]
//   model: { [body id]: { edges, faces } }   every edge and face of each drawn body as exact model geometry (modelTable below),
//     for the sheet's dimensions,
//   anchor: the view-plane position of the centre of the bodies' bounding box (views of the same bodies line up on it),
//   extent: { min, max } of the drawn curves, skipped: body ids without exact geometry (meshes), missing: ids not in the model,
//   stats: { edges, approximated, unlinked, ms }
// }
// Lines, circles and ellipses are exact. A B-spline or Bezier piece of degree 3 or less is converted to its exact cubic Bezier spans;
// any other curve (rational or higher-degree splines, offset curves, OpenCascade's own approximated silhouettes of B-spline surfaces)
// is fitted by cubic Bezier spans within APPROXIMATION_TOLERANCE of the exact curve and counted in `stats.approximated`.
export const APPROXIMATION_TOLERANCE = 1e-4; // mm on the model
const LINK_TOLERANCE = 1e-5; // mm, relative to the size of the view (at least this)
const SAMPLES = 32;
const CLASSES = [['visible', 'VCompound'], ['hidden', 'HCompound'], ['smooth', 'Rg1LineVCompound'], ['smooth-hidden', 'Rg1LineHCompound']];
const OUTLINES = [['outline', 'OutLineVCompound'], ['outline-hidden', 'OutLineHCompound']];

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tuple = (point) => { try { return [point.X(), point.Y(), point.Z()]; } finally { point.delete(); } };
const near2 = (a, b, tolerance) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;

function edgesOf(compound) {
  const oc = getOC();
  const out = [];
  if (!compound || compound.IsNull()) return out;
  const explorer = new oc.TopExp_Explorer(compound, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  try {
    for (; explorer.More(); explorer.Next()) { const current = explorer.Current(); out.push(oc.TopoDS.Edge(current)); current.delete(); }
  } finally { explorer.delete(); }
  return out;
}

// ---- Exact 2D curves of a projected edge ---------------------------------------------------------------------------------------------
// A cubic Bezier from the curve's points and exact first derivatives at both ends of [a, b] (the Hermite form): the exact span when
// the curve is a polynomial of degree 3 or less on [a, b].
function hermite(at, d1, a, b) {
  const h = (b - a) / 3;
  const p0 = at(a), p3 = at(b), t0 = d1(a), t1 = d1(b);
  return { kind: 'bezier', p: [p0, [p0[0] + t0[0] * h, p0[1] + t0[1] * h], [p3[0] - t1[0] * h, p3[1] - t1[1] * h], p3] };
}
const bezierAt = (p, s) => {
  const r = 1 - s;
  return [0, 1].map((i) => r * r * r * p[0][i] + 3 * r * r * s * p[1][i] + 3 * r * s * s * p[2][i] + s * s * s * p[3][i]);
};
// Spans of a generic curve: split at its polynomial pieces, each Hermite-fitted; a span off the exact curve by more than the
// tolerance is halved (up to a depth), and marked approximated.
function fittedSpans(at, d1, breaks, polynomial, report) {
  const out = [];
  const fit = (a, b, depth) => {
    const span = hermite(at, d1, a, b);
    let error = 0;
    for (const s of [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
      const exact = at(a + (b - a) * s), mine = bezierAt(span.p, s);
      error = Math.max(error, Math.hypot(exact[0] - mine[0], exact[1] - mine[1]));
    }
    if (error > APPROXIMATION_TOLERANCE && depth < 12) { fit(a, (a + b) / 2, depth + 1); fit((a + b) / 2, b, depth + 1); return; }
    if (!polynomial || error > APPROXIMATION_TOLERANCE * 1e-3) report.approximated = true;
    out.push(span);
  };
  for (let i = 0; i + 1 < breaks.length; i++) if (breaks[i + 1] - breaks[i] > 1e-14) fit(breaks[i], breaks[i + 1], 0);
  return out;
}

// A curve that lies on one straight line (a circle or an ellipse seen edge-on comes back from the hidden-line removal as a flat
// B-spline, run there and back): the segment between its two extremes along that line, each found on the exact curve by a
// golden-section search around the best sample. null when the curve is not straight.
function straightSpan(at, t0, t1) {
  const count = 48, points = [], params = [];
  for (let i = 0; i <= count; i++) { params.push(t0 + (t1 - t0) * i / count); points.push(at(params[i])); }
  const a = points[0];
  let far = a, reach = 0;
  for (const p of points) { const d = Math.hypot(p[0] - a[0], p[1] - a[1]); if (d > reach) { reach = d; far = p; } }
  if (!(reach > 0)) return [];
  const direction = [(far[0] - a[0]) / reach, (far[1] - a[1]) / reach];
  const off = (p) => Math.abs((p[0] - a[0]) * direction[1] - (p[1] - a[1]) * direction[0]);
  const tolerance = Math.max(1e-9, reach * 1e-9);
  if (points.some((p) => off(p) > tolerance)) return null;
  const along = (t) => { const p = at(t); return (p[0] - a[0]) * direction[0] + (p[1] - a[1]) * direction[1]; };
  const extreme = (sign) => {
    let best = 0;
    for (let i = 1; i <= count; i++) if (sign * along(params[i]) > sign * along(params[best])) best = i;
    let lo = params[Math.max(0, best - 1)], hi = params[Math.min(count, best + 1)];
    const ratio = (Math.sqrt(5) - 1) / 2;
    for (let k = 0; k < 80 && hi - lo > 1e-15 * Math.max(1, Math.abs(hi)); k++) {
      const x1 = hi - ratio * (hi - lo), x2 = lo + ratio * (hi - lo);
      if (sign * along(x1) >= sign * along(x2)) hi = x2; else lo = x1;
    }
    return at((lo + hi) / 2);
  };
  const lo = extreme(-1), hi = extreme(1);
  if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) <= tolerance) return [];
  if (off(lo) > tolerance || off(hi) > tolerance) return null;
  return [{ kind: 'line', a: lo, b: hi }];
}

// The edge (in the projector's plane, z = 0) as drawing curves. `report.approximated` is set when it could not be exact.
function edgeCurves(edge, report) {
  const oc = getOC();
  const types = oc.GeomAbs_CurveType;
  try { oc.BRepLib.BuildCurves3d(edge); } catch { /* the edge already has its 3D curve */ }
  const adaptor = new oc.BRepAdaptor_Curve(edge);
  try {
    const t0 = adaptor.FirstParameter(), t1 = adaptor.LastParameter();
    const at = (t) => { const p = tuple(adaptor.Value(t)); return [p[0], p[1]]; };
    const start = at(t0), end = at(t1);
    const type = adaptor.GetType();
    if (type === types.GeomAbs_Line) return Math.hypot(end[0] - start[0], end[1] - start[1]) > 0 ? [{ kind: 'line', a: start, b: end }] : [];
    if (type === types.GeomAbs_Circle || type === types.GeomAbs_Ellipse) {
      const conic = type === types.GeomAbs_Circle ? adaptor.Circle() : adaptor.Ellipse();
      try {
        const a = type === types.GeomAbs_Circle ? conic.Radius() : conic.MajorRadius();
        const b = type === types.GeomAbs_Circle ? a : conic.MinorRadius();
        const position = conic.Position();
        const x = tuple(position.XDirection()), y = tuple(position.YDirection()), c = tuple(position.Location());
        position.delete();
        // P(t) = c + a cos t X + b sin t Y, rebased so the arc runs from 0 to t1 - t0.
        const cs = Math.cos(t0), sn = Math.sin(t0);
        const u = [a * cs * x[0] + b * sn * y[0], a * cs * x[1] + b * sn * y[1]];
        const v = [-a * sn * x[0] + b * cs * y[0], -a * sn * x[1] + b * cs * y[1]];
        const sweep = Math.min(t1 - t0, Math.PI * 2);
        if (!(sweep > 0)) return [];
        const whole = Math.abs(sweep - Math.PI * 2) < 1e-12;
        return [{ kind: 'conic', c: [c[0], c[1]], u, v, sweep: whole ? Math.PI * 2 : sweep, ...(whole ? {} : { start, end }) }];
      } finally { conic.delete(); }
    }
    const d1 = (t) => {
      const point = new oc.gp_Pnt(), vector = new oc.gp_Vec();
      try { adaptor.D1(t, point, vector); return [vector.X(), vector.Y()]; } finally { point.delete(); vector.delete(); }
    };
    const flat = straightSpan(at, t0, t1);
    if (flat) return flat;
    let polynomial = false, breaks = [t0, t1];
    if (type === types.GeomAbs_BSplineCurve || type === types.GeomAbs_BezierCurve) {
      polynomial = !adaptor.IsRational() && adaptor.Degree() <= 3;
      if (type === types.GeomAbs_BSplineCurve) {
        const spline = adaptor.BSpline();
        try {
          const knots = [];
          for (let i = 1; i <= spline.NbKnots(); i++) knots.push(spline.Knot(i));
          breaks = [t0, ...knots.filter((k) => k > t0 + 1e-14 && k < t1 - 1e-14), t1];
        } finally { spline.delete(); }
      }
    } else {
      // Other curves: start from a few even pieces, then refine.
      breaks = Array.from({ length: 5 }, (_, i) => t0 + (t1 - t0) * i / 4);
    }
    const spans = fittedSpans(at, d1, breaks, polynomial, report);
    if (spans.length) { spans[0].p[0] = start; spans.at(-1).p[3] = end; }
    return spans;
  } finally { adaptor.delete(); }
}

// ---- Source records: what each model edge and face of a body looks like in this view ----------------------------------------------
function sourceOf(body, frame) {
  const oc = getOC();
  const faces = shapeFaces(body.shape), edges = shapeEdges(body.shape);
  const project = (p) => [dot3(p, frame.right), dot3(p, frame.up), dot3(p, frame.normal)];
  const records = [];
  try {
    // Each edge's faces (indices into the body's face list), for its name.
    const edgeFaces = edges.map(() => []);
    const hash = (shape) => oc.ReplicadShapeHasher.HashCode(shape, 2147483647);
    const buckets = new Map();
    edges.forEach((edge, index) => { const key = hash(edge.wrapped); (buckets.get(key) ?? buckets.set(key, []).get(key)).push(index); });
    faces.forEach((face, faceIndex) => {
      const local = shapeEdges(face);
      try {
        for (const edge of local) {
          const found = (buckets.get(hash(edge.wrapped)) ?? []).find((index) => edges[index].wrapped.IsSame(edge.wrapped));
          if (found !== undefined && !edgeFaces[found].includes(faceIndex)) edgeFaces[found].push(faceIndex);
        }
      } finally { free(local); }
    });
    const faceNames = namesOf(body);
    edges.forEach((edge, index) => {
      const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
      try {
        const t0 = adaptor.FirstParameter(), t1 = adaptor.LastParameter();
        const points = [];
        for (let i = 0; i <= SAMPLES; i++) points.push(project(tuple(adaptor.Value(t0 + (t1 - t0) * i / SAMPLES))));
        const record = { index, points, t0, t1, faces: edgeFaces[index], m3: null, circle: null };
        const mid = tuple(adaptor.Value((t0 + t1) / 2));
        record.m3 = mid;
        record.a3 = tuple(adaptor.Value(t0));
        record.b3 = tuple(adaptor.Value(t1));
        record.line = adaptor.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line;
        if (adaptor.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle) {
          const circle = adaptor.Circle();
          try {
            const axis = circle.Axis(), direction = axis.Direction();
            record.circle = { c: tuple(circle.Location()), axis: tuple(direction), r: circle.Radius(), sweep: Math.abs(t1 - t0) };
            axis.delete();
          } finally { circle.delete(); }
        }
        record.box = boxOf(points);
        records.push(record);
      } finally { adaptor.delete(); }
    });
    // The edges' names as every picker stores and resolves them (topology-names.js edgeRecordNames, as kernel.js meshBodies gives the
    // mesh's edge records): `stored`, what a pick stores (marked `full` where the release names it otherwise, `full: 23` where version
    // 22 does), `prior` and `main`, the release's and version 22's names where they differ; `name`, the edge's name without the mark,
    // for the curve's source link.
    const fits = faceNames && faceNames.length === faces.length;
    const named = edgeRecordNames(records.map((record) => ({ m: record.m3, faces: record.faces.length === 2 ? record.faces : null })), fits ? faceNames : null);
    records.forEach((record, index) => {
      const { name, priorName, mainName } = named[index];
      if (name) { record.stored = name; const { full: _mark, ...plain } = name; record.name = plain; }
      if (priorName !== undefined) record.prior = priorName;
      if (mainName !== undefined) record.main = mainName;
    });
    const faceRecords = faces.map((face, index) => {
      const type = face.geomType;
      const box = new oc.Bnd_Box();
      try {
        oc.BRepBndLib.Add(face.wrapped, box, false);
        const low = tuple(box.CornerMin()), high = tuple(box.CornerMax());
        const corners = [];
        for (const x of [low[0], high[0]]) for (const y of [low[1], high[1]]) for (const z of [low[2], high[2]]) corners.push(project([x, y, z]));
        const record = { index, type, box: boxOf(corners), edges: records.filter((edge) => edge.faces.includes(index)).map((edge) => edge.index), center: low.map((value, axis) => (value + high[axis]) / 2), size: low.map((value, axis) => high[axis] - value) };
        // The face's names as the page sees them (the public view: topology-names.js, "Two views"; the kernel's marks never leave it).
        const shown = publicNames(faceNames?.[index] ?? null);
        if (shown) record.name = shown;
        if (type === 'CYLINDRE') {
          const surface = face.surface;
          try {
            const cylinder = surface.wrapped.Cylinder();
            const position = cylinder.Position(), axis = position.Direction(), location = position.Location();
            const xAxis = position.XDirection(), yAxis = position.YDirection();
            // `sweep`: the turn the face covers about its axis (2π for a full cylinder; less for a fillet's face or any part of one).
            // The surface's point at (u, v) is at + v axis + r (cos u xAxis + sin u yAxis): the face spans [uMin, uMax] about the axis
            // from `start` (the direction at uMin), turning right-handed about the axis where the frame is direct (`turn` 1, else -1),
            // and [vMin, vMax] along it (`along`). The surface's normal points away from the axis where the frame is direct; the face's
            // own normal (out of the material) is the other way where the face is reversed: `side` 1 where the material is inside the
            // cylinder (a shaft, a boss, a round on an outside edge), -1 where it is outside (a hole, a pocket's wall).
            const uv = face.UVBounds;
            const x = tuple(xAxis), y = tuple(yAxis);
            const direct = position.Direct();
            const reversed = face.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
            record.cylinder = {
              axis: tuple(axis), at: tuple(location), r: cylinder.Radius(), sweep: Math.abs(uv.uMax - uv.uMin),
              start: [0, 1, 2].map((i) => Math.cos(uv.uMin) * x[i] + Math.sin(uv.uMin) * y[i]), turn: direct ? 1 : -1,
              along: [uv.vMin, uv.vMax], side: (direct ? 1 : -1) * (reversed ? -1 : 1),
            };
            position.delete(); cylinder.delete();
          } finally { surface.delete(); }
        } else if (type === 'PLANE') {
          // The plane the face lies in (its normal and a point of it), so a reference's fallback can tell two faces apart whose boxes
          // share a centre.
          const surface = face.surface;
          try {
            const plane = surface.wrapped.Plane();
            const position = plane.Position(), axis = position.Direction(), location = position.Location();
            record.plane = { normal: tuple(axis), at: tuple(location) };
            position.delete(); plane.delete();
          } finally { surface.delete(); }
        }
        return record;
      } finally { box.delete(); }
    });
    // The faces' names with their order among faces of the same names, as every picker stores and resolves them (face-names.js
    // faceRecordNames, as kernel.js meshBodies gives the mesh's face records), for the model table.
    const faceNamed = faceRecordNames(faceRecords.map((record) => ({ index: record.index, center: record.center })), fits ? faceNames : null);
    faceRecords.forEach((record, index) => { record.named = faceNamed[index]; });
    return { edges: records, faces: faceRecords, shapes: { faces, edges } };
  } catch (error) {
    free(faces); free(edges);
    throw error;
  }
}
function boxOf(points) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const p of points) for (let i = 0; i < p.length; i++) { box.min[i] = Math.min(box.min[i], p[i]); box.max[i] = Math.max(box.max[i], p[i]); }
  return box;
}
const inBox = (box, q, pad) => q[0] >= box.min[0] - pad && q[0] <= box.max[0] + pad && q[1] >= box.min[1] - pad && q[1] <= box.max[1] + pad;

// The model point of a model edge nearest to view point q (in view coordinates: x, y, depth), refined on the exact curve: the
// sampled polyline gives the start, Newton steps on the squared distance in the view plane finish it. -> { distance, depth }
function nearestOnEdge(record, edge, frame, q) {
  const oc = getOC();
  let best = Infinity, at = 0;
  for (let i = 0; i < record.points.length - 1; i++) {
    const a = record.points[i], b = record.points[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
    const s = length2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / length2)) : 0;
    const d = Math.hypot(a[0] + dx * s - q[0], a[1] + dy * s - q[1]);
    if (d < best) { best = d; at = (i + s) / (record.points.length - 1); }
  }
  const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
  const point = new oc.gp_Pnt(), first = new oc.gp_Vec(), second = new oc.gp_Vec();
  try {
    let t = record.t0 + (record.t1 - record.t0) * at;
    const lo = Math.min(record.t0, record.t1), hi = Math.max(record.t0, record.t1);
    let p = null;
    for (let step = 0; step < 8; step++) {
      adaptor.D2(t, point, first, second);
      p = [point.X(), point.Y(), point.Z()];
      const d1 = [first.X(), first.Y(), first.Z()], d2 = [second.X(), second.Y(), second.Z()];
      const e = [dot3(p, frame.right) - q[0], dot3(p, frame.up) - q[1]];
      const g1 = [dot3(d1, frame.right), dot3(d1, frame.up)], g2 = [dot3(d2, frame.right), dot3(d2, frame.up)];
      const f1 = e[0] * g1[0] + e[1] * g1[1], f2 = g1[0] * g1[0] + g1[1] * g1[1] + e[0] * g2[0] + e[1] * g2[1];
      if (!(Math.abs(f2) > 1e-300)) break;
      const next = Math.max(lo, Math.min(hi, t - f1 / f2));
      if (Math.abs(next - t) < 1e-15 * Math.max(1, Math.abs(t))) { t = next; break; }
      t = next;
    }
    adaptor.D0(t, point);
    p = [point.X(), point.Y(), point.Z()];
    const distance = Math.hypot(dot3(p, frame.right) - q[0], dot3(p, frame.up) - q[1]);
    return distance < best ? { distance, depth: dot3(p, frame.normal) } : { distance: best, depth: dot3(p, frame.normal) };
  } finally { point.delete(); first.delete(); second.delete(); adaptor.delete(); }
}

// Which model edge an HLR edge piece came from: the edges that pass through its midpoint in the view; a visible piece is the one
// nearest the viewer, a hidden piece the farthest (coincident edges in a view are front and back of the same outline).
function linkEdge(body, source, frame, q, hidden, tolerance) {
  const hits = [];
  for (const record of source.edges) {
    if (!inBox(record.box, q, tolerance * 10 + 1e-9)) continue;
    const found = nearestOnEdge(record, source.shapes.edges[record.index], frame, q);
    if (found.distance <= tolerance) hits.push({ record, depth: found.depth });
  }
  if (!hits.length) return null;
  hits.sort((x, y) => (hidden ? x.depth - y.depth : y.depth - x.depth));
  const { record } = hits[0];
  return { b: body.id, e: record.index, ...(record.name ? { n: record.name } : {}), ...(hits.length > 1 ? { alt: hits.length - 1 } : {}) };
}

// Which curved face a silhouette piece lies on: the faces the view line through its midpoint touches (BRepExtrema), nearest the
// viewer for a visible silhouette, farthest for a hidden one.
function linkOutline(body, source, frame, q, hidden, tolerance, depthRange) {
  const oc = getOC();
  const point = (depth) => [0, 1, 2].map((i) => frame.right[i] * q[0] + frame.up[i] * q[1] + frame.normal[i] * depth);
  const a = point(depthRange[0] - 1), b = point(depthRange[1] + 1);
  const p0 = new oc.gp_Pnt(...a), p1 = new oc.gp_Pnt(...b);
  const maker = new oc.BRepBuilderAPI_MakeEdge(p0, p1);
  const ray = maker.Edge();
  const hits = [];
  try {
    for (const face of source.faces) {
      if (face.type === 'PLANE' || !inBox(face.box, q, tolerance * 10 + 1e-9)) continue;
      const distance = new oc.BRepExtrema_DistShapeShape();
      try {
        distance.LoadS1(ray);
        distance.LoadS2(source.shapes.faces[face.index].wrapped);
        if (distance.Perform() && distance.NbSolution() > 0 && distance.Value() <= tolerance * 10) {
          // The touching point nearest the viewer (or farthest, for a hidden silhouette) among the solutions.
          for (let k = 1; k <= distance.NbSolution(); k++) hits.push({ face, depth: dot3(tuple(distance.PointOnShape1(k)), frame.normal) });
        }
      } finally { distance.delete(); }
    }
  } finally { ray.delete(); maker.delete(); p0.delete(); p1.delete(); }
  if (!hits.length) return null;
  hits.sort((x, y) => (hidden ? x.depth - y.depth : y.depth - x.depth));
  const { face } = hits[0];
  const others = new Set(hits.map((hit) => hit.face.index)).size - 1;
  return { b: body.id, f: face.index, ...(face.name ? { n: face.name } : {}), ...(others > 0 ? { alt: others } : {}) };
}

const midpointOf = (curve) => {
  if (curve.kind === 'line') return [(curve.a[0] + curve.b[0]) / 2, (curve.a[1] + curve.b[1]) / 2];
  if (curve.kind === 'bezier') return bezierAt(curve.p, 0.5);
  const t = curve.sweep / 2;
  return [curve.c[0] + curve.u[0] * Math.cos(t) + curve.v[0] * Math.sin(t), curve.c[1] + curve.u[1] * Math.cos(t) + curve.v[1] * Math.sin(t)];
};
function extendExtent(extent, curve) {
  const take = (p) => { extent.min[0] = Math.min(extent.min[0], p[0]); extent.min[1] = Math.min(extent.min[1], p[1]); extent.max[0] = Math.max(extent.max[0], p[0]); extent.max[1] = Math.max(extent.max[1], p[1]); };
  if (curve.kind === 'line') { take(curve.a); take(curve.b); return; }
  if (curve.kind === 'bezier') { curve.p.forEach(take); return; }
  // A conic's exact extremes: x(t) = cx + ux cos t + vx sin t is extreme where tan t = vx / ux (and the ends).
  const at = (t) => [curve.c[0] + curve.u[0] * Math.cos(t) + curve.v[0] * Math.sin(t), curve.c[1] + curve.u[1] * Math.cos(t) + curve.v[1] * Math.sin(t)];
  take(at(0)); take(at(curve.sweep));
  for (const axis of [0, 1]) {
    const base = Math.atan2(curve.v[axis], curve.u[axis]);
    for (let k = -2; k <= 4; k++) { const t = base + k * Math.PI; if (t > 0 && t < curve.sweep) take(at(t)); }
  }
}

// ---- Hidden lines under visible ones ---------------------------------------------------------------------------------------------------
// A hidden line that lies exactly under a drawn visible line (the back edges of a box seen square on) is not drawn twice: hidden
// lines and conics wholly covered by one visible line or conic are dropped. Other curves are kept as they are.
function onLine(line, p, tolerance) {
  const d = [line.b[0] - line.a[0], line.b[1] - line.a[1]], l = Math.hypot(...d);
  if (!(l > 0)) return false;
  const s = ((p[0] - line.a[0]) * d[0] + (p[1] - line.a[1]) * d[1]) / l;
  return Math.abs((p[0] - line.a[0]) * d[1] - (p[1] - line.a[1]) * d[0]) / l <= tolerance && s >= -tolerance && s <= l + tolerance;
}
function onConic(conic, p, tolerance) {
  const { c, u, v, sweep } = conic;
  const det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-12) return false;
  const x = p[0] - c[0], y = p[1] - c[1];
  const cs = (x * v[1] - y * v[0]) / det, sn = (u[0] * y - u[1] * x) / det;
  const size = Math.max(Math.hypot(...u), Math.hypot(...v));
  if (Math.abs(Math.hypot(cs, sn) - 1) * size > tolerance) return false;
  if (sweep >= Math.PI * 2 - 1e-12) return true;
  let t = Math.atan2(sn, cs);
  if (t < 0) t += Math.PI * 2;
  const slack = tolerance / size;
  return t <= sweep + slack || t >= Math.PI * 2 - slack;
}
const curvePoints = (g) => {
  if (g.kind === 'line') return [0, 0.25, 0.5, 0.75, 1].map((s) => [g.a[0] + (g.b[0] - g.a[0]) * s, g.a[1] + (g.b[1] - g.a[1]) * s]);
  return [0, 0.25, 0.5, 0.75, 1].map((s) => { const t = g.sweep * s; return [g.c[0] + g.u[0] * Math.cos(t) + g.v[0] * Math.sin(t), g.c[1] + g.u[1] * Math.cos(t) + g.v[1] * Math.sin(t)]; });
};
function dropCovered(curves, tolerance) {
  const shown = curves.filter((curve) => !curve.c.endsWith('hidden') && (curve.g.kind === 'line' || curve.g.kind === 'conic'));
  const boxes = shown.map((curve) => { const extent = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] }; extendExtent(extent, curve.g); return extent; });
  return curves.filter((curve) => {
    if (!curve.c.endsWith('hidden') || (curve.g.kind !== 'line' && curve.g.kind !== 'conic')) return true;
    const points = curvePoints(curve.g);
    return !shown.some((other, index) => {
      const box = boxes[index];
      if (!points.every((p) => p[0] >= box.min[0] - tolerance && p[0] <= box.max[0] + tolerance && p[1] >= box.min[1] - tolerance && p[1] <= box.max[1] + tolerance)) return false;
      return points.every((p) => (other.g.kind === 'line' ? onLine(other.g, p, tolerance) : onConic(other.g, p, tolerance)));
    });
  });
}

// ---- Centre marks and centre lines ------------------------------------------------------------------------------------------------
function centresOf(body, source, frame, drawnEdges, drawnFaces, tolerance, table = null) {
  const marks = [], lines = [];
  const parallel = (axis) => Math.abs(Math.abs(dot3(axis, frame.normal)) - 1) < 1e-9;
  const across = (axis) => Math.abs(dot3(axis, frame.normal)) < 1e-9;
  // Circles seen along their axis: one mark per centre and radius, when the arcs there that are drawn cover at least half a turn
  // together on the paper (the union of their spans about the centre: a round's top and bottom quarter arcs, one over the other, are
  // a quarter turn, not half of one). An arc runs from its start right-handed about its axis, so on the paper (x right, y up: turning
  // right-handed about the view's normal) from its start where the axis points at the viewer, else from its end.
  const groups = [];
  for (const record of source.edges) {
    const circle = record.circle;
    if (!circle || !drawnEdges.has(record.index) || !parallel(circle.axis)) continue;
    const c = [dot3(circle.c, frame.right), dot3(circle.c, frame.up)];
    const from = dot3(circle.axis, frame.normal) > 0 ? record.a3 : record.b3;
    const span = [Math.atan2(dot3(from, frame.up) - c[1], dot3(from, frame.right) - c[0]), circle.sweep];
    const group = groups.find((item) => near2(item.c, c, tolerance) && Math.abs(item.r - circle.r) <= tolerance);
    if (group) group.spans.push(span);
    else groups.push({ c, r: circle.r, spans: [span], s: { b: body.id, e: record.index, ...(record.name ? { n: record.name } : {}) } });
  }
  for (const group of groups) if (turnUnion(group.spans) >= Math.PI - 1e-9) marks.push({ kind: 'mark', c: group.c, r: group.r, s: group.s });
  // Cylinders seen from the side: the axis between the extremes of the face's boundary along it. Only for a cylinder that covers at
  // least half a turn about its axis where the face is (the model table's `t`: the body's pieces of that cylinder together, in the
  // widest band along the axis the face is in), as for centre marks: a fillet's face (a quarter turn) seen from the side gets no
  // centre line, which would only clutter the view with an axis no one machines to; a hole, a shaft, a boss, a slot's half-round end do.
  for (const [position, face] of source.faces.entries()) {
    if (!face.cylinder || !across(face.cylinder.axis) || !(drawnFaces.has(face.index) || face.edges.some((index) => drawnEdges.has(index)))) continue;
    const turn = table?.faces?.[position]?.y?.t ?? face.cylinder.sweep;
    if (!(turn >= Math.PI - 1e-9)) continue;
    const { axis, at } = face.cylinder;
    let lo = Infinity, hi = -Infinity;
    for (const index of face.edges) {
      // The edge's model points, back from its view samples: only the component along the axis is needed, and the samples keep it
      // (x, y and depth are the full model point in the view frame).
      for (const p of source.edges[index].points) {
        const model = [0, 1, 2].map((i) => frame.right[i] * p[0] + frame.up[i] * p[1] + frame.normal[i] * p[2]);
        const along = dot3([model[0] - at[0], model[1] - at[1], model[2] - at[2]], axis);
        lo = Math.min(lo, along); hi = Math.max(hi, along);
      }
    }
    if (!(hi - lo > tolerance)) continue;
    const end = (s) => { const p = [0, 1, 2].map((i) => at[i] + axis[i] * s); return [dot3(p, frame.right), dot3(p, frame.up)]; };
    lines.push({ kind: 'line', a: end(lo), b: end(hi), s: { b: body.id, f: face.index, ...(face.name ? { n: face.name } : {}) } });
  }
  return [...marks, ...lines];
}
// Coaxial centre lines of several faces (a stepped shaft) become one line over their whole length; repeated marks become one.
function mergeCentres(centres, tolerance) {
  const out = [];
  for (const item of centres) {
    if (item.kind === 'mark') {
      if (!out.some((kept) => kept.kind === 'mark' && near2(kept.c, item.c, tolerance) && Math.abs(kept.r - item.r) <= tolerance)) out.push(item);
      continue;
    }
    const direction = [item.b[0] - item.a[0], item.b[1] - item.a[1]], length = Math.hypot(...direction);
    const unit = [direction[0] / length, direction[1] / length];
    const onLine = (p) => Math.abs((p[0] - item.a[0]) * unit[1] - (p[1] - item.a[1]) * unit[0]) <= tolerance;
    const kept = out.find((other) => other.kind === 'line' && onLine(other.a) && onLine(other.b));
    if (!kept) { out.push({ ...item }); continue; }
    const s = (p) => (p[0] - item.a[0]) * unit[0] + (p[1] - item.a[1]) * unit[1];
    const values = [0, length, s(kept.a), s(kept.b)];
    const lo = Math.min(...values), hi = Math.max(...values);
    kept.a = [item.a[0] + unit[0] * lo, item.a[1] + unit[1] * lo];
    kept.b = [item.a[0] + unit[0] * hi, item.a[1] + unit[1] * hi];
  }
  return out;
}

// ---- The model table: what dimensions measure ------------------------------------------------------------------------------------
// Every edge and face of a drawn body as exact model geometry (model millimetres), so the sheet's dimensions are measured on the exact
// model and find their edges and faces again after the model changes, by name first (topology-names.js resolveEdge, face-names.js
// faceCandidates on the names here), without another kernel request (docs/DRAWINGS.md, Dimensions and notes).
//   edges[i] (the body's edge index i): { a, m, b: start, middle and end, k: 'line' | 'circle' | 'curve', c?, x?, r?, w?: a circle's
//              centre, axis, radius and sweep, t?: the length of the union of all of the body's arcs of that circle, q?: how much of
//              that union has its opposite direction in it too (below), name?, priorName?,
//              mainName?: its names as the mesh's edge records have them (topology-names.js edgeRecordNames: what a pick stores, marked
//              `full` where the release names it otherwise and `full: 23` where version 22 does, and the release's and version 22's
//              names where they differ; its order among edges of the same names
//              counted among this table's edges, every edge between two faces, where the mesh counts only the roundable ones) }
//   faces[i]: { c: centre of its box, k: 'plane' | 'cylinder' | 'other' (its surface), s: its box's size along x, y and z, name?,
//              priorName?, mainName?: as the mesh's face records have them (face-names.js faceRecordNames: its public names, and its order among
//              faces of the same names counted by these box centres: the mesh counts by OpenCascade's face centres, so the order can
//              differ; a reference stored from this table is resolved on this table),
//              y?: { x: axis, p: a point on it, r, w: the turn it covers about its axis, a: the direction from the axis where that turn
//              starts, n: 1 where it turns right-handed about x, -1 the other way, v: [from, to] along x from p, o: 1 where the material is
//              inside the cylinder (convex: a shaft, a boss, a round on an outside edge), -1 outside (concave: a hole, a pocket's wall),
//              t: the turn the cylinder covers about its axis in the widest band along it this face is part of, q: the most of a band's
//              turn that has its opposite direction in it too among those bands (below) } for a cylinder,
//              pl?: { x: normal, p: a point of it } for a plane }
function modelTable(source) {
  const edges = source.edges.map((record) => {
    const item = { a: record.a3, m: record.m3, b: record.b3, k: record.line ? 'line' : record.circle ? 'circle' : 'curve' };
    if (record.circle) Object.assign(item, { c: record.circle.c, x: record.circle.axis, r: record.circle.r, w: record.circle.sweep });
    if (record.stored) item.name = record.stored;
    if (record.prior !== undefined) item.priorName = record.prior;
    if (record.main !== undefined) item.mainName = record.main;
    return item;
  });
  const faces = source.faces.map((record) => {
    const item = { c: record.center, k: record.cylinder ? 'cylinder' : record.plane ? 'plane' : 'other', s: record.size };
    Object.assign(item, record.named);
    if (record.cylinder) {
      const { axis, at, r, sweep, start, turn, along, side } = record.cylinder;
      item.y = { x: axis, p: at, r, w: sweep, a: start, n: turn, v: along, o: side };
    }
    if (record.plane) item.pl = { x: record.plane.normal, p: record.plane.at };
    return item;
  });
  // `q`, which decides a diameter or a radius (drawing-dimension-tool.js), and `t`: the body's pieces of one circle (the same centre,
  // axis and radius) or of one cylinder (the same axis line and radius, and the same side of it: a hole's wall and a boss of one radius
  // on one axis are different surfaces) are taken together about their axis, connected or not, as the UNION of their angular spans
  // (never their sum: two pieces over the same half are half a turn, and a whole cylinder is never counted twice). `t` is the union's
  // length; `q` how much of it has its opposite direction in it too (turnAcross): more than a hair of that and the circle or cylinder
  // can be measured across, a diameter. A circle's pieces lie in one plane. A cylinder's lie at places along its axis: a face's `t` and
  // `q` are the most at any place along the axis within the face's own extent (the union there of the spans of the pieces that reach
  // that place), so a shaft's band beside a keyway that runs only part of its length is a whole turn where it closes, a hole of two
  // half faces is whole, a shaft's two lands between two flats face each other, and two half holes at different heights on one axis
  // are half a turn each with nothing opposite. A fillet's face alone is a quarter.
  for (const group of sameGroups(faces.filter((face) => face.y).map((face) => face.y), sameCylinder, (y) => axisFoot(y.p, y.x), (y) => [y.p, axisFoot(y.p, y.x)])) cylinderTurns(group);
  for (const group of sameGroups(edges.filter((edge) => edge.k === 'circle'), sameCircle, (edge) => edge.c)) circleTurns(group);
  return { edges, faces };
}
const SAME = 1e-9;
const TAU = Math.PI * 2;
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size3 = (a) => Math.hypot(a[0], a[1], a[2]);
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scaleOf = (...points) => { let most = 1; for (const point of points) for (const value of point) most = Math.max(most, Math.abs(value)); return most; };
const sameRadius = (r, s) => Math.abs(r - s) <= SAME * Math.max(1, r, s);
const parallel = (u, v) => size3(cross3(u, v)) <= SAME * size3(u) * size3(v);
const onAxisLine = (q, p, x) => size3(cross3(sub3(q, p), x)) / size3(x) <= SAME * scaleOf(q, p);
const samePoint = (p, q) => size3(sub3(p, q)) <= SAME * scaleOf(p, q);
// One cylinder: the same radius, axis line and side of the material (pieces without a side, from data made before it was kept, agree).
export const sameCylinder = (u, v) => sameRadius(u.r, v.r) && (u.o ?? 0) === (v.o ?? 0) && parallel(u.x, v.x) && onAxisLine(v.p, u.p, u.x);
// One circle: the same radius, centre and axis line (either way round).
export const sameCircle = (u, v) => sameRadius(u.r, v.r) && parallel(u.x, v.x) && samePoint(u.c, v.c);
// The foot of the axis line through p along x from the origin (the same point for every point p of the line).
export const axisFoot = (p, x) => { const length = size3(x), along = (p[0] * x[0] + p[1] * x[1] + p[2] * x[2]) / (length * length); return [p[0] - along * x[0], p[1] - along * x[1], p[2] - along * x[2]]; };

// ---- Grouping the pieces of one circle or cylinder ---------------------------------------------------------------------------------
// The groups the walk over every pair makes (each item not yet grouped, in order, takes every item not yet grouped that `same` says is
// one with it; each group in the items' order), without comparing all with all: items are bucketed by radius and by a point `pointOf`
// gives (a circle's centre, the foot of a cylinder's axis line from the origin), and an item is compared only with the items of the
// buckets that can hold one `same` takes: the radius buckets within twice `sameRadius`'s tolerance of its radius and the grid cells
// within `reach` of its point. `reach` bounds how far apart the points of two items `same` takes can be: for circles their centres'
// distance (1e-9 of their largest coordinate); for cylinders the feet of two axis lines within 1e-9 of parallel through points within
// 1e-9 of the largest coordinate of a line, which differ by at most about 5e-9 of the largest coordinate of the points on the lines
// (`reachOf` gives those points; the foot alone can be near the origin while the points are far along the axis). `reach` is taken as
// 1e-8 of the largest coordinate, with room to spare, so a body of many holes of one radius is not compared all with all and no size
// of model loses a pair. An item whose radius or points are not all finite numbers (NaN, ±Infinity) is one `same` takes with nothing:
// it is left out of the buckets and of the largest coordinate, and takes its own turn in the items' order, a group of its own.
export function sameGroups(items, same, pointOf, reachOf = (item) => [pointOf(item)]) {
  if (!items.length) return [];
  const points = items.map(pointOf);
  const reaches = items.map(reachOf);
  const finite = items.map((item, at) => Number.isFinite(item.r) && points[at].every(Number.isFinite) && reaches[at].every((point) => point.every(Number.isFinite)));
  // The largest coordinate by a loop: a spread of every coordinate into one Math.max call overflows the call stack on a body of
  // some tens of thousands of circles.
  let largest = 1;
  items.forEach((_, at) => { if (finite[at]) for (const point of reaches[at]) for (const value of point) largest = Math.max(largest, Math.abs(value)); });
  const reach = 1e-8 * largest;
  const size = Math.max(1e-3, 1e-6 * largest);
  const cellsOf = (point) => point.map((value) => [Math.floor((value - reach) / size), Math.floor((value + reach) / size)]);
  const radiusKeys = (r) => { const margin = 2 * SAME * Math.max(1, r); return [radiusKey(r - margin), radiusKey(r + margin)]; };
  const buckets = new Map();
  const keyOf = (radius, i, j, k) => `${radius}|${i},${j},${k}`;
  items.forEach((item, at) => {
    if (!finite[at]) return;
    const point = points[at], key = keyOf(radiusKey(item.r), ...point.map((value) => Math.floor(value / size)));
    (buckets.get(key) ?? buckets.set(key, []).get(key)).push(at);
  });
  const left = new Uint8Array(items.length).fill(1);
  const groups = [];
  items.forEach((item, at) => {
    if (!left[at]) return;
    if (!finite[at]) { left[at] = 0; groups.push([item]); return; }
    const [[i0, i1], [j0, j1], [k0, k1]] = cellsOf(points[at]);
    const [r0, r1] = radiusKeys(item.r);
    const members = [at];
    left[at] = 0;
    for (let radius = r0; radius <= r1; radius++) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      for (const other of buckets.get(keyOf(radius, i, j, k)) ?? []) if (left[other] && same(item, items[other])) { members.push(other); left[other] = 0; }
    }
    members.sort((x, y) => x - y);
    groups.push(members.map((index) => items[index]));
  });
  return groups;
}
// A radius's bucket: a millionth wide below 1, a millionth of its logarithm above, so two radii within 1e-9 of the larger (sameRadius)
// are in one bucket or two neighbouring ones, and a bucket boundary never separates them unseen. Monotonic in the radius.
const radiusKey = (r) => (r <= 1 ? Math.floor(r * 1e6) : 1e6 + Math.floor(Math.log(r) * 1e6));

// ---- The turn a group covers -------------------------------------------------------------------------------------------------------
// The union of angular spans [start, start + length] (radians, any start), as disjoint pieces within [0, 2π) in order, or null for a
// whole turn: pieces that meet end to end within 1e-9 of a turn are joined, and a union within that of a whole turn is a whole turn (a
// closed face's span, 0 to 2π, meets itself at the seam).
const TURN_TOLERANCE = SAME * TAU;
function unionOf(spans) {
  const pieces = [];
  for (const [start, length] of spans) {
    if (!(length > 0)) continue;
    if (length >= TAU - TURN_TOLERANCE) return null;
    const from = ((start % TAU) + TAU) % TAU, to = from + length;
    if (to > TAU) pieces.push([from, TAU], [0, to - TAU]); else pieces.push([from, to]);
  }
  pieces.sort((x, y) => x[0] - y[0]);
  const joined = [];
  for (const [a, b] of pieces) {
    const last = joined.at(-1);
    if (last && a <= last[1] + TURN_TOLERANCE) last[1] = Math.max(last[1], b); else joined.push([a, b]);
  }
  // The gap at the seam (between the last piece's end and the first's start, a turn on) is a gap like any other.
  const total = joined.reduce((sum, [a, b]) => sum + b - a, 0);
  if (joined.length && TAU - total <= TURN_TOLERANCE) return null;
  return joined;
}
// The length of the union of angular spans (above).
export function turnUnion(spans) {
  const union = unionOf(spans);
  return union ? Math.min(union.reduce((sum, [a, b]) => sum + b - a, 0), TAU) : TAU;
}
// How much of the union of angular spans has its opposite direction in the union too: the length of the union's intersection with
// itself turned by half a turn (radians; a whole turn for a whole turn). It is what decides a diameter (docs/DRAWINGS.md, the Ø / R
// rule): the union holds directions opposite each other, so the circle or cylinder can be measured across. A union of more than half
// a turn always holds such pairs (an arc of π + e holds 2e); a single arc of exactly half a turn meets its opposite only at its two
// ends (0); two lands opposite each other hold twice the length over which they face each other.
export function turnAcross(spans) {
  const union = unionOf(spans);
  if (!union) return TAU;
  const turned = [];
  for (const [a, b] of union) {
    const from = a + Math.PI, to = b + Math.PI;
    if (from >= TAU) turned.push([from - TAU, to - TAU]);
    else if (to > TAU) turned.push([from, TAU], [0, to - TAU]);
    else turned.push([from, to]);
  }
  turned.sort((x, y) => x[0] - y[0]);
  let total = 0;
  for (let i = 0, j = 0; i < union.length && j < turned.length;) {
    const from = Math.max(union[i][0], turned[j][0]), to = Math.min(union[i][1], turned[j][1]);
    if (to > from) total += to - from;
    if (union[i][1] < turned[j][1]) i++; else j++;
  }
  return Math.min(total, TAU);
}
// A frame about an axis: two unit directions across it, so every piece of a group measures its angles from the same direction.
function frameAbout(axis) {
  const x = axis.map((value) => value / size3(axis));
  const helper = Math.abs(x[0]) < 0.6 ? [1, 0, 0] : Math.abs(x[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  const u = cross3(x, helper), first = u.map((value) => value / size3(u));
  return { x, first, second: cross3(x, first) };
}
const angleIn = (frame, direction) => Math.atan2(dot3(direction, frame.second), dot3(direction, frame.first));
// A circle's pieces: the union of their arcs about the common centre (`t`, its length; `q`, how much of it is opposite itself,
// turnAcross). An arc runs from its start `a` right-handed about its axis `x` for `w`; against the frame's axis, it runs the other way
// from its end.
export function circleTurns(group) {
  if (group.length === 1) { const [edge] = group; edge.t = Math.min(edge.w, TAU); edge.q = turnAcross([[0, edge.w]]); return; }
  const frame = frameAbout(group[0].x);
  const spans = group.map((edge) => {
    const forward = dot3(edge.x, frame.x) > 0;
    return [angleIn(frame, sub3(forward ? edge.a : edge.b, edge.c)), edge.w];
  });
  const total = turnUnion(spans), across = turnAcross(spans);
  for (const edge of group) { edge.t = total; edge.q = across; }
}
// A cylinder's pieces: each piece's span about the axis and its extent along it; the places along the axis where a piece starts or
// ends cut it into bands (ends closer than the band tolerance are one place: a band thinner than that is no band), and each band's
// turn is the union of the spans of the pieces across it. A piece's `t` is the widest of the bands it is across, its `q` the most of
// a band's union opposite itself (turnAcross) among them.
const BAND = 1e-6; // mm, at least; 1e-12 of the largest coordinate of the pieces' axis points where that is more
export function cylinderTurns(group) {
  const alone = (y) => { y.t = Math.min(y.w, TAU); y.q = turnAcross([[0, y.w]]); };
  if (group.length === 1) { alone(group[0]); return; }
  const frame = frameAbout(group[0].x), origin = group[0].p;
  const tolerance = Math.max(BAND, 1e-12 * scaleOf(...group.map((y) => y.p)));
  const pieces = group.map((y) => {
    const forward = y.n * dot3(y.x, frame.x) > 0;
    const start = angleIn(frame, y.a);
    const base = dot3(sub3(y.p, origin), frame.x), step = dot3(y.x, frame.x) / size3(y.x);
    const ends = [base + step * y.v[0], base + step * y.v[1]].sort((p, q) => p - q);
    return { y, span: [forward ? start : start - y.w, y.w], ends };
  });
  // The places, ends within the tolerance of one another made one. (A piece whose extent is not a finite number is across no band.)
  const values = pieces.flatMap((piece) => piece.ends).filter(Number.isFinite).sort((p, q) => p - q);
  const places = [];
  for (const value of values) if (!places.length || value - places.at(-1).last > tolerance) places.push({ first: value, last: value }); else places.at(-1).last = value;
  const placeOf = (value) => {
    let lo = 0, hi = places.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (places[mid].first <= value) lo = mid; else hi = mid - 1; }
    return lo;
  };
  for (const piece of pieces) {
    if (piece.ends.every(Number.isFinite)) { piece.from = placeOf(piece.ends[0]); piece.to = placeOf(piece.ends[1]); } else piece.from = piece.to = 0;
  }
  const bands = [];
  for (let band = 0; band + 1 < places.length; band++) {
    const spans = pieces.filter((piece) => piece.from <= band && piece.to > band).map((piece) => piece.span);
    bands.push(spans.length ? { turn: turnUnion(spans), across: turnAcross(spans) } : { turn: 0, across: 0 });
  }
  for (const piece of pieces) {
    // (A piece of no extent along the axis is across no band: its own turn.)
    if (!(piece.to > piece.from)) { alone(piece.y); continue; }
    let widest = 0, across = 0;
    for (let band = piece.from; band < piece.to; band++) { widest = Math.max(widest, bands[band].turn); across = Math.max(across, bands[band].across); }
    piece.y.t = widest; piece.y.q = across;
  }
}

// ---- The view ---------------------------------------------------------------------------------------------------------------------------
export function projectDrawingView(bodies, request, progress = () => {}) {
  const started = Date.now();
  const { normal, right, up } = validateViewRequest(request);
  const frame = { normal, right, up };
  const oc = getOC();
  const wanted = request.bodies ? new Set(request.bodies) : null;
  const chosen = bodies.filter((body) => !wanted || wanted.has(body.id));
  const exact = chosen.filter((body) => body.shape);
  const skipped = chosen.filter((body) => !body.shape).map((body) => body.id);
  const missing = wanted ? request.bodies.filter((id) => !bodies.some((body) => body.id === id)) : [];
  const stats = { edges: 0, approximated: 0, unlinked: 0, covered: 0, ms: 0 };
  if (!exact.length) return { curves: [], centres: [], model: {}, anchor: null, extent: null, skipped, missing, stats };
  // The bodies' bounding box: its centre is the view's anchor, its depth range bounds the silhouette rays.
  const box = new oc.Bnd_Box();
  let low, high;
  try {
    for (const body of exact) oc.BRepBndLib.Add(body.shape.wrapped, box, false);
    low = tuple(box.CornerMin()); high = tuple(box.CornerMax());
  } finally { box.delete(); }
  const centre = [0, 1, 2].map((i) => (low[i] + high[i]) / 2);
  const corners = [];
  for (const x of [low[0], high[0]]) for (const y of [low[1], high[1]]) for (const z of [low[2], high[2]]) corners.push([x, y, z]);
  const depths = corners.map((p) => dot3(p, normal));
  const depthRange = [Math.min(...depths), Math.max(...depths)];
  const size = Math.max(...[0, 1, 2].map((i) => high[i] - low[i]), 1);
  const tolerance = Math.max(LINK_TOLERANCE, size * 1e-7);

  progress({ phase: 'drawingHide' });
  const algo = new oc.HLRBRep_Algo();
  const origin = new oc.gp_Pnt(0, 0, 0), direction = new oc.gp_Dir(...normal), xDirection = new oc.gp_Dir(...right);
  const axes = new oc.gp_Ax2(origin, direction, xDirection);
  const projector = new oc.HLRAlgo_Projector(axes);
  let toShape = null;
  const curves = [], centres = [];
  const model = {};
  const extent = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
  try {
    for (const body of exact) algo.Add(body.shape.wrapped, 0);
    algo.Projector(projector);
    algo.Update();
    algo.Hide();
    toShape = new oc.HLRBRep_HLRToShape(algo);
    exact.forEach((body, bodyIndex) => {
      progress({ phase: 'drawingLink', current: bodyIndex, total: exact.length });
      const source = sourceOf(body, frame);
      try {
        model[body.id] = modelTable(source);
        const drawnEdges = new Set(), drawnFaces = new Set();
        for (const [cls, method] of [...CLASSES, ...OUTLINES]) {
          const compound = toShape[method](body.shape.wrapped);
          const pieces = edgesOf(compound);
          try {
            for (const piece of pieces) {
              const report = { approximated: false };
              const made = edgeCurves(piece, report);
              if (!made.length) continue;
              stats.edges++;
              if (report.approximated) stats.approximated++;
              const q = midpointOf(made[Math.floor(made.length / 2)]);
              const hidden = cls.endsWith('hidden');
              const link = cls.startsWith('outline') ? linkOutline(body, source, frame, q, hidden, tolerance, depthRange) : linkEdge(body, source, frame, q, hidden, tolerance);
              if (!link) stats.unlinked++;
              else if (link.e !== undefined) drawnEdges.add(link.e);
              else drawnFaces.add(link.f);
              for (const g of made) { extendExtent(extent, g); curves.push({ c: cls, g, s: link }); }
            }
          } finally { free(pieces); compound?.delete(); }
        }
        centres.push(...centresOf(body, source, frame, drawnEdges, drawnFaces, tolerance, model[body.id]));
      } finally { free(source.shapes.faces); free(source.shapes.edges); }
    });
  } finally {
    toShape?.delete(); projector.delete(); axes.delete(); origin.delete(); direction.delete(); xDirection.delete(); algo.delete();
  }
  stats.ms = Date.now() - started;
  const drawn = dropCovered(curves, tolerance);
  stats.covered = curves.length - drawn.length;
  return {
    curves: drawn, centres: mergeCentres(centres, tolerance), model,
    anchor: [dot3(centre, right), dot3(centre, up)],
    extent: Number.isFinite(extent.min[0]) ? extent : null,
    skipped, missing, stats,
  };
}
