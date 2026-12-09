// Fusion-style selection model. Pure: no DOM, viewport or kernel, so every rule here is unit-tested.
//
// Six entity kinds can be selected, each behind a filter (two more filters gate construction geometry and canvases): bodies, components, faces, edges, vertices and sketch
// geometry. A selection is `{ body, component, face, edge, vertex, sketch }`, each an ordered list of stable keys
// (see face-selection.js for face keys; edges use the kernel's edge key; vertices and sketch curves are keyed here).
// A pick is `{ kind, key }`; candidates under the pointer also carry a `depth` along the pointer ray.

export const KINDS = ['body', 'component', 'face', 'edge', 'vertex', 'sketch'];
export const FILTERS = [
  { id: 'bodies', kind: 'body', label: 'Bodies' },
  { id: 'components', kind: 'component', label: 'Components' },
  { id: 'faces', kind: 'face', label: 'Faces' },
  { id: 'edges', kind: 'edge', label: 'Edges' },
  { id: 'vertices', kind: 'vertex', label: 'Vertices' },
  { id: 'sketch', kind: 'sketch', label: 'Sketch' },
  // Reference geometry is selected one item at a time (a Browser row), never in the six selection sets above: these two
  // filters only say whether a click may take a construction plane, axis or point, or a Selectable canvas.
  { id: 'construction', kind: 'construction', label: 'Construction' },
  { id: 'canvases', kind: 'canvas', label: 'Canvases' },
];
// A click on a solid takes its face, falling back to its body and then its component when those filters are the ones enabled.
const SOLID_ORDER = ['face', 'body', 'component'];
const NAMES = {
  body: ['body', 'bodies'], component: ['component', 'components'], face: ['face', 'faces'],
  edge: ['edge', 'edges'], vertex: ['vertex', 'vertices'], sketch: ['sketch curve', 'sketch curves'],
};
const round = (value) => Math.round(value * 1e4) / 1e4;

// ---- Options: filters and select-through -----------------------------------------------------------
export function defaultSelectOptions() {
  return { filters: Object.fromEntries(FILTERS.map(({ id }) => [id, true])), through: false };
}
export const kindEnabled = (options, kind) => Boolean(options.filters[FILTERS.find((filter) => filter.kind === kind)?.id]);
export function setFilter(options, id, on) {
  if (!FILTERS.some((filter) => filter.id === id)) return options;
  return { ...options, filters: { ...options.filters, [id]: Boolean(on) } };
}
export const setThrough = (options, through) => ({ ...options, through: Boolean(through) });

// ---- Selection modes: one key narrows clicking to one kind of thing -------------------------------
// A mode is a preset of the filters above. 1 vertices, 2 edges and sketch curves, 3 faces, 4 bodies, 5 everything.
export const SELECT_MODES = [
  { id: 'vertex', key: '1', label: 'Vertices', filters: ['vertices'] },
  { id: 'edge', key: '2', label: 'Edges and curves', filters: ['edges', 'sketch'] },
  { id: 'face', key: '3', label: 'Faces', filters: ['faces'] },
  { id: 'body', key: '4', label: 'Bodies', filters: ['bodies'] },
  { id: 'all', key: '5', label: 'Everything', filters: FILTERS.map(({ id }) => id) },
];
const modeById = (id) => SELECT_MODES.find((mode) => mode.id === id) ?? null;
export const selectModeForKey = (key) => SELECT_MODES.find((mode) => mode.key === String(key)) ?? null;
// Only the mode's kinds stay clickable.
export function applySelectMode(options, id) {
  const mode = modeById(id);
  if (!mode) return options;
  return { ...options, filters: Object.fromEntries(FILTERS.map((filter) => [filter.id, mode.filters.includes(filter.id)])) };
}
// Adds the mode's kinds to what is clickable, or takes them out if they are all in (Shift+key). The last kinds cannot be taken out.
export function toggleSelectMode(options, id) {
  const mode = modeById(id);
  if (!mode || mode.id === 'all') return mode ? applySelectMode(options, 'all') : options;
  const on = mode.filters.every((filter) => options.filters[filter]);
  const filters = { ...options.filters };
  for (const filter of mode.filters) filters[filter] = !on;
  return Object.values(filters).some(Boolean) ? { ...options, filters } : options;
}
// The mode the filters amount to, or 'custom' for any other mix.
export function selectModeOf(options) {
  const match = SELECT_MODES.find((mode) => FILTERS.every((filter) => Boolean(options.filters[filter.id]) === mode.filters.includes(filter.id)));
  return match ? match.id : 'custom';
}
// Whether a mode's kinds are all clickable: lights its button, so a Shift+key mix shows every mode that is in it.
export const selectModeActive = (options, id) => {
  const mode = modeById(id);
  if (!mode) return false;
  return mode.id === 'all' ? selectModeOf(options) === 'all' : selectModeOf(options) !== 'all' && mode.filters.every((filter) => options.filters[filter]);
};
// What dragging a box selects: whole bodies. Components stand in only when the Bodies filter is off and Components is on
// (an explicit opt-in), so a box never offers a body and its component together, and while either is enabled the other kinds
// never join a box (with every filter on, a box used to return an unusable mixture of faces, edges and corners).
export const boxKind = (options) => (kindEnabled(options, 'body') ? 'body' : kindEnabled(options, 'component') ? 'component' : null);
// With Bodies and Components both off (the Vertices, Edges and Faces modes) a box takes the enabled kinds among these instead,
// entity by entity. Every filter off leaves nothing to take.
export const BOX_PART_KINDS = ['face', 'edge', 'vertex', 'sketch'];
export const boxPartKinds = (options) => (boxKind(options) ? [] : BOX_PART_KINDS.filter((kind) => kindEnabled(options, kind)));

// ---- Selection sets ---------------------------------------------------------------------------
export const emptySelection = () => ({ body: [], component: [], face: [], edge: [], vertex: [], sketch: [] });
export const selectionSize = (selection) => KINDS.reduce((sum, kind) => sum + selection[kind].length, 0);
export const sameSelection = (a, b) => KINDS.every((kind) => a[kind].length === b[kind].length && a[kind].every((key, at) => key === b[kind][at]));
export const isSelected = (selection, pick) => Boolean(pick) && selection[pick.kind].includes(pick.key);
export const pickId = (pick) => `${pick.kind}:${pick.key}`;
const unique = (list) => [...new Set(list)];

// How picks combine with what is already selected: 'replace' starts over, 'add' unions, 'toggle' flips each pick.
export function mergeSelection(current, picks, mode = 'replace') {
  const next = mode === 'replace' ? emptySelection() : Object.fromEntries(KINDS.map((kind) => [kind, [...current[kind]]]));
  for (const { kind, key } of picks) {
    const list = next[kind];
    if (mode === 'toggle' && list.includes(key)) next[kind] = list.filter((other) => other !== key);
    else if (!list.includes(key)) list.push(key);
  }
  return next;
}
export function describeSelection(selection) {
  const parts = KINDS.filter((kind) => selection[kind].length).map((kind) => `${selection[kind].length} ${NAMES[kind][selection[kind].length === 1 ? 0 : 1]}`);
  return parts.join(', ');
}
export const kindsInSelection = (selection) => KINDS.filter((kind) => selection[kind].length);

// ---- Keys ------------------------------------------------------------------------------------
export const vertexKey = (body, point) => `${body}|${point.map(round).join(',')}`;
export const sketchCurveKey = (sketch, entity) => `${sketch}|${entity}`;
export const sketchOfCurve = (key) => key.split('|')[0];
// Exact edge endpoints, never intermediate tessellation samples. Meshes never change in place, so the list is the mesh's own.
export const selectableEdges = (mesh) => mesh?.selectionEdges ?? mesh?.edges ?? [];
// One record per distinct edge endpoint, worked out once per mesh object (hover asks on every pointer move); the list is frozen
// because every caller shares it.
const vertexLists = new WeakMap();
export function vertexRecords(mesh) {
  if (mesh && typeof mesh === 'object' && vertexLists.has(mesh)) return vertexLists.get(mesh);
  const found = new Map();
  for (const edge of selectableEdges(mesh)) {
    for (const point of [edge.a, edge.b]) {
      const key = vertexKey(edge.body, point);
      if (!found.has(key)) found.set(key, { key, body: edge.body, point, moved: Boolean(edge.moved) });
    }
  }
  const list = Object.freeze([...found.values()]);
  if (mesh && typeof mesh === 'object') vertexLists.set(mesh, list);
  return list;
}

// ---- Picking under the pointer ------------------------------------------------------------------
// Lower is chosen first: vertices, then edges, then sketch curves, then face, body and component.
export function rankOf(kind) {
  if (kind === 'vertex') return 0;
  if (kind === 'edge') return 1;
  if (kind === 'sketch') return 2;
  return 3 + SOLID_ORDER.indexOf(kind);
}
const allowed = (candidates, options) => candidates.filter((candidate) => kindEnabled(options, candidate.kind));
// The candidate a plain click takes, or null when nothing enabled is under the pointer.
export function chooseCandidate(candidates, options) {
  const list = allowed(candidates, options);
  list.sort((a, b) => rankOf(a.kind) - rankOf(b.kind) || (a.distance ?? 0) - (b.distance ?? 0) || a.depth - b.depth);
  return list[0] ?? null;
}
// Everything enabled under the pointer, front to back, one entry per entity: the list that "select through" walks.
export function candidateStack(candidates, options) {
  const seen = new Set();
  return allowed(candidates, options)
    .sort((a, b) => a.depth - b.depth || rankOf(a.kind) - rankOf(b.kind))
    .filter((candidate) => !seen.has(pickId(candidate)) && seen.add(pickId(candidate)));
}
// The next entity in the stack at a repeated spot. `memory` is what the previous step at this spot returned (or null
// for a fresh spot); a fresh spot starts at the front, or just behind a stack member that is already selected.
export function cycleNext(stack, memory, selection) {
  if (!stack.length) return { candidate: null, memory: null };
  const ids = stack.map(pickId);
  let index;
  if (memory && memory.ids.length === ids.length && memory.ids.every((id, at) => id === ids[at])) index = (memory.index + 1) % stack.length;
  else {
    const chosen = stack.findIndex((candidate) => isSelected(selection, candidate));
    index = chosen >= 0 ? (chosen + 1) % stack.length : 0;
  }
  return { candidate: stack[index], memory: { ids, index } };
}

// ---- Rectangle (box / crossing) selection ----------------------------------------------------------
// Dragging left to right is a window (only what lies entirely inside); right to left is a crossing (anything touched).
export function normalizeRect(from, to) {
  return { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), right: Math.max(from.x, to.x), bottom: Math.max(from.y, to.y), crossing: to.x < from.x };
}
export const rectArea = (rect) => (rect.right - rect.left) * (rect.bottom - rect.top);
const inside = (p, r) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
const usable = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
// Does the segment a-b touch the rectangle? (Liang-Barsky clipping.)
export function segmentHitsRect(a, b, r) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.left], [dx, r.right - a.x], [-dy, a.y - r.top], [dy, r.bottom - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
export function triangleHitsRect(a, b, c, r) {
  if (inside(a, r) || inside(b, r) || inside(c, r)) return true;
  if (segmentHitsRect(a, b, r) || segmentHitsRect(b, c, r) || segmentHitsRect(c, a, r)) return true;
  // The rectangle may sit wholly inside the triangle.
  const corner = { x: r.left, y: r.top };
  const signs = [cross(a, b, corner), cross(b, c, corner), cross(c, a, corner)];
  return signs.every((value) => value >= 0) || signs.every((value) => value <= 0);
}
// A part is a screen-space piece of an entity: { type: 'point' | 'line' | 'tri', pts: [{ x, y } | null, ...] }.
// A null (or non-finite) point is one that cannot be projected, such as behind the camera: it is never inside.
function partInside(part, r) {
  return part.pts.length > 0 && part.pts.every((p) => usable(p) && inside(p, r));
}
function partHits(part, r) {
  const { type, pts } = part;
  if (type === 'point') return usable(pts[0]) && inside(pts[0], r);
  if (type === 'line') {
    for (let at = 1; at < pts.length; at++) if (usable(pts[at - 1]) && usable(pts[at]) && segmentHitsRect(pts[at - 1], pts[at], r)) return true;
    return pts.length === 1 && usable(pts[0]) && inside(pts[0], r);
  }
  return pts.every(usable) && triangleHitsRect(pts[0], pts[1], pts[2], r);
}
// Does the item meet the rectangle in this mode? Items carry optional screen `bounds` { minX, minY, maxX, maxY } as a shortcut.
export function itemHitsRect(item, rect, crossing = rect.crossing) {
  const bounds = item.bounds;
  if (bounds) {
    if (!crossing && !(bounds.minX >= rect.left && bounds.maxX <= rect.right && bounds.minY >= rect.top && bounds.maxY <= rect.bottom)) return false;
    if (crossing && (bounds.maxX < rect.left || bounds.minX > rect.right || bounds.maxY < rect.top || bounds.minY > rect.bottom)) return false;
  }
  if (!item.parts.length) return false;
  return crossing ? item.parts.some((part) => partHits(part, rect)) : item.parts.every((part) => partInside(part, rect));
}
// Rectangle selection over prepared items: { kind, key, parts, bounds?, hidden?(), members? }. A box selects whole bodies
// (see boxKind): the bodies it takes under a window or crossing, or, with Bodies off and Components on, the components of
// those bodies (all of a component's bodies in a window, any of them in a crossing). Only with Bodies and Components both off
// does it take faces, edges, vertices and sketch curves (see boxPartKinds): each enabled one that lies entirely inside a window
// or that a crossing touches. Unless `options.through`, an item the model hides from this view (`hidden()` true) is skipped.
export function boxSelect(items, rect, options) {
  const kind = boxKind(options);
  const crossing = rect.crossing;
  const visibleOk = (item) => options.through || !item.hidden?.();
  if (!kind) {
    const parts = new Set(boxPartKinds(options));
    return items.filter((item) => parts.has(item.kind) && itemHitsRect(item, rect, crossing) && visibleOk(item)).map((item) => ({ kind: item.kind, key: item.key }));
  }
  const hitBodies = new Set();
  for (const item of items) {
    if (item.kind === 'body' && itemHitsRect(item, rect, crossing) && visibleOk(item)) hitBodies.add(item.key);
  }
  const picks = [];
  for (const item of items) {
    if (kind === 'body' && item.kind === 'body' && hitBodies.has(item.key)) picks.push({ kind, key: item.key });
    else if (kind === 'component' && item.kind === 'component') {
      const members = item.members ?? [];
      const hit = crossing ? members.some((body) => hitBodies.has(body)) : members.length > 0 && members.every((body) => hitBodies.has(body));
      if (hit) picks.push({ kind, key: item.key });
    }
  }
  return picks;
}
export const unionKeys = unique;
