// Pure rules for the asset commands (STL / STEP import, validation, custom fasteners). No DOM, viewport or kernel.
import { validateFastenerSpec } from './asset-features.js';

export const STL_UNITS = Object.freeze([['mm', 'Millimetres (mm)'], ['cm', 'Centimetres (cm)'], ['m', 'Metres (m)'], ['in', 'Inches (in)'], ['ft', 'Feet (ft)']]);
// Empty text is not zero: a blank field is NaN, which validation rejects with a message naming the field.
export const toNumber = (text) => (String(text ?? '').trim() === '' ? NaN : Number(text));
const fmt = (value) => (Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : '');

// ---- STL ----------------------------------------------------------------------------------------
export function stlFeature(parsed, { name, angle }) {
  if (!Number.isFinite(angle) || angle < 0 || angle > 180) throw new Error('Choose a face-group angle from 0 to 180 degrees.');
  const baseName = String(name || 'Imported mesh').replace(/\.[^.]+$/, '').trim() || 'Imported mesh';
  return { type: 'mesh', name: baseName.slice(0, 160), vertices: parsed.vertices, triangles: parsed.triangles, groupAngle: angle };
}
export function meshBounds(vertices) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < vertices.length; at += 3) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], vertices[at + axis]); max[axis] = Math.max(max[axis], vertices[at + axis]); }
  return { min, max, size: max.map((value, axis) => value - min[axis]) };
}

// ---- Imported solid diagnostics (STEP summary and Validate before/after) --------------------------
export function summaryRows(summary) {
  if (!summary) return [];
  const yes = (value) => (value ? 'Yes' : 'No');
  const rows = [
    ['Valid', summary.valid === undefined ? '—' : yes(summary.valid)],
    ['Topology valid (BRepCheck)', summary.topologyValid === undefined ? '—' : yes(summary.topologyValid)],
    ['Solids', String(summary.solids ?? 0)], ['Faces', String(summary.faces ?? 0)], ['Edges', String(summary.edges ?? 0)],
  ];
  if (Number.isFinite(summary.volume)) rows.push(['Volume', fmt(summary.volume) + ' mm³']);
  if (Number.isFinite(summary.area)) rows.push(['Area', fmt(summary.area) + ' mm²']);
  rows.push(['Free (boundary) edges', String(summary.freeEdges ?? 0) + (summary.solids === 0 && summary.freeEdges ? ' · open surface boundary' : '')]);
  rows.push(['Non-manifold edges', String(summary.multipleEdges ?? 0)]);
  rows.push(['Invalid faces', String(summary.invalidFaces?.length ?? 0)]);
  rows.push(['Invalid edges', String(summary.invalidEdges?.length ?? 0)]);
  if (summary.intersections) {
    rows.push(['Face pairs checked', String(summary.intersections.checkedPairs)]);
    rows.push(['Self-intersections', String(summary.intersections.issues.length)]);
    rows.push(['Unclassified overlaps', String(summary.intersections.uncertain.length)]);
  }
  return rows;
}
export const importedBodyKind = (body) => (body?.source && body.kind !== 'mesh' ? (body.kind === 'surface' ? 'surface' : 'solid') : null);
export function validateTarget(selection, bodies) {
  if (selection.length !== 1) return { ok: false, reason: 'Select one imported body to validate.' };
  const body = bodies.find((item) => item.id === selection[0]);
  if (!body || !importedBodyKind(body)) return { ok: false, reason: 'Validate applies to imported BRep bodies (a STEP file or a library reference).' };
  return { ok: true, body: body.id };
}

// ---- Hardware ------------------------------------------------------------------------------------
export const FASTENER_KINDS = Object.freeze([['bolt', 'Bolt'], ['nut', 'Nut'], ['washer', 'Washer']]);
const FIELD = (key, label, unit = 'mm', extra = {}) => ({ key, label, unit, ...extra });
export const FASTENER_FIELDS = Object.freeze({
  bolt: [FIELD('diameter', 'Nominal diameter'), FIELD('pitch', 'Thread pitch'), FIELD('length', 'Length under head'), FIELD('threadLength', 'Thread length'),
    FIELD('headDiameter', 'Head diameter'), FIELD('headHeight', 'Head height'), FIELD('minimumEngagement', 'Minimum engagement', 'mm', { required: true, hint: 'Required thread overlap with a nut.' }),
    FIELD('minimumProtrusion', 'Minimum protrusion', 'mm', { optional: true, hint: 'Optional tip protrusion beyond the nut.' })],
  nut: [FIELD('diameter', 'Nominal diameter'), FIELD('pitch', 'Thread pitch'), FIELD('height', 'Thickness'), FIELD('outerDiameter', 'Outside diameter')],
  washer: [FIELD('diameter', 'Nominal diameter'), FIELD('height', 'Thickness'), FIELD('outerDiameter', 'Outside diameter'), FIELD('boreDiameter', 'Bore diameter')],
});
// Sensible editable starting dimensions. They are plain numbers the user can change; the criteria (engagement) start blank.
export function fastenerDefaults(kind) {
  const base = { origin: ['0', '0', '0'], axis: ['0', '0', '1'], hand: 'right' };
  if (kind === 'bolt') return { ...base, diameter: '5', pitch: '0.8', length: '20', threadLength: '16', headDiameter: '8.5', headHeight: '5', minimumEngagement: '', minimumProtrusion: '' };
  if (kind === 'nut') return { ...base, diameter: '5', pitch: '0.8', height: '4', outerDiameter: '8' };
  return { ...base, diameter: '5', height: '1', outerDiameter: '10', boreDiameter: '5.3' };
}
export function fastenerSpec(kind, texts) {
  const spec = { kind, hand: texts.hand, origin: texts.origin.map(toNumber), axis: texts.axis.map(toNumber) };
  const missing = [];
  for (const field of FASTENER_FIELDS[kind]) {
    const value = toNumber(texts[field.key]);
    if (Number.isNaN(value) && field.optional) continue;
    if (Number.isNaN(value)) missing.push(field.label);
    spec[field.key] = value;
  }
  if (spec.origin.some(Number.isNaN)) missing.push('Origin X/Y/Z');
  if (spec.axis.some(Number.isNaN)) missing.push('Axis X/Y/Z');
  return { spec, missing };
}
export function fastenerProblem(kind, texts) {
  const { spec, missing } = fastenerSpec(kind, texts);
  if (missing.length) return 'Enter ' + missing.join(', ') + '.';
  try { validateFastenerSpec(spec); return ''; } catch (error) { return error.message; }
}
export const fastenerName = (spec) => `Custom ${spec.kind[0].toUpperCase()}${spec.kind.slice(1)} Ø${fmt(spec.diameter)}${spec.kind === 'bolt' ? '×' + fmt(spec.length) : ''}`;

// The axis a picked edge defines: a straight edge gives its own direction; a circular edge (a hole rim) gives its centre and
// normal, fitted through three of its points. Anything else has no axis.
export function edgeAxis(points) {
  const p = (index) => points.slice(index * 3, index * 3 + 3);
  const count = points.length / 3;
  if (count < 2) return null;
  const sub = (a, b) => a.map((value, i) => value - b[i]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const unit = (v) => { const n = Math.hypot(...v); return n < 1e-12 ? null : v.map((value) => value / n); };
  if (count === 2) {
    const direction = unit(sub(p(1), p(0)));
    return direction ? { kind: 'line', origin: p(0), axis: direction } : null;
  }
  const a = p(0), b = p(Math.floor(count / 3)), c = p(Math.floor((2 * count) / 3));
  const ab = sub(b, a), ac = sub(c, a), normal = cross(ab, ac), denominator = 2 * dot(normal, normal);
  if (denominator < 1e-12) return null;
  const toCenter = cross(normal, ab).map((value, i) => value * dot(ac, ac) + cross(ac, normal)[i] * dot(ab, ab)).map((value) => value / denominator);
  const center = a.map((value, i) => value + toCenter[i]);
  const axis = unit(normal);
  return axis ? { kind: 'circle', origin: center, axis, radius: Math.hypot(...toCenter) } : null;
}
export const round6 = (v) => v.map((value) => Math.round(value * 1e6) / 1e6);
