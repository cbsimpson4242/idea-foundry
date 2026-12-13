// What a sheet looks like on paper (docs/DRAWINGS.md), the pure part: the border, the title block, the projection symbol and the
// line work of every view, as one list of strokes and texts in sheet millimetres (origin at the lower left corner of the paper, y up).
// The sheet on screen and the PDF, SVG and DXF writers all draw this list, so they cannot disagree.
//
// plot: { size: [w, h], strokes: [{ layer, weight, dash, curve, view?, source? }], texts: [{ layer, at, size, text, bold? }],
//         views: [{ id, box: { min, max } | null, state }] }
//   layer: 'visible' | 'hidden' | 'tangent' | 'centre' | 'border' | 'title' | 'note' | 'dimension'; weight: line width in mm (ISO 128-20
//   line widths); dash: [dash, gap, ...] in mm or null; curve: drawing.js raw curves; text size: the font size (em) in mm, the text
//   left-aligned at its baseline, turned `angle` degrees counter-clockwise about that point when it has one. `source` is the model edge
//   or face a stroke came from (drawing-kernel.js).
// A sheet with dimensions and notes (drawing-annotations.js) also has `fills: [{ layer, points }]` (closed filled polygons: the
// arrowheads) and `annotations: [{ id, kind, view, state, reason?, text }]`; their strokes, fills and texts are on layer 'dimension'
// and carry `annotation` (its id), and `lost` where its geometry is gone (drawn where it was, its value struck through).
// Notes (layer 'note') say what a sheet leaves out, on the sheet itself so every export carries them: under a view, what that view
// does not draw (mesh bodies, bodies gone from the model, fitted curves), and at the top left of the sheet, how the model drawn
// differs from the complete one (the timeline rolled back, steps that failed).
import { multiply, scaling, transformCurve, translation } from './drawing.js';
import { paperSize, TITLE_LABELS } from './drawing-sheet.js';
import { formatScale, viewScale } from './drawing-views.js';
import { DIM_UNITS, annotationsOf, styleOf } from './drawing-annotations.js';
import { measureSheet } from './drawing-measure.js';
import { UNITS_SIZE, graphicsOf } from './drawing-dimensions.js';

// ISO 128-20 line groups: 0.5 for visible outlines, 0.25 for hidden lines, 0.18 (thin) for centre lines and thin tangent edges.
export const WEIGHTS = { visible: 0.5, hidden: 0.25, tangent: 0.18, centre: 0.18, border: 0.7, title: 0.35, titleThin: 0.18 };
// ISO 128-20 line types at these widths: dashed (12 d dash, 3 d gap; d = 0.25) and long-dashed dotted (24 d, 3 d, 0.5 d, 3 d; d = 0.18
// rounded to drawable lengths).
export const DASHES = { hidden: [3, 0.75], centre: [6, 1, 0.5, 1] };
export const MARGIN = 10;
export const TITLE_SIZE = [180, 36];
export const CENTRE_OVERHANG = 2; // mm on paper beyond a circle or a cylinder's end
export const NOTE_SIZE = 2.5;       // mm: a view's note, under its line work
export const SHEET_NOTE_SIZE = 3;   // mm: the sheet's own note, at its top left

// Helvetica's advance widths (the PDF standard font's AFM, 1/1000 em) for ASCII 32 to 126: to fit text in a title block cell.
const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
export function textWidth(text, size) {
  let units = 0;
  for (const char of String(text)) { const code = char.codePointAt(0); units += code >= 32 && code <= 126 ? HELVETICA[code - 32] : 556; }
  return units * size / 1000;
}
// The text at `size`, made smaller (down to `min`) and then cut short with an ellipsis until it fits `width`.
export function fitText(text, size, width, min = size * 0.6) {
  let fitted = size;
  while (fitted > min && textWidth(text, fitted) > width) fitted = Math.max(min, fitted * 0.9);
  if (textWidth(text, fitted) <= width) return { text, size: fitted };
  let cut = String(text);
  while (cut.length > 1 && textWidth(`${cut}...`, fitted) > width) cut = cut.slice(0, -1);
  return { text: `${cut}...`, size: fitted };
}

// `text` broken at spaces into lines no wider than `width` at `size`. A word longer than a line (a body name without spaces) is a line
// of its own, cut short with an ellipsis.
export function wrapText(text, size, width) {
  const clip = (word) => {
    if (textWidth(word, size) <= width) return word;
    let cut = word;
    while (cut.length > 1 && textWidth(`${cut}...`, size) > width) cut = cut.slice(0, -1);
    return `${cut}...`;
  };
  const lines = [];
  let current = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (current && textWidth(next, size) > width) { lines.push(current); current = clip(word); } else current = current ? next : clip(word);
  }
  if (current) lines.push(current);
  return lines;
}

const line = (a, b) => ({ kind: 'line', a, b });
const rectangle = (x0, y0, x1, y1) => [line([x0, y0], [x1, y0]), line([x1, y0], [x1, y1]), line([x1, y1], [x0, y1]), line([x0, y1], [x0, y0])];
const circle = (c, r) => ({ kind: 'conic', c, u: [r, 0], v: [0, r], sweep: Math.PI * 2 });

// The ISO 5456-2 projection symbol: a truncated cone seen from the side and from its end, the end view left of the side view in third
// angle and right of it in first angle. Centred at `c`, `h` high.
export function projectionSymbol(projection, c, h = 8) {
  const R = h / 2, r = h / 4, length = h * 1.2, gap = h * 0.5;
  const total = 2 * R + gap + length;
  const left = c[0] - total / 2;
  const third = projection === 'third';
  const ends = third ? [left + R, left + 2 * R + gap] : [left + length + gap + R, left];
  const [circleX, coneX] = ends;
  // The side view, small end on the left: the end view shows that small end (both circles drawn solid) and is the view from the
  // left, which third angle places on the left and first angle on the right.
  const smallAt = coneX, largeAt = coneX + length;
  const strokes = [
    line([smallAt, c[1] - r], [largeAt, c[1] - R]), line([largeAt, c[1] - R], [largeAt, c[1] + R]),
    line([largeAt, c[1] + R], [smallAt, c[1] + r]), line([smallAt, c[1] + r], [smallAt, c[1] - r]),
    circle([circleX, c[1]], R), circle([circleX, c[1]], r),
  ].map((curve) => ({ layer: 'title', weight: WEIGHTS.title, dash: null, curve }));
  const axis = [line([Math.min(left, coneX) - 1, c[1]], [Math.max(left + total, coneX + length) + 1, c[1]]), line([circleX, c[1] - R - 1], [circleX, c[1] + R + 1])];
  return [...strokes, ...axis.map((curve) => ({ layer: 'title', weight: WEIGHTS.titleThin, dash: [3, 0.6, 0.4, 0.6], curve }))];
}

// The title block's cells: [{ field, label, box: [x0, y0, x1, y1], size }] in sheet mm, and the projection symbol's cell.
export function titleBlockCells(paper) {
  const [w] = paper;
  const x0 = w - MARGIN - TITLE_SIZE[0], y0 = MARGIN, x1 = w - MARGIN, y1 = MARGIN + TITLE_SIZE[1];
  const top = y1 - 14, mid = top - 11;
  const a = x0 + 70, b = x0 + 140;
  return {
    box: [x0, y0, x1, y1],
    cells: [
      { field: 'title', box: [x0, top, b, y1], size: 5 },
      { field: 'partNumber', box: [x0, mid, a, top], size: 3.5 },
      { field: 'material', box: [a, mid, b, top], size: 3.5 },
      { field: 'scale', box: [b, mid, x1, top], size: 3.5 },
      { field: 'drawnBy', box: [x0, y0, a, mid], size: 3.5 },
      { field: 'date', box: [a, y0, b, mid], size: 3.5 },
      { field: 'sheet', box: [b, y0, x1, mid], size: 3.5 },
    ],
    symbol: [b, top, x1, y1],
  };
}

// The text each title block field shows: what the user typed, or the automatic value (`auto`: { title, material, scale }) when the
// field is empty.
export function titleValues(sheet, { index = 0, count = 1, auto = {} } = {}) {
  const typed = sheet.title;
  return {
    title: typed.title || auto.title || '',
    partNumber: typed.partNumber,
    material: typed.material || auto.material || '',
    scale: typed.scale || auto.scale || '',
    date: typed.date,
    drawnBy: typed.drawnBy,
    sheet: `${index + 1} of ${count}`,
  };
}
// The automatic scale: the first base view's.
export const sheetScale = (sheet) => { const base = sheet.views.find((view) => view.kind === 'base'); return base ? formatScale(base.scale) : ''; };

function frameStrokes(sheet, values) {
  const paper = paperSize(sheet);
  const [w, h] = paper;
  const strokes = rectangle(MARGIN, MARGIN, w - MARGIN, h - MARGIN).map((curve) => ({ layer: 'border', weight: WEIGHTS.border, dash: null, curve }));
  const texts = [];
  const block = titleBlockCells(paper);
  const [x0, y0, x1, y1] = block.box;
  strokes.push(...rectangle(x0, y0, x1, y1).map((curve) => ({ layer: 'title', weight: WEIGHTS.title, dash: null, curve })));
  const inner = new Set();
  for (const { box } of block.cells) {
    for (const curve of rectangle(...box)) {
      const key = JSON.stringify([curve.a, curve.b].map((p) => p.map((v) => Math.round(v * 1000))).sort());
      if (inner.has(key)) continue;
      inner.add(key);
      strokes.push({ layer: 'title', weight: WEIGHTS.titleThin, dash: null, curve });
    }
  }
  for (const cell of block.cells) {
    const [cx0, , cx1, cy1] = cell.box;
    texts.push({ layer: 'title', at: [cx0 + 1.5, cy1 - 3], size: 2, text: cell.field === 'sheet' ? 'Sheet' : TITLE_LABELS[cell.field] });
    const fitted = fitText(values[cell.field] ?? '', cell.size, cx1 - cx0 - 3);
    if (fitted.text) texts.push({ layer: 'title', at: [cx0 + 1.5, cell.box[1] + 2.2], size: fitted.size, text: fitted.text, ...(cell.field === 'title' ? { bold: true } : {}) });
  }
  const [sx0, sy0, sx1, sy1] = block.symbol;
  strokes.push(...projectionSymbol(sheet.projection, [(sx0 + sx1) / 2, (sy0 + sy1) / 2 - 0.5], 8));
  texts.push({ layer: 'title', at: [sx0 + 1.5, sy1 - 3], size: 2, text: sheet.projection === 'third' ? 'Third angle' : 'First angle' });
  return { strokes, texts };
}

// Strokes of one computed view (drawing-kernel.js result) placed on the sheet: model view-plane point p goes to at + scale (p - anchor).
export function viewStrokes(sheet, view, result) {
  const k = viewScale(sheet, view);
  const anchor = result.anchor ?? [0, 0];
  const m = multiply(translation(view.at[0] - k * anchor[0], view.at[1] - k * anchor[1]), scaling(k));
  const strokes = [];
  const style = (cls) => {
    if (cls === 'visible' || cls === 'outline') return { layer: 'visible', weight: WEIGHTS.visible, dash: null };
    if (cls === 'hidden' || cls === 'outline-hidden') return view.hidden === 'dashed' ? { layer: 'hidden', weight: WEIGHTS.hidden, dash: DASHES.hidden } : null;
    if (cls === 'smooth') return view.tangent === 'off' ? null : view.tangent === 'full' ? { layer: 'visible', weight: WEIGHTS.visible, dash: null } : { layer: 'tangent', weight: WEIGHTS.tangent, dash: null };
    if (cls === 'smooth-hidden') return view.hidden === 'dashed' && view.tangent !== 'off' ? { layer: 'hidden', weight: WEIGHTS.hidden, dash: DASHES.hidden } : null;
    return null;
  };
  for (const item of result.curves) {
    const look = style(item.c);
    if (look) strokes.push({ ...look, curve: transformCurve(item.g, m), view: view.id, ...(item.s ? { source: item.s } : {}) });
  }
  if (view.centres) {
    const centre = { layer: 'centre', weight: WEIGHTS.centre, dash: DASHES.centre, view: view.id };
    for (const item of result.centres) {
      if (item.kind === 'mark') {
        const c = [view.at[0] + k * (item.c[0] - anchor[0]), view.at[1] + k * (item.c[1] - anchor[1])];
        const reach = k * item.r + CENTRE_OVERHANG;
        strokes.push({ ...centre, curve: line([c[0] - reach, c[1]], [c[0] + reach, c[1]]), source: item.s });
        strokes.push({ ...centre, curve: line([c[0], c[1] - reach], [c[0], c[1] + reach]), source: item.s });
      } else {
        const a = [view.at[0] + k * (item.a[0] - anchor[0]), view.at[1] + k * (item.a[1] - anchor[1])];
        const b = [view.at[0] + k * (item.b[0] - anchor[0]), view.at[1] + k * (item.b[1] - anchor[1])];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!(length > 0)) continue;
        const d = [(b[0] - a[0]) / length * CENTRE_OVERHANG, (b[1] - a[1]) / length * CENTRE_OVERHANG];
        strokes.push({ ...centre, curve: line([a[0] - d[0], a[1] - d[1]], [b[0] + d[0], b[1] + d[1]]), source: item.s });
      }
    }
  }
  return strokes;
}

// The box a computed view takes on the sheet (its curves' extent placed and scaled), or null.
export function viewBox(sheet, view, result) {
  if (!result?.extent) return null;
  const k = viewScale(sheet, view), anchor = result.anchor ?? [0, 0];
  const place = (p) => [view.at[0] + k * (p[0] - anchor[0]), view.at[1] + k * (p[1] - anchor[1])];
  const lo = place(result.extent.min), hi = place(result.extent.max);
  return { min: lo, max: hi };
}

// The lines of a view's note on the sheet, under the view's box (or under its position when it has no line work), as wide as the view
// but at least 70 mm. The note stays inside the border and off the title block: where there is no room under the view it goes above
// it, and it is never placed past the frame.
export function viewNoteTexts(sheet, view, box, note) {
  if (!note) return [];
  const paper = paperSize(sheet);
  const [w, h] = paper;
  const width = Math.min(w - 2 * MARGIN - 2, Math.max(70, box ? box.max[0] - box.min[0] : 0));
  const x = Math.min(Math.max(MARGIN + 1, box ? box.min[0] : view.at[0]), w - MARGIN - 1 - width);
  const lines = wrapText(note, NOTE_SIZE, width);
  const step = NOTE_SIZE * 1.3;
  const span = (lines.length - 1) * step;
  // The lowest a baseline may be (clear of the border, or of the title block where the note is above it), the highest a first one.
  const [tx0, , tx1, ty1] = titleBlockCells(paper).box;
  const floor = (x < tx1 && x + width > tx0 ? ty1 : MARGIN) + 1 + NOTE_SIZE * 0.3;
  const ceiling = h - MARGIN - 1 - NOTE_SIZE;
  let top = (box ? box.min[1] : view.at[1]) - 2 - NOTE_SIZE;
  if (top - span < floor) top = (box ? box.max[1] : view.at[1]) + 2 + span;
  top = Math.max(floor + span, Math.min(ceiling, top));
  return lines.map((text, i) => ({ layer: 'note', at: [x, top - i * step], size: NOTE_SIZE, text, view: view.id }));
}
// The lines of the sheet's own note (`notes`: strings, each its own paragraph) at the top left inside the border.
export function sheetNoteTexts(sheet, notes = []) {
  const [w, h] = paperSize(sheet);
  const lines = notes.filter(Boolean).flatMap((note) => wrapText(note, SHEET_NOTE_SIZE, w - 2 * MARGIN - 6));
  return lines.map((text, i) => ({ layer: 'note', at: [MARGIN + 3, h - MARGIN - 3 - SHEET_NOTE_SIZE - i * SHEET_NOTE_SIZE * 1.3], size: SHEET_NOTE_SIZE, text }));
}

// The whole sheet. `results`: view id -> { result, state, note? } (state: 'current' | 'stale' | 'computing' | 'failed' | 'waiting';
// note: what the view leaves out, drawn under it); a view without a result is drawn as nothing (the interface shows its frame).
// `context`: { index, count, auto } for the title block and `notes`, the sheet's own notes (how the model drawn differs from the
// complete model).
export function plotSheet(sheet, results = new Map(), context = {}) {
  const values = titleValues(sheet, { ...context, auto: { scale: sheetScale(sheet), ...(context.auto ?? {}) } });
  const { strokes, texts } = frameStrokes(sheet, values);
  texts.push(...sheetNoteTexts(sheet, context.notes));
  const views = [];
  for (const view of sheet.views) {
    const entry = results.get(view.id);
    if (entry?.result) strokes.push(...viewStrokes(sheet, view, entry.result));
    const box = entry?.result ? viewBox(sheet, view, entry.result) : null;
    texts.push(...viewNoteTexts(sheet, view, box, entry?.note));
    views.push({ id: view.id, box, state: entry?.state ?? 'waiting', ...(entry?.note ? { note: entry.note } : {}) });
  }
  const plot = { size: paperSize(sheet), strokes, texts, views };
  if (annotationsOf(sheet).length) {
    const extra = annotationPlot(sheet, results, { ...context, boxes: views.map((item) => item.box), texts });
    strokes.push(...extra.strokes);
    texts.push(...extra.texts);
    plot.fills = extra.fills;
    plot.annotations = extra.annotations;
  }
  return plot;
}

// The dimensions and notes of a sheet on paper: measured on the model (drawing-measure.js) and laid out (drawing-dimensions.js).
// `context.last`: annotation id -> the text a dimension showed before its geometry was lost (the editor's memory of this session).
// -> { strokes, fills, texts, annotations }
export function annotationPlot(sheet, results, context = {}) {
  const style = styleOf(sheet);
  const measured = measureSheet(sheet, results, { last: context.last ?? null });
  const strokes = [], fills = [], texts = [], annotations = [];
  for (const item of measured.values()) {
    annotations.push({ id: item.annotation.id, kind: item.annotation.kind, view: item.view, state: item.state, ...(item.reason ? { reason: item.reason } : {}), text: item.text });
    if (item.state === 'waiting') continue;
    const view = sheet.views.find((other) => other.id === item.view);
    const made = view ? graphicsOf(item, style, view) : null;
    if (!made) continue;
    strokes.push(...made.strokes); fills.push(...made.fills); texts.push(...made.texts);
  }
  const units = unitsText(sheet, unitsOccupied({ views: context.boxes ?? [], strokes, fills, texts: [...(context.texts ?? []), ...texts] }));
  if (units) texts.push(units);
  return { strokes, fills, texts, annotations };
}
// The unit of every value, once (ISO 129-1: the drawing says which unit its dimensions are in), in small text near the title block;
// null on a sheet without dimensions. It goes in the first of a few places that is clear of everything else on the sheet (`occupied`:
// boxes [x0, y0, x1, y1] in sheet mm, unitsOccupied): just above the title block at its left, then at its right, then left of it along
// the bottom border, the lower left corner and the upper right corner; where none is clear, just above the title block.
export function unitsText(sheet, occupied = []) {
  if (!annotationsOf(sheet).some((item) => item.kind !== 'note')) return null;
  const text = `Dimensions in ${DIM_UNITS[styleOf(sheet).units].words}`;
  const at = unitsPlace(sheet, textWidth(text, UNITS_SIZE), occupied);
  return { layer: 'dimension', at, size: UNITS_SIZE, text };
}
const UNITS_CLEARANCE = 1; // mm kept clear around the units line
export function unitsPlaces(sheet, width) {
  const [w, h] = paperSize(sheet);
  const [x0, , x1, y1] = titleBlockCells([w, h]).box;
  return [
    [x0 + 1.5, y1 + 2],
    [x1 - 1.5 - width, y1 + 2],
    [x0 - 3 - width, MARGIN + 2],
    [MARGIN + 3, MARGIN + 2],
    [w - MARGIN - 3 - width, h - MARGIN - 3 - UNITS_SIZE],
  ];
}
// The box of a line of text at `at`, `size` high (from its descenders to the top of its capitals), as [x0, y0, x1, y1].
const textBox = (at, size, width) => [at[0], at[1] - size * 0.3, at[0] + width, at[1] + size * 0.95];
function unitsPlace(sheet, width, occupied) {
  const places = unitsPlaces(sheet, width);
  const [w, h] = paperSize(sheet);
  const inside = ([a, b, c, d]) => a >= MARGIN && b >= MARGIN && c <= w - MARGIN && d <= h - MARGIN;
  const clear = (box) => {
    const [a, b, c, d] = [box[0] - UNITS_CLEARANCE, box[1] - UNITS_CLEARANCE, box[2] + UNITS_CLEARANCE, box[3] + UNITS_CLEARANCE];
    return occupied.every(([p, q, r, s]) => r < a || p > c || s < b || q > d);
  };
  const title = titleBlockCells([w, h]).box;
  for (const at of places) {
    const box = textBox(at, UNITS_SIZE, width);
    if (inside(box) && clear(box) && (box[2] <= title[0] || box[0] >= title[2] || box[1] >= title[3] || box[3] <= title[1])) return at;
  }
  return places[0];
}
// What the units line keeps clear of, as boxes [x0, y0, x1, y1] in sheet mm: the views' line work (`views`: { min, max } boxes), every
// text but the title block's (`texts`: plot texts, turned ones by their turned box), and the dimensions' strokes and arrowheads.
export function unitsOccupied({ views = [], strokes = [], fills = [], texts = [] } = {}) {
  const boxes = [];
  for (const box of views) if (box && box.min && box.max) boxes.push([box.min[0], box.min[1], box.max[0], box.max[1]]);
  for (const text of texts) {
    if (!text || text.layer === 'title') continue;
    const width = textWidth(text.text, text.size);
    const corners = [[0, -text.size * 0.3], [width, -text.size * 0.3], [width, text.size * 0.95], [0, text.size * 0.95]];
    const r = (text.angle ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const points = corners.map(([x, y]) => [text.at[0] + x * c - y * s, text.at[1] + x * s + y * c]);
    boxes.push(pointsBox(points));
  }
  for (const stroke of strokes) if (stroke?.layer === 'dimension') boxes.push(curveBox(stroke.curve));
  for (const fill of fills) if (fill?.points?.length) boxes.push(pointsBox(fill.points));
  return boxes.filter((box) => box.every(Number.isFinite));
}
const pointsBox = (points) => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
function curveBox(curve) {
  if (curve.kind === 'line') return pointsBox([curve.a, curve.b]);
  if (curve.kind === 'bezier') return pointsBox(curve.p);
  if (curve.kind === 'conic') { const r = Math.hypot(...curve.u) + Math.hypot(...curve.v); return [curve.c[0] - r, curve.c[1] - r, curve.c[0] + r, curve.c[1] + r]; }
  return [NaN, NaN, NaN, NaN];
}

// Layers in drawing order (thin under thick), with their DXF colours (AutoCAD colour index) and line types.
export const LAYERS = [
  { name: 'title', dxf: 'TITLE', color: 7, linetype: 'CONTINUOUS' },
  { name: 'note', dxf: 'NOTES', color: 30, linetype: 'CONTINUOUS' },
  { name: 'border', dxf: 'BORDER', color: 7, linetype: 'CONTINUOUS' },
  { name: 'centre', dxf: 'CENTER', color: 1, linetype: 'CENTER' },
  { name: 'hidden', dxf: 'HIDDEN', color: 8, linetype: 'DASHED' },
  { name: 'tangent', dxf: 'TANGENT', color: 9, linetype: 'CONTINUOUS' },
  { name: 'visible', dxf: 'VISIBLE', color: 7, linetype: 'CONTINUOUS' },
  { name: 'dimension', dxf: 'DIMENSIONS', color: 3, linetype: 'CONTINUOUS' },
];
// The layers a plot uses: every layer of a sheet without dimensions (as before they existed), and DIMENSIONS only where it has some.
export const plotLayers = (plot) => LAYERS.filter((layer) => layer.name !== 'dimension' || plot.strokes.some((stroke) => stroke.layer === 'dimension') || plot.texts.some((text) => text.layer === 'dimension') || Boolean(plot.fills?.length));
export const strokesByLayer = (plot) => plotLayers(plot).map((layer) => ({ ...layer, strokes: plot.strokes.filter((stroke) => stroke.layer === layer.name), fills: (plot.fills ?? []).filter((fill) => fill.layer === layer.name) }));
