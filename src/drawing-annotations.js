// Dimensions and notes on drawing sheets (docs/DRAWINGS.md, "Dimensions and notes"), the pure part: what a sheet stores, its
// validation and the edit operations. No DOM, no OpenCascade.
//
// A sheet may carry `annotations: [annotation]` (left out when there are none) and `dimStyle` (left out while it is the default):
//
// annotation: { id: 'a<n>' (unique on its sheet; never reused while a document is open), kind, view: view id, refs: [ref], at: [x, y] }
//   kind 'length'    refs: [a straight edge]                 its length, along the drawn line
//        'distance'  refs: [point, point], orient            the distance between two points: 'horizontal', 'vertical' or 'aligned'
//        'parallel'  refs: [a straight edge, another]        the distance between two edges parallel in the view
//        'diameter'  refs: [a circle edge | a cylinder face]  Ø: a circle seen along its axis, or a cylinder's silhouettes
//        'radius'    refs: [a circular edge | a cylinder face] R: an arc (or a circle) seen along its axis, or a part of a cylinder's silhouette
//        'angle'     refs: [a straight edge, another], sector? the angle between them in the view, in the sector of the two lines `at` is in;
//                                                             `sector`: [±1, ±1], that sector's half-lines along the stored edges' directions,
//                                                             stored when it is placed or dragged and used while `at` is on the vertex
//        'note'      text, refs: [] | [leader target]        free text, with an optional leader arrow to a curve or a point
//   at: where the label is, in sheet millimetres: for a dimension, from the point the dimension is placed about (the middle of what it
//       measures, a circle's centre, the vertex of an angle; drawing-measure.js), so moving or rescaling the view, or the model
//       changing, carries it; for a note, from the view's position (view.at), so moving the view carries it.
// ref: a model edge or face, as the drawn curve it was picked on links it (drawing-kernel.js `source`) and the view result's model
//      table gives it: { b: body id, e: edge index | f: face index, n?: its persistent topology name (edge: topology-names.js
//      { faces, index?, of?, axis?, full? }; face: face-names.js { faces, index?, of?, axis?, full? }), p?: 'a' | 'b' | 'c' (a point
//      of the edge: its start, its end, a circle's centre), u?: 0..1 (a leader's place along a straight edge), g: the geometry it had
//      when it was picked or last edited, model mm: an edge's { a, m, b, k, c?, x?, r? }, a face's { c, k?: 'plane' | 'cylinder' |
//      'other', s?: its box's size, y?: { x, p, r } (a cylinder), pl?: { x: normal, p } (a plane) } (k and s left out only by
//      references stored before they were) }.
//      The name (stored as every picker stores it, its `full` mark included) finds it again after the model changes; the geometry is the
//      fallback: an edge whose ends and middle are exactly the stored ones on the same curve, a face at the stored centre on the same
//      surface (its stored index first; any one such face only for a reference without a name) (drawing-measure.js).
// dimStyle: { text: mm, arrow: mm, decimals: 0..6, units: 'mm' | 'cm' | 'm' | 'in' }   (the defaults: DIM_STYLE)
import { validEdgeName } from './topology-names.js';
import { validFaceName } from './face-names.js';

export const ANNOTATION_KINDS = ['length', 'distance', 'parallel', 'diameter', 'radius', 'angle', 'note'];
export const DIMENSION_KINDS = ANNOTATION_KINDS.filter((kind) => kind !== 'note');
export const KIND_LABELS = { length: 'Length', distance: 'Distance', parallel: 'Distance', diameter: 'Diameter', radius: 'Radius', angle: 'Angle', note: 'Note' };
export const ORIENTS = ['horizontal', 'vertical', 'aligned'];
export const MAX_ANNOTATIONS = 1000;     // per sheet
export const NOTE_LIMIT = 500;           // characters of a note
// The document is millimetres (inspect.js LENGTH_UNITS); other units are display conversions only.
export const DIM_UNITS = {
  mm: { label: 'mm', factor: 1, words: 'millimetres' },
  cm: { label: 'cm', factor: 0.1, words: 'centimetres' },
  m: { label: 'm', factor: 0.001, words: 'metres' },
  in: { label: 'in', factor: 1 / 25.4, words: 'inches' },
};
// ISO 129-1 / ISO 3098: 3.5 mm text; arrows 3 mm long; values in the document's millimetres, two decimals at most (trailing zeros
// dropped, as ISO 129-1 writes metric values).
export const DIM_STYLE = Object.freeze({ text: 3.5, arrow: 3, decimals: 2, units: 'mm' });
export const STYLE_LIMITS = { text: [1.5, 20], arrow: [1, 20], decimals: [0, 6] };
const ANNOTATION_ID = /^a[0-9]+$/, VIEW_ID = /^v[0-9]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
export const cleanNote = (value) => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_LIMIT).trim();

export const styleOf = (sheet) => ({ ...DIM_STYLE, ...(sheet?.dimStyle ?? {}) });
// A sheet with annotations or a dimension style needs project version 24 (project.js): version 22's validation refuses a sheet with a
// key it does not know, and with it the whole file.
export const sheetUsesAnnotations = (sheet) => Boolean(sheet && (sheet.annotations !== undefined || sheet.dimStyle !== undefined));
export const usesAnnotations = (metadata) => Array.isArray(metadata?.drawings?.sheets) && metadata.drawings.sheets.some(sheetUsesAnnotations);

// ---- Validation -------------------------------------------------------------------------------------------------------------------------
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
// Model coordinates and sizes in mm: finite and at most 1e9 (a kilometre is 1e6), so nothing measured or laid out from them overflows.
const MODEL_LIMIT = 1e9;
const vector3 = (value) => Array.isArray(value) && value.length === 3 && value.every((item) => finite(item) && Math.abs(item) <= MODEL_LIMIT);
const size = (value) => finite(value) && value > 0 && value <= MODEL_LIMIT;
// A direction: not the zero vector (a unit vector as the kernel gives it; any length is accepted, it is only normalised).
const direction3 = (value) => vector3(value) && Math.hypot(...value) > 1e-9;
const point2 = (value) => Array.isArray(value) && value.length === 2 && value.every(finite) && value.every((item) => Math.abs(item) <= 1e5);
const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const only = (object, keys, what) => { for (const key of Object.keys(object)) if (!keys.includes(key)) throw new Error(`${what} has an unknown setting ${key}.`); };

export function validateStyle(style, what = 'The dimension style') {
  if (!plain(style)) throw new Error(`${what} is not valid.`);
  only(style, Object.keys(DIM_STYLE), what);
  for (const key of ['text', 'arrow']) {
    if (style[key] === undefined) continue;
    const [lo, hi] = STYLE_LIMITS[key];
    if (!finite(style[key]) || style[key] < lo || style[key] > hi) throw new Error(`${what} has an invalid ${key === 'text' ? 'text height' : 'arrow size'}.`);
  }
  if (style.decimals !== undefined && !(Number.isInteger(style.decimals) && style.decimals >= 0 && style.decimals <= 6)) throw new Error(`${what} has an invalid precision.`);
  if (style.units !== undefined && !DIM_UNITS[style.units]) throw new Error(`${what} has unknown units.`);
  return style;
}

const FACE_KINDS = ['plane', 'cylinder', 'other'];
function validateGeometry(g, face, what) {
  if (!plain(g)) throw new Error(`${what} has no geometry to be found again by.`);
  if (face) {
    only(g, ['c', 'k', 's', 'y', 'pl'], what);
    if (!vector3(g.c)) throw new Error(`${what} has an invalid face centre.`);
    if (g.y !== undefined) {
      if (!plain(g.y) || !direction3(g.y.x) || !vector3(g.y.p) || !size(g.y.r)) throw new Error(`${what} has an invalid cylinder.`);
      only(g.y, ['x', 'p', 'r'], what);
    }
    // Its surface's kind and box size (every face reference stores them: a cylinder's axis and radius, a plane's normal and a point of
    // it, with it).
    if (g.k === undefined) throw new Error(`${what} has no face kind.`);
    if (!FACE_KINDS.includes(g.k)) throw new Error(`${what} has an invalid face kind.`);
    if (!(vector3(g.s) && g.s.every((value) => value >= 0))) throw new Error(`${what} has an invalid face size.`);
    if ((g.k === 'cylinder') !== (g.y !== undefined)) throw new Error(`${what} has ${g.k === 'cylinder' ? 'no' : 'a'} cylinder on a face ${g.k === 'cylinder' ? 'that is one' : 'that is not one'}.`);
    if ((g.k === 'plane') !== (g.pl !== undefined)) throw new Error(`${what} has ${g.k === 'plane' ? 'no' : 'a'} plane on a face ${g.k === 'plane' ? 'that is flat' : 'that is not flat'}.`);
    if (g.pl !== undefined) {
      if (!plain(g.pl) || !direction3(g.pl.x) || !vector3(g.pl.p)) throw new Error(`${what} has an invalid plane.`);
      only(g.pl, ['x', 'p'], what);
    }
    return;
  }
  only(g, ['a', 'm', 'b', 'k', 'c', 'x', 'r'], what);
  if (!vector3(g.a) || !vector3(g.m) || !vector3(g.b)) throw new Error(`${what} has an invalid edge position.`);
  if (!['line', 'circle', 'curve'].includes(g.k)) throw new Error(`${what} has an invalid edge kind.`);
  if (g.k === 'circle' && !(vector3(g.c) && direction3(g.x) && size(g.r))) throw new Error(`${what} has an invalid circle.`);
  if (g.k === 'line') {
    const span = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]);
    if (!(span > 1e-9 * Math.max(1, ...g.a.map(Math.abs)))) throw new Error(`${what} has a straight edge of no length.`);
  }
  if (g.k !== 'circle' && (g.c !== undefined || g.x !== undefined || g.r !== undefined)) throw new Error(`${what} has circle data on an edge that is not a circle.`);
}

export function validateRef(ref, what = 'A dimension reference') {
  if (!plain(ref)) throw new Error(`${what} is not valid.`);
  only(ref, ['b', 'e', 'f', 'n', 'p', 'u', 'g'], what);
  if (typeof ref.b !== 'string' || !ref.b || ref.b.length > 200) throw new Error(`${what} has no body.`);
  const edge = ref.e !== undefined, face = ref.f !== undefined;
  if (edge === face) throw new Error(`${what} must name one edge or one face.`);
  if (edge && !(Number.isInteger(ref.e) && ref.e >= 0)) throw new Error(`${what} has an invalid edge.`);
  if (face && !(Number.isInteger(ref.f) && ref.f >= 0)) throw new Error(`${what} has an invalid face.`);
  if (ref.n !== undefined && !(edge ? validEdgeName(ref.n) : validFaceName(ref.n, { body: false }))) throw new Error(`${what} has an invalid name.`);
  if (ref.p !== undefined && (!edge || !['a', 'b', 'c'].includes(ref.p))) throw new Error(`${what} has an invalid point.`);
  if (ref.u !== undefined && (!edge || !finite(ref.u) || ref.u < 0 || ref.u > 1)) throw new Error(`${what} has an invalid place along its edge.`);
  validateGeometry(ref.g, face, what);
  if (ref.p === 'c' && ref.g.k !== 'circle') throw new Error(`${what} takes the centre of an edge that is not a circle.`);
  return ref;
}

const REF_COUNT = { length: 1, distance: 2, parallel: 2, diameter: 1, radius: 1, angle: 2 };
export function validateAnnotation(annotation, views, what = 'An annotation') {
  if (!plain(annotation)) throw new Error(`${what} is not valid.`);
  if (typeof annotation.id !== 'string' || !ANNOTATION_ID.test(annotation.id)) throw new Error(`${what} has an invalid id.`);
  const label = `${what} (${annotation.id})`;
  if (!ANNOTATION_KINDS.includes(annotation.kind)) throw new Error(`${label} has an unknown kind.`);
  if (typeof annotation.view !== 'string' || !VIEW_ID.test(annotation.view) || (views && !views.has(annotation.view))) throw new Error(`${label} is on a view that is not on its sheet.`);
  if (!point2(annotation.at)) throw new Error(`${label} has an invalid position.`);
  if (!Array.isArray(annotation.refs)) throw new Error(`${label} has no references.`);
  annotation.refs.forEach((ref, index) => validateRef(ref, `${label}, reference ${index + 1},`));
  if (annotation.kind === 'note') {
    only(annotation, ['id', 'kind', 'view', 'refs', 'at', 'text'], label);
    if (typeof annotation.text !== 'string' || !annotation.text || annotation.text !== cleanNote(annotation.text)) throw new Error(`${label} has an invalid text.`);
    if (annotation.refs.length > 1) throw new Error(`${label} has more than one leader.`);
    return annotation;
  }
  only(annotation, ['id', 'kind', 'view', 'refs', 'at', ...(annotation.kind === 'distance' ? ['orient'] : []), ...(annotation.kind === 'angle' ? ['sector'] : [])], label);
  if (annotation.sector !== undefined && !(Array.isArray(annotation.sector) && annotation.sector.length === 2 && annotation.sector.every((sign) => sign === 1 || sign === -1))) throw new Error(`${label} has an invalid sector.`);
  if (annotation.refs.length !== REF_COUNT[annotation.kind]) throw new Error(`${label} has the wrong number of references.`);
  const [first, second] = annotation.refs;
  const isEdge = (ref, k) => ref.e !== undefined && ref.p === undefined && ref.u === undefined && (!k || ref.g.k === k);
  const isPoint = (ref) => ref.e !== undefined && ref.p !== undefined;
  if (annotation.kind === 'distance') {
    if (!ORIENTS.includes(annotation.orient)) throw new Error(`${label} has an invalid orientation.`);
    if (!isPoint(first) || !isPoint(second)) throw new Error(`${label} must measure between two points.`);
  } else if (annotation.kind === 'length' && !isEdge(first, 'line')) throw new Error(`${label} must measure a straight edge.`);
  else if (['parallel', 'angle'].includes(annotation.kind) && !(isEdge(first, 'line') && isEdge(second, 'line'))) throw new Error(`${label} must measure two straight edges.`);
  else if (annotation.kind === 'radius' && !(isEdge(first, 'circle') || (first.f !== undefined && first.g.y))) throw new Error(`${label} must measure a circular edge or a part of a cylinder.`);
  else if (annotation.kind === 'diameter' && !(isEdge(first, 'circle') || (first.f !== undefined && first.g.y))) throw new Error(`${label} must measure a circle or a cylinder.`);
  return annotation;
}

// A sheet's annotations and dimension style, checked (drawing-sheet.js validateSheet calls this).
export function validateSheetAnnotations(sheet, what) {
  if (sheet.dimStyle !== undefined) validateStyle(sheet.dimStyle, `${what}'s dimension style`);
  if (sheet.annotations === undefined) return;
  if (!Array.isArray(sheet.annotations) || sheet.annotations.length > MAX_ANNOTATIONS) throw new Error(`${what} has an invalid list of dimensions and notes.`);
  const views = new Set(sheet.views.map((view) => view.id));
  const ids = new Set();
  sheet.annotations.forEach((annotation, index) => {
    validateAnnotation(annotation, views, `${what}, annotation ${index + 1}`);
    if (ids.has(annotation.id)) throw new Error(`${what} repeats the annotation id ${annotation.id}.`);
    ids.add(annotation.id);
  });
}

// ---- Edits (each returns the sheet changed; drawing-sheet.js validates the result) --------------------------------------------------
// The sheet with these annotations: the key is left out when there are none, so a sheet without them is written as before.
export function withAnnotations(sheet, annotations) {
  const { annotations: _old, ...rest } = sheet;
  return annotations.length ? { ...rest, annotations } : rest;
}
export const annotationsOf = (sheet) => sheet?.annotations ?? [];
export function addAnnotationTo(sheet, annotation, id) {
  if (annotationsOf(sheet).length >= MAX_ANNOTATIONS) throw new Error(`A sheet can have at most ${MAX_ANNOTATIONS} dimensions and notes.`);
  if (annotationsOf(sheet).some((item) => item.id === id) || !ANNOTATION_ID.test(id)) throw new Error(`The id ${id} cannot be used.`);
  const made = { ...structuredClone(annotation), id };
  if (made.kind === 'note') made.text = cleanNote(made.text);
  if (made.kind === 'note' && !made.text) throw new Error('A note needs some text.');
  return withAnnotations(sheet, [...annotationsOf(sheet), made]);
}
// `patch`: any of at, text, orient, refs, kind, view, sector (a re-attached dimension takes new references, and with them maybe another
// kind and view). An angle's stored sector belongs to its references: new references without a sector drop it.
export function updateAnnotationOn(sheet, id, patch) {
  const found = annotationsOf(sheet).find((item) => item.id === id);
  if (!found) throw new Error('That dimension or note no longer exists.');
  const next = { ...found };
  if ((patch.refs !== undefined || patch.kind !== undefined) && patch.sector === undefined) delete next.sector;
  for (const key of ['at', 'text', 'orient', 'refs', 'kind', 'view', 'sector']) if (patch[key] !== undefined) next[key] = structuredClone(patch[key]);
  if (next.kind !== 'angle') delete next.sector;
  if (next.kind !== 'distance') delete next.orient;
  if (next.kind !== 'note') delete next.text;
  if (next.kind === 'note') { next.text = cleanNote(next.text); if (!next.text) throw new Error('A note needs some text.'); }
  return withAnnotations(sheet, annotationsOf(sheet).map((item) => (item.id === id ? next : item)));
}
export function deleteAnnotationsOn(sheet, ids) {
  const gone = new Set(ids);
  return withAnnotations(sheet, annotationsOf(sheet).filter((item) => !gone.has(item.id)));
}
// The sheet's dimension style with `patch` applied; the key is left out while every setting is the default.
export function withStyle(sheet, patch) {
  const style = { ...styleOf(sheet), ...patch };
  validateStyle(style);
  const { dimStyle: _old, ...rest } = sheet;
  const changed = Object.fromEntries(Object.entries(style).filter(([key, value]) => DIM_STYLE[key] !== value));
  return Object.keys(changed).length ? { ...rest, dimStyle: changed } : rest;
}

// ---- Diameter or radius, chosen by the user ---------------------------------------------------------------------------------------------
// A diameter or radius dimension shown as the other (the Ø / R rule chooses when it is placed; the user may override it). The kind is
// what the dimension stores, so the choice is saved with it and kept when the file is opened again; both kinds take the same
// references, so the switch changes nothing else. -> 'diameter' | 'radius', or null for any other annotation.
export function switchedRadialKind(annotation) {
  if (annotation?.kind === 'diameter') return 'radius';
  if (annotation?.kind === 'radius') return 'diameter';
  return null;
}

// ---- Text ---------------------------------------------------------------------------------------------------------------------------------
// A number at `decimals` places at most, trailing zeros after the decimal point dropped (ISO 129-1; a whole number keeps its own
// zeros: 10, 250), never '-0'. Rounded half away from zero on the number as it is written (1.005 at two places is 1.01, as typed),
// not on its binary value (which toFixed rounds, giving 1.00). The value is first taken to a number of significant figures, and that
// first rounding is on purpose: it absorbs the last bits of a unit conversion or of the kernel's arithmetic just below a tie, so 0.35
// mm in cm, 0.034999999999999996, is 0.04 at two places (not 0.03), and a kernel's 1.0049999999999997 mm is 1.005 (1.01). It keeps at
// least three figures past the last place shown (12 at least, at most 15), so rounding twice never moves a value whose dropped part is
// further than 1e-3 of a last-place unit from a half: 341535.74803149607 at six places is 341535.748031, not ...032. Past 15
// significant figures a double has no more digits, so where the whole figures and the places asked for come to 13 or more (a large
// value at many places) the guard shrinks: two figures at 13, one at 14, none at 15 (123456789.123456 at six places is taken to its
// fifteen figures and rounded once). The rounding itself is done on the decimal digits, so no size of number is written with an
// exponent.
export function formatNumber(value, decimals) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(number);
  const magnitude = Math.abs(number);
  const whole = magnitude < 1 ? 1 : magnitude < 1e21 ? Math.floor(magnitude).toFixed(0).length : Math.floor(Math.log10(magnitude)) + 1;
  const figures = Math.min(15, Math.max(12, whole + decimals + 3));
  // The digits and where the decimal point goes among them (toPrecision may write an exponent: 1.00000000000e-7, 1.50000000000e+22).
  const [mantissa, exponent = '0'] = magnitude.toPrecision(figures).split('e');
  const [head, tail = ''] = mantissa.split('.');
  const digits = head + tail;
  const point = head.length + Number(exponent);
  // Half away from zero at `decimals` places: the digits kept, plus one where the first digit dropped is 5 or more.
  const keep = point + decimals;
  let scaled = keep <= 0 ? 0n : BigInt(digits.slice(0, keep).padEnd(keep, '0'));
  if (keep >= 0 && keep < digits.length && digits[keep] >= '5') scaled += 1n;
  if (scaled === 0n) return '0';
  let text = scaled.toString().padStart(decimals + 1, '0');
  if (decimals > 0) text = `${text.slice(0, -decimals)}.${text.slice(-decimals)}`.replace(/0+$/, '').replace(/\.$/, '');
  return number < 0 ? `-${text}` : text;
}
// The text of a measured dimension: `measured` from drawing-measure.js ({ kind, value, trueLength?, projected? }). A length drawn
// foreshortened is its true length, marked TL; a distance or an angle measured in the plane of a pictorial or inclined view on
// geometry not parallel to it is a projected size, marked PROJ (PROJECTED_MARK); a true size has no mark.
export const TRUE_LENGTH_MARK = 'TL';
export const PROJECTED_MARK = 'PROJ';
export function valueText(kind, value, style, { trueLength = false, projected = false } = {}) {
  if (!Number.isFinite(value)) return '?';
  if (kind === 'angle') return `${formatNumber(value, style.decimals)}°${projected ? ` ${PROJECTED_MARK}` : ''}`;
  const number = formatNumber(value * DIM_UNITS[style.units].factor, style.decimals);
  return `${kind === 'diameter' ? 'Ø' : kind === 'radius' ? 'R' : ''}${number}${trueLength ? ` ${TRUE_LENGTH_MARK}` : projected ? ` ${PROJECTED_MARK}` : ''}`;
}
