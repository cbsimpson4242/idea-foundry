// The tool that makes a fillet with two different sizes (a genuinely elliptical blend).
//
// OpenCascade rounds with circles only, so a fillet whose two setbacks differ is built here from the
// exact section (see round-section.js): the corner region between the two faces and the elliptical arc
// is swept along the edge (a straight edge between two flat faces) or revolved around it (a circular
// edge between flat, cylindrical or conical faces coaxial with it), and the kernel then cuts that tool
// out of the body. Those are the cases in which both faces are straight lines in the section, so the
// ellipse really is tangent to them; anything else is refused instead of being quietly approximated.
//
// On an inside (concave) edge the blend adds material instead: the tool is the fill between the corner and
// the elliptical arc (the same section, the region that lies in the air between the two faces), swept or
// revolved exactly along the edge and stopped flush on the flat face that closes each open end of the edge,
// and the kernel fuses it to the body. Its two flat sides lie exactly on the two faces of the edge, so the
// fuse leaves the faces trimmed back to where the ellipse touches them.
import { DistanceQuery, Vector, assembleWire, basicFaceExtrusion, makeEllipseArc, makeFace, makeLine, makePolygon, makeVertex, revolution } from 'replicad';
import { add, conicPoint, cross, dot, length, rimSection, scale, sectionConic, sub, unit } from './round-section.js';

const TWO_PI = Math.PI * 2;
const REACH_TOLERANCE = 1e-5;
const FLAT_FACES = new Set(['PLANE']);
const REVOLVABLE_FACES = new Set(['PLANE', 'CYLINDRE', 'CONE']);
// The fill on an inside edge ends on a plane at most this far from square to the edge (60°), so the plane only
// trims the fill near its own end.
const END_SLANT = 0.5;
const SQUARE_END = 1 - 1e-9;

const distanceToFace = (face, point) => {
  const vertex = makeVertex(point);
  const query = new DistanceQuery(face);
  try { return query.distanceTo(vertex); } finally { query.delete(); vertex.delete(); }
};

// Rodrigues rotation of `vector` about the unit `axis`.
const rotate = (vector, axis, angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(vector, c), scale(cross(axis, vector), s)), scale(axis, dot(axis, vector) * (1 - c)));
};

// Is this edge/face combination one the elliptical tool can be built for? -> null, or why not.
export function ellipticSupport(frame) {
  const types = frame.faces.map((face) => face.geomType);
  if (frame.kind === 'LINE' && types.every((type) => FLAT_FACES.has(type))) return null;
  if (frame.kind === 'CIRCLE' && types.every((type) => REVOLVABLE_FACES.has(type))) return null;
  return 'Different sizes on a fillet work on straight edges between flat faces and on circular edges between flat, cylindrical or conical faces. Use one radius, or a chamfer, for this edge.';
}

// Where the fill of an inside edge has to stop: at each open end of the edge, the plane of the face (or the
// coplanar faces) of the body that closes it besides the edge's own two faces. `faces` are all faces of the
// body. -> [{ point, normal, square }] for the ends `a` and `b` (none for a closed circle; `normal` points away
// from the edge), or throws why not.
// A straight edge may end on a plane slanted up to 60° from square; a circular arc must end on planes through
// its axis, where the revolved fill ends exactly.
export function ellipticEnds(frame, faces) {
  if (frame.kind === 'CIRCLE' && frame.circle.closed) return [];
  const refuse = (why) => { throw new Error(`Different sizes on an inside edge need each open end of the edge to stop at one flat face${why}. Use one radius, or a chamfer, for this edge.`); };
  return [frame.a, frame.b].map((point, index) => {
    const scaleOf = Math.max(1, length(point));
    const planes = [];
    for (const face of faces) {
      if (face.isSame(frame.faces[0]) || face.isSame(frame.faces[1])) continue;
      if (distanceToFace(face, point) > 1e-6 * scaleOf) continue;
      if (face.geomType !== 'PLANE') refuse('; here it ends at a curved face');
      const at = face.normalAt(point);
      planes.push(unit(at.toTuple()));
      at.delete();
    }
    if (!planes.length) refuse('');
    const normal = planes[0];
    if (planes.some((other) => dot(other, normal) < SQUARE_END)) refuse('; here faces at different angles meet at its end');
    let out;
    if (frame.kind === 'LINE') {
      out = unit(sub(point, index ? frame.a : frame.b));
    } else {
      const { centre, axis } = frame.circle;
      const radial = sub(point, centre);
      // Which way round the axis leads off the arc at this end (the arc runs symmetrically about its middle).
      const side = dot(cross(sub(frame.middle, centre), radial), axis) >= 0 ? 1 : -1;
      out = scale(unit(cross(axis, radial)), side);
    }
    // The closing face's outward normal points on along the edge at an outside end (an end face) and back over it at an
    // inside one (a wall the edge runs into); either way the fill stops on its plane, so it is turned to point on.
    const slant = Math.abs(dot(normal, out));
    if (frame.kind === 'CIRCLE' && slant < SQUARE_END) refuse(' through the axis of the arc');
    if (slant < END_SLANT) refuse(' that is no more than 60° from square to the edge');
    return { point, normal: dot(normal, out) < 0 ? scale(normal, -1) : normal, square: slant >= SQUARE_END };
  });
}

// The fill on an inside edge (see the header): the region between the corner and the arc, swept or revolved exactly
// along the edge and trimmed on the planes of its ends. -> the tool (a solid; the caller finds its blend face).
function fillTool(frame, conic, size, ends) {
  const place = (origin) => {
    const world = (vector) => add(origin, vector);
    const start = ((conic.start % TWO_PI) + TWO_PI) % TWO_PI;
    const normal = unit(cross(conic.major, conic.minor));
    return [
      makeEllipseArc(conic.a, conic.b, start, start + (conic.end - conic.start), world(conic.centre), normal, conic.major),
      makeLine(world(conic.t2), origin),
      makeLine(origin, world(conic.t1)),
    ];
  };
  let tool;
  if (frame.kind === 'LINE') {
    // Square ends are swept exactly; a slanted end is swept past and cut off on its plane.
    const extra = size + 0.1;
    const [before, after] = ends.map((end) => (end.square ? 0 : extra));
    const origin = sub(frame.a, scale(frame.tangent, before));
    const edges = place(origin);
    const profile = makeFace(assembleWire(edges));
    tool = basicFaceExtrusion(profile, new Vector(scale(frame.tangent, length(sub(frame.b, frame.a)) + before + after)));
    profile.delete();
    edges.forEach((edge) => edge.delete());
    for (const end of ends) {
      if (end.square) continue;
      // A block on the far side of the end plane that holds everything of the fill beyond it.
      const reach = 3 * size + 1;
      const across = unit(cross(end.normal, Math.abs(end.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const other = cross(end.normal, across);
      const corner = (x, y) => add(end.point, add(scale(across, x * reach), scale(other, y * reach)));
      const face = makePolygon([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
      const block = basicFaceExtrusion(face, new Vector(scale(end.normal, reach)));
      face.delete();
      const trimmed = tool.cut(block);
      block.delete();
      tool.delete();
      tool = trimmed;
    }
  } else {
    const { centre, axis, closed, sweep } = frame.circle;
    const edges = place(frame.middle);
    const profile = makeFace(assembleWire(edges));
    if (closed) {
      tool = revolution(profile, centre, axis, 360);
    } else {
      const turned = profile.rotate(-(sweep / 2) * 180 / Math.PI, centre, axis);
      tool = revolution(turned, centre, axis, sweep * 180 / Math.PI);
      turned.delete();
    }
    profile.delete();
    edges.forEach((edge) => edge.delete());
  }
  return tool;
}

// The largest setback in [0, `setback`] for which `fits(value)` holds, by bisection (the faces' own edges are where it stops failing:
// a straight walk along a face leaves it once and stays off). 0 when even a tiny one does not fit.
export function reachRoom(fits, setback, steps = 40) {
  let low = 0, high = setback;
  for (let i = 0; i < steps && high - low > 1e-5 * Math.max(1, setback); i++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle; else high = middle;
  }
  return low;
}
// The error for setbacks that run past the face they sit on: `over` lists each side that does ({ side: 0 for A or 1 for B, setback,
// room: the largest setback along that face that stays on it }). The kernel turns it into the sizes' own words (kernel.js).
export function reachRefusal(over, reason = 'face') {
  const text = reason === 'axis' ? 'The fillet reaches the axis of the round edge; use smaller sizes.' : 'The fillet reaches past the face it sits on; use smaller sizes.';
  return Object.assign(new Error(text), { reach: over, reason });
}

// The words for a reachRefusal (`reason`: 'face' or 'axis') of a fillet whose sizes are `sizes` ([A, B] in mm, as typed) on an edge whose setback is `k` mm per mm
// of size: which size is too large and the largest of it that stays on its face (rounded down to 0.01 mm, so it does fit there).
export function reachMessage(over, sizes, k = 1, crowd = 'this edge', reason = 'face') {
  const mm = (value) => `${String(Math.round(value * 1000) / 1000)} mm`;
  const named = over.map(({ side, room }) => ({ name: `Radius ${side ? 'B' : 'A'}`, size: sizes[side], most: Math.floor((room / k) * 100 + 1e-6) / 100 }));
  const subject = named.map(({ name, size }) => `${name} (${mm(size)})`).join(' and ');
  const room = named.map(({ name, most }, index) => (most > 0 ? `${index ? `${name} up to` : `${name} fits up to`} ${mm(most)}` : `${index ? `${name} not at all` : `${name} does not fit at all`}`)).join(' and ');
  const why = reason === 'axis' ? 'the fillet would reach the axis the edge turns about' : `the fillet would run past the face${named.length > 1 ? 's' : ''} beside it`;
  return `${subject} ${named.length > 1 ? 'are' : 'is'} too large for ${crowd}: ${why}. ${room} there.`;
}

// frame: { kind, middle, tangent, a, b, faces: [A, B], u: [uA, uB], n: [nA, nB], convex, circle: { centre, axis, radius, closed, sweep } }
// s1, s2: the setbacks along face A and face B; `ends`: ellipticEnds(frame, ...) for an inside edge.
// -> { tool, blend, area, conic, fill }: `fill` is true for an inside edge (fuse the tool) and false for an outside
// one (cut it); the caller frees `tool`.
export function buildEllipticTool(frame, s1, s2, ends = []) {
  const [u1, u2] = frame.u;
  const held = rimSection(frame.rimRoom, s1, s2);
  if (held) { s1 = held.a; s2 = held.b; }
  const conic = sectionConic(u1, u2, s1, s2, held?.weight);
  // Where the blend touches each face must lie on that face: a size that runs off the face is refused, saying which side (0: A along
  // face A, 1: B along face B) and the largest setback along it that stays on the face (reachRefusal).
  // At a slanted end of an inside edge the fill stops on the end plane, so the touch point is slid along the edge onto it.
  // ...everywhere along the edge: at both ends and the middle of a straight edge or an arc, and (by symmetry) once on a full circle.
  const samples = [];
  if (frame.kind === 'LINE') {
    const slanted = (index) => (!frame.convex && ends[index] && !ends[index].square ? ends[index] : null);
    samples.push([frame.u, frame.a, slanted(0)], [frame.u, frame.middle, null], [frame.u, frame.b, slanted(1)]);
  } else {
    const { centre, axis, closed, sweep } = frame.circle;
    samples.push([frame.u, frame.middle, null]);
    if (!closed) {
      for (const sign of [-1, 1]) {
        const angle = sign * sweep / 2;
        samples.push([frame.u.map((vector) => rotate(vector, axis, angle)), add(centre, rotate(sub(frame.middle, centre), axis, angle)), null]);
      }
    }
  }
  const tolerance = REACH_TOLERANCE * Math.max(1, s1, s2);
  const touches = (side, setback) => samples.every(([vectors, point, end]) => {
    const offset = scale(vectors[side], setback);
    const slid = end ? add(offset, scale(frame.tangent, -dot(offset, end.normal) / dot(frame.tangent, end.normal))) : offset;
    return distanceToFace(frame.faces[side], add(point, slid)) <= tolerance;
  });
  const over = [s1, s2].map((setback, side) => (touches(side, setback) ? null : { side, setback, room: reachRoom((value) => touches(side, value), setback) })).filter(Boolean);
  if (over.length) throw reachRefusal(over);

  const size = Math.max(s1, s2);
  // A revolved section must stay on the near side of the axis it turns about. Refused, it says which setback reaches the axis and
  // how large it can be with the other one as it is.
  if (frame.kind === 'CIRCLE') {
    const { centre, radius } = frame.circle;
    const radial = unit(sub(frame.middle, centre));
    const across = (vector) => dot(add(sub(frame.middle, centre), vector), radial);
    const clear = (first, second) => {
      const section = sectionConic(u1, u2, first, second, held?.weight);
      const points = [section.t1, section.t2];
      for (let step = 0; step <= 16; step++) points.push(conicPoint(section, section.start + (section.end - section.start) * step / 16));
      return points.every((vector) => across(vector) >= 1e-6 * radius);
    };
    if (!clear(s1, s2)) {
      // The side whose own setback runs towards the axis: the one that, made small, clears it.
      const over = [];
      if (clear(1e-6 * s1, s2)) over.push({ side: 0, setback: s1, room: reachRoom((value) => clear(value, s2), s1) });
      if (clear(s1, 1e-6 * s2)) over.push({ side: 1, setback: s2, room: reachRoom((value) => clear(s1, value), s2) });
      throw over.length ? reachRefusal(over, 'axis') : new Error('The fillet reaches the axis of the round edge; use smaller sizes.');
    }
  }
  const nearest = (tool, probe) => {
    let blend = null;
    let best = Infinity;
    for (const face of tool.faces) {
      const distance = distanceToFace(face, probe);
      if (distance < best) { best = distance; blend = face; }
    }
    return blend;
  };
  if (!frame.convex) {
    const tool = fillTool(frame, conic, size, ends);
    return { tool, blend: nearest(tool, add(frame.middle, conicPoint(conic, (conic.start + conic.end) / 2))), area: conic.area, conic, fill: true, held };
  }
  const margin = frame.kind === 'CIRCLE' ? Math.min(0.5 * size + 0.05, 0.5 * frame.circle.radius) : 0.5 * size + 0.05;
  const origin = frame.kind === 'LINE' ? sub(frame.a, scale(frame.tangent, size + 0.1)) : frame.middle;
  const world = (vector) => add(origin, vector);
  // The tool reaches `margin` beyond both faces into the open air, so no face of the tool lies in the
  // plane of a face of the body except where the blend itself touches it.
  const [n1, n2] = frame.n;
  const q1 = scale(n1, margin);
  const q2 = scale(n2, margin);
  const normal = unit(cross(conic.major, conic.minor));
  const start = ((conic.start % TWO_PI) + TWO_PI) % TWO_PI;
  const arc = makeEllipseArc(conic.a, conic.b, start, start + (conic.end - conic.start), world(conic.centre), normal, conic.major);
  const outer = add(q1, q2);
  const edges = [
    arc,
    makeLine(world(conic.t2), world(add(conic.t2, q2))),
    makeLine(world(add(conic.t2, q2)), world(outer)),
    makeLine(world(outer), world(add(conic.t1, q1))),
    makeLine(world(add(conic.t1, q1)), world(conic.t1)),
  ];
  const profile = makeFace(assembleWire(edges));
  const probe = world(conicPoint(conic, (conic.start + conic.end) / 2));

  let tool;
  if (frame.kind === 'LINE') {
    const run = length(sub(frame.b, frame.a)) + 2 * (size + 0.1);
    tool = basicFaceExtrusion(profile, new Vector(scale(frame.tangent, run)));
  } else {
    const { centre, axis, closed, sweep } = frame.circle;
    if (closed) {
      tool = revolution(profile, centre, axis, 360);
    } else {
      const extra = Math.min(Math.PI / 4, (size + 0.1) / frame.circle.radius);
      const total = sweep + 2 * extra;
      const turned = profile.rotate(-(total / 2) * 180 / Math.PI, centre, axis);
      tool = revolution(turned, centre, axis, total * 180 / Math.PI);
      turned.delete();
    }
  }
  profile.delete();
  edges.forEach((edge) => edge.delete());
  // The face of the tool that carries the ellipse is the blend the cut leaves behind.
  return { tool, blend: nearest(tool, probe), area: conic.area, conic, fill: false };
}
