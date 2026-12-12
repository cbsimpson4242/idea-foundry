import { PRIMITIVES } from './primitives.js';
import { planeFromNormal, samePlane } from './frames.js';
import { cast, getOC, makeCompound, measureVolume } from 'replicad';
import { MAX_SHELL_FACES, validateShell } from './shell.js';
import { surfaceAxis } from './display-kernel.js';
import { deleteFacesOfShape, facePoints, pointDistance } from './face-ops-kernel.js';
import { cornerKites, fuseMany, insideWalls } from './shell-skin.js';
import { smoothFaceAdjacency } from './face-adjacency-kernel.js';
import { walkAdjacency } from './face-chain.js';
import { shapeFaces } from './edge-table-kernel.js';
import { findNamedFace } from './face-names-kernel.js';
import { shellNameUsable } from './face-names.js';
import { namedRecord, namesOf } from './topology-names-kernel.js';
import { nameSet, newOnly, shellName, stableRoot, timelineRank } from './topology-names.js';
const free = items => items.forEach(item => { try { item?.delete(); } catch {} });
const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 1e-5 * Math.max(1, Math.abs(x), Math.abs(b[i])));
const center = face => { const point = face.center; try { return point.toTuple(); } finally { point.delete(); } };
const failure = (feature, message) => Object.assign(new Error(`OCCT shell failed: ${message}`), { featureId: feature.id });
function valid(shape) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { return checker.IsValid(); } finally { checker.delete(); }
}
function oneSolid(shape) {
  const solids = shape.solids;
  try {
    if (solids.length !== 1 || !valid(solids[0]) || !(measureVolume(solids[0]) > 1e-8)) throw new Error('invalid or split solid');
    return solids.pop();
  } finally { free(solids); shape.delete(); }
}
// OCCT can report success even after an inward offset turns inside out. Prove
// that a finite cavity remains and has the requested clearance from EVERY wall
// retained from the stock (removed opening faces deliberately do not constrain it).
function checkCavity(cavity, walls, thickness) {
  if (!(measureVolume(cavity) > 1e-8)) throw new Error('The thickness collapses the interior cavity.');
  const oc = getOC(), distance = new oc.BRepExtrema_DistShapeShape();
  try {
    distance.LoadS1(cavity.wrapped);
    for (const face of walls) {
      distance.LoadS2(face.wrapped);
      if (!distance.Perform() || !distance.NbSolution() || distance.Value() < thickness - Math.max(1e-4, thickness * 1e-5)) {
        throw new Error('The requested thickness leaves no valid interior cavity.');
      }
    }
  } finally { distance.delete(); }
}
// The OCCT offset join type controls corner geometry, not mesh display smoothing.
function offset(shape, amount, kind, removed = [], intersection = false) {
  const oc = getOC();
  const builder = removed.length ? new oc.BRepOffsetAPI_MakeThickSolid() : new oc.BRepOffsetAPI_MakeOffsetShape();
  const list = new oc.NCollection_List_TopoDS_Shape();
  const join = kind === 'sharp' ? oc.GeomAbs_JoinType.GeomAbs_Intersection : oc.GeomAbs_JoinType.GeomAbs_Arc;
  try {
    if (removed.length) {
      removed.forEach(face => list.Append(face.wrapped));
      builder.MakeThickSolidByJoin(shape.wrapped, list, amount, 1e-5, oc.BRepOffset_Mode.BRepOffset_Skin, intersection, false, join, false);
    } else builder.PerformByJoin(shape.wrapped, amount, 1e-5, oc.BRepOffset_Mode.BRepOffset_Skin, intersection, false, join, false);
    if (!builder.IsDone()) throw new Error('offset failed');
    return oneSolid(cast(builder.Shape()));
  } finally { builder.delete(); list.delete(); }
}
// Expand only over a shared edge whose two incident faces have the same oriented
// normal at several points (face-adjacency-kernel.js). A seam on a single face never adds another face.
function tangentFaces(faces, selected) {
  const adjacency = smoothFaceAdjacency(faces);
  try {
    return walkAdjacency(selected, adjacency.neighbours, { max: MAX_SHELL_FACES, tooMany: 'Tangent Chain selects too many faces.' }).map(index => faces[index]);
  } finally { adjacency.dispose(); }
}
// The shell exactly as OpenCascade's thick-solid algorithm makes it (BRepOffsetAPI_MakeThickSolid with the removed faces,
// or two BRepOffsetAPI_MakeOffsetShape offsets of a closed body). Throws when OpenCascade refuses or the result fails.
function directShell(target, faces, removed, inside, outside, kind, owned) {
  if (removed.length) {
    const innerWall = inside ? offset(target.shape, -inside, kind, removed) : null;
    if (innerWall) {
      owned.push(innerWall);
      const cavity = target.shape.cut(innerWall); owned.push(cavity);
      checkCavity(cavity, faces.filter(face => !removed.includes(face)), inside);
    }
    const outerWall = outside ? offset(target.shape, outside, kind, removed) : null;
    if (outerWall) owned.push(outerWall);
    // Both offsets are measured from the original faces; fusing at those faces
    // preserves the opening plane and permits independent thicknesses.
    return innerWall && outerWall ? oneSolid(innerWall.fuse(outerWall)) : (innerWall ?? outerWall).clone();
  }
  const inner = inside ? offset(target.shape, -inside, kind) : target.shape.clone(); owned.push(inner);
  const outer = outside ? offset(target.shape, outside, kind) : target.shape.clone(); owned.push(outer);
  if (!(measureVolume(inner) < measureVolume(outer) - 1e-8)) throw new Error('The thickness collapses the interior cavity.');
  if (inside) checkCavity(inner, faces, inside);
  return oneSolid(outer.cut(inner));
}

// ---- Exact fallbacks ----------------------------------------------------------------------------------------------
// OpenCascade's offset fails on many bodies a shell is perfectly defined for: a convex blend whose radius is not larger
// than the inside thickness (its inward offset would have radius <= 0), a concave one the same for an outside offset,
// and intersections it cannot resolve (a pad whose height equals the thickness, Sharp corners next to blended rims).
// The fallbacks below are tried in turn and each result is checked by checkWalls before it is used:
//   1. the same OpenCascade offset with its face-intersection pass switched on;
//   2. Sharp Inside: the Rounded OpenCascade offset with the region between each concave corner's two faces and their
//      offsets added (the "kite" in shell-skin.js), which turns its round inside corners into the sharp ones exactly;
//   3. the blends no larger than the thickness deleted (Delete's defeaturing), the offset made on that body and used
//      for the original: an offset by t of a convex corner and of a blend of radius <= t round it are the same surface,
//      so the walls are the original body cut by the same cavity (outside: the same outer surface);
//   4. Inside only: the walls built directly as the body within t of the kept faces (shell-skin.js).
const radiusTolerance = (t) => Math.max(1e-7, 1e-9 * t);
// Blends no larger than `t`: cylindrical, spherical and toroidal (pipe radius) faces bulging out of the body (`convex`)
// or into it. Returns [{ index, radius, centre }].
function smallBlends(faces, t, convex) {
  const found = [];
  faces.forEach((face, index) => {
    const axis = surfaceAxis(face);
    if (!axis || (axis.kind !== 'cylinder' && axis.kind !== 'sphere' && axis.kind !== 'torus')) return;
    let radius = axis.radius;
    const centre = center(face);
    const normal = face.normalAt(centre);
    let n; try { n = normal.toTuple(); } finally { normal.delete(); }
    let towards;
    if (axis.kind === 'sphere') towards = centre.map((value, i) => value - axis.point[i]);
    else {
      const rel = centre.map((value, i) => value - axis.point[i]);
      const along = rel.reduce((sum, value, i) => sum + value * axis.dir[i], 0);
      towards = rel.map((value, i) => value - along * axis.dir[i]);
      if (axis.kind === 'torus') {
        // The tube of a torus: measure from the tube's centre circle.
        const length = Math.hypot(...towards);
        const ring = towards.map((value) => (value / length) * axis.radius);
        towards = towards.map((value, i) => value - ring[i] + along * axis.dir[i]);
        radius = Math.hypot(...towards);
      }
    }
    if (radius > t + radiusTolerance(t)) return;
    const outward = towards.reduce((sum, value, i) => sum + value * n[i], 0) > 0;
    if (outward === convex) found.push({ index, radius, centre });
  });
  return found;
}
// The faces of `stock` that continue `face` of the original (the same surface through a point of it).
function matchingFaces(stockFaces, face) {
  const probe = facePoints(face, 2)[0];
  if (!probe) return [];
  return stockFaces.flatMap((candidate, index) => (pointDistance(candidate, probe.p).value < 1e-7 ? [index] : []));
}
const where = (point) => `(${point.map((value) => String(Math.round(value * 1000) / 1000)).join(', ')})`;
const fmt = (value) => String(Math.round(value * 1000) / 1000);

// Checks a wall solid of one direction exactly: one valid solid; for Inside, a non-empty cavity at least t from every
// kept face; every new face of the walls (not on the body, not on a removed face's surface) on the right side of the
// body with all its sample points at least t from the kept faces and one of them at exactly t (so it is the offset
// surface, not a stray face that makes the walls too thick); and every removed face still open.
function checkWalls(walls, body, keptFaces, removedFaces, t, side) {
  if (!valid(walls)) throw new Error('The shell is not a valid solid.');
  const solids = walls.solids;
  const count = solids.length;
  free(solids);
  if (count !== 1) throw new Error('The shell would fall apart into separate pieces.');
  const kept = makeCompound(keptFaces.map((face) => face.clone()));
  const bodyFaces = body.faces;
  const skin = makeCompound(bodyFaces.map((face) => face.clone()));
  const wallFaces = walls.faces;
  const tol = Math.max(1e-5, 1e-6 * t);
  try {
    if (side === 'inside') {
      const cavity = body.cut(walls);
      try { checkCavity(cavity, keptFaces, t); } finally { cavity.delete(); }
    }
    const openingPlanes = removedFaces.filter((face) => face.geomType === 'PLANE').map((face) => {
      const c = center(face); const normal = face.normalAt(c);
      try { return { c, n: normal.toTuple() }; } finally { normal.delete(); }
    });
    // Sharp corners extend offset planes past their faces; such a face is exact when it lies on the plane of a kept flat
    // face moved by t to the wall side.
    const sign = side === 'inside' ? -1 : 1;
    const offsetPlanes = keptFaces.filter((face) => face.geomType === 'PLANE').map((face) => {
      const c = center(face); const normal = face.normalAt(c);
      try { const n = normal.toTuple(); return { c: c.map((value, i) => value + sign * t * n[i]), n }; } finally { normal.delete(); }
    });
    const onPlane = (p, { c, n }) => Math.abs(n.reduce((sum, value, i) => sum + value * (p[i] - c[i]), 0)) <= tol;
    for (const face of wallFaces) {
      const probes = facePoints(face, 2).slice(0, 2).map(({ p }) => p);
      const fresh = probes.filter((p) => pointDistance(skin, p).value > 1e-6 &&
        !openingPlanes.some(({ c, n }) => Math.abs(n.reduce((sum, value, i) => sum + value * (p[i] - c[i]), 0)) < 1e-6));
      if (!fresh.length) continue;
      for (const p of fresh) if (pointDistance(body, p).inner !== (side === 'inside')) throw new Error('An offset wall lies on the wrong side of the body.');
      const distances = fresh.map((p) => pointDistance(kept, p).value);
      if (distances.some((value) => value < t - tol)) throw new Error('A wall would be thinner than the thickness.');
      const exact = distances.some((value) => Math.abs(value - t) <= tol) ||
        (face.geomType === 'PLANE' && offsetPlanes.some((plane) => fresh.every((p) => onPlane(p, plane))));
      if (!exact) throw new Error('A wall would be thicker than the thickness.');
    }
    // Not thicker anywhere: just past the wall behind every kept face (depth t + delta along its inward normal) there must
    // be cavity (inside) or no wall (outside) wherever that point is still farther than t from every kept face. This catches
    // an offset that silently leaves out part of the cavity (a pocket into a pad), which the face test above cannot see.
    const delta = Math.max(1e-3, 0.02 * t);
    for (const face of keptFaces) {
      for (const { p, n } of facePoints(face, 1).slice(0, 1)) {
        const q = p.map((value, i) => value + sign * (t + delta) * n[i]);
        if (pointDistance(body, q).inner !== (side === 'inside')) continue;
        if (pointDistance(kept, q).value < t + delta / 2) continue;
        if (pointDistance(walls, q).inner) throw new Error('A wall would be thicker than the thickness.');
      }
    }
    for (const face of removedFaces) {
      const open = facePoints(face, 3).some(({ p }) => { const d = pointDistance(walls, p); return !d.inner && d.value > 1e-6; });
      if (!open) throw new Error('A removed face would stay closed.');
    }
  } finally { kept.delete(); skin.delete(); free(wallFaces); free(bodyFaces); }
}

// Inside walls by the fallbacks (see above). Returns a checked wall solid or throws with the reasons gathered.
function insideFallback(body, faces, removedIndices, t, kind, notes) {
  const removed = removedIndices.map((index) => faces[index]);
  const keptFaces = faces.filter((_, index) => !removedIndices.includes(index));
  const attempt = (label, make) => {
    let walls = null;
    try {
      walls = make();
      checkWalls(walls, body, keptFaces, removed, t, 'inside');
      return walls;
    } catch (error) {
      walls?.delete();
      notes.push({ label, error });
      return null;
    }
  };
  // Inside walls of `stock` (the body, or the body with small blends deleted) used for `body`.
  const thickWalls = (stock, stockRemoved, join, intersection) => {
    if (stockRemoved.length) return offset(stock, -t, join, stockRemoved, intersection);
    const cavity = offset(stock, -t, join, [], intersection);
    try { return oneSolid(stock.cut(cavity)); } finally { cavity.delete(); }
  };
  const forBody = (stock, walls) => { if (stock === body) return walls; try { return oneSolid(body.intersect(walls)); } finally { walls.delete(); } };
  const sharpFromRounded = (stock, stockFaces, stockRemoved, keptIndices, intersection) => {
    const rounded = thickWalls(stock, stockRemoved, 'rounded', intersection);
    const kites = cornerKites(stock, stockFaces, keptIndices, t);
    try {
      if (!kites.length) return rounded;
      const corners = fuseMany(kites);
      try { const inBody = stock.intersect(corners); try { return oneSolid(rounded.fuse(inBody)); } finally { inBody.delete(); rounded.delete(); } } finally { corners.delete(); }
    } finally { free(kites); }
  };
  // Cheapest first: the plain offset (not for the body itself, which the direct path already tried), Sharp as Rounded plus
  // corners, then OpenCascade's intersection pass, then the exact construction.
  const tryStock = (stock, stockFaces, stockRemoved, tag) => {
    const keptIndices = stockFaces.flatMap((face, index) => (stockRemoved.includes(face) ? [] : [index]));
    const plain = (intersection) => () => attempt(`${tag} offset`, () => forBody(stock, thickWalls(stock, stockRemoved, kind, intersection)));
    const corners = (intersection) => () => attempt(`${tag} rounded + corners`, () => forBody(stock, sharpFromRounded(stock, stockFaces, stockRemoved, keptIndices, intersection)));
    const steps = [];
    if (tag !== 'direct') steps.push(plain(false));
    if (kind === 'sharp') steps.push(corners(false));
    steps.push(plain(true));
    if (kind === 'sharp') steps.push(corners(true));
    for (const step of steps) { const found = step(); if (found) return found; }
    return attempt(`${tag} exact walls`, () => { const walls = insideWalls(body, stock, keptIndices, t, kind); return oneSolid(walls); });
  };
  const small = smallBlends(faces, t, true);
  if (!small.length) return tryStock(body, faces, removed, 'direct');
  let stock;
  try { stock = deleteFacesOfShape(body, small.map(({ index }) => index), faces); }
  catch (error) {
    notes.push({ label: 'defeature', error, blends: small });
    return tryStock(body, faces, removed, 'direct');
  }
  const stockFaces = stock.faces;
  try {
    const stockRemoved = [...new Set(removed.flatMap((face) => matchingFaces(stockFaces, face)))].map((index) => stockFaces[index]);
    if (stockRemoved.length < (removed.length ? 1 : 0)) throw new Error('A removed face was lost while deleting the small blends.');
    const found = tryStock(stock, stockFaces, stockRemoved, 'defeatured');
    if (!found) notes.push({ label: 'blends', blends: small });
    return found;
  } catch (error) { notes.push({ label: 'defeatured', error }); return null; }
  finally { free(stockFaces); stock.delete(); }
}

// Outside walls by the fallbacks 1 and 3 (mirror image: concave blends no larger than the thickness).
function outsideFallback(body, faces, removedIndices, t, kind, notes) {
  const removed = removedIndices.map((index) => faces[index]);
  const keptFaces = faces.filter((_, index) => !removedIndices.includes(index));
  const outerWalls = (stock, stockRemoved, intersection) => {
    if (stock === body && stockRemoved.length) return offset(stock, t, kind, stockRemoved, intersection);
    // The region the offset adds round `stock`, made into walls round `body` (stock lies inside body).
    const grown = stockRemoved.length ? offset(stock, t, kind, stockRemoved, intersection) : offset(stock, t, kind, [], intersection);
    try {
      const whole = stockRemoved.length ? grown.fuse(stock) : grown.clone();
      try { return oneSolid(whole.cut(body)); } finally { whole.delete(); }
    } finally { grown.delete(); }
  };
  const attempt = (label, make) => {
    let walls = null;
    try { walls = make(); checkWalls(walls, body, keptFaces, removed, t, 'outside'); return walls; }
    catch (error) { walls?.delete(); notes.push({ label, error }); return null; }
  };
  const direct = attempt('direct offset', () => outerWalls(body, removed, true));
  if (direct) return direct;
  const small = smallBlends(faces, t, false);
  if (!small.length) return null;
  let stock;
  try { stock = deleteFacesOfShape(body, small.map(({ index }) => index), faces); }
  catch (error) { notes.push({ label: 'defeature', error, blends: small, concave: true }); return null; }
  const stockFaces = stock.faces;
  try {
    const stockRemoved = [...new Set(removed.flatMap((face) => matchingFaces(stockFaces, face)))].map((index) => stockFaces[index]);
    for (const intersection of [false, true]) {
      const found = attempt('defeatured offset', () => outerWalls(stock, stockRemoved, intersection));
      if (found) return found;
    }
    notes.push({ label: 'blends', blends: small, concave: true });
    return null;
  } finally { free(stockFaces); stock.delete(); }
}

// What to tell the user when every fallback failed: the limit that was hit, in plain words.
function fallbackMessage(notes, inside, outside, kind) {
  const blocked = notes.find((note) => note.label === 'defeature' && note.blends?.length);
  if (blocked) {
    const blend = blocked.blends.reduce((a, b) => (a.radius <= b.radius ? a : b));
    const thickness = blocked.concave ? outside : inside;
    const side = blocked.concave ? 'Outside' : 'Inside';
    return `${side} Thickness ${fmt(thickness)} mm is larger than the ${fmt(blend.radius)} mm rounded face at ${where(blend.centre)}, and that rounding cannot be removed to shell round it. Use a thickness below ${fmt(blend.radius)} mm, or delete that fillet first.`;
  }
  const reason = notes.find((note) => note.error?.unsupported);
  if (reason) return `OpenCascade cannot offset this body by ${fmt(inside || outside)} mm, and the exact construction cannot either: ${reason.error.message}. Try ${kind === 'sharp' ? 'Rounded' : 'Sharp'}, or a different thickness or selection.`;
  const thin = notes.find((note) => /thinner|collapses|no valid interior/.test(note.error?.message ?? ''));
  if (inside && thin) return `Inside Thickness ${fmt(inside)} mm leaves no room for the cavity: the body is too thin for it somewhere. Use a smaller thickness.`;
  if (outside && !inside) return `OpenCascade cannot offset this body outward by ${fmt(outside)} mm, and no exact fallback applies. Try a smaller thickness, ${kind === 'sharp' ? 'Rounded' : 'Sharp'}, or Inside.`;
  return null;
}

function fallbackShell(target, faces, removedIndices, inside, outside, kind, owned) {
  const notes = [];
  const innerWall = inside ? insideFallback(target.shape, faces, removedIndices, inside, kind, notes) : null;
  if (inside && !innerWall) return { message: fallbackMessage(notes, inside, 0, kind) };
  if (innerWall) owned.push(innerWall);
  const outerWall = outside ? outsideFallback(target.shape, faces, removedIndices, outside, kind, notes) : null;
  if (outside && !outerWall) return { message: fallbackMessage(notes, 0, outside, kind) };
  if (outerWall) owned.push(outerWall);
  return { result: innerWall && outerWall ? oneSolid(innerWall.fuse(outerWall)) : (innerWall ?? outerWall).clone() };
}

// ---- Face names (docs/TOPOLOGY_NAMING.md) ----------------------------------------------------------------------------------------
// The names of the faces of a Shell's result, from where each face lies against the body before the Shell (exact BRepExtrema
// distances from points inside the face), so the same faces get the same names whichever of the ways above built the walls:
//   - a face lying on a face the Shell kept (the outer walls of an Inside shell, the cavity walls of an Outside one) keeps that
//     face's names;
//   - a face lying on a removed face, or (Outside) on a removed flat face's plane within the face's extent grown by the thickness,
//     is the rim the opening leaves: `<id>:rim:<root>`;
//   - a face whose points lie at exactly the thickness from the kept faces (Inside for points inside the body, Outside for points
//     outside it) is the wall offset from the face at that distance: `<id>:inner:<root>` or `<id>:outer:<root>`; one at that distance
//     from several faces (a rounded corner of a Rounded offset) is named after all of them (`&`);
//   - any other face is left unnamed: a face that cannot be matched with certainty has no name.
// `<root>` is the name the face had from its own creating step (topology-names.js stableRoot: copy, side and Shell prefixes taken
// off, so a Shell of a shelled body gives names of one length). The version before this one left the shelled body unnamed: every
// name of the result is of the public view alone (topology-names.js newOnly, shellName). `sets`: the names of `input` by face,
// `removedIndices`: the removed faces' indices in it, `inside` / `outside`: the thicknesses (0 for a side not offset), `rank`: a step's
// position in the timeline. -> names by face of `result`, or null.
//
// Cost (it runs on every Shell, also of documents saved before names): the surfaces are compared first, which needs no distance.
// A face OpenCascade handed through unchanged is the input face itself (no distance); a face is looked for only on the input faces
// whose surface passes through its point (an analytic plane, cylinder or sphere; any other surface is always looked at) and whose
// box holds it; a wall is checked first against the input faces whose surface it is the offset of, with one distance tool per face
// kept for all of its points, and the side it lies on read from the nearest point's normal, so the distance to the whole input solid
// is asked only for a face that this does not settle (a rounded corner). The surface and box filters only skip work. The wall
// shortcut decides from one point where the full rule takes a vote over up to three: it accepts only a face whose surface is the
// offset of that one input face's surface at the thickness and whose point has that face, and no other, at the thickness, so it
// names such a face as the vote does wherever the face's points agree; a face whose other points would find another face at the
// thickness first (the vote naming it otherwise, or as a corner) is named after the face at its first point. Anything the shortcut
// cannot settle goes through the full rule. A result face lying on kept faces takes the names of every kept face of that surface
// it covers (coveredAlso), not only of the face its first point lies on.
// What the last naming cost (tests and tests/shell-naming-benchmark.js): exact distance computations and milliseconds.
let namingCost = { distances: 0, ms: 0 };
export const shellNamingCost = () => ({ ...namingCost });
export function shellNames(featureId, input, sets, removedIndices, result, inside, outside, rank) {
  if (!sets) return null;
  const started = performance.now();
  namingCost = { distances: 0, ms: 0 };
  try { return shellNamesOf(featureId, input, sets, removedIndices, result, inside, outside, rank); }
  finally { namingCost.ms = performance.now() - started; }
}
// One exact distance tool for a shape (BRepExtrema_DistShapeShape with the shape loaded once), asked for points: -> (p) ->
// { value, inner, foot } (foot: the nearest point on the shape). `tools`: the list to free afterwards.
function distanceTool(shape, tools) {
  const oc = getOC();
  const tool = new oc.BRepExtrema_DistShapeShape();
  tools.push(tool);
  tool.LoadS1(shape.wrapped);
  return (p) => {
    namingCost.distances++;
    const gp = new oc.gp_Pnt(...p), maker = new oc.BRepBuilderAPI_MakeVertex(gp), vertex = maker.Vertex();
    try {
      tool.LoadS2(vertex);
      if (!tool.Perform() || tool.NbSolution() < 1) return { value: Infinity, inner: false, foot: null };
      const inner = tool.InnerSolution();
      const foot = tool.PointOnShape1(1);
      try { return { value: inner ? 0 : tool.Value(), inner, foot: [foot.X(), foot.Y(), foot.Z()] }; } finally { foot.delete(); }
    } finally { vertex.delete(); maker.delete(); gp.delete(); }
  };
}
// A face's surface when it is a plane, cylinder or sphere: { kind, ... } in plain numbers, or null (another surface).
function analyticSurface(face) {
  const oc = getOC(), types = oc.GeomAbs_SurfaceType;
  const adaptor = new oc.BRepAdaptor_Surface(face.wrapped, true);
  const xyz = (item) => { try { return [item.X(), item.Y(), item.Z()]; } finally { item.delete(); } };
  const axis = (ax) => { try { return { at: xyz(ax.Location()), a: xyz(ax.Direction()) }; } finally { ax.delete(); } };
  try {
    const type = adaptor.GetType();
    if (type === types.GeomAbs_Plane) { const g = adaptor.Plane(); try { const { at, a } = axis(g.Axis()); return { kind: 'plane', n: a, d: dot(a, at) }; } finally { g.delete(); } }
    if (type === types.GeomAbs_Cylinder) { const g = adaptor.Cylinder(); try { return { kind: 'cylinder', ...axis(g.Axis()), r: g.Radius() }; } finally { g.delete(); } }
    if (type === types.GeomAbs_Sphere) { const g = adaptor.Sphere(); try { return { kind: 'sphere', c: xyz(g.Location()), r: g.Radius() }; } finally { g.delete(); } }
    return null;
  } catch { return null; } finally { adaptor.delete(); }
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const offAxis = (p, at, a) => { const q = sub(p, at), h = dot(q, a); return Math.hypot(q[0] - h * a[0], q[1] - h * a[1], q[2] - h * a[2]); };
// How far `p` is from the whole (untrimmed) surface, or null when the surface is not analytic (a face on it may hold `p`).
function surfaceDistance(surface, p) {
  if (!surface) return null;
  if (surface.kind === 'plane') return Math.abs(dot(surface.n, p) - surface.d);
  if (surface.kind === 'cylinder') return Math.abs(offAxis(p, surface.at, surface.a) - surface.r);
  return Math.abs(Math.hypot(...sub(p, surface.c)) - surface.r);
}
// Are two analytic surfaces one surface (the same plane, cylinder or sphere, either orientation)?
function sameSurface(a, b, tolerance) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'plane') { const along = dot(a.n, b.n); return Math.abs(Math.abs(along) - 1) <= 1e-9 && Math.abs(a.d - Math.sign(along) * b.d) <= tolerance; }
  if (a.kind === 'cylinder') return Math.abs(Math.abs(dot(a.a, b.a)) - 1) <= 1e-9 && offAxis(a.at, b.at, b.a) <= tolerance && Math.abs(a.r - b.r) <= tolerance;
  return Math.hypot(...sub(a.c, b.c)) <= tolerance && Math.abs(a.r - b.r) <= tolerance;
}
const boxesMeet = ([lowA, highA], [lowB, highB], tolerance) => lowA.every((value, axis) => value <= highB[axis] + tolerance && lowB[axis] <= highA[axis] + tolerance);
// Is surface `wall` the offset of surface `from` by `t` (a parallel plane `t` away, a coaxial cylinder or concentric sphere whose
// radius differs by `t`)? Only a filter: a wall it passes is checked with exact distances.
function offsetOf(wall, from, t, tolerance) {
  if (!wall || !from || wall.kind !== from.kind) return false;
  if (wall.kind === 'plane') return Math.abs(Math.abs(dot(wall.n, from.n)) - 1) <= 1e-9 && Math.abs(Math.abs(dot(from.n, wall.n.map((value) => value * wall.d)) - from.d) - t) <= tolerance;
  if (wall.kind === 'cylinder') return Math.abs(Math.abs(dot(wall.a, from.a)) - 1) <= 1e-9 && offAxis(wall.at, from.at, from.a) <= tolerance && Math.abs(Math.abs(wall.r - from.r) - t) <= tolerance;
  return Math.hypot(...sub(wall.c, from.c)) <= tolerance && Math.abs(Math.abs(wall.r - from.r) - t) <= tolerance;
}
function shellNamesOf(featureId, input, sets, removedIndices, result, inside, outside, rank) {
  const source = shapeFaces(input), made = shapeFaces(result), tools = [], held = [];
  try {
    if (source.length !== sets.length) return null;
    const removed = new Set(removedIndices);
    const roots = sets.map((set) => stableRoot(set, rank));
    const boxes = source.map(exactBox);
    const surfaces = source.map(analyticSurface);
    const toolOf = [];
    const distance = (index, p) => (toolOf[index] ??= distanceTool(source[index], tools))(p);
    // A flat input face with several holes in pieces, for the question whether a point lies on it, which one distance to the whole
    // face answers only by classifying the point against every hole's edges: the face its outer wire bounds, and for each hole the
    // face its wire bounds (with the wire and its box). A point lies on the face when it lies on the first, and within the tolerance
    // of the face outside every hole it lies in (its distance to that hole's wire). Exactly the face's distance, only cheaper; null
    // (one distance to the face) for any other face or should a piece not be made.
    const pieces = [];
    const piecesOf = (index) => {
      if (pieces[index] !== undefined) return pieces[index];
      pieces[index] = null;
      if (surfaces[index]?.kind !== 'plane') return null;
      const oc = getOC(), face = source[index], wires = face.wires;
      held.push(...wires);
      if (wires.length < 4) return null;
      const adaptor = new oc.BRepAdaptor_Surface(face.wrapped, true);
      let plane = null, outer = null;
      try {
        plane = adaptor.Plane();
        outer = oc.BRepTools.OuterWire(face.wrapped);
        const bounded = (wire) => {
          const maker = new oc.BRepBuilderAPI_MakeFace(plane, wire.wrapped, true);
          try { if (!maker.IsDone()) throw new Error('no face'); const made = { wrapped: maker.Face(), delete() { this.wrapped.delete(); } }; held.push(made); return made; }
          finally { maker.delete(); }
        };
        const split = { outer: null, holes: [] };
        for (const wire of wires) {
          if (wire.wrapped.IsSame(outer)) { split.outer = bounded(wire); continue; }
          const hole = bounded(wire), box = exactBox(hole);
          if (!box) return null;
          split.holes.push({ face: hole, wire, box });
        }
        if (!split.outer) return null;
        return (pieces[index] = split);
      } catch { return null; } finally { adaptor.delete(); plane?.delete(); outer?.delete(); }
    };
    const lies = (index, p, tolerance) => {
      const split = piecesOf(index);
      if (!split) return distance(index, p).value <= tolerance;
      if ((split.near ??= distanceTool(split.outer, tools))(p).value > tolerance) return false;
      for (const hole of split.holes) {
        if (boxDistance(hole.box, p) > tolerance) continue;
        if ((hole.in ??= distanceTool(hole.face, tools))(p).value > tolerance) continue;
        if ((hole.edge ??= distanceTool(hole.wire, tools))(p).value > tolerance) return false;
      }
      return true;
    };
    let solid = null;
    const insideInput = (p) => (solid ??= distanceTool(input, tools))(p).inner;
    // Input faces by their shape's hash, so a face OpenCascade kept as it was is known without a distance.
    const byHash = new Map();
    source.forEach((face, index) => { const key = face.hashCode; (byHash.get(key) ?? byHash.set(key, []).get(key)).push(index); });
    const extent = Math.max(inside, outside);
    let planes = null;
    const removedPlanes = () => planes ??= removedIndices.map((index) => {
      const face = source[index];
      if (!face || face.geomType !== 'PLANE' || !boxes[index]) return null;
      const c = center(face), normal = face.normalAt(c);
      // The removed face's extent in its plane: its exact box grown by the thickness (a face of the result on the plane far from the
      // opening, beside another face in that plane, is not the opening's rim).
      const box = [boxes[index][0].map((value) => value - extent), boxes[index][1].map((value) => value + extent)];
      try { return { index, c, n: normal.toTuple(), box }; } finally { normal.delete(); }
    }).filter(Boolean);
    // The faces of the body within `reach` of `p` by their boxes (no face further away can be nearer).
    const within = (p, reach) => { const found = []; for (let index = 0; index < boxes.length; index++) if (boxes[index] && boxDistance(boxes[index], p) <= reach) found.push(index); return found; };
    const rim = (index) => (roots[index] ? nameSet([shellName(featureId, 'rim', [roots[index]])].filter(Boolean)) : null);
    const wall = (role, from) => (from.every((index) => roots[index]) ? nameSet([shellName(featureId, role, from.map((index) => roots[index]))].filter(Boolean)) : null);
    // The other kept input faces a result face lying on kept face(s) `keptOn` also covers: one result face may cover several input faces
    // of one surface (a simplified fuse merged them, or the walls were built directly), and then carries the names of all of them, as
    // a Boolean gives a merged face. Only kept faces on the same analytic surface whose box meets the result face's are asked (none,
    // for an ordinary face: no distance), each by a point inside it, which must lie on the result face. -> input face indices.
    const coveredAlso = (face, onFace, keptOn, tolerance) => {
      const first = surfaces[keptOn[0]];
      if (!first) return [];
      let box;
      const others = [];
      for (let index = 0; index < source.length; index++) {
        if (removed.has(index) || keptOn.includes(index) || !boxes[index] || !sameSurface(surfaces[index], first, tolerance)) continue;
        box ??= exactBox(face);
        if (box && boxesMeet(box, boxes[index], 10 * tolerance)) others.push(index);
      }
      return others.filter((index) => {
        const [q] = innerPoints(source[index], (point) => distance(index, point), 1);
        return Boolean(q) && onFace(q).value <= tolerance;
      });
    };
    const out = made.map((face) => {
      // A face OpenCascade kept as it was: the input face itself.
      const same = (byHash.get(face.hashCode) ?? []).find((index) => source[index].wrapped.IsSame(face.wrapped));
      if (same !== undefined && !removed.has(same)) return newOnly(sets[same]);
      // Points inside the face: one to start with, more only for the full rule. The face's own distance tool is released as soon
      // as the face is named (`own`), so no more than one is alive at a time.
      const own = [];
      try { return nameMade(face, distanceTool(face, own)); } finally { free(own); }
    });
    return out.some(Boolean) ? out : null;
    function nameMade(face, onFace) {
      const [p] = innerPoints(face, onFace, 1);
      if (!p) return null;
      const onTolerance = 1e-6 * Math.max(1, Math.hypot(...p));
      // The input faces it lies on: those whose surface passes through `p` (or is not analytic) and whose box holds it.
      const on = within(p, 10 * onTolerance).filter((index) => (surfaceDistance(surfaces[index], p) ?? 0) <= 10 * onTolerance && lies(index, p, onTolerance));
      const keptOn = on.filter((index) => !removed.has(index));
      if (keptOn.length) return newOnly(nameSet([...keptOn, ...coveredAlso(face, onFace, keptOn, onTolerance)].flatMap((index) => sets[index] ?? [])));
      if (on.length) return rim(on[0]);
      // A wall offset from one face, settled at once when the face lies on the offset of the surface of exactly the input face
      // nearest to its point, at the thickness of the side the point lies on, and no other input face is as near.
      const surface = analyticSurface(face);
      const tolerance = (t) => Math.max(1e-5, 1e-6 * t);
      const offsets = surface ? source.flatMap((_, index) => (removed.has(index) ? [] : [inside, outside].filter((t) => t > 0 && offsetOf(surface, surfaces[index], t, tolerance(t))).map((t) => ({ index, t })))) : [];
      if (offsets.length) {
        const reach = Math.max(...offsets.map(({ t }) => t + tolerance(t)));
        const near = within(p, reach).filter((index) => !removed.has(index)).map((index) => ({ index, ...distance(index, p) }));
        const nearest = near.reduce((best, item) => (!best || item.value < best.value ? item : best), null);
        const match = nearest?.foot && offsets.find(({ index, t }) => index === nearest.index && Math.abs(nearest.value - t) <= tolerance(t));
        if (match && !near.some((item) => item !== nearest && item.value <= match.t + tolerance(match.t))) {
          // The side it lies on, from the input face's outward normal at the nearest point: straight along it, or no answer.
          const normal = source[match.index].normalAt(nearest.foot);
          let n; try { n = normal.toTuple(); } finally { normal.delete(); }
          const along = dot(sub(p, nearest.foot), n);
          const role = along < 0 ? 'inner' : 'outer';
          if (Math.abs(along) >= (1 - 1e-6) * nearest.value && (role === 'inner' ? inside : outside) === match.t) return wall(role, [match.index]);
        }
      }
      // Otherwise the full rule: which side of the input the face lies on, then the faces at the thickness from each of up to three
      // points.
      const probes = [p, ...innerPoints(face, onFace, 3).filter((q) => q.some((value, axis) => value !== p[axis]))].slice(0, 3);
      const inner = insideInput(p);
      const t = inner ? inside : outside;
      if (t > 0) {
        const single = new Map(), corner = new Set();
        for (const q of probes) {
          const near = within(q, t + tolerance(t)).filter((index) => !removed.has(index)).map((index) => ({ index, d: distance(index, q).value }));
          if (!near.length || near.some(({ d }) => d < t - tolerance(t))) continue;
          const at = near.filter(({ d }) => Math.abs(d - t) <= tolerance(t)).map(({ index }) => index);
          if (at.length === 1) single.set(at[0], (single.get(at[0]) ?? 0) + 1);
          else for (const index of at) corner.add(index);
        }
        const role = inner ? 'inner' : 'outer';
        if (single.size) return wall(role, [[...single].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]]);
        if (corner.size) return wall(role, [...corner]);
      }
      const flat = removedPlanes().find(({ c, n, box }) => Math.abs(n.reduce((sum, value, axis) => sum + value * (p[axis] - c[axis]), 0)) <= Math.max(1e-6, onTolerance) && boxDistance(box, p) === 0);
      return flat ? rim(flat.index) : null;
    }
  } finally { free(tools); free(held); free(source); free(made); }
}
// Up to `count` points inside a face (on it, within its boundary; `onFace(p)`: the face's distance tool): the middle of its
// parameter range, then a grid over them, or for a narrow flat face no grid point lands on (a rim round an opening), a step in from the middle
// of each edge, across the face.
function innerPoints(face, onFace, count = 3) {
  const inside = (p) => onFace(p).value < 1e-7;
  const at = (u, v) => { const point = face.pointOnSurface(u, v); try { return point.toTuple(); } finally { point.delete(); } };
  const found = [];
  for (const [u, v] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75], [0.25, 0.75], [0.75, 0.25]]) {
    const p = at(u, v);
    if (inside(p)) found.push(p);
    if (found.length >= count) return found;
  }
  if (found.length) return found;
  if (face.geomType !== 'PLANE') {
    for (let i = 0; i < 7 && found.length < count; i++) for (let j = 0; j < 7 && found.length < count; j++) { const p = at((i + 0.5) / 7, (j + 0.5) / 7); if (inside(p)) found.push(p); }
    return found;
  }
  const box = exactBox(face);
  if (!box) return [];
  const size = Math.hypot(...box[1].map((value, axis) => value - box[0][axis]));
  const c = center(face), normal = face.normalAt(c);
  let n; try { n = normal.toTuple(); } finally { normal.delete(); }
  const edges = face.edges;
  try {
    for (const edge of edges) {
      if (found.length >= count) break;
      const m = edge.pointAt(0.5), tangent = edge.tangentAt(0.5);
      let mid, dir; try { mid = m.toTuple(); dir = tangent.toTuple(); } finally { m.delete(); tangent.delete(); }
      const across = [n[1] * dir[2] - n[2] * dir[1], n[2] * dir[0] - n[0] * dir[2], n[0] * dir[1] - n[1] * dir[0]];
      const length = Math.hypot(...across);
      if (!(length > 0)) continue;
      const step = (sign, scale) => mid.map((value, axis) => value + (sign * scale * across[axis]) / length);
      const point = [1e-1, 1e-2, 1e-3].flatMap((part) => [step(1, part * size), step(-1, part * size)]).find(inside);
      if (point) found.push(point);
    }
  } finally { free(edges); }
  return found;
}
// A face's exact box ([[min], [max]], from its geometry: BRepBndLib::AddOptimal), or null.
function exactBox(face) {
  const oc = getOC();
  const box = new oc.Bnd_Box();
  try {
    oc.BRepBndLib.AddOptimal(face.wrapped, box, false, false);
    if (box.IsVoid()) return null;
    const low = box.CornerMin(), high = box.CornerMax();
    try { return [[low.X(), low.Y(), low.Z()], [high.X(), high.Y(), high.Z()]]; } finally { low.delete(); high.delete(); }
  } catch { return null; } finally { box.delete(); }
}
const boxDistance = ([low, high], p) => {
  const x = Math.max(low[0] - p[0], 0, p[0] - high[0]), y = Math.max(low[1] - p[1], 0, p[1] - high[1]), z = Math.max(low[2] - p[2], 0, p[2] - high[2]);
  return Math.sqrt(x * x + y * y + z * z);
};

export function shellBodies(feature, bodies, history = []) {
  validateShell(feature);
  const target = bodies.find(body => body.id === feature.body);
  if (!target) throw failure(feature, `Body ${feature.body} no longer exists.`);
  const faces = target.shape.faces;
  const owned = [];
  let result;
  try {
    const selected = feature.faces.map(reference => {
      // A face picked with its persistent name (docs/TOPOLOGY_NAMING.md) is found by that name first, on this body only, wherever an
      // earlier step has moved, resized or turned it; a name not found (the face is gone, or the body has no names) leaves the
      // reference to the guards below, which give the repairable error where the face is gone.
      if (shellNameUsable(reference)) {
        let found = null;
        try { found = findNamedFace(bodies, feature.body, reference.name, 'face', { index: reference.index, center: reference.center }); } catch { found = null; }
        if (found && found.body === target.id && faces[found.index]) return found.index;
      }
      // Primitive-owned planar faces follow upstream dimensions and placement.
      // Ambiguous/split faces fall back to the guarded exact selector, never a
      // nearest-face guess. Moved bodies deliberately carry no symbolic owner.
      if (reference.source && !target.moved) {
        const owner = history.find(item => item.id === reference.source.feature);
        const plane = owner && PRIMITIVES[owner.type]?.faces(owner).find(item => item.normal === reference.source.normal)?.plane;
        if (plane) {
          const matches = faces.flatMap((face, index) => {
            if (face.geomType !== 'PLANE') return [];
            const normal = face.normalAt();
            try { return samePlane(planeFromNormal(normal.toTuple(), center(face)), plane, 1e-5) ? [index] : []; }
            finally { normal.delete(); }
          });
          if (matches.length === 1) return matches[0];
        }
      }
      // A removed face that is gone is a selection problem, not a thickness problem: the plain repairable message (`final`: no
      // thickness advice), which the panel shows below the last field and a rebuild on the timeline (docs/MESSAGES.md).
      const face = faces[reference.index];
      if (!face || !close(center(face), reference.center)) throw Object.assign(new Error('A selected face no longer exists. Re-select the faces to remove.'), { final: true });
      return reference.index;
    });
    if (new Set(selected).size !== selected.length) throw Object.assign(new Error('Selected faces have merged. Re-select the faces to remove.'), { final: true });
    const removed = feature.tangentChain && selected.length ? tangentFaces(faces, selected) : selected.map(index => faces[index]);
    if (removed.length === faces.length) throw new Error('At least one face must remain to form the shell walls.');
    const inside = feature.direction === 'outside' ? 0 : feature.insideThickness;
    const outside = feature.direction === 'inside' ? 0 : feature.outsideThickness;
    try {
      result = directShell(target, faces, removed, inside, outside, feature.kind, owned);
      if (!valid(result)) throw new Error('The shell is not a valid solid.');
    } catch (directError) {
      result?.delete(); result = null;
      const removedIndices = removed.map((face) => faces.indexOf(face));
      const fallback = fallbackShell(target, faces, removedIndices, inside, outside, feature.kind, owned);
      if (!fallback.result) {
        if (fallback.message) throw Object.assign(new Error(fallback.message), { final: true });
        throw directError;
      }
      result = fallback.result;
      if (!valid(result)) throw new Error('The shell is not a valid solid.');
    }
    // The faces of the result named (shellNames), so a reference picked on the shelled body follows upstream edits too.
    let names;
    try { names = namedRecord(result, shellNames(feature.id, target.shape, namesOf(target), removed.map(face => faces.indexOf(face)), result, inside, outside, timelineRank(history))); } catch { names = undefined; }
    const next = bodies.map(body => { if (body !== target) return body; const { names: _stale, ...rest } = body; return { ...rest, shape: result, display: undefined, moved: true, ...(names ? { names } : {}) }; });
    target.shape.delete(); result = null;
    return next;
  } catch (cause) {
    if (cause?.final) throw failure(feature, cause.message);
    throw failure(feature, typeof cause?.message === 'string' ? `${cause.message} Try a smaller thickness, a different selection, or another offset type.` : 'Cannot create a shell at this thickness. Try a smaller thickness, a different selection, or another offset type.');
  } finally { result?.delete(); free(owned); free(faces); }
}
