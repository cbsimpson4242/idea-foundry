// Exact inside shell walls without OpenCascade's thick-solid algorithm (kernel side; see shell-kernel.js).
//
// The wall region of an Inside shell of thickness t is the part of the body within t of the faces it keeps:
//   walls = body ∩ skin,   skin = ∪ slab(face) ∪ ∪ pipe(inside corner edge) ∪ ∪ ball(its vertices)    (Rounded)
// where slab(face) is the material swept by the face along its inward normal for t (a prism for a flat face, the
// exact region between a curved face and its offset otherwise), pipe(edge) the points within t of a concave edge
// between two kept faces (a cylinder round a straight edge, a torus round a circular one) and ball(vertex) the points
// within t of its ends. A point of the body is within t of a kept face exactly when it lies in one of these, so the
// cavity left is the exact inward offset with round inside corners. Sharp replaces each pipe by the region between
// the two faces and their offsets ("kite": the extended offset planes meet), which needs straight edges between flat
// faces. Convex blends smaller than t must have been removed first (their slab would turn inside out); the caller does
// that with the Delete defeaturing, which changes nothing in the offset (an offset by t of a sharp convex corner and of
// a blend of radius <= t round it coincide).
// Every slab starts DELTA outside its face, so the final intersection with the body never meets coincident faces
// (the part outside the body is cut away again, so the result is unchanged).
import { cast, getOC, makePolygon } from 'replicad';
import { add, cross, dot, scale, sub, unit } from './round-section.js';

const DELTA = 1e-3;
const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete(); } };
const unsupported = (message) => Object.assign(new Error(message), { unsupported: true });

function prism(faceWrapped, vector) {
  const oc = getOC();
  const v = new oc.gp_Vec(...vector);
  const maker = new oc.BRepPrimAPI_MakePrism(faceWrapped, v, false, true);
  try { return cast(maker.Shape()); } finally { maker.delete(); v.delete(); }
}
function offsetFace(face, amount) {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_MakeOffsetShape();
  const range = new oc.Message_ProgressRange();
  try {
    builder.PerformByJoin(face.wrapped, amount, 1e-7, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false, range);
    if (!builder.IsDone()) throw new Error('offset');
    const shape = cast(builder.Shape());
    const faces = shape.faces;
    shape.delete();
    if (faces.length !== 1) { free(faces); throw new Error('offset'); }
    return faces[0];
  } finally { range.delete(); builder.delete(); }
}
const where = (point) => `(${point.map((value) => String(Math.round(value * 1000) / 1000)).join(', ')})`;

// The material swept by `face` along its inward normal for `t`, starting DELTA outside the face.
function slab(face, t) {
  const centre = tuple(face.center);
  const normal = tuple(face.normalAt(centre));
  if (face.geomType === 'PLANE') {
    const moved = face.clone().translate(...scale(normal, DELTA));
    try { return prism(moved.wrapped, scale(normal, -t - DELTA)); } finally { moved.delete(); }
  }
  const oc = getOC();
  let start = null;
  const builder = new oc.BRepOffsetAPI_MakeThickSolid();
  try {
    start = offsetFace(face, DELTA);
    builder.MakeThickSolidBySimple(start.wrapped, -t - DELTA);
    if (!builder.IsDone()) throw new Error('simple');
    return cast(builder.Shape());
  } catch {
    throw unsupported(`the ${face.geomType === 'CYLINDRE' ? 'cylindrical' : 'curved'} face at ${where(centre)} cannot be offset by ${t} mm`);
  } finally { builder.delete(); start?.delete(); }
}

// Concave edges between two kept faces: [{ edge, faces: [i, j] }] (tangent joins and convex edges are left out).
function insideCorners(faces, kept) {
  const owners = new Map();
  const all = [];
  const found = [];
  kept.forEach((index) => {
    for (const edge of faces[index].edges) {
      all.push(edge);
      const list = owners.get(edge.hashCode) ?? [];
      list.push({ edge, index });
      owners.set(edge.hashCode, list);
    }
  });
  for (const list of owners.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.index === b.index || !a.edge.isSame(b.edge)) continue;
      const m = tuple(a.edge.pointAt(0.5));
      const n1 = unit(tuple(faces[a.index].normalAt(m))), n2 = unit(tuple(faces[b.index].normalAt(m)));
      if (dot(n1, n2) > 1 - 1e-7) continue;
      const tangent = unit(tuple(a.edge.tangentAt(0.5)));
      const along = a.edge.orientation === 'backward' ? scale(tangent, -1) : tangent;
      // Direction from the edge into face a; the edge is concave when it turns towards face b's outward normal.
      if (dot(unit(cross(n1, along)), n2) < 0) continue;
      found.push({ edge: a.edge.clone(), faces: [a.index, b.index], n: [n1, n2] });
    }
  }
  free(all);
  return found;
}

function pipe(edge, t) {
  const oc = getOC();
  const start = tuple(edge.startPoint), end = tuple(edge.endPoint);
  if (edge.geomType === 'LINE') {
    const length = Math.hypot(...sub(end, start));
    const p = new oc.gp_Pnt(...start), d = new oc.gp_Dir(...unit(sub(end, start)));
    const axes = new oc.gp_Ax2(p, d);
    const maker = new oc.BRepPrimAPI_MakeCylinder(axes, t, length);
    try { return cast(maker.Shape()); } finally { maker.delete(); axes.delete(); p.delete(); d.delete(); }
  }
  if (edge.geomType === 'CIRCLE') {
    const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
    const circle = adaptor.Circle();
    const position = circle.Position();
    try {
      const first = adaptor.FirstParameter(), last = adaptor.LastParameter();
      const location = position.Location(), direction = position.Direction();
      const centre = [location.X(), location.Y(), location.Z()];
      const axis = [direction.X(), direction.Y(), direction.Z()];
      const from = tuple(adaptor.Value(first));
      const p = new oc.gp_Pnt(...centre), z = new oc.gp_Dir(...axis), x = new oc.gp_Dir(...unit(sub(from, centre)));
      const axes = new oc.gp_Ax2(p, z, x);
      const maker = new oc.BRepPrimAPI_MakeTorus(axes, circle.Radius(), t, last - first);
      try { return cast(maker.Shape()); } finally { maker.delete(); axes.delete(); p.delete(); z.delete(); x.delete(); location.delete(); direction.delete(); }
    } finally { position.delete(); circle.delete(); adaptor.delete(); }
  }
  throw unsupported(`the inside corner at ${where(tuple(edge.pointAt(0.5)))} is neither straight nor circular`);
}

// Sharp: the region between two flat faces meeting at a straight concave edge and their offsets by t.
export function kite(corner, faces, t) {
  if (corner.edge.geomType !== 'LINE' || corner.faces.some((index) => faces[index].geomType !== 'PLANE')) {
    throw unsupported(`a Sharp inside corner at ${where(tuple(corner.edge.pointAt(0.5)))} lies between curved faces`);
  }
  const [n1, n2] = corner.n;
  const start = tuple(corner.edge.startPoint), end = tuple(corner.edge.endPoint);
  const c = dot(n1, n2), k = 1 - c * c;
  const a = add(scale(n1, -t / k), scale(n2, t * c / k));
  const b = add(scale(n2, -t / k), scale(n1, t * c / k));
  const section = makePolygon([start, add(start, a), add(start, add(a, b)), add(start, b)]);
  try { return prism(section.wrapped, sub(end, start)); } finally { section.delete(); }
}

function sphere(point, t) {
  const oc = getOC();
  const p = new oc.gp_Pnt(...point);
  const maker = new oc.BRepPrimAPI_MakeSphere(p, t);
  try { return cast(maker.Shape()); } finally { maker.delete(); p.delete(); }
}

export function fuseMany(pieces) {
  if (pieces.length === 1) return pieces[0].clone();
  const oc = getOC();
  const fuse = new oc.BRepAlgoAPI_Fuse();
  const args = new oc.NCollection_List_TopoDS_Shape(), tools = new oc.NCollection_List_TopoDS_Shape();
  const range = new oc.Message_ProgressRange();
  try {
    args.Append(pieces[0].wrapped);
    pieces.slice(1).forEach((piece) => tools.Append(piece.wrapped));
    fuse.SetArguments(args);
    fuse.SetTools(tools);
    fuse.Build(range);
    if (!fuse.IsDone() || fuse.HasErrors()) throw new Error('OCCT could not unite the wall pieces.');
    return cast(fuse.Shape());
  } finally { range.delete(); fuse.delete(); args.delete(); tools.delete(); }
}

// The concave corner kites of `shape` between kept faces (Sharp Inside over a Rounded offset). Throws `unsupported`
// when a corner is not straight between flat faces.
export function cornerKites(shape, faces, keptIndices, t) {
  const corners = insideCorners(faces, keptIndices);
  try { return corners.map((corner) => kite(corner, faces, t)); } finally { free(corners.map((corner) => corner.edge)); }
}

// The inside walls of `body` (exact; see the header) measured from the kept faces of `stock` (`stock` is `body` itself or
// `body` with blends smaller than t deleted; `keptIndices` index `stock.faces`). Returns the wall solid(s) uncut by
// nothing else: the caller unites/validates. Throws an Error with `unsupported` when a face or corner is out of reach.
export function insideWalls(body, stock, keptIndices, t, kind) {
  const faces = stock.faces;
  const pieces = [];
  let corners = [];
  try {
    for (const index of keptIndices) pieces.push(slab(faces[index], t));
    corners = insideCorners(faces, keptIndices);
    const ends = [];
    for (const corner of corners) {
      if (kind === 'sharp') pieces.push(kite(corner, faces, t));
      else {
        pieces.push(pipe(corner.edge, t));
        ends.push(tuple(corner.edge.startPoint), tuple(corner.edge.endPoint));
      }
    }
    const balls = [];
    for (const point of ends) if (!balls.some((other) => Math.hypot(...sub(point, other)) < 1e-7)) balls.push(point);
    for (const point of balls) pieces.push(sphere(point, t));
    const skin = fuseMany(pieces);
    try { return body.intersect(skin, { simplify: false }); } finally { skin.delete(); }
  } finally { free(pieces); free(corners.map((corner) => corner.edge)); free(faces); }
}
