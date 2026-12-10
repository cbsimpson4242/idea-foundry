// Exact resolution of Move / Align references (move-refs.js) on the OCCT bodies at the move's step of the timeline, and the
// transform a reference-driven move makes from them. Used by the kernel's replay (kernel.js moveBodies) so Point to Point, Point to
// Position, Rotate about an edge and Align follow upstream edits of the bodies they reference.
import { frameOf, planePoint } from './frames.js';
import { orderedEnds } from './round.js';
import { derivedMove, geometryOfRef, isDerivedMove, refGeometry, unit } from './move-refs.js';
import { alignMove } from './align.js';
import { constructionAxis, constructionPoint } from './move-construction-adapter.js';
import { surfaceAxis } from './display-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete?.(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const close = (a, b, tolerance = 1e-6) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance * Math.max(1, Math.abs(value), Math.abs(b[axis])));

// Centre, unit axis and radius of a circular edge from three of its points (exact for a circle up to rounding). The axis follows
// the edge's own parametrisation, so the client (selection records) and the kernel agree on its sense.
export function edgeCircle(edge) {
  const [p, q, r] = [0, 1 / 3, 2 / 3].map((at) => tuple(edge.pointAt(at)));
  return circleThrough(p, q, r);
}
// The circle through three points (the edge's points at 0, 1/3 and 2/3 of its parameter range).
export function circleThrough(p, q, r) {
  const ab = q.map((value, axis) => value - p[axis]);
  const ac = r.map((value, axis) => value - p[axis]);
  const n = cross(ab, ac);
  const nn = dot(n, n);
  const toCentre = cross(n, ab).map((value, axis) => (value * dot(ac, ac) + cross(ac, n)[axis] * dot(ab, ab)) / (2 * nn));
  const center = p.map((value, axis) => value + toCentre[axis]);
  return { center, axis: unit(n), radius: Math.hypot(...toCentre) };
}
// What the client needs to reference an exact edge: its index, the body's edge count, which sorted end is its start, and its
// circle when it is circular.
export function edgeReferenceData(edge, index, count) {
  const start = tuple(edge.startPoint);
  const end = tuple(edge.endPoint);
  const [a] = orderedEnds(start, end);
  let circle = null;
  // A circular edge too short to define its circle from three points (a sliver arc) is still an edge, just not a centre or an axis.
  if (edge.geomType === 'CIRCLE') { try { circle = edgeCircle(edge); } catch { circle = null; } if (circle && ![...circle.center, circle.radius].every(Number.isFinite)) circle = null; }
  return { index, n: count, sa: a === start, ...(circle ? { circle } : {}), ...(edge.geomType === 'LINE' ? { line: true } : {}) };
}

const gone = (ref, what, body) => `The ${what} on ${body} that this step references no longer exists. Edit the step and select it again.`;
const sub3 = (a, b) => a.map((value, axis) => value - b[axis]);
// Surface kinds whose axis a face-axis reference may name.
export const AXIS_SURFACES = ['cylinder', 'cone', 'torus'];
// The axis of a cylindrical, conical or toroidal face reference ({ kind: 'face-axis', body, face, n, at }), through the point of the
// axis nearest the face centre, with the picked sense. Guarded like every topology reference: the face at the index is used when its
// axis is still where it was picked or the body's face count is unchanged (an upstream dimension edit or Move carried it);
// otherwise the reference has gone (a repairable error), never a nearby guess. `strict: false` trusts the index (glyphs only).
export function faceAxisLine(ref, bodies, { strict = true, kinds = AXIS_SURFACES, gone: goneMessage = null } = {}) {
  const body = bodies.find((item) => item.id === ref.body);
  if (!body) throw new Error(`Body ${ref.body} no longer exists.`);
  if (!body.shape) throw new Error(`Body ${ref.body} is not an exact solid, so its faces cannot be referenced.`);
  const faces = body.shape.faces;
  try {
    const lost = () => new Error(goneMessage ?? gone(ref, 'cylindrical, conical or toroidal face', ref.body));
    const face = faces[ref.face];
    if (!face) throw lost();
    const axis = surfaceAxis(face);
    if (!axis || !kinds.includes(axis.kind)) throw lost();
    const centre = tuple(face.center);
    const dir = unit(axis.dir);
    const point = axis.point.map((value, i) => value + dir[i] * dot(sub3(centre, axis.point), dir));
    // Keep the picked sense of the axis (OCCT may report either).
    const sense = dot(dir, ref.at.dir) < 0 ? -1 : 1;
    const geometry = { kind: 'line', point, dir: dir.map((value) => value * sense), source: 'surface' };
    if (strict && !(close(geometry.point, ref.at.point) && close(geometry.dir, unit(ref.at.dir))) && faces.length !== ref.n) throw lost();
    return geometry;
  } finally { free(faces); }
}
function topology(ref, bodies, key) {
  const body = bodies.find((item) => item.id === ref.body);
  if (!body) throw new Error(`Body ${ref.body} no longer exists.`);
  if (!body.shape) throw new Error(`Body ${ref.body} is not an exact solid, so its ${key === 'edge' ? 'edges' : 'faces'} cannot be referenced.`);
  const list = key === 'edge' ? body.shape.edges : body.shape.faces;
  return { body, list };
}
// The geometry of an exact edge or face reference, guarded as described in move-refs.js.
function resolveTopology(ref, bodies) {
  const key = ref.kind === 'face' || ref.kind === 'face-center' ? 'face' : 'edge';
  const { list } = topology(ref, bodies, key);
  const what = { vertex: 'vertex', midpoint: 'edge', center: 'circular edge', 'face-center': 'face', edge: 'edge', face: 'face' }[ref.kind];
  try {
    const item = list[ref[key]];
    if (!item) throw new Error(gone(ref, what, ref.body));
    let geometry;
    if (ref.kind === 'face' || ref.kind === 'face-center') {
      const center = tuple(item.center);
      if (ref.kind === 'face-center') geometry = { kind: 'point', point: center };
      else {
        if (item.geomType !== 'PLANE') throw new Error(gone(ref, 'flat face', ref.body));
        geometry = { kind: 'plane', origin: center, normal: unit(tuple(item.normalAt())) };
      }
    } else if (ref.kind === 'vertex') {
      geometry = { kind: 'point', point: tuple(ref.end === 'start' ? item.startPoint : item.endPoint) };
    } else if (ref.kind === 'midpoint') {
      geometry = { kind: 'point', point: tuple(item.pointAt(0.5)) };
    } else if (ref.kind === 'center') {
      if (item.geomType !== 'CIRCLE') throw new Error(gone(ref, what, ref.body));
      geometry = { kind: 'point', point: edgeCircle(item).center };
    } else {
      // A line reference: a straight edge through its midpoint, start to end; a circular edge's axis through its centre.
      // `source` says which (Rectangular Pattern directions and Revolve's older references take straight lines only).
      if (item.geomType === 'LINE') {
        const start = tuple(item.startPoint), end = tuple(item.endPoint);
        geometry = { kind: 'line', point: tuple(item.pointAt(0.5)), dir: unit(end.map((value, axis) => value - start[axis])), source: 'line' };
      } else if (item.geomType === 'CIRCLE') {
        let circle;
        try { circle = edgeCircle(item); } catch { throw new Error(`The referenced circular edge on ${ref.body} is too short to give an axis.`); }
        geometry = { kind: 'line', point: circle.center, dir: circle.axis, source: 'circle' };
      } else throw new Error(`The referenced edge on ${ref.body} is neither straight nor circular, so it has no axis.`);
    }
    // The guard: still where it was picked, or the body's topology is unchanged (an upstream dimension edit moved it).
    const picked = refGeometry(ref);
    const same = geometry.kind === 'point' ? close(geometry.point, picked.point)
      : geometry.kind === 'line' ? close(geometry.point, picked.point) && close(geometry.dir, picked.dir)
        : close(geometry.origin, picked.origin) && close(geometry.normal, picked.normal);
    if (!same && list.length !== ref.n) throw new Error(gone(ref, what, ref.body));
    return geometry;
  } finally { free(list); }
}

// Exact geometry of any reference among the bodies (and resolved features, `history`) at this step.
export function resolveRefGeometry(ref, bodies, history = []) {
  switch (ref.kind) {
    case 'origin': case 'axis': case 'origin-plane': return refGeometry(ref);
    case 'sketch-point': {
      const sketch = history.find((item) => item.id === ref.sketch && item.type === 'sketch');
      if (!sketch?.plane) throw new Error('The sketch of the referenced sketch point no longer exists.');
      const point = sketch.points.find((item) => item.id === ref.point);
      if (!point) throw new Error('The referenced sketch point no longer exists. Edit the step and select it again.');
      return { kind: 'point', point: planePoint(sketch.plane, point.u, point.v) };
    }
    case 'construction-plane': {
      const plane = history.find((item) => item.id === ref.construction && item.type === 'plane')?.plane;
      if (!plane) throw new Error('The referenced construction plane no longer exists.');
      const frame = frameOf(plane);
      return { kind: 'plane', origin: frame.origin, normal: frame.normal };
    }
    case 'construction-axis': { const line = constructionAxis(ref.construction, history); return { kind: 'line', point: line.point, dir: unit(line.dir), source: 'construction' }; }
    case 'face-axis': return faceAxisLine(ref, bodies);
    case 'construction-point': return { kind: 'point', point: constructionPoint(ref.construction, history) };
    default:
      if (!geometryOfRef(ref)) throw new Error('Unknown move reference.');
      return resolveTopology(ref, bodies);
  }
}

// The { t, r, pivot } a move applies at this step: re-made from its references when it has any, else its stored transform.
export function effectiveMove(feature, bodies, history = []) {
  if (!isDerivedMove(feature)) return { t: [...feature.t], r: [...feature.r], pivot: [...feature.pivot] };
  return derivedMove(feature, (ref) => resolveRefGeometry(ref, bodies, history), alignMove);
}
