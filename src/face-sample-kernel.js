// Exact samples of a face shared by the namers that read a result face by face (shell-kernel.js shellNames, face-ops-names-kernel.js):
// points inside a face, its exact box, a point's distance from a box, and a face's analytic surface and a point's distance from it.
import { getOC } from 'replicad';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const center = (face) => { const point = face.center; try { return point.toTuple(); } finally { point.delete(); } };

// Up to `count` points inside a face (on it, within its boundary; `onFace(p)`: the face's distance tool): the middle of its
// parameter range, then a grid over them, or for a narrow flat face no grid point lands on (a rim round an opening), a step in from the middle
// of each edge, across the face.
export function innerPoints(face, onFace, count = 3) {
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
export function exactBox(face) {
  const oc = getOC();
  const box = new oc.Bnd_Box();
  try {
    oc.BRepBndLib.AddOptimal(face.wrapped, box, false, false);
    if (box.IsVoid()) return null;
    const low = box.CornerMin(), high = box.CornerMax();
    try { return [[low.X(), low.Y(), low.Z()], [high.X(), high.Y(), high.Z()]]; } finally { low.delete(); high.delete(); }
  } catch { return null; } finally { box.delete(); }
}
export const boxDistance = ([low, high], p) => {
  const x = Math.max(low[0] - p[0], 0, p[0] - high[0]), y = Math.max(low[1] - p[1], 0, p[1] - high[1]), z = Math.max(low[2] - p[2], 0, p[2] - high[2]);
  return Math.sqrt(x * x + y * y + z * z);
};

// A face's surface when it is a plane, cylinder or sphere: { kind, ... } in plain numbers, or null (another surface).
export function analyticSurface(face) {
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
export function surfaceDistance(surface, p) {
  if (!surface) return null;
  if (surface.kind === 'plane') return Math.abs(dot(surface.n, p) - surface.d);
  if (surface.kind === 'cylinder') return Math.abs(offAxis(p, surface.at, surface.a) - surface.r);
  return Math.abs(Math.hypot(...sub(p, surface.c)) - surface.r);
}
