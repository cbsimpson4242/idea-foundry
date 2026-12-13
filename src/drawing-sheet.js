// Drawing sheets (docs/DRAWINGS.md), the pure part: the recipe of every sheet of a project, stored in the document metadata as
// `metadata.drawings = { sheets: [...] }`. A sheet stores what the user chose (size, projection, title block fields, views and their
// settings), never line work: views are computed from the model whenever it changes. No DOM, no OpenCascade.
//
// sheet: { id: 's<n>', name, size (SHEET_SIZES key), orientation: 'landscape' | 'portrait', projection: 'first' | 'third',
//          title: { title, partNumber, material, scale, date, drawnBy } (strings; '' means automatic where the field has one),
//          views: [view] }
// view:  { id: 'v<n>' (unique on its sheet; the interface never reuses one while a document is open: nextId), kind: 'base', orientation (drawing-views.js ORIENTATIONS), frame?: { normal, up } (for
//          'current'), scale, at: [x, y] (sheet mm from the lower left corner of the paper: the view's anchor), bodies,
//          hidden: 'dashed' | 'off', tangent: 'off' | 'thin' | 'full', centres: boolean }
//      | { id, kind: 'projected', parent: view id, step: [sx, sy], at, hidden, tangent, centres }   (scale and bodies: the base view's)
// A sheet may also carry `annotations` (its dimensions and notes) and `dimStyle`: drawing-annotations.js. Both keys are left out when
// the sheet has none, so a sheet without them is written exactly as before.
// bodies: { mode: 'visible' } | { mode: 'bodies', ids: [body ids] } | { mode: 'component', id: component id }
import { ORIENTATIONS, MAX_SCALE, MIN_SCALE, checkedFrame, constrainedAt, dependentsOf, isAligned } from './drawing-views.js';
import { addAnnotationTo, annotationsOf, deleteAnnotationsOn, updateAnnotationOn, validateSheetAnnotations, withAnnotations, withStyle } from './drawing-annotations.js';

// Paper sizes, landscape [width, height] in millimetres: ISO 216 A series and ANSI Y14.1 (inch sizes, exactly 25.4 mm per inch).
export const SHEET_SIZES = {
  A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841],
  'ANSI A': [279.4, 215.9], 'ANSI B': [431.8, 279.4], 'ANSI C': [558.8, 431.8], 'ANSI D': [863.6, 558.8],
};
export const SHEET_SIZE_NAMES = Object.keys(SHEET_SIZES);
export const TITLE_FIELDS = ['title', 'partNumber', 'material', 'scale', 'date', 'drawnBy'];
export const TITLE_LABELS = { title: 'Title', partNumber: 'Part number', material: 'Material', scale: 'Scale', date: 'Date', drawnBy: 'Drawn by' };
export const MAX_SHEETS = 100;
export const MAX_VIEWS = 60;
const NAME_LIMIT = 80;
const FIELD_LIMIT = 120;
const SHEET_ID = /^s[0-9]+$/, VIEW_ID = /^v[0-9]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
export const cleanText = (value, limit = FIELD_LIMIT) => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, limit).trim();

// Third angle is the ASME default (ANSI sheets), first angle the ISO one (A sheets); either can be chosen per sheet.
export const defaultProjection = (size) => (String(size).startsWith('ANSI') ? 'third' : 'first');

export function paperSize(sheet) {
  const [w, h] = SHEET_SIZES[sheet.size];
  return sheet.orientation === 'portrait' ? [h, w] : [w, h];
}

// ---- Validation -------------------------------------------------------------------------------------------------------------------------
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const point2 = (value) => Array.isArray(value) && value.length === 2 && value.every(finite);
const vector3 = (value) => Array.isArray(value) && value.length === 3 && value.every(finite);
const only = (object, keys, what) => { for (const key of Object.keys(object)) if (!keys.includes(key)) throw new Error(`${what} has an unknown setting ${key}.`); };

function validateBodies(bodies, what) {
  if (!bodies || typeof bodies !== 'object' || Array.isArray(bodies)) throw new Error(`${what} has no body choice.`);
  if (bodies.mode === 'visible') { only(bodies, ['mode'], what); return; }
  if (bodies.mode === 'bodies') {
    only(bodies, ['mode', 'ids'], what);
    if (!Array.isArray(bodies.ids) || !bodies.ids.length || bodies.ids.length > 10000 || !bodies.ids.every((id) => typeof id === 'string' && id && id.length <= 200)) throw new Error(`${what} must name the bodies it shows.`);
    return;
  }
  if (bodies.mode === 'component') {
    only(bodies, ['mode', 'id'], what);
    if (typeof bodies.id !== 'string' || !bodies.id || bodies.id.length > 200) throw new Error(`${what} must name its component.`);
    return;
  }
  throw new Error(`${what} has an unknown body choice.`);
}

function validateView(view, sheet, index) {
  const what = `View ${index + 1} of ${sheet.name || 'a sheet'}`;
  if (!view || typeof view !== 'object' || Array.isArray(view)) throw new Error(`${what} is not a view.`);
  if (typeof view.id !== 'string' || !VIEW_ID.test(view.id)) throw new Error(`${what} has an invalid id.`);
  if (!point2(view.at) || view.at.some((value) => Math.abs(value) > 1e5)) throw new Error(`${what} has an invalid position.`);
  if (!['dashed', 'off'].includes(view.hidden)) throw new Error(`${what} has an invalid hidden line setting.`);
  if (!['off', 'thin', 'full'].includes(view.tangent)) throw new Error(`${what} has an invalid tangent edge setting.`);
  if (typeof view.centres !== 'boolean') throw new Error(`${what} has an invalid centre mark setting.`);
  const common = ['id', 'kind', 'at', 'hidden', 'tangent', 'centres'];
  if (view.kind === 'base') {
    only(view, [...common, 'orientation', 'frame', 'scale', 'bodies'], what);
    if (!ORIENTATIONS.includes(view.orientation)) throw new Error(`${what} has an unknown orientation.`);
    if (view.orientation === 'current') {
      if (!view.frame || !vector3(view.frame.normal) || !vector3(view.frame.up)) throw new Error(`${what} needs the model orientation it was made from.`);
      only(view.frame, ['normal', 'up'], what);
      checkedFrame(view.frame);
    } else if (view.frame !== undefined) throw new Error(`${what} has a frame it does not use.`);
    if (!finite(view.scale) || view.scale < MIN_SCALE || view.scale > MAX_SCALE) throw new Error(`${what} has an invalid scale.`);
    validateBodies(view.bodies, what);
    return;
  }
  if (view.kind === 'projected') {
    only(view, [...common, 'parent', 'step'], what);
    if (typeof view.parent !== 'string' || !VIEW_ID.test(view.parent)) throw new Error(`${what} has no parent view.`);
    if (!Array.isArray(view.step) || view.step.length !== 2 || !view.step.every((value) => [-1, 0, 1].includes(value)) || (!view.step[0] && !view.step[1])) throw new Error(`${what} has an invalid direction from its parent.`);
    return;
  }
  throw new Error(`${what} has an unknown kind.`);
}

export function validateSheet(sheet, index = 0) {
  const what = `Sheet ${index + 1}`;
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) throw new Error(`${what} is not a sheet.`);
  only(sheet, ['id', 'name', 'size', 'orientation', 'projection', 'title', 'views', 'annotations', 'dimStyle'], what);
  if (typeof sheet.id !== 'string' || !SHEET_ID.test(sheet.id)) throw new Error(`${what} has an invalid id.`);
  if (typeof sheet.name !== 'string' || !sheet.name || sheet.name !== cleanText(sheet.name, NAME_LIMIT)) throw new Error(`${what} has an invalid name.`);
  if (!SHEET_SIZES[sheet.size]) throw new Error(`${what} has an unknown size.`);
  if (!['landscape', 'portrait'].includes(sheet.orientation)) throw new Error(`${what} has an invalid orientation.`);
  if (!['first', 'third'].includes(sheet.projection)) throw new Error(`${what} has an invalid projection.`);
  if (!sheet.title || typeof sheet.title !== 'object' || Array.isArray(sheet.title)) throw new Error(`${what} has no title block.`);
  only(sheet.title, TITLE_FIELDS, `${what}'s title block`);
  for (const field of TITLE_FIELDS) if (typeof sheet.title[field] !== 'string' || sheet.title[field].length > FIELD_LIMIT) throw new Error(`${what}'s title block has an invalid ${TITLE_LABELS[field].toLowerCase()}.`);
  if (!Array.isArray(sheet.views) || sheet.views.length > MAX_VIEWS) throw new Error(`${what} has an invalid list of views.`);
  const ids = new Set();
  sheet.views.forEach((view, viewIndex) => {
    validateView(view, sheet, viewIndex);
    if (ids.has(view.id)) throw new Error(`${what} repeats the view id ${view.id}.`);
    ids.add(view.id);
  });
  // A projected view's parent comes before it on the same sheet (so there is no cycle).
  const seen = new Set();
  for (const view of sheet.views) {
    if (view.kind === 'projected' && !seen.has(view.parent)) throw new Error(`${what}: view ${view.id} is projected from a view that is not before it.`);
    seen.add(view.id);
  }
  validateSheetAnnotations(sheet, what);
  return sheet;
}

// The drawings of a project, checked: { sheets }. Throws a message naming the first problem.
export function validateDrawings(drawings) {
  if (!drawings || typeof drawings !== 'object' || Array.isArray(drawings)) throw new Error('The drawings must be an object.');
  only(drawings, ['sheets'], 'The drawings');
  if (!Array.isArray(drawings.sheets) || drawings.sheets.length > MAX_SHEETS) throw new Error('The drawings have an invalid list of sheets.');
  const ids = new Set();
  drawings.sheets.forEach((sheet, index) => {
    validateSheet(sheet, index);
    if (ids.has(sheet.id)) throw new Error(`Sheet ${index + 1} repeats the id ${sheet.id}.`);
    ids.add(sheet.id);
  });
  return drawings;
}

export const EMPTY_DRAWINGS = Object.freeze({ sheets: Object.freeze([]) });
// The drawings in a document's metadata (an empty list when there are none or they cannot be read).
export function drawingsOf(metadata) {
  try { return metadata?.drawings ? validateDrawings(metadata.drawings) : EMPTY_DRAWINGS; } catch { return EMPTY_DRAWINGS; }
}
// Metadata with these drawings; without sheets the key is left out, so a project without drawings is written exactly as before.
export function withDrawings(metadata, drawings) {
  const { drawings: _old, ...rest } = metadata ?? {};
  return drawings.sheets.length ? { ...rest, drawings: validateDrawings(drawings) } : rest;
}
export const usesDrawings = (metadata) => Array.isArray(metadata?.drawings?.sheets) && metadata.drawings.sheets.length > 0;

// ---- Sheet edits (each returns new drawings) -------------------------------------------------------------------------------------------
const serial = (items, prefix) => items.reduce((max, item) => Math.max(max, Number(item.id.slice(prefix.length)) || 0), 0) + 1;
// The id for a new sheet ('s') or view ('v') among `items`: above every id there and above `after` (the highest number the caller has
// handed out before, so an id deleted or undone is not given to another sheet or view while the document is open).
export const nextId = (items, prefix, after = 0) => `${prefix}${Math.max(serial(items, prefix), Math.floor(after) + 1)}`;
const takeId = (items, prefix, id) => {
  if (id === undefined) return nextId(items, prefix);
  if (typeof id !== 'string' || !(prefix === 's' ? SHEET_ID : VIEW_ID).test(id) || items.some((item) => item.id === id)) throw new Error(`The id ${id} cannot be used.`);
  return id;
};
const nextName = (sheets, base) => {
  const taken = new Set(sheets.map((sheet) => sheet.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`;
};
const findSheet = (drawings, id) => {
  const sheet = drawings.sheets.find((item) => item.id === id);
  if (!sheet) throw new Error('That sheet no longer exists.');
  return sheet;
};
const replaceSheet = (drawings, sheet) => validateDrawings({ sheets: drawings.sheets.map((item) => (item.id === sheet.id ? validateSheet(sheet) : item)) });

export const isoDate = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// A new empty sheet after the others. -> { drawings, id }
export function addSheet(drawings, { size = 'A3', orientation = 'landscape', projection = defaultProjection(size), name = '', now = new Date(), id: wanted } = {}) {
  if (drawings.sheets.length >= MAX_SHEETS) throw new Error(`A project can have at most ${MAX_SHEETS} sheets.`);
  const id = takeId(drawings.sheets, 's', wanted);
  const sheet = {
    id, name: cleanText(name, NAME_LIMIT) || nextName(drawings.sheets, `Sheet ${drawings.sheets.length + 1}`),
    size, orientation, projection,
    title: { title: '', partNumber: '', material: '', scale: '', date: isoDate(now), drawnBy: '' },
    views: [],
  };
  return { drawings: validateDrawings({ sheets: [...drawings.sheets, validateSheet(sheet)] }), id };
}
export function renameSheet(drawings, id, name) {
  const clean = cleanText(name, NAME_LIMIT);
  if (!clean) throw new Error('A sheet needs a name.');
  return replaceSheet(drawings, { ...findSheet(drawings, id), name: clean });
}
// A copy right after the original, with every view. -> { drawings, id }
export function duplicateSheet(drawings, id, { id: wanted } = {}) {
  if (drawings.sheets.length >= MAX_SHEETS) throw new Error(`A project can have at most ${MAX_SHEETS} sheets.`);
  const source = findSheet(drawings, id);
  const copy = { ...structuredClone(source), id: takeId(drawings.sheets, 's', wanted), name: nextName(drawings.sheets, `${source.name} copy`.slice(0, NAME_LIMIT)) };
  const at = drawings.sheets.indexOf(source) + 1;
  return { drawings: validateDrawings({ sheets: [...drawings.sheets.slice(0, at), validateSheet(copy), ...drawings.sheets.slice(at)] }), id: copy.id };
}
export function deleteSheet(drawings, id) {
  findSheet(drawings, id);
  return validateDrawings({ sheets: drawings.sheets.filter((sheet) => sheet.id !== id) });
}
// Size, orientation, projection and title block fields. Views keep their sheet positions (a smaller sheet may leave a view off the
// paper; the interface says so).
export function updateSheet(drawings, id, patch) {
  const sheet = findSheet(drawings, id);
  const next = { ...sheet };
  for (const key of ['size', 'orientation', 'projection']) if (patch[key] !== undefined) next[key] = patch[key];
  if (patch.title) {
    next.title = { ...sheet.title };
    for (const field of TITLE_FIELDS) if (patch.title[field] !== undefined) next.title[field] = cleanText(patch.title[field]);
  }
  return replaceSheet(drawings, next);
}

// ---- View edits -------------------------------------------------------------------------------------------------------------------------
export const VIEW_DEFAULTS = Object.freeze({ hidden: 'dashed', tangent: 'off', centres: true });
// A new view on a sheet; projected views take their parent's display settings, and a pictorial one hides hidden lines (as Fusion's
// projected isometric views do). `id`: the new view's id (nextId), else the next free one. -> { drawings, id }
export function addView(drawings, sheetId, view, { id: wanted } = {}) {
  const sheet = findSheet(drawings, sheetId);
  if (sheet.views.length >= MAX_VIEWS) throw new Error(`A sheet can have at most ${MAX_VIEWS} views.`);
  const id = takeId(sheet.views, 'v', wanted);
  let made;
  if (view.kind === 'projected') {
    const parent = sheet.views.find((item) => item.id === view.parent);
    if (!parent) throw new Error('The parent view no longer exists.');
    const pictorial = Boolean(view.step[0] && view.step[1]);
    made = { id, kind: 'projected', parent: parent.id, step: [...view.step], at: [...view.at], hidden: pictorial ? 'off' : parent.hidden, tangent: pictorial ? 'thin' : parent.tangent, centres: pictorial ? false : parent.centres };
    made.at = constrainedAt(sheet, made, made.at);
  } else {
    made = { ...VIEW_DEFAULTS, ...structuredClone(view), id, kind: 'base' };
    if (made.orientation.startsWith('iso')) made = { ...made, hidden: view.hidden ?? 'off', tangent: view.tangent ?? 'thin', centres: view.centres ?? false };
  }
  return { drawings: replaceSheet(drawings, { ...sheet, views: [...sheet.views, made] }), id };
}
// Settings of a view (scale, orientation, bodies of a base view; display settings of any view). A base view's new scale moves its
// aligned projected views so they keep their distance from it in proportion.
export function updateView(drawings, sheetId, viewId, patch) {
  const sheet = findSheet(drawings, sheetId);
  const view = sheet.views.find((item) => item.id === viewId);
  if (!view) throw new Error('That view no longer exists.');
  const allowed = view.kind === 'base' ? ['orientation', 'frame', 'scale', 'bodies', 'hidden', 'tangent', 'centres'] : ['hidden', 'tangent', 'centres'];
  const next = { ...view };
  for (const key of allowed) if (patch[key] !== undefined) next[key] = structuredClone(patch[key]);
  if (next.kind === 'base' && next.orientation !== 'current') delete next.frame;
  let views = sheet.views.map((item) => (item.id === viewId ? next : item));
  if (view.kind === 'base' && patch.scale !== undefined && patch.scale !== view.scale) {
    const ratio = patch.scale / view.scale;
    const dependents = new Set(dependentsOf(sheet, viewId));
    const moved = new Map([[viewId, next.at]]);
    views = views.map((item) => {
      if (!dependents.has(item.id)) return item;
      const parentAt = moved.get(item.parent) ?? sheet.views.find((other) => other.id === item.parent).at;
      const oldParent = sheet.views.find((other) => other.id === item.parent).at;
      const at = [parentAt[0] + (item.at[0] - oldParent[0]) * ratio, parentAt[1] + (item.at[1] - oldParent[1]) * ratio];
      moved.set(item.id, at);
      return { ...item, at };
    });
  }
  return replaceSheet(drawings, { ...sheet, views });
}
// Move a view to `at` (sheet mm). An aligned projected view stays in line with its parent; views projected from the moved view
// move with it.
export function moveView(drawings, sheetId, viewId, at) {
  const sheet = findSheet(drawings, sheetId);
  const view = sheet.views.find((item) => item.id === viewId);
  if (!view) throw new Error('That view no longer exists.');
  const placed = constrainedAt(sheet, view, at);
  const delta = [placed[0] - view.at[0], placed[1] - view.at[1]];
  const dependents = new Set(dependentsOf(sheet, viewId));
  const views = sheet.views.map((item) => {
    if (item.id === viewId) return { ...item, at: placed };
    if (dependents.has(item.id)) return { ...item, at: [item.at[0] + delta[0], item.at[1] + delta[1]] };
    return item;
  });
  return replaceSheet(drawings, { ...sheet, views });
}
// Delete views; the views projected from them go with them (as in Fusion), and so do the dimensions and notes on them.
// -> { drawings, removed: [ids], annotations: [ids of the dimensions and notes removed with them] }
// What deleting views takes with it, before it is done: the views chosen, the views projected from them (deleted with them), and the
// dimensions and notes on any of those. -> { views, projected, dimensions, notes } (counts).
export function deleteViewsPlan(sheet, viewIds) {
  const chosen = new Set(viewIds.filter((id) => sheet.views.some((view) => view.id === id)));
  const removed = new Set(chosen);
  for (const id of chosen) dependentsOf(sheet, id).forEach((dependent) => removed.add(dependent));
  const gone = annotationsOf(sheet).filter((item) => removed.has(item.view));
  const notes = gone.filter((item) => item.kind === 'note').length;
  return { views: chosen.size, projected: removed.size - chosen.size, dimensions: gone.length - notes, notes };
}
const counted = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const listed = (parts) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
// The words for a delete: before it (what Delete View will remove, without a verb) and after it ('done': the message), naming every view,
// dimension and note that goes, and that one Undo brings them all back.
export function deleteViewsText(plan, { done = false } = {}) {
  const views = [counted(plan.views, 'view', 'views')];
  if (plan.projected) views.push(counted(plan.projected, 'view projected from it', 'views projected from them'));
  const annotations = [];
  if (plan.dimensions) annotations.push(counted(plan.dimensions, 'dimension', 'dimensions'));
  if (plan.notes) annotations.push(counted(plan.notes, 'note', 'notes'));
  const on = annotations.length ? ` with ${listed(annotations)} on ${plan.views + plan.projected === 1 ? 'it' : 'them'}` : '';
  return done ? `${listed(views)} deleted${on} · Undo brings ${plan.views + plan.projected + plan.dimensions + plan.notes === 1 ? 'it' : 'them all'} back`
    : `${listed(views)}${on} (one Undo brings ${plan.views + plan.projected + plan.dimensions + plan.notes === 1 ? 'it' : 'them all'} back)`;
}
export function deleteViews(drawings, sheetId, viewIds) {
  const sheet = findSheet(drawings, sheetId);
  const removed = new Set();
  for (const id of viewIds) { removed.add(id); dependentsOf(sheet, id).forEach((dependent) => removed.add(dependent)); }
  const gone = annotationsOf(sheet).filter((item) => removed.has(item.view)).map((item) => item.id);
  const kept = withAnnotations(sheet, annotationsOf(sheet).filter((item) => !removed.has(item.view)));
  return { drawings: replaceSheet(drawings, { ...kept, views: sheet.views.filter((view) => !removed.has(view.id)) }), removed: [...removed], annotations: gone, plan: deleteViewsPlan(sheet, viewIds) };
}

// ---- Dimension and note edits (drawing-annotations.js) ------------------------------------------------------------------------------
// A new dimension or note. `id`: its id (nextId(annotations, 'a', after)), else the next free one. -> { drawings, id }
export function addAnnotation(drawings, sheetId, annotation, { id: wanted } = {}) {
  const sheet = findSheet(drawings, sheetId);
  if (!sheet.views.some((view) => view.id === annotation.view)) throw new Error('That view no longer exists.');
  const id = wanted ?? nextId(annotationsOf(sheet), 'a');
  return { drawings: replaceSheet(drawings, addAnnotationTo(sheet, annotation, id)), id };
}
export const updateAnnotation = (drawings, sheetId, id, patch) => replaceSheet(drawings, updateAnnotationOn(findSheet(drawings, sheetId), id, patch));
export const deleteAnnotations = (drawings, sheetId, ids) => replaceSheet(drawings, deleteAnnotationsOn(findSheet(drawings, sheetId), ids));
export const updateDimStyle = (drawings, sheetId, patch) => replaceSheet(drawings, withStyle(findSheet(drawings, sheetId), patch));
export { isAligned };
