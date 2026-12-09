// Typed sizes while drawing (Fusion's value fields at the cursor): what each Create tool's fields mean for its next click,
// where the click lands for a mix of typed and pointer values, and which driving dimensions the typed values become.
//
//   typedStep(tool, positions, ctx)         the fields for the next click of `tool` after `positions`, or null (the first
//                                            click, and tools with no size fields): { fields: [{ key, label, aria, unit,
//                                            positive, dimension }], measure(cursor) -> values, point(values, cursor) }.
//                                            `measure` reads the live values off the pointer; `point` places the click for
//                                            values (the pointer only chooses a side where a value is a magnitude). ctx:
//                                            { polygonMode, tangent (unit direction a tangent arc leaves in), sweep (the
//                                            centre point arc's swept angle so far, degrees) }.
//   typedValues(step, texts)                what was typed per field key, read as numbers or expressions (expression-field.js)
//                                            in each field's unit: { typed: { key: { value, text, expression } } } or { error }
//   typedPlacement(step, cursor, texts)     the click for the typed values and, for the other fields, the pointer:
//                                            { point, values, typed } or { error }
//   typedConstraints(tool, sketch, made, typed)  the driving dimensions (and, for an angle of a whole quarter turn, the
//                                            Horizontal or Vertical constraint) for the typed values of one placed entity:
//                                            [{ key, spec, text }] where `text` is the expression to keep with a dimension,
//                                            or null. Values the tool has no dimension for only place the entity.
//
// Pure maths, no DOM.
import { readField } from './expression-field.js';
import { dimensionFor } from './sketch-dimension.js';
import { arcSpan, cross2, distance, dot2 } from './sketch-geometry.js';
import { tangentArc } from './sketch-create.js';
import { entityOf, X_AXIS } from './sketch-model.js';

const RAD = Math.PI / 180;
// Exact for whole quarter turns, so a typed 90° line is exactly vertical.
const trig = (deg) => { const q = ((deg % 360) + 360) % 360; return q === 0 ? [1, 0] : q === 90 ? [0, 1] : q === 180 ? [-1, 0] : q === 270 ? [0, -1] : [Math.cos(deg * RAD), Math.sin(deg * RAD)]; };
const polar = (o, len, deg) => { const [c, s] = trig(deg); return [o[0] + len * c, o[1] + len * s]; };
const angleOf = (a, c) => (distance(a, c) > 1e-12 ? Math.atan2(c[1] - a[1], c[0] - a[0]) / RAD : 0);
const toward = (a, c) => { const l = distance(a, c); return l > 1e-12 ? [(c[0] - a[0]) / l, (c[1] - a[1]) / l] : [1, 0]; };
// A magnitude typed for a size the pointer gives a side to: the pointer's side, unless the typed value says otherwise.
const side = (value, pointer) => (value < 0 ? value : pointer < 0 ? -value : value);

const field = (key, label, aria, unit = 'mm', { positive = false, dimension = true } = {}) => ({ key, label, aria, unit, positive, dimension });
const LENGTH = field('length', 'Length', 'Drawing length', 'mm', { positive: true });
const ANGLE = field('angle', 'Angle (deg)', 'Drawing angle', 'deg');

export function typedStep(tool, positions, { polygonMode = 'inscribed', tangent = null, sweep = null } = {}) {
  const n = positions?.length ?? 0, a = positions?.[0], b = positions?.[1];
  const step = (fields, measure, point) => ({ fields, measure, point });
  const lengthAngle = (first = LENGTH, second = ANGLE) => step([first, second], (c) => [distance(a, c), angleOf(a, c)], ([v, w]) => polar(a, v, w));
  const edgeNormal = () => { const d = toward(a, b); return [-d[1], d[0]]; };
  if (n === 1) {
    if (tool === 'line') return lengthAngle();
    if (tool === 'rectangle') return step([field('width', 'Width', 'Drawing width'), field('height', 'Height', 'Drawing height')],
      (c) => [Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1])], ([w, h], c = a) => [a[0] + side(w, c[0] - a[0]), a[1] + side(h, c[1] - a[1])]);
    if (tool === 'centerRectangle') return step([field('width', 'Width', 'Drawing width'), field('height', 'Height', 'Drawing height')],
      (c) => [2 * Math.abs(c[0] - a[0]), 2 * Math.abs(c[1] - a[1])], ([w, h], c = a) => [a[0] + side(w, c[0] - a[0]) / 2, a[1] + side(h, c[1] - a[1]) / 2]);
    if (tool === 'circle') return step([field('diameter', 'Diameter', 'Drawing diameter', 'mm', { positive: true })],
      (c) => [2 * distance(a, c)], ([d], c = a) => { const u = toward(a, c); return [a[0] + u[0] * d / 2, a[1] + u[1] * d / 2]; });
    if (tool === 'circle2') return step([field('diameter', 'Diameter', 'Drawing diameter', 'mm', { positive: true })],
      (c) => [distance(a, c)], ([d], c = a) => { const u = toward(a, c); return [a[0] + u[0] * d, a[1] + u[1] * d]; });
    if (tool === 'polygon') return lengthAngle(polygonMode === 'circumscribed' ? field('apothem', 'Apothem', 'Drawing apothem', 'mm', { positive: true }) : field('radius', 'Radius', 'Drawing radius', 'mm', { positive: true }),
      field('angle', 'Angle (deg)', 'Drawing angle', 'deg', { dimension: false }));
    if (tool === 'arcCenter') return lengthAngle(field('radius', 'Radius', 'Drawing radius', 'mm', { positive: true }), field('start', 'Start angle (deg)', 'Drawing start angle', 'deg', { dimension: false }));
    if (tool === 'arcTangent') {
      if (!tangent) return null;
      const l = Math.hypot(...tangent), u = [tangent[0] / l, tangent[1] / l], nrm = [-u[1], u[0]];
      return step([field('radius', 'Radius', 'Drawing radius', 'mm', { positive: true }), field('sweep', 'Sweep (deg)', 'Drawing sweep', 'deg', { dimension: false })],
        (c) => {
          try {
            const { center, ccw } = tangentArc(a, c, u), span = arcSpan(center, a, c, ccw);
            return span ? [distance(center, a), span.sweep / RAD] : [NaN, NaN];
          } catch { return [NaN, NaN]; }
        },
        ([R, phi]) => {
          if (!(Math.abs(phi) < 360)) return [NaN, NaN];
          const sign = phi >= 0 ? 1 : -1, c = [a[0] + nrm[0] * R * sign, a[1] + nrm[1] * R * sign];
          return polar(c, R, angleOf(c, a) + phi);
        });
    }
    if (tool === 'rectangle3' || tool === 'polygonEdge' || tool === 'slot') return lengthAngle();
    if (tool === 'slotOverall') return lengthAngle(field('length', 'Length', 'Drawing length', 'mm', { positive: true, dimension: false }));
    if (tool === 'slotCenter') return lengthAngle(field('length', 'Length', 'Drawing length', 'mm', { positive: true, dimension: false }));
    if (tool === 'ellipse') return lengthAngle(field('radius1', 'Radius 1', 'Drawing radius 1', 'mm', { positive: true }), field('angle', 'Angle (deg)', 'Drawing angle', 'deg', { dimension: false }));
  }
  if (n === 2) {
    const m = edgeNormal(), d = toward(a, b);
    if (tool === 'rectangle3') return step([field('height', 'Height', 'Drawing height')], (c) => [dot2([c[0] - b[0], c[1] - b[1]], m)],
      ([v], c = b) => { const h = side(v, dot2([c[0] - b[0], c[1] - b[1]], m)); return [b[0] + m[0] * h, b[1] + m[1] * h]; });
    if (tool === 'ellipse') return step([field('radius2', 'Radius 2', 'Drawing radius 2', 'mm', { positive: true })], (c) => [Math.abs(cross2(d, [c[0] - a[0], c[1] - a[1]]))],
      ([v], c = a) => { const h = side(v, cross2(d, [c[0] - a[0], c[1] - a[1]])); return [a[0] + m[0] * h, a[1] + m[1] * h]; });
    if (['slot', 'slotOverall', 'slotCenter'].includes(tool)) return step([field('width', 'Width', 'Drawing width', 'mm', { positive: true })], (c) => [2 * Math.abs(cross2(d, [c[0] - a[0], c[1] - a[1]]))],
      ([v], c = a) => { const h = side(v, cross2(d, [c[0] - a[0], c[1] - a[1]])) / 2; return [a[0] + m[0] * h, a[1] + m[1] * h]; });
    if (tool === 'polygonEdge') return step([field('side', 'Side (+1 left, −1 right)', 'Drawing side', '', { dimension: false })], (c) => [cross2(d, [c[0] - a[0], c[1] - a[1]]) < 0 ? -1 : 1],
      ([v]) => { const k = v < 0 ? -1 : 1; return [a[0] + m[0] * k, a[1] + m[1] * k]; });
    if (tool === 'arcCenter') return step([field('sweep', 'Sweep (deg)', 'Drawing sweep', 'deg', { dimension: false })], (c) => {
      if (Number.isFinite(sweep)) return [sweep];
      let s = angleOf(a, c) - angleOf(a, b); s = ((s % 360) + 360) % 360; return [s];
    }, ([v]) => polar(a, distance(a, b), angleOf(a, b) + v));
  }
  return null;
}

// What was typed for a step (texts by field key; empty or missing: not typed): { typed: { key: { value, text, expression } } }
// or { error }. A number or an expression (expression-field.js), in the field's unit.
export function typedValues(step, texts = {}) {
  const typed = {};
  for (const f of step?.fields ?? []) {
    const text = String(texts[f.key] ?? '').trim();
    if (!text) continue;
    const read = readField(text, f.unit || '');
    if (read.error) return { error: read.error };
    if (!Number.isFinite(read.value)) return { error: 'Type a value or an expression.' };
    if (f.positive && !(read.value > 0)) return { error: `${f.label.replace(/ \(.*\)$/, '')} must be greater than zero.` };
    if (f.unit === 'mm' && read.value === 0) return { error: `${f.label} must not be zero.` };
    typed[f.key] = { value: read.value, text, expression: read.expression };
  }
  return { typed };
}

// The click for what was typed and, for the other fields, the pointer (`cursor`; null when it has not moved since the last click,
// and then every field must be typed): { point, values, typed } or { error }.
export function typedPlacement(step, cursor, texts = {}) {
  if (!step) return { error: 'Nothing to type for this click.' };
  const read = typedValues(step, texts);
  if (read.error) return read;
  const live = cursor ? step.measure(cursor) : step.fields.map(() => NaN);
  const values = step.fields.map((f, i) => read.typed[f.key]?.value ?? live[i]);
  if (!values.every(Number.isFinite)) return { error: 'Move the pointer or type every size.' };
  const point = step.point(values, cursor ?? undefined);
  if (!point?.every(Number.isFinite)) return { error: 'Those values give no position.' };
  return { point, values, typed: read.typed };
}

// The constraint for a typed angle of the line `line` (degrees from the sketch X axis, counter-clockwise): Horizontal or
// Vertical for a whole quarter turn, otherwise the angle dimension to the X axis the Dimension tool would make.
export function angleConstraint(sketch, line, typed) {
  const q = ((typed.value % 360) + 360) % 360;
  const near = (x) => Math.abs(q - x) < 1e-9;
  if (near(0) || near(180) || near(360)) return { spec: { type: 'horizontal', line }, text: null };
  if (near(90) || near(270)) return { spec: { type: 'vertical', line }, text: null };
  const r = dimensionFor(sketch, [{ id: X_AXIS }, { id: line }], null);
  if (r.error || !r.spec) return null;
  const value = Number(r.value.toFixed(6));
  return { spec: { ...r.spec, value }, text: typed.expression && Math.abs(value - typed.value) < 1e-6 ? typed.text : null };
}

export function typedConstraints(tool, sketch, made = [], typed = {}) {
  const out = [];
  const keep = (key) => (typed[key]?.expression && typed[key].value > 0 ? typed[key].text : null);
  const dim = (key, spec) => { if (typed[key] && spec) out.push({ key, spec: { ...spec, value: Math.abs(typed[key].value) }, text: keep(key) }); };
  const angle = (key, line) => { if (!typed[key] || !line) return; const r = angleConstraint(sketch, line, typed[key]); if (r) out.push({ key, ...r }); };
  const lines = made.filter((id) => entityOf(sketch, id)?.kind === 'line');
  const first = made[0];
  if (tool === 'line') { dim('length', { type: 'length', line: first }); angle('angle', first); }
  else if (tool === 'rectangle' || tool === 'centerRectangle') { dim('width', { type: 'length', line: lines[0] }); dim('height', { type: 'length', line: lines[1] }); }
  else if (tool === 'rectangle3') { dim('length', { type: 'length', line: lines[0] }); angle('angle', lines[0]); dim('height', { type: 'length', line: lines[1] }); }
  else if (tool === 'circle' || tool === 'circle2') dim('diameter', { type: 'diameter', entity: first });
  else if (tool === 'polygon') {
    const circle = entityOf(sketch, first);
    dim('radius', { type: 'radius', entity: first });
    if (circle && lines[0]) dim('apothem', { type: 'distance', points: [circle.c], line: lines[0] });
  } else if (tool === 'polygonEdge') { dim('length', { type: 'length', line: lines[0] }); angle('angle', lines[0]); }
  else if (tool === 'arcCenter' || tool === 'arcTangent') dim('radius', { type: 'radius', entity: first });
  else if (['slot', 'slotOverall', 'slotCenter'].includes(tool)) {
    const centreLine = made.find((id) => entityOf(sketch, id)?.kind === 'line' && entityOf(sketch, id).construction);
    const end = made.find((id) => entityOf(sketch, id)?.kind === 'arc');
    if (tool === 'slot') dim('length', { type: 'length', line: centreLine });
    angle('angle', centreLine);
    dim('width', { type: 'diameter', entity: end });
  } else if (tool === 'ellipse') { dim('radius1', { type: 'radius', entity: first, axis: 1 }); dim('radius2', { type: 'radius', entity: first, axis: 2 }); }
  return out;
}
