// The instant preview of a Fillet or Chamfer (see instant-preview.js for the contract): what the round will roughly look like,
// worked out in the browser from the model before the round, with no kernel. Pure maths over the kernel mesh; no three.js, no DOM.
//
// Seen along a convex edge, a round only takes material away, and all of it lies in the corner region of the section: the
// triangle between the edge (the corner P), T1 = sA·uA on face A and T2 = sB·uB on face B (round-section.js), and for a fillet
// only the part of that triangle on the corner side of the blend conic. Swept along a straight edge (between its end planes) or
// revolved round a circular one (in the (radial, axial) half-plane through each point), that region is a solid the viewport can
// test every fragment against exactly (instant-clip.js): the body's own surface and crease lines inside it are discarded, so the
// faces beside the edge stop at the setback lines whatever their tessellation (a cylinder's top disc is one fan of rim vertices).
// The new surface is drawn as a strip on the region's boundary: the flat chamfer band, or the exact section conic swept or
// revolved. The end faces of a straight edge lose exactly the region's section (the conic segment of a fillet, not the triangle),
// because the region ends on the end face's own plane. Strips are clipped by the other regions of the round, so edges that meet at
// a corner, or a tangent chain, show the body minus every region (a mitre where OpenCascade blends a corner patch).
//
// Seen along a concave (inside) edge, a round only adds material, and all of it lies in the same corner region, now in the empty
// wedge between the two faces: nothing is cut away (the edge has no region), the new surface is drawn with its normals pointing
// away from the corner, over the faces it covers (the depth test hides them), and where a straight edge ends on an open side (the
// end face of an L-shaped bracket) the section is closed by a flat cap on that face's plane. Where it runs into a wall (the edge of
// a pocket's floor meeting the next wall) the wall covers that end, so no cap is drawn there.
//
// Supported: straight edges between flat faces and circular edges between flat, cylindrical or conical faces coaxial with them,
// convex or concave; chamfers (equal, two distances, distance and angle) and fillets (one or two sizes, chord length). Anything
// else (a variable radius, another surface, more than MAX_PROXY_REGIONS edges after the tangent chain) gives null with a reason:
// the session then previews as before, exactly only.
import { chamferTypeOf, edgeMatches, radiusTypeOf, roundSets } from './round.js';
import { add, conicPoint, cross, dot, length, rimSection, scale, sectionConic, sub, unit } from './round-section.js';
import { tangentChain } from './edge-chain.js';
import { MAX_INSTANT_REGIONS, REGION_TYPE, packRegions } from './instant-preview.js';

export const MAX_PROXY_REGIONS = MAX_INSTANT_REGIONS;
const TWO_PI = Math.PI * 2;
// How far outside its own faces a region still counts (mm): the faces beside a convex edge lie exactly on two sides of the
// triangle, and a concave cylinder's chords (a hole's wall) sag out of it by up to the tessellation tolerance (0.1 mm).
const FACE_TOLERANCE = 0.15;
const LINE_SEGMENTS_PER_TURN = 192;

// A strip has two triangles per quad, plus a fan at each open concave end.
// Allocate it once and emit directly in the winding Three.js expects.
function makeStrip(quads, caps, own) {
  const size = (2 * quads + caps) * 9;
  return { positions: new Float32Array(size), normals: new Float32Array(size), offset: 0, own, lines: [] };
}

function vertex(strip, point, normal) {
  const i = strip.offset;
  strip.positions[i] = point[0]; strip.positions[i + 1] = point[1]; strip.positions[i + 2] = point[2];
  strip.normals[i] = normal[0]; strip.normals[i + 1] = normal[1]; strip.normals[i + 2] = normal[2];
  strip.offset += 3;
}

function pushTriangle(strip, a, b, c, na, nb, nc) {
  // dot(cross(b - a, c - a), na + nb + nc), without scratch vectors for every triangle.
  const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
  const u = c[0] - a[0], v = c[1] - a[1], w = c[2] - a[2];
  const facing = (y * w - z * v) * (na[0] + nb[0] + nc[0])
    + (z * u - x * w) * (na[1] + nb[1] + nc[1])
    + (x * v - y * u) * (na[2] + nb[2] + nc[2]);
  vertex(strip, a, na);
  if (facing < 0) { vertex(strip, c, nc); vertex(strip, b, nb); }
  else { vertex(strip, b, nb); vertex(strip, c, nc); }
}

function pushQuad(strip, a, b, c, d, na, nb, nc, nd) {
  pushTriangle(strip, a, b, c, na, nb, nc);
  pushTriangle(strip, a, c, d, na, nc, nd);
}
const perpendicular = (vector, axis) => sub(vector, scale(axis, dot(vector, axis)));

// The two setbacks of one edge for a set's sizes. `alpha` is the wedge between the faces, `k` the fillet setback factor.
export function roundSetbacks(round, set, { alpha, k }) {
  if (round.kind === 'chamfer') {
    const type = chamferTypeOf(round);
    if (type === 'angle') {
      const angle = (set.angle * Math.PI) / 180;
      if (!(angle > 0) || alpha + angle >= Math.PI - 1e-9) return null;
      return [set.size, (set.size * Math.sin(angle)) / Math.sin(alpha + angle)];
    }
    return type === 'two' ? [set.size, set.size2 ?? set.size] : [set.size, set.size];
  }
  const radius = radiusTypeOf(round);
  if (radius === 'variable') return null;
  if (radius === 'chord') { const r = set.size / (2 * Math.cos(alpha / 2)); return [r * k, r * k]; }
  return [set.size * k, (set.size2 ?? set.size) * k];
}

function fitCircle(points) {
  const count = Math.floor(points.length / 3);
  const at = (i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
  const [p, q, r] = [0, Math.floor(count / 3), Math.floor((2 * count) / 3)].map(at);
  const ab = sub(q, p), ac = sub(r, p);
  const n = cross(ab, ac);
  const nn = dot(n, n);
  if (!(nn > 1e-18)) return null;
  const toCentre = scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * nn));
  return { center: add(p, toCentre), axis: unit(n), radius: length(toCentre) };
}

// The plane a straight edge's region ends in at its end `vertex` (`outward`: the edge's direction leaving the region there):
// the plane of another flat face of the body through that vertex when one meets the edge at an angle (the region then ends on
// that face exactly, as the round does), else the plane across the edge. -> { normal (pointing out of the region), offset }.
//    `wall`: that face faces back towards the edge (its outward normal against `outward`), so the edge runs into it.
function endPlane(mesh, body, vertex, outward, skip) {
  let best = null;
  for (const face of mesh.faces) {
    if (face.body !== body || !face.plane || skip.has(face.index) || !face.count) continue;
    const first = mesh.triangles[face.start * 3];
    const normal = unit([mesh.normals[first * 3], mesh.normals[first * 3 + 1], mesh.normals[first * 3 + 2]]);
    const origin = [mesh.vertices[first * 3], mesh.vertices[first * 3 + 1], mesh.vertices[first * 3 + 2]];
    const reach = Math.max(1, ...vertex.map(Math.abs));
    if (Math.abs(dot(sub(vertex, origin), normal)) > 1e-4 * reach) continue;
    const { min, max } = face.bounds ?? { min: [-Infinity, -Infinity, -Infinity], max: [Infinity, Infinity, Infinity] };
    if (vertex.some((value, axis) => value < min[axis] - 1e-3 || value > max[axis] + 1e-3)) continue;
    const facing = Math.abs(dot(normal, outward));
    if (facing > 0.2 && (!best || facing > best.facing)) best = { facing, normal };
  }
  const normal = best ? (dot(best.normal, outward) < 0 ? scale(best.normal, -1) : best.normal) : outward;
  return { normal, offset: dot(normal, vertex), wall: Boolean(best) && dot(best.normal, outward) < 0 };
}

// The section curve of a round from T1 to T2 in the section plane spanned by u1 and u2 (vectors from the corner), with its normals
// pointing out of the material (towards the corner). -> { points, normals } (arrays of 3-vectors).
export function sectionCurve(kind, u1, u2, s1, s2, weight = 1) {
  const t1 = scale(u1, s1), t2 = scale(u2, s2);
  if (kind === 'chamfer') {
    const run = sub(t2, t1);
    const inPlane = cross(cross(u1, u2), run);
    let normal = unit(inPlane);
    if (dot(normal, scale(t1, -1)) < 0) normal = scale(normal, -1);
    return { points: [t1, t2], normals: [normal, normal] };
  }
  const conic = sectionConic(u1, u2, s1, s2, weight);
  const plane = unit(cross(conic.major, conic.minor));
  const segments = Math.max(4, Math.min(24, Math.ceil(conic.theta / (Math.PI / 32))));
  const points = [], normals = [];
  for (let step = 0; step <= segments; step++) {
    const w = conic.start + ((conic.end - conic.start) * step) / segments;
    const point = step === 0 ? t1 : step === segments ? t2 : conicPoint(conic, w);
    const tangent = add(scale(conic.major, -conic.a * Math.sin(w)), scale(conic.minor, conic.b * Math.cos(w)));
    let normal = unit(cross(tangent, plane));
    if (dot(normal, sub(point, conic.centre)) < 0) normal = scale(normal, -1);
    points.push(point);
    normals.push(normal);
  }
  return { points, normals };
}

// Barycentric rows of the corner triangle (corner, T1, T2) in a 2-D or 3-D section basis: tau0 = q·g0 is the weight of T1,
// tau2 = q·g2 that of T2 (q from the corner, in the plane of u1 and u2).
function dualRows(u1, u2, s1, s2) {
  const c = dot(u1, u2);
  const d = 1 - c * c;
  return { g0: scale(sub(u1, scale(u2, c)), 1 / (d * s1)), g2: scale(sub(u2, scale(u1, c)), 1 / (d * s2)) };
}

// A fan of triangles closing the section at one end of a concave round (corner first, then the section's points), all with the
// normal `normal` (out of the added material).
function pushCap(strip, corner, points, normal) {
  for (let i = 0; i + 1 < points.length; i++) pushTriangle(strip, corner, points[i], points[i + 1], normal, normal, normal);
}

// One edge's region and strip. -> { region, strip } or { reason }. `own` is the region's number (1-based) that the strip is not
// cut by; a concave edge has no region (region null) and its strip is cut by every region of the round (own 0).
function edgeProxy(mesh, record, round, set, own, prepared) {
  if (typeof record.convex !== 'boolean') return { reason: 'edge without a side' };
  const concave = !record.convex;
  if (!Array.isArray(record.u) || record.u.length !== 2) return { reason: 'edge without face directions' };
  const { faces, circle } = prepared;
  if (faces.length !== 2 || faces.some((face) => !face)) return { reason: 'edge faces not found' };
  const [uA, uB] = record.u.map(unit);
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot(uA, uB))));
  if (!(Math.sin(alpha) > 1e-3)) return { reason: 'faces meet tangentially' };
  const setbacks = roundSetbacks(round, set, { alpha, k: record.k });
  if (!setbacks || !setbacks.every((value) => Number.isFinite(value) && value > 0)) return { reason: 'sizes this preview cannot draw' };
  const rim = concave && round.kind === 'fillet' && radiusTypeOf(round) === 'constant' && record.rimRoom;
  const held = rim ? rimSection(rim, ...setbacks) : null;
  const [sA, sB] = held ? [held.a, held.b] : setbacks;
  // Without measured rims a two-size inside blend still needs exact trimming.
  if (!rim && concave && round.kind === 'fillet' && Math.abs(sA - sB) > 1e-9 * Math.max(sA, sB)) return { reason: 'two sizes on an inside edge' };
  const conicWeight = round.kind === 'fillet' ? 2 * (1 - Math.cos(alpha)) : 0; // 4 sin²(alpha/2)
  const tolerance = Math.max(FACE_TOLERANCE, 0.02 * Math.max(sA, sB));
  const e0 = tolerance / (sA * Math.sin(alpha));
  const e2 = tolerance / (sB * Math.sin(alpha));
  // A concave round's new surface faces away from the corner, into the empty wedge.
  const outward = (section) => (concave ? { points: section.points, normals: section.normals.map((normal) => scale(normal, -1)) } : section);
  if (concave) own = 0;
  if (record.curve === 'LINE') {
    if (!faces.every((face) => face.surface === 'PLANE' || (face.surface == null && face.plane))) return { reason: 'straight edge on a curved face' };
    const tangent = unit(sub(record.b, record.a));
    const middle = scale(add(record.a, record.b), 0.5);
    const { g0, g2 } = dualRows(uA, uB, sA, sB);
    if (!prepared.ends) {
      const skip = new Set(record.faces);
      prepared.ends = [endPlane(mesh, record.body, record.a, scale(tangent, -1), skip), endPlane(mesh, record.body, record.b, tangent, skip)];
    }
    const [start, end] = prepared.ends;
    const span = length(sub(record.b, record.a));
    const section = outward(sectionCurve(round.kind, uA, uB, sA, sB));
    const region = {
      type: REGION_TYPE.line, origin: middle, dir: tangent, radius: 0, g0, g2, e0, e2,
      start: { normal: start.normal, offset: start.offset + tolerance }, end: { normal: end.normal, offset: end.offset + tolerance },
      c: conicWeight, bound: span / 2 + 6 * Math.max(sA, sB) + 1,
    };
    // Each section point runs along the edge from the start plane to the end plane.
    const reachOf = (plane, point) => { const facing = dot(plane.normal, tangent); return Math.abs(facing) < 1e-9 ? 0 : (plane.offset - dot(plane.normal, point)) / facing; };
    const rails = section.points.map((offset) => { const point = add(middle, offset); return [add(point, scale(tangent, reachOf(start, point))), add(point, scale(tangent, reachOf(end, point)))]; });
    const openEnds = concave ? Number(!start.wall) + Number(!end.wall) : 0;
    const strip = makeStrip(rails.length - 1, openEnds * (rails.length - 1), own);
    for (let i = 0; i + 1 < rails.length; i++) {
      const [a0, a1] = rails[i], [b0, b1] = rails[i + 1];
      const [n0, n1] = [section.normals[i], section.normals[i + 1]];
      pushQuad(strip, a0, b0, b1, a1, n0, n1, n1, n0);
    }
    const last = rails.length - 1;
    strip.lines.push(...rails[0][0], ...rails[0][1], ...rails[last][0], ...rails[last][1]);
    for (let i = 0; i < last; i++) strip.lines.push(...rails[i][0], ...rails[i + 1][0], ...rails[i][1], ...rails[i + 1][1]);
    if (concave) {
      // Close each open end with the section on that end's plane; an end that runs into a wall is covered by it.
      const corner = [add(middle, scale(tangent, reachOf(start, middle))), add(middle, scale(tangent, reachOf(end, middle)))];
      if (!start.wall) pushCap(strip, corner[0], rails.map((rail) => rail[0]), start.normal);
      if (!end.wall) pushCap(strip, corner[1], rails.map((rail) => rail[1]), end.normal);
      return { region: null, strip };
    }
    return { region, strip };
  }
  if (record.curve !== 'CIRCLE') return { reason: 'edge that is neither straight nor circular' };
  if (!faces.every((face) => ['PLANE', 'CYLINDRE', 'CONE'].includes(face.surface ?? (face.plane ? 'PLANE' : null)))) return { reason: 'circular edge on a face that is not flat, cylindrical or conical' };
  if (!circle || !(circle.radius > 1e-6)) return { reason: 'circle not found' };
  const centre = circle.center;
  const axis = unit(circle.axis);
  const R = circle.radius;
  for (const face of faces) {
    if (face.surface !== 'CYLINDRE' && face.surface !== 'CONE') continue;
    const line = face.axis;
    if (!line?.dir || !line.point) return { reason: 'curved face without an axis' };
    const off = perpendicular(sub(centre, line.point), unit(line.dir));
    if (length(cross(unit(line.dir), axis)) > 1e-6 || length(off) > 1e-5 * Math.max(1, R)) return { reason: 'curved face not coaxial with the edge' };
  }
  const radialAt = (point) => unit(perpendicular(sub(point, centre), axis));
  const radialMid = radialAt(record.m);
  const in2d = (vector) => [dot(vector, radialMid), dot(vector, axis), 0];
  const [a2, b2] = [in2d(uA), in2d(uB)];
  if (Math.abs(length(a2) - 1) > 1e-3 || Math.abs(length(b2) - 1) > 1e-3) return { reason: 'faces do not run in the section plane' };
  const section = outward(sectionCurve(round.kind, unit(a2), unit(b2), sA, sB, held?.weight));
  // A revolved section must stay on the near side of the axis it turns about (round-elliptic.js refuses it too).
  if (section.points.some((point) => R + point[0] <= 1e-6 * R)) return { reason: 'the round reaches the axis of the edge' };
  const { g0, g2 } = dualRows(unit(a2), unit(b2), sA, sB);
  const points = record.points ?? [];
  const count = Math.floor(points.length / 3);
  const first = [points[0], points[1], points[2]];
  const lastPoint = [points[(count - 1) * 3], points[(count - 1) * 3 + 1], points[(count - 1) * 3 + 2]];
  const closed = count < 2 || length(sub(first, lastPoint)) <= 1e-6 * Math.max(1, R);
  let xd = closed ? radialMid : radialAt(first);
  let yd = unit(cross(axis, xd));
  let sweep = TWO_PI;
  if (!closed) {
    const angleOf = (point) => { const radial = perpendicular(sub(point, centre), axis); const angle = Math.atan2(dot(radial, yd), dot(radial, xd)); return angle < 0 ? angle + TWO_PI : angle; };
    sweep = angleOf(lastPoint);
    if (angleOf(record.m) > sweep) { yd = scale(yd, -1); sweep = angleOf(lastPoint); }
    if (!(sweep > 1e-6)) return { reason: 'degenerate arc' };
  }
  const region = {
    type: closed ? REGION_TYPE.circle : REGION_TYPE.arc, origin: centre, dir: axis, radius: R,
    g0: [g0[0], g0[1]], g2: [g2[0], g2[1]], e0, e2, xd, yd, sweep, angleTolerance: tolerance / R,
    c: conicWeight, bound: R + 6 * Math.max(sA, sB) + 1,
  };
  // Stations round the axis fine enough that the strip's chords stay within 5 µm of the exact circle the fragments are cut by.
  const outer = R + Math.max(0, ...section.points.map((point) => point[0]));
  const perTurn = Math.min(LINE_SEGMENTS_PER_TURN * 2, Math.max(48, Math.ceil(Math.PI / Math.sqrt((2 * 0.005) / outer))));
  const stations = Math.max(2, Math.ceil((perTurn * sweep) / TWO_PI));
  // Reuse two ring buffers while sweeping the section. Only the end caps need the first ring.
  const lastSample = section.points.length - 1;
  const strip = makeStrip(stations * lastSample, concave && !closed ? 2 * lastSample : 0, own);
  const ring = () => ({ points: section.points.map(() => [0, 0, 0]), normals: section.normals.map(() => [0, 0, 0]) });
  function place(target, step) {
    const angle = (sweep * step) / stations;
    const radial = add(scale(xd, Math.cos(angle)), scale(yd, Math.sin(angle)));
    for (let i = 0; i <= lastSample; i++) {
      const p = target.points[i], n = target.normals[i];
      const point = section.points[i], normal = section.normals[i];
      for (let k = 0; k < 3; k++) {
        p[k] = centre[k] + (radial[k] * (R + point[0]) + axis[k] * point[1]);
        n[k] = radial[k] * normal[0] + axis[k] * normal[1];
      }
      const factor = 1 / length(n);
      for (let k = 0; k < 3; k++) n[k] *= factor;
    }
    return target;
  }
  const firstRing = place(ring(), 0);
  let here = firstRing, next = ring();
  for (let step = 0; step < stations; step++) {
    place(next, step + 1);
    for (let i = 0; i < lastSample; i++) {
      pushQuad(strip, here.points[i], next.points[i], next.points[i + 1], here.points[i + 1],
        here.normals[i], next.normals[i], next.normals[i + 1], here.normals[i + 1]);
    }
    strip.lines.push(...here.points[0], ...next.points[0], ...here.points[lastSample], ...next.points[lastSample]);
    const spare = here;
    here = next;
    next = !closed && step === 0 ? ring() : spare;
  }
  if (!closed) {
    for (const ring of [firstRing, here]) for (let i = 0; i < lastSample; i++) strip.lines.push(...ring.points[i], ...ring.points[i + 1]);
  }
  if (concave) {
    if (!closed) {
      // The ends of an arc: the section closed in the radial half-plane at each end, facing along the arc away from it.
      const at = (angle) => add(centre, add(scale(xd, R * Math.cos(angle)), scale(yd, R * Math.sin(angle))));
      const along = (angle) => add(scale(xd, -Math.sin(angle)), scale(yd, Math.cos(angle)));
      pushCap(strip, at(0), firstRing.points, scale(along(0), -1));
      pushCap(strip, at(sweep), here.points, along(sweep));
    }
    return { region: null, strip, held };
  }
  return { region, strip };
}

// The edge records a round's sets name on the model before it, with each edge's tangent chain when Tangent Chain is on
// (OpenCascade rounds the whole chain), each with the set it takes its sizes from. -> { edges: [{ record, set }] } or { reason }.
export function roundEdges(mesh, round) {
  const sets = roundSets(round);
  const found = resolveEdges(mesh, round, sets);
  return found.reason ? found : { edges: found.edges.map(({ record, index }) => ({ record, set: sets[index] })) };
}

function resolveEdges(mesh, round, sets) {
  const records = (mesh?.edges ?? []).filter((edge) => edge.body === round.body);
  const chainSource = (mesh?.selectionEdges?.length ? mesh.selectionEdges : mesh?.edges ?? []).filter((edge) => edge.body === round.body);
  const byKey = new Map(records.map((edge) => [edge.key, edge]));
  const taken = new Set();
  const edges = [];
  for (const [index, set] of sets.entries()) {
    for (const reference of set.edges ?? []) {
      const matches = records.filter((edge) => edgeMatches(edge, reference));
      if (matches.length !== 1) return { reason: 'edge not found on the model' };
      const keys = round.chain === false ? [matches[0].key] : tangentChain(chainSource, matches[0].key);
      for (const key of keys.length ? keys : [matches[0].key]) {
        if (taken.has(key)) continue;
        const record = byKey.get(key);
        if (!record) return { reason: 'the tangent chain runs over an edge that cannot be rounded' };
        taken.add(key);
        edges.push({ record, index });
      }
    }
  }
  return { edges };
}

// A kernel mesh is immutable. Keep only the most recent selection on it, including the
// grouping and order of its sets. Sizes, angles and the round kind stay live on every call.
const selections = new WeakMap();
function prepareSelection(mesh, round, sets) {
  const key = JSON.stringify([round.body, round.chain !== false, sets.map((set) => set.edges)]);
  const previous = selections.get(mesh);
  if (previous?.key === key) return previous.value;
  const value = resolveEdges(mesh, round, sets);
  if (!value.reason) {
    if (!value.edges.length) value.reason = 'no edges';
    else if (value.edges.length > MAX_PROXY_REGIONS) value.reason = `more than ${MAX_PROXY_REGIONS} edges`;
    else {
      const circles = new Map((mesh.selectionEdges ?? []).filter((edge) => edge.body === round.body && edge.circle).map((edge) => [edge.key, edge.circle]));
      for (const item of value.edges) {
        const { record } = item;
        item.faces = (record.faces ?? []).map((at) => mesh.faces.find((face) => face.body === record.body && face.index === at));
        if (record.curve === 'CIRCLE') item.circle = circles.get(record.key) ?? fitCircle(record.points ?? []);
      }
    }
  }
  selections.set(mesh, { key, value });
  return value;
}

// Copy directly to the final buffers. A curved fillet can have tens of thousands
// of coordinates per frame. Avoid flattening them into temporary JS arrays.
function packStrips(strips, key) {
  const length = strips.reduce((total, strip) => total + strip[key].length, 0);
  const positions = new Float32Array(length);
  const normals = key === 'positions' ? new Float32Array(length) : null;
  const own = new Float32Array(length / 3);
  let offset = 0;
  for (const strip of strips) {
    positions.set(strip[key], offset);
    if (normals) normals.set(strip.normals, offset);
    own.fill(strip.own, offset / 3, (offset + strip[key].length) / 3);
    offset += strip[key].length;
  }
  return normals ? { positions, normals, own } : { positions, own };
}

// The instant preview of `round` on `mesh` (the model before it). -> { kind: 'round', body, count, regions: Float32Array,
// surface: { positions, normals, own }, lines: { positions, own } } or { reason } when it cannot be drawn.
export function buildRoundProxy(mesh, round) {
  if (!mesh?.faces?.length || !round || !['fillet', 'chamfer'].includes(round.kind)) return { reason: 'nothing to round' };
  const sets = roundSets(round);
  const found = prepareSelection(mesh, round, sets);
  if (found.reason) return { reason: found.reason };
  const regions = [];
  const strips = [];
  let rimHeld = false;
  for (const item of found.edges) {
    const made = edgeProxy(mesh, item.record, round, sets[item.index], regions.length + 1, item);
    if (made.reason) return { reason: made.reason };
    if (made.region) regions.push(made.region);
    strips.push(made.strip);
    if (made.held) rimHeld = true;
  }
  return {
    // The round session tints the faces a round made (render.js roundTint); the proxy's new faces are tinted the same.
    kind: 'round', ...(rimHeld ? { rimHeld } : {}), body: round.body, count: regions.length, regions: packRegions(regions), shapes: regions, tint: true,
    surface: packStrips(strips, 'positions'),
    lines: packStrips(strips, 'lines'),
  };
}

// The instant-preview provider of a round session (instant-preview.js), from what round-ui.js knows of it.
//   base(): the model before the round, or null while it is not known or the round is not the last step shown (a later step
//           would be missing from a picture drawn over the input).
export function roundInstantProvider({ candidate, base, committed = null, roundEqual }) {
  return {
    kind: 'round',
    candidate,
    base,
    exact(state, feature) {
      if (state.previewFeature) return state.previewFeature.type === 'round' && roundEqual(state.previewFeature, feature);
      return Boolean(committed) && roundEqual(committed, feature);
    },
    build(mesh, feature) { const proxy = buildRoundProxy(mesh, feature); return proxy.reason ? null : proxy; },
  };
}
