import { distance, pointInPolygon, polygonCentroid } from './sketch-geometry.js';
import { coordinates, curveOf, validateSketchStructure } from './sketch-model.js';
import { arrange, ArrangementError } from './sketch-arrangement.js';

// Closed profiles of a sketch: the regions a Profile Extrude can turn into a solid.
//
// Non-construction lines, arcs, circles, ellipses, ellipse arcs and splines bound profiles. They form
// a planar arrangement (see sketch-arrangement.js): curves are split where they cross, touch or meet,
// dangling geometry is ignored, and every enclosed region is its own profile, bounded by exact
// pieces (lines, circular arcs, ellipse arcs, cubic spline pieces). A connected group of curves drawn
// inside a region is a hole in it, and each region inside that group is again its own profile. Shared
// stretches of boundary (duplicate or overlapping curves) are refused explicitly; a filled contour is
// never guessed. Projected geometry takes part like any other curve.
const endIds = (entity) => (entity.kind === 'line' ? [entity.a, entity.b] : entity.kind === 'arc' || entity.kind === 'ellipseArc' ? [entity.s, entity.e]
  : entity.kind === 'spline' ? (entity.closed ? [entity.points[0]] : [entity.points[0], entity.points.at(-1)]) : []);
const BOUNDARY_KINDS = ['line', 'arc', 'circle', 'ellipse', 'ellipseArc', 'spline'];

const probe = (loop) => loop.polygon[0];

export function analyzeSketch(sketch) {
  const fail = (error, openCount = 0) => ({ profiles: [], error, openCount });
  try { validateSketchStructure(sketch); } catch (error) { return fail(error.message); }
  const items = sketch.entities.filter((entity) => !entity.construction && BOUNDARY_KINDS.includes(entity.kind))
    .map((entity) => ({ entity, curve: curveOf(sketch, entity), ends: endIds(entity).map((id) => ({ id, pos: coordinates(sketch, id) })) }))
    .filter((item) => item.curve);
  if (!items.length) return { profiles: [], error: null, openCount: 0 };
  let arrangement;
  try { arrangement = arrange(items); } catch (error) {
    if (error instanceof ArrangementError) return fail(error.message);
    throw error;
  }
  const { openCount, components } = arrangement;
  // Each component sits inside the smallest region of another component that contains it.
  const faces = components.flatMap((component) => component.faces.map((face) => ({ face, component })));
  const holesOf = new Map(faces.map(({ face }) => [face, []]));
  for (const component of components) {
    const point = probe(component.envelope[0]);
    const host = faces.filter((item) => item.component !== component && pointInPolygon(point, item.face.outer.polygon) && !item.face.touching.some((loop) => pointInPolygon(point, loop.polygon)))
      .sort((a, b) => a.face.outer.area - b.face.outer.area)[0];
    if (host) holesOf.get(host.face).push(...component.envelope);
  }
  const profiles = faces.map(({ face }) => {
    const holes = [...face.touching, ...holesOf.get(face)];
    const polygon = face.outer.polygon;
    const holePolygons = holes.map((hole) => hole.polygon);
    const inside = (point) => pointInPolygon(point, polygon) && !holePolygons.some((hole) => pointInPolygon(point, hole));
    const strip = ({ halves, ...loop }) => { void halves; return loop; };
    return {
      key: face.key, outer: strip(face.outer), holes: holes.map(strip),
      area: face.outer.area - holes.reduce((sum, hole) => sum + hole.area, 0),
      entityIds: [...new Set([...face.outer.ids, ...holes.flatMap((hole) => hole.ids)])],
      contains: inside, centroid: interiorPoint(polygon, inside),
    };
  });
  profiles.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { profiles, error: null, openCount };
}

// A point inside a profile near its centre (the centroid, unless that falls in a hole or outside).
function interiorPoint(polygon, inside) {
  const centroid = polygonCentroid(polygon);
  if (inside(centroid)) return centroid;
  const us = polygon.map((p) => p[0]);
  const vs = polygon.map((p) => p[1]);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  let best = null;
  for (const n of [24, 96]) {
    for (let i = 1; i < n; i++) {
      for (let j = 1; j < n; j++) {
        const candidate = [u0 + (u1 - u0) * i / n, v0 + (v1 - v0) * j / n];
        if (!inside(candidate)) continue;
        const spread = distance(candidate, centroid);
        if (!best || spread < best.spread) best = { candidate, spread };
      }
    }
    if (best) break;
  }
  return best ? best.candidate : centroid;
}

// The profiles, or an Error saying why there are none (ambiguous geometry, or nothing closed).
export function profilesOf(sketch) {
  const { profiles, error } = analyzeSketch(sketch);
  if (error) throw new Error(error);
  if (!profiles.length) throw new Error('This sketch has no closed profile: draw a closed loop or circle (construction geometry does not count).');
  return profiles;
}

// analyzeSketch, computed once per sketch content: what the sketch layer redraws on every camera frame. Keyed by the sketch
// object first (a model state's sketches are new objects only when the state changes), then by the value of what the analysis
// reads (placement present, points, entities, constraints, projections, patterns), so an unchanged sketch in a new model state
// is not analysed again. The result is shared: callers must not change it (it is frozen, shallowly, to make that loud).
const ANALYSIS_CACHE_SIZE = 512;
const analysisByObject = new WeakMap();
const analysisByValue = new Map();

export function sketchAnalysisKey(sketch) {
  if (!sketch || typeof sketch !== 'object') return '';
  const { placement, points, entities, constraints, projections, patterns } = sketch;
  return JSON.stringify([Boolean(placement), points, entities, constraints, projections, patterns]);
}

export function analyzeSketchCached(sketch) {
  if (!sketch || typeof sketch !== 'object') return analyzeSketch(sketch);
  const known = analysisByObject.get(sketch);
  if (known) return known;
  const key = sketchAnalysisKey(sketch);
  let result = analysisByValue.get(key);
  if (result) {
    // Most recently used last, so the oldest entry is the first to go.
    analysisByValue.delete(key);
  } else {
    result = analyzeSketch(sketch);
    for (const profile of result.profiles) Object.freeze(profile);
    Object.freeze(result.profiles);
    Object.freeze(result);
  }
  analysisByValue.set(key, result);
  if (analysisByValue.size > ANALYSIS_CACHE_SIZE) analysisByValue.delete(analysisByValue.keys().next().value);
  analysisByObject.set(sketch, result);
  return result;
}
