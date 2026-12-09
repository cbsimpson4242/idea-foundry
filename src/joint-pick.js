// Joint origin snaps under the pointer, as Fusion's Joint offers them: vertices and edge midpoints (Z along the edge), circle and arc
// centres (Z along the circle's axis), face centres (Z along a flat face's normal, or the axis of a cylindrical face), construction
// points and axes, and stored Joint Origins. Every snap is built from the kernel's exact topology records (edge and face indices),
// so the joint re-resolves it on every rebuild (joint-kernel.js). Pure apart from the viewport it is handed.
import { centerRef, edgeLineRef, faceCenterRef, faceRefOf, midpointRef, vertexRef } from './move-pick.js';
import { constructionPickCandidates } from './move-construction-adapter.js';

const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) <= 1e-9 * Math.max(1, Math.abs(value)));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const length = Math.hypot(...a) || 1; return a.map((value) => value / length); };
const edgesOf = (mesh) => (mesh?.selectionEdges?.length ? mesh.selectionEdges : mesh?.edges ?? []).filter((edge) => Number.isInteger(edge.index) && Number.isInteger(edge.n));

// { point, dir, label, body, origin } for every point snap of the model and the joint origins.
export function snapCandidates(mesh, { origins = [], name = (id) => id } = {}) {
  const found = [];
  const seen = new Set();
  const push = (point, origin, label, dir) => {
    const key = `${label}|${origin.point?.body ?? ''}|${point.map((value) => value.toFixed(6)).join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ point: [...point], origin, label, dir: dir ? unit(dir) : [0, 0, 1], body: origin.point?.body ?? origin.axis?.body ?? null });
  };
  for (const edge of edgesOf(mesh)) {
    const line = edgeLineRef(edge);
    const closed = same(edge.a, edge.b);
    if (edge.circle) push(edge.circle.center, { kind: 'snap', point: centerRef(edge), axis: line }, 'Circle centre', edge.circle.axis);
    for (const point of closed ? [edge.a] : [edge.a, edge.b]) push(point, { kind: 'snap', point: vertexRef(edge, point), ...(line ? { axis: line } : {}) }, 'Vertex', line?.at.dir);
    if (!closed) push(edge.m, { kind: 'snap', point: midpointRef(edge), ...(line ? { axis: line } : {}) }, 'Edge midpoint', line?.at.dir);
  }
  for (const item of constructionPickCandidates()) {
    if (item.kind === 'point') push(item.point, { kind: 'snap', point: { kind: 'construction-point', construction: item.id, at: [...item.point] } }, 'Construction point');
  }
  for (const item of origins) if (item.frame) push(item.frame.origin, { kind: 'joint-origin', construction: item.id }, name(item.id), item.frame.z);
  return found;
}

// The snap a face gives: its centre, with Z along a flat face's normal or a cylindrical face's axis (through the point of the axis
// nearest the face centre).
export function faceSnap(mesh, face) {
  if (!face) return null;
  const center = faceCenterRef(mesh, face);
  if (!center) return null;
  const plane = faceRefOf(mesh, face);
  if (plane) return { point: [...face.center], origin: { kind: 'snap', point: center, axis: plane }, label: 'Face centre', dir: plane.at.normal, body: face.body };
  const axis = face.axis && ['cylinder', 'cone'].includes(face.axis.kind) ? face.axis : null;
  if (axis) {
    const dir = unit(axis.dir);
    const foot = axis.point.map((value, i) => value + dir[i] * dot(sub(face.center, axis.point), dir));
    const ref = { kind: 'face-axis', body: face.body, face: face.index, n: center.n, at: { point: foot, dir } };
    return { point: foot, origin: { kind: 'snap', axis: ref }, label: 'Cylinder axis', dir, body: face.body };
  }
  return { point: [...face.center], origin: { kind: 'snap', point: center }, label: 'Face centre', dir: [0, 0, 1], body: face.body };
}

// What a click takes: a point snap within reach on screen, a construction axis, else the face under the pointer.
// A point snap behind the surface under the pointer (a hidden corner that happens to project next to it) is not taken.
function hidden(viewport, x, y, point) {
  const depth = viewport.pickDepth?.(x, y);
  if (!Number.isFinite(depth)) return false;
  const ray = viewport.ray(x, y);
  const along = dot(sub(point, ray.origin), ray.direction);
  return along > depth + Math.max(0.5, depth * 0.01);
}
export function pickSnap(viewport, mesh, event, options = {}) {
  const { clientX: x, clientY: y } = event;
  const found = viewport.pickInspectPoint(snapCandidates(mesh, options), x, y, 10);
  if (found?.origin === true) return { point: [0, 0, 0], origin: { kind: 'snap', point: { kind: 'origin' } }, label: 'Origin', dir: [0, 0, 1], body: null };
  if (found && !hidden(viewport, x, y, found.point)) return found;
  for (const item of constructionPickCandidates()) {
    if (item.kind !== 'axis') continue;
    const [a, b] = [viewport.project(item.a), viewport.project(item.b)];
    const rect = viewport.canvas?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const px = x - rect.left, py = y - rect.top;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / ((dx * dx + dy * dy) || 1)));
    if (Math.hypot(a.x + dx * t - px, a.y + dy * t - py) <= 6) {
      const dir = unit(sub(item.b, item.a));
      return { point: [...item.a], origin: { kind: 'snap', axis: { kind: 'construction-axis', construction: item.id, at: { point: [...item.a], dir } } }, label: 'Construction axis', dir, body: null };
    }
  }
  return faceSnap(mesh, viewport.pickFace(x, y));
}
// The planar face under the pointer as a plane reference (Between Two Faces).
export function pickPlane(viewport, mesh, event) {
  const face = viewport.pickFace(event.clientX, event.clientY);
  const ref = face && faceRefOf(mesh, face);
  return ref ? { ref, point: [...face.center], body: face.body } : null;
}
