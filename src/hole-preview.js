// Create > Hole, what the canvas shows while a hole is being made (Fusion's Hole preview), worked out in the browser from hole.js's
// exact half-section, with no kernel. Pure maths, no DOM, no three.js.
//
//   * The ghost: the removed volume of every hole, drawn translucent through the material (Fusion's reddish cut preview): the
//     half-section revolved round each hole's axis, the drill point, counterbore or countersink and the real depth included.
//     holeGhost() returns its triangles and the circles where its faces meet (the rim on the face, shoulders, the drill point's
//     base). It is the same section the kernel revolves into the OCCT cutter (create-kernel.js holeCutter), at the same depth.
//   * The instant cut (instant-preview.js's contract): while the exact OCCT preview of the current values is not on screen (a drag
//     of the centre or the depth arrow, a typed value), the model before the hole is drawn with each hole cut away exactly per
//     fragment (instant-clip.js regions: the section split into triangles fanned from its first point, each revolved round the
//     axis) and the hole's walls, shoulders and drill point drawn in from the inside, so the opening and its inside move with the
//     pointer. buildHoleProxy() returns it, or null when it cannot be drawn (more than MAX_INSTANT_REGIONS triangles in all).
//
// Each hole is { origin (on the face or sketch plane), direction (unit, into the material unless flipped) }. The bore depth of a
// candidate is holePreviewDepth(): its Distance; for To, where the axis meets the object's plane; for All, past the far side of
// the model's box (as the kernel does). Limits of the instant cut (the exact preview that follows is always right): the walls are
// drawn wherever the hole runs, so a hole breaking out of the side of a body shows its walls there until the exact preview arrives;
// a hole running past the model's far side along its axis is cut through and its walls end at the model's box.
import { holeSection } from './hole.js';
import { MAX_INSTANT_REGIONS, REGION_TYPE, packRegions } from './instant-preview.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? scale(a, 1 / l) : a; };
// The same in-plane direction the kernel starts its revolve from (any is right: the solid is round).
const perpendicular = (axis) => unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));

// How far above the face the instant cut reaches (the cutter's own margin is 0.01 mm): enough to open the face whatever the
// depth buffer's precision, never enough to reach anything else.
export const PROXY_MARGIN = 0.05;
const CHORD_TOLERANCE = 0.01; // mm of chord sag, as fine as the kernel's tessellation of small circles
const BARYCENTRIC_SLACK = 1e-4;

// The number of facets round a circle of `radius`.
export function segmentsFor(radius) {
  if (!(radius > 0)) return 32;
  return Math.max(32, Math.min(128, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - CHORD_TOLERANCE / radius)))));
}

// The axis-aligned box of a display mesh's vertices: [min, max], or null for an empty mesh.
export function meshBounds(mesh) {
  const vertices = mesh?.vertices;
  if (!vertices?.length) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < vertices.length; at += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = vertices[at + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return [min, max];
}
// How far along `direction` from `origin` the box reaches (its farthest corner), or -Infinity without a box.
export function reachAlong(bounds, origin, direction) {
  if (!bounds) return -Infinity;
  const [min, max] = bounds;
  let reach = -Infinity;
  for (let i = 0; i < 8; i++) {
    const corner = [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
    reach = Math.max(reach, dot(sub(corner, origin), direction));
  }
  return reach;
}

// The bore depth the kernel will use for this hole (create-kernel.js holeDepth), or null when it cannot be told here (a To object
// whose plane is not known, parallel to the hole or behind it; All with no material ahead). `objectPlane`: { origin, normal } of
// the To object; `bounds`: meshBounds of the model the hole cuts.
export function holePreviewDepth(hole, axis, { objectPlane = null, bounds = null } = {}) {
  if (hole.extent === 'distance') return hole.depth > 0 ? hole.depth : null;
  if (hole.extent === 'object') {
    if (!objectPlane) return null;
    const n = unit(objectPlane.normal);
    const facing = dot(axis.direction, n);
    if (Math.abs(facing) < 1e-9) return null;
    const depth = dot(sub(objectPlane.origin, axis.origin), n) / facing;
    return depth > 1e-6 ? depth : null;
  }
  const reach = reachAlong(bounds, axis.origin, axis.direction);
  return reach > 1e-6 ? reach + 1 : null;
}

// A circle of `radius` round `centre` in the plane perpendicular to `direction`, as line segments [x0,y0,z0, x1,y1,z1, ...].
function circleSegments(centre, direction, radius, count, out) {
  const x = perpendicular(direction), y = cross(direction, x);
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2, b = ((k + 1) / count) * Math.PI * 2;
    out.push(...add(centre, add(scale(x, Math.cos(a) * radius), scale(y, Math.sin(a) * radius))));
    out.push(...add(centre, add(scale(x, Math.cos(b) * radius), scale(y, Math.sin(b) * radius))));
  }
}
// The radius of the section where it crosses depth z (the widest crossing), for the rim on the face.
function radiusAt(section, z) {
  let best = 0;
  for (let i = 0; i < section.length; i++) {
    const [r0, z0] = section[i], [r1, z1] = section[(i + 1) % section.length];
    if ((z0 - z) * (z1 - z) > 0 || z0 === z1) continue;
    const t = (z - z0) / (z1 - z0);
    best = Math.max(best, r0 + (r1 - r0) * t);
  }
  return best;
}

// One surface band per section edge off the axis: the edge [ρ, z] → [ρ, z] revolved round the axis in `count` steps. `inward`:
// the triangles face into the hole (the instant cut's walls, seen from inside the hole), else out of it (the ghost).
function revolveEdge(axis, x, y, p, q, count, inward, positions, normals) {
  const point = ([rho, z], angle) => add(axis.origin, add(scale(axis.direction, z), add(scale(x, Math.cos(angle) * rho), scale(y, Math.sin(angle) * rho))));
  // The edge's outward normal in the section (away from the hole's inside): the section runs out from the axis at the top, down the
  // wall and back to the axis at the bottom, so its inside is on the edge's left in (ρ, z) with z down: outward is (dz, -dρ).
  const dr = q[0] - p[0], dz = q[1] - p[1];
  const length = Math.hypot(dr, dz) || 1;
  const outward = [dz / length, -dr / length];
  const normalAt = (angle) => {
    const radial = add(scale(x, Math.cos(angle)), scale(y, Math.sin(angle)));
    const n = add(scale(radial, outward[0]), scale(axis.direction, outward[1]));
    return inward ? scale(n, -1) : n;
  };
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2, b = ((k + 1) / count) * Math.PI * 2;
    const quad = [[point(p, a), normalAt(a)], [point(q, a), normalAt(a)], [point(q, b), normalAt(b)], [point(p, b), normalAt(b)]];
    for (const [i, j, l] of [[0, 1, 2], [0, 2, 3]]) {
      let tri = [quad[i], quad[j], quad[l]];
      // Wind each triangle so it faces along its normal.
      const facing = dot(cross(sub(tri[1][0], tri[0][0]), sub(tri[2][0], tri[0][0])), add(tri[0][1], add(tri[1][1], tri[2][1])));
      if (Math.abs(facing) < 1e-30) continue; // a degenerate sliver at the axis
      if (facing < 0) tri = [tri[0], tri[2], tri[1]];
      for (const [position, normal] of tri) { positions.push(...position); normals.push(...normal); }
    }
  }
}
const onAxis = (p, q) => p[0] <= 1e-12 && q[0] <= 1e-12;

// The ghost of every hole: { positions, normals, lines, holes: [{ origin, direction, depth, tip }] } (Float32Arrays), or null when
// there is nothing to draw. `depths[i]` is hole i's bore depth (holePreviewDepth).
export function holeGhost(hole, axes, depths) {
  const positions = [], normals = [], lines = [], holes = [];
  axes.forEach((axis, index) => {
    const depth = depths[index];
    if (!(depth > 0)) return;
    let section;
    try { section = holeSection(hole, depth, 0); } catch { return; }
    if (!section.every(([rho, z]) => Number.isFinite(rho) && Number.isFinite(z))) return;
    const widest = Math.max(...section.map(([rho]) => rho));
    const count = segmentsFor(widest);
    const x = perpendicular(axis.direction), y = cross(axis.direction, x);
    for (let i = 0; i < section.length; i++) {
      const p = section[i], q = section[(i + 1) % section.length];
      if (!onAxis(p, q) && Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-12) revolveEdge(axis, x, y, p, q, count, false, positions, normals);
    }
    // Circles where the faces meet: every corner of the section off the axis (the rim on the face is the first).
    for (const [rho, z] of section) if (rho > 1e-9) circleSegments(add(axis.origin, scale(axis.direction, z)), axis.direction, rho, count, lines);
    holes.push({ origin: [...axis.origin], direction: [...axis.direction], depth, tip: section.at(-1)[1] - depth });
  });
  if (!holes.length) return null;
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), lines: new Float32Array(lines), holes };
}

// The fan of a section from its first point (on the axis, above the face): [[corner, T1, T2], ...] with every triangle turning
// the same way, or null when the section is not star-shaped from that point (no hole section of hole.js is).
export function sectionFan(section) {
  const fan = [];
  const corner = section[0];
  let sign = 0;
  for (let i = 1; i + 1 < section.length; i++) {
    const a = section[i], b = section[i + 1];
    const turn = (a[0] - corner[0]) * (b[1] - corner[1]) - (a[1] - corner[1]) * (b[0] - corner[0]);
    if (Math.abs(turn) < 1e-12) continue;
    if (sign && Math.sign(turn) !== sign) return null;
    sign = Math.sign(turn);
    fan.push([corner, a, b]);
  }
  return fan.length ? fan : null;
}

// The instant-clip region (instant-preview.js, type circle) that is the triangle [corner, T1, T2] of a section revolved round
// `axis`: a point at radius ρ from the axis and depth z is inside when its barycentric weights in the triangle are all >= 0.
export function revolvedRegion(axis, [corner, t1, t2]) {
  const origin = add(axis.origin, scale(axis.direction, corner[1]));
  const A = [t1[0] - corner[0], t1[1] - corner[1]], B = [t2[0] - corner[0], t2[1] - corner[1]];
  const det = A[0] * B[1] - B[0] * A[1];
  if (Math.abs(det) < 1e-18) return null;
  // (x, z) = tau0·A + tau2·B with x = ρ − ρ(corner) and z from the corner: tau0 = (B.z·x − B.x·z)/det, tau2 = (−A.z·x + A.x·z)/det.
  const g0 = [B[1] / det, -B[0] / det], g2 = [-A[1] / det, A[0] / det];
  const bound = Math.max(...[corner, t1, t2].map(([rho, z]) => Math.hypot(rho, z - corner[1]))) * (1 + 1e-6) + 1e-6;
  return { type: REGION_TYPE.circle, origin, dir: [...axis.direction], radius: corner[0], g0, g2, e0: BARYCENTRIC_SLACK, e2: BARYCENTRIC_SLACK, c: 0, bound };
}

// The instant cut of every hole over `base` (the model before the hole): { kind: 'hole', body: null, count, regions, surface,
// lines } for viewport.setInstantPreview, or null. Every body is cut (a hole cuts each body its cutters reach).
export function buildHoleProxy(base, hole, axes, depths) {
  if (!base || !axes.length) return null;
  const bounds = meshBounds(base);
  const regions = [], positions = [], normals = [], own = [], linePositions = [], lineOwn = [];
  for (let index = 0; index < axes.length; index++) {
    const axis = axes[index];
    let depth = depths[index];
    if (!(depth > 0)) return null;
    // Past the model's far side the hole is open: cut it through and end its walls there (no floor in the air).
    let open = hole;
    const reach = reachAlong(bounds, axis.origin, axis.direction);
    let section = holeSection(hole, depth, PROXY_MARGIN);
    if (Number.isFinite(reach) && section.at(-1)[1] > reach) {
      open = { ...hole, extent: 'all' };
      depth = Math.max(reach, 1e-3) + PROXY_MARGIN;
      section = holeSection(open, depth, PROXY_MARGIN);
    }
    if (!section.every(([rho, z]) => Number.isFinite(rho) && Number.isFinite(z))) return null;
    const fan = sectionFan(section);
    if (!fan || regions.length + fan.length > MAX_INSTANT_REGIONS) return null;
    const first = regions.length;
    for (const triangle of fan) {
      const region = revolvedRegion(axis, triangle);
      if (!region) return null;
      regions.push(region);
    }
    const widest = Math.max(...section.map(([rho]) => rho));
    const count = segmentsFor(widest);
    const x = perpendicular(axis.direction), y = cross(axis.direction, x);
    // Each fan triangle's outer edge [T1, T2] is a face of the hole: the wall, a shoulder, the drill point. The section's first
    // edge (above the face) is no triangle's outer edge; a through hole's open end in the air is not drawn.
    fan.forEach(([, a, b], k) => {
      const tag = first + k + 1;
      const isOpenEnd = open.extent === 'all' && b === section.at(-1) && a === section.at(-2);
      if (isOpenEnd || onAxis(a, b)) return;
      const before = positions.length;
      revolveEdge(axis, x, y, a, b, count, true, positions, normals);
      for (let at = before; at < positions.length; at += 3) own.push(tag);
    });
    // The rim where the hole meets the face, and every shoulder below it, as lines (the model's own crease lines are cut away).
    const rim = radiusAt(section, 0);
    const circles = [[rim, 0], ...section.filter(([rho, z]) => rho > 1e-9 && z > 1e-9)];
    for (const [rho, z] of circles) {
      const before = linePositions.length;
      circleSegments(add(axis.origin, scale(axis.direction, z)), axis.direction, rho, count, linePositions);
      // A circle lies on the outer edge of the fan triangle whose edge holds it; the first one whose edge spans its depth.
      const holder = fan.findIndex(([, a, b]) => (a[1] - z) * (b[1] - z) <= 1e-12 && Math.max(a[0], b[0]) >= rho - 1e-9);
      for (let at = before; at < linePositions.length; at += 3) lineOwn.push(first + Math.max(0, holder) + 1);
    }
  }
  return {
    kind: 'hole', body: null, count: regions.length, regions: packRegions(regions), poly: null,
    surface: { positions: new Float32Array(positions), normals: new Float32Array(normals), own: new Float32Array(own) },
    lines: { positions: new Float32Array(linePositions), own: new Float32Array(lineOwn) },
  };
}
