// A round is a fillet or a chamfer of one or more edges of one body:
//   { id, type: 'round', body, edges: [{ a, m, b, d }], kind: 'fillet' | 'chamfer', size, size2? }
// `size` is the radius of a fillet or the distance of a chamfer. Without `size2` (or when it equals
// `size`) both sides of the edge get that size, as they always did. A different `size2` gives the
// round two sizes: `size` along face A and `size2` along face B (A is the face that leaves the edge
// more horizontally; see round-section.js), so a chamfer changes angle and a fillet gets an elliptical
// section. A fillet size is a radius-equivalent: the blend touches each face at size / tan(wedge / 2).
// Each edge is remembered by where it is when the feature is applied: its two ends `a` and `b`
// and its midpoint `m` (so a circle, whose ends meet, is still told apart), all in world
// coordinates. `d` is the unit direction from the edge into the material, halfway between the
// two faces; it only places the drag handle and plays no part in matching. Pure maths.
// An edge may also carry `name` (topology-names.js): the persistent names of its two faces when it was picked. The kernel finds the
// edge by that name first, so it is still found after an earlier step moved it, and by its coordinates when the name does not
// tell (a round saved before names existed has none and is found by coordinates exactly as before). An app that does not know names
// ignores the field and finds the edge by its coordinates, which still describe the same edge when the file is saved.
//
// Fusion's deeper options are optional fields; a round without them is exactly the round it always was:
//   chamferType  'equal' | 'two' | 'angle'   chamfer only. Absent: equal, or two distances when size2 differs.
//   angle        degrees, Distance and Angle chamfer: `size` along face A, the chamfer face at `angle` to face A.
//   radiusType   'constant' | 'variable' | 'chord'   fillet only. Absent: constant.
//   endSize      Variable: the radius at end `b` of each edge (`size` is the radius at end `a`).
//                Chord Length: `size` is the chord (the straight distance across the blend) instead of the radius.
//   chain        false: Tangent Chain off. OpenCascade always blends a whole chain of tangent edges, so an edge that
//                continues tangentially is refused instead of being silently extended.
//   sets         [{ edges, size, size2?, endSize?, angle? }] more edge sets of the same body in this one feature,
//                each with its own sizes (the feature's own edges and sizes are set 1).
import { validEdgeName } from './topology-names.js';

export const ROUND_KINDS = ['fillet', 'chamfer'];
export const CHAMFER_TYPES = ['equal', 'two', 'angle'];
export const RADIUS_TYPES = ['constant', 'variable', 'chord'];
export const MAX_ROUND_SETS = 16;
export const MIN_ROUND_SIZE = 0.05;
export const MAX_ROUND_EDGES = 64;
export const EDGE_MATCH = 1e-4;

export const isRound = (feature) => feature?.type === 'round';

const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isEdgeRef = (edge) => Boolean(edge) && isVector(edge.a) && isVector(edge.m) && isVector(edge.b) && (edge.d === undefined || isVector(edge.d)) && (edge.name === undefined || validEdgeName(edge.name));
const same = (a, b) => a.every((value, index) => value === b[index]);
const key = (point) => point.map((value) => Math.round(value * 1e4) / 1e4 + 0).join(',');

// The two ends in a fixed order, so an edge reads the same whichever way it is traversed.
export function orderedEnds(a, b) {
  return key(a) <= key(b) ? [a, b] : [b, a];
}

// Identity of an edge that survives re-tessellation: its body and rounded ends and midpoint.
export function edgeKey(body, a, m, b) {
  const [first, second] = orderedEnds(a, b);
  return `${body}|${key(first)}|${key(m)}|${key(second)}`;
}

const close = (a, b, tolerance) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance);

// Does the edge with ends `a`, `b` and midpoint `m` match a stored reference?
export function edgeMatches(edge, reference, tolerance = EDGE_MATCH) {
  if (!close(edge.m, reference.m, tolerance)) return false;
  return (close(edge.a, reference.a, tolerance) && close(edge.b, reference.b, tolerance)) ||
    (close(edge.a, reference.b, tolerance) && close(edge.b, reference.a, tolerance));
}

export function validateRound(round) {
  if (!round || typeof round.body !== 'string' || !round.body) throw new Error('A fillet or chamfer needs a body.');
  if (!Array.isArray(round.edges) || !round.edges.length) throw new Error('Select at least one edge to round.');
  if (round.edges.length > MAX_ROUND_EDGES) throw new Error(`At most ${MAX_ROUND_EDGES} edges can be rounded at once.`);
  for (const edge of round.edges) {
    if (!isEdgeRef(edge)) throw new Error('A rounded edge is not valid.');
  }
  if (!ROUND_KINDS.includes(round.kind)) throw new Error('Choose fillet or chamfer.');
  const word = round.kind === 'chamfer' ? 'distance' : 'radius';
  if (!Number.isFinite(round.size) || round.size < MIN_ROUND_SIZE) {
    throw new Error(`The ${word} must be at least ${MIN_ROUND_SIZE} mm.`);
  }
  if (round.size2 !== undefined && (!Number.isFinite(round.size2) || round.size2 < MIN_ROUND_SIZE)) {
    throw new Error(`The second ${word} must be at least ${MIN_ROUND_SIZE} mm.`);
  }
  if (round.chamferType !== undefined && (round.kind !== 'chamfer' || !CHAMFER_TYPES.includes(round.chamferType))) throw new Error('Choose Equal Distance, Two Distances or Distance and Angle for a chamfer.');
  if (round.radiusType !== undefined && (round.kind !== 'fillet' || !RADIUS_TYPES.includes(round.radiusType))) throw new Error('Choose Constant, Variable or Chord Length for a fillet.');
  if (round.chain !== undefined && round.chain !== false) throw new Error('Tangent Chain is stored only when it is off.');
  const sets = [round, ...(round.sets ?? [])];
  if (round.sets !== undefined && (!Array.isArray(round.sets) || !round.sets.length || round.sets.length >= MAX_ROUND_SETS)) throw new Error(`Use at most ${MAX_ROUND_SETS} edge sets.`);
  let total = 0;
  sets.forEach((set, index) => {
    const where = index ? ` (set ${index + 1})` : '';
    if (index) {
      if (!set || !Array.isArray(set.edges) || !set.edges.length) throw new Error(`Select at least one edge for each set${where}.`);
      for (const edge of set.edges) if (!isEdgeRef(edge)) throw new Error('A rounded edge is not valid.');
      if (!Number.isFinite(set.size) || set.size < MIN_ROUND_SIZE) throw new Error(`The ${word} must be at least ${MIN_ROUND_SIZE} mm${where}.`);
      if (set.size2 !== undefined && (!Number.isFinite(set.size2) || set.size2 < MIN_ROUND_SIZE)) throw new Error(`The second ${word} must be at least ${MIN_ROUND_SIZE} mm${where}.`);
    }
    total += set.edges.length;
    const chamfer = chamferTypeOf(round);
    if (chamfer === 'two' && set.size2 === undefined) throw new Error(`Two Distances needs a second distance${where}.`);
    if (chamfer === 'angle' && (!Number.isFinite(set.angle) || set.angle <= 0 || set.angle >= 90)) throw new Error(`The chamfer angle must be between 0° and 90°${where}.`);
    if (round.radiusType === 'variable' && (!Number.isFinite(set.endSize) || set.endSize < MIN_ROUND_SIZE)) throw new Error(`The end radius must be at least ${MIN_ROUND_SIZE} mm${where}.`);
    if (round.radiusType && round.radiusType !== 'constant' && set.size2 !== undefined && set.size2 !== set.size) throw new Error(`${round.radiusType === 'variable' ? 'A variable' : 'A chord length'} fillet has one size per end, not two sizes${where}.`);
    if (chamfer === 'angle' && set.size2 !== undefined) throw new Error(`Distance and Angle uses one distance and an angle${where}.`);
  });
  if (total > MAX_ROUND_EDGES) throw new Error(`At most ${MAX_ROUND_EDGES} edges can be rounded at once.`);
}

// Which chamfer a round is: stored, or implied by its sizes (old rounds have no chamferType).
export const chamferTypeOf = (round) => (round.kind !== 'chamfer' ? null : round.chamferType ?? (round.size2 !== undefined && round.size2 !== round.size ? 'two' : 'equal'));
export const radiusTypeOf = (round) => (round.kind !== 'fillet' ? null : round.radiusType ?? 'constant');
// Every edge set of a round: the feature's own (set 1) and its extra sets, with their sizes.
export const roundSets = (round) => [{ edges: round.edges, size: round.size, size2: round.size2, endSize: round.endSize, angle: round.angle }, ...(round.sets ?? [])];
// Does a round use anything an older app cannot read (project file version 7)?
export const usesRoundOptions = (round) => isRound(round) && ['chamferType', 'angle', 'radiusType', 'endSize', 'chain', 'sets'].some((key) => round[key] !== undefined);

// The two sizes of a round (face A, face B); equal for every round without a second size.
export const roundSizes = (round) => [round.size, round.size2 ?? round.size];
export const hasTwoSizes = (round) => round.size2 !== undefined && round.size2 !== round.size;

const sameEdges = (x, y) => x.length === y.length && x.every((edge, index) => same(edge.a, y[index].a) && same(edge.m, y[index].m) && same(edge.b, y[index].b) && JSON.stringify(edge.name ?? null) === JSON.stringify(y[index].name ?? null));
const optionsOf = (round) => JSON.stringify([round.chamferType, round.angle, round.radiusType, round.endSize, round.chain, (round.sets ?? []).map((set) => [set.size, set.size2, set.endSize, set.angle, set.edges.length])]);
export const roundEqual = (a, b) => Boolean(a && b) && a.body === b.body && a.kind === b.kind && a.size === b.size && a.size2 === b.size2 &&
  sameEdges(a.edges, b.edges) && optionsOf(a) === optionsOf(b) && (a.sets ?? []).every((set, index) => sameEdges(set.edges, b.sets[index].edges));
// Is `draft` the round `step` with nothing changed but where its named edges are now? Re-editing a round whose edges an earlier step
// moved finds each named edge again where it is (topology-names.js refreshEdgeRefs): the same edges by name (the same faces either
// side, and the same one of several between them where both say which), the same sizes and options. Such a draft rebuilds the step
// as the document has it; it is not an edited round (kernel.js).
const sameEdge = (x, y) => (x.name?.faces && y.name?.faces ? JSON.stringify(x.name.faces) === JSON.stringify(y.name.faces) &&
  (x.name.index === undefined || y.name.index === undefined || x.name.index === y.name.index)
  : same(x.a, y.a) && same(x.m, y.m) && same(x.b, y.b) && JSON.stringify(x.name ?? null) === JSON.stringify(y.name ?? null));
const sameEdgeList = (x, y) => x.length === y.length && x.every((edge, index) => sameEdge(edge, y[index]));
export const sameRoundStep = (a, b) => isRound(a) && isRound(b) && a.id === b.id && a.body === b.body && a.kind === b.kind && a.size === b.size &&
  a.size2 === b.size2 && optionsOf(a) === optionsOf(b) && sameEdgeList(a.edges, b.edges) &&
  (a.sets ?? []).every((set, index) => sameEdgeList(set.edges, b.sets[index].edges));

// A single signed number (inward a fillet, outward a chamfer): how the one-handle gizmo worked; kept for old callers.
export const signedSize = (round) => (round.kind === 'chamfer' ? -round.size : round.size);
export function fromSigned(value) {
  return { kind: value < 0 ? 'chamfer' : 'fillet', size: Math.abs(value) };
}

export const roundLabel = (round) => (round.kind === 'chamfer' ? 'Chamfer' : 'Fillet');
export function describeRound(round, formatMm) {
  const count = roundSets(round).reduce((sum, set) => sum + set.edges.length, 0);
  const radius = radiusTypeOf(round), chamfer = chamferTypeOf(round);
  const sizes = chamfer === 'angle' ? `${formatMm(round.size)} mm × ${formatMm(round.angle)}°`
    : radius === 'variable' ? `${formatMm(round.size)} → ${formatMm(round.endSize)} mm`
      : `${hasTwoSizes(round) ? `${formatMm(round.size)} × ${formatMm(round.size2)}` : formatMm(round.size)} mm${radius === 'chord' ? ' chord' : ''}`;
  const sets = round.sets?.length ? ` · ${round.sets.length + 1} sets` : '';
  return `${roundLabel(round)} · ${sizes} · ${count === 1 ? '1 edge' : `${count} edges`}${sets}`;
}
