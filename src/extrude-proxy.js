// The instant preview of an Extrude (face Extrude, sketch profile Extrude) and of a new Box or Cylinder (see instant-preview.js
// for the contract): what the result will roughly look like, worked out in the browser from the model before the step, with no
// kernel. Pure maths over the kernel mesh (three.js only for its polygon triangulation); no DOM.
//
// Every one of these commands sweeps a planar section (the profile, the face, the footprint) straight along the plane normal n
// over a height range [z0, z1], and Joins, Cuts or keeps the prism as a New Body. Two pictures:
//   * A face whose walls run parallel to n (the Press Pull case), joined outwards or cut inwards: that is exactly pushing the face
//     (face-proxy.js pushFaces), so the walls are lengthened or shortened and nothing is drawn over the model.
//   * Otherwise the prism itself (prismProxy). Join and New Body draw its walls and caps facing out: what lies inside the model
//     is hidden by the depth test, so the union looks right. Cut draws the tool from the inside (walls and floor facing into it)
//     and cuts the model away inside the prism exactly per fragment (an instant-clip.js prism region: the section's polygon edges
//     in the profile plane and the height range), so the hole opens and its walls and floor show; a wall of the tool that would
//     only double a wall of the model beside the face (a "continuation" wall, the box-top case) is not drawn, the model's own
//     wall being cut back instead.
// When the plane carries material right under the section (a face of the model there, `support`), the parts of a Join below it
// and the parts of a Cut above it are left out (they would be inside the model, or in the air above it). A Cut tool is also
// kept within the model's extent along n. A tool that reaches past the model sideways still draws its walls there (a limit).
//
// Not drawn (null: the exact preview shows, as before): Intersect, taper, Thin, From/To Object, All, a tilted start, more than
// MAX_PRISM_EDGES polygon edges in a cut, more than MAX_INSTANT_REGIONS sections in a cut.
import { ShapeUtils, Vector2 } from 'three';
import { MAX_INSTANT_REGIONS, REGION_TYPE, packPolygons, packRegions } from './instant-preview.js';
import { frameOf, samePlane } from './frames.js';
import { extrusionSides } from './extrude-options.js';
import { editedFaces, positionKey, pushFaces } from './face-proxy.js';

export const MAX_PRISM_EDGES = 1024;
const CREASE_COS = Math.cos((30 * Math.PI) / 180); // the viewport's crease angle
const CONTINUATION_COS = Math.cos((15 * Math.PI) / 180);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? scale(a, 1 / l) : a; };
const area2 = (points) => { let sum = 0; for (let i = 0; i < points.length; i++) { const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length]; sum += x0 * y1 - x1 * y0; } return sum / 2; };

// The height range along the profile normal (relative to the profile plane) a feature with Extrude options sweeps: [z0, z1], or
// null when it is not a plain straight sweep (taper, Thin, an object start or extent, All).
export function extrudeRange(feature) {
  if (!feature || feature.thin || feature.taper || feature.side2?.taper) return null;
  if (feature.start && feature.start.type !== 'offset') return null;
  const start = feature.start?.type === 'offset' ? feature.start.offset : 0;
  if (!Number.isFinite(start)) return null;
  let low = start, high = start;
  for (const side of extrusionSides(feature)) {
    if ((side.extent?.type ?? 'distance') !== 'distance' || side.sign === null || !Number.isFinite(side.length) || side.taper) return null;
    const end = start + side.sign * side.length;
    low = Math.min(low, end); high = Math.max(high, end);
  }
  return high - low > 1e-9 ? [low, high] : null;
}

// ---- Sections --------------------------------------------------------------------------------------------------------------
// A section in plane coordinates (u along the frame's right, v along its up): `edges` [[au, av, bu, bv], ...] with the inside on
// the left (outer loops counter-clockwise seen from +n, holes clockwise), `cont` per edge (null, or the height range [lo, hi] over
// which a wall of the model continues the edge's wall outwards, coplanar), and the `cap` triangulation (points, triangles, all
// counter-clockwise).
export function loopSection(outer, holes = []) {
  const ccw = (loop, want) => ((area2(loop) > 0) === want ? loop : loop.slice().reverse());
  const rings = [ccw(outer, true), ...holes.map((hole) => ccw(hole, false))];
  const edges = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) edges.push([...ring[i], ...ring[(i + 1) % ring.length]]);
  const triangles = ShapeUtils.triangulateShape(rings[0].map(([u, v]) => new Vector2(u, v)), rings.slice(1).map((ring) => ring.map(([u, v]) => new Vector2(u, v))));
  const points = rings.flat();
  return { edges, cont: edges.map(() => null), cap: { points, triangles: orient(points, triangles) } };
}
const orient = (points, triangles) => triangles.map(([a, b, c]) => {
  const [p, q, r] = [points[a], points[b], points[c]];
  return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) < 0 ? [a, c, b] : [a, b, c];
});

const CIRCLE_TOLERANCE = 0.02; // mm of chord sag, as fine as the kernel's tessellation
export function circleLoop(u, v, radius) {
  const count = Math.max(24, Math.min(256, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - CIRCLE_TOLERANCE / Math.max(radius, 1e-9))))));
  return Array.from({ length: count }, (_, index) => { const angle = (index / count) * Math.PI * 2; return [u + Math.cos(angle) * radius, v + Math.sin(angle) * radius]; });
}

// A flat face of the mesh as a section in `frame`: its own triangles as the cap, its boundary edges (used once among its triangles)
// as the edges, and for each edge the wall of the model beside it when that wall continues it outwards (parallel to n, coplanar).
export function faceSection(mesh, record, frame) {
  const { vertices, normals, triangles } = mesh;
  const { origin, right, up, normal: n } = frame;
  const point = (index) => [vertices[index * 3], vertices[index * 3 + 1], vertices[index * 3 + 2]];
  const uv = (p) => { const d = sub(p, origin); return [dot(d, right), dot(d, up)]; };
  const ids = new Map(), points = [], keys = [];
  const id = (index) => {
    const key = positionKey(vertices, index * 3);
    if (!ids.has(key)) { ids.set(key, points.length); points.push(uv(point(index))); keys.push(key); }
    return ids.get(key);
  };
  const tris = [];
  for (let at = record.start * 3; at < (record.start + record.count) * 3; at += 3) {
    const t = [id(triangles[at]), id(triangles[at + 1]), id(triangles[at + 2])];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    tris.push(t);
  }
  const cap = { points, triangles: orient(points, tris) };
  const directed = new Map();
  for (const [a, b, c] of cap.triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) directed.set(`${p},${q}`, [p, q]);
  const boundary = [...directed.values()].filter(([p, q]) => !directed.has(`${q},${p}`));
  // The walls beside the face: other faces of the body with vertices on the face's boundary positions.
  const offset = dot(n, origin);
  const reach = Math.max(1, Math.abs(offset));
  const byKey = new Map();
  for (const face of mesh.faces) {
    if (face === record || face.body !== record.body || !face.count) continue;
    let extent = null;
    for (let at = face.start * 3; at < (face.start + face.count) * 3; at++) {
      const index = triangles[at];
      const key = positionKey(vertices, index * 3);
      if (!ids.has(key) || Math.abs(dot(point(index), n) - offset) > 1e-4 * reach) continue;
      if (!extent) {
        extent = [Infinity, -Infinity];
        for (let k = face.start * 3; k < (face.start + face.count) * 3; k++) { const h = dot(point(triangles[k]), n) - offset; extent[0] = Math.min(extent[0], h); extent[1] = Math.max(extent[1], h); }
      }
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ face, extent, normal: [normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]] });
    }
  }
  const edges = [], cont = [];
  for (const [p, q] of boundary) {
    const [a, b] = [points[p], points[q]];
    edges.push([...a, ...b]);
    // Outwards from the face across this edge (the inside is on the left of a → b).
    const m = unit(add(scale(right, b[1] - a[1]), scale(up, a[0] - b[0])));
    const at = byKey.get(keys[p]) ?? [], bt = byKey.get(keys[q]) ?? [];
    const wall = at.find((x) => bt.some((y) => y.face === x.face) && [x, bt.find((y) => y.face === x.face)].every((w) => Math.abs(dot(w.normal, n)) < 1e-3 && dot(w.normal, m) > CONTINUATION_COS));
    cont.push(wall ? wall.extent : null);
  }
  return { edges, cont, cap };
}

// Which side of the profile plane the model's material is on right under a section: +1 when a face of the model lies in the plane
// facing along n over the section's centre (material below, at negative heights), -1 when one faces against n, 0 when none.
export function supportSide(mesh, frame, centre) {
  if (!mesh?.faces) return 0;
  const { normal: n } = frame;
  const world = add(add(frame.origin, scale(frame.right, centre[0])), scale(frame.up, centre[1]));
  const reach = Math.max(1, ...world.map(Math.abs));
  for (const face of mesh.faces) {
    if (!face.plane) continue;
    const other = frameOf(face.plane);
    const facing = dot(other.normal, n);
    if (Math.abs(Math.abs(facing) - 1) > 1e-6 || Math.abs(dot(sub(world, other.origin), other.normal)) > 1e-4 * reach) continue;
    const { min, max } = face.bounds ?? {};
    if (!min || world.some((value, axis) => value < min[axis] - 1e-4 * reach || value > max[axis] + 1e-4 * reach)) continue;
    return facing > 0 ? 1 : -1;
  }
  return 0;
}

// The model's extent along n from the frame's plane: [lowest, highest] height of its vertices.
export function heightSpan(mesh, frame) {
  const { normal: n, origin } = frame;
  const offset = dot(n, origin);
  let low = Infinity, high = -Infinity;
  const v = mesh?.vertices ?? [];
  for (let at = 0; at < v.length; at += 3) { const h = v[at] * n[0] + v[at + 1] * n[1] + v[at + 2] * n[2] - offset; if (h < low) low = h; if (h > high) high = h; }
  return low <= high ? [low, high] : [0, 0];
}

// The same sweep seen from the other side of the plane: normal and up reversed (right-handed still), heights negated.
function flipped(frame, sections, range) {
  const mirror = (section) => ({
    edges: section.edges.map(([au, av, bu, bv]) => [bu, -bv, au, -av]),
    cont: section.cont.map((c) => (c ? [-c[1], -c[0]] : null)),
    cap: { points: section.cap.points.map(([u, v]) => [u, -v]), triangles: section.cap.triangles.map(([a, b, c]) => [a, c, b]) },
  });
  return { frame: { ...frame, up: scale(frame.up, -1), normal: scale(frame.normal, -1) }, sections: sections.map(mirror), range: [-range[1], -range[0]] };
}

// ---- The prism --------------------------------------------------------------------------------------------------------------
// The prism of `sections` swept over `range` in `frame` with `operation`, drawn over `mesh` (the model before the step) as an
// instant-preview proxy. `support`: supportSide() of the sections (a face of the model under them), or 0.
export function prismProxy({ kind, mesh, frame, sections, range, operation, support = 0 }) {
  if (!['join', 'cut', 'new'].includes(operation) || !sections.length || !range) return null;
  if (support < 0) ({ frame, sections, range } = flipped(frame, sections, range));
  const material = support !== 0;
  const [z0, z1] = range;
  const cut = operation === 'cut';
  const span = cut ? heightSpan(mesh, frame) : null;
  let size = Math.max(1, ...frame.origin.map(Math.abs), Math.abs(z0), Math.abs(z1), ...(span ?? []).map(Math.abs));
  for (const section of sections) for (const [u, v] of section.cap.points) size = Math.max(size, Math.abs(u), Math.abs(v));
  const e = 2e-4 * size;
  if (cut && (sections.length > MAX_INSTANT_REGIONS || sections.reduce((n, s) => n + s.edges.length, 0) > MAX_PRISM_EDGES)) return null;
  // A Join entirely inside the material under it changes nothing that shows.
  if (operation === 'join' && material && z1 <= e) return { kind, body: null, count: 0, regions: new Float32Array(0), surface: emptySurface(), lines: emptyLines() };
  const inside = (z) => (material ? z < -e : true) && (!span || (z > span[0] + e && z < span[1] - e));
  const caps = operation === 'new' ? [true, true] : cut ? [inside(z0), inside(z1)] : [!material || z0 > e, true];
  const walls = operation === 'new' ? [z0, z1] : cut ? [Math.max(z0, span[0]), material ? Math.min(z1, 0) : Math.min(z1, span[1])] : [material ? Math.max(z0, 0) : z0, z1];
  const { origin, right, up, normal: n } = frame;
  const at = (u, v, z) => add(add(add(origin, scale(right, u)), scale(up, v)), scale(n, z));
  const surface = { positions: [], normals: [], own: [] };
  const lines = { positions: [], own: [] };
  const regions = [];
  // Facing out of the prism for Join and New Body, into it (the inside of the hole) for Cut.
  const facing = cut ? -1 : 1;
  sections.forEach((section, index) => {
    const tag = cut ? index + 1 : 0;
    const tri = (points, normals) => {
      const [p0, p1, p2] = points;
      const flip = dot(cross(sub(p1, p0), sub(p2, p0)), add(add(normals[0], normals[1]), normals[2])) < 0;
      for (const k of flip ? [0, 2, 1] : [0, 1, 2]) { surface.positions.push(...points[k]); surface.normals.push(...normals[k]); surface.own.push(tag); }
    };
    const line = (p, q) => { lines.positions.push(...p, ...q); lines.own.push(tag, tag); };
    // Caps.
    for (const [end, z, outward] of [[0, z0, -1], [1, z1, 1]]) {
      if (!caps[end]) continue;
      const normal = scale(n, outward * facing);
      for (const [a, b, c] of section.cap.triangles) tri([a, b, c].map((k) => at(...section.cap.points[k], z)), [normal, normal, normal]);
    }
    // Walls: per edge, the sweep's wall range less the part a wall of the model continues; smooth normals across gentle turns.
    const edgeNormal = section.edges.map(([au, av, bu, bv]) => unit(add(scale(right, bv - av), scale(up, au - bu))));
    const starts = new Map(), ends = new Map();
    const key = (u, v) => `${Math.round(u * 1e5)},${Math.round(v * 1e5)}`;
    section.edges.forEach(([au, av, bu, bv], k) => { starts.set(key(au, av), k); ends.set(key(bu, bv), k); });
    const vertexNormal = (k, which) => {
      const [au, av, bu, bv] = section.edges[k];
      const other = which === 0 ? ends.get(key(au, av)) : starts.get(key(bu, bv));
      if (other === undefined || dot(edgeNormal[k], edgeNormal[other]) < CREASE_COS) return edgeNormal[k];
      return unit(add(edgeNormal[k], edgeNormal[other]));
    };
    // A New Body's walls are its own whatever the model has beside them.
    const conts = operation === 'new' ? section.cont.map(() => null) : section.cont;
    const spans = section.edges.map((_, k) => subtract(walls, conts[k]));
    section.edges.forEach(([au, av, bu, bv], k) => {
      const na = scale(vertexNormal(k, 0), facing), nb = scale(vertexNormal(k, 1), facing);
      const cont = conts[k];
      for (const [lo, hi] of spans[k]) {
        const quad = [at(au, av, lo), at(bu, bv, lo), at(bu, bv, hi), at(au, av, hi)];
        tri([quad[0], quad[1], quad[2]], [na, nb, nb]);
        tri([quad[0], quad[2], quad[3]], [na, nb, na]);
        // A crease where the wall ends, unless a wall of the model carries on coplanar from there.
        if (!cont || Math.abs(lo - cont[1]) > e) line(at(au, av, lo), at(bu, bv, lo));
        if (!cont || Math.abs(hi - cont[0]) > e) line(at(au, av, hi), at(bu, bv, hi));
      }
      // Where a drawn cap meets a model wall that carries on (the floor of a cut box top), that edge is a crease too.
      for (const [end, z] of [[0, z0], [1, z1]]) {
        if (caps[end] && !spans[k].some(([lo, hi]) => Math.abs(lo - z) <= e || Math.abs(hi - z) <= e)) line(at(au, av, z), at(bu, bv, z));
      }
    });
    // Vertical creases at the section's corners, where both walls beside the corner are drawn.
    section.edges.forEach(([, , bu, bv], k) => {
      const next = starts.get(key(bu, bv));
      if (next === undefined || dot(edgeNormal[k], edgeNormal[next]) >= CREASE_COS) return;
      for (const [lo, hi] of spans[k]) for (const [lo2, hi2] of spans[next]) {
        const a = Math.max(lo, lo2), b = Math.min(hi, hi2);
        if (b - a > e) line(at(bu, bv, a), at(bu, bv, b));
      }
    });
    if (cut) {
      let radius = 0;
      for (const [u, v] of section.cap.points) radius = Math.max(radius, Math.hypot(u, v));
      const mid = (z0 + z1) / 2;
      regions.push({ type: REGION_TYPE.prism, origin, normal: n, right, up, z0, z1, tolerance: e, edges: section.edges, bound: Math.hypot(radius, (z1 - z0) / 2 + Math.abs(mid)) + 2 * e });
    }
  });
  const packed = packRegions(regions);
  return {
    kind, body: null, count: regions.length, regions: packed, poly: packPolygons(regions),
    surface: { positions: new Float32Array(surface.positions), normals: new Float32Array(surface.normals), own: new Float32Array(surface.own) },
    lines: { positions: new Float32Array(lines.positions), own: new Float32Array(lines.own) },
  };
}
// The interval [lo, hi] less `cut` (null: nothing), as a list of intervals longer than nothing.
function subtract([lo, hi], cut) {
  if (!(hi > lo)) return [];
  if (!cut) return [[lo, hi]];
  const out = [];
  if (cut[0] > lo) out.push([lo, Math.min(hi, cut[0])]);
  if (cut[1] < hi) out.push([Math.max(lo, cut[1]), hi]);
  return out.filter(([a, b]) => b - a > 1e-9);
}
const emptySurface = () => ({ positions: new Float32Array(0), normals: new Float32Array(0), own: new Float32Array(0) });
const emptyLines = () => ({ positions: new Float32Array(0), own: new Float32Array(0) });

// ---- Face Extrude -----------------------------------------------------------------------------------------------------------
// The faces of an extrude feature (the first and its extra faces), each { body, plane, faceRef, pivot }.
const extrudeFaces = (feature) => [{ body: feature.body, plane: feature.plane, faceRef: feature.faceRef, pivot: feature.pivot }, ...(feature.extraFaces ?? [])];

export function buildFaceExtrudeProxy(mesh, feature) {
  const range = extrudeRange(feature);
  if (!range || !['join', 'cut', 'new'].includes(feature.operation)) return null;
  const faces = extrudeFaces(feature);
  const records = faces.map((face) => editedFaces(mesh, face));
  if (records.some((list) => list.length !== 1)) return null;
  // Join outwards and Cut inwards of faces whose walls run along n is a push of each face (the Press Pull picture).
  if (feature.operation !== 'new') {
    const push = feature.operation === 'join' ? Math.max(range[1], 0) : Math.min(range[0], 0);
    const pushed = pushFaces(mesh, faces.map((face) => {
      const { normal } = frameOf(face.plane);
      return { face, normal, point: face.pivot.map((value, axis) => value + normal[axis] * push) };
    }));
    if (!pushed.reason) return { kind: 'extrude', count: 0, mesh: pushed };
  }
  // Otherwise the prism of each face (all in the first face's plane frame when they share it; else one proxy per plane is not
  // drawn: several planes fall back to the exact preview).
  const first = frameOf(faces[0].plane);
  if (faces.some((face) => !samePlane(face.plane, faces[0].plane, 1e-3))) return null;
  const sections = records.map(([record]) => faceSection(mesh, record, first));
  return prismProxy({ kind: 'extrude', mesh, frame: first, sections, range, operation: feature.operation, support: 1 });
}

// ---- Sketch profiles and faces together (a mixed Extrude) ---------------------------------------------------------------------
// The prism of the faces and of the sketch profiles (`plane`, `profiles` as for a sketch profile Extrude) swept together, when they
// all lie in one plane facing one way (a sketch on the face, say) and every profile has the model's material right under it, as the
// face has; anything else (items on several planes, a profile in the air) waits for the exact preview, as several faces on several
// planes do.
export function buildMixedExtrudeProxy(mesh, feature, { plane, profiles }) {
  const range = extrudeRange(feature);
  if (!range || !profiles?.length || !['join', 'cut', 'new'].includes(feature.operation)) return null;
  const faces = extrudeFaces(feature);
  const records = faces.map((face) => editedFaces(mesh, face));
  if (records.some((list) => list.length !== 1)) return null;
  if (faces.some((face) => !samePlane(face.plane, faces[0].plane, 1e-3)) || !samePlane(plane, faces[0].plane, 1e-3)) return null;
  const loops = profiles.flatMap((profile) => (profile.parts?.length ? profile.parts : [profile]));
  if (loops.some((profile) => (profile.holes ?? []).some((hole) => hole.unite))) return null;
  const first = frameOf(faces[0].plane), sketch = frameOf(plane);
  // A profile point (u, v) of the sketch plane in the first face's plane coordinates.
  const onFirst = ([u, v]) => { const d = sub(add(add(sketch.origin, scale(sketch.right, u)), scale(sketch.up, v)), first.origin); return [dot(d, first.right), dot(d, first.up)]; };
  const loopSections = loops.map((profile) => loopSection(profile.outer.polygon.map(onFirst), (profile.holes ?? []).map((hole) => hole.polygon.map(onFirst))));
  if (loopSections.some((section) => supportSide(mesh, first, centroidOf([section])) !== 1)) return null;
  const sections = [...records.map(([record]) => faceSection(mesh, record, first)), ...loopSections];
  return prismProxy({ kind: 'extrude', mesh, frame: first, sections, range, operation: feature.operation, support: 1 });
}

// ---- Sketch profile Extrude ---------------------------------------------------------------------------------------------------
// `plane`: the sketch's resolved plane; `profiles`: [{ outer: { polygon }, holes: [{ polygon }] }] of the chosen profiles; `infer`:
// the operation is the geometry's default (overlap: Cut, touching: Join, apart: New Body), worked out from the face under the
// profiles when there is one. A profile of touching letters the kernel unites (sketch-text.js: `parts`) is drawn as every one of
// its letters' outlines (their prisms overlap where the letters do). A region around touching letters has holes that overlap (the
// kernel cuts their union, `unite` on the holes); a cap cannot be laid over them, so that one waits for the exact preview.
export function buildProfileExtrudeProxy(mesh, feature, { plane, profiles, infer = false }) {
  const range = extrudeRange(feature);
  if (!range || !profiles?.length) return null;
  const loops = profiles.flatMap((profile) => (profile.parts?.length ? profile.parts : [profile]));
  if (loops.some((profile) => (profile.holes ?? []).some((hole) => hole.unite))) return null;
  const frame = frameOf(plane);
  const sections = loops.map((profile) => loopSection(profile.outer.polygon, (profile.holes ?? []).map((hole) => hole.polygon)));
  const centre = centroidOf(sections);
  const support = supportSide(mesh, frame, centre);
  let operation = feature.operation;
  if (infer && support !== 0) {
    const [low] = support > 0 ? range : [-range[1]];
    operation = low < -1e-9 ? 'cut' : low <= 1e-9 ? 'join' : 'new';
  }
  return prismProxy({ kind: 'profile-extrude', mesh, frame, sections, range, operation, support });
}
const centroidOf = (sections) => {
  const points = sections.flatMap((section) => section.cap.points);
  return [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / Math.max(1, points.length));
};

// ---- New Box / Cylinder --------------------------------------------------------------------------------------------------------
// `feature` is the resolved primitive (its concrete `plane`, lift included).
export function buildPrimitiveProxy(mesh, feature) {
  if (!feature?.plane || !['join', 'cut', 'new'].includes(feature.operation ?? 'new')) return null;
  let outer;
  if (feature.type === 'box') {
    const [u0, u1] = [feature.u, feature.u + feature.length].sort((a, b) => a - b);
    const [v0, v1] = [feature.v, feature.v + feature.width].sort((a, b) => a - b);
    outer = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  } else if (feature.type === 'cylinder') {
    outer = circleLoop(feature.u, feature.v, Math.abs(feature.diameter) / 2);
  } else return null;
  if (!Number.isFinite(feature.height) || feature.height === 0 || outer.flat().some((value) => !Number.isFinite(value))) return null;
  const frame = frameOf(feature.plane);
  const sections = [loopSection(outer)];
  const support = mesh ? supportSide(mesh, frame, centroidOf(sections)) : 0;
  return prismProxy({ kind: 'primitive', mesh, frame, sections, range: [Math.min(0, feature.height), Math.max(0, feature.height)], operation: feature.operation ?? 'new', support });
}
