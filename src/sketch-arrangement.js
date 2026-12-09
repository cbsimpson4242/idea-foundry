import { arcMiddle, arcSpan, distance, dot2, ellipseAxes, ellipsePoint, intersections, samePosition, sub } from './sketch-geometry.js';
import { bezierArea, bezierSamples, closestParameter, curveHits, ellipseArcArea, ellipseArcSamples, parametric, splinePieces } from './sketch-curves.js';

// The planar arrangement of a sketch's profile curves (lines, arcs, circles).
//
// Every curve is split at its analytic intersections with every other curve and at every endpoint
// that lands on it (T-junctions), giving a planar graph whose vertices are those points and whose
// edges are exact line pieces and circular arc pieces. Dangling geometry (filaments and bridges)
// is pruned; every remaining bounded face is a region. Faces are walked with the face on the left
// of each directed edge, so a bounded face is a counter-clockwise walk and each connected component
// has exactly one clockwise walk: its outer envelope.
//
// Identity. A region whose boundary uses only whole curves keeps the original key: its sorted
// entity ids joined by '+'. Any other region is keyed by its canonical cyclic boundary: for every
// directed edge [entity, from-vertex, to-vertex, direction], with vertices named by the sketch
// points there or, for a pure crossing, by the crossing pair and which of its (at most two)
// intersections it is. These names do not depend on coordinates, so dimension edits keep a
// region's key while a change of boundary topology gives a new key. For crossing full circles this
// is exactly the earlier circle-region key scheme.
//
// Ellipses, ellipse arcs and splines take part too. Their intersections are numeric (see
// sketch-curves.js for the tolerance) and their pieces are exact: an ellipse arc between two
// angles, or the exact cubic Bezier pieces of a spline between two parameters. A crossing that
// involves one of them is named by its order along the first curve of the pair ('#0', '#1', ...).
//
// Sampling is used only for display, hit testing and containment, never for the boundary itself.
const TAU = Math.PI * 2;
const TOL = 1e-6;
const mod = (value, base) => ((value % base) + base) % base;
const fmt = (value) => String(Math.round(value * 1000) / 1000);
export const at = ([u, v]) => `(${fmt(u)}, ${fmt(v)})`;

export class ArrangementError extends Error {}
const refuse = (message) => { throw new ArrangementError(message); };

const isRound = (curve) => curve.kind === 'circle' || curve.kind === 'arc';
const EXACT = new Set(['line', 'arc', 'circle']);
const isGeneric = (item) => !EXACT.has(item.curve.kind);
const centreOf = (curve) => curve.c;
const radiusOf = (curve) => (curve.kind === 'circle' ? curve.r : distance(curve.c, curve.s));

// Which of a pair's intersections a hit is, independent of coordinates (see the header).
function pairLabel(first, second, hit) {
  if (hit.tangent) return '=';
  if (isRound(first.curve) && isRound(second.curve)) {
    const [dx, dy] = sub(centreOf(second.curve), centreOf(first.curve));
    const [px, py] = sub(hit.point, centreOf(first.curve));
    return dx * py - dy * px > 0 ? '+' : '-';
  }
  if (first.curve.kind === 'line' && second.curve.kind === 'line') return 'x';
  const line = first.curve.kind === 'line' ? first.curve : second.curve;
  const round = first.curve.kind === 'line' ? second.curve : first.curve;
  const d = sub(line.b, line.a);
  const middle = dot2(sub(round.c, line.a), d);
  return dot2(sub(hit.point, line.a), d) < middle ? '<' : '>';
}

// Position of a point along a curve: line parameter, circle angle, or distance swept from an arc's start.
function parameter(curve, point) {
  if (curve.kind === 'line') {
    const d = sub(curve.b, curve.a);
    return dot2(sub(point, curve.a), d) / dot2(d, d);
  }
  const angle = Math.atan2(point[1] - curve.c[1], point[0] - curve.c[0]);
  if (curve.kind === 'circle') return mod(angle, TAU);
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  const start = span.start;
  return span.sweep >= 0 ? mod(angle - start, TAU) : mod(start - angle, TAU);
}

// Direction and signed curvature of a half-edge where it leaves its start vertex.
function departure(edge, forward) {
  if (edge.kind === 'curve') {
    const t = forward ? edge.t0 : edge.t1;
    const d1 = edge.pc.d1(t), d2 = edge.pc.d2(t);
    const d = forward ? d1 : [-d1[0], -d1[1]];
    const speed = Math.hypot(d1[0], d1[1]);
    return { angle: Math.atan2(d[1], d[0]), curvature: (d[0] * d2[1] - d[1] * d2[0]) / Math.max(1e-300, speed ** 3) };
  }
  const p = forward ? edge.from.pos : edge.to.pos;
  if (edge.kind === 'line') {
    const q = forward ? edge.to.pos : edge.from.pos;
    return { angle: Math.atan2(q[1] - p[1], q[0] - p[0]), curvature: 0 };
  }
  const ccw = forward ? edge.ccw : !edge.ccw;
  const [x, y] = sub(p, edge.center);
  return { angle: Math.atan2(ccw ? x : -x, ccw ? -y : y), curvature: (ccw ? 1 : -1) / edge.radius };
}

function signedArea(segments) {
  return segments.reduce((area, s) => {
    if (s.kind === 'circle') return area + (s.ccw === false ? -1 : 1) * Math.PI * s.radius * s.radius;
    if (s.kind === 'ellipse') { const { a, b } = ellipseAxes(s); return area + (s.ccw === false ? -1 : 1) * Math.PI * a * b; }
    if (s.kind === 'ellipseArc') return area + ellipseArcArea(s);
    if (s.kind === 'spline') return area + s.beziers.reduce((sum, b) => sum + bezierArea(b), 0);
    const cross = s.from[0] * s.to[1] - s.to[0] * s.from[1];
    if (s.kind === 'line') return area + cross / 2;
    const span = arcSpan(s.center, s.from, s.to, s.ccw);
    return area + (cross + s.radius * s.radius * (span.sweep - Math.sin(span.sweep))) / 2;
  }, 0);
}

// Polyline of a loop of segments for display, hit testing and containment only.
function samplePolygon(segments) {
  const polygon = [];
  for (const s of segments) {
    if (s.kind === 'line') { polygon.push(s.from); continue; }
    if (s.kind === 'ellipse') {
      for (let i = 0; i < 192; i++) polygon.push(ellipsePoint(s, (s.ccw === false ? -1 : 1) * i / 192 * TAU));
      continue;
    }
    if (s.kind === 'ellipseArc') { polygon.push(...ellipseArcSamples(s).slice(0, -1)); continue; }
    if (s.kind === 'spline') { for (const b of s.beziers) polygon.push(...bezierSamples(b, 16).slice(0, -1)); continue; }
    const start = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
    const sweep = s.kind === 'circle' ? (s.ccw === false ? -TAU : TAU) : arcSpan(s.center, s.from, s.to, s.ccw).sweep;
    const count = Math.max(2, Math.ceil(Math.abs(sweep) / TAU * (s.kind === 'circle' ? 96 : 64)));
    for (let i = 0; i < count; i++) {
      const angle = start + sweep * i / count;
      polygon.push([s.center[0] + Math.cos(angle) * s.radius, s.center[1] + Math.sin(angle) * s.radius]);
    }
  }
  return polygon;
}

export function loopOf(segments) {
  const area = signedArea(segments);
  return { ids: [...new Set(segments.map(({ id }) => id))], segments, polygon: samplePolygon(segments), signedArea: area, area: Math.abs(area) };
}

// A segment the other way round (same curve, opposite direction).
export function reverseSegment(segment) {
  const turned = { ...segment, from: segment.to, to: segment.from };
  if (segment.kind === 'ellipseArc') Object.assign(turned, { a0: segment.a1, a1: segment.a0 });
  if (segment.kind === 'spline') turned.beziers = segment.beziers.slice().reverse().map((b) => b.slice().reverse());
  if (typeof segment.ccw === 'boolean') turned.ccw = !segment.ccw;
  return turned;
}

function genericSegment(edge, forward, from, to) {
  const { curve, pc } = edge;
  const [t0, t1] = forward ? [edge.t0, edge.t1] : [edge.t1, edge.t0];
  if (curve.kind === 'ellipse' || curve.kind === 'ellipseArc') {
    const ccwTravel = (pc.sign > 0) === forward;
    if (edge.full) return { id: edge.id, kind: 'ellipse', c: curve.c, m: curve.m, r: curve.r, from, to, ccw: ccwTravel };
    return { id: edge.id, kind: 'ellipseArc', c: curve.c, m: curve.m, r: curve.r, from, to, a0: pc.start + pc.sign * t0, a1: pc.start + pc.sign * t1 };
  }
  const pieces = splinePieces(pc.model, edge.t0, edge.t1);
  return { id: edge.id, kind: 'spline', from, to, beziers: forward ? pieces : pieces.slice().reverse().map((b) => b.slice().reverse()) };
}

function segmentOf(half) {
  const { edge, forward } = half;
  const from = (forward ? edge.from : edge.to).pos;
  const to = (forward ? edge.to : edge.from).pos;
  if (edge.kind === 'curve') return genericSegment(edge, forward, from, to);
  if (edge.kind === 'line') return { id: edge.id, kind: 'line', from, to };
  const ccw = forward ? edge.ccw : !edge.ccw;
  if (edge.full) return { id: edge.id, kind: 'circle', from, to, center: edge.center, radius: edge.radius, ccw };
  return { id: edge.id, kind: 'arc', from, to, via: arcMiddle(edge.center, from, to, ccw), center: edge.center, radius: edge.radius, ccw };
}

// Splits a closed walk that visits a vertex more than once into simple loops.
function simpleLoops(cycle) {
  const loops = [];
  let path = [];
  const index = new Map();
  for (const half of cycle) {
    const start = half.from;
    if (index.has(start)) {
      const loop = path.splice(index.get(start));
      for (const item of loop) index.delete(item.from);
      loops.push(loop);
    }
    index.set(start, path.length);
    path.push(half);
  }
  if (path.length) loops.push(path);
  return loops;
}

// items: [{ entity, curve, ends: [{ id, pos }] }] for the non-construction lines, arcs and circles.
// Returns { components: [{ envelope: [loops], faces: [{ key, loops, outer, touching }] }], openCount }.
export function arrange(items) {
  // 1. Pairwise intersections. Shared stretches are ambiguous and refused.
  const hits = [];
  for (const item of items) if (isGeneric(item)) item.pc = parametric(item.curve);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const [first, second] = items[i].entity.id < items[j].entity.id ? [items[i], items[j]] : [items[j], items[i]];
      if (isGeneric(first) || isGeneric(second)) {
        const found = curveHits(first.curve, second.curve).sort((a, b) => a.tp - b.tp);
        found.forEach((hit, k) => {
          if (hit.overlap) refuse(`${first.entity.id} and ${second.entity.id} overlap along part of their length near ${at(hit.point)}, so the profiles are ambiguous. Delete or trim the duplicate geometry.`);
          hits.push({ point: hit.point, items: [first, second], key: [first.entity.id, second.entity.id, `#${k}`], params: new Map([[first, hit.tp], [second, hit.tq]]) });
        });
        continue;
      }
      for (const hit of intersections(first.curve, second.curve)) {
        if (hit.overlap) refuse(`${first.entity.id} and ${second.entity.id} overlap along part of their length near ${at(hit.point)}, so the profiles are ambiguous. Delete or trim the duplicate geometry.`);
        hits.push({ point: hit.point, items: [first, second], key: [first.entity.id, second.entity.id, pairLabel(first, second, hit)] });
      }
    }
  }
  // 2. Vertices: endpoints (named by their sketch points) and crossings, merged by position.
  const vertices = [];
  const vertexAt = (pos) => {
    let vertex = vertices.find((v) => samePosition(v.pos, pos, TOL));
    if (!vertex) { vertex = { pos, points: new Set(), pairs: [], items: new Set(), out: [], params: new Map() }; vertices.push(vertex); }
    return vertex;
  };
  for (const item of items) {
    item.endVertices = item.ends.map((end, index) => {
      const vertex = vertexAt(end.pos);
      vertex.points.add(end.id);
      vertex.items.add(item);
      if (item.pc && !vertex.params.has(item)) vertex.params.set(item, index === 0 || item.pc.closed ? 0 : item.pc.t1);
      return vertex;
    });
  }
  for (const hit of hits) {
    const vertex = vertexAt(hit.point);
    vertex.pairs.push(hit.key);
    hit.items.forEach((item) => { vertex.items.add(item); if (hit.params?.has(item) && !vertex.params.has(item)) vertex.params.set(item, hit.params.get(item)); });
  }
  for (const vertex of vertices) {
    vertex.key = vertex.points.size ? ['p', ...[...vertex.points].sort()]
      : vertex.pairs.map((key) => JSON.stringify(key)).sort().map((key) => JSON.parse(key))[0];
    vertex.label = JSON.stringify(vertex.key);
  }

  // 3. Split every curve into edges between consecutive vertices on it.
  let edges = [];
  for (const item of items) {
    const { curve, entity } = item;
    const on = vertices.filter((v) => v.items.has(item));
    if (item.pc) {
      const { pc } = item;
      const paramAt = (v) => v.params.get(item) ?? closestParameter(curve, v.pos, pc).t;
      if (!pc.closed) {
        const [first, last] = item.endVertices;
        const inner = on.filter((v) => v !== first && v !== last).map((v) => ({ v, t: paramAt(v) })).filter((stop) => stop.t > 0 && stop.t < pc.t1);
        const stops = [{ v: first, t: 0 }, ...inner.sort((a, b) => a.t - b.t), { v: last, t: pc.t1 }];
        for (let k = 0; k + 1 < stops.length; k++) edges.push({ id: entity.id, kind: 'curve', curve, pc, t0: stops[k].t, t1: stops[k + 1].t, from: stops[k].v, to: stops[k + 1].v });
        continue;
      }
      if (!on.length) {
        const seam = { pos: pc.at(0), points: new Set(), pairs: [], items: new Set([item]), out: [], params: new Map([[item, 0]]), key: ['c', entity.id] };
        seam.label = JSON.stringify(seam.key);
        vertices.push(seam);
        on.push(seam);
      }
      const stops = on.map((v) => ({ v, t: ((paramAt(v) % pc.t1) + pc.t1) % pc.t1 })).sort((a, b) => a.t - b.t);
      for (let k = 0; k < stops.length; k++) {
        const next = stops[(k + 1) % stops.length];
        const t1 = k + 1 < stops.length ? next.t : next.t + pc.t1;
        edges.push({ id: entity.id, kind: 'curve', curve, pc, t0: stops[k].t, t1, from: stops[k].v, to: next.v, full: stops.length === 1 });
      }
      continue;
    }
    if (curve.kind === 'line') {
      const stops = on.map((v) => ({ v, t: v === item.endVertices[0] ? 0 : v === item.endVertices[1] ? 1 : parameter(curve, v.pos) })).sort((a, b) => a.t - b.t);
      for (let k = 0; k + 1 < stops.length; k++) edges.push({ id: entity.id, kind: 'line', from: stops[k].v, to: stops[k + 1].v });
      continue;
    }
    const center = curve.c;
    const radius = radiusOf(curve);
    if (curve.kind === 'arc') {
      const sweep = Math.abs(arcSpan(curve.c, curve.s, curve.e, curve.ccw).sweep);
      const stops = on.map((v) => ({ v, t: v === item.endVertices[0] ? 0 : v === item.endVertices[1] ? sweep : Math.min(sweep, parameter(curve, v.pos)) })).sort((a, b) => a.t - b.t);
      for (let k = 0; k + 1 < stops.length; k++) edges.push({ id: entity.id, kind: 'arc', from: stops[k].v, to: stops[k + 1].v, center, radius, ccw: curve.ccw });
      continue;
    }
    // A circle with no vertex on it is one closed edge from a synthetic seam vertex at angle 0.
    if (!on.length) {
      const seam = { pos: [center[0] + radius, center[1]], points: new Set(), pairs: [], items: new Set([item]), out: [], key: ['c', entity.id] };
      seam.label = JSON.stringify(seam.key);
      vertices.push(seam);
      on.push(seam);
    }
    const stops = on.map((v) => ({ v, t: parameter(curve, v.pos) })).sort((a, b) => a.t - b.t);
    for (let k = 0; k < stops.length; k++) {
      const next = stops[(k + 1) % stops.length];
      edges.push({ id: entity.id, kind: 'arc', from: stops[k].v, to: next.v, center, radius, ccw: true, full: stops.length === 1 });
    }
  }
  const pieces = new Map();
  for (const edge of edges) pieces.set(edge.id, (pieces.get(edge.id) ?? 0) + 1);
  for (const edge of edges) {
    if (edge.from !== edge.to && samePosition(edge.from.pos, edge.to.pos, TOL)) refuse(`Intersections near ${at(edge.from.pos)} are too close together to resolve a profile. Move the geometry apart.`);
  }

  // 4. Prune dangling geometry, walk faces, and drop bridges until every edge separates two faces.
  const openEdges = [];
  let cycles;
  for (;;) {
    for (;;) {
      const degree = new Map();
      for (const edge of edges) for (const v of [edge.from, edge.to]) degree.set(v, (degree.get(v) ?? 0) + 1);
      const dangling = edges.filter((edge) => degree.get(edge.from) === 1 || degree.get(edge.to) === 1);
      if (!dangling.length) break;
      openEdges.push(...dangling);
      edges = edges.filter((edge) => !dangling.includes(edge));
    }
    vertices.forEach((v) => { v.out = []; });
    const halves = [];
    for (const edge of edges) {
      const forward = { edge, forward: true, from: edge.from, to: edge.to, ...departure(edge, true) };
      const reverse = { edge, forward: false, from: edge.to, to: edge.from, ...departure(edge, false) };
      forward.twin = reverse; reverse.twin = forward;
      edge.from.out.push(forward); edge.to.out.push(reverse);
      halves.push(forward, reverse);
    }
    for (const v of vertices) {
      for (const h of v.out) { h.order = mod(h.angle, TAU); if (h.order > TAU - 1e-9) h.order = 0; }
      v.out.sort((a, b) => (Math.abs(a.order - b.order) > 1e-9 ? a.order - b.order : a.curvature - b.curvature));
      for (let k = 1; k < v.out.length; k++) {
        const a = v.out[k - 1], b = v.out[k];
        if (Math.abs(a.order - b.order) <= 1e-9 && Math.abs(a.curvature - b.curvature) <= 1e-9) refuse(`${a.edge.id} and ${b.edge.id} leave ${at(v.pos)} along the same curve, so the profiles are ambiguous. Delete or trim the duplicate geometry.`);
      }
    }
    const cycleOf = new Map();
    cycles = [];
    for (const start of halves) {
      if (cycleOf.has(start)) continue;
      const cycle = [];
      let half = start;
      do {
        if (cycleOf.has(half)) refuse('The sketch geometry could not be resolved into closed regions near ' + at(half.from.pos) + '.');
        cycleOf.set(half, cycle);
        cycle.push(half);
        const options = half.to.out;
        const index = options.indexOf(half.twin);
        half = options[(index + options.length - 1) % options.length];
      } while (half !== start);
      cycles.push(cycle);
    }
    const bridges = edges.filter((edge) => {
      const halvesOf = halves.filter((h) => h.edge === edge);
      return cycleOf.get(halvesOf[0]) === cycleOf.get(halvesOf[1]);
    });
    if (!bridges.length) break;
    openEdges.push(...bridges);
    edges = edges.filter((edge) => !bridges.includes(edge));
  }

  // 5. Connected components, each with one outer (clockwise) walk and its bounded faces.
  const parent = new Map();
  const root = (v) => { while (parent.get(v) !== v) v = parent.get(v); return v; };
  for (const edge of edges) for (const v of [edge.from, edge.to]) if (!parent.has(v)) parent.set(v, v);
  for (const edge of edges) parent.set(root(edge.from), root(edge.to));
  const groups = new Map();
  for (const cycle of cycles) {
    const key = root(cycle[0].from);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(cycle);
  }
  const components = [];
  for (const list of groups.values()) {
    const walks = list.map((cycle) => ({ cycle, loops: simpleLoops(cycle).map((loop) => ({ halves: loop, ...loopOf(loop.map(segmentOf)) })) }));
    walks.forEach((walk) => { walk.area = walk.loops.reduce((sum, loop) => sum + loop.signedArea, 0); });
    const reach = Math.max(1, ...walks.flatMap((walk) => walk.loops.flatMap((loop) => loop.polygon.map((p) => Math.max(Math.abs(p[0]), Math.abs(p[1]))))));
    const tiny = 1e-9 * reach * reach;
    const degenerate = walks.find((walk) => Math.abs(walk.area) <= tiny);
    if (degenerate) refuse(`The geometry near ${at(degenerate.cycle[0].from.pos)} encloses no area, so it is not a profile. Remove the degenerate geometry.`);
    const outer = walks.filter((walk) => walk.area < 0);
    if (outer.length !== 1) refuse(`The geometry near ${at(list[0][0].from.pos)} has an unsupported boundary topology.`);
    if (outer[0].loops.some((loop) => loop.signedArea > tiny)) refuse(`The outline near ${at(outer[0].cycle[0].from.pos)} has an unsupported boundary topology.`);
    const faces = walks.filter((walk) => walk.area > 0).map((walk) => {
      const positive = walk.loops.filter((loop) => loop.signedArea > 0);
      if (positive.length !== 1) refuse(`The region near ${at(walk.cycle[0].from.pos)} has an unsupported boundary topology.`);
      const halves = walk.cycle;
      // Whole curves only: every piece of each curve on the boundary is on this boundary (pieces
      // split off only by pruned dangling geometry still count as one whole curve).
      const used = new Map();
      for (const h of halves) used.set(h.edge.id, (used.get(h.edge.id) ?? new Set()).add(h.edge));
      const whole = [...used].every(([id, set]) => set.size === pieces.get(id));
      const tokens = halves.map((h) => JSON.stringify([h.edge.id, h.from.key, h.to.key, h.forward ? (h.edge.kind === 'line' || h.edge.kind === 'curve' ? true : h.edge.ccw) : (h.edge.kind === 'line' || h.edge.kind === 'curve' ? false : !h.edge.ccw)]));
      const rotations = tokens.map((_, i) => JSON.stringify([...tokens.slice(i), ...tokens.slice(0, i)]));
      return {
        legacy: whole ? [...new Set(halves.map((h) => h.edge.id))].sort().join('+') : null,
        region: `region:${rotations.sort()[0]}`,
        outer: positive[0], touching: walk.loops.filter((loop) => loop !== positive[0]),
      };
    });
    components.push({ envelope: outer[0].loops, faces });
  }
  // Whole-curve keys are unique in a planar arrangement; fall back to boundary keys if not.
  const all = components.flatMap((c) => c.faces);
  for (const face of all) face.key = face.legacy && all.filter((other) => other.legacy === face.legacy).length === 1 ? face.legacy : face.region;

  // Open chains: connected groups of pruned geometry.
  const openParent = new Map();
  const openRoot = (v) => { while (openParent.get(v) !== v) v = openParent.get(v); return v; };
  for (const edge of openEdges) for (const v of [edge.from, edge.to]) if (!openParent.has(v)) openParent.set(v, v);
  for (const edge of openEdges) openParent.set(openRoot(edge.from), openRoot(edge.to));
  const openCount = new Set([...openParent.keys()].map(openRoot)).size;
  return { components, openCount };
}
