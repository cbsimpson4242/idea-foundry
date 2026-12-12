// Placing and editing sketch text (sketch-text.js): pure operations on a sketch, each returning { ok, sketch, id } or a refusal
// { ok: false, error }, like the solver's. The draft (sketch-draft.js) accepts them as one Undo step each.
import { allocate, entityOf, pointOf } from './sketch-model.js';
import { solveSketch, validateSketch } from './sketch-solver.js';
import { DEFAULT_FONT, carryCharIds, cleanText, hasStyle, isText, layoutText, textGeometry, validateTextFields } from './sketch-text.js';

const refuse = (error) => ({ ok: false, error });
export const TEXT_DEFAULTS = { text: 'Text', font: DEFAULT_FONT, height: 5, bold: false, italic: false, halign: 'left', valign: 'bottom', mirror: false };
const FIELDS = ['text', 'font', 'height', 'bold', 'italic', 'halign', 'valign', 'mirror'];

// The stored fields of a text from what a panel gives: optional flags are left out when off.
export function textFields(values) {
  const out = {};
  for (const key of FIELDS) {
    const value = values[key] ?? TEXT_DEFAULTS[key];
    if (['bold', 'italic', 'mirror'].includes(key)) { if (value) out[key] = true; continue; }
    out[key] = key === 'text' ? cleanText(value) : value;
  }
  // A style the family does not have is dropped (the panel offers only the family's styles).
  if (!hasStyle(out.font, Boolean(out.bold), Boolean(out.italic))) { delete out.bold; delete out.italic; }
  return out;
}

// Why a text cannot be placed as it is (a character the font lacks or draws with overlapping outlines, letters that touch), or
// null. Construction text is only drawn, so only missing characters matter for it.
export function textProblem(entity) {
  try { validateTextFields(entity); } catch (error) { return error.message.replace(/^Sketch text \S+ /, 'The text '); }
  const layout = layoutText(entity);
  if (layout.missing?.length) return layout.error;
  if (entity.construction) return null;
  if (layout.error) return layout.error;
  const probe = { points: [{ id: 'a', u: 0, v: 0 }, { id: 'b', u: 1, v: 0 }], entities: [{ id: 'l', kind: 'line', a: 'a', b: 'b', construction: true }] };
  const geometry = textGeometry(probe, { ...entity, line: 'l' });
  return geometry.error ? geometry.error.replace(/ near \([^)]*\)/, '') : null;
}

// A new text with its anchor at `at` (or at the existing point `point`, which it then shares), written along `angle` degrees.
// -> { ok, sketch, id (the text), line (its baseline) }.
export function createText(sketch, { at, point = null, angle = 0, construction = false, ...values }) {
  const s = structuredClone(sketch);
  const fields = textFields(values);
  const probe = { id: 'text', kind: 'text', line: 'line', ...fields, construction };
  const problem = textProblem(probe);
  if (problem) return refuse(problem);
  const anchorPoint = point ? pointOf(s, point) : null;
  if (point && !anchorPoint) return refuse('The point the text was placed on no longer exists.');
  const anchor = anchorPoint ? [anchorPoint.u, anchorPoint.v] : at;
  if (!Array.isArray(anchor) || !anchor.every(Number.isFinite)) return refuse('Click where the text goes.');
  const r = angle * Math.PI / 180;
  const frame = layoutText(probe).frame;
  // The baseline runs along the text, as long as its first line is wide (at least the text height).
  const length = Math.max(fields.height, frame[2] - frame[0]);
  const a = anchorPoint ? anchorPoint.id : allocate(s, 'p');
  if (!anchorPoint) s.points.push({ id: a, u: anchor[0], v: anchor[1] });
  const b = allocate(s, 'p');
  s.points.push({ id: b, u: anchor[0] + Math.cos(r) * length, v: anchor[1] + Math.sin(r) * length });
  const line = allocate(s, 'e');
  s.entities.push({ id: line, kind: 'line', a, b, construction: true });
  const id = allocate(s, 'e');
  s.entities.push({ id, kind: 'text', line, ...fields, construction: Boolean(construction) });
  try { validateSketch(s); } catch (error) { return refuse(error.message); }
  return { ok: true, sketch: s, id, line };
}

// The angle of a text's baseline in degrees (-180, 180].
export function textAngle(sketch, id) {
  const text = entityOf(sketch, id);
  const line = text && entityOf(sketch, text.line);
  const a = line && pointOf(sketch, line.a), b = line && pointOf(sketch, line.b);
  return a && b ? Math.atan2(b.v - a.v, b.u - a.u) * 180 / Math.PI : 0;
}

// The text `id` with new field values (any of text, font, height, bold, italic, halign, valign, mirror, construction) and, with
// `angle`, its baseline turned to that angle about the anchor through the solver (refused when constraints hold it).
export function updateText(sketch, id, values, { angle = null } = {}) {
  let s = structuredClone(sketch);
  const text = entityOf(s, id);
  if (!isText(text)) return refuse('That sketch text no longer exists.');
  const fields = textFields({ ...text, ...values });
  // Letters kept by the edit keep their identities, so a pick of one letter follows it (sketch-text-model.js carryCharIds).
  const identities = fields.text === text.text ? null : carryCharIds(text, fields.text);
  for (const key of FIELDS) delete text[key];
  Object.assign(text, fields);
  if (identities) { delete text.charIds; delete text.nextCharId; Object.assign(text, identities); }
  if (values.construction !== undefined) text.construction = Boolean(values.construction);
  const problem = textProblem(text);
  if (problem) return refuse(problem);
  if (angle !== null && Number.isFinite(angle) && Math.abs(((angle - textAngle(s, id)) % 360 + 540) % 360 - 180) > 1e-9) {
    const line = entityOf(s, text.line);
    const a = pointOf(s, line.a), b = pointOf(s, line.b);
    const length = Math.hypot(b.u - a.u, b.v - a.v), r = angle * Math.PI / 180;
    const solved = solveSketch(s, { fixed: { [a.id]: [a.u, a.v], [b.id]: [a.u + Math.cos(r) * length, a.v + Math.sin(r) * length] } });
    if (!solved.ok) return refuse(`The text's angle is held by constraints on its baseline (${line.id}): change or delete those to turn it.`);
    s = solved.sketch;
  }
  try { validateSketch(s); } catch (error) { return refuse(error.message); }
  return { ok: true, sketch: s, id };
}
