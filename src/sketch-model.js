import { validateSketchPatterns } from './sketch-patterns.js';
import { arcSpan, distance, EPS } from './sketch-geometry.js';
import { ellipseArcParams, splineSamplePoints } from './sketch-curves.js';
import { isText, validateTextFields } from './sketch-text-model.js';

// A sketch is a planar feature:
//   { id, type: 'sketch', placement, points: [{ id, u, v }], entities: [...], constraints: [...], next }
// Points are shared by id, so two lines that end at the same point are joined. Entities:
//   { id, kind: 'line',   a, b, construction }        a, b: point ids
//   { id, kind: 'circle', c, r, construction }        c: centre point id, r: radius (mm)
//   { id, kind: 'arc',    c, s, e, ccw, construction } centre / start / end point ids; the arc
//                                                       runs from s to e about c (ccw or not)
//   { id, kind: 'point',  p, construction }           a sketch point that exists by itself
//   { id, kind: 'ellipse', c, m, r, construction }    c: centre, m: end of one axis (its semi-axis
//                                                       is |m - c|), r: the other semi-axis (mm)
//   { id, kind: 'spline', points: [ids], closed?, tangents?: { start?: [du, dv], end?: [du, dv] }, construction }
//                                                     a fit-point spline through its points (C2 cubic,
//                                                     chord-length parameter; see sketch-curves.js)
//   { id, kind: 'ellipseArc', c, m, r, s, e, ccw, construction }  part of an ellipse from s to e
//   { id, kind: 'text', line, text, font, height, bold?, italic?, halign, valign, mirror?, construction }
//                                                     text kept as text (sketch-text.js): `line` is its baseline, a
//                                                     construction line it owns (anchor at its start); file version 19
// Any entity may carry `projected: projectionId`: linked reference geometry (Project), whose points
// the solver holds fixed; `sketch.projections` lists the links (see sketch-project.js).
// Points and ellipses are file version 3; splines, ellipse arcs, projections and every constraint or
// dimension kind added with the full solver are version 5 (see project.js and usesVersion5).
// Constraints (all remembered with the sketch and re-solved on every edit):
//   { id, type: 'coincident', points: [a, b] }        or { points: [p], entity } (point on a curve)
//   { id, type: 'horizontal' | 'vertical', line } or { ..., points: [a, b] }
//   { id, type: 'parallel' | 'perpendicular' | 'collinear', lines: [a, b] }
//   { id, type: 'equal', entities: [a, b] }          two lines, or two circles / arcs
//   { id, type: 'concentric', entities: [a, b] }     circles, arcs, ellipses
//   { id, type: 'midpoint', points: [p], line | entity }  p at the middle of a line or arc
//   { id, type: 'fix', points: [...] } | { id, type: 'fix', entity }
//   { id, type: 'tangent', entities: [a, b], internal? }  line / circle / arc pairs
//   { id, type: 'symmetric', points: [p, q], line } | { entities: [a, b], line, pairs: [[p, q], ...] }
// Dimensions (driving unless `driven: true`, which only measures and is shown in parentheses):
//   { id, type: 'length', line, value }
//   { id, type: 'radius' | 'diameter', entity, value, axis? }  circle / arc; ellipse with axis 1 | 2
//   { id, type: 'distance', points: [p, q], orient?: 'aligned' | 'horizontal' | 'vertical', value }
//   { id, type: 'distance', points: [p], line, value } point to line; { lines: [a, b], value } parallel lines
//   { id, type: 'angle', lines: [a, b], value (degrees), sense, flip? }
//   { id, type: 'arcLength', entity, value }
//   { id, type: 'offset', entities: [source, copy, ...], signs: [...], value }
// A dimension may carry `label: [du, dv]`, where the user placed its text relative to its anchor.
// The ids '@origin', '@x' and '@y' name the sketch origin and its axes: fixed references any
// constraint or dimension may use.
// `next` is a counter so ids are never reused after a deletion. Pure data and maths.
export const isSketch = (feature) => feature?.type === 'sketch';
export const CONSTRAINT_TYPES = ['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'equal', 'length', 'radius', 'diameter',
  'collinear', 'concentric', 'midpoint', 'fix', 'tangent', 'symmetric', 'distance', 'angle', 'arcLength', 'offset'];
export const DIMENSION_TYPES = ['length', 'radius', 'diameter', 'distance', 'angle', 'arcLength', 'offset'];
export const isDimension = (constraint) => DIMENSION_TYPES.includes(constraint?.type);
export const isDriving = (constraint) => !constraint?.driven;
export const MIN_SIZE = 1e-6;
export const ORIGIN = '@origin';
export const X_AXIS = '@x';
export const Y_AXIS = '@y';
export const REFERENCE_IDS = [ORIGIN, X_AXIS, Y_AXIS];
export const isReference = (id) => REFERENCE_IDS.includes(id);
// Every sketch point / entity id a constraint refers to (references to the origin and axes excluded).
export const constraintRefs = (c) => [c.line, c.entity, ...(c.lines ?? []), ...(c.entities ?? []), ...(c.points ?? []), ...(c.pairs ?? []).flat()]
  .filter((id) => typeof id === 'string' && id && !isReference(id));

export const emptySketch = (placement = null) => ({ type: 'sketch', placement, points: [], entities: [], constraints: [], next: 1 });

export const pointOf = (sketch, id) => sketch.points.find((point) => point.id === id) ?? null;
export const entityOf = (sketch, id) => sketch.entities.find((entity) => entity.id === id) ?? null;
export const coordinates = (sketch, id) => { const point = pointOf(sketch, id); return point ? [point.u, point.v] : null; };

// Point ids an entity is defined by.
export const entityPointIds = (entity) => (entity.kind === 'line' ? [entity.a, entity.b] : entity.kind === 'text' ? [] : entity.kind === 'circle' ? [entity.c]
  : entity.kind === 'point' ? [entity.p] : entity.kind === 'ellipse' ? [entity.c, entity.m] : entity.kind === 'spline' ? [...entity.points]
  : entity.kind === 'ellipseArc' ? [entity.c, entity.m, entity.s, entity.e] : [entity.c, entity.s, entity.e]);
// Entity fields that hold point ids (for copying and re-mapping entities). A spline's fit points are
// the `points` array: use mapEntityPoints to re-map every kind.
export const POINT_FIELDS = ['a', 'b', 'c', 's', 'e', 'p', 'm'];
export function mapEntityPoints(entity, map) {
  for (const field of POINT_FIELDS) if (typeof entity[field] === 'string') entity[field] = map(entity[field]);
  if (Array.isArray(entity.points)) entity.points = entity.points.map(map);
  return entity;
}
export const ENTITY_KINDS = ['line', 'circle', 'arc', 'point', 'ellipse', 'spline', 'ellipseArc', 'text'];
// Version 19: sketch text, which an older app would refuse as an unknown entity kind.
export const usesTextVersion = (sketch) => sketch?.type === 'sketch' && Boolean(sketch.entities?.some(isText));
export const usesVersion3 = (sketch) => sketch?.type === 'sketch' && sketch.entities?.some((entity) => entity.kind === 'point' || entity.kind === 'ellipse');
// Version 5: anything only the full solver and the later sketch tools can describe. An older app
// would refuse these (or worse, solve them differently), so such a file says so in its version.
const V1_CONSTRAINTS = ['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'equal', 'length', 'radius', 'diameter'];
export const usesVersion5 = (sketch) => sketch?.type === 'sketch' && (
  (sketch.projections?.length ?? 0) > 0 ||
  sketch.entities?.some((entity) => entity.kind === 'spline' || entity.kind === 'ellipseArc' || entity.projected !== undefined) ||
  sketch.constraints?.some((c) => !V1_CONSTRAINTS.includes(c.type) || c.driven !== undefined || c.axis !== undefined || c.internal !== undefined ||
    [c.line, c.entity, ...(c.lines ?? []), ...(c.entities ?? []), ...(c.points ?? [])].some(isReference) ||
    (c.type === 'coincident' && c.entity !== undefined) ||
    (c.type === 'diameter' && sketch.entities.find((e) => e.id === c.entity)?.kind !== 'circle')));

// Plain geometry for an entity (see sketch-geometry.js), or null when a point is missing.
export function curveOf(sketch, entity) {
  // A text is many curves (sketch-text.js textGeometry), not one.
  if (entity.kind === 'point' || entity.kind === 'text') return null;
  if (entity.kind === 'spline') {
    const points = entity.points.map((id) => coordinates(sketch, id));
    if (points.some((p) => !p)) return null;
    return { kind: 'spline', points, closed: Boolean(entity.closed), tangents: entity.tangents ?? null };
  }
  if (entity.kind === 'ellipseArc') {
    const [c, m, s, e] = [entity.c, entity.m, entity.s, entity.e].map((id) => coordinates(sketch, id));
    return c && m && s && e ? { kind: 'ellipseArc', c, m, r: entity.r, s, e, ccw: entity.ccw !== false } : null;
  }
  if (entity.kind === 'ellipse') {
    const c = coordinates(sketch, entity.c);
    const m = coordinates(sketch, entity.m);
    return c && m ? { kind: 'ellipse', c, m, r: entity.r } : null;
  }
  if (entity.kind === 'line') {
    const a = coordinates(sketch, entity.a);
    const b = coordinates(sketch, entity.b);
    return a && b ? { kind: 'line', a, b } : null;
  }
  const c = coordinates(sketch, entity.c);
  if (!c) return null;
  if (entity.kind === 'circle') return { kind: 'circle', c, r: entity.r };
  const s = coordinates(sketch, entity.s);
  const e = coordinates(sketch, entity.e);
  return s && e ? { kind: 'arc', c, s, e, ccw: entity.ccw !== false } : null;
}

export const radiusOf = (sketch, entity) => (entity.kind === 'circle' ? entity.r : entity.kind === 'arc' ? distance(coordinates(sketch, entity.c), coordinates(sketch, entity.s)) : NaN);

// The next id with `prefix`, never reusing one that a deleted item had.
export function allocate(sketch, prefix) {
  const reserved = (sketch.patterns ?? []).flatMap(p => [p, ...(p.instances ?? []).flatMap(i => [...Object.values(i.points), ...Object.values(i.entities)].map(id => ({id})))]);
  const used = [...sketch.points, ...sketch.entities, ...sketch.constraints, ...reserved].map(({ id }) => Number(String(id).replace(/^\D+/, '')) || 0);
  const number = used.reduce((next, value) => Math.max(next, value + 1), sketch.next ?? 1);
  sketch.next = number + 1;
  return `${prefix}${number}`;
}

export const sketchBounds = (sketch) => {
  const us = sketch.points.map((point) => point.u);
  const vs = sketch.points.map((point) => point.v);
  for (const entity of sketch.entities) {
    if (entity.kind === 'spline') { const curve = curveOf(sketch, entity); if (curve) for (const [u, v] of splineSamplePoints(curve, 8)) { us.push(u); vs.push(v); } continue; }
    if (entity.kind !== 'circle' && entity.kind !== 'ellipse') continue;
    const [u, v] = coordinates(sketch, entity.c);
    const r = entity.kind === 'circle' ? entity.r : Math.max(entity.r, distance(coordinates(sketch, entity.c), coordinates(sketch, entity.m)));
    us.push(u - r, u + r);
    vs.push(v - r, v + r);
  }
  return us.length ? { min: [Math.min(...us), Math.min(...vs)], max: [Math.max(...us), Math.max(...vs)] } : null;
};

export function validateSketchStructure(feature) {
  const fail = (message) => { throw new Error(message); };
  if (!feature || typeof feature !== 'object') fail('Unknown sketch.');
  if (!feature.placement) fail('Sketch requires a placement plane.');
  const { points, entities, constraints } = feature;
  if (![points, entities, constraints].every(Array.isArray)) fail('Sketch data is incomplete.');
  const ids = new Set();
  const claim = (id, what) => {
    if (typeof id !== 'string' || !id) fail(`A sketch ${what} has no id.`);
    if (ids.has(id)) fail(`Sketch id ${id} is used twice.`);
    ids.add(id);
  };
  for (const point of points) {
    claim(point.id, 'point');
    if (!Number.isFinite(point.u) || !Number.isFinite(point.v)) fail(`Sketch point ${point.id} has a non-finite position.`);
  }
  const pointIds = new Set(points.map(({ id }) => id));
  const needPoints = (entity, list) => list.forEach((id) => { if (!pointIds.has(id)) fail(`Sketch ${entity.kind} ${entity.id} uses a point that does not exist.`); });
  for (const entity of entities) {
    claim(entity.id, 'entity');
    if (typeof entity.construction !== 'boolean') fail(`Sketch entity ${entity.id} must say whether it is construction geometry.`);
    if (entity.kind === 'line') {
      needPoints(entity, [entity.a, entity.b]);
      if (entity.a === entity.b || distance(coordinates(feature, entity.a), coordinates(feature, entity.b)) <= MIN_SIZE) fail(`Sketch line ${entity.id} has no length.`);
    } else if (entity.kind === 'circle') {
      needPoints(entity, [entity.c]);
      if (!Number.isFinite(entity.r) || !(entity.r > MIN_SIZE)) fail(`Sketch circle ${entity.id} needs a positive radius.`);
    } else if (entity.kind === 'arc') {
      needPoints(entity, [entity.c, entity.s, entity.e]);
      const c = coordinates(feature, entity.c);
      const s = coordinates(feature, entity.s);
      const e = coordinates(feature, entity.e);
      const reach = Math.max(1, distance(c, s));
      if (!arcSpan(c, s, e, entity.ccw !== false)) fail(`Sketch arc ${entity.id} has no extent.`);
      if (Math.abs(distance(c, s) - distance(c, e)) > 1e-5 * reach) fail(`Sketch arc ${entity.id} is not circular.`);
    } else if (entity.kind === 'spline') {
      if (!Array.isArray(entity.points) || entity.points.length < (entity.closed ? 3 : 2) || entity.points.length > 200) fail(`Sketch spline ${entity.id} needs ${entity.closed ? 'three' : 'two'} to 200 fit points.`);
      needPoints(entity, entity.points);
      if (entity.closed !== undefined && typeof entity.closed !== 'boolean') fail(`Sketch spline ${entity.id} has an invalid closed flag.`);
      const fit = entity.points.map((id) => coordinates(feature, id));
      for (let i = 0; i < fit.length; i++) {
        const next = fit[(i + 1) % fit.length];
        if ((i + 1 < fit.length || entity.closed) && distance(fit[i], next) <= MIN_SIZE) fail(`Sketch spline ${entity.id} has two fit points in the same place.`);
      }
      const t = entity.tangents;
      if (t !== undefined && t !== null && (typeof t !== 'object' || ['start', 'end'].some((key) => t[key] !== undefined && t[key] !== null && !(Array.isArray(t[key]) && t[key].length === 2 && t[key].every(Number.isFinite) && Math.hypot(...t[key]) > MIN_SIZE)))) fail(`Sketch spline ${entity.id} has an invalid end tangent.`);
      if (entity.closed && t && (t.start || t.end)) fail(`Sketch spline ${entity.id} is closed and has no end tangents.`);
    } else if (entity.kind === 'ellipseArc') {
      needPoints(entity, [entity.c, entity.m, entity.s, entity.e]);
      if (distance(coordinates(feature, entity.c), coordinates(feature, entity.m)) <= MIN_SIZE) fail(`Sketch ellipse arc ${entity.id} needs a non-zero axis.`);
      if (!Number.isFinite(entity.r) || !(entity.r > MIN_SIZE)) fail(`Sketch ellipse arc ${entity.id} needs a positive second radius.`);
      if (typeof entity.ccw !== 'boolean') fail(`Sketch ellipse arc ${entity.id} must say which way it runs.`);
      const params = ellipseArcParams(curveOf(feature, entity));
      if (!params || params.off > 1e-5 * Math.max(1, params.a)) fail(`Sketch ellipse arc ${entity.id} has an end that is not on its ellipse.`);
    } else if (entity.kind === 'point') {
      needPoints(entity, [entity.p]);
    } else if (entity.kind === 'text') {
      validateTextFields(entity);
    } else if (entity.kind === 'ellipse') {
      needPoints(entity, [entity.c, entity.m]);
      if (entity.c === entity.m || distance(coordinates(feature, entity.c), coordinates(feature, entity.m)) <= MIN_SIZE) fail(`Sketch ellipse ${entity.id} needs a non-zero axis.`);
      if (!Number.isFinite(entity.r) || !(entity.r > MIN_SIZE)) fail(`Sketch ellipse ${entity.id} needs a positive second radius.`);
    } else {
      fail(`Sketch entity ${entity.id} has an unsupported kind.`);
    }
  }
  // A text's baseline is a construction line of the sketch that no other text uses.
  const baselines = new Set();
  for (const entity of entities.filter(isText)) {
    const line = entities.find((e) => e.id === entity.line);
    if (!line || line.kind !== 'line') fail(`Sketch text ${entity.id} has no baseline line.`);
    if (!line.construction) fail(`The baseline of sketch text ${entity.id} must be construction geometry.`);
    if (baselines.has(line.id)) fail(`Sketch line ${line.id} is the baseline of two texts.`);
    baselines.add(line.id);
  }
  for (const entity of entities) if (entity.projected !== undefined && (typeof entity.projected !== 'string' || !(feature.projections ?? []).some((p) => p.id === entity.projected))) fail(`Sketch entity ${entity.id} is linked to a projection that does not exist.`);
  if (feature.projections !== undefined) {
    if (!Array.isArray(feature.projections)) fail('Sketch projections must be a list.');
    for (const projection of feature.projections) {
      claim(projection?.id, 'projection');
      if (!projection.source || typeof projection.source !== 'object' || !['edge', 'face', 'vertex', 'construction'].includes(projection.source.kind)) fail(`Sketch projection ${projection.id} has no source.`);
      if (projection.source.kind === 'construction' && (typeof projection.source.construction !== 'string' || !projection.source.construction)) fail(`Sketch projection ${projection.id} names no construction axis or point.`);
    }
  }
  for (const constraint of constraints) claim(constraint.id, 'constraint');
  validateSketchPatterns(feature);
  void EPS;
}
