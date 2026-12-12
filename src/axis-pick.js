// One axis picker for every command that takes an axis or a direction (Circular Pattern's Axis, Rectangular Pattern's Directions,
// Revolve's Axis, Move/Copy's Rotate axis), as Fusion's axis selectors accept them: a cylindrical, conical or toroidal face (its
// axis), a circular or arc edge (the axis through its centre, normal to its plane), a straight edge, a construction axis and the
// origin X/Y/Z axes. (Sketch lines, circles and arcs are picked on the sketch overlay, which hands their ids to the command.)
// Body geometry is referenced parametrically by its exact topology (move-refs.js face-axis / edge LineRefs: index, count and the
// geometry when picked), so the axis follows its body through upstream edits, Undo/Redo and project files, and a reference that
// disappears is a repairable timeline error (move-kernel.js resolveRefGeometry resolves it the same way for every command).
// Pure apart from the viewport it is handed.
import { pickReference } from './move-pick.js';
import { publishedMarks } from './construction-picks.js';

const sub = (a, b) => a.map((value, i) => value - b[i]);
const add = (a, b) => a.map((value, i) => value + b[i]);
const scale = (a, k) => a.map((value) => value * k);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const unit = (a) => { const length = Math.hypot(...a); return length > 1e-12 ? scale(a, 1 / length) : null; };
const ORIGIN = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export const AXIS_PROMPT = 'Select an axis: a cylindrical face, a circular edge, a straight edge, a construction axis or an origin axis';
export const DIRECTION_PROMPT = 'Select a direction: a straight edge, a sketch line, a construction axis or an origin axis';

// What kind of geometry a candidate is, for messages and labels: 'face' | 'circle' | 'line' | 'construction' | 'origin'.
export function axisSource(candidate) {
  const { ref, hover } = candidate;
  if (ref.kind === 'face-axis') return 'face';
  if (ref.kind === 'edge') return hover?.edge?.circle ? 'circle' : 'line';
  if (ref.kind === 'construction-axis') return 'construction';
  return 'origin';
}

// The model extent along a line: the parameter range covered by the bounds of `records` (faces with `bounds`), else ± size / 2.
const along = (point, dir, bounds) => {
  const corners = [];
  for (const x of [bounds.min[0], bounds.max[0]]) for (const y of [bounds.min[1], bounds.max[1]]) for (const z of [bounds.min[2], bounds.max[2]]) corners.push(dot(sub([x, y, z], point), dir));
  return [Math.min(...corners), Math.max(...corners)];
};
const boundsOf = (faces) => {
  if (!faces.length) return null;
  return { min: [0, 1, 2].map((i) => Math.min(...faces.map((f) => f.bounds.min[i]))), max: [0, 1, 2].map((i) => Math.max(...faces.map((f) => f.bounds.max[i]))) };
};
// The segment [a, b] drawn for a candidate axis: over the picked face or edge, lengthened a little, so the preview line shows where
// the axis runs. `mesh` is the model the pick was made on (for the model's size and the face's bounds).
export function axisSegment(candidate, mesh) {
  const line = axisLine(candidate);
  if (!line) return null;
  const model = boundsOf(mesh?.faces ?? []);
  const size = model ? Math.max(10, Math.hypot(...sub(model.max, model.min))) : 50;
  let range;
  const { hover } = candidate;
  if (hover?.face?.bounds) range = along(line.point, line.dir, hover.face.bounds);
  else if (hover?.edge && !hover.edge.circle) range = [dot(sub(hover.edge.a, line.point), line.dir), dot(sub(hover.edge.b, line.point), line.dir)].sort((p, q) => p - q);
  else if (model) range = along(line.point, line.dir, model);
  else range = [-size / 2, size / 2];
  const margin = Math.max((range[1] - range[0]) * 0.15, size * 0.08);
  return [add(line.point, scale(line.dir, range[0] - margin)), add(line.point, scale(line.dir, range[1] + margin))];
}
// The world line { point, dir } of a candidate (from the geometry recorded when picked).
export function axisLine(candidate) {
  const { ref } = candidate;
  if (ref.kind === 'axis') return { point: [0, 0, 0], dir: ORIGIN[ref.axis] };
  const dir = unit(ref.at?.dir ?? [0, 0, 0]);
  return dir ? { point: [...ref.at.point], dir } : null;
}

// What a click at the pointer would choose as an axis, or null: { ref (LineRef), hover: { face } | { edge } | { origin } |
// { construction }, source }. `pickFace(x, y)` reads faces of the model before the command's step (the default is the face shown).
export function pickAxisCandidate(viewport, mesh, event, { pickFace = null, allowOrigin = true } = {}) {
  const found = pickReference(viewport, mesh, event, 'line', { allowOrigin, pickFace });
  if (!found) return null;
  return { ...found, source: axisSource(found) };
}

// A short chip label naming the candidate: "Cylindrical face · Body1", "Circular edge · Body1", "Edge · Body2", "Z axis", ...
// `bodyName(id)` names a body as the Browser does; `faceKind` is the face's surface kind when known.
export function axisCandidateLabel(candidate, { bodyName = (id) => id, constructionName = (id) => id } = {}) {
  const { ref, hover, source } = candidate;
  const on = ref.body ? ` · ${bodyName(ref.body)}` : '';
  if (source === 'face') return `${{ cylinder: 'Cylindrical', cone: 'Conical', torus: 'Toroidal' }[hover?.face?.axis?.kind] ?? 'Curved'} face${on}`;
  if (source === 'circle') return `${hover?.edge && Math.hypot(...sub(hover.edge.a, hover.edge.b)) <= 1e-9 * Math.max(1, Math.hypot(...hover.edge.a)) ? 'Circular' : 'Arc'} edge${on}`;
  if (source === 'line') return `Straight edge${on}`;
  if (source === 'construction') return constructionName(ref.construction);
  return `${ref.axis.toUpperCase()} axis`;
}

// How Circular/Rectangular Pattern and Revolve store a pick (pattern.js): origin and construction axes in their own shapes
// ({ origin: 'Z' }, { construction: id }); a body face or edge in the older exact-geometry shapes ({ body, face: { center } },
// { body, edge: { a, m, b } }) extended with the LineRef's guarded topology (index, n, axis), so the reference follows its body
// (pattern.js asLineReference) while an older app still reads it by its geometry. `hover` holds the picked face or edge record.
// `named` (Pattern): the face's or edge's persistent name (the record's `name`, as a pick stores it, docs/TOPOLOGY_NAMING.md) is
// stored beside them, so the kernel finds the face or edge by its name first (face-names.js namedReferences).
export function patternAxisReference(ref, hover = {}, { named = false } = {}) {
  if (ref.kind === 'axis') return { origin: ref.axis.toUpperCase() };
  if (ref.kind === 'construction-axis') return { construction: ref.construction };
  const axis = { point: [...ref.at.point], dir: [...ref.at.dir] };
  const name = (record) => (named && record?.name ? { name: structuredClone(record.name) } : {});
  if (ref.kind === 'face-axis' && hover.face?.center) return { body: ref.body, face: { center: [...hover.face.center], index: ref.face, n: ref.n, axis, ...name(hover.face) } };
  if (ref.kind === 'edge' && hover.edge?.a) return { body: ref.body, edge: { a: [...hover.edge.a], m: [...hover.edge.m], b: [...hover.edge.b], index: ref.edge, n: ref.n, axis, ...name(hover.edge) } };
  return structuredClone(ref);
}

// The current segment of a construction axis mark, for drawing a chosen { construction } reference.
export function constructionSegment(id) {
  const mark = publishedMarks().find((item) => item.id === id && item.kind === 'axis');
  return mark ? [mark.a, mark.b] : null;
}
