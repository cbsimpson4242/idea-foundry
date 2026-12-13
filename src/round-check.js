// Is a Fillet / Chamfer result sound? (kernel side)
//
// OpenCascade's blend builder can report success for a result that is not a sound body: past half the width of a face whose
// edges are all filleted it returns a body that has gained volume, and nothing checked it. Every route that makes a round (the
// builder, round-ends.js, round-elliptic.js and round-sweep.js) is checked here before its result is accepted, and a size that
// fails is a refusal with a plain-words reason.
//
// Before building (geometry of the edge frames only):
//   blendOverlap   fillets on opposite edges of one face (parallel straight edges of a flat face, or coaxial circles of a flat or
//                  cylindrical face) that together need more than the face's width: their blends would overlap. Half the width
//                  each is a full round; no rolling-ball blend exists beyond it.
//   arcPastAxis    a fillet on a circular edge between flat, cylindrical or conical faces whose arc would cross the axis the edge
//                  turns about: the blend would be part of a self-overlapping (spindle) torus. A 10 mm cylinder's end takes at most
//                  a 5 mm fillet on its rim; a knee that turns little takes far more than the rod's radius (R / (1 - cos turn)).
// Both apply to constant and chord-length fillets of one size only (kernel.js). Each may refuse only what OpenCascade then fails to
// build or builds unsound, and what round-sweep.js refuses too: tests/round-precheck.test.js builds sizes either side of each limit
// without them, and every round kind there against the answers the app gave before these checks existed.
// After building (roundCheck), cheap enough for every preview (kernel.js times it as the 'round:check' phase): about 1 ms of a 4 ms
// fillet step on a box, 5 ms of 27 ms on a 118-face part, 14 to 18 ms of 84 to 100 ms on a 262-face plate (200 x 200 x 10 with 256
// holes), whose meshing then takes 3.6 s; most of it is the exact volume of the 256-hole face the fillet trims. BRepCheck_Analyzer
// on the whole solid would take 80 ms and each point-in-solid query 4 ms there.
//   - exactly one solid;
//   - its volume moves the right way (down when only outside edges are rounded, up when only inside ones are), measured on the
//     faces the round changed only (divergence theorem: the faces it left alone contribute the same before and after);
//   - every picked edge left at least one blend face in the result, and OpenCascade's analyser finds each blend face valid;
//   - every blend face faces the right way: on a straight edge between flat faces, or a circular edge between flat, cylindrical
//     or conical faces, its outward normal points between the outward normals of the edge's two faces (an inverted blend fails).
// `full` adds BRepCheck_Analyzer on the whole solid (for the Boolean routes, which are slower anyway). The per-blend checks are the
// stricter part: kernel.js applies them only to a round being edited (new, or changed in more than refreshed edge references) or
// resized through Change Parameters (editor.js). A step rebuilt from the document keeps OpenCascade's result when it passes the rest with `full` (one solid, valid, volume moved the right way), as it did before these checks existed: its
// blend builder can report no generated face for an edge of a result that is otherwise sound (a variable fillet on every edge of a
// box whose vertical edges were filleted first, tests/round-rebuild.test.js).
import { HASH_CODE_MAX, cast, getOC } from 'replicad';
import { add, conicPoint, cross, dot, length, scale, sectionConic, sub, unit } from './round-section.js';
import { facePoints } from './face-ops-kernel.js';
import { ARC_PAST_AXIS, OVERLAP } from './round-limit.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const format = (value) => String(Math.round(value * 1000) / 1000);
const REVOLVABLE = new Set(['PLANE', 'CYLINDRE', 'CONE']);
const PARALLEL = 1 - 1e-9;

export function isValidShape(shape, geometry = true) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, geometry, false, false);
  try { return checker.IsValid(); } finally { checker.delete(); }
}

// How much volume the round added (negative: removed), from the faces it changed alone: the faces it made, with the faces it took
// away turned inside out, close exactly the region that changed (the faces it left alone would count once each way). Measured in one
// go, as OpenCascade measures an open set of faces from a point of its own choosing.
function volumeChange(added, removed) {
  if (!added.length && !removed.length) return 0;
  const oc = getOC();
  const compound = new oc.TopoDS_Compound();
  const builder = new oc.TopoDS_Builder();
  const props = new oc.GProp_GProps();
  try {
    builder.MakeCompound(compound);
    for (const face of added) builder.Add(compound, face.wrapped);
    for (const face of removed) { const reversed = face.wrapped.Reversed(); builder.Add(compound, reversed); reversed.delete(); }
    oc.BRepGProp.VolumeProperties(compound, props, false, false, false);
    return props.Mass();
  } finally { props.delete(); builder.delete(); compound.delete(); }
}

// The faces of `after` that are not faces of `before` (made or changed by the round), and those of `before` that are gone.
// Matched on the raw shapes (OpenCascade's hash, then IsSame: same TShape and location); only the changed faces are wrapped.
function changedFaces(before, after) {
  const oc = getOC();
  const explore = (shape) => {
    const out = [];
    const explorer = new oc.TopExp_Explorer(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    try { for (; explorer.More(); explorer.Next()) { const face = explorer.Current(); out.push({ face, hash: oc.ReplicadShapeHasher.HashCode(face, HASH_CODE_MAX) }); } } finally { explorer.delete(); }
    return out;
  };
  const old = explore(before), now = explore(after);
  try {
    const byHash = new Map();
    for (const entry of old) { if (!byHash.has(entry.hash)) byHash.set(entry.hash, []); byHash.get(entry.hash).push(entry); }
    const kept = new Set();
    const added = [];
    const seen = new Map();
    for (const entry of now) {
      const twin = (byHash.get(entry.hash) ?? []).find((candidate) => candidate.face.IsSame(entry.face));
      if (twin) { kept.add(twin); continue; }
      // A face met twice (a seam) is counted once.
      const again = seen.get(entry.hash)?.some((other) => other.IsSame(entry.face));
      if (again) continue;
      if (!seen.has(entry.hash)) seen.set(entry.hash, []);
      seen.get(entry.hash).push(entry.face);
      added.push(cast(entry.face));
    }
    const removed = [];
    const gone = new Map();
    for (const entry of old) {
      if (kept.has(entry) || (byHash.get(entry.hash) ?? []).some((other) => other !== entry && kept.has(other) && other.face.IsSame(entry.face))) continue;
      if (gone.get(entry.hash)?.some((other) => other.IsSame(entry.face))) continue;
      if (!gone.has(entry.hash)) gone.set(entry.hash, []);
      gone.get(entry.hash).push(entry.face);
      removed.push(cast(entry.face));
    }
    return { added, removed };
  } finally { [...old, ...now].forEach(({ face }) => face.delete()); }
}

// The outward normals of the edge's two faces across from the blend point `p`, or null when they cannot be told exactly.
function normalsNear(frame, p) {
  const types = frame.faces.map((face) => face?.geomType);
  if (frame.kind === 'LINE' && types.every((type) => type === 'PLANE')) return frame.n;
  if (frame.kind !== 'CIRCLE' || !types.every((type) => REVOLVABLE.has(type))) return null;
  const { centre, axis } = frame.circle;
  const flat = (v) => sub(v, scale(axis, dot(v, axis)));
  const from = unit(flat(sub(frame.middle, centre))), to = unit(flat(sub(p, centre)));
  if (!(length(to) > 0.5)) return null;
  const angle = Math.atan2(dot(cross(from, to), axis), dot(from, to));
  const c = Math.cos(angle), s = Math.sin(angle);
  const rotate = (v) => add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
  return frame.n.map(rotate);
}

// `before`: the body that was rounded; `result`: what a route made of it (a solid or a compound; not consumed); `items`: the picked
// edges (with their `frame`), in the order of `blends`, which lists per item the faces the round made for it (null when the route
// cannot say: the per-edge checks are skipped), or is a function (added, removed) that picks them from the faces the round made or
// changed, or returns why the result is not sound. -> null when sound, else the plain-words reason it is not.
export function roundCheck(before, result, { items = [], blends = null, full = false } = {}) {
  const solids = result.solids;
  try {
    if (solids.length !== 1) return solids.length ? 'the result would split the body into separate pieces' : 'nothing would be left of the body';
    const solid = solids[0];
    if (full && !isValidShape(solid)) return 'OpenCascade could not make a valid body of it';
    const { added, removed } = changedFaces(before, solid);
    try {
      const change = volumeChange(added, removed);
      const convex = items.length && items.every((item) => item.frame.convex) ? true : items.length && items.every((item) => !item.frame.convex) ? false : null;
      const slack = 1e-9 * Math.max(1, Math.abs(change));
      if (convex === true && !(change < -slack)) return 'the result would gain material where the round should remove it';
      if (convex === false && !(change > slack)) return 'the result would lose material where the round should add it';
      if (typeof blends === 'function') blends = blends(added, removed);
      if (typeof blends === 'string') return blends;
      if (blends) {
        for (let index = 0; index < items.length; index++) {
          const frame = items[index].frame;
          const present = (blends[index] ?? []).map((made) => added.find((face) => face.hashCode === made.hashCode && face.isSame(made))).filter(Boolean);
          if (!present.length) return 'an edge would be left without its blend';
          for (const face of present) {
            if (!isValidShape(face)) return 'OpenCascade made an invalid blend face';
            const sample = facePoints(face, 1)[0] ?? facePoints(face, 3)[0];
            const normals = sample ? normalsNear(frame, sample.p) : null;
            if (!normals) continue;
            if (!(dot(unit(sample.n), add(normals[0], normals[1])) > 0)) return 'the blend would turn inside out';
          }
        }
      }
      return null;
    } finally { free(added); free(removed); }
  } finally { free(solids); }
}

// A fillet built past a face beside its edge (round-sweep.js) changes only: the two faces beside each picked edge; the faces those
// meet along an edge (where the blend ends at the edge's ends, or where its arc leaves the body past the far edge of a narrow face:
// the cliff edge); and faces through an end of the edge. Any other face of the body it changes is geometry the fillet was never
// meant to reach: past a narrow face its arc carries on and comes back into material (a lower ledge beyond a step, a pocket under
// the face). Told exactly, from the topology of the body before the round (IsSame on faces and edges, the edge's end points on a
// face's edges), not from bounding boxes. `removed`: the faces of the body the round changed or took away (changedFaces); `items`:
// the picked edges. -> null, or { center } of the first face it should not have changed.
export function strayFace(removed, items) {
  if (!removed.length) return null;
  const near = items.flatMap((item) => item.frame.faces.filter(Boolean));
  const isNear = (face) => near.some((other) => other.hashCode === face.hashCode && other.isSame(face));
  const strays = removed.filter((face) => !isNear(face));
  if (!strays.length) return null;
  const nearEdges = near.flatMap((face) => face.edges);
  try {
    const ends = items.flatMap((item) => [item.a, item.b]);
    const tolerance = 1e-7 * Math.max(1, ...ends.map((point) => length(point)));
    for (const face of strays) {
      const edges = face.edges;
      try {
        if (edges.some((edge) => nearEdges.some((other) => other.hashCode === edge.hashCode && other.isSame(edge)))) continue;
        const through = edges.some((edge) => ['startPoint', 'endPoint'].some((key) => {
          const vector = edge[key];
          try { const p = vector.toTuple(); return ends.some((end) => length(sub(p, end)) <= tolerance); } finally { vector.delete(); }
        }));
        if (through) continue;
        const center = face.center;
        try { return { center: center.toTuple() }; } finally { center.delete(); }
      } finally { free(edges); }
    }
    return null;
  } finally { free(nearEdges); }
}

// ---- Before building -----------------------------------------------------------------------------------------------------------
const close = (a, b, tolerance) => length(sub(a, b)) <= tolerance;
const sharesEnd = (x, y, tolerance) => [x.a, x.b].some((p) => close(p, y.a, tolerance) || close(p, y.b, tolerance));

// How far apart two picked edges lie across a face they share (x's side `sx`, y's side `sy`), measured from x into the face, when
// they run side by side over it: parallel straight edges of a flat face whose stretches overlap, or coaxial circles of a flat face
// (radially) or of a cylindrical face (along the axis). `type`: the face's surface type. -> the width, or null.
function across(x, sx, y, sy, type, tolerance) {
  const fx = x.frame, fy = y.frame;
  // The cheapest tests first: on a face with many picked edges (a plate's holes) nearly every pair fails one of them.
  if (fx.kind !== fy.kind) return null;
  const ux = fx.u[sx], uy = fy.u[sy];
  if (fx.kind === 'LINE') {
    if (type !== 'PLANE' || Math.abs(dot(fx.tangent, fy.tangent)) < PARALLEL || dot(ux, uy) > -PARALLEL || sharesEnd(x, y, tolerance)) return null;
    const along = (p) => dot(sub(p, x.a), fx.tangent);
    const [xa, xb] = [0, along(x.b)].sort((a, b) => a - b), [ya, yb] = [along(y.a), along(y.b)].sort((a, b) => a - b);
    if (Math.min(xb, yb) - Math.max(xa, ya) <= tolerance) return null;
    const width = dot(sub(y.m, x.m), ux);
    return width > tolerance ? width : null;
  }
  if (fx.kind !== 'CIRCLE' || (type !== 'PLANE' && type !== 'CYLINDRE')) return null;
  const cx = fx.circle, cy = fy.circle;
  if (Math.abs(dot(cx.axis, cy.axis)) < PARALLEL) return null;
  const offset = sub(cy.centre, cx.centre);
  if (length(sub(offset, scale(cx.axis, dot(offset, cx.axis)))) > tolerance || sharesEnd(x, y, tolerance)) return null;
  if (type === 'CYLINDRE') {
    if (dot(ux, uy) > -PARALLEL) return null;
    const width = dot(offset, ux);
    return width > tolerance ? width : null;
  }
  // A flat ring: each direction into the face is radial, outward or inward; they must point at each other.
  const out = (frame, u) => Math.sign(dot(u, unit(sub(frame.middle, frame.circle.centre))));
  const width = out(fx, ux) * (cy.radius - cx.radius);
  return out(fx, ux) * out(fy, uy) < 0 && width > tolerance ? width : null;
}

// Fillets whose blends would overlap across a face they share. `entries`: [{ item, setbacks: [along A, along B], per: [setback
// per mm of size along A, along B] }]. -> null, or { width, limit (the size at which they meet, a full round), message }.
// Only edges of one face can overlap across it, so the picked edges are first grouped by their faces (OpenCascade's hash, then IsSame
// within a hash: a few WebAssembly calls per edge) and pairs are compared within a group only, in plain arithmetic. 300 edges (every
// edge of a plate with 144 holes, tests/round-check-benchmark.js) take about 7 ms; comparing every pair with IsSame took 160 ms.
export function blendOverlap(entries) {
  const byHash = new Map();
  const groups = [];
  entries.forEach((entry, index) => entry.item.frame.faces.forEach((face, side) => {
    if (!face) return;
    const hash = face.hashCode;
    if (!byHash.has(hash)) byHash.set(hash, []);
    const same = byHash.get(hash);
    let group = same.find((candidate) => candidate.face.isSame(face));
    if (!group) { group = { face, members: [] }; same.push(group); groups.push(group); }
    group.members.push({ index, side });
  }));
  let worst = null;
  for (const { face, members } of groups) {
    if (members.length < 2) continue;
    // Read once per face (a WebAssembly call): only flat and cylindrical faces have edges that run side by side across them.
    const type = face.geomType;
    if (type !== 'PLANE' && type !== 'CYLINDRE') continue;
    for (let p = 0; p < members.length; p++) {
      for (let q = p + 1; q < members.length; q++) {
        // `faceIndices` are in body order; the frame's faces (and `u`) are A first.
        const { index: i, side: sx } = members[p], { index: j, side: sy } = members[q];
        if (i === j) continue;
        const x = entries[i], y = entries[j];
        const tolerance = 1e-7 * Math.max(1, length(x.item.m), length(y.item.m));
        const width = across(x.item, sx, y.item, sy, type, tolerance);
        if (width === null) continue;
        if (x.setbacks[sx] + y.setbacks[sy] <= width + 1e-6 * Math.max(1, width)) continue;
        const limit = width / (x.per[sx] + y.per[sy]);
        if (!worst || limit < worst.limit) worst = { width, limit };
      }
    }
  }
  if (!worst) return null;
  const most = Math.floor(worst.limit * 1000 + 1e-6) / 1000;
  // Whether the full round itself can be built depends on the rest of the edges (round-sweep.js); that it is the end is certain.
  return { ...worst, message: `the fillets on the edges either side of the ${format(worst.width)} mm face ${OVERLAP}. ${format(most)} mm each meets in a full round across that face.` };
}

// Would the arc of a `radius` fillet on this circular edge between flat, cylindrical or conical faces cross the axis the edge turns
// about? Only the blend's own section has to stay clear of it (its rolling ball may well cross it: a fillet larger than a rod's radius
// on a knee that turns little stays far from the axis). The section is the fillet's arc between its contact points T1 and T2, which
// grows in proportion to the radius; it comes nearest the axis at an end, or where the arc turns to face the axis. On the edge between
// a cylinder and a cone (or a flat face) that leaves it at the angle `turn`, the end on the cone comes in by r (1 - cos turn), so the
// limit is R / (1 - cos turn); on a flat face going straight in, by r tan(turn / 2). -> null, or { limit, message }.
export function arcPastAxis(item, radius) {
  const frame = item.frame;
  if (frame.kind !== 'CIRCLE' || !frame.faces.every((face) => REVOLVABLE.has(face?.geomType))) return null;
  const { centre, axis, radius: rim } = frame.circle;
  const toward = sub(frame.middle, centre);
  const radial = unit(sub(toward, scale(axis, dot(toward, axis))));
  // The arc for a radius of 1 (setbacks k along both faces), from the edge point.
  const conic = sectionConic(frame.u[0], frame.u[1], frame.k, frame.k);
  const inwardAt = (w) => -dot(conicPoint(conic, w), radial);
  let inward = Math.max(inwardAt(conic.start), inwardAt(conic.end));
  // Inside the arc, -radial · p is largest where the arc's tangent is square to the radial direction.
  const M = dot(conic.major, radial) * conic.a, N = dot(conic.minor, radial) * conic.b;
  const turn = Math.atan2(-N, -M);
  const [low, high] = [Math.min(conic.start, conic.end), Math.max(conic.start, conic.end)];
  for (const w of [turn - 2 * Math.PI, turn, turn + 2 * Math.PI]) if (w > low && w < high) inward = Math.max(inward, inwardAt(w));
  if (!(inward > 1e-12)) return null;
  const limit = rim / inward;
  if (radius <= limit * (1 + 1e-9)) return null;
  const most = Math.floor(limit * 1000 + 1e-6) / 1000;
  // At exactly the limit the arc touches the axis (a point of the blend on it); whether that builds depends on the route.
  return { limit, message: `a ${format(radius)} mm fillet does not fit on this ${format(rim)} mm radius edge: ${ARC_PAST_AXIS}, which it reaches at ${format(most)} mm.` };
}
