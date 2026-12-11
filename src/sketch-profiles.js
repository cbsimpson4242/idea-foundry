import { distance, pointInPolygon, polygonCentroid, widestStretch } from './sketch-geometry.js';
import { coordinates, curveOf, validateSketchStructure } from './sketch-model.js';
import { arrange, ArrangementError } from './sketch-arrangement.js';
import { textComponents } from './sketch-text.js';

export { pickProfiles, profilePicked } from './sketch-text.js';

// Closed profiles of a sketch: the regions a Profile Extrude can turn into a solid.
//
// Non-construction lines, arcs, circles, ellipses, ellipse arcs and splines bound profiles. They form
// a planar arrangement (see sketch-arrangement.js): curves are split where they cross, touch or meet,
// dangling geometry is ignored, and every enclosed region is its own profile, bounded by exact
// pieces (lines, circular arcs, ellipse arcs, cubic spline pieces). A connected group of curves drawn
// inside a region is a hole in it, and each region inside that group is again its own profile. Shared
// stretches of boundary (duplicate or overlapping curves) are refused explicitly; a filled contour is
// never guessed. Projected geometry takes part like any other curve.
//
// Text (sketch-text.js) adds its glyph contours whole: each is a closed loop of exact lines and Beziers that crosses nothing (a text
// that crosses other geometry is refused), so it joins the nesting below as a component of its own, without the pairwise
// arrangement (a few hundred characters are thousands of pieces). Its regions carry { text, ink }, and those of touching letters
// `unite` (with the hole loops of a region around them), which the kernel unites exactly. While a text's font is still loading the
// analysis says so (`loading`) and is not cached.
const endIds = (entity) => (entity.kind === 'line' ? [entity.a, entity.b] : entity.kind === 'arc' || entity.kind === 'ellipseArc' ? [entity.s, entity.e]
  : entity.kind === 'spline' ? (entity.closed ? [entity.points[0]] : [entity.points[0], entity.points.at(-1)]) : []);
const BOUNDARY_KINDS = ['line', 'arc', 'circle', 'ellipse', 'ellipseArc', 'spline'];

const probe = (loop) => loop.polygon[0];
function boxOf(polygon) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of polygon) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

export function analyzeSketch(sketch) {
  const fail = (error, openCount = 0) => ({ profiles: [], error, openCount });
  try { validateSketchStructure(sketch); } catch (error) { return fail(error.message); }
  const items = sketch.entities.filter((entity) => !entity.construction && BOUNDARY_KINDS.includes(entity.kind))
    .map((entity) => ({ entity, curve: curveOf(sketch, entity), ends: endIds(entity).map((id) => ({ id, pos: coordinates(sketch, id) })) }))
    .filter((item) => item.curve);
  const hasText = sketch.entities.some((entity) => entity.kind === 'text' && !entity.construction);
  if (!items.length && !hasText) return { profiles: [], error: null, openCount: 0 };
  let arrangement, texts;
  try {
    arrangement = items.length ? arrange(items) : { openCount: 0, components: [] };
    texts = hasText ? textComponents(sketch, items) : [];
  } catch (error) {
    if (error instanceof ArrangementError) return error.fontLoading ? { ...fail(error.message), loading: true } : fail(error.message);
    throw error;
  }
  const { openCount } = arrangement;
  const components = [...arrangement.components, ...texts];
  // Each component sits inside the smallest region of another component that contains it.
  const faces = components.flatMap((component) => component.faces.map((face) => ({ face, component, box: boxOf(face.outer.polygon) })));
  const holesOf = new Map(faces.map(({ face }) => [face, []]));
  for (const component of components) {
    const point = probe(component.envelope[0]);
    let host = null;
    for (const item of faces) {
      const b = item.box;
      if (item.component === component || point[0] < b[0] || point[0] > b[2] || point[1] < b[1] || point[1] > b[3]) continue;
      if (host && host.face.outer.area <= item.face.outer.area) continue;
      if (pointInPolygon(point, item.face.outer.polygon) && !item.face.touching.some((loop) => pointInPolygon(point, loop.polygon))) host = item;
    }
    if (host) holesOf.get(host.face).push(...component.envelope);
  }
  const profiles = faces.map(({ face }) => {
    const holes = [...face.touching, ...holesOf.get(face)];
    const polygon = face.outer.polygon;
    const holePolygons = holes.map((hole) => hole.polygon);
    const inside = (point) => pointInPolygon(point, polygon) && !holePolygons.some((hole) => pointInPolygon(point, hole));
    const strip = ({ halves, ...loop }) => { void halves; return loop; };
    return {
      key: face.key, outer: strip(face.outer), holes: holes.map(strip), ...(face.text !== undefined ? { text: face.text, ink: face.ink } : {}),
      ...(face.unite ? { unite: face.unite, uniteLabel: face.uniteLabel } : {}),
      area: face.outer.area - holes.reduce((sum, hole) => sum + hole.area, 0),
      entityIds: [...new Set([...face.outer.ids, ...holes.flatMap((hole) => hole.ids)])],
      contains: inside, centroid: interiorPoint(polygon, inside, holePolygons, face.hint),
    };
  });
  profiles.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { profiles, error: null, openCount };
}

// A point inside a profile near its centre (the centroid, unless that falls in a hole or outside; then the middle of the widest
// inside stretch of a few horizontal lines across it, and only then a grid search). A text region brings a `hint`, worked out
// once in the text's own frame.
function interiorPoint(polygon, inside, holes = [], hint = null) {
  if (hint && inside(hint)) return hint;
  const centroid = polygonCentroid(polygon);
  if (inside(centroid)) return centroid;
  const stretch = widestStretch([polygon, ...holes]);
  if (stretch && inside(stretch)) return stretch;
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
    if (result.loading) return result;
    for (const profile of result.profiles) Object.freeze(profile);
    Object.freeze(result.profiles);
    Object.freeze(result);
  }
  analysisByValue.set(key, result);
  if (analysisByValue.size > ANALYSIS_CACHE_SIZE) analysisByValue.delete(analysisByValue.keys().next().value);
  analysisByObject.set(sketch, result);
  return result;
}
