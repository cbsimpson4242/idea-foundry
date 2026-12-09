// Geometry and picking decisions of the Move gizmo (move-gizmo.js), pure: no DOM, no camera. Everything is in screen pixels
// except the view direction and the 3D axes, which are unit world vectors.
// Inside is move, outside is rotate: the arrows and plane squares sit within `inner` of the pivot, the rotation rings on a
// circle of radius `ring` around them, each drawn as the half of its circle that faces the camera, so the three read as the
// outline of a ball. A handle seen so nearly end-on or edge-on that it cannot be dragged meaningfully is faded and leaves the
// picking, and the pointer takes the nearest pickable handle within a tolerance, not whichever happens to be drawn on top.
export const GIZMO = {
  ring: 118, // rotation ring radius
  inner: 96, // the translate zone: rings are not picked inside it while the translate handles are shown
  arrow: 86, // arrow tip
  head: 16, // arrowhead length and half width
  headHalf: 7,
  arrowStart: 9, // the shaft starts clear of the pivot ring
  plane: [26, 46], // a plane square spans this along both of its in-plane axes
  pivot: 6, // pivot ring radius
  // How far from a handle's drawn geometry the pointer still takes it, and how near counts as on it (the drawn stroke or head):
  // between handles the pointer is on, the one drawn on top wins (an arrow over a square it crosses), else the nearer.
  tolerance: { axis: 13, plane: 8, rotate: 12 },
  core: { axis: 4, plane: 0, rotate: 4 },
  // Below these a handle is faded and not picked. An arrow: its screen length over its full length (0.3: within about 17° of
  // pointing at or away from the camera). A plane square: |normal · view| (0.25: within about 14° of edge-on). A ring:
  // |normal · view| (0.2: within about 12° of edge-on).
  fade: { axis: 0.3, plane: 0.25, rotate: 0.2 },
  // A ring turning face-on widens from the half facing the camera to the whole circle (the whole of it is then on the ball's
  // outline): from 180° at |normal · view| = 0.8 to 360° at 0.95.
  full: [0.8, 0.95],
};
const DEG = 180 / Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp01 = (value) => Math.max(0, Math.min(1, value));
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// How squarely a plane square or a ring (about `normal`) faces a camera looking along `view`: 1 face-on, 0 edge-on.
export const facing = (normal, view) => Math.abs(dot(normal, view));
// How much of an arrow shows: its drawn screen length over its full length (1 square to the view, 0 pointing at the camera).
export const arrowShowing = (origin, tip, length = GIZMO.arrow) => gap(origin, tip) / length;
// Whether a handle measured as above can be dragged from this view (otherwise it is faded and not picked).
export const usable = (kind, measure) => measure >= GIZMO.fade[kind];

// The part of the ring about `normal` (angles in degrees in its plane basis [u, v], u × v = normal) to draw for a camera looking
// along `view` (unit, eye towards the pivot; for an orthographic camera its forward direction): the half nearest the eye, centred
// on the ring's point nearest the eye, widening to the whole circle as the ring turns face-on. -> { from, to }, to - from in
// [180, 360].
export function ringArc(normal, [u, v], view) {
  const along = dot(view, normal);
  const w = view.map((value, axis) => value - along * normal[axis]);
  const span = 180 + 180 * clamp01((Math.abs(along) - GIZMO.full[0]) / (GIZMO.full[1] - GIZMO.full[0]));
  if (Math.hypot(...w) < 1e-9) return { from: 0, to: 360 };
  // (p - c) · view is least, so p nearest the eye, opposite the view's in-plane part.
  const middle = Math.atan2(-dot(w, v), -dot(w, u)) * DEG;
  return { from: middle - span / 2, to: middle + span / 2 };
}
// Angles from `from` to `to` (degrees) in steps of at most `step`, both ends included.
export function sweepAngles(from, to, step = 4) {
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / step));
  return Array.from({ length: count + 1 }, (_, index) => from + (to - from) * index / count);
}

// A polyline of screen points split by the circle of radius `inner` about `centre`: the runs outside it (`outer`) and inside it
// (`inside`), cut where they cross it so the two sets meet.
export function splitRuns(points, centre, inner) {
  const outer = [];
  const inside = [];
  let run = null;
  let out = null;
  points.forEach((point, index) => {
    const here = gap(point, centre) >= inner;
    if (run && here !== out) {
      // Where the segment from the last point crosses the circle (by its radius, linearly: the samples are close).
      const last = points[index - 1];
      const r0 = gap(last, centre), r1 = gap(point, centre);
      const t = Math.abs(r1 - r0) > 1e-9 ? (inner - r0) / (r1 - r0) : 0.5;
      const cut = { x: last.x + (point.x - last.x) * t, y: last.y + (point.y - last.y) * t };
      run.push(cut);
      (out ? outer : inside).push(run);
      run = [cut];
    }
    if (!run) run = [];
    out = here;
    run.push(point);
  });
  if (run?.length) (out ? outer : inside).push(run);
  return { outer: outer.filter((list) => list.length > 1), inside: inside.filter((list) => list.length > 1) };
}

// The drawn parts of an arrow from `origin` to `tip` (screen points): the shaft from clear of the pivot to the head's base, the
// head, and the segment whose neighbourhood picks it (it starts a tolerance further out, so the pivot itself picks nothing).
export function arrowParts(origin, tip) {
  const length = gap(origin, tip);
  const dir = length > 1e-9 ? { x: (tip.x - origin.x) / length, y: (tip.y - origin.y) / length } : { x: 1, y: 0 };
  const along = (distance) => ({ x: origin.x + dir.x * distance, y: origin.y + dir.y * distance });
  const head = Math.min(GIZMO.head, length * 0.45);
  const base = along(length - head);
  const start = along(Math.min(GIZMO.arrowStart, length - head));
  const half = Math.min(GIZMO.headHalf, head * 0.5);
  return {
    dir, start, base,
    head: [tip, { x: base.x - dir.y * half, y: base.y + dir.x * half }, { x: base.x + dir.y * half, y: base.y - dir.x * half }],
    grip: [along(Math.min(GIZMO.arrowStart + GIZMO.tolerance.axis, length)), tip],
  };
}

export function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 1e-12 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
export const polylineDistance = (p, list) => {
  if (list.length === 1) return gap(p, list[0]);
  let best = Infinity;
  for (let index = 1; index < list.length; index++) best = Math.min(best, segmentDistance(p, list[index - 1], list[index]));
  return best;
};
// 0 inside the polygon, else the distance to its outline.
export function polygonDistance(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside ? 0 : polylineDistance(p, [...polygon, polygon[0]]);
}
// Distance from `p` to a pickable handle: { kind: 'axis', grip: [a, b] }, { kind: 'plane', polygon } or { kind: 'rotate', runs }.
export function handleDistance(p, handle) {
  if (handle.kind === 'axis') return segmentDistance(p, ...handle.grip);
  if (handle.kind === 'plane') return polygonDistance(p, handle.polygon);
  return Math.min(Infinity, ...handle.runs.map((run) => polylineDistance(p, run)));
}

// Which handle a press at `p` takes, of the pickable `handles` ({ id, kind, ... } as handleDistance reads them), or null: the
// nearest within its kind's tolerance, measured from the edge of what is drawn (`core`). Rings are not taken within `inner` of
// the pivot `centre` (pass 0 when no translate handles are shown). On a tie (within half a pixel, so also when the pointer is on
// two handles at once) translation wins inside `inner`, an arrow before a square, and rotation outside it.
const TIE_PX = 0.5;
const RANK = { inside: { axis: 0, plane: 1, rotate: 2 }, outside: { rotate: 0, axis: 1, plane: 2 } };
export function pickHandle(p, centre, handles, inner = GIZMO.inner) {
  const zone = gap(p, centre) < inner ? 'inside' : 'outside';
  let best = null;
  for (const handle of handles) {
    if (handle.kind === 'rotate' && zone === 'inside') continue;
    const raw = handleDistance(p, handle);
    if (!(raw <= GIZMO.tolerance[handle.kind])) continue;
    const distance = Math.max(0, raw - GIZMO.core[handle.kind]);
    const rank = RANK[zone][handle.kind];
    if (!best || distance < best.distance - TIE_PX || (distance <= best.distance + TIE_PX && rank < best.rank)) best = { id: handle.id, distance, rank };
  }
  return best?.id ?? null;
}

// The far ends of a 2D line through `point` along `dir` (unit), `reach` pixels each way: the guide drawn along a dragged axis.
export const guideLine = (point, dir, reach = 4000) => [
  { x: point.x - dir.x * reach, y: point.y - dir.y * reach }, { x: point.x + dir.x * reach, y: point.y + dir.y * reach },
];
