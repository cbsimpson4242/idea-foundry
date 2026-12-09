// The tool that makes a fillet with two different sizes (a genuinely elliptical blend).
//
// OpenCascade rounds with circles only, so a fillet whose two setbacks differ is built here from the
// exact section (see round-section.js): the corner region between the two faces and the elliptical arc
// is swept along the edge (a straight edge between two flat faces) or revolved around it (a circular
// edge between flat, cylindrical or conical faces coaxial with it), and the kernel then cuts that tool
// out of the body. Those are the cases in which both faces are straight lines in the section, so the
// ellipse really is tangent to them; anything else is refused instead of being quietly approximated.
import { DistanceQuery, Vector, assembleWire, basicFaceExtrusion, makeEllipseArc, makeFace, makeLine, makeVertex, revolution } from 'replicad';
import { add, conicPoint, cross, dot, length, scale, sectionConic, sub, unit } from './round-section.js';

const TWO_PI = Math.PI * 2;
const REACH_TOLERANCE = 1e-5;
const FLAT_FACES = new Set(['PLANE']);
const REVOLVABLE_FACES = new Set(['PLANE', 'CYLINDRE', 'CONE']);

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

// frame: { kind, middle, tangent, a, b, faces: [A, B], u: [uA, uB], circle: { centre, axis, radius, closed, sweep } }
// s1, s2: the setbacks along face A and face B. -> { tool, blend, area, conic }; the caller frees `tool`.
export function buildEllipticTool(frame, s1, s2) {
  const [u1, u2] = frame.u;
  const conic = sectionConic(u1, u2, s1, s2);
  // Where the blend touches each face must lie on that face: a size that runs off the face is refused.
  const reach = (vectors, point) => {
    const [first, second] = vectors;
    const checks = [[frame.faces[0], add(point, scale(first, s1))], [frame.faces[1], add(point, scale(second, s2))]];
    for (const [face, target] of checks) {
      if (distanceToFace(face, target) > REACH_TOLERANCE * Math.max(1, s1, s2)) {
        throw new Error('The fillet reaches past the face it sits on; use smaller sizes.');
      }
    }
  };
  // ...everywhere along the edge: at both ends and the middle of a straight edge or an arc, and (by symmetry) once on a full circle.
  if (frame.kind === 'LINE') {
    for (const point of [frame.a, frame.middle, frame.b]) reach(frame.u, point);
  } else {
    const { centre, axis, closed, sweep } = frame.circle;
    reach(frame.u, frame.middle);
    if (!closed) {
      for (const sign of [-1, 1]) {
        const angle = sign * sweep / 2;
        reach(frame.u.map((vector) => rotate(vector, axis, angle)), add(centre, rotate(sub(frame.middle, centre), axis, angle)));
      }
    }
  }

  const size = Math.max(s1, s2);
  // A revolved section must stay on the near side of the axis it turns about.
  if (frame.kind === 'CIRCLE') {
    const { centre, radius } = frame.circle;
    const radial = unit(sub(frame.middle, centre));
    const across = (vector) => dot(add(sub(frame.middle, centre), vector), radial);
    const samples = [conic.t1, conic.t2];
    for (let step = 0; step <= 16; step++) samples.push(conicPoint(conic, conic.start + (conic.end - conic.start) * step / 16));
    if (samples.some((vector) => across(vector) < 1e-6 * radius)) {
      throw new Error('The fillet reaches the axis of the round edge; use smaller sizes.');
    }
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
  let blend = null;
  let nearest = Infinity;
  for (const face of tool.faces) {
    const distance = distanceToFace(face, probe);
    if (distance < nearest) { nearest = distance; blend = face; }
  }
  return { tool, blend, area: conic.area, conic };
}
