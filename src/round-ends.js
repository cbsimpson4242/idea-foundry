// Fillets whose open ends OpenCascade cannot close, and plain-words limits when a radius does not fit (kernel side).
//
// OpenCascade's fillet builder (ChFi3d) computes the blend along each contour and then closes every open end of a
// contour against the face that meets the end. When the blend's section reaches past that end face (a concave edge
// where a foot pad meets a body, with the pad's own rounded rim close below: the 2.3 mm blend overruns a 1.5 mm
// straight wall), the builder reports the end vertex as faulty and gives no result, although the blend itself was
// computed and is valid: the same edges filleted as one closed loop succeed.
//
// filletOpenEnds() builds such a fillet exactly from pieces OpenCascade can make:
//   1. the chain is completed across each faulty end with the edge that continues it (same convexity, sharing a face),
//      until the builder succeeds (typically the closed loop round the pad);
//   2. the completed fillet is kept only in the zone of the edges the user picked: at each end where a completion edge
//      joined, the zone is bounded by the plane of the face that closes the end (the blend ends flush with it, as
//      OpenCascade ends a blend when it can) and by the mitre plane between the two edges; at a corner between two
//      picked edges by their mitre plane (the two zones meet there, so the corner OpenCascade made is kept whole);
//   3. result = (completed ∩ zone) ∪ (body − zone), faces on one surface merged again, then checked: one valid solid,
//      volume between the body and the completed fillet, every picked blend present, no completion blend left.
// Everything is exact B-rep (planes, the fillet surfaces OpenCascade made, Boolean operations); nothing is meshed.
import { Face, cast, getOC, makeBox, makeCompound, measureVolume } from 'replicad';
import { add, cross, dot, scale, sub, unit } from './round-section.js';
import { boundsOf, facePoints, oneSolid, pointDistance, splitLines, unify } from './face-ops-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete(); } };
const distance = (a, b) => Math.hypot(...sub(a, b));
const format = (value) => String(Math.round(value * 1000) / 1000);
const where = (point) => `(${point.map(format).join(', ')})`;

function listFaces(list) {
  const faces = [];
  while (list.Size() > 0) { const shape = cast(list.First()); if (shape instanceof Face) faces.push(shape); else shape.delete(); list.RemoveFirst(); }
  list.delete();
  return faces;
}

// One constant-radius OpenCascade fillet of `entries` ([{ item, radius }], items from roundableEdges). Returns
// { shape, generated } (the faces each entry's edge made) or { faultyContours, faulty } (points of faulty vertices).
export function runFillet(shape, entries) {
  const oc = getOC();
  const builder = new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  const range = new oc.Message_ProgressRange();
  try {
    for (const { item, radius } of entries) builder.Add(radius, item.edge.wrapped);
    try { builder.Build(range); } catch { /* IsDone() reports it */ }
    if (builder.IsDone()) {
      const result = cast(builder.Shape());
      return { shape: result, generated: entries.map(({ item }) => listFaces(builder.Generated(item.edge.wrapped))) };
    }
    const faulty = [];
    for (let index = 1; index <= builder.NbFaultyVertices(); index++) {
      const point = oc.BRep_Tool.Pnt(builder.FaultyVertex(index));
      try { faulty.push([point.X(), point.Y(), point.Z()]); } finally { point.delete(); }
    }
    return { faultyContours: builder.NbFaultyContours(), faulty };
  } finally { range.delete(); builder.delete(); }
}

// Unit direction along the edge leaving its end `point`.
function leaving(item, point) {
  if (item.edge.geomType === 'LINE') {
    const other = distance(item.a, point) <= distance(item.b, point) ? item.b : item.a;
    return unit(sub(other, point));
  }
  const start = tuple(item.edge.startPoint);
  const atStart = distance(start, point) <= distance(tuple(item.edge.endPoint), point);
  const tangent = unit(tuple(item.edge.tangentAt(atStart ? 0 : 1)));
  return atStart ? tangent : scale(tangent, -1);
}

// The mitre plane at `point` between edge `e` and edge `c` on their shared face (normal `n`): it contains the face normal and
// bisects the two edge directions. Oriented so that `e` lies on its positive side. Edges that continue each other
// tangentially are separated by the plane square to the edge.
function mitre(e, c, point, n) {
  const flat = (d) => unit(sub(d, scale(n, dot(d, n))));
  const de = flat(leaving(e, point)), dc = flat(leaving(c, point));
  const bisector = add(de, dc);
  let normal = Math.hypot(...bisector) < 1e-6 ? de : unit(cross(unit(bisector), n));
  if (dot(normal, de) < 0) normal = scale(normal, -1);
  return { point, normal };
}

// A box standing on the plane through `point` with outward `normal`, on its positive side: the half-space, within `size`.
function halfSpace(point, normal, size) {
  const oc = getOC();
  const helper = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const x = unit(cross(normal, helper)), y = cross(normal, x);
  const origin = sub(point, add(scale(x, size), scale(y, size)));
  const p = new oc.gp_Pnt(...origin), zDir = new oc.gp_Dir(...normal), xDir = new oc.gp_Dir(...x);
  const axes = new oc.gp_Ax2(p, zDir, xDir);
  const maker = new oc.BRepPrimAPI_MakeBox(axes, 2 * size, 2 * size, size);
  try { return cast(maker.Shape()); } finally { maker.delete(); axes.delete(); p.delete(); zDir.delete(); xDir.delete(); }
}

const onBoundary = (boundary, point) => pointDistance(boundary, point).value < 1e-6;

// See the header. `entries`: the picked edges with their radii; `faulty`: the faulty vertices of the first attempt.
// Returns { shape, marks } (marks: the faces of the picked blends) or throws a plain-words Error.
export function filletOpenEnds(shape, found, entries, faulty, feature) {
  const faces = shape.faces;
  const owned = [];
  let completed = null;
  try {
    const [lo, hi] = boundsOf(shape);
    const size = Math.hypot(...sub(hi, lo));
    const tight = 1e-7 * Math.max(1, size);
    const touches = (item, point) => distance(item.a, point) <= tight || distance(item.b, point) <= tight;
    const shares = (x, y) => x.faceIndices.find((index) => y.faceIndices.includes(index));
    // 1. Complete the chain across faulty ends until OpenCascade can close it.
    const current = entries.map((entry) => ({ ...entry, picked: true }));
    for (let round = 0; round < 8 && !completed; round++) {
      const added = [];
      for (const point of faulty) {
        for (const entry of current.filter((candidate) => touches(candidate.item, point))) {
          for (const item of found) {
            if (current.some((c) => c.item === item) || added.some((c) => c.item === item)) continue;
            if (!touches(item, point) || item.frame.convex !== entry.item.frame.convex || shares(item, entry.item) === undefined) continue;
            added.push({ item, radius: entry.radius, picked: false });
          }
        }
      }
      if (!added.length) throw new Error('no edge continues the open end');
      current.push(...added);
      if (current.length > 256) throw new Error('too many edges to complete the chain');
      const attempt = runFillet(shape, current);
      if (attempt.shape) { completed = attempt; owned.push(attempt.shape, ...attempt.generated.flat()); break; }
      if (attempt.faultyContours) throw new Error('the completed chain cannot be filleted either');
      faulty = attempt.faulty;
    }
    if (!completed) throw new Error('the chain could not be completed');
    // 2. The zone of every picked edge.
    const reach = 4 * Math.max(...entries.map((entry) => entry.radius)) + 1e-3 * size;
    const zones = [];
    for (const entry of current.filter((candidate) => candidate.picked)) {
      const planes = [];
      for (const point of [entry.item.a, entry.item.b]) {
        const partners = current.filter((other) => other !== entry && touches(other.item, point));
        for (const other of partners) {
          const shared = shares(entry.item, other.item);
          const n = shared === undefined ? null : unit(tuple(faces[shared].normalAt(point)));
          planes.push(n ? mitre(entry.item, other.item, point, n) : { point, normal: leaving(entry.item, point) });
          if (other.picked) continue;
          // The face that closes this end: the completion edge's other face. It must be flat to end the blend on its plane.
          const closing = other.item.faceIndices.find((index) => index !== shared);
          const face = faces[closing];
          if (!face || face.geomType !== 'PLANE') throw new Error('the face that closes an open end is curved');
          const outward = unit(tuple(face.normalAt(point)));
          planes.push({ point, normal: scale(outward, -1) });
        }
      }
      const samples = [entry.item.a, entry.item.b, entry.item.m];
      for (const at of [0.25, 0.75]) samples.push(tuple(entry.item.edge.pointAt(at)));
      const min = [0, 1, 2].map((axis) => Math.min(...samples.map((p) => p[axis])) - reach);
      const max = [0, 1, 2].map((axis) => Math.max(...samples.map((p) => p[axis])) + reach);
      let zone = makeBox(min, max);
      const extent = 4 * (distance(min, max) + reach);
      for (const { point, normal } of planes) {
        const cut = halfSpace(point, normal, extent);
        const next = zone.intersect(cut, { simplify: false });
        cut.delete(); zone.delete(); zone = next;
      }
      zones.push(zone);
    }
    owned.push(...zones);
    let zone = zones[0].clone();
    for (const other of zones.slice(1)) { const next = zone.fuse(other, { simplify: false }); zone.delete(); zone = next; }
    owned.push(zone);
    // 3. Completed fillet inside the zone, the body outside it.
    const inside = completed.shape.intersect(zone, { simplify: false }); owned.push(inside);
    const outside = shape.cut(zone, { simplify: false }); owned.push(outside);
    const joined = inside.fuse(outside, { simplify: false }); owned.push(joined);
    const solid = oneSolid(unify(joined, splitLines(shape)), { split: 'the result splits', empty: 'the result is empty' });
    owned.push(solid);
    // Checks.
    const before = measureVolume(shape), full = measureVolume(completed.shape), after = measureVolume(solid);
    const slack = 1e-7 * Math.max(1, before);
    const lower = Math.min(before, full) - slack, upper = Math.max(before, full) + slack;
    if (!(after > lower && after < upper) || Math.abs(after - before) <= slack) throw new Error('the trimmed fillet has an unexpected volume');
    const resultFaces = solid.faces;
    const boundary = makeCompound(resultFaces.map((face) => face.clone()));
    owned.push(boundary, ...resultFaces);
    const zoneSolids = zone.solids;
    owned.push(...zoneSolids);
    const inZoneAt = (p) => zoneSolids.some((part) => pointDistance(part, p).value < 1e-6);
    const marks = [];
    current.forEach((entry, index) => {
      const probes = completed.generated[index].flatMap((face) => facePoints(face, 3)).map(({ p }) => p);
      const inZone = probes.filter(inZoneAt);
      if (entry.picked && !inZone.some((p) => onBoundary(boundary, p))) throw new Error('a picked blend is missing from the result');
      if (!entry.picked && probes.some((p) => !inZone.includes(p) && onBoundary(boundary, p))) throw new Error('a completion blend was left on the body');
    });
    const picked = current.flatMap((entry, index) => (entry.picked ? completed.generated[index] : []));
    for (const face of resultFaces) {
      if (face.geomType === 'PLANE') continue;
      const probe = facePoints(face, 2)[0];
      if (probe && picked.some((blend) => pointDistance(blend, probe.p).value < 1e-6)) marks.push({ round: feature.id, type: face.geomType, center: tuple(face.center) });
    }
    owned.splice(owned.indexOf(solid), 1);
    return { shape: solid, marks };
  } finally { free(owned); free(faces); }
}

// Why a size cannot fit, measured on the model: the flat face beside a picked edge narrower than the blend needs. For
// each flat face of each edge, the width of the face from the edge's midpoint straight across it (found by walking
// across the face and bisecting where the walk leaves it) is compared with the setback the size needs there. Where the
// face ends at a sharp edge that width is a hard limit and is quoted; where it runs on tangentially into a rounded face
// the blend could carry on over it, so no number is claimed. `faces`: all faces of the body.
// `entries`: [{ item, radius, need? }] (need: the setback, when it is not radius · k as for a fillet). `most`: the round can use the
// whole width (round-sweep.js builds it exactly to the face's far edge), so the limit is "at most" the width instead of "below" it
// (OpenCascade's builder refuses a blend that consumes the whole face).
// Returns the clause after "The radius is too large for this edge: ", or null when no face is too narrow.
export function sizeLimitMessage(entries, word, faces = [], { most = false } = {}) {
  let worst = null;
  for (const { item, radius, need: setback } of entries) {
    item.frame.faces.forEach((face, side) => {
      if (face.geomType !== 'PLANE') return;
      const u = item.frame.u[side];
      // A fillet touches each face at radius / tan(wedge / 2); a chamfer at its distance.
      const need = setback ?? radius * item.frame.k;
      const per = need / radius;
      if (!Number.isFinite(need)) return;
      const on = (s) => pointDistance(face, add(item.m, scale(u, s))).value < 1e-7;
      const steps = 64, span = 1.5 * need;
      let inside = 0, outside = null;
      for (let step = 1; step <= steps; step++) { const s = (span * step) / steps; if (on(s)) inside = s; else { outside = s; break; } }
      if (outside === null) return;
      for (let i = 0; i < 40; i++) { const s = (inside + outside) / 2; if (on(s)) inside = s; else outside = s; }
      const width = (inside + outside) / 2;
      if (width > need + 1e-6 || (most && width >= need - 1e-6)) return;
      // The face that continues past the boundary, and whether it does so tangentially.
      const boundary = add(item.m, scale(u, width));
      const n = unit(tuple(face.normalAt(item.m)));
      const next = faces.find((other) => !other.isSame(face) && pointDistance(other, boundary).value < 1e-6);
      const tangent = next ? dot(unit(tuple(next.normalAt(boundary))), n) > 1 - 1e-6 : false;
      const limit = width / per;
      if (!worst || limit < worst.limit) worst = { limit, width, need, radius, point: item.m, tangent };
    });
  }
  if (!worst) return null;
  if (worst.tangent) return `a ${format(worst.radius)} mm ${word} runs off the ${format(worst.width)} mm flat face beside the edge at ${where(worst.point)} onto the rounded face that continues it, and OpenCascade could not finish the blend there. Try a smaller ${word}.`;
  const advice = most ? `of at most ${format(Math.floor(worst.limit * 1000 + 1e-6) / 1000)} mm` : `below ${format(worst.limit)} mm`;
  return `a ${format(worst.radius)} mm ${word} needs ${format(worst.need)} mm of the flat face beside the edge at ${where(worst.point)}, but that face is only ${format(worst.width)} mm wide there. Use a ${word} ${advice}, or round the face's other edge first.`;
}
