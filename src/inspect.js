// Inspect > Measure: selection rules, units and result rows. Pure maths and data: no DOM, viewport or
// kernel. The exact numbers (lengths, areas, radii, minimum and circular distances) come from OCCT through
// inspect-kernel.js; this module only chooses, combines and formats them. Display polylines (edge samples,
// sketch profile outlines) are used for picking and drawing only, never for a number.
export const MODES = ['geometry', 'body', 'component'];
export const MODE_LABELS = { geometry: 'Faces, Edges and Vertices', body: 'Bodies', component: 'Components' };
// Every filter is available: components are real (state.metadata.assembly) and measured as exact compounds of their solid bodies.
export const UNAVAILABLE_MODES = Object.freeze([]);
export const PRECISIONS = ['all', 0, 1, 2, 3, 4, 5, 6];
export const PRECISION_LABELS = { all: 'All Decimals', 0: '0', 1: '0.0', 2: '0.00', 3: '0.000', 4: '0.0000', 5: '0.00000', 6: '0.000000' };
export const DEFAULT_PRECISION = 3;
export const MAX_PRECISION = 6;
export const MM_PER_INCH = 25.4;
export const PREFS_KEY = 'idea-foundry.measure';
// The document is millimetres. Other units are display conversions only; geometry is never rescaled.
export const LENGTH_UNITS = Object.freeze({
  mm: { label: 'mm', factor: 1 }, cm: { label: 'cm', factor: 0.1 }, m: { label: 'm', factor: 0.001 },
  in: { label: 'in', factor: 1 / MM_PER_INCH }, ft: { label: 'ft', factor: 1 / (12 * MM_PER_INCH) },
});
export const SECONDARY_UNITS = ['none', 'in', 'ft', 'cm', 'm'];
export const SECONDARY_LABELS = { none: 'None', in: 'Inches (in)', ft: 'Feet (ft)', cm: 'Centimetres (cm)', m: 'Metres (m)' };
export const DELTA_MODES = ['none', 'global'];
export const DELTA_LABELS = { none: 'None', global: 'Global' };
export const DEFAULT_PREFS = Object.freeze({ precision: DEFAULT_PRECISION, secondary: 'none', delta: 'none' });
export const MAX_VERTICES = 3; // three vertices give an angle; a fourth starts a new measurement
export const ZERO_DISTANCE = 1e-7;
export const MATCH_TOLERANCE = 1e-5;

const round = (value) => Math.round(value * 1e6) / 1e6 + 0;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const isFinitePoint = (point) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const closePoints = (a, b, tolerance = MATCH_TOLERANCE) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance * Math.max(1, Math.abs(value), Math.abs(b[axis])));

// ---- Preferences ---------------------------------------------------------------------------
// precision: 'all' (every digit JavaScript holds) or 0-6 decimals; secondary: an extra display unit; delta: XYZ delta for
// point pairs. Older stored preferences were { precision, inches } - inches:true becomes secondary 'in'.
export function normalizePrefs(raw) {
  const precision = raw?.precision === 'all' || (Number.isInteger(raw?.precision) && raw.precision >= 0 && raw.precision <= MAX_PRECISION) ? raw.precision : DEFAULT_PRECISION;
  const secondary = SECONDARY_UNITS.includes(raw?.secondary) ? raw.secondary : raw?.secondary === undefined && raw?.inches === true ? 'in' : 'none';
  const delta = DELTA_MODES.includes(raw?.delta) ? raw.delta : 'none';
  return { precision, secondary, delta };
}
export function loadPrefs(storage) {
  try { return normalizePrefs(JSON.parse(storage?.getItem(PREFS_KEY) ?? 'null')); } catch { return { ...DEFAULT_PREFS }; }
}
export function savePrefs(storage, prefs) {
  try { storage?.setItem(PREFS_KEY, JSON.stringify(normalizePrefs(prefs))); return true; } catch { return false; }
}

// ---- Entities -------------------------------------------------------------------------
// A selectable thing, remembered by a stable reference into the accepted document's current exact geometry:
//   { type: 'vertex', body, point, snap?, origin? }   a B-rep vertex, a snap point, a sketch point or the world origin
//   { type: 'edge', body, index, a, m, b, curve? }     index into the body's exact edges, plus its ends and midpoint
//   { type: 'face', body, index, center }              index into the body's exact faces (a sketch profile is face 0 of its own body)
//   { type: 'body', body }
// Finished sketch geometry uses the worker's temporary `inspect:<sketch>:<kind>:<key>` ids as `body`; the UI adds
// `owner: { sketch, kind, key }` so it can name and hide it. `owner` never goes to the worker (see requestEntity).
export const vertexEntity = (point, { body = null, snap = null, origin = false } = {}) => ({ type: 'vertex', body, snap, origin, point: [...point] });
export const edgeEntity = (record) => ({ type: 'edge', body: record.body, index: record.index, a: [...record.a], m: [...record.m], b: [...record.b], curve: record.type ?? null });
export const faceEntity = (record) => ({ type: 'face', body: record.body, index: record.index, center: record.center ? [...record.center] : null });
export const bodyEntity = (body) => ({ type: 'body', body });
// A component is measured through the exact solid bodies it owns right now (nested components included). The body list is part of
// the reference, so the worker never measures an old body list under a new component label.
export const componentEntity = (component, bodies, name = component) => ({ type: 'component', component, bodies: [...bodies], name });
export const withOwner = (entity, owners) => {
  const owner = owners?.get?.(entity.body);
  return owner ? { ...entity, owner: { sketch: owner.sketch, kind: owner.kind, key: owner.key } } : entity;
};

export function entityKey(entity) {
  if (entity.type === 'vertex') return `vertex|${entity.origin ? 'origin' : entity.body ?? '-'}|${entity.snap ?? 'vertex'}|${entity.point.map(round).join(',')}`;
  if (entity.type === 'edge' || entity.type === 'face') return `${entity.type}|${entity.body}|${entity.index}`;
  if (entity.type === 'component') return `component|${entity.component}`;
  return `body|${entity.body}`;
}
export const isVertex = (entity) => entity.type === 'vertex';
// The thing that owns a pickable item: one solid, one sketch, or the world origin. Ctrl locks hover snapping to one owner.
export const ownerKey = (entity) => (entity?.owner ? `sketch:${entity.owner.sketch}` : entity?.origin ? 'origin' : entity?.type === 'component' ? `component:${entity.component}` : entity?.body ? `body:${entity.body}` : null);
export const bodyOwnerKey = (body, owners) => { const owner = owners?.get?.(body); return owner ? `sketch:${owner.sketch}` : body ? `body:${body}` : null; };

const SNAP_NAMES = { mid: 'Midpoint', center: 'Arc centre', face: 'Face centre' };
const curveWord = (entity) => (entity.curve === 'CIRCLE' ? (closePoints(entity.a, entity.b) ? 'Circle' : 'Arc') : entity.curve === 'LINE' ? 'Line' : 'Curve');
// `names` is either a body-name function (older callers) or { body(id), sketch(id) }.
export function entityLabel(entity, names = {}) {
  const bodyName = typeof names === 'function' ? names : names.body ?? ((id) => id);
  const sketchName = typeof names === 'function' ? (id) => id : names.sketch ?? ((id) => id);
  if (entity.owner) {
    const where = ` · ${sketchName(entity.owner.sketch)}`;
    if (entity.type === 'vertex') return `${entity.snap ? SNAP_NAMES[entity.snap] ?? 'Snap point' : entity.owner.kind === 'point' ? 'Point' : 'End point'}${where}`;
    if (entity.type === 'edge') return `${curveWord(entity)}${where}`;
    return `Profile${where}`;
  }
  if (entity.type === 'component') return entity.name ?? entity.component;
  const owner = entity.body ? ` · ${bodyName(entity.body)}` : '';
  if (entity.type === 'vertex') return entity.origin ? 'Origin' : `${entity.snap ? SNAP_NAMES[entity.snap] ?? 'Snap point' : 'Vertex'}${owner}`;
  if (entity.type === 'edge') return `Edge${owner}`;
  if (entity.type === 'face') return `Face${owner}`;
  return `${bodyName(entity.body)}`;
}

// One click. Clicking a selected thing removes it. Up to three vertices accumulate (their angle is the
// measurement); anything else holds two; a click past the limit starts a new measurement with that thing.
export function selectEntity(selection, entity) {
  const key = entityKey(entity);
  if (selection.some((item) => entityKey(item) === key)) return selection.filter((item) => entityKey(item) !== key);
  if (!selection.length) return [entity];
  const vertices = isVertex(entity) && selection.every(isVertex);
  return selection.length < (vertices ? MAX_VERTICES : 2) ? [...selection, entity] : [entity];
}

// Selection mode. Geometry picks the most specific thing under the pointer - vertex, then edge, then face (a sketch
// profile is a face) - and never falls back to the body; Bodies picks whole solids only.
export const GEOMETRY_ORDER = ['vertex', 'edge', 'face'];
export function choosePick(candidates, mode = 'geometry') {
  if (mode === 'body') return candidates.body ?? null;
  if (mode === 'component') return candidates.component ?? null;
  for (const type of GEOMETRY_ORDER) if (candidates[type]) return candidates[type];
  return null;
}

// Does the kernel need to be asked? Vertices alone are exact coordinates, so they are measured locally.
export const needsKernel = (selection) => selection.length > 0 && !selection.every(isVertex);

// The reference sent to the worker: just enough to find the same exact geometry again, nothing else.
export function requestEntity(entity) {
  if (entity.type === 'vertex') return { type: 'vertex', body: entity.body, snap: entity.snap, origin: entity.origin, point: [...entity.point] };
  if (entity.type === 'edge') return { type: 'edge', body: entity.body, index: entity.index, a: entity.a, m: entity.m, b: entity.b };
  if (entity.type === 'face') return { type: 'face', body: entity.body, index: entity.index, center: entity.center };
  if (entity.type === 'component') return { type: 'component', component: entity.component, bodies: [...entity.bodies] };
  return { type: 'body', body: entity.body };
}

// ---- Existing selection -> Measure -------------------------------------------------------------
// Faces, edges, components and bodies already selected in the editor become the starting measurement when they map to
// exactly one exact reference. `faces` are mesh face records (a B-rep face has an `index`), `edges` are mesh edge records
// ({ body, a, m, b }) matched against the worker's edges, `components` are selected Browser components ({ id, name, bodies },
// e.g. a linked part's row, which selects all of its bodies), `skipped` counts items the caller could not map.
// Geometry wins over the bodies it lies on; a selected component stands for its own bodies. Anything ambiguous is counted in
// `skipped`; whatever is beyond the two items a measurement holds is counted in `overflow`.
// Preselection never chooses the selection filter: hovering always keeps picking vertices, edges and faces (Fusion), and a
// preselected body or component is simply the first selection.
export function mapPreselection({ faces = [], edges = [], bodies = [], components = [], skipped = 0 } = {}, topology = null) {
  const entities = [];
  let left = skipped;
  for (const face of faces) {
    if (Number.isInteger(face?.index) && face.body && isFinitePoint(face.center)) entities.push(faceEntity(face)); else left++;
  }
  for (const edge of edges) {
    const matches = (topology?.edges ?? []).filter((candidate) => candidate.body === edge.body && edgeSame(candidate, edge));
    if (matches.length === 1) entities.push(edgeEntity(matches[0])); else left++;
  }
  if (!entities.length) {
    const solids = topology?.bodies ? new Set(topology.bodies) : null; // bodies the worker can measure exactly
    const covered = new Set();
    for (const component of components) {
      if (!component?.id || !component.bodies?.length) { left++; continue; }
      entities.push(componentEntity(component.id, component.bodies, component.name ?? component.id));
      for (const body of component.bodies) covered.add(body);
    }
    for (const body of bodies) {
      if (covered.has(body)) continue;
      if (!solids || solids.has(body)) entities.push(bodyEntity(body)); else left++;
    }
  }
  return { entities: entities.slice(0, 2), skipped: left, overflow: Math.max(0, entities.length - 2) };
}
// The panel's notice for what a preselection left out, or '' when nothing was.
export function preselectionNotice({ skipped = 0, overflow = 0 } = {}) {
  const items = (count) => `${count} selected item${count === 1 ? '' : 's'}`;
  const parts = [];
  if (overflow) parts.push(`A measurement holds two selections, so ${items(overflow)} ${overflow === 1 ? 'was' : 'were'} left out.`);
  if (skipped) parts.push(`${items(skipped)} could not be mapped to one exact reference and ${skipped === 1 ? 'was' : 'were'} left out.`);
  return parts.join(' ');
}
function edgeSame(first, second) {
  if (![first.a, first.m, first.b, second.a, second.m, second.b].every(isFinitePoint)) return false;
  const ends = (closePoints(first.a, second.a) && closePoints(first.b, second.b)) || (closePoints(first.a, second.b) && closePoints(first.b, second.a));
  return ends && closePoints(first.m, second.m);
}

// ---- Visible topology (sketch visibility) --------------------------------------------------
// The worker lists every finished sketch regardless of the Browser's eye; hidden sketches are filtered here so they
// are never picked, snapped to, drawn or measured. `isHidden(sketchId)` is the app's real visibility state.
export function visibleTopology(topology, isHidden = () => false) {
  const owners = new Map((topology?.owners ?? []).map((owner) => [owner.body, owner]));
  const shown = (body) => { const owner = owners.get(body); return !owner || !isHidden(owner.sketch); };
  return {
    bodies: topology?.bodies ?? [],
    edges: (topology?.edges ?? []).filter((edge) => shown(edge.body)),
    vertices: (topology?.vertices ?? []).filter((vertex) => shown(vertex.body)),
    profiles: (topology?.profiles ?? []).filter((profile) => shown(profile.body)),
    owners,
    diagnostics: (topology?.diagnostics ?? []).filter((item) => !isHidden(item.sketch)),
  };
}
// Does the document hold anything to measure at all (a solid or a visible finished sketch)?
export const hasMeasurable = (view) => Boolean(view && (view.bodies.length || view.edges.length || view.vertices.length || view.profiles.length));

// ---- Sketch profile picking ------------------------------------------------------------------------
// A profile is a planar region: its outline and holes are world-space polygons from the exact face. Picking intersects
// the pointer ray with the profile's own plane (any orientation) and tests the hit against the actual region, with
// holes cut out. The plane comes from the polygon itself (Newell normal), never from a bounding box.
export function polygonFrame(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return null;
  let normal = [0, 0, 0];
  for (let at = 0; at < polygon.length; at++) normal = add(normal, cross(polygon[at], polygon[(at + 1) % polygon.length]));
  const length = norm(normal);
  if (length < 1e-12) return null;
  normal = scale(normal, 1 / length);
  const origin = polygon[0];
  let u = null;
  for (const point of polygon.slice(1)) {
    const along = sub(point, origin);
    const flat = sub(along, scale(normal, dot(along, normal)));
    if (norm(flat) > 1e-9) { u = scale(flat, 1 / norm(flat)); break; }
  }
  return u ? { origin, normal, u, v: cross(normal, u) } : null;
}
const toPlane = (frame, point) => { const d = sub(point, frame.origin); return [dot(d, frame.u), dot(d, frame.v)]; };
export function pointInPolygon([x, y], polygon) {
  let inside = false;
  for (let at = 0, previous = polygon.length - 1; at < polygon.length; previous = at++) {
    const [x1, y1] = polygon[at];
    const [x2, y2] = polygon[previous];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}
// The nearest profile region in front of `ray` ({ origin, direction }), or null. -> { profile, distance, point }
export function pickProfile(profiles, ray) {
  let best = null;
  for (const profile of profiles ?? []) {
    const frame = polygonFrame(profile.polygon);
    if (!frame) continue;
    const denominator = dot(frame.normal, ray.direction);
    if (Math.abs(denominator) < 1e-12) continue;
    const distance = dot(frame.normal, sub(frame.origin, ray.origin)) / denominator;
    if (!(distance > 0) || (best && distance >= best.distance)) continue;
    const point = add(ray.origin, scale(ray.direction, distance));
    const local = toPlane(frame, point);
    if (!pointInPolygon(local, profile.polygon.map((p) => toPlane(frame, p)))) continue;
    if ((profile.holes ?? []).some((hole) => pointInPolygon(local, hole.map((p) => toPlane(frame, p))))) continue;
    best = { profile, distance, point };
  }
  return best;
}

// ---- Snap points ------------------------------------------------------------------------
// Optional extra pickable points: edge midpoints, arc/circle centres and flat-face centres.
export function snapPoints(topology, faces = []) {
  const points = [];
  for (const edge of topology?.edges ?? []) {
    points.push({ point: edge.m, snap: 'mid', body: edge.body });
    if (edge.center) points.push({ point: edge.center, snap: 'center', body: edge.body });
  }
  for (const face of faces) if (face.plane && face.center) points.push({ point: face.center, snap: 'face', body: face.body });
  return points;
}
// What a hover can pick. Real vertices always; the extra snap points only when asked for and not suppressed (Shift);
// with Ctrl/Cmd held the set is locked to the owner (one solid or sketch) that was under the pointer when it was pressed.
export function vertexCandidates(view, faces, { showSnaps = false, shift = false, lock = null } = {}) {
  const candidates = view.vertices.map(({ body, point }) => ({ point, body }));
  if (showSnaps && !shift) candidates.push(...snapPoints(view, faces));
  return lock ? candidates.filter((candidate) => bodyOwnerKey(candidate.body, view.owners) === lock) : candidates;
}

// ---- Angles ----------------------------------------------------------------------------
// Angle at `b` between the rays to `a` and `c`, in degrees (0-180), or null if a ray has no length.
export function vertexAngle(a, b, c) {
  const u = sub(a, b);
  const v = sub(c, b);
  const length = norm(u) * norm(v);
  if (length < 1e-12) return null;
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / length))) * 180 / Math.PI;
}
// The arc drawn for a 3-point angle: points at 30% of the shorter ray around `b`, from the ray to `a` to the ray to `c`.
export function anglePoints(a, b, c, steps = 24) {
  const u = sub(a, b);
  const v = sub(c, b);
  const lengthU = norm(u);
  const lengthV = norm(v);
  if (lengthU < 1e-12 || lengthV < 1e-12) return [];
  const eu = scale(u, 1 / lengthU);
  const ev = scale(v, 1 / lengthV);
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(eu, ev))));
  if (theta < 1e-9) return [];
  let side = sub(ev, scale(eu, dot(eu, ev)));
  if (norm(side) < 1e-9) side = cross(eu, Math.abs(eu[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]); // a straight angle: any half circle
  side = scale(side, 1 / norm(side));
  const radius = Math.min(lengthU, lengthV) * 0.3;
  return Array.from({ length: steps + 1 }, (_, step) => {
    const t = (step / steps) * theta;
    return add(b, scale(add(scale(eu, Math.cos(t)), scale(side, Math.sin(t))), radius));
  });
}
// The direction a straight edge runs or the normal a flat face has; anything curved has none.
function direction(details) {
  if (details?.kind === 'edge' && details.curve === 'LINE' && details.direction) return { kind: 'line', vector: details.direction };
  if (details?.kind === 'face' && details.surface === 'PLANE' && details.normal) return { kind: 'plane', vector: details.normal };
  return null;
}
// Angle between two straight edges, two flat faces, or a straight edge and a flat face, in degrees from
// 0 (parallel) to 90 (perpendicular). Directions carry no sign, so this is the acute angle. Null otherwise.
export function angleBetween(first, second) {
  const a = direction(first);
  const b = direction(second);
  if (!a || !b) return null;
  const cosine = Math.min(1, Math.abs(dot(a.vector, b.vector)) / (norm(a.vector) * norm(b.vector)));
  const degrees = a.kind === b.kind ? Math.acos(cosine) : Math.asin(cosine); // line-plane angle runs from the plane
  return degrees * 180 / Math.PI;
}

// ---- Formatting --------------------------------------------------------------------------
// "All Decimals": the shortest decimal that reads back as exactly the same double (up to 17 significant digits), written
// without an exponent. It is everything JavaScript holds, not infinite precision.
export function fullPrecision(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(number);
  const text = String(number === 0 ? 0 : number);
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/i.exec(text);
  if (!match) return text;
  const [, sign, whole, fraction = '', exponent] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}
export function formatNumber(value, precision) {
  if (precision === 'all') return fullPrecision(value);
  const text = Number(value).toFixed(precision);
  return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text;
}
const POWERS = { length: 1, area: 2, volume: 3 };
const SUPERSCRIPT = { 1: '', 2: '²', 3: '³' };
export const unitLabel = (kind, unit = 'mm') => `${LENGTH_UNITS[unit].label}${SUPERSCRIPT[POWERS[kind]]}`;
export const convertValue = (value, kind, unit) => value * LENGTH_UNITS[unit].factor ** POWERS[kind];
// -> { text, secondary }: the value in the document unit (mm) and, when chosen, in the secondary unit.
export function formatValue(value, kind, prefs = DEFAULT_PREFS) {
  if (kind === 'angle') return { text: `${formatNumber(value, prefs.precision)}°`, secondary: null };
  const secondary = prefs.secondary && prefs.secondary !== 'none' && LENGTH_UNITS[prefs.secondary] ? prefs.secondary : null;
  return {
    text: `${formatNumber(value, prefs.precision)} ${unitLabel(kind)}`,
    secondary: secondary ? `${formatNumber(convertValue(value, kind, secondary), prefs.precision)} ${unitLabel(kind, secondary)}` : null,
  };
}

const SURFACE_NAMES = {
  PLANE: 'Planar', CYLINDRE: 'Cylindrical', CONE: 'Conical', SPHERE: 'Spherical', TORUS: 'Toroidal', BEZIER_SURFACE: 'Bézier',
  BSPLINE_SURFACE: 'B-spline', REVOLUTION_SURFACE: 'Revolved', EXTRUSION_SURFACE: 'Extruded', OFFSET_SURFACE: 'Offset', OTHER_SURFACE: 'Other',
};
const CURVE_NAMES = { LINE: 'Line', CIRCLE: 'Circle', ELLIPSE: 'Ellipse', HYPERBOLA: 'Hyperbola', PARABOLA: 'Parabola', BEZIER_CURVE: 'Bézier', BSPLINE_CURVE: 'B-spline', OFFSET_CURVE: 'Offset', OTHER_CURVE: 'Other' };
export const surfaceName = (type) => SURFACE_NAMES[type] ?? 'Other';
export const curveName = (details) => (details.curve === 'CIRCLE' ? (details.closed ? 'Circle' : 'Arc') : CURVE_NAMES[details.curve] ?? 'Other');

// ---- Result model -------------------------------------------------------------------------
// Sections: 'results' (what relates the selections) then 's1', 's2', 's3' (each selection's own exact properties, kept even
// when paired). A row is { id: '<section>.<key>', label, kind, value?, text, secondary, show?, hint? }. `kind` is a number
// kind (length, area, volume, angle), 'text' or 'note' (a plain statement, e.g. "Not available: ..."). `show` says what to
// draw when the row is hovered or focused: { lines: [{ from, to, role }], dots: [point], arcs: [[point...]], entities: [index] }.
function builder(section, prefs) {
  const rows = [];
  const api = {
    rows,
    number(key, label, kind, value, extra = {}) { rows.push({ id: `${section}.${key}`, label, kind, value, ...formatValue(value, kind, prefs), ...extra }); },
    text(key, label, text, extra = {}) { rows.push({ id: `${section}.${key}`, label, kind: 'text', text, secondary: null, ...extra }); },
    note(key, label, text, extra = {}) { rows.push({ id: `${section}.${key}`, label, kind: 'note', text, secondary: null, ...extra }); },
    point(key, label, point, extra = {}) { ['X', 'Y', 'Z'].forEach((axis, at) => api.number(`${key}${'xyz'[at]}`, `${label} ${axis}`, 'length', point[at], extra)); },
  };
  return api;
}
// The three axis-aligned legs from p to q in the global frame: X, then Y, then Z.
export function axisSegments(p, q) {
  const first = [q[0], p[1], p[2]];
  const second = [q[0], q[1], p[2]];
  return [{ from: p, to: first, role: 'x' }, { from: first, to: second, role: 'y' }, { from: second, to: q, role: 'z' }]
    .filter(({ from, to }) => norm(sub(to, from)) > 1e-12);
}

// `mass(entity, detail)` (optional) gives a body's or component's mass from its physical material: { text, density } or { problem }.
function massRows(b, entity, detail, mass) {
  const found = mass ? mass(entity, detail) : null;
  if (found?.text) {
    b.text('mass', 'Mass', found.text);
    if (found.density) b.text('density', 'Density', found.density);
    return;
  }
  b.note('mass', 'Mass', found?.problem ?? 'Not available: no material density is assigned');
}
function detailRows(entity, detail, prefs, section, index, mass = null) {
  const b = builder(section, prefs);
  const here = { entities: [index] };
  if (entity.type === 'vertex') { b.point('p', 'Position', entity.point, { show: { dots: [entity.point] } }); return b.rows; }
  const d = detail;
  if (!d) return b.rows;
  if (d.kind === 'edge') {
    b.text('type', 'Type', curveName(d));
    b.number('length', 'Length', 'length', d.length, { show: here });
    if (d.curve === 'CIRCLE') {
      b.number('radius', 'Radius', 'length', d.radius, { show: here });
      b.number('diameter', 'Diameter', 'length', 2 * d.radius, { show: here });
      if (isFinitePoint(d.center)) b.point('c', 'Center', d.center, { show: { dots: [d.center] } });
    }
  } else if (d.kind === 'face') {
    b.text('type', 'Type', entity.owner?.kind === 'profile' ? 'Sketch profile' : `${surfaceName(d.surface)} face`);
    b.number('area', 'Area', 'area', d.area, { show: here });
    b.number('loop', 'Loop Length', 'length', d.perimeter, { show: here });
    const circle = d.circle ?? (d.radius !== undefined ? { radius: d.radius, center: d.sphereCenter } : null);
    if (circle && Number.isFinite(circle.radius)) {
      b.number('radius', 'Radius', 'length', circle.radius, { show: here });
      b.number('diameter', 'Diameter', 'length', 2 * circle.radius, { show: here });
      if (isFinitePoint(circle.center)) b.point('c', 'Center', circle.center, { show: { dots: [circle.center] } });
    }
  } else if (d.kind === 'component') {
    b.number('volume', 'Volume', 'volume', d.volume, { show: here });
    b.number('area', 'Surface Area', 'area', d.area, { show: here });
    if (isFinitePoint(d.centroid)) b.point('c', 'Centroid', d.centroid, { show: { dots: [d.centroid] } });
    b.text('bodies', 'Bodies', String(d.bodies.length));
    b.text('faces', 'Faces', String(d.faces));
    massRows(b, entity, d, mass);
  } else if (d.kind === 'body') {
    b.number('volume', 'Volume', 'volume', d.volume, { show: here });
    b.number('area', 'Surface Area', 'area', d.area, { show: here });
    if (isFinitePoint(d.centroid)) b.point('c', 'Centroid', d.centroid, { show: { dots: [d.centroid] } });
    b.text('faces', 'Faces', String(d.faces));
    massRows(b, entity, d, mass);
  }
  return b.rows;
}

function pairRows(selection, result, prefs) {
  const b = builder('results', prefs);
  if (selection.every(isVertex)) {
    const points = selection.map((entity) => entity.point);
    if (points.length === 2) {
      const [p, q] = points;
      b.number('distance', 'Minimum Distance', 'length', norm(sub(q, p)), { show: { lines: [{ from: p, to: q, role: 'distance' }], dots: [p, q] } });
      if (prefs.delta === 'global') {
        const legs = axisSegments(p, q);
        ['x', 'y', 'z'].forEach((axis, at) => b.number(`d${axis}`, `Delta ${axis.toUpperCase()}`, 'length', q[at] - p[at], { show: { lines: legs.filter((leg) => leg.role === axis) } }));
      }
    } else if (points.length === 3) {
      const [p, q, r] = points;
      const angle = vertexAngle(p, q, r);
      const arc = anglePoints(p, q, r);
      if (angle === null) b.note('angle', 'Angle', 'Not defined: two selected points coincide');
      else b.number('angle', 'Angle', 'angle', angle, { show: { lines: [{ from: q, to: p, role: 'distance' }, { from: q, to: r, role: 'distance' }], dots: [q], arcs: arc.length ? [arc] : [] } });
      b.number('leg1', 'Distance 1 → 2', 'length', norm(sub(q, p)), { show: { lines: [{ from: p, to: q, role: 'distance' }], dots: [p, q] } });
      b.number('leg2', 'Distance 2 → 3', 'length', norm(sub(r, q)), { show: { lines: [{ from: q, to: r, role: 'distance' }], dots: [q, r] } });
    }
    return b.rows;
  }
  if (!result || selection.length < 2) return b.rows;
  const [first, second] = result.details ?? [];
  const distance = result.distance;
  if (distance) {
    if (distance.unsupported) b.note('distance', 'Minimum Distance', `Not available: ${distance.unsupported}`);
    else {
      const zero = distance.value <= ZERO_DISTANCE;
      const [p, q] = distance.points ?? [];
      const show = !p ? undefined : zero ? { dots: [p] } : { lines: [{ from: p, to: q, role: 'distance' }], dots: [p, q] };
      b.number('distance', 'Minimum Distance', 'length', zero ? 0 : distance.value, { show });
      if (zero) b.note('relation', 'Relation', distance.inside ? 'One shape lies inside the other' : 'The shapes touch or intersect');
      else if (distance.solutions > 1) b.note('relation', 'Relation', 'Closest points are not unique; one pair is shown');
    }
  }
  const circular = result.circular;
  if (circular?.center) {
    const [p, q] = circular.center.points ?? [];
    b.number('center', 'Center Distance', 'length', circular.center.value, { show: p ? { lines: [{ from: p, to: q, role: 'center' }], dots: [p, q] } : undefined });
    const maximum = circular.maximum;
    if (maximum?.unsupported) b.note('maximum', 'Maximum Distance', `Not available: ${maximum.unsupported}`);
    else if (maximum && Number.isFinite(maximum.value)) {
      const [mp, mq] = maximum.points ?? [];
      const hint = maximum.error > 0 ? `Computed to within ${formatNumber(maximum.error, 'all')} mm` : undefined;
      b.number('maximum', 'Maximum Distance', 'length', maximum.value, { hint, show: mp ? { lines: [{ from: mp, to: mq, role: 'maximum' }], dots: [mp, mq] } : undefined });
    }
  }
  const angle = angleBetween(first, second);
  if (angle !== null) b.number('angle', 'Angle', 'angle', angle, { show: { entities: [0, 1] } });
  return b.rows;
}

// `label(entity)` names each selection for the section headings.
export function measurementModel(selection, result, prefs = DEFAULT_PREFS, { label = (entity) => entityLabel(entity), mass = null } = {}) {
  const sections = [];
  if (!selection.length) return { sections, summary: '' };
  const results = pairRows(selection, result, prefs);
  if (results.length) sections.push({ id: 'results', title: 'Results', rows: results });
  selection.forEach((entity, index) => {
    const id = `s${index + 1}`;
    const local = isVertex(entity);
    sections.push({
      id, title: `Selection ${index + 1}`, subtitle: label(entity), pending: !local && !result,
      note: entity.type === 'body' ? 'Body properties are an Idea Foundry addition, not part of Fusion Measure.' : entity.type === 'component' ? `Exact properties of the compound of ${entity.bodies.length} solid ${entity.bodies.length === 1 ? 'body' : 'bodies'}, nested components included.` : '',
      rows: detailRows(entity, local ? null : result?.details?.[index], prefs, id, index, mass),
    });
  });
  const lead = (sections[0].id === 'results' ? sections[0] : sections.find((section) => section.rows.length))?.rows ?? [];
  return { sections, summary: lead.slice(0, 4).map((row) => `${row.label} ${row.text}`).join('; ') };
}
export const modelRows = (model) => model.sections.flatMap((section) => section.rows);
export const rowTexts = (model) => Object.fromEntries(modelRows(model).map((row) => [row.id, row.text]));

// What to draw over the model for the current measurement, before any hovered row: segments and dots in world
// space, angle arcs, the XYZ delta legs when enabled, and one label.
// -> { lines: [{ from, to, role }], dots: [{ point, focus? }], arcs: [[point...]], axes: [{ from, to, role }], label: { at, text } | null }
export function measurementOverlay(selection, result, prefs = DEFAULT_PREFS) {
  const empty = { lines: [], dots: [], arcs: [], axes: [], label: null };
  if (!selection.length) return empty;
  const label = (at, kind, value) => ({ at, text: formatValue(value, kind, prefs).text });
  const dots = (points) => points.map((point) => ({ point }));
  if (selection.every(isVertex)) {
    const points = selection.map((entity) => entity.point);
    if (points.length === 1) return { ...empty, dots: dots(points) };
    if (points.length === 2) {
      const [p, q] = points;
      return { ...empty, lines: [{ from: p, to: q, role: 'distance' }], dots: dots(points), axes: prefs.delta === 'global' ? axisSegments(p, q) : [], label: label(mid(p, q), 'length', norm(sub(q, p))) };
    }
    const angle = vertexAngle(...points);
    const arc = anglePoints(...points);
    return { ...empty, lines: [{ from: points[1], to: points[0], role: 'distance' }, { from: points[1], to: points[2], role: 'distance' }], dots: dots(points), arcs: arc.length ? [arc] : [], label: angle === null ? null : label(points[1], 'angle', angle) };
  }
  if (!result) return empty;
  if (selection.length === 1) {
    const d = result.details?.[0];
    if (d?.kind === 'edge') {
      const circle = d.curve === 'CIRCLE';
      const text = formatValue(circle ? d.radius : d.length, 'length', prefs).text;
      return { ...empty, label: { at: d.m, text: circle ? `R ${text}` : text } };
    }
    if (d?.kind === 'face' && d.center) return { ...empty, label: label(d.center, 'area', d.area) };
    return empty;
  }
  const distance = result.distance;
  if (!distance || distance.unsupported || !distance.points) return empty;
  const [p, q] = distance.points;
  if (distance.value <= ZERO_DISTANCE) return { ...empty, dots: dots([p]), label: label(p, 'length', 0) };
  return { ...empty, lines: [{ from: p, to: q, role: 'distance' }], dots: dots([p, q]), label: label(mid(p, q), 'length', distance.value) };
}
// The overlay while a result row is hovered or focused: the row's own segment/points/arc are added in the focus style and
// the label shows that row's value.
export function emphasize(overlay, row) {
  const show = row?.show;
  if (!show) return overlay;
  const lines = [...overlay.lines, ...(show.lines ?? []).map((line) => ({ ...line, focus: true }))];
  const focusDots = (show.dots ?? []).map((point) => ({ point, focus: true }));
  const anchor = show.lines?.length ? mid(show.lines[0].from, show.lines[0].to) : show.arcs?.[0]?.length ? show.arcs[0][Math.floor(show.arcs[0].length / 2)] : show.dots?.[0] ?? null;
  return {
    ...overlay, lines, dots: [...overlay.dots, ...focusDots], arcs: [...overlay.arcs, ...(show.arcs ?? [])],
    label: anchor && row.kind !== 'text' && row.kind !== 'note' ? { at: anchor, text: row.text } : overlay.label,
  };
}

// ---- Latest-only gate ---------------------------------------------------------------------
// Every selection change, clear, close and document change starts a new generation; a kernel reply is
// applied only if its generation is still current.
export function createGate() {
  let generation = 0;
  return {
    begin: () => ++generation,
    invalidate: () => { generation++; },
    isCurrent: (token) => token === generation,
  };
}
// Runs async work so that only the newest call's outcome is delivered: -> { current: true, value } | { current: true, error }
// | { current: false } for anything superseded, invalidated (Clear, Close, a changed document) in the meantime.
export function createLatestRunner() {
  const gate = createGate();
  return {
    async run(task) {
      const token = gate.begin();
      try {
        const value = await task();
        return gate.isCurrent(token) ? { current: true, value } : { current: false };
      } catch (error) {
        return gate.isCurrent(token) ? { current: true, error } : { current: false };
      }
    },
    invalidate: () => gate.invalidate(),
  };
}

export const validPoint = isFinitePoint;
