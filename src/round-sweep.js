// Fillets and chamfers OpenCascade's blend builder refuses although the geometry allows them, built another exact way (kernel side).
//
// OpenCascade's ChFi3d builder stops a blend that would consume a whole neighbouring face: an equal chamfer of the 12 mm edge of a
// 12 mm wide end face is refused at 12 mm (held at 11.9 by a drag), two fillets on the long edges of a 12 mm face at 6 mm (the
// full round), a fillet as soon as its contact line reaches the far edge of a face. The section of such a round is known exactly
// (round-section.js): seen along the edge, the faces leave it in the directions u1 and u2, the round touches them at T1 = s1·u1 and
// T2 = s2·u2, and between them runs the chamfer line or the fillet's circular arc tangent to both faces. Where that section is the
// same all along the edge (a straight edge between flat faces) or turns with it (a circular edge between flat, cylindrical or
// conical faces coaxial with it), the round is built from it with Boolean operations on exact solids:
//   outside (convex) edge   the corner wedge between the two faces and the section (corner, T1, arc or line, T2) is swept along
//                           the straight edge (a little past both ends, where the body must have nothing) or revolved about the
//                           closed circular edge, and cut from the body. Past the far edge of a neighbouring face the wedge simply
//                           carries on: a chamfer plane removes whatever material lies in the corner wedge, and a fillet keeps its
//                           arc tangent to the faces it still touches and ends at a sharp edge where it leaves the body (it does
//                           not roll on over the next face). A fillet that touches neither face any more is refused.
//   inside (concave) edge   a fillet's fill between the corner and the arc (round-elliptic.js, equal setbacks) is fused to the body;
//                           it cannot run past either face, so its contact lines must stay on them.
// The result is checked like every round (round-check.js, with OpenCascade's analyser on the whole body). Used only where the builder
// refuses a size or its result fails the check, so models OpenCascade rounds soundly rebuild exactly as before; for a given feature and
// input the route is always the same. Anything else (spline or other edges, curved faces it cannot section, open arcs, edges that meet
// at a corner, variable radii) is not supported here, and the caller keeps OpenCascade's own answer.
import { Compound, CompSolid, DistanceQuery, Shell, Solid, Vector, assembleWire, basicFaceExtrusion, cast, getOC, makeFace, makeLine, makeThreePointArc, makeVertex, measureVolume, revolution } from 'replicad';
import { add, conicPoint, cross, dot, length, scale, sectionConic, sub, unit, wedgeAngle } from './round-section.js';
import { chamferTypeOf } from './round.js';
import { buildEllipticTool, ellipticEnds } from './round-elliptic.js';
import { roundCheck, strayFace } from './round-check.js';
import { facePoints, splitLines, unify } from './face-ops-kernel.js';
import { CUTS_PAST, OVERLAP, REACHES_AXIS, STRAY } from './round-limit.js';
import { historyNames } from './topology-names-kernel.js';
import { shapeFaces } from './edge-table-kernel.js';
import { nameSet } from './topology-names.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const REVOLVABLE = new Set(['PLANE', 'CYLINDRE', 'CONE']);
const EMPTY = 1e-7;

// Thrown when this route does not apply: the caller keeps OpenCascade's refusal.
export class SweepUnsupported extends Error {}
const unsupported = (why) => { throw new SweepUnsupported(why); };

const HASH_CODE_MAX = 2147483647;
const distanceToFace = (face, point) => {
  const vertex = makeVertex(point);
  const query = new DistanceQuery(face);
  try { return query.distanceTo(vertex); } finally { query.delete(); vertex.delete(); }
};

// The setbacks along face A and face B of one picked edge of `feature` (its edge set `set`; `radius`: a fillet's radius, a chord
// length already turned into one), as OpenCascade's builder would place them. -> { s1, s2, fillet }.
export function sweepSetbacks(feature, item, set, radius) {
  const { k, u } = item.frame;
  if (feature.kind === 'fillet') return { s1: radius * k, s2: radius * k, fillet: true };
  const type = chamferTypeOf(feature);
  if (type === 'angle') {
    // The chamfer leaves face A at `angle` from T1 = size along it; the triangle corner, T1, T2 gives T2 by the law of sines.
    const theta = set.angle * Math.PI / 180;
    const rest = Math.PI - wedgeAngle(u[0], u[1]) - theta;
    if (!(Math.sin(rest) > 1e-9) || !(rest > 0)) throw new Error('at that angle the chamfer never reaches the other face');
    return { s1: set.size, s2: set.size * Math.sin(theta) / Math.sin(rest), fillet: false };
  }
  if (set.size2 !== undefined && set.size2 !== set.size) return { s1: set.size, s2: set.size2, fillet: false };
  return { s1: set.size, s2: set.size, fillet: false };
}

// Can this edge be rounded here? -> null, or why not.
export function sweepSupport(frame) {
  const types = frame.faces.map((face) => face?.geomType);
  if (frame.kind === 'LINE' && types.every((type) => type === 'PLANE')) return null;
  if (frame.kind === 'CIRCLE' && frame.circle?.closed && types.every((type) => REVOLVABLE.has(type))) return null;
  return 'only straight edges between flat faces and whole circles between flat, cylindrical or conical faces';
}

// The section of one round, from the edge point: [t1, t2, curve points (for the arc: start, middle, end)].
function sectionOf(frame, s1, s2, fillet) {
  const [u1, u2] = frame.u;
  if (!fillet) return { t1: scale(u1, s1), t2: scale(u2, s2), along: (t) => add(scale(u1, s1 * (1 - t)), scale(u2, s2 * t)) };
  const conic = sectionConic(u1, u2, s1, s2);
  return { t1: conic.t1, t2: conic.t2, conic, along: (t) => conicPoint(conic, conic.start + (conic.end - conic.start) * t) };
}

// The corner wedge's profile placed at `origin` on the edge: the section curve from T1 to T2, then back along face B to the corner
// and out along face A.
function wedgeProfile(section, origin) {
  const world = (vector) => add(origin, vector);
  const curve = section.conic ? makeThreePointArc(world(section.t1), world(section.along(0.5)), world(section.t2)) : makeLine(world(section.t1), world(section.t2));
  const edges = [curve, makeLine(world(section.t2), origin), makeLine(origin, world(section.t1))];
  try { return makeFace(assembleWire(edges)); } finally { free(edges); }
}

// The corner wedge of an outside edge as a solid, and the blocks it sweeps past the ends of a straight edge.
function wedgeTool(frame, section, size) {
  if (frame.kind === 'LINE') {
    const extra = 0.05 + 0.01 * size;
    const run = length(sub(frame.b, frame.a));
    const sweep = (from, distance) => {
      const profile = wedgeProfile(section, from);
      try { return basicFaceExtrusion(profile, new Vector(scale(frame.tangent, distance))); } finally { profile.delete(); }
    };
    const start = sub(frame.a, scale(frame.tangent, extra));
    return { tool: sweep(start, run + 2 * extra), ends: [sweep(start, extra), sweep(frame.b, extra)] };
  }
  const { centre, axis } = frame.circle;
  const profile = wedgeProfile(section, frame.middle);
  try { return { tool: revolution(profile, centre, axis, 360), ends: [] }; } finally { profile.delete(); }
}

// Does a revolved section stay clear of the axis it turns about?
function clearOfAxis(frame, section) {
  const { centre, axis, radius } = frame.circle;
  const toward = sub(frame.middle, centre);
  const radial = unit(sub(toward, scale(axis, dot(toward, axis))));
  const points = [section.t1, section.t2];
  for (let step = 0; step <= 16; step++) points.push(section.along(step / 16));
  return points.every((vector) => dot(add(toward, vector), radial) >= 1e-6 * radius);
}

// A point of a face of the result with its outward normal ({ p, n }), carried into the section plane at the middle of the edge
// (along a straight edge, or round the axis of a circular one) -> { q: relative to the edge point, normal }, or null on the axis.
function toSection(frame, { p, n }, tolerance) {
  let q = sub(p, frame.middle), normal = unit(n);
  if (frame.kind === 'LINE') return { q: sub(q, scale(frame.tangent, dot(q, frame.tangent))), normal };
  const { centre, axis } = frame.circle;
  const flat = (v) => sub(v, scale(axis, dot(v, axis)));
  const from = flat(sub(p, centre)), to = flat(sub(frame.middle, centre));
  if (!(length(from) > tolerance)) return null;
  const angle = Math.atan2(dot(cross(from, to), axis), dot(from, to));
  const c = Math.cos(angle), s = Math.sin(angle);
  const rotate = (v) => add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
  q = sub(add(centre, rotate(sub(p, centre))), frame.middle);
  return { q, normal: rotate(normal) };
}

// Does `sample` lie on the surface of one of the edge's two faces (in the section, the line through the edge point along u) but face
// the other way? The wedge's sides lie on those surfaces with the cut on their outer side, so a face of the result there that faces
// back into the material is a wall the cut made through material past the end of that face: a groove, not a round. A face that
// is what is left of face A or B keeps its normal.
function grooveWall(frame, sample, tolerance) {
  const mapped = toSection(frame, sample, tolerance);
  if (!mapped) return false;
  return frame.u.some((u, side) => length(sub(mapped.q, scale(u, dot(mapped.q, u)))) <= tolerance && dot(mapped.normal, unit(frame.n[side])) < -(1 - 1e-6));
}

// Is `sample` ({ p, n }: a point of a face of the result with its outward normal) on the round's own surface? The section is the
// same all along a straight edge and all round a circular one, so the point is carried into the section plane at the middle of the
// edge and must lie on the section's line or arc, with the normal the round's face has there (a neighbouring face may meet the
// section's line, which the normal tells apart). Exact wherever the round was clipped by the rest of the body.
function onSection(frame, section, sample, tolerance) {
  const mapped = toSection(frame, sample, tolerance);
  if (!mapped) return false;
  const { q, normal } = mapped;
  let expected;
  if (section.conic) {
    const { centre, major, minor, a, b } = section.conic;
    const d = sub(q, centre);
    if (Math.abs(Math.hypot(dot(d, major) / a, dot(d, minor) / b) - 1) * Math.max(a, b) > tolerance) return false;
    expected = unit(frame.convex ? d : scale(d, -1));
  } else {
    const along = unit(sub(section.t2, section.t1));
    const off = sub(sub(q, section.t1), scale(along, dot(sub(q, section.t1), along)));
    if (length(off) > tolerance) return false;
    const back = scale(q, -1);
    expected = unit(sub(back, scale(along, dot(back, along))));
  }
  return dot(normal, expected) > 1 - 1e-6;
}

// ---- Face names (docs/TOPOLOGY_NAMING.md) ------------------------------------------------------------------------------------
// Finds a face of a list by identity (IsSame), through hash buckets. -> index, or -1.
function identity(list) {
  const oc = getOC();
  const buckets = new Map();
  list.forEach((item, index) => {
    const hash = oc.ReplicadShapeHasher.HashCode(item.wrapped, HASH_CODE_MAX);
    if (!buckets.has(hash)) buckets.set(hash, []);
    buckets.get(hash).push(index);
  });
  return (wrapped) => buckets.get(oc.ReplicadShapeHasher.HashCode(wrapped, HASH_CODE_MAX))?.find((index) => list[index].wrapped.IsSame(wrapped)) ?? -1;
}

// A Boolean exactly as replicad's cut / fuse make it with { simplify: false }, and the names of the result's faces from `names` (the
// face names of `left`, or null) through OpenCascade's history, as every other Boolean user names them. -> { shape, names }
function namedStep(kind, left, names, right) {
  const oc = getOC();
  const builder = new oc[kind === 'fuse' ? 'BRepAlgoAPI_Fuse' : 'BRepAlgoAPI_Cut'](left.wrapped, right.wrapped);
  try {
    builder.Build();
    const shape = cast(builder.Shape());
    if (!(shape instanceof Shell || shape instanceof Solid || shape instanceof CompSolid || shape instanceof Compound)) {
      shape.delete();
      throw new Error(`Could not ${kind} as a 3d shape`);
    }
    let out = null;
    if (names) try { out = historyNames(builder, [{ shape: left, names }], shape); } catch { out = null; }
    return { shape, names: out };
  } finally { builder.delete(); }
}

// The names of `after`, which unify made of `before` (named `names`): a face it left alone is the very same face; a face it merged
// from several takes all their names. OpenCascade's ShapeUpgrade_UnifySameDomain keeps a history, but it is not reachable from
// JavaScript here, so a merged face is found by position: a point of each face that is gone lies on the face it went into.
function unifiedNames(before, names, after) {
  if (!names) return null;
  const old = shapeFaces(before), now = shapeFaces(after);
  try {
    const find = identity(old);
    const sets = now.map(() => null);
    const matched = new Set();
    now.forEach((face, index) => {
      const at = find(face.wrapped);
      if (at >= 0) { sets[index] = new Set(names[at] ?? []); matched.add(at); }
    });
    const open = now.map((_, index) => index).filter((index) => !sets[index]);
    old.forEach((face, at) => {
      if (matched.has(at) || !names[at] || !open.length) return;
      const sample = facePoints(face, 1)[0] ?? facePoints(face, 3)[0];
      if (!sample) return;
      const tolerance = 1e-6 * Math.max(1, length(sample.p));
      const into = open.find((index) => distanceToFace(now[index], sample.p) <= tolerance);
      if (into === undefined) return;
      sets[into] ??= new Set();
      for (const name of names[at]) sets[into].add(name);
    });
    const out = sets.map((set) => (set ? nameSet([...set]) : null));
    return out.some(Boolean) ? out : null;
  } finally { free(old); free(now); }
}

// The names of `solid` (the one solid of `from`, whose faces are named `names` or not at all) with each blend's name added to its
// faces (`blends[i]`: the faces of the round on edge i, named `blendNames[i]`). -> names by face of `solid`, or null.
function blendNames(from, names, solid, labels, blends) {
  const faces = shapeFaces(solid);
  try {
    let source = null;
    if (names) {
      const own = shapeFaces(from);
      try {
        const find = identity(own);
        source = faces.map((face) => { const at = find(face.wrapped); return at >= 0 ? names[at] ?? null : null; });
      } finally { free(own); }
    }
    const find = identity(faces);
    const sets = faces.map((_, index) => new Set(source?.[index] ?? []));
    blends.forEach((list, at) => {
      if (!labels[at]) return;
      for (const face of list) { const index = find(face.wrapped); if (index >= 0) sets[index].add(labels[at]); }
    });
    const out = sets.map((set) => nameSet([...set]));
    return out.some(Boolean) ? out : null;
  } finally { free(faces); }
}

// Rounds `entries` ([{ item, s1, s2 (setbacks along face A and B), fillet, name (the blend name of its faces, or none) }]) of `shape`
// (not consumed). `faces`: all faces of the body; `feature` names the marks; `names`: the face names of `shape`, or null.
// `strict`: the round is being edited (new, or changed in more than refreshed edge references): an outside fillet that changes a face of
// the body other than those beside its edge, their neighbours and faces through its ends (strayFace) is refused. A round rebuilt from
// the document is not held to it, so a saved model builds as it did.
// -> { shape, marks, names (of the result's faces: those of `shape` carried through, and each blend's name), cliff (a fillet ran past
// a face beside its edge and ends at a sharp edge there) }, or throws SweepUnsupported (this route does not apply) or a plain-words
// Error (the reason, to follow "too large for this edge: "; `stray: true` when it is STRAY, which the caller adds a size to).
export function sweepRound(shape, entries, { faces, feature, names = null, strict = false }) {
  for (const { item } of entries) { const why = sweepSupport(item.frame); if (why) unsupported(why); }
  // Rounds that meet at a corner need OpenCascade's corner patches.
  const tolerance = 1e-7 * Math.max(1, ...entries.map(({ item }) => length(item.m)));
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const x = entries[i].item, y = entries[j].item;
      if ([x.a, x.b].some((p) => [y.a, y.b].some((q) => length(sub(p, q)) <= tolerance))) unsupported('the edges meet at a corner');
    }
  }
  const owned = [];
  let current = shape;
  let solid = null;
  let cliff = false;
  try {
    const tools = [];
    for (const entry of entries) {
      const { item, s1, s2, fillet } = entry;
      const frame = item.frame;
      const size = Math.max(s1, s2);
      const section = sectionOf(frame, s1, s2, fillet);
      if (!frame.convex) {
        if (!fillet) unsupported('an inside chamfer');
        let built;
        try { built = buildEllipticTool(frame, s1, s2, ellipticEnds(frame, faces)); } catch (error) {
          // An inside fillet cannot run on past its faces: say how large it can be there.
          if (error?.reach) {
            const room = Math.min(...error.reach.map(({ room }) => room)) / frame.k;
            const most = Math.floor(room * 100 + 1e-6) / 100;
            if (error.reason === 'axis') throw new Error(`the fillet ${REACHES_AXIS}`);
            // The caller can say it with the face's measured width (round-ends.js sizeLimitMessage).
            throw Object.assign(new Error(`the fillet would run past the face beside the inside edge${most > 0 ? `; ${most} mm fits there` : ''}`), { faceWidth: true });
          }
          throw error;
        }
        owned.push(built.tool);
        tools.push({ tool: built.tool, fill: true, entry, section });
        continue;
      }
      if (frame.kind === 'CIRCLE' && !clearOfAxis(frame, section)) throw new Error(`the ${fillet ? 'fillet' : 'chamfer'} ${REACHES_AXIS}`);
      // A fillet must stay tangent to at least one of its faces.
      if (fillet) {
        const on = [section.t1, section.t2].map((t, side) => distanceToFace(frame.faces[side], add(frame.middle, t)) <= 1e-5 * Math.max(1, size));
        if (!on.some(Boolean)) throw new Error('the fillet would no longer touch either face beside the edge');
        // Past the far edge of one face its arc leaves the body there: a sharp edge, not a rolling-ball blend.
        if (!on.every(Boolean)) cliff = true;
      }
      const { tool, ends } = wedgeTool(frame, section, size);
      owned.push(tool, ...ends);
      // Nothing of the body may lie where the wedge runs on past the ends of the edge.
      for (const end of ends) {
        const common = shape.intersect(end, { simplify: false });
        owned.push(common);
        if (measureVolume(common) > EMPTY * Math.max(1, measureVolume(end))) unsupported('the body goes on past an end of the edge');
      }
      tools.push({ tool, fill: false, entry, section });
    }
    // Two fillets may not overlap inside the body (opposite edges of one face are refused before this, by round-check.js).
    const fillets = tools.filter(({ entry }) => entry.fillet && entry.item.frame.convex);
    for (let i = 0; i < fillets.length; i++) {
      for (let j = i + 1; j < fillets.length; j++) {
        const both = fillets[i].tool.intersect(fillets[j].tool, { simplify: false });
        owned.push(both);
        if (!(measureVolume(both) > EMPTY)) continue;
        const inside = both.intersect(shape, { simplify: false });
        owned.push(inside);
        if (measureVolume(inside) > EMPTY) throw new Error(`the fillets ${OVERLAP}`);
      }
    }
    let currentNames = names;
    for (const { tool, fill } of tools) {
      const next = namedStep(fill ? 'fuse' : 'cut', current, currentNames, tool);
      if (current !== shape) owned.push(current);
      current = next.shape;
      currentNames = next.names;
    }
    const merged = unify(current, splitLines(shape));
    try { currentNames = unifiedNames(current, currentNames, merged); } catch { currentNames = null; }
    if (current !== shape) owned.push(current);
    current = merged;
    // The round's own faces: those it made or changed that lie on its section's surface.
    let marks = [];
    let blendFaces = [];
    let stray = false;
    const findBlends = (added, removed) => {
      const samples = added.map((face) => facePoints(face, 1)[0] ?? facePoints(face, 3)[0]);
      const blends = tools.map(({ entry, section }) => {
        const tolerance = 1e-6 * Math.max(1, entry.s1, entry.s2, length(entry.item.m));
        return added.filter((face, index) => samples[index] && onSection(entry.item.frame, section, samples[index], tolerance));
      });
      // Every other face made or changed is what is left of a face of the body, or a wall the cut made through material past the end
      // of a face beside the edge: a groove (grooveWall).
      const ours = new Set(blends.flat());
      for (let index = 0; index < added.length; index++) {
        if (ours.has(added[index]) || !samples[index]) continue;
        if (tools.some(({ entry }) => grooveWall(entry.item.frame, samples[index], 1e-6 * Math.max(1, entry.s1, entry.s2, length(entry.item.m))))) {
          return `the ${entries.some((entry) => entry.fillet) ? 'fillet' : 'chamfer'} ${CUTS_PAST}`;
        }
      }
      // Past a narrow face, an outside fillet's arc may come back into material the round was never meant to reach.
      const outside = tools.filter(({ entry }) => entry.fillet && entry.item.frame.convex).map(({ entry }) => entry.item);
      if (strict && outside.length) {
        // The result includes the inside fillets of this selection too. Their neighbours may legitimately change.
        const found = strayFace(removed, tools.map(({ entry }) => entry.item));
        if (found) { stray = true; return `the fillet ${STRAY} at (${found.center.map((value) => String(Math.round(value * 1000) / 1000)).join(', ')})`; }
      }
      marks = [...ours].map((face) => ({ round: feature.id, type: face.geomType, center: face.center.toTuple() }));
      // Kept (as handles of their own) to be named once the result is accepted.
      blendFaces = blends.map((list) => list.map((face) => cast(face.wrapped)));
      owned.push(...blendFaces.flat());
      return blends;
    };
    const why = roundCheck(shape, current, { items: tools.map(({ entry }) => entry.item), blends: findBlends, full: true });
    if (why) throw Object.assign(new Error(why), stray ? { stray: true } : {});
    const solids = current.solids;
    solid = solids[0];
    free(solids.slice(1));
    let resultNames = null;
    try { resultNames = blendNames(current, currentNames, solid, tools.map(({ entry }) => entry.name), blendFaces); } catch { resultNames = null; }
    return { shape: solid, marks, names: resultNames, cliff };
  } finally {
    if (current !== shape) owned.push(current);
    free(owned.filter((item) => item !== shape && item !== solid));
  }
}
