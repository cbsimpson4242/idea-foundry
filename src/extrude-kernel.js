// The exact OCCT solids of an Extrude with Fusion's options (see extrude-options.js), shared by sketch-profile Extrude, face
// Extrude and the Features mode of Solid Pattern. Given the planar start faces (a sketch profile, or a body's flat face) it
// returns one exact tool solid per face; what the tool then does (New Body / Join / Cut / Intersect) is decided by the caller.
//
// Every option is built from exact B-rep operations, never meshes:
//   Distance          the start face swept along the profile normal (BRepPrimAPI_MakePrism)
//   Taper             BRepOffsetAPI_DraftAngle on every side face of that prism, about the start plane (planes become planes,
//                     cylinders cones). A taper that makes the side faces meet before the end is refused.
//   Offset start      the start face translated along the normal
//   From Object       a parallel plane is an offset; a plane at an angle projects the profile onto it along the normal
//                     (the exact section of the profile's column with that plane) and sweeps from there
//   To Object         a parallel plane or flat face is a distance; one at an angle trims a long column with the exact half-space
//                     on the profile's side; a curved face splits the column (BRepAlgoAPI_Splitter) and a body cuts it, and the
//                     piece that touches the start is kept. An object that does not cover the whole profile is refused.
//   All               the exact extreme point of every body along the direction (BRepExtrema distance to a far plane) gives the
//                     distance; no body beyond the start is refused
//   Two Sides / Symmetric  one solid per side from the same start face, fused
//   Thin              the start face is replaced by a wall along its boundary before any of the above: each loop of a closed
//                     profile is offset in its plane (BRepOffsetAPI_MakeOffset, sharp corners) outward and inward by the wall's
//                     share on each side and the band between is kept (planar Booleans); an open chain of sketch lines and arcs
//                     is offset to each side exactly (thin-chain.js: parallel lines, concentric arcs, corners met at their exact
//                     intersection) and closed by straight caps through its ends. Only lines, arcs and circles are offset, so
//                     every offset edge is again an exact line or arc; anything else is refused.
import { Vector, assembleWire, basicFaceExtrusion, cast, getOC, makeLine, makeThreePointArc, measureVolume } from 'replicad';
import { endOf as chainEnd, midOf as chainMid, outlineArea, startOf as chainStart, wallOutline } from './thin-chain.js';
import { PRIMITIVES } from './primitives.js';
import { frameOf, planeFromNormal, planePoint, samePlane } from './frames.js';
import { extrusionSides, isPlainExtrude, startHeight } from './extrude-options.js';

const EMPTY = 1e-7;
const TOUCH = 1e-6;
const PARALLEL = 1e-9;
const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a, s) => a.map((value) => value * s);
const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 1e-5 * Math.max(1, Math.abs(x), Math.abs(b[i])));
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete(); } };
const centreOf = (face) => tuple(face.center);
const normalOf = (face) => tuple(face.normalAt());
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const cornersOf = ([min, max]) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => [i ? max[0] : min[0], j ? max[1] : min[1], k ? max[2] : min[2]])));
const sweep = (face, direction, length) => basicFaceExtrusion(face, new Vector(scale(direction, length)));
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
// Levels of a shape's bounding-box corners along a unit direction (a superset of the shape's own extent).
const levels = (shape, direction) => cornersOf(boundsOf(shape)).map((corner) => dot(corner, direction));

export function valid(shape) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { return checker.IsValid(); } finally { checker.delete(); }
}
export function distance(a, b) {
  const tool = new (getOC()).BRepExtrema_DistShapeShape();
  try {
    tool.LoadS1(a.wrapped);
    tool.LoadS2(b.wrapped);
    if (!tool.Perform() || tool.NbSolution() < 1) throw new Error('OCCT could not measure a distance');
    return tool.InnerSolution() ? 0 : tool.Value();
  } finally { tool.delete(); }
}
// A square planar face of half-size `reach` on the plane through `point` with unit `normal`, centred near `centre`.
export function planeFace(point, normal, centre, reach) {
  const oc = getOC();
  const foot = centre.map((value, axis) => value + normal[axis] * dot(normal, point.map((p, i) => p - centre[i])));
  const origin = new oc.gp_Pnt(...foot), direction = new oc.gp_Dir(...normal), plane = new oc.gp_Pln(origin, direction);
  const builder = new oc.BRepBuilderAPI_MakeFace(plane, -reach, reach, -reach, reach);
  try {
    if (!builder.IsDone()) throw new Error('the plane could not be built');
    return cast(builder.Shape());
  } finally { builder.delete(); plane.delete(); direction.delete(); origin.delete(); }
}
function oneSolid(shape, fail, what) {
  const solids = shape.solids;
  shape.delete();
  const real = solids.filter((solid) => measureVolume(solid) > EMPTY);
  free(solids.filter((solid) => !real.includes(solid)));
  if (real.length !== 1) { free(real); throw fail(what); }
  return real[0];
}

// ---- Object references ---------------------------------------------------------------------
// The exact face a face reference names, in the bodies at this point of history. Primitive-owned flat faces follow upstream
// dimensions and placement; everything else uses the guarded index and centre (as Split and Shell do), never a nearest guess.
export function objectFace(object, bodies, history, fail) {
  const body = bodies.find((item) => item.id === object.body);
  if (!body || !body.shape) throw fail(`Body ${object.body} no longer exists.`);
  const faces = body.shape.faces;
  let index = -1;
  if (object.source && !body.moved) {
    const owner = history.find((item) => item.id === object.source.feature);
    const plane = owner && PRIMITIVES[owner.type]?.faces(owner).find((item) => item.normal === object.source.normal)?.plane;
    if (plane) {
      const matches = faces.flatMap((face, at) => face.geomType === 'PLANE' && samePlane(planeFromNormal(normalOf(face), centreOf(face)), plane, 1e-5) ? [at] : []);
      if (matches.length === 1) index = matches[0];
    }
  }
  if (index < 0) {
    const face = faces[object.index];
    if (!face || !close(centreOf(face), object.center)) { free(faces); throw fail('The picked face no longer exists. Select the object again.'); }
    index = object.index;
  }
  const face = faces[index];
  free(faces.filter((_, at) => at !== index));
  return face;
}
// { plane: { origin, normal } } for planes and flat faces; { shape, owned } for curved faces and bodies.
export function resolveObject(object, bodies, history, fail) {
  if (object.kind === 'plane') {
    if (!object.plane) throw fail('The object plane could not be resolved.');
    const { origin, normal } = frameOf(object.plane);
    return { plane: { origin, normal } };
  }
  if (object.kind === 'body') {
    const body = bodies.find((item) => item.id === object.body);
    if (!body || !body.shape) throw fail(`Body ${object.body} no longer exists.`);
    return { shape: body.shape, owned: false, body: true };
  }
  const face = objectFace(object, bodies, history, fail);
  if (face.geomType === 'PLANE') {
    try { return { plane: { origin: centreOf(face), normal: normalOf(face) } }; } finally { face.delete(); }
  }
  return { shape: face, owned: true, body: false };
}

// ---- Taper ---------------------------------------------------------------------------------
// Drafts every side face of a prism swept from a start face along `direction`, about the start plane. Fusion's convention:
// positive widens the section along the extrusion. OCCT's angle removes matter on the `direction` side when positive.
function taper(prism, start, direction, degrees, fail) {
  const oc = getOC();
  const faces = prism.faces;
  const objects = [];
  const keep = (item) => { objects.push(item); return item; };
  let drafter = null;
  try {
    const sides = faces.filter((face) => face.geomType !== 'PLANE' || Math.abs(Math.abs(dot(normalOf(face), direction)) - 1) > 1e-9);
    if (!sides.length) throw fail('The profile has no side faces to taper.');
    // replicad names a cylinder 'CYLINDRE'. Sketch profiles only make planes and cylinders; a face extrude may meet anything.
    const unsupported = sides.find((face) => !['PLANE', 'CYLINDRE', 'CONE'].includes(face.geomType));
    if (unsupported) throw fail(`A taper can only be applied to flat and circular sides (this side is a ${unsupported.geomType.toLowerCase().replace(/_/g, ' ')}).`);
    drafter = new oc.BRepOffsetAPI_DraftAngle(prism.wrapped);
    const dir = keep(new oc.gp_Dir(...direction));
    const point = keep(new oc.gp_Pnt(...start));
    const neutral = keep(new oc.gp_Pln(point, dir));
    const angle = -degrees * Math.PI / 180;
    for (const face of sides) {
      const done = drafter.ModifiedFaces();
      let already = false;
      try { while (done.Size() > 0) { if (done.First().IsSame(face.wrapped)) already = true; done.RemoveFirst(); } } finally { done.delete(); }
      if (already) continue;
      drafter.Add(face.wrapped, dir, angle, neutral, true);
      if (!drafter.AddDone()) throw fail('OCCT cannot taper this profile at this angle (a side face could not be drafted).');
    }
    const range = keep(new oc.Message_ProgressRange());
    drafter.Build(range);
    if (!drafter.IsDone()) throw fail('OCCT cannot taper this profile at this angle.');
    const shape = cast(drafter.Shape());
    const solid = oneSolid(shape, fail, 'The taper makes the side faces meet before the end of the extrusion.');
    const before = measureVolume(prism), after = measureVolume(solid);
    const grows = degrees > 0;
    if (!valid(solid) || !(after > EMPTY) || (grows ? after <= before : after >= before)) {
      solid.delete();
      throw fail('The taper makes the side faces meet (self-intersect) before the end of the extrusion: reduce the angle or the distance.');
    }
    return solid;
  } finally { free(faces); free(objects); drafter?.delete(); }
}
const sweepTapered = (face, start, direction, length, degrees, fail) => {
  const prism = sweep(face, direction, length);
  if (!degrees) return prism;
  try { return taper(prism, start, direction, degrees, fail); } finally { prism.delete(); }
};

// ---- Sides ---------------------------------------------------------------------------------
// The level (along a unit direction) of the farthest point of any body: exact, from the distance to a plane beyond them all.
function farthest(bodies, direction) {
  let best = -Infinity;
  for (const body of bodies) {
    if (!body.shape) continue;
    const [min, max] = boundsOf(body.shape);
    const reach = Math.hypot(...max.map((value, axis) => value - min[axis])) + 1;
    const centre = min.map((value, axis) => (value + max[axis]) / 2);
    const far = Math.max(...cornersOf([min, max]).map((corner) => dot(corner, direction))) + 10;
    const plane = planeFace(centre.map((value, axis) => value + direction[axis] * (far - dot(centre, direction))), direction, centre, reach);
    try { best = Math.max(best, far - distance(body.shape, plane)); } finally { plane.delete(); }
  }
  return best;
}
// Keeps the part of a long column (swept `length` from the start face) that lies on the start's side of a plane.
function trimByPlane(column, start, plane, centre, reach) {
  const toward = dot(plane.normal, start.centre) - dot(plane.normal, plane.origin) > 0 ? 1 : -1;
  const face = planeFace(plane.origin, plane.normal, centre, reach);
  try {
    const slab = sweep(face, scale(plane.normal, toward), 2 * reach);
    try { return column.intersect(slab); } finally { slab.delete(); }
  } finally { face.delete(); }
}
// The column cut by a body, or split by a curved face; the pieces that touch the start face, provided none reaches the far end.
function trimByShape(column, startFace, farFace, object, fail, side) {
  let pieces;
  if (object.body) pieces = column.cut(object.shape).solids;
  else {
    const oc = getOC();
    const splitter = new oc.BRepAlgoAPI_Splitter(), parts = new oc.NCollection_List_TopoDS_Shape(), tools = new oc.NCollection_List_TopoDS_Shape(), range = new oc.Message_ProgressRange();
    let result;
    try {
      parts.Append(column.wrapped); tools.Append(object.shape.wrapped);
      splitter.SetArguments(parts); splitter.SetTools(tools); splitter.Build(range);
      if (!splitter.IsDone() || splitter.HasErrors()) throw fail('OCCT could not intersect the extrusion with the object face.');
      result = cast(splitter.Shape());
      pieces = result.solids;
    } finally { result?.delete(); range.delete(); tools.delete(); parts.delete(); splitter.delete(); }
  }
  const adjacent = pieces.filter((piece) => measureVolume(piece) > EMPTY && distance(piece, startFace) <= TOUCH);
  free(pieces.filter((piece) => !adjacent.includes(piece)));
  if (!adjacent.length) throw fail(`${side} starts inside the object: choose an object beyond the profile.`);
  if (adjacent.some((piece) => distance(piece, farFace) <= TOUCH)) {
    free(adjacent);
    throw fail(`The object does not cover the whole profile in the extrusion direction of ${side.toLowerCase()}, so the extrusion cannot end on it.`);
  }
  let merged = adjacent[0];
  for (const piece of adjacent.slice(1)) { const next = merged.fuse(piece); merged.delete(); piece.delete(); merged = next; }
  return merged;
}

// One side's solid, or throws. `start` = { face, plane: { origin, normal }, parallel, centre }; `normal` the profile normal.
function buildSide(side, start, normal, ctx) {
  const { fail } = ctx;
  const label = side.side === 2 ? 'Side 2' : 'Side 1';
  const at = start.plane.origin;
  // Levels of the start face along the profile normal (exact for a parallel start; a bounding superset when tilted).
  const startLevels = levels(start.face, normal);
  const startLow = Math.min(...startLevels), startHigh = Math.max(...startLevels);
  const startLevel = dot(at, normal);
  const [bmin, bmax] = boundsOf(start.face);
  const size = Math.hypot(...bmax.map((value, axis) => value - bmin[axis]));

  // Ends on a plane perpendicular to nothing in particular: distance when parallel to the start, a trimmed column otherwise.
  const toPlane = (plane, sign, auto) => {
    const facing = dot(plane.normal, normal);
    if (Math.abs(facing) <= PARALLEL) throw fail(`The object plane runs along the extrusion direction, so ${label.toLowerCase()} can never reach it.`);
    // Signed distance along the profile normal from each start point to the plane.
    const along = (point) => (dot(plane.normal, plane.origin) - dot(plane.normal, point)) / facing;
    if (start.parallel && Math.abs(Math.abs(facing) - 1) <= PARALLEL) {
      const height = along(at);
      if (Math.abs(height) <= TOUCH) throw fail('The object lies in the start plane: there is nothing to extrude.');
      const direction = auto ? Math.sign(height) : sign;
      if (Math.sign(height) !== direction) throw fail(`${label} cannot reach the object: it lies on the other side of the start.`);
      return sweepTapered(start.face, at, scale(normal, direction), Math.abs(height), side.taper, fail);
    }
    const crossing = planeFace(plane.origin, plane.normal, start.centre, size + 1);
    try { if (distance(start.face, crossing) <= TOUCH) throw fail('The object crosses the profile: the extrusion cannot end on it.'); } finally { crossing.delete(); }
    const height = along(start.centre);
    const direction = auto ? Math.sign(height) : sign;
    if (Math.sign(height) !== direction) throw fail(`${label} cannot reach the object: it lies on the other side of the start.`);
    const reachAlong = Math.max(...cornersOf([bmin, bmax]).map((corner) => Math.abs(along(corner)))) + 1;
    const column = sweepTapered(start.face, at, scale(normal, direction), reachAlong, side.taper, fail);
    try {
      const spread = reachAlong * Math.tan(Math.abs(side.taper) * Math.PI / 180);
      return oneSolid(trimByPlane(column, start, plane, start.centre, size + reachAlong + spread + 10), fail, `${label} could not be trimmed by the object plane.`);
    } finally { column.delete(); }
  };

  if (side.extent.type === 'distance') {
    if (!(side.length > 0)) throw fail(`${label} needs a positive distance.`);
    return sweepTapered(start.face, at, scale(normal, side.sign), side.length, side.taper, fail);
  }
  if (side.extent.type === 'all') {
    const direction = scale(normal, side.sign);
    const top = farthest(ctx.bodies, direction);
    const level = side.sign > 0 ? startHigh : -startLow;
    if (!Number.isFinite(top) || top - (start.parallel ? side.sign * startLevel : level) <= TOUCH) throw fail(`All finds no body beyond the profile in the direction of ${label.toLowerCase()}.`);
    const plane = { origin: scale(direction, top), normal: direction };
    return toPlane(plane, side.sign, false);
  }
  const object = resolveObject(side.extent.object, ctx.bodies, ctx.history, fail);
  try {
    if (object.plane) return toPlane(object.plane, side.sign, side.sign === null);
    const signs = side.sign === null ? [side.prefer, -side.prefer] : [side.sign];
    let first = null;
    for (const sign of signs) {
      const direction = scale(normal, sign);
      const reach = Math.max(...levels(object.shape, direction)) - Math.min(...levels(start.face, direction));
      if (!(reach > TOUCH)) { first ??= fail(`${label} cannot reach the object: it lies on the other side of the start.`); continue; }
      const length = reach + 1;
      const column = sweepTapered(start.face, at, direction, length, side.taper, fail);
      // The plane of the column's far cap (a tapered cap is not the translated start face).
      const far = planeFace(at.map((value, axis) => value + direction[axis] * length), direction, start.centre, size + length * (1 + Math.tan(Math.abs(side.taper) * Math.PI / 180)) + 10);
      try {
        return trimByShape(column, start.face, far, object, fail, label);
      } catch (error) {
        first ??= error;
      } finally { column.delete(); far.delete(); }
    }
    throw first;
  } finally { if (object.owned) object.shape.delete(); }
}

// The start face of one profile face (moved by an offset, or projected onto a From Object plane), or throws.
function startOf(face, feature, profilePlane, ctx) {
  const { fail } = ctx;
  const { normal } = frameOf(profilePlane);
  let startPlane = null;
  if (feature.start?.type === 'object') {
    const object = resolveObject(feature.start.object, ctx.bodies, ctx.history, fail);
    if (!object.plane) { if (object.owned) object.shape.delete(); throw fail('From Object needs a plane or a flat face.'); }
    startPlane = planeFromNormal(object.plane.normal, object.plane.origin);
  }
  const height = startHeight(feature, profilePlane, startPlane);
  const centre = centreOf(face);
  if (height?.height !== undefined) {
    const moved = height.height ? face.translate(...scale(normal, height.height)) : face.clone();
    const origin = centre.map((value, axis) => value + normal[axis] * height.height);
    return { face: moved, plane: { origin, normal }, parallel: true, centre: origin };
  }
  // A start plane at an angle: the exact section of the profile's column with it.
  const plane = frameOf(height.tilted);
  const facing = dot(plane.normal, normal);
  if (Math.abs(facing) <= PARALLEL) throw fail('The start plane runs along the extrusion direction: choose a plane or face that crosses it.');
  if ([feature.taper, feature.side2?.taper].some((value) => value)) throw fail('A taper needs a start plane parallel to the profile: remove the taper or start from a parallel plane.');
  const along = (point) => (dot(plane.normal, plane.origin) - dot(plane.normal, point)) / facing;
  const [bmin, bmax] = boundsOf(face);
  const reach = Math.max(...cornersOf([bmin, bmax]).map((corner) => Math.abs(along(corner)))) + Math.hypot(...bmax.map((v, i) => v - bmin[i])) + 1;
  const back = face.translate(...scale(normal, -reach));
  const column = sweep(back, normal, 2 * reach);
  back.delete();
  const big = planeFace(plane.origin, plane.normal, centre, 3 * reach);
  let section;
  try { section = column.intersect(big); } finally { column.delete(); big.delete(); }
  const faces = section.faces;
  section.delete();
  if (faces.length !== 1) { free(faces); throw fail('The profile could not be projected onto the start object.'); }
  const origin = centre.map((value, axis) => value + normal[axis] * along(centre));
  return { face: faces[0], plane: { origin, normal }, parallel: false, centre: origin };
}

// ---- Thin Extrude --------------------------------------------------------------------------
const EXACT_OFFSET = new Set(['LINE', 'CIRCLE']);
const EDGE_WORDS = { ELLIPSE: 'an ellipse', BSPLINE_CURVE: 'a spline', BEZIER_CURVE: 'a spline', OFFSET_CURVE: 'an offset curve' };
function exactEdgesOnly(shape, fail, what) {
  const edges = shape.edges;
  const odd = edges.find((edge) => !EXACT_OFFSET.has(edge.geomType))?.geomType;
  free(edges);
  if (odd) throw fail(`Thin Extrude offsets lines, arcs and circles exactly; ${what} has ${EDGE_WORDS[odd] ?? `a ${odd.toLowerCase()}`} edge, whose offset this OpenCascade build cannot make exactly.`);
}
// The planar offset of a face (amount > 0 grows it) or of an open wire (to OCCT's side for amount > 0), with sharp corners: one
// wire, or null when the offset collapses or splits.
function planarOffset(shape, amount, open, fail) {
  const oc = getOC();
  const maker = new oc.BRepOffsetAPI_MakeOffset(shape.wrapped, oc.GeomAbs_JoinType.GeomAbs_Intersection, open);
  let result = null;
  try {
    try { maker.Perform(amount, 0); } catch { return null; }
    if (!maker.IsDone()) return null;
    result = cast(maker.Shape());
    const wires = result.wires;
    if (wires.length !== 1) { free(wires); return null; }
    try { exactEdgesOnly(wires[0], fail, 'the offset'); } catch (error) { wires[0].delete(); throw error; }
    return wires[0];
  } catch (error) { if (error instanceof Error && /Thin Extrude/.test(error.message)) throw error; return null; }
  finally { result?.delete(); maker.delete(); }
}
function planarFace(wire) {
  const builder = new (getOC()).BRepBuilderAPI_MakeFace(wire.wrapped, true);
  try { return builder.IsDone() ? cast(builder.Face()) : null; } finally { builder.delete(); }
}
// A planar Boolean of two faces in the same plane (replicad only offers Booleans on solids).
function planar(a, b, operation) {
  const oc = getOC(), range = new oc.Message_ProgressRange();
  const op = operation === 'cut' ? new oc.BRepAlgoAPI_Cut(a.wrapped, b.wrapped, range) : new oc.BRepAlgoAPI_Fuse(a.wrapped, b.wrapped, range);
  try {
    if (!op.IsDone()) throw new Error('OCCT could not combine the wall faces.');
    return cast(op.Shape());
  } finally { op.delete(); range.delete(); }
}
const area = (face) => { const oc = getOC(), props = new oc.GProp_GProps(); try { oc.BRepGProp.SurfaceProperties(face.wrapped, props, false, false); return props.Mass(); } finally { props.delete(); } };
const shares = (thin) => { const t = thin.thickness, inside = thin.location === 'side1' ? t : thin.location === 'center' ? t / 2 : 0; return { inside, outside: t - inside }; };
// The wall faces of a closed profile face: along every loop, `inside` mm into the profile and `outside` mm out of it.
export function thinWalls(face, thin, fail) {
  exactEdgesOnly(face, fail, 'this profile');
  const { inside, outside } = shares(thin);
  const loops = [face.clone().outerWire(), ...face.clone().innerWires()];
  const owned = [...loops];
  try {
    let wall = null;
    loops.forEach((loop, index) => {
      const filled = planarFace(loop);
      if (!filled) throw fail('A profile loop could not be made into a face.');
      owned.push(filled);
      // The profile lies inside its outer loop and outside each hole: the wall's inside share grows a hole and shrinks the outer.
      const [grow, shrink] = index === 0 ? [outside, inside] : [inside, outside];
      const offsetFace = (amount, word) => {
        if (!amount) return filled.clone();
        const wire = planarOffset(filled, amount, false, fail);
        const made = wire && planarFace(wire);
        wire?.delete();
        if (!made || !(area(made) > EMPTY)) { made?.delete(); throw fail(word); }
        return made;
      };
      const big = offsetFace(grow, 'The wall cannot be offset out of this profile loop.');
      owned.push(big);
      const small = offsetFace(-shrink, 'The wall is thicker than the profile is wide: reduce the wall thickness or choose another wall location.');
      owned.push(small);
      const band = planar(big, small, 'cut');
      if (!wall) wall = band;
      else { const next = planar(wall, band, 'fuse'); wall.delete(); band.delete(); wall = next; }
    });
    const faces = wall.faces;
    wall.delete();
    const real = faces.filter((item) => area(item) > EMPTY);
    free(faces.filter((item) => !real.includes(item)));
    if (!real.length) throw fail('The wall has no area.');
    return real;
  } finally { free(owned); }
}
// The wall face of an open chain of sketch lines and arcs (thin-chain.js segments in the coordinates of `plane`): Side 1 is left of
// the chain's travel direction, Side 2 right, Center half each way; straight caps through the chain's two ends close it. The
// outline is made of exact lines and arcs, and the face must enclose exactly the outline's area (no self-overlap).
export function openThinWall(segments, plane, thin, fail) {
  const t = thin.thickness;
  const [a, b] = thin.location === 'side1' ? [0, t] : thin.location === 'side2' ? [-t, 0] : [-t / 2, t / 2];
  return outlineFace(wallOutline(segments, a, b, fail), plane, fail, 'The wall of this chain overlaps itself: reduce the wall thickness.');
}
// The planar face of a closed outline of thin-chain.js lines and arcs in the coordinates of `plane`; it must enclose exactly the
// outline's area (no self-overlap), or `overlap` is the refusal.
export function outlineFace(outline, plane, fail, overlap = 'The outline overlaps itself.') {
  const world = ([u, v]) => planePoint(plane, u, v, 0);
  const owned = [];
  try {
    for (const piece of outline) {
      owned.push(piece.kind === 'line' ? makeLine(world(piece.a), world(piece.b)) : makeThreePointArc(world(chainStart(piece)), world(chainMid(piece)), world(chainEnd(piece))));
    }
    const loop = assembleWire(owned.slice());
    owned.push(loop);
    const face = planarFace(loop);
    const expected = Math.abs(outlineArea(outline));
    if (!face || !valid(face) || Math.abs(area(face) - expected) > 1e-7 * Math.max(1, expected)) { face?.delete(); throw fail(overlap); }
    return face;
  } finally { free(owned); }
}

// One exact tool solid per start face. `faces` are owned by the caller; `profilePlane` is the concrete plane they lie in (its
// normal is the extrusion direction). `ctx` = { bodies, history, fail(message) -> Error }. With Thin, each face is replaced by its
// wall first; `walls` are start faces that are walls already (an open chain's), owned by the caller.
export function extrusionTools(feature, faces, profilePlane, ctx, walls = []) {
  const { normal } = frameOf(profilePlane);
  if (isPlainExtrude(feature)) return faces.map((face) => sweep(face, normal, feature.distance));
  const tools = [];
  const sources = [];
  try {
    for (const face of faces) sources.push(...(feature.thin ? thinWalls(face, feature.thin, ctx.fail) : [face.clone()]));
    for (const wall of walls) sources.push(wall.clone());
    for (const face of sources) {
      const start = startOf(face, feature, profilePlane, ctx);
      const solids = [];
      try {
        for (const side of extrusionSides(feature)) solids.push(buildSide(side, start, normal, ctx));
        let merged = solids.shift();
        while (solids.length) { const other = solids.shift(); const next = merged.fuse(other); merged.delete(); other.delete(); merged = next; }
        const solid = oneSolid(merged, ctx.fail, 'The two sides do not form one solid.');
        if (!valid(solid)) { solid.delete(); throw ctx.fail('OCCT produced an invalid solid for these options.'); }
        tools.push(solid);
      } finally { free(solids); start.face.delete(); }
    }
    return tools;
  } catch (error) { free(tools); throw error; }
  finally { free(sources); }
}
