import { axisSegment, isAxisOrPoint } from './construction-axes.js';
import { circleReference, cylinderReference, curveFromSamples, edgeReference, surfaceReference, vertexReference } from './construction.js';
import { pickMark, pickSketch, screenDistance } from './construction-picks.js';
import { snapshotName } from './move-pick.js';
import { storedFaceName } from './face-names.js';

// The Construct command's view side for axes and points, kept out of main.js: what a click picks for each kind of reference
// slot, and the marks (dashed axes, point markers) the viewport draws for the document and the feature being made.

// What a click at the pointer would pick for a slot of `kind`, or null. `env`:
//   viewport, before (resolved features before the edited one), pickEdge(x, y), resolvePlane(ref) -> plane, editing (id), mesh (the
//   model shown: its edge records name a picked vertex).
// -> { kind, ref, hover, name? } with `hover` what to highlight: { construction } | { edge } | { face } | { point } | { ref } |
// { samples }, and `name` the persistent name stored beside a snapshot of a named item (move-pick.js snapshotName) or, for a point on
// a face, the face's name (with its body, as a plane slot's; construction-tool.js keeps it in the slot's `refNames` entry).
export function constructCandidate(kind, event, env) {
  const found = candidateOf(kind, event, env);
  if (!found || found.name) return found;
  const name = snapshotName(env.mesh, found.ref, { edge: found.hover?.edge, face: found.hover?.face, body: found.body });
  const { body: _body, ...rest } = found;
  return name ? { ...rest, name } : rest;
}
function candidateOf(kind, event, env) {
  const { viewport, before, editing } = env;
  const x = event.clientX, y = event.clientY;
  const exclude = editing ? [editing] : [];
  if (kind === 'line') {
    const mark = pickMark(x, y, { kinds: ['axis'], exclude });
    // A construction axis drawn along (or across) a straight edge: the nearer of the two on screen wins.
    const edge = env.pickEdge(x, y);
    const edgeFirst = mark && edge && edge.points.length === 6 && screenDistance(x, y, edge.points) < mark.distance;
    if (mark && !edgeFirst) return { kind, ref: { construction: mark.id }, hover: { construction: mark.id } };
    if (edgeFirst) return null; // the caller's edge pick takes it
    const sketched = pickSketch(x, y, { kinds: ['line'] });
    if (sketched) return { kind, ref: { sketchLine: { sketch: sketched.sketch, entity: sketched.entity } }, hover: { samples: sketched.samples } };
    return null;
  }
  if (kind === 'point') {
    const mark = pickMark(x, y, { kinds: ['point'], exclude });
    if (mark) return { kind, ref: { construction: mark.id }, hover: { construction: mark.id } };
    const vertex = viewport.pickVertex(x, y);
    if (vertex) return { kind, ref: vertexReference(vertex.point, before, { moved: vertex.moved }), hover: { point: vertex.point }, body: vertex.body };
    const sketched = pickSketch(x, y, { kinds: ['point'] });
    if (sketched) return { kind, ref: { sketchPoint: { sketch: sketched.sketch, point: sketched.point } }, hover: { point: sketched.world } };
    return null;
  }
  if (kind === 'path') {
    const edge = env.pickEdge(x, y);
    if (edge && edge.points.length === 6) return { kind, ref: edgeReference(edge.a, edge.b, before, { moved: edge.moved }), hover: { edge } };
    if (edge) {
      const circle = (!edge.moved && circleReference(edge.points, before)) || curveFromSamples(edge.points, edge.body);
      if (circle) return { kind, ref: circle, hover: { edge } };
    }
    const sketched = pickSketch(x, y, { kinds: ['curve', 'line'] });
    if (sketched) return { kind, ref: { sketchCurve: { sketch: sketched.sketch, entity: sketched.entity } }, hover: { samples: sketched.samples } };
    return null;
  }
  if (kind === 'center') {
    const edge = env.pickEdge(x, y);
    if (edge && edge.points.length > 6) {
      const circle = (!edge.moved && circleReference(edge.points, before)) || curveFromSamples(edge.points, edge.body);
      if (circle) return { kind, ref: circle, hover: { edge } };
    }
    const sketched = pickSketch(x, y, { kinds: ['center'] });
    if (sketched) return { kind, ref: { sketchCurve: { sketch: sketched.sketch, entity: sketched.entity } }, hover: { samples: sketched.samples } };
    const face = viewport.pickFace(x, y);
    if (face && ['sphere', 'torus'].includes(face.axis?.kind)) {
      const ref = surfaceReference(face, before);
      if (ref) return { kind, ref, hover: { face } };
    }
    return null;
  }
  if (kind === 'revolved' || kind === 'cylinder') {
    const face = viewport.pickFace(x, y);
    if (!face || face.plane) return null;
    if (kind === 'cylinder' && !face.moved) {
      const point = viewport.pickPoint(x, y);
      const ref = point && cylinderReference(point, before);
      if (ref) return { kind, ref, hover: { face } };
    }
    const wanted = kind === 'cylinder' ? ['cylinder'] : ['cylinder', 'cone', 'torus'];
    if (!wanted.includes(face.axis?.kind)) return null;
    const ref = surfaceReference(face, before);
    return ref ? { kind, ref, hover: { face } } : null;
  }
  if (kind === 'facepoint') {
    const support = viewport.pickSupport(x, y);
    if (!support) return null;
    const ref = support.kind === 'origin' ? { origin: support.name } : support.kind === 'construction' ? { construction: support.id }
      : support.face.ref ? { face: support.face.ref } : { frame: support.face.plane };
    const plane = support.kind === 'face' ? support.face.plane : env.resolvePlane(ref);
    const at = plane && viewport.pointOnPlane(x, y, plane);
    if (!at) return null;
    const round = (value) => Math.round(value * 1e6) / 1e6 + 0;
    // A point on a named face stores the face's name (the slot's `refNames` entry). The kernel then brings the stored plane up to date
    // with the face's plane and keeps the stored point (`at`, in the plane's own coordinates): the axis follows the face along its
    // normal and turns with it, but does not follow the face sliding within its plane (a face moved or resized sideways leaves the
    // axis where it was, which may then be off the face).
    const name = support.kind === 'face' && !support.face.ref && ref.frame ? storedFaceName(support.face.name, support.face.body) : null;
    return { kind, ref: { plane: ref, at: at.map(round) }, hover: support.kind === 'face' ? { face: support.face } : support.kind === 'origin' ? { origin: support.name } : { construction: support.id }, ...(name ? { name } : {}) };
  }
  return null;
}

// Marks for the viewport: every visible axis and point of the resolved document, and the live one being made.
//   resolved: the resolved geometry features; status(id) -> 'normal' | 'hover' | 'selected'; hidden: Set of ids
//   live: the resolved draft axis or point (drawn 'live' in place of its accepted self), or null
export function constructionMarks({ resolved, live = null, focus = [0, 0, 0], size = 40, hidden = new Set(), status = () => 'normal' }) {
  const marks = [];
  const add = (feature, state) => {
    if (feature.type === 'axis' && feature.line) {
      const [a, b] = axisSegment(feature, focus, size);
      marks.push({ id: feature.id, kind: 'axis', a, b, state });
    } else if (feature.type === 'point' && feature.xyz) marks.push({ id: feature.id, kind: 'point', point: feature.xyz, state });
  };
  for (const feature of resolved) {
    if (!isAxisOrPoint(feature) || hidden.has(feature.id) || feature.id === live?.id) continue;
    add(feature, status(feature.id));
  }
  if (live && isAxisOrPoint(live)) add(live, 'live');
  return marks;
}
