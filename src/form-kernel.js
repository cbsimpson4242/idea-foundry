// The exact OCCT tool solids of Revolve, Sweep and Loft (see form-features.js for the recipes). One tool solid per profile for
// Revolve and Sweep, one for a Loft; what the tool then does (New Body / Join / Cut / Intersect) is decided by the caller,
// exactly as for a profile Extrude.
//
//   Revolve  BRepPrimAPI_MakeRevol of each planar profile face about an exact axis line (origin axis, sketch line, straight body
//            edge). A profile that crosses the axis, or an axis outside the profile plane, is refused. Two Sides and Symmetric
//            turn the face back first, then revolve the whole span once. To Object measures the exact angle at which the profile
//            lies in a plane (or flat face) through the axis.
//   Sweep    BRepOffsetAPI_MakePipeShell of the outer loop along the path wire, minus the swept holes. Perpendicular uses the
//            corrected Frenet trihedron (the profile turns with the path); Parallel a fixed trihedron (it keeps its orientation).
//            A partial distance trims the path exactly (lines and circular arcs are parametrised by arc length). Taper is a
//            linear homothetic law (Law_Linear) about the path.
//   Loft     BRepOffsetAPI_ThruSections through the outer wires (and points), with OCCT's compatibility pass that matches vertex
//            counts and the start of each wire. Closed adds the first wire again so the loft returns to it.
// Every result must be one valid closed solid of positive volume (BRepCheck_Analyzer), or the step is refused with a message:
// nothing is approximated by a mesh or replaced by something else.
import { assembleWire, cast, getOC, makeLine, makeThreePointArc, makeVertex, measureVolume } from 'replicad';
import { frameOf, planePoint } from './frames.js';
import { profilesOf } from './sketch-profiles.js';
import { createPatternReferenceResolver } from './pattern-references.js';
import { isParametricBodyReference } from './pattern.js';
import { distance, objectFace, planeFace, resolveObject, valid } from './extrude-kernel.js';
import { revolveSpan } from './form-features.js';

const EMPTY = 1e-7;
const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, s) => a.map((value) => value * s);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const length = Math.hypot(...a); return scale(a, 1 / length); };
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete?.(); } };
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const sizeOf = (shape) => { const [min, max] = boundsOf(shape); return Math.hypot(...sub(max, min)); };
// replicad's outerWire and innerWires consume the face they read, so they read a clone.
const outerOf = (face) => face.clone().outerWire();
const innersOf = (face) => face.clone().innerWires();
const cleanMessage = (error) => String(error instanceof Error ? error.message : error).replace(/^Pattern reference: /, '').replace(/^Pattern: /, '');

// One solid of positive volume from a builder's shape (owned), or throws `fail(what)`.
export function singleSolid(shape, fail, what) {
  const solids = shape.solids;
  shape.delete();
  const real = solids.filter((solid) => Math.abs(measureVolume(solid)) > EMPTY);
  free(solids.filter((solid) => !real.includes(solid)));
  if (real.length !== 1) { free(real); throw fail(what); }
  return real[0];
}
// A solid OCCT accepts: valid topology and geometry, closed, positive volume. Owns `solid` on failure.
export function checked(solid, fail, what) {
  const volume = measureVolume(solid);
  if (!valid(solid) || !(volume > EMPTY)) { solid.delete(); throw fail(what); }
  return solid;
}

// ---- Profiles -----------------------------------------------------------------------------
// The planar profile faces of a Revolve or Sweep and their plane { origin, normal }. Faces are owned by the caller.
function profileFaces(feature, ctx) {
  const { fail } = ctx;
  if (feature.face) {
    const face = objectFace(feature.face, ctx.bodies, ctx.history, fail);
    if (face.geomType !== 'PLANE') { face.delete(); throw fail('The profile must be a planar face.'); }
    const normal = tuple(face.normalAt()), origin = tuple(face.center);
    return { faces: [face], plane: { origin, normal } };
  }
  const sketch = ctx.history.find((item) => item.id === feature.sketch && item.type === 'sketch');
  if (!sketch?.plane) throw fail('The sketch of the profile no longer exists.');
  let profiles;
  try { profiles = profilesOf(sketch); } catch (error) { throw fail(error instanceof Error ? error.message : String(error)); }
  const chosen = feature.profiles.map((key) => {
    const profile = profiles.find((item) => item.key === key);
    if (!profile) throw fail(`The profile ${key} no longer exists in the sketch: select a profile again.`);
    return profile;
  });
  const faces = [];
  try { for (const profile of chosen) faces.push(ctx.profileFace(profile, sketch.plane)); } catch (error) { free(faces); throw error; }
  const { origin, normal } = frameOf(sketch.plane);
  return { faces, plane: { origin, normal } };
}
// The exact extreme levels of a shape along a unit direction: [min, max], from distances to planes beyond its bounding box.
export function extent(shape, direction) {
  const [min, max] = boundsOf(shape);
  const centre = scale(add(min, max), 0.5);
  const reach = Math.hypot(...sub(max, min)) + 1;
  const level = (dir) => {
    const far = dot(centre, dir) + reach;
    const plane = planeFace(add(centre, scale(dir, reach)), dir, centre, reach);
    try { return far - distance(shape, plane); } finally { plane.delete(); }
  };
  return [-level(scale(direction, -1)), level(direction)];
}

// ---- Revolve ------------------------------------------------------------------------------
function revolveAxis(feature, ctx, resolver) {
  const { fail } = ctx;
  if (feature.axis.sketch) {
    const sketch = ctx.history.find((item) => item.id === feature.axis.sketch && item.type === 'sketch');
    const entity = sketch?.entities.find((item) => item.id === feature.axis.entity);
    if (entity && entity.kind !== 'line') throw fail('The revolve axis must be a straight sketch line, not a curve.');
  }
  let axis;
  // Older references keep their straight-line rule; a parametric LineRef may also be a circular edge's or a face's axis.
  try { axis = resolver.axis(feature.axis, feature.axis.kind || isParametricBodyReference(feature.axis) ? 'axis' : 'direction'); } catch (error) { throw fail(`The revolve axis is not available: ${cleanMessage(error)}`); }
  return { point: axis.point, direction: unit(axis.direction) };
}
// The angle (degrees, in (0, 360]) by which turning `start` (a unit direction perpendicular to the axis) about `axis` first
// brings it into the plane with unit normal `normal`.
function angleToPlane(start, axisDirection, normal) {
  const across = cross(axisDirection, start);
  // dot(cos t * start + sin t * across, normal) = 0
  let angle = Math.atan2(-dot(start, normal), dot(across, normal)) * 180 / Math.PI;
  angle = ((angle % 180) + 180) % 180;
  return angle <= 1e-7 ? 180 : angle;
}
function revolveFace(face, axis, start, sweep) {
  const oc = getOC();
  let turned = null;
  // replicad's rotate consumes the shape it turns.
  if (Math.abs(start) > 1e-12) turned = face.clone().rotate(start, axis.point, axis.direction);
  const direction = sweep < 0 ? scale(axis.direction, -1) : axis.direction;
  const point = new oc.gp_Pnt(...axis.point), dir = new oc.gp_Dir(...direction), ax = new oc.gp_Ax1(point, dir);
  const full = Math.abs(Math.abs(sweep) - 360) <= 1e-9;
  const builder = full ? new oc.BRepPrimAPI_MakeRevol((turned ?? face).wrapped, ax, false) : new oc.BRepPrimAPI_MakeRevol((turned ?? face).wrapped, ax, Math.abs(sweep) * Math.PI / 180, false);
  try {
    const range = new oc.Message_ProgressRange();
    try { builder.Build(range); } finally { range.delete(); }
    if (!builder.IsDone()) return null;
    return cast(builder.Shape());
  } finally { builder.delete(); ax.delete(); dir.delete(); point.delete(); turned?.delete(); }
}
function revolveTools(feature, ctx) {
  const { fail } = ctx;
  const resolver = createPatternReferenceResolver(ctx.history, ctx.bodies);
  const { faces, plane } = profileFaces(feature, ctx);
  const tools = [];
  let object = null;
  try {
    const axis = revolveAxis(feature, ctx, resolver);
    const normal = unit(plane.normal);
    const size = Math.max(1, ...faces.map(sizeOf));
    if (Math.abs(dot(normal, axis.direction)) > 1e-7) throw fail('The axis must lie in the plane of the profile: this axis runs at an angle to it.');
    if (Math.abs(dot(normal, sub(axis.point, plane.origin))) > 1e-6 * size) throw fail('The axis must lie in the plane of the profile: this axis is parallel to it but off the plane.');
    const side = unit(cross(normal, axis.direction));
    const tolerance = 1e-7 * size;
    let target = null;
    if (feature.extent?.type === 'object') {
      object = resolveObject(feature.extent.object, ctx.bodies, ctx.history, fail);
      // A plane (or flat face) through the axis: the exact angle at which the profile reaches it. Anything else (a plane off the
      // axis, a curved face, a body) is met by turning the profile until it touches: see revolveToShape.
      if (object.plane) {
        const n = unit(object.plane.normal);
        if (Math.abs(dot(n, axis.direction)) <= 1e-7 && Math.abs(dot(n, sub(axis.point, object.plane.origin))) <= 1e-6 * size) { target = n; object = null; }
      }
    }
    for (const face of faces) {
      const [low, high] = extent(face, side).map((level) => level - dot(axis.point, side));
      if (low < -tolerance && high > tolerance) throw fail('The profile crosses the axis: a revolve needs each profile entirely on one side of its axis.');
      if (Math.abs(high - low) <= tolerance) throw fail('The profile lies on the axis and has no width to revolve.');
      if (object) { tools.push(revolveToShape(face, axis, Math.sign(feature.angle) || 1, object, size, fail)); continue; }
      let span = revolveSpan(feature);
      if (!span) {
        const sign = Math.sign(feature.angle) || 1;
        const start = scale(side, high > tolerance ? 1 : -1);
        const angle = angleToPlane(start, scale(axis.direction, sign), target);
        span = [0, sign * angle];
      }
      const shape = revolveFace(face, axis, span[0], span[1]);
      if (!shape) throw fail('OCCT could not revolve this profile.');
      const solid = singleSolid(shape, fail, 'The revolve does not form one solid.');
      tools.push(checked(solid, fail, 'OCCT reports the revolved solid as invalid.'));
    }
    return tools;
  } catch (error) { free(tools); throw error; }
  finally { free(faces); resolver.dispose(); if (object?.owned) object.shape.delete(); }
}
// To Object with a plane off the axis, a curved face or a body: the profile turns (`sign` about the axis direction) until it
// meets the object. Each half turn is an exact revolve; a half that the object splits (a face or plane, BRepAlgoAPI_Splitter) or
// cuts (a body) keeps the pieces that touch its start, and the object must cut the whole profile there: a piece that still
// reaches the end of the half means the object covers only part of the profile, which is refused. A half the object misses is
// kept whole and the next half is tried; missing both is refused. Exact revolved surfaces and Booleans only.
function revolveToShape(face, axis, sign, object, size, fail) {
  const TOUCH = 1e-6 * Math.max(1, size);
  const kept = [];
  let tool = null;
  const planeTool = object.plane ? planeFace(object.plane.origin, unit(object.plane.normal), axis.point, 4 * (size + Math.hypot(...sub(tuple(face.center), axis.point))) + 10) : null;
  try {
    for (const half of [0, 1]) {
      const column = revolveFace(face, axis, sign * 180 * half, sign * 180);
      if (!column) throw fail('OCCT could not revolve this profile.');
      const startFace = half ? face.clone().rotate(sign * 180, axis.point, axis.direction) : face.clone();
      const endFace = half ? face.clone() : face.clone().rotate(sign * 180, axis.point, axis.direction);
      try {
        const solid = singleSolid(column, fail, 'The revolve does not form one solid.');
        let pieces;
        if (object.body) { const rest = solid.cut(object.shape); pieces = rest.solids; rest.delete(); }
        else pieces = splitBy(solid, planeTool ?? object.shape, fail);
        const whole = pieces.length === 1 && Math.abs(measureVolume(pieces[0]) - measureVolume(solid)) <= 1e-9 * Math.max(1, measureVolume(solid));
        solid.delete();
        if (half === 0 && !object.body && distance(startFace, planeTool ?? object.shape) <= TOUCH) { free(pieces); throw fail('The object touches or crosses the profile where it starts: the revolve cannot end on it.'); }
        if (whole) { kept.push(pieces[0]); continue; } // the object is not met in this half
        const adjacent = pieces.filter((piece) => measureVolume(piece) > 1e-9 && distance(piece, startFace) <= TOUCH);
        free(pieces.filter((piece) => !adjacent.includes(piece)));
        if (!adjacent.length) throw fail('The profile starts inside the object: choose an object the profile turns towards.');
        if (adjacent.some((piece) => distance(piece, endFace) <= TOUCH)) { free(adjacent); throw fail('The object does not cover the whole profile as it turns, so the revolve cannot end on it.'); }
        kept.push(...adjacent);
        tool = kept.shift();
        while (kept.length) { const other = kept.shift(); const next = tool.fuse(other); tool.delete(); other.delete(); tool = next; }
        const result = singleSolid(tool, fail, 'The revolve to the object does not form one solid.');
        tool = null;
        return checked(result, fail, 'OCCT reports the revolved solid as invalid.');
      } finally { startFace.delete(); endFace.delete(); }
    }
    throw fail('The profile never meets the object as it turns: choose an object in its way, or flip the direction.');
  } finally { free(kept); tool?.delete(); planeTool?.delete(); }
}
// The solids of `solid` split by a face or plane (BRepAlgoAPI_Splitter). `solid` stays owned by the caller.
function splitBy(solid, tool, fail) {
  const oc = getOC();
  const splitter = new oc.BRepAlgoAPI_Splitter(), parts = new oc.NCollection_List_TopoDS_Shape(), tools = new oc.NCollection_List_TopoDS_Shape(), range = new oc.Message_ProgressRange();
  let result = null;
  try {
    parts.Append(solid.wrapped); tools.Append(tool.wrapped);
    splitter.SetArguments(parts); splitter.SetTools(tools); splitter.Build(range);
    if (!splitter.IsDone() || splitter.HasErrors()) throw fail('OCCT could not intersect the revolve with the object.');
    result = cast(splitter.Shape());
    return result.solids;
  } finally { result?.delete(); range.delete(); tools.delete(); parts.delete(); splitter.delete(); }
}

// ---- Sweep path ---------------------------------------------------------------------------
// The ordered path edges, each { edge, reversed, length }, connected end to start. The first edge may be turned round when the
// second meets its start. Edges are owned by the resolver.
export function pathChain(feature, ctx, resolver) {
  const { fail } = ctx;
  const segments = feature.path.map((reference, index) => {
    let edge;
    try { edge = resolver.edge(reference); } catch (error) { throw fail(`Path curve ${index + 1} is not available: ${cleanMessage(error)}`); }
    const length = edge.length;
    if (!(length > 1e-7)) throw fail(`Path curve ${index + 1} has no length.`);
    return { edge, reversed: false, length, start: tuple(edge.startPoint), end: tuple(edge.endPoint) };
  });
  const scaleOf = Math.max(1, ...segments.map((segment) => segment.length));
  const near = (a, b) => Math.hypot(...sub(a, b)) <= 1e-6 * scaleOf;
  const first = (segment) => (segment.reversed ? segment.end : segment.start);
  const last = (segment) => (segment.reversed ? segment.start : segment.end);
  for (let i = 1; i < segments.length; i++) {
    const previous = segments[i - 1], segment = segments[i];
    if (i === 1 && !near(last(previous), segment.start) && !near(last(previous), segment.end) && (near(first(previous), segment.start) || near(first(previous), segment.end))) previous.reversed = true;
    if (near(last(previous), segment.start)) continue;
    if (near(last(previous), segment.end)) { segment.reversed = true; continue; }
    throw fail(`The path is not connected: curve ${i + 1} does not start where curve ${i} ends. Select connected curves in order.`);
  }
  return segments;
}
// The edge (owned by the caller) covering the first `fraction` of a segment along its travel direction.
function trimmedEdge(segment, fraction, fail) {
  const { edge, reversed } = segment;
  if (!['LINE', 'CIRCLE'].includes(edge.geomType)) throw fail('A partial distance can only end on a straight or circular path curve.');
  const at = (t) => tuple(edge.pointAt(reversed ? 1 - t : t));
  if (edge.geomType === 'LINE') return makeLine(at(0), at(fraction));
  return makeThreePointArc(at(0), at(fraction / 2), at(fraction));
}
// The path wire up to `distance` of its length, its total length and the unit tangent at its start. Owned by the caller.
export function pathWire(segments, distance, fail) {
  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  const goal = distance * total;
  const owned = [];
  const edges = [];
  try {
    let covered = 0;
    for (const segment of segments) {
      if (covered >= goal - 1e-9 * total) break;
      const remaining = goal - covered;
      if (remaining >= segment.length - 1e-9 * total) edges.push(segment.edge);
      else { const piece = trimmedEdge(segment, remaining / segment.length, fail); owned.push(piece); edges.push(piece); }
      covered += segment.length;
    }
    const wire = assembleWire(edges);
    const head = segments[0];
    const tangent = unit(scale(tuple(head.edge.tangentAt(head.reversed ? 1 : 0)), head.reversed ? -1 : 1));
    const start = head.reversed ? head.end : head.start;
    return { wire, length: Math.min(goal, total), tangent, start };
  } finally { free(owned); }
}

// ---- Sweep ----------------------------------------------------------------------------------
// One profile wire swept along the spine as a solid.
export function pipe(wire, spine, feature, plane, law, fail) {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  const objects = [];
  try {
    builder.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner);
    if (feature.orientation === 'parallel') {
      const point = new oc.gp_Pnt(...plane.origin), normal = new oc.gp_Dir(...plane.normal);
      const ax = new oc.gp_Ax2(point, normal);
      objects.push(point, normal, ax);
      builder.SetMode(ax);
    } else builder.SetMode(false);
    if (law) builder.SetLaw(wire.wrapped, law, false, false);
    else builder.Add(wire.wrapped, false, false);
    const range = new oc.Message_ProgressRange();
    objects.push(range);
    builder.Build(range);
    if (!builder.IsDone()) throw fail('OCCT could not sweep this profile along the path.');
    if (!builder.MakeSolid()) throw fail('The sweep does not close into a solid.');
    return singleSolid(cast(builder.Shape()), fail, 'The sweep does not form one solid.');
  } finally { builder.delete(); free(objects); }
}
function sweepTools(feature, ctx) {
  const { fail } = ctx;
  const oc = getOC();
  const resolver = createPatternReferenceResolver(ctx.history, ctx.bodies);
  const { faces, plane } = profileFaces(feature, ctx);
  const tools = [];
  let path = null;
  let law = null;
  try {
    const segments = pathChain(feature, ctx, resolver);
    path = pathWire(segments, feature.distance ?? 1, fail);
    const normal = unit(plane.normal);
    if (Math.abs(dot(path.tangent, normal)) < 1e-6) throw fail('The path starts along the profile plane: the profile would sweep no volume. Use a path that leaves the profile plane.');
    if (feature.taper) {
      // The farthest profile point from the path start moves outward (or inward) at the taper angle: scale 1 + L tan(a) / R.
      const reach = Math.max(...faces.map((face) => farthestFrom(face, path.start)));
      const end = 1 + path.length * Math.tan(feature.taper * Math.PI / 180) / reach;
      if (!(end > 1e-3)) throw fail('The taper shrinks the profile to nothing before the end of the path: reduce the angle.');
      const linear = new oc.Law_Linear();
      const parameters = spineRange(path.wire);
      linear.Set(parameters[0], 1, parameters[1], end);
      law = linear.Trim(parameters[0], parameters[1], 1e-9);
      linear.delete();
    }
    for (const face of faces) {
      const inner = innersOf(face);
      const outer = outerOf(face);
      let solid;
      try {
        solid = pipe(outer, path.wire, feature, plane, law, fail);
        for (const hole of inner) {
          const cutter = pipe(hole, path.wire, feature, plane, law, fail);
          try {
            const next = solid.cut(cutter);
            solid.delete();
            solid = singleSolid(next, fail, 'The swept holes split the sweep into pieces.');
          } finally { cutter.delete(); }
        }
      } catch (error) { solid?.delete(); throw error; }
      finally { outer.delete(); free(inner); }
      tools.push(checked(solid, fail, 'OCCT reports the swept solid as invalid (the profile may intersect itself along the path).'));
    }
    return tools;
  } catch (error) { free(tools); throw error; }
  finally { free(faces); path?.wire.delete(); law?.delete?.(); resolver.dispose(); }
}
// The largest distance from `point` to a face's boundary: exact for lines and circular arcs (the far point of the arc's circle
// when the arc contains it, else an end), sampled densely for any other curve.
function farthestFrom(face, point) {
  const oc = getOC();
  let best = 0;
  const consider = (p) => { best = Math.max(best, Math.hypot(...sub(p, point))); };
  for (const edge of face.edges) {
    try {
      consider(tuple(edge.startPoint)); consider(tuple(edge.endPoint));
      if (edge.geomType === 'LINE') continue;
      if (edge.geomType === 'CIRCLE') {
        const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
        const circle = adaptor.Circle(), axis = circle.Axis(), location = axis.Location(), direction = axis.Direction();
        try {
          const centre = [location.X(), location.Y(), location.Z()], normal = [direction.X(), direction.Y(), direction.Z()], radius = circle.Radius();
          const offset = sub(centre, point);
          const across = sub(offset, scale(normal, dot(offset, normal)));
          const length = Math.hypot(...across);
          if (length <= 1e-12 * Math.max(1, radius)) { consider(add(centre, scale(unit(cross(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), radius))); continue; }
          const far = add(centre, scale(across, radius / length));
          const vertex = makeVertex(far);
          try { if (distance(vertex, edge) <= 1e-7 * Math.max(1, radius)) consider(far); } finally { vertex.delete(); }
        } finally { direction.delete(); location.delete(); axis.delete(); circle.delete(); adaptor.delete(); }
        continue;
      }
      for (let i = 1; i < 256; i++) consider(tuple(edge.pointAt(i / 256)));
    } finally { edge.delete(); }
  }
  return best;
}
// The parameter range OCCT's pipe uses for a law along this spine: the sum of its edges' parameter ranges.
function spineRange(wire) {
  const oc = getOC();
  let total = 0;
  for (const edge of wire.edges) {
    const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
    try { total += adaptor.LastParameter() - adaptor.FirstParameter(); } finally { adaptor.delete(); edge.delete(); }
  }
  return [0, total];
}

// ---- Loft -----------------------------------------------------------------------------------
function loftSections(feature, ctx) {
  const { fail } = ctx;
  const shapes = [];
  try {
    feature.sections.forEach((section, index) => {
      const at = `Loft profile ${index + 1}`;
      if (section.face) {
        const face = objectFace(section.face, ctx.bodies, ctx.history, fail);
        try {
          if (face.geomType !== 'PLANE') throw fail(`${at} must be a planar face.`);
          shapes.push({ wire: outerOf(face), holes: innersOf(face) });
        } finally { face.delete(); }
        return;
      }
      const sketch = ctx.history.find((item) => item.id === section.sketch && item.type === 'sketch');
      if (!sketch?.plane) throw fail(`The sketch of ${at.toLowerCase()} no longer exists.`);
      if (section.point !== undefined) {
        const point = sketch.points.find((item) => item.id === section.point);
        if (!point) throw fail(`The sketch point of ${at.toLowerCase()} no longer exists.`);
        shapes.push({ vertex: makeVertex(planePoint(sketch.plane, point.u, point.v, 0)) });
        return;
      }
      let profiles;
      try { profiles = profilesOf(sketch); } catch (error) { throw fail(`${at}: ${error instanceof Error ? error.message : error}`); }
      const profile = profiles.find((item) => item.key === section.profile);
      if (!profile) throw fail(`${at} no longer exists in its sketch: select it again.`);
      const face = ctx.profileFace(profile, sketch.plane);
      try { shapes.push({ wire: outerOf(face), holes: innersOf(face) }); } finally { face.delete(); }
    });
    return shapes;
  } catch (error) { freeSections(shapes); throw error; }
}
const freeSections = (sections) => free(sections.flatMap((item) => [item.wire ?? item.vertex, ...(item.holes ?? [])]));
const centreOfShape = (shape) => { const [min, max] = boundsOf(shape); return min.map((value, axis) => (value + max[axis]) / 2); };
// Holes through a loft: every profile has the same number of holes, and hole k of one profile goes on to the hole of the next
// whose centre sits where the hole's centre lands when its profile's own centre moves to the next profile's. Each pairing must
// be unambiguous; the chains are lists of hole wires, one per profile.
function holeChains(sections, fail) {
  const counts = sections.filter((item) => item.wire).map((item) => item.holes.length);
  if (!counts.some(Boolean)) return [];
  if (sections.some((item) => item.vertex)) throw fail('A loft that starts or ends at a point cannot carry holes: the holes would have nowhere to go. Pick profiles at both ends.');
  if (!counts.every((count) => count === counts[0])) throw fail(`Every loft profile needs the same number of holes to loft them through (these have ${counts.join(', ')}).`);
  const chains = sections[0].holes.map((hole) => [hole]);
  for (let at = 1; at < sections.length; at++) {
    const shift = sub(centreOfShape(sections[at].wire), centreOfShape(sections[at - 1].wire));
    const pairs = [];
    chains.forEach((chain, k) => {
      const want = add(centreOfShape(chain.at(-1)), shift);
      sections[at].holes.forEach((hole, j) => pairs.push({ k, j, d: Math.hypot(...sub(centreOfShape(hole), want)) }));
    });
    pairs.sort((a, b) => a.d - b.d);
    const taken = new Set(), placed = new Map();
    for (const pair of pairs) {
      if (placed.has(pair.k) || taken.has(pair.j)) continue;
      // Another hole as close as the chosen one means the pairing is a guess, which a loft must not make.
      const rival = pairs.find((other) => other !== pair && (other.k === pair.k || other.j === pair.j) && !placed.has(other.k) && !taken.has(other.j) && Math.abs(other.d - pair.d) <= 1e-6 * Math.max(1, pair.d));
      if (rival) throw fail(`The holes of loft profiles ${at} and ${at + 1} cannot be paired unambiguously: two holes are equally close. Move one of them.`);
      placed.set(pair.k, pair.j); taken.add(pair.j);
    }
    chains.forEach((chain, k) => chain.push(sections[at].holes[placed.get(k)]));
  }
  return chains;
}
// One ThruSections solid through `items` (loft sections, or plain hole wires), and back to the first when closed.
function thruSections(items, closed, fail) {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6);
  try {
    builder.CheckCompatibility(true);
    for (const item of items) {
      if (item.vertex) builder.AddVertex(item.vertex.wrapped);
      else builder.AddWire(item.wrapped ? item.wrapped : item.wire.wrapped);
    }
    if (closed) builder.AddWire((items[0].wire ?? items[0]).wrapped);
    const range = new oc.Message_ProgressRange();
    try { builder.Build(range); } catch { throw fail('OCCT could not loft these profiles.'); } finally { range.delete(); }
    if (!builder.IsDone()) throw fail('OCCT could not loft these profiles (they may be incompatible or in the same plane).');
    return singleSolid(cast(builder.Shape()), fail, 'The loft does not form one solid.');
  } finally { builder.delete(); }
}
function loftTools(feature, ctx) {
  const { fail } = ctx;
  const sections = loftSections(feature, ctx);
  const made = [];
  try {
    const chains = holeChains(sections, fail);
    let solid = thruSections(sections, feature.closed, fail);
    checked(solid, fail, 'OCCT reports the loft as invalid: the profiles twist or the surface intersects itself. Reorder the profiles or use profiles with matching shapes.');
    selfCheck(solid, fail);
    // Holes: the loft of each chain of holes is cut from the outer loft. It must lie wholly inside, so the volume is exactly the
    // outer loft's less the hole lofts'; anything else (a hole loft breaking through the outer surface) is refused.
    let expected = measureVolume(solid);
    for (const chain of chains) {
      const hole = thruSections(chain, feature.closed, fail);
      made.push(hole);
      expected -= measureVolume(hole);
      const next = solid.cut(hole);
      solid.delete();
      solid = singleSolid(next, fail, 'A lofted hole splits the loft into pieces.');
    }
    if (chains.length) {
      const volume = measureVolume(solid);
      if (!(expected > 0) || Math.abs(volume - expected) > 1e-6 * Math.max(1, Math.abs(expected))) { solid.delete(); throw fail('A lofted hole breaks through the outer surface of the loft: holes must stay inside their profiles all the way along.'); }
      checked(solid, fail, 'OCCT reports the loft with its holes as invalid.');
    }
    return [solid];
  } finally { free(made); freeSections(sections); }
}
// A twisted or self-intersecting loft can pass the topology check; a Boolean with its own bounding box must return the same
// single valid solid. Owns `solid` on failure.
export function selfCheck(solid, fail) {
  const [min, max] = boundsOf(solid);
  const pad = Math.max(1, Math.hypot(...sub(max, min))) * 0.01;
  const oc = getOC();
  const low = new oc.gp_Pnt(...sub(min, [pad, pad, pad])), high = new oc.gp_Pnt(...add(max, [pad, pad, pad]));
  const maker = new oc.BRepPrimAPI_MakeBox(low, high);
  let box = null, common = null;
  try {
    box = cast(maker.Shape());
    const before = measureVolume(solid);
    try { common = solid.intersect(box); } catch { common = null; }
    const pieces = common ? common.solids : [];
    const after = pieces.reduce((sum, piece) => sum + measureVolume(piece), 0);
    const okay = pieces.length === 1 && valid(pieces[0]) && Math.abs(after - before) <= 1e-6 * Math.max(1, before);
    free(pieces);
    if (!okay) { solid.delete(); throw fail('The loft surface intersects itself: reorder the profiles or use profiles with matching shapes.'); }
  } finally { common?.delete(); box?.delete(); maker.delete(); low.delete(); high.delete(); }
}

// One exact tool solid per profile (Revolve, Sweep) or one (Loft). `ctx` = { bodies, history (resolved features before this one),
// fail(message) -> Error, profileFace(profile, plane) -> Face }. The solids are owned by the caller.
export function formTools(feature, ctx) {
  if (feature.type === 'revolve') return revolveTools(feature, ctx);
  if (feature.type === 'sweep') return sweepTools(feature, ctx);
  if (feature.type === 'loft') return loftTools(feature, ctx);
  throw ctx.fail(`Unknown feature ${feature.type}.`);
}
