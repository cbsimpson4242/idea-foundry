// The exact OCCT solids of Sphere, Torus, Coil, Pipe and Hole (see primitives.js, coil.js, pipe.js, hole.js for the recipes). What a
// tool then does to the bodies (New Body / Join / Cut / Intersect, or a hole's cut and thread) is decided by kernel.js.
//
//   Sphere  BRepPrimAPI_MakeSphere: one spherical face (with its seam and two degenerate pole edges).
//   Torus   BRepPrimAPI_MakeTorus: one toroidal face.
//   Coil    The section (in the plane through the axis) swept by BRepOffsetAPI_MakePipeShell along a helix whose 3D curve OCCT
//           builds from an exact pcurve: a straight line in the (angle, generatrix) parameters of a cylinder (untapered), a cone
//           (tapered) or, for Spiral, a cone whose half-angle is 90° − 1e-9 rad (planar within 1e-8 mm over any coil this allows).
//           This is how replicad's makeHelix (and the Thread tool) builds helices. The binormal is held on the coil axis, so the
//           section keeps its relation to the axial plane along an untapered helix.
//   Pipe    The section, perpendicular to the path at its start, swept along the same path chain Sweep uses (corrected Frenet);
//           a hollow pipe cuts the inner section's sweep from it.
//   Hole    One half-section per hole (hole.js) revolved 360° about the hole axis: planes, cylinders and cones only.
// Every result must be one valid closed solid of positive volume (BRepCheck_Analyzer), or the step is refused with a message.
import { assembleWire, cast, getOC, makeCircle, makeFace, makeLine, makeVertex, measureVolume } from 'replicad';
import { frameOf, planePoint } from './frames.js';
import { coilSection, coilSpan } from './coil.js';
import { torusMajorRadius } from './primitives.js';
import { pipeInnerSize } from './pipe.js';
import { centreFromEdges, holeBoreDiameter, holeSection, projectToPlane } from './hole.js';
import { createPatternReferenceResolver } from './pattern-references.js';
import { resolveRefGeometry } from './move-kernel.js';
import { checked, pathChain, pathWire, pipe, selfCheck, singleSolid } from './form-kernel.js';
import { distance, objectFace, resolveObject } from './extrude-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, s) => a.map((value) => value * s);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const length = Math.hypot(...a); return scale(a, 1 / length); };
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete?.(); } };
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const perpendicular = (axis) => unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
const plainError = (fail) => (error) => { throw error instanceof Error && error.message.startsWith('OCCT ') ? error : fail(error instanceof Error ? error.message : String(error)); };

// ---- Sphere and Torus (local: centre at the origin, axis +Z) -----------------------------------------
export function sphereShape(radius) {
  const maker = new (getOC()).BRepPrimAPI_MakeSphere(radius);
  try { return cast(maker.Shape()); } finally { maker.delete(); }
}
export function torusShape(torus) {
  const major = torusMajorRadius(torus), minor = torus.tube / 2;
  const maker = new (getOC()).BRepPrimAPI_MakeTorus(major, minor);
  try { return cast(maker.Shape()); } finally { maker.delete(); }
}

// ---- Coil (local: axis +Z through the origin, the helix starting on +X) --------------------------------
const SPIRAL_TILT = 1e-9;
// The exact helix (or spiral) wire: a straight pcurve on a cylinder or cone.
function coilSpine(coil, direction) {
  const oc = getOC();
  const { revolutions, pitch } = coilSpan(coil);
  const spiral = coil.coilType === 'spiral';
  const taper = spiral ? Math.PI / 2 - SPIRAL_TILT : (coil.angle ?? 0) * Math.PI / 180;
  const radius = coil.diameter / 2;
  const turn = coil.rotation === 'counterclockwise' ? -2 * Math.PI : 2 * Math.PI;
  // Generatrix travel per turn: the axial pitch over cos(taper), or the radial pitch over sin(taper) for a spiral.
  const step = spiral ? Math.abs(pitch) / Math.sin(taper) : Math.abs(pitch) / Math.cos(taper);
  const owned = [];
  const keep = (item) => { owned.push(item); return item; };
  try {
    const origin = keep(new oc.gp_Pnt(0, 0, 0)), axis = keep(new oc.gp_Dir(0, 0, direction)), xAxis = keep(new oc.gp_Dir(1, 0, 0));
    const ax3 = keep(new oc.gp_Ax3(origin, axis, xAxis));
    const surface = taper === 0 ? new oc.Geom_CylindricalSurface(ax3, radius) : new oc.Geom_ConicalSurface(ax3, taper, radius);
    const start = keep(new oc.gp_Pnt2d(0, 0));
    const line = keep(new oc.Geom2d_Line(start, keep(new oc.gp_Dir2d(turn, step))));
    const length = revolutions * Math.hypot(2 * Math.PI, step);
    const segment = keep(new oc.GC_MakeSegment2d(keep(line.Value(0)), keep(line.Value(length))));
    const edgeMaker = keep(new oc.BRepBuilderAPI_MakeEdge(keep(segment.Value()), surface));
    const wireMaker = keep(new oc.BRepBuilderAPI_MakeWire(keep(edgeMaker.Edge())));
    const wire = wireMaker.Wire();
    oc.BRepLib.BuildCurves3d(wire);
    return cast(wire);
  } finally { free(owned); }
}
// The section wire at the spine start, in the XZ plane (radius along +X, axial along Z).
function coilSectionWire(coil) {
  const section = coilSection(coil);
  if (section.circle) {
    const edge = makeCircle(section.circle.radius, [section.circle.centre[0], 0, section.circle.centre[1]], [0, 1, 0]);
    try { return assembleWire([edge]); } finally { edge.delete(); }
  }
  const points = section.points.map(([rho, z]) => [rho, 0, z]);
  const edges = points.map((point, index) => makeLine(point, points[(index + 1) % points.length]));
  try { return assembleWire(edges); } finally { free(edges); }
}
export function coilShape(coil, fail) {
  const oc = getOC();
  const { height } = coilSpan(coil);
  const direction = coil.coilType === 'spiral' ? 1 : Math.sign(height) || 1;
  let spine = null, profile = null, builder = null;
  const owned = [];
  try {
    spine = coilSpine(coil, direction);
    profile = coilSectionWire(coil);
    builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
    const binormal = new oc.gp_Dir(0, 0, direction);
    owned.push(binormal);
    builder.SetMode(binormal);
    builder.Add(profile.wrapped, false, false);
    const range = new oc.Message_ProgressRange();
    owned.push(range);
    builder.Build(range);
    if (!builder.IsDone()) throw fail('OCCT could not sweep the coil section along its helix.');
    if (!builder.MakeSolid()) throw fail('The coil does not close into a solid.');
    const solid = singleSolid(cast(builder.Shape()), fail, 'The coil does not form one solid.');
    return checked(solid, fail, 'OCCT reports the coil as invalid (its turns may touch: increase the pitch or reduce the section).');
  } finally { builder?.delete(); spine?.delete(); profile?.delete(); free(owned); }
}

// ---- Pipe --------------------------------------------------------------------------------------
// A closed section wire of `size` centred on `centre`, in the plane spanned by unit vectors x and y.
function pipeSectionWire(section, size, centre, x, y, normal) {
  if (section === 'circular') {
    const edge = makeCircle(size / 2, centre, normal);
    try { return assembleWire([edge]); } finally { edge.delete(); }
  }
  const at = ([u, v]) => add(centre, add(scale(x, u), scale(y, v)));
  const local = section === 'square'
    ? [[-size / 2, -size / 2], [size / 2, -size / 2], [size / 2, size / 2], [-size / 2, size / 2]]
    // Equilateral, centroid on the path: vertices at distance s/√3 from it.
    : [0, 1, 2].map((i) => { const angle = Math.PI / 2 + i * 2 * Math.PI / 3; return [Math.cos(angle) * size / Math.sqrt(3), Math.sin(angle) * size / Math.sqrt(3)]; });
  const points = local.map(at);
  const edges = points.map((point, index) => makeLine(point, points[(index + 1) % points.length]));
  try { return assembleWire(edges); } finally { free(edges); }
}
// The pipe's exact solid (one tool). `ctx` = { bodies, history, fail }.
export function pipeTools(feature, ctx) {
  const { fail } = ctx;
  const resolver = createPatternReferenceResolver(ctx.history, ctx.bodies);
  let path = null, outer = null, inner = null, solid = null;
  try {
    const segments = pathChain(feature, ctx, resolver);
    path = pathWire(segments, feature.distance ?? 1, fail);
    const tangent = path.tangent;
    const x = perpendicular(tangent), y = cross(tangent, x);
    outer = pipeSectionWire(feature.section, feature.size, path.start, x, y, tangent);
    solid = pipe(outer, path.wire, {}, null, null, fail);
    if (feature.hollow) {
      inner = pipeSectionWire(feature.section, pipeInnerSize(feature.section, feature.size, feature.thickness), path.start, x, y, tangent);
      const cutter = pipe(inner, path.wire, {}, null, null, fail);
      try {
        const next = solid.cut(cutter);
        solid.delete();
        solid = singleSolid(next, fail, 'The hollow splits the pipe into pieces.');
      } finally { cutter.delete(); }
    }
    checked(solid, fail, 'OCCT reports the pipe as invalid: the section is too large for a bend of the path.');
    selfCheck(solid, fail);
    const result = solid;
    solid = null;
    return [result];
  } catch (error) { solid?.delete(); throw error; }
  finally { path?.wire.delete(); outer?.delete(); inner?.delete(); resolver.dispose(); }
}

// ---- Hole --------------------------------------------------------------------------------------
// Each hole's axis: { origin (on the face or sketch plane), direction (into the material unless flipped), normal }.
export function holeAxes(feature, ctx) {
  const { fail } = ctx;
  if (feature.placement === 'sketch') {
    const sketch = ctx.history.find((item) => item.id === feature.sketch && item.type === 'sketch');
    if (!sketch?.plane) throw fail('The sketch of the hole points no longer exists.');
    const { normal } = frameOf(sketch.plane);
    const direction = feature.flip ? normal : scale(normal, -1);
    return feature.points.map((id) => {
      const point = sketch.points.find((item) => item.id === id);
      if (!point) throw fail(`The sketch point ${id} of this hole no longer exists: select the points again.`);
      return { origin: planePoint(sketch.plane, point.u, point.v, 0), direction, normal };
    });
  }
  const face = objectFace(feature.face, ctx.bodies, ctx.history, fail);
  let resolver = null;
  try {
    if (face.geomType !== 'PLANE') throw fail('A hole sits on a planar face.');
    const normal = unit(tuple(face.normalAt())), origin = tuple(face.center);
    let centre = projectToPlane(feature.point, origin, normal);
    // A hole at a circle centre: the exact centre of that circular edge now (guarded like every Move reference: a vanished or
    // replaced edge is a repairable error, never a nearby guess), projected onto the face.
    if (feature.center) {
      let geometry;
      try { geometry = resolveRefGeometry(feature.center, ctx.bodies, ctx.history); } catch (error) { throw fail(error instanceof Error ? error.message : String(error)); }
      centre = projectToPlane(geometry.point, origin, normal);
    }
    if (feature.refs?.length) {
      resolver = createPatternReferenceResolver(ctx.history, ctx.bodies);
      const lines = feature.refs.map((ref, index) => {
        let edge = null;
        try { edge = resolver.edge(ref.edge); } catch { edge = null; }
        if (edge && edge.geomType !== 'LINE') throw fail(`Reference ${index + 1} must be a straight edge.`);
        if (edge) return { a: tuple(edge.startPoint), b: tuple(edge.endPoint) };
        // The edge moved with its face (an upstream size change): the straight boundary edge of the hole's face, parallel to the
        // stored one, whose line passes through the stored midpoint carried onto the face plane. Exactly one, or a repairable error.
        const moved = faceEdgeFor(face, ref.edge.edge, origin, normal);
        if (!moved) throw fail(`Reference edge ${index + 1} no longer exists: select it again.`);
        return moved;
      });
      try { centre = centreFromEdges(centre, { origin, normal }, lines, feature.refs.map((ref) => ref.distance)); } catch (error) { throw fail(error.message); }
    }
    const vertex = makeVertex(centre);
    try {
      if (distance(vertex, face) > 1e-6 * Math.max(1, Math.hypot(...centre))) throw fail('The hole centre is off its face: drag it back onto the face or change the reference distances.');
    } finally { vertex.delete(); }
    return [{ origin: centre, direction: feature.flip ? normal : scale(normal, -1), normal }];
  } finally { face.delete(); resolver?.dispose(); }
}
function faceEdgeFor(face, stored, origin, normal) {
  const direction = unit(sub(stored.b, stored.a));
  const middle = projectToPlane(stored.m, origin, normal);
  const size = Math.max(1, Math.hypot(...sub(stored.b, stored.a)));
  const found = [];
  for (const edge of face.edges) {
    try {
      if (edge.geomType !== 'LINE') continue;
      const a = tuple(edge.startPoint), b = tuple(edge.endPoint);
      const along = unit(sub(b, a));
      if (Math.hypot(...cross(along, direction)) > 1e-9) continue;
      const offset = sub(middle, a);
      if (Math.hypot(...cross(offset, along)) <= 1e-6 * size) found.push({ a, b });
    } finally { edge.delete(); }
  }
  return found.length === 1 ? found[0] : null;
}
const HOLE_MARGIN = 0.01;
// The depth of each hole's bore along its axis.
function holeDepth(feature, axis, ctx) {
  const { fail } = ctx;
  if (feature.extent === 'distance') return feature.depth;
  if (feature.extent === 'object') {
    const object = resolveObject(feature.object, ctx.bodies, ctx.history, fail);
    if (!object.plane) { if (object.owned) object.shape.delete(); throw fail('A To hole runs to a plane or a flat face.'); }
    const n = unit(object.plane.normal);
    const facing = dot(axis.direction, n);
    if (Math.abs(facing) < 1e-9) throw fail('The To object is parallel to the hole: it never reaches it.');
    const depth = dot(sub(object.plane.origin, axis.origin), n) / facing;
    if (!(depth > 1e-6)) throw fail('The To object lies behind the hole: flip the direction or pick another object.');
    return depth;
  }
  let reach = 0;
  for (const body of ctx.bodies) {
    if (!body.shape) continue;
    const [min, max] = boundsOf(body.shape);
    for (const corner of [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => [i ? max[0] : min[0], j ? max[1] : min[1], k ? max[2] : min[2]])))) {
      reach = Math.max(reach, dot(sub(corner, axis.origin), axis.direction));
    }
  }
  if (!(reach > 1e-6)) throw fail('There is no material along the hole: flip the direction.');
  return reach + 1;
}
// One exact hole cutter (owned by the caller).
export function holeCutter(feature, axis, ctx) {
  const oc = getOC();
  const depth = holeDepth(feature, axis, ctx);
  const section = holeSection(feature, depth, HOLE_MARGIN);
  const across = perpendicular(axis.direction);
  const world = ([rho, z]) => add(axis.origin, add(scale(across, rho), scale(axis.direction, z)));
  const points = section.map(world);
  const edges = points.map((point, index) => makeLine(point, points[(index + 1) % points.length]));
  let wire = null, face = null;
  const owned = [];
  try {
    wire = assembleWire(edges);
    face = makeFace(wire);
    const point = new oc.gp_Pnt(...axis.origin), dir = new oc.gp_Dir(...axis.direction);
    const ax = new oc.gp_Ax1(point, dir);
    owned.push(point, dir, ax);
    const builder = new oc.BRepPrimAPI_MakeRevol(face.wrapped, ax, false);
    owned.push(builder);
    const range = new oc.Message_ProgressRange();
    owned.push(range);
    builder.Build(range);
    if (!builder.IsDone()) throw ctx.fail('OCCT could not build the hole.');
    const solid = singleSolid(cast(builder.Shape()), ctx.fail, 'The hole does not form one solid.');
    return checked(solid, ctx.fail, 'OCCT reports the hole cutter as invalid.');
  } finally { free(edges); wire?.delete(); face?.delete(); free(owned); }
}
// The bore radius of the hole, for finding its threaded wall.
export const holeBoreRadius = (feature) => holeBoreDiameter(feature) / 2;
export { plainError };
// Measure of the exact volume of a shape, for tests.
export const volumeOf = (shape) => measureVolume(shape);
