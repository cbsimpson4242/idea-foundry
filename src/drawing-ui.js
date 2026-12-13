// The Drawing workspace (docs/DRAWINGS.md): sheets with views of the model, drawn in 2D over the canvas. The workspace switcher (and
// the palette's New Drawing / Open Drawing) enters it; Finish Drawing or Design returns to the model. Every sheet edit is one Undo step
// of the document metadata (editor.setMetadata); views are computed in the drawing worker (drawing-compute.js) whenever the open
// sheet's views are not current, and are drawn as one path per view and line class so a sheet of many views stays smooth.
//
// Commands are buttons in role="menu" lists in the ribbon, so the command palette finds them with the ribbon hidden, and each command
// that takes input is a panel with OK / Cancel (Enter / Esc), as the modeling commands are. A panel is an edit session: it keeps the
// changes made in it (session.ops), shown applied to the sheets as they are, and OK applies exactly those to the sheets as they are
// then, as one Undo step. Undo and Redo are not available while a panel is open (main.js asks `editing`).
//
// View results are keyed by the document (its editor history, `historyId`), the model and the view's request; the slot of a view is
// the document, sheet and view id, and ids are never reused while a document is open (nextId), so a view never shows another view's
// lines. A view whose result is not for its current inputs is drawn faded and marked (Out of date, Waiting, Computing, Failed).
//
// Messages follow docs/MESSAGES.md: the status line (statusText) is information only; a problem while a panel is open is that panel's
// own line (#drawing-error, panelMessage); a refused action with no panel open is the canvas notice (`refuse`), a command that cannot
// start now is the status line until the next action (`sayBlocked`); views that failed are one canvas notice (failureText); a failed
// export goes to the document's file failures (`fileNotify`). The notes printed on a sheet are its content and stay on it.
import { displayName, geometryFeatures, geometryToken, timelinePositionOf } from './timeline-view.js';
import {
  SHEET_SIZES, SHEET_SIZE_NAMES, TITLE_FIELDS, TITLE_LABELS, addAnnotation, addSheet, addView, defaultProjection, deleteAnnotations, deleteSheet,
  deleteViews, deleteViewsPlan, deleteViewsText, drawingsOf, duplicateSheet, moveView, nextId, paperSize, renameSheet, updateAnnotation, updateDimStyle, updateSheet, updateView,
  withDrawings,
} from './drawing-sheet.js';
import { DIM_UNITS, KIND_LABELS, NOTE_LIMIT, STYLE_LIMITS, annotationsOf, styleOf, switchedRadialKind } from './drawing-annotations.js';
import { angleSector, measureSheet, refreshedRef } from './drawing-measure.js';
import { annotationGraphics, graphicsOf } from './drawing-dimensions.js';
import { dimensionFor, leaderFor, pickAt } from './drawing-dimension-tool.js';
import { multiply, scaling, transformCurve, translation } from './drawing.js';
import {
  ISO_ORIENTATIONS, ORIENTATION_LABELS, STANDARD_ORIENTATIONS, STANDARD_SCALES, constrainedAt, fittingScale, formatScale, frameFromPose,
  parseScale, sheetFrames, stepToward, viewBodies, viewRequest,
} from './drawing-views.js';
import { MARGIN, TITLE_SIZE, plotSheet, sheetNoteTexts, sheetScale, unitsOccupied, unitsText, viewBox, viewNoteTexts, viewStrokes } from './drawing-plot.js';
import { svgPath, writeSvg } from './drawing-svg.js';
import { writePdf } from './drawing-pdf.js';
import { writeDxf } from './drawing-dxf.js';
import { computeText, createDrawingCompute, hashText } from './drawing-compute.js';
import { showPanelMessage } from './messages.js';

const SVG = 'http://www.w3.org/2000/svg';
const DRAG_PX = 4;
const MIN_ZOOM = 0.05, MAX_ZOOM = 200; // screen pixels per sheet millimetre
const PLACEHOLDER = [40, 30];          // the frame of a view that has no line work yet, sheet mm
const HIT_PAD = 3;                     // sheet mm around a view's line work that still picks it
const PROGRESS_MS = 400;               // the status line follows a running view's progress this often (the sheet itself does not change)

const ICONS = {
  sheet: '<rect x="5" y="6" width="22" height="20" fill="#f3f5f7" stroke="currentColor" stroke-width="1.4"/><path d="M15 20h12M15 20v6M15 23h12" fill="none" stroke="#3b4652" stroke-width="1.1"/><path d="M8 9h6v5H8z" fill="none" stroke="#3b4652" stroke-width="1.1"/>',
  settings: '<rect x="5" y="6" width="22" height="20" fill="#f3f5f7" stroke="currentColor" stroke-width="1.4"/><path d="M9 11h14M9 15h14M9 19h8" fill="none" stroke="#3b4652" stroke-width="1.4"/>',
  base: '<rect x="4" y="5" width="24" height="22" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.6"/><rect x="9" y="11" width="14" height="10" fill="#8cc4f0" stroke="currentColor" stroke-width="1.4"/><path d="M13 11v10" fill="none" stroke="currentColor" stroke-width="1.1"/>',
  projected: '<rect x="3" y="15" width="12" height="12" fill="#8cc4f0" stroke="currentColor" stroke-width="1.3"/><rect x="18" y="15" width="11" height="12" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="3" y="4" width="12" height="8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M15 21h3M9 12v3" stroke="currentColor" stroke-width="1.3" stroke-dasharray="1.5 1"/>',
  iso: '<path d="m16 5 10 5.5v11L16 27 6 21.5v-11z" fill="#8cc4f0" stroke="currentColor" stroke-width="1.3"/><path d="m6 10.5 10 5.5 10-5.5M16 16v11" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  pdf: '<path d="M8 4h12l5 5v19H8z" fill="#f3f5f7" stroke="currentColor" stroke-width="1.4"/><path d="M20 4v5h5" fill="none" stroke="currentColor" stroke-width="1.2"/><text x="16.5" y="21" font-size="7" font-family="Helvetica, Arial, sans-serif" font-weight="bold" text-anchor="middle" fill="#c0392b">PDF</text>',
  finish: '<circle cx="16" cy="16" r="11" fill="#2e7d4f" stroke="currentColor" stroke-width="1.2"/><path d="m10.5 16.5 4 4 7-8" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  dimension: '<path d="M6 8v16M26 8v16" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6 19h20" fill="none" stroke="#8cc4f0" stroke-width="1.4"/><path d="m6 19 4-2v4zM26 19l-4-2v4z" fill="#8cc4f0"/><text x="16" y="15" font-size="7" font-family="Helvetica, Arial, sans-serif" text-anchor="middle" fill="currentColor">25</text>',
  note: '<rect x="12" y="5" width="15" height="10" fill="#f3f5f7" stroke="currentColor" stroke-width="1.2"/><path d="M15 9h9M15 12h6" stroke="#3b4652" stroke-width="1.1"/><path d="M12 12 6 25" fill="none" stroke="#8cc4f0" stroke-width="1.4"/><path d="m6 25 0.6-4.4 2.8 1.3z" fill="#8cc4f0"/>',
};

const BODY_LABEL = { visible: 'All visible bodies', bodies: 'Chosen bodies', component: 'A component' };

function html(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return node;
}
function svg(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  return node;
}
const icon = (name) => `<svg viewBox="0 0 32 32" aria-hidden="true">${ICONS[name]}</svg>`;
const round = (value) => Math.round(value * 1000) / 1000;
const fileStem = (name) => String(name || 'Drawing').replace(/\.foundry\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Drawing';

export function createDrawingUI({
  editor, kernel, viewport, ribbon, browserList, workspaceButton,
  resolveFeatures,                    // () => the resolved feature list of the model on screen (what the worker rebuilds)
  context,                            // (state) => drawing-context.js drawingContext
  canEnter = () => true,              // no command is open and the engine is not busy with one
  ready = () => true,                 // the geometry engine is ready
  cameraPose = () => null,            // viewport.viewPose()
  projectName = () => '',
  saveFile,
  changed = () => {},                 // something the app shows changed (a full render)
  statusChanged = changed,            // only the workspace's status words changed (views computing)
  resultLimit = 0,                    // how many view results are kept (0: drawing-compute.js RESULT_LIMIT); lowered by tests
  onModeChange = () => {},
  stopOperation = () => {},
  refuse = () => {},                  // (text) a refused action with no panel open: the canvas notice until the next action
  sayBlocked = () => {},              // (text) a command that cannot start now, with no panel open: the status line until the next action
  fileNotify = () => {},              // (text, failed, doc, flags) document-switching.js fileNotify: an export's outcome, kept per document
  currentDocument = () => null,       // the document shown (an export's failure belongs to the one it was started in)
}) {
  let active = false;
  let sheetId = null;                 // the open sheet
  let session = null;                 // the open command: { kind, sheetId, ops, memo, ... }
  let selected = new Set();           // selected view ids of the open sheet
  let marked = new Set();             // selected dimensions and notes (annotation ids) of the open sheet
  let hover = null;                   // what the Dimension or Note tool would pick under the pointer: { pick, view }
  let noteEditor = null;              // the text field of a note being written: { input, sheetId, id?, annotation? }
  let pointer = null;                 // a press on the sheet: { id, x, y, kind, ... }
  let camera = null;                  // { k, x, y, sheet } screen px per mm and offset
  let message = '';                   // a one-off note for the status line: information only, never a problem
  let panelError = '';                // a problem with the open panel's input, in its own line (cleared by the next change)
  let pausedHash = null;              // Stop: nothing is recomputed until Update or the model changes
  let exporting = null;               // { format, jobs }
  let lastState = editor.state;
  let featuresMemo = { features: null, value: null };
  let tokenMemo = { token: null, hash: '' };
  let refreshQueued = false;
  let shownDocument = null;           // the document (docKey) the workspace last showed
  let switched = false;               // reset() was called: the next document shown is another tab's, not one opened in place
  const highWater = new Map();        // document -> { s, v }: the highest sheet and view numbers handed out (ids are never reused)

  const compute = createDrawingCompute({
    ...(resultLimit ? { limit: resultLimit } : {}),
    // Read-only hook for tests: how many view computations were asked of the drawing worker (placing or dragging dimensions asks none).
    draw: (features, request, options) => { root.dataset.drawCount = String(Number(root.dataset.drawCount ?? 0) + 1); return kernel.drawView(features, request, options); },
    cancel: () => kernel.cancelDrawing(),
    onChange: (kind) => (kind === 'progress' ? queueProgress() : queueRefresh()),
  });

  // ---- Model ------------------------------------------------------------------------------------------------------------------------
  const docKey = (state = editor.state) => `h${state.historyId ?? 0}`;
  const committed = () => drawingsOf(editor.state.metadata);
  // The open command's sheets: its changes applied, in order, to the sheets as they are now (the result is kept while they stay).
  function draft() {
    const now = committed();
    if (!session) return now;
    const memo = session.memo;
    let drawings = now, start = 0;
    if (memo && memo.base === now) { drawings = memo.drawings; start = memo.count; }
    try { for (const op of session.ops.slice(start)) drawings = op(drawings); } catch (error) { session.broken = error instanceof Error ? error.message : String(error); return now; }
    session.memo = { base: now, count: session.ops.length, drawings };
    return drawings;
  }
  // Add a change to the open command (false, with the reason on the status line, when it cannot be made).
  function apply(op) {
    const next = attempt(() => op(draft()));
    if (!next) return false;
    session.ops.push(op);
    session.memo = { base: committed(), count: session.ops.length, drawings: next };
    return true;
  }
  // A new sheet ('s') or view ('v') id: never one this document has handed out before, even if it was deleted or undone.
  function freshId(items, prefix) {
    const marks = highWater.get(docKey()) ?? { s: 0, v: 0 };
    const id = nextId(items, prefix, marks[prefix]);
    marks[prefix] = Number(id.slice(1));
    highWater.set(docKey(), marks);
    return id;
  }
  const shown = () => (session ? draft() : pointer?.drawings ?? committed());
  const sheetOf = (drawings = shown(), id = sheetId) => drawings.sheets.find((sheet) => sheet.id === id) ?? null;
  const modelHash = (state) => {
    const token = geometryToken(state);
    if (tokenMemo.token !== token) tokenMemo = { token, hash: hashText(token) };
    return tokenMemo.hash;
  };
  const features = (state) => {
    const list = geometryFeatures(state);
    if (featuresMemo.features !== list) featuresMemo = { features: list, value: resolveFeatures() };
    return featuresMemo.value;
  };
  // The body ids a view draws (null: none can be drawn) and why not.
  function bodiesOf(sheet, view, ctx) {
    const choice = viewBodies(sheet, view);
    const known = new Set(ctx.bodies.map(({ id }) => id));
    if (choice.mode === 'visible') return ctx.visible;
    if (choice.mode === 'bodies') return choice.ids.filter((id) => known.has(id));
    return ctx.componentBodies(choice.id);
  }
  // Bodies a view was given that are not in the model any more (deleted since), so its note can say they are left out.
  function goneOf(sheet, view, ctx) {
    const choice = viewBodies(sheet, view);
    if (choice.mode !== 'bodies') return [];
    const known = new Set(ctx.bodies.map(({ id }) => id));
    return choice.ids.filter((id) => !known.has(id));
  }
  // Every view of a sheet as a computation: { slot, key, features, request, empty, gone }.
  function jobsOf(sheet, state, ctx) {
    let frames;
    try { frames = sheetFrames(sheet); } catch { return []; }
    const hash = modelHash(state);
    const doc = docKey(state);
    return sheet.views.map((view) => {
      const ids = bodiesOf(sheet, view, ctx);
      const request = viewRequest(frames.get(view.id), ids);
      return { slot: `${doc}/${sheet.id}/${view.id}`, key: `${doc}|${hash}|${JSON.stringify(request)}`, request, empty: !ids.length, gone: goneOf(sheet, view, ctx), get features() { return features(state); } };
    });
  }
  // What each view of a sheet shows now: view id -> { result, state, error, key, empty }.
  function entriesOf(sheet, jobs) {
    const out = new Map();
    for (const [index, view] of sheet.views.entries()) {
      const job = jobs[index];
      if (!job) { out.set(view.id, { result: null, state: 'failed', error: 'The views of this sheet depend on each other in a cycle.' }); continue; }
      if (job.empty) { out.set(view.id, { result: null, state: 'empty', error: '', key: job.key, empty: true, gone: job.gone }); continue; }
      const entry = compute.entry(job.slot, job.key);
      const state = entry.state !== 'current' && pausedHash !== null && (entry.state === 'waiting' || entry.state === 'stale') ? 'stale' : entry.state;
      out.set(view.id, { ...entry, state, key: job.key, gone: job.gone });
    }
    return out;
  }

  // What a view leaves out, said on the sheet under it (and in the status line and export message): bodies without exact geometry
  // (meshes), bodies it was given that are gone, and how many curves were fitted rather than copied exactly. '' when nothing.
  function noteOf(entry, ctx) {
    const names = (ids) => {
      const list = ids.map((id) => ctx.bodies.find((body) => body.id === id)?.name ?? id);
      return list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', ');
    };
    const parts = [];
    if (entry.gone?.length) parts.push(`Not in the model any more: ${names(entry.gone)}`);
    const result = entry.state === 'current' ? entry.result : null;
    if (result?.skipped?.length) parts.push(`Not drawn (mesh bodies have no exact edges): ${names(result.skipped)}`);
    if (result?.missing?.length) parts.push(`Not found in the model: ${names(result.missing)}`);
    if (result?.stats?.approximated) parts.push(`${result.stats.approximated === 1 ? '1 curve' : `${result.stats.approximated} curves`} fitted within 0.0001 mm`);
    return parts.join(' · ');
  }

  // How the model drawn differs from the complete model, said on the sheet (at its top left) and so in every export. Views draw the
  // model as the timeline shows it, as the canvas does (their bodies are picked from it): with the marker rolled back the later steps
  // are not drawn, and steps that failed are not drawn either. Suppressed steps are left out on purpose and need no note.
  function modelNotes(state) {
    const all = state.features ?? [];
    const position = timelinePositionOf(state);
    const notes = [];
    const later = all.length - position;
    if (later > 0) {
      const steps = later === 1 ? 'the step after it is' : `the ${later} steps after it are`;
      notes.push(position === 0 ? 'Drawn with the timeline rolled back to the start: no step is shown.' : `Drawn with the timeline rolled back to ${displayName(all, all[position - 1].id)}: ${steps} not shown.`);
    }
    const failed = (state.featureStates ?? []).flatMap((item, index) => (item?.status === 'error' && all[index] ? [displayName(all, all[index].id)] : []));
    if (failed.length) {
      const list = failed.length > 4 ? `${failed.slice(0, 4).join(', ')} and ${failed.length - 4} more` : failed.join(', ');
      notes.push(`${list} failed and ${failed.length === 1 ? 'is' : 'are'} not shown.`);
    }
    return notes;
  }

  // The note a view carries on the sheet, under it on screen and in every export: what it leaves out, and for a view with nothing to
  // draw, why (the bodies it was given are gone) or that it has no bodies to draw.
  const sheetNoteOf = (entry, ctx) => noteOf(entry, ctx) || (entry.state === 'empty' ? 'No bodies to draw' : '');

  // ---- Commits ----------------------------------------------------------------------------------------------------------------------
  function commit(drawings, note = '') {
    const state = editor.state;
    const next = withDrawings(state.metadata, drawings);
    // The sheets are as they would be (edits that cancel each other out): nothing to change, no failure and no Undo step.
    if (JSON.stringify(next.drawings ?? null) === JSON.stringify(state.metadata?.drawings ?? null)) { message = ''; return true; }
    const busy = Boolean(state.pending || state.draft);
    if (!editor.setMetadata(next)) {
      if (busy) { fail('The drawing could not be changed now; try again when the model has finished updating.'); return false; }
      // Idle and refused: the editor could not take these sheets and says why in its error (set by this call). render.js routes it: the
      // open panel's line, else the canvas notice. An error the editor had before is not taken for this refusal, and a refusal with no
      // error of its own still says it failed: a refusal is never silent.
      const raised = editor.state.error && editor.state.error !== state.error ? editor.state.error : '';
      if (!raised) { fail('The drawing could not be changed; nothing was changed. Try again.'); return false; }
      if (session) { session.editorError = raised; panelError = ''; showPanelLine(); }
      changed();
      return false;
    }
    message = note;
    return true;
  }
  const attempt = (action) => {
    try { return action(); } catch (error) { fail(error instanceof Error ? error.message : String(error)); return null; }
  };
  // A problem: the open panel's own line while a panel is open, else a refusal on the canvas notice. Never the status line.
  function fail(text) {
    message = '';
    if (session) { panelError = text; showPanelLine(); changed(); } else refuse(text);
  }
  // A command that cannot start now: the open panel's line, else the status line until the next action (command-flow-ui.js sayBlocked).
  function block(text) {
    message = '';
    if (session) { panelError = text; showPanelLine(); changed(); } else sayBlocked(text);
  }
  // What the open panel's line says: its own problem, else the editor's error (a sheet edit the editor refused).
  const panelMessage = (state = editor.state) => (active && session ? panelError || (session.editorError && state.error === session.editorError ? state.error : '') : '');
  const showPanelLine = () => showPanelMessage(panelLine, panelMessage());

  // ---- DOM: workspace switcher -----------------------------------------------------------------------------------------------------
  const workspaceMenu = html('div', { id: 'workspace-menu', role: 'menu', 'aria-label': 'Workspace', hidden: true });
  const designItem = html('button', { id: 'workspace-design', type: 'button', role: 'menuitemradio', 'aria-checked': 'true', title: 'The modeling workspace: the model, its timeline and the Solid commands', text: 'Design' });
  const drawingItem = html('button', { id: 'workspace-drawing', type: 'button', role: 'menuitemradio', 'aria-checked': 'false', title: 'Sheets with views of the model, exported as PDF, SVG or DXF', text: 'Drawing' });
  const newItem = html('button', { id: 'drawing-new', type: 'button', role: 'menuitem', title: 'Make a drawing sheet of this design and place its first view', text: 'New Drawing' });
  const openItem = html('button', { id: 'drawing-open', type: 'button', role: 'menuitem', title: 'Open the drawing sheets of this design', text: 'Open Drawing' });
  workspaceMenu.append(designItem, drawingItem, html('hr'), newItem, openItem);
  ribbon.append(workspaceMenu);
  workspaceButton.disabled = false;
  workspaceButton.removeAttribute('disabled');
  workspaceButton.title = 'Switch workspace: Design or Drawing';
  workspaceButton.setAttribute('aria-haspopup', 'menu');
  workspaceButton.setAttribute('aria-expanded', 'false');
  workspaceButton.setAttribute('aria-controls', 'workspace-menu');
  const workspaceLabel = workspaceButton.firstChild;

  // ---- DOM: ribbon ---------------------------------------------------------------------------------------------------------------------
  const tab = html('button', { id: 'drawing-tab', class: 'ribbon-tab', type: 'button', 'aria-pressed': 'true', hidden: true, text: 'DRAWING' });
  ribbon.querySelector('.ribbon-tabs')?.append(tab);
  const nav = html('nav', { id: 'drawing-ribbon', class: 'ribbon-groups', 'aria-label': 'Drawing tools', hidden: true });
  const popups = [];
  const commands = {};
  function group(label, tools, items) {
    const menuId = `drawing-${label.toLowerCase()}-menu`;
    const menu = html('div', { id: menuId, class: 'drawing-menu', role: 'menu', 'aria-label': label === 'Views' ? 'Drawing Views' : label === 'Sheet' ? 'Drawing Sheet' : label === 'Export' ? 'Drawing Export' : label, hidden: true });
    for (const item of items) {
      if (item === '-') { menu.append(html('hr')); continue; }
      const button = html('button', { id: `drawing-${item.id}`, type: 'button', role: 'menuitem', title: item.title, html: `${item.icon ? icon(item.icon) : ''}${item.label}` });
      button.addEventListener('click', () => { closeMenus(); run(item.id); });
      menu.append(button);
      commands[item.id] = { ...item, items: [...(commands[item.id]?.items ?? []), button] };
    }
    const toolRow = html('div', { class: 'ribbon-tools' });
    for (const tool of tools) {
      const button = html('button', { id: `drawing-tool-${tool.id}`, class: 'tool', type: 'button', title: tool.title, 'aria-label': tool.label, html: icon(tool.icon) });
      button.addEventListener('click', () => { closeMenus(); run(tool.id); });
      toolRow.append(button);
      commands[tool.id] = { ...(commands[tool.id] ?? tool), items: [...(commands[tool.id]?.items ?? []), button] };
    }
    const opener = html('button', { id: `${menuId}-button`, class: 'group-label', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId, html: `${label.toUpperCase()} <span aria-hidden="true">▾</span>` });
    opener.addEventListener('click', () => {
      const open = menu.hidden;
      closeMenus();
      menu.hidden = !open;
      opener.setAttribute('aria-expanded', String(open));
      if (open) menu.querySelector('button:not(:disabled)')?.focus();
    });
    menu.addEventListener('keydown', (event) => menuKeys(event, menu, opener));
    popups.push({ button: opener, menu });
    nav.append(html('div', { class: 'ribbon-group' }, toolRow, opener, menu));
  }
  const T = {
    newSheet: { id: 'new-sheet', label: 'New Sheet', icon: 'sheet', title: 'Add a sheet of the same size to this drawing' },
    settings: { id: 'sheet-settings', label: 'Sheet Settings', icon: 'settings', title: 'Size, orientation, projection angle and title block fields of this sheet' },
    rename: { id: 'rename-sheet', label: 'Rename Sheet', title: 'Give this sheet another name' },
    duplicate: { id: 'duplicate-sheet', label: 'Duplicate Sheet', title: 'Copy this sheet with its views' },
    remove: { id: 'delete-sheet', label: 'Delete Sheet', title: 'Delete this sheet and its views (Undo brings it back)' },
    base: { id: 'base-view', label: 'Base View', icon: 'base', title: 'Place a view of the model: front, back, top, bottom, left, right, isometric or the current model orientation' },
    projected: { id: 'projected-view', label: 'Projected View', icon: 'projected', title: 'Drag or click out from a view to place views projected from it; diagonal positions give isometric views' },
    iso: { id: 'iso-view', label: 'Isometric View', icon: 'iso', title: 'Place an isometric base view' },
    edit: { id: 'edit-view', label: 'Edit View', title: 'Change the selected view: orientation, scale, bodies, hidden lines, tangent edges, centre marks (double-click a view)' },
    removeView: { id: 'delete-view', label: 'Delete View', title: 'Delete the selected views and the views projected from them (Delete)' },
    update: { id: 'update-views', label: 'Update Views', title: 'Compute every view of this sheet that is out of date, and retry views that failed' },
    stop: { id: 'stop-views', label: 'Stop Updating', title: 'Stop computing views; they stay marked out of date' },
    pdf: { id: 'export-pdf', label: 'Export PDF (All Sheets)', icon: 'pdf', title: 'Every sheet as one PDF page each, at its paper size' },
    svgExport: { id: 'export-svg', label: 'Export SVG (Open Sheet)', title: 'The open sheet only, as an SVG file in millimetres (an SVG file holds one sheet; Export PDF writes every sheet)' },
    dxf: { id: 'export-dxf', label: 'Export DXF (Open Sheet)', title: 'The open sheet only, as a DXF file in millimetres, with layers for visible, hidden, centre and title block (a DXF file holds one sheet; Export PDF writes every sheet)' },
    print: { id: 'print', label: 'Print', title: 'Print every sheet through its PDF' },
    finish: { id: 'finish', label: 'Finish Drawing', icon: 'finish', title: 'Return to the model (Design workspace)' },
    dimension: { id: 'dimension', label: 'Dimension', icon: 'dimension', title: 'Dimension a view: pick an edge, a circle, an arc or a point (or two), then click where the dimension goes; measured on the exact model' },
    note: { id: 'note', label: 'Note', icon: 'note', title: 'A note: click a line or a point for its leader arrow (or the paper for none), then where the text goes' },
    editNote: { id: 'edit-note', label: 'Edit Note', title: 'Change the text of the selected note (double-click it, or Enter)' },
    switchRadial: { id: 'switch-radial', label: 'Diameter / Radius', title: 'Show the selected diameter as a radius, or the selected radius as a diameter (Ø or R is chosen by the rule when the dimension is placed; this overrides it and is saved with it)' },
    reattach: { id: 'reattach', label: 'Re-attach Dimension', title: 'Pick the geometry of the selected dimension again (one whose geometry is gone from the model)' },
    removeAnnotation: { id: 'delete-annotation', label: 'Delete Dimension or Note', title: 'Delete the selected dimensions and notes (Delete)' },
  };
  group('Sheet', [T.newSheet, T.settings], [T.newSheet, T.settings, T.rename, T.duplicate, T.remove, '-', T.finish]);
  group('Views', [T.base, T.projected], [T.base, T.projected, T.iso, '-', T.edit, T.removeView, '-', T.update, T.stop]);
  group('Annotate', [T.dimension, T.note], [T.dimension, T.note, '-', T.editNote, T.switchRadial, T.reattach, T.removeAnnotation]);
  group('Export', [T.pdf], [T.pdf, T.svgExport, T.dxf, '-', T.print]);
  group('Finish', [T.finish], [T.finish]);
  ribbon.querySelector('.ribbon-body')?.append(nav);
  // The modeling ribbon is hidden (by its attribute, so the palette does not list its commands) while the workspace is shown.
  const solidRibbon = ribbon.querySelector('#solid-ribbon');
  const showSolid = () => { if (solidRibbon) solidRibbon.hidden = active; };

  function menuKeys(event, menu, opener) {
    const items = [...menu.querySelectorAll('button:not(:disabled)')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenus(); opener.focus(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  }
  function closeMenus() {
    for (const { button, menu } of popups) { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); }
    workspaceMenu.hidden = true;
    workspaceButton.setAttribute('aria-expanded', 'false');
  }
  workspaceButton.addEventListener('click', () => {
    const open = workspaceMenu.hidden;
    closeMenus();
    if (!open) return;
    refreshCommands();
    const box = workspaceButton.getBoundingClientRect();
    workspaceMenu.style.left = `${Math.round(box.left)}px`;
    workspaceMenu.style.top = `${Math.round(box.bottom + 2)}px`;
    workspaceMenu.hidden = false;
    workspaceButton.setAttribute('aria-expanded', 'true');
    workspaceMenu.querySelector('button:not(:disabled)')?.focus();
  });
  workspaceMenu.addEventListener('keydown', (event) => menuKeys(event, workspaceMenu, workspaceButton));
  document.addEventListener('pointerdown', (event) => {
    if (!workspaceMenu.hidden && !workspaceMenu.contains(event.target) && !workspaceButton.contains(event.target)) closeMenus();
    for (const { button, menu } of popups) if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); }
  }, true);
  // A press on a command that cannot run now says why, as the modeling ribbon's do (a disabled button gets the press, never a click).
  for (const holder of [nav, workspaceMenu]) holder.addEventListener('pointerdown', (event) => {
    const button = event.button === 0 && event.target instanceof Element ? event.target.closest('button') : null;
    if (button?.disabled && button.dataset.reason) block(button.dataset.reason);
  });
  designItem.addEventListener('click', () => { closeMenus(); leave(); });
  drawingItem.addEventListener('click', () => { closeMenus(); run('open'); });
  newItem.addEventListener('click', () => { closeMenus(); run('new'); });
  openItem.addEventListener('click', () => { closeMenus(); run('open'); });

  // ---- DOM: the sheet ------------------------------------------------------------------------------------------------------------------
  const root = html('section', { id: 'drawing-workspace', 'aria-label': 'Drawing sheet', hidden: true, tabindex: '-1' });
  const canvas = svg('svg', { id: 'drawing-canvas', role: 'img', 'aria-label': 'Drawing sheet' });
  const cameraGroup = svg('g', { class: 'dw-camera' });
  const flip = svg('g', { class: 'dw-flip' });
  const paper = svg('rect', { class: 'dw-paper', x: 0, y: 0, width: 1, height: 1 });
  const frameGroup = svg('g', { class: 'dw-frame-lines' });
  const viewsGroup = svg('g', { class: 'dw-views' });
  const annotationsGroup = svg('g', { class: 'dw-annotations' });
  // The sheet's "Dimensions in millimetres" line: placed clear of the views, notes and dimensions, as the plot places it.
  const unitsGroup = svg('g', { class: 'dw-units-line' });
  const toolGroup = svg('g', { class: 'dw-tool' });
  const ghost = svg('rect', { class: 'dw-ghost', visibility: 'hidden' });
  flip.append(paper, frameGroup, viewsGroup, annotationsGroup, unitsGroup, toolGroup, ghost);
  cameraGroup.append(flip);
  canvas.append(cameraGroup);
  const empty = html('div', { class: 'drawing-empty', hidden: true });
  const panel = html('section', { id: 'drawing-panel', role: 'group', 'aria-label': 'Drawing command', hidden: true });
  const panelLine = html('p', { id: 'drawing-error', class: 'panel-error', role: 'alert', hidden: true });
  const fitButton = html('button', { id: 'drawing-fit', type: 'button', class: 'drawing-fit', title: 'Fit the sheet to the window (F)', 'aria-label': 'Fit sheet', text: 'Fit' });
  fitButton.addEventListener('click', () => fit());
  root.append(canvas, empty, panel, fitButton);
  viewport.append(root);

  // Browser rows: the sheets of the design.
  const tree = html('li', { id: 'browser-drawings', hidden: true });
  browserList.append(tree);
  let folded = false;
  let treeSignature = '';

  // ---- Camera ------------------------------------------------------------------------------------------------------------------------
  function fit() {
    const sheet = sheetOf();
    if (!sheet) return;
    const [w, h] = paperSize(sheet);
    const box = canvas.getBoundingClientRect();
    const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min((box.width - 40) / w, (box.height - 40) / h) || 1));
    camera = { k, x: (box.width - k * w) / 2, y: (box.height - k * h) / 2, sheet: sheet.id, fitted: true };
    placeCamera();
  }
  function placeCamera() {
    if (!camera) return;
    cameraGroup.setAttribute('transform', `translate(${round(camera.x)} ${round(camera.y)}) scale(${camera.k})`);
    canvas.style.setProperty('--k', String(camera.k));
  }
  // Screen point (client px) -> sheet mm (y up).
  function sheetPoint(event) {
    const sheet = sheetOf();
    const box = canvas.getBoundingClientRect();
    const h = sheet ? paperSize(sheet)[1] : 0;
    return [(event.clientX - box.left - camera.x) / camera.k, h - (event.clientY - box.top - camera.y) / camera.k];
  }
  canvas.addEventListener('wheel', (event) => {
    if (!camera) return;
    event.preventDefault();
    const box = canvas.getBoundingClientRect();
    const px = event.clientX - box.left, py = event.clientY - box.top;
    const factor = Math.exp(-Math.max(-300, Math.min(300, event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY)) * 0.0015);
    const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.k * factor));
    camera = { ...camera, k, x: px - (px - camera.x) * (k / camera.k), y: py - (py - camera.y) * (k / camera.k), fitted: false };
    placeCamera();
  }, { passive: false });
  // A sheet that was fitted stays fitted when the window (or the Browser) changes size; one the user zoomed keeps its view.
  new ResizeObserver(() => { if (active && camera?.fitted) fit(); }).observe(root);

  // ---- Pointer -----------------------------------------------------------------------------------------------------------------------
  const viewAt = (event) => event.target.closest?.('[data-view]')?.dataset.view ?? null;
  const annotationAt = (event) => event.target.closest?.('[data-annotation]')?.dataset.annotation ?? null;
  let lastPress = null; // the view under the last press: a double-click's own target is the canvas (pointer capture)
  let lastAnnotation = null; // the dimension or note under the last press
  canvas.addEventListener('pointerdown', (event) => {
    if (!camera || !sheetOf()) return;
    // A press while a note's text is being typed keeps that note (as Enter does) and does nothing else: in the Note tool it does not
    // also start another note where it was pressed (a drag still pans). The next click is the tool's.
    const closingNote = Boolean(noteEditor);
    if (closingNote) finishNoteEditor(true);
    root.focus({ preventScroll: true });
    message = '';
    const at = sheetPoint(event);
    const hit = viewAt(event);
    const note = session ? null : annotationAt(event);
    lastPress = hit;
    lastAnnotation = note;
    canvas.setPointerCapture(event.pointerId);
    if (event.button === 1 || event.button === 2 || (event.button === 0 && !hit && !note && !session)) {
      event.preventDefault();
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'pan', camera: { ...camera }, clear: event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey };
      return;
    }
    if (event.button !== 0) return;
    // The Dimension and Note tools: a click picks or places, a drag pans.
    if (session?.tool) { pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'tool', at, camera: { ...camera }, ...(closingNote ? { consumed: true } : {}) }; return; }
    if (session?.kind === 'projected') {
      if (!session.parent) {
        if (hit) { session.parent = hit; selected = new Set([hit]); renderPanel(); redraw(); changed(); }
        return;
      }
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'project', at };
      return;
    }
    if (session?.kind === 'base') { pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'place', at }; return; }
    if (session) return;
    // A dimension or note: select it (Ctrl/Shift adds) and drag it.
    if (note) {
      if (event.ctrlKey || event.shiftKey || event.metaKey) {
        if (marked.has(note)) marked.delete(note); else marked.add(note);
        marked = new Set(marked);
      } else if (!marked.has(note)) marked = new Set([note]);
      selected = new Set();
      const annotation = annotationsOf(sheetOf()).find((item) => item.id === note);
      if (annotation) pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'annotation', annotation: note, at, start: [...annotation.at], moved: false };
      redraw();
      changed();
      return;
    }
    if (!hit) return;
    marked = new Set();
    if (event.ctrlKey || event.shiftKey || event.metaKey) {
      if (selected.has(hit)) selected.delete(hit); else selected.add(hit);
      selected = new Set(selected);
    } else if (!selected.has(hit)) selected = new Set([hit]);
    const view = sheetOf().views.find((item) => item.id === hit);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, kind: 'move', view: hit, at, start: [...view.at], moved: false };
    redraw();
    changed();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointer || event.pointerId !== pointer.id) {
      if (session?.kind === 'projected' && session.parent && camera) showGhost(sheetPoint(event));
      if (session?.tool && camera) queueHover(sheetPoint(event));
      return;
    }
    const far = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > DRAG_PX;
    if (pointer.kind === 'pan') {
      if (!far && !pointer.moved) return;
      pointer.moved = true;
      camera = { ...pointer.camera, x: pointer.camera.x + event.clientX - pointer.x, y: pointer.camera.y + event.clientY - pointer.y, fitted: false };
      placeCamera();
    } else if (pointer.kind === 'move') {
      if (!far && !pointer.moved) return;
      pointer.moved = true;
      const at = sheetPoint(event);
      pointer.target = [pointer.start[0] + at[0] - pointer.at[0], pointer.start[1] + at[1] - pointer.at[1]];
      try { pointer.drawings = moveView(committed(), sheetId, pointer.view, pointer.target); } catch { /* the view went away */ }
      redraw();
    } else if (pointer.kind === 'annotation') {
      if (!far && !pointer.moved) return;
      pointer.moved = true;
      const at = sheetPoint(event);
      pointer.target = [pointer.start[0] + at[0] - pointer.at[0], pointer.start[1] + at[1] - pointer.at[1]];
      try { pointer.drawings = updateAnnotation(committed(), sheetId, pointer.annotation, { at: pointer.target, ...sectorPatch(pointer.annotation, { at: pointer.target }) }); } catch { /* it went away */ }
      redraw();
    } else if (pointer.kind === 'tool') {
      if (!far && !pointer.moved) { queueHover(sheetPoint(event)); return; }
      pointer.moved = true;
      camera = { ...pointer.camera, x: pointer.camera.x + event.clientX - pointer.x, y: pointer.camera.y + event.clientY - pointer.y, fitted: false };
      placeCamera();
    } else if (pointer.kind === 'project' || pointer.kind === 'place') {
      if (pointer.kind === 'project') showGhost(sheetPoint(event));
    }
  });
  const endPointer = (event, cancelled = false) => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const done = pointer;
    pointer = null;
    if (cancelled) { redraw(); return; }
    if (done.kind === 'pan') { if (!done.moved && done.clear && (selected.size || marked.size)) { selected = new Set(); marked = new Set(); redraw(); changed(); } return; }
    if (done.kind === 'annotation') {
      // The drag is applied to the sheets as they are now, as one Undo step; its references are brought up to date with where they
      // are found now (as a round's edges are when it is edited).
      if (done.moved && done.target) {
        const refs = refreshedRefs(done.annotation);
        const moved = attempt(() => updateAnnotation(committed(), sheetId, done.annotation, { at: done.target, ...(refs ? { refs } : {}), ...sectorPatch(done.annotation, { at: done.target, ...(refs ? { refs } : {}) }) }));
        if (moved) commit(moved);
      }
      redraw();
      changed();
      return;
    }
    if (done.kind === 'tool') { if (!done.moved && !done.consumed && session?.tool) toolClick(sheetPoint(event)); return; }
    if (done.kind === 'move') {
      // The move is applied to the sheets as they are now.
      const moved = done.moved && done.target ? attempt(() => moveView(committed(), sheetId, done.view, done.target)) : null;
      if (moved) commit(moved);
      redraw();
      changed();
      return;
    }
    const at = sheetPoint(event);
    if (done.kind === 'place' && session?.kind === 'base') {
      const { sheetId: sheet, viewId: view } = session;
      if (apply((drawings) => moveView(drawings, sheet, view, at))) session.placed = true;
      refresh();
      return;
    }
    if (done.kind === 'project' && session?.kind === 'projected') placeProjected(at);
  };
  canvas.addEventListener('pointerup', (event) => endPointer(event));
  canvas.addEventListener('pointercancel', (event) => endPointer(event, true));
  canvas.addEventListener('lostpointercapture', (event) => { if (pointer?.id === event.pointerId) endPointer(event, pointer.kind !== 'project'); });
  canvas.addEventListener('dblclick', (event) => {
    const note = annotationAt(event) ?? lastAnnotation;
    if (note && !session) {
      if (annotationsOf(sheetOf()).find((item) => item.id === note)?.kind === 'note') { marked = new Set([note]); editNote(note); }
      return;
    }
    const hit = viewAt(event) ?? lastPress;
    if (!hit || session) return;
    selected = new Set([hit]);
    startEdit(hit);
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  function showGhost(at) {
    const sheet = sheetOf(), parent = sheet?.views.find((view) => view.id === session?.parent);
    if (!parent) { ghost.setAttribute('visibility', 'hidden'); return; }
    const step = stepToward(parent.at, at);
    if (!step) { ghost.setAttribute('visibility', 'hidden'); return; }
    const place = constrainedAt(sheet, { kind: 'projected', parent: parent.id, step, at }, at);
    const box = boxes.get(parent.id) ?? { min: [parent.at[0] - PLACEHOLDER[0] / 2, parent.at[1] - PLACEHOLDER[1] / 2], max: [parent.at[0] + PLACEHOLDER[0] / 2, parent.at[1] + PLACEHOLDER[1] / 2] };
    const w = Math.max(8, box.max[0] - box.min[0]), h = Math.max(8, box.max[1] - box.min[1]);
    // An orthographic view next to the parent shares its height (to the side) or width (above, below); its other size is a guess.
    const size = step[0] && step[1] ? [w * 0.9, h * 0.9] : step[0] ? [h * 0.8, h] : [w, w * 0.8];
    ghost.setAttribute('x', place[0] - size[0] / 2);
    ghost.setAttribute('y', place[1] - size[1] / 2);
    ghost.setAttribute('width', size[0]);
    ghost.setAttribute('height', size[1]);
    ghost.setAttribute('visibility', 'visible');
  }
  function placeProjected(at) {
    const sheet = sheetOf();
    const parent = sheet?.views.find((view) => view.id === session.parent);
    if (!parent) return;
    // A click on the parent itself places nothing.
    const box = boxes.get(parent.id);
    if (box && at[0] >= box.min[0] && at[0] <= box.max[0] && at[1] >= box.min[1] && at[1] <= box.max[1]) return;
    const step = stepToward(parent.at, at);
    if (!step) return;
    const id = freshId(sheet.views, 'v'), target = session.sheetId, from = parent.id;
    if (!apply((drawings) => addView(drawings, target, { kind: 'projected', parent: from, step, at }, { id }).drawings)) return;
    session.made.push(id);
    refresh();
  }

  // ---- Dimensions and notes ------------------------------------------------------------------------------------------------------------
  // Each is measured on its view's result (drawing-measure.js: by name, then the fallback), laid out as the plot lays it out
  // (drawing-dimensions.js) and drawn as one group: re-made only when what it shows changed, so a sheet of many dimensions stays smooth,
  // and nothing here ever asks for a view to be computed.
  const annotationsDrawn = new Map();  // annotation id -> { signature, group }
  const resolveMemo = new WeakMap();   // result -> refs -> resolutions: a model edit resolves each view's references once
  const lastValues = new Map();        // '<document>/<sheet>' -> Map(annotation id -> { kind, value, trueLength, projected } it measured while found)
  let lastMeasured = new Map();        // annotation id -> measureSheet entry, for the sheet on screen
  const memoryOf = (sheet) => {
    const key = `${docKey()}/${sheet.id}`;
    if (!lastValues.has(key)) lastValues.set(key, new Map());
    return lastValues.get(key);
  };
  const pathOf = (curves) => { try { return curves.map((curve) => svgPath(curve)).join(''); } catch { return ''; } };
  const polygonsOf = (list) => list.filter((points) => points.every((p) => p.every(Number.isFinite))).map((points) => `M${points.map((p) => `${round(p[0])} ${round(p[1])}`).join('L')}Z`).join('');
  function annotationGroup(item, graphics, faded) {
    const { annotation } = item;
    const g = svg('g', { class: 'dw-annotation', 'data-annotation': annotation.id, 'data-kind': annotation.kind, 'data-state': item.state, 'data-text': item.text });
    g.classList.toggle('dw-lost', item.state === 'lost');
    g.classList.toggle('dw-faded', faded);
    g.classList.toggle('dw-marked', marked.has(annotation.id));
    if (!graphics) return g;
    const lines = pathOf(graphics.strokes.map((stroke) => stroke.curve));
    g.append(svg('path', { class: 'dw-ann-hit-box', d: polygonsOf(graphics.hit.boxes) }), svg('path', { class: 'dw-ann-hit', d: lines }));
    g.append(svg('path', { class: 'dw-dim', d: lines }), svg('path', { class: 'dw-dim-fill', d: polygonsOf(graphics.fills.map((fill) => fill.points)) }));
    for (const text of graphics.texts) {
      const r = (text.angle ?? 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
      const node = svg('text', { class: 'dw-dim-text', 'font-size': text.size, transform: `matrix(${round(c)} ${round(sn)} ${round(sn)} ${round(-c)} ${round(text.at[0])} ${round(text.at[1])})` });
      node.textContent = text.text;
      g.append(node);
    }
    // Its tooltip: why it is lost and where the value struck through comes from, or that a value is a projected size.
    const tip = item.state === 'lost'
      ? `Lost: its geometry is gone (${item.reason}). ${item.valueFrom === 'session' ? 'The value struck through is the last one it measured in this session (not saved: after reopening, the value of its saved geometry is shown).' : item.valueFrom === 'stored' ? 'The value struck through is that of its saved geometry.' : ''} Select it, then Re-attach Dimension or Delete.`.replace(/\s+/g, ' ')
      : item.projected ? `PROJ: measured in this view's plane, a projected size, not the model's true size. Dimension it in a view where it lies in the view's plane for its true size.` : '';
    if (tip) { const title = svg('title'); title.textContent = tip; g.append(title); }
    return g;
  }
  function drawAnnotations(sheet, entries) {
    const memory = memoryOf(sheet);
    const measured = measureSheet(sheet, entries, { last: memory, memo: resolveMemo });
    lastMeasured = measured;
    const style = styleOf(sheet);
    const keep = new Set(), order = [];
    const laid = { strokes: [], fills: [], texts: [] };
    for (const item of measured.values()) {
      const id = item.annotation.id;
      // The number it measured, formatted when it is drawn (so a lost dimension follows a later change of precision or units).
      if (item.state === 'ok' && item.annotation.kind !== 'note') memory.set(id, { kind: item.annotation.kind, value: item.value, trueLength: item.trueLength, projected: item.projected });
      // Faded while its view is not current (a view that draws no bodies is current: its annotations are lost, not out of date).
      const faded = !['current', 'empty'].includes(entries.get(item.view)?.state);
      const view = sheet.views.find((other) => other.id === item.view);
      const graphics = item.state === 'waiting' || !view ? null : graphicsOf(item, style, view);
      if (graphics) { laid.strokes.push(...graphics.strokes); laid.fills.push(...graphics.fills); laid.texts.push(...graphics.texts); }
      const signature = JSON.stringify([graphics, item.state, item.reason ?? '', item.text, faded, marked.has(id)]);
      let drawnItem = annotationsDrawn.get(id);
      if (!drawnItem || drawnItem.signature !== signature) {
        const group = annotationGroup(item, graphics, faded);
        drawnItem?.group.remove();
        drawnItem = { signature, group };
        annotationsDrawn.set(id, drawnItem);
      }
      keep.add(id);
      order.push(drawnItem.group);
    }
    for (const [id, item] of annotationsDrawn) if (!keep.has(id)) { item.group.remove(); annotationsDrawn.delete(id); }
    order.forEach((node, index) => { if (annotationsGroup.children[index] !== node) annotationsGroup.insertBefore(node, annotationsGroup.children[index] ?? null); });
    canvas.dataset.annotations = JSON.stringify([...measured.values()].map((item) => ({ id: item.annotation.id, kind: item.annotation.kind, view: item.view, state: item.state, text: item.text, ...(item.reason ? { reason: item.reason } : {}), ...(item.valueFrom ? { valueFrom: item.valueFrom } : {}), ...(item.projected ? { projected: true } : {}) })));
    return laid;
  }
  // The units line, where the plot puts it: clear of the views' line work, the views' and the sheet's notes and the dimensions.
  let unitsSignature = '';
  function drawUnits(sheet, entries, laid, ctx) {
    const viewBoxes = [], texts = [];
    for (const view of sheet.views) {
      const entry = entries.get(view.id);
      const box = entry?.result ? viewBox(sheet, view, entry.result) : null;
      if (box) viewBoxes.push(box);
      texts.push(...viewNoteTexts(sheet, view, box, entry ? sheetNoteOf(entry, ctx) : ''));
    }
    texts.push(...sheetNoteTexts(sheet, modelNotes(editor.state)));
    const units = unitsText(sheet, unitsOccupied({ views: viewBoxes, strokes: laid.strokes, fills: laid.fills, texts: [...texts, ...laid.texts] }));
    const signature = JSON.stringify(units);
    if (signature === unitsSignature) return;
    unitsSignature = signature;
    if (!units) { unitsGroup.replaceChildren(); delete canvas.dataset.units; return; }
    const node = svg('text', { class: 'dw-text dw-units', transform: `matrix(1 0 0 -1 ${round(units.at[0])} ${round(units.at[1])})`, 'font-size': units.size });
    node.textContent = units.text;
    unitsGroup.replaceChildren(node);
    // Read-only hook for tests: where the units line is (sheet mm) and what it says.
    canvas.dataset.units = JSON.stringify({ at: units.at.map(round), text: units.text });
  }
  // A dragged angle stores the sector its label is in now (drawing-measure.js angleSector): { sector } or nothing. Where the drag
  // also brings its references up to date, a sector kept for a label on the vertex is turned with any edge stored the other way round.
  function sectorPatch(id, patch) {
    const sheet = sheetOf(committed());
    const annotation = annotationById(id, sheet);
    const sector = annotation ? angleSector(sheet, { ...annotation, ...patch }, patch.refs ? annotation.refs : null) : null;
    return sector ? { sector } : {};
  }
  // An annotation's references brought up to date with what they resolve to now (null when nothing changed or one is lost).
  function refreshedRefs(id) {
    const item = lastMeasured.get(id);
    if (!item || item.state !== 'ok' || !item.found?.every((found) => found.geometry)) return null;
    const refs = item.annotation.refs.map((ref, index) => refreshedRef(ref, item.found[index]));
    return JSON.stringify(refs) === JSON.stringify(item.annotation.refs) ? null : refs;
  }
  const annotationById = (id, sheet = sheetOf()) => annotationsOf(sheet).find((item) => item.id === id) ?? null;
  function freshAnnotationId(sheet) {
    const marks = highWater.get(docKey()) ?? { s: 0, v: 0 };
    const slot = `a:${sheet.id}`;
    const id = nextId(annotationsOf(sheet), 'a', marks[slot] ?? 0);
    marks[slot] = Number(id.slice(1));
    highWater.set(docKey(), marks);
    return id;
  }

  // ---- The Dimension and Note tools ------------------------------------------------------------------------------------------------
  // A tool stays open: every dimension or note placed is its own Undo step (as Fusion's Dimension command); Esc drops the picks made so
  // far, then closes the tool, as Close does.
  let hoverFrame = 0, hoverAt = null;
  function queueHover(at) {
    hoverAt = at;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => { hoverFrame = 0; if (session?.tool && hoverAt) { session.pointerAt = hoverAt; hover = targetAt(hoverAt); drawTool(); } });
  }
  // What the tool would pick at a sheet point: { pick, view, result, frame } in the topmost view there, or null.
  function targetAt(at) {
    const sheet = sheetOf();
    if (!sheet || !camera) return null;
    let frames;
    try { frames = sheetFrames(sheet); } catch { return null; }
    const reach = { pointReach: 7 / camera.k, curveReach: 5 / camera.k };
    for (const view of [...sheet.views].reverse()) {
      const box = boxes.get(view.id), entry = lastEntries.get(view.id);
      if (!box || !entry?.result || at[0] < box.min[0] - 3 || at[0] > box.max[0] + 3 || at[1] < box.min[1] - 3 || at[1] > box.max[1] + 3) continue;
      const frame = frames.get(view.id);
      const pick = pickAt(sheet, view, entry.result, frame, at, reach);
      if (pick) return { pick, view, result: entry.result, frame };
    }
    return null;
  }
  const viewPlace = (sheet, view, result) => { const k = baseScale(sheet, view); return multiply(translation(view.at[0] - k * result.anchor[0], view.at[1] - k * result.anchor[1]), scaling(k)); };
  // The picks, what is under the pointer and the dimension that would be placed, drawn over the sheet.
  function drawTool() {
    const sheet = sheetOf();
    if (!session?.tool || !sheet || !camera) { toolGroup.replaceChildren(); return; }
    const parts = [];
    const mark = (pick, cls) => {
      const view = sheet.views.find((item) => item.id === pick.view), entry = lastEntries.get(pick.view);
      if (!view || !entry?.result) return;
      const m = viewPlace(sheet, view, entry.result);
      if (pick.kind === 'curve') parts.push(svg('path', { class: cls, d: pathOf([transformCurve(pick.g, m)]) }));
      else {
        const p = transformCurve({ kind: 'point', p: pick.at }, m).p;
        parts.push(svg('circle', { class: `${cls} dw-pick-point`, cx: round(p[0]), cy: round(p[1]), r: round(4 / camera.k) }));
      }
    };
    for (const pick of session.picks ?? []) mark(pick, 'dw-picked');
    if (session.target) mark(session.target, 'dw-picked');
    if (hover) mark(hover.pick, 'dw-hover');
    // The dimension the next click would place, following the pointer.
    if (session.kind === 'dimension' && session.picks.length && session.pointerAt) {
      const made = candidateAt(session.pointerAt);
      if (made?.annotation) {
        const trial = { ...sheet, annotations: [{ ...made.annotation, id: 'a0' }] };
        const [item] = measureSheet(trial, lastEntries).values();
        const view = sheet.views.find((other) => other.id === item?.view);
        if (item && view && item.state === 'ok') {
          const graphics = annotationGraphics(item, styleOf(sheet), view);
          parts.push(svg('path', { class: 'dw-preview', d: pathOf(graphics.strokes.map((stroke) => stroke.curve)) }));
          parts.push(svg('path', { class: 'dw-preview-fill', d: polygonsOf(graphics.fills.map((fill) => fill.points)) }));
          for (const text of graphics.texts) {
            const r = (text.angle ?? 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
            const node = svg('text', { class: 'dw-preview-text', 'font-size': text.size, transform: `matrix(${round(c)} ${round(sn)} ${round(sn)} ${round(-c)} ${round(text.at[0])} ${round(text.at[1])})` });
            node.textContent = text.text;
            parts.push(node);
          }
          canvas.dataset.preview = item.text;
        }
      }
    } else delete canvas.dataset.preview;
    toolGroup.replaceChildren(...parts);
    canvas.dataset.hover = hover ? `${hover.pick.kind}:${hover.pick.source.b}/${hover.pick.source.e ?? `f${hover.pick.source.f}`}${hover.pick.p ? `/${hover.pick.p}` : ''}` : '';
  }
  // The dimension the picks make with its label at `at`, or null.
  function candidateAt(at) {
    const sheet = sheetOf();
    const view = sheet?.views.find((item) => item.id === session?.view);
    const entry = view ? lastEntries.get(view.id) : null;
    if (!view || !entry?.result) return null;
    let frames;
    try { frames = sheetFrames(sheet); } catch { return null; }
    return dimensionFor(sheet, view, entry.result, frames.get(view.id), session.picks, at);
  }
  const samePick = (a, b) => a.source.b === b.source.b && a.source.e === b.source.e && a.source.f === b.source.f && a.p === b.p;
  function toolClick(at) {
    const sheet = sheetOf();
    if (!sheet || !session?.tool) return;
    panelError = '';
    const target = targetAt(at);
    if (session.kind === 'dimension') {
      const picks = session.picks;
      if (target && picks.length < 2 && (!picks.length || (target.view.id === picks[0].view && !picks.some((pick) => samePick(pick, target.pick))))) {
        // With one pick, another line or point is the second pick when the two can be measured together; else the click places.
        const trial = picks.length ? dimensionFor(sheet, target.view, target.result, target.frame, [...picks, target.pick], at) : null;
        if (!trial?.error) {
          picks.push(target.pick);
          session.view = target.view.id;
          hover = null;
          renderPanel();
          drawTool();
          changed();
          return;
        }
        if (candidateAt(at)?.need) { fail(trial.error); return; }
      }
      if (!picks.length) return;
      const made = candidateAt(at);
      if (!made || made.need) { block(made?.need ?? 'Pick again: that view has no lines yet.'); return; }
      if (made.error) { fail(made.error); return; }
      placeDimension(sheet, made.annotation);
      return;
    }
    // Note: first its leader's target (a line or a point), then where its text goes.
    if (!session.target && target) {
      const k = baseScale(sheet, target.view);
      const q = [target.result.anchor[0] + (at[0] - target.view.at[0]) / k, target.result.anchor[1] + (at[1] - target.view.at[1]) / k];
      const leader = leaderFor(target.result, target.frame, target.pick, q);
      if (leader) { session.target = target.pick; session.leader = leader; session.view = target.view.id; hover = null; renderPanel(); drawTool(); changed(); return; }
    }
    const viewId = session.view ?? viewNear(sheet, at);
    const view = sheet.views.find((item) => item.id === viewId);
    if (!view) { fail('Place a view first: a note belongs to a view.'); return; }
    openNoteEditor({ sheetId: sheet.id, view: view.id, at: [round(at[0] - view.at[0]), round(at[1] - view.at[1])], text: '', leader: session.leader ?? null });
  }
  // The view under a sheet point, else the nearest one.
  function viewNear(sheet, at) {
    let best = null, distance = Infinity;
    for (const view of sheet.views) {
      const box = boxes.get(view.id) ?? { min: view.at, max: view.at };
      const d = Math.hypot(Math.max(box.min[0] - at[0], 0, at[0] - box.max[0]), Math.max(box.min[1] - at[1], 0, at[1] - box.max[1]));
      if (d < distance) { distance = d; best = view.id; }
    }
    return best;
  }
  function placeDimension(sheet, annotation) {
    const at = annotation.at.map((value) => round(value));
    if (session.reattach) {
      const { kind, refs, orient, view, sector } = annotation;
      const next = attempt(() => updateAnnotation(committed(), sheet.id, session.reattach, { kind, refs, view, at, ...(orient ? { orient } : {}), ...(sector ? { sector } : {}) }));
      if (!next) return;
      const id = session.reattach;
      if (!commit(next)) return;
      marked = new Set([id]);
      endTool();
      return;
    }
    const id = freshAnnotationId(sheet);
    const next = attempt(() => addAnnotation(committed(), sheet.id, { ...annotation, at }, { id }).drawings);
    if (!next || !commit(next)) return;
    marked = new Set([id]);
    session.picks = [];
    session.view = null;
    hover = null;
    renderPanel();
    refresh();
  }
  function startTool(kind, reattach = null) {
    const sheet = sheetOf(committed());
    if (!sheet) return;
    selected = new Set();
    if (!reattach) marked = new Set();
    startSession({ kind, sheetId: sheet.id, tool: true, picks: [], target: null, leader: null, view: null, ...(reattach ? { reattach } : {}) });
  }
  function endTool() {
    session = null;
    hover = null;
    panelError = '';
    panel.hidden = true;
    toolGroup.replaceChildren();
    refresh();
    root.focus({ preventScroll: true });
  }
  // Picks made so far are dropped (Esc in a tool with picks).
  function dropPicks() {
    session.picks = [];
    session.target = null;
    session.leader = null;
    session.view = null;
    panelError = '';
    renderPanel();
    drawTool();
  }
  const toolBusy = () => Boolean(session?.tool && (session.picks.length || session.target));
  function toolPrompt() {
    if (!session?.tool) return '';
    if (session.kind === 'note') return session.target ? 'Click where the text goes' : 'Click a line or a point for the leader arrow, or the paper for a note without one';
    const picks = session.picks;
    if (!picks.length) return session.reattach ? 'Pick the geometry this dimension measures now: an edge, a circle, an arc or a point' : 'Pick an edge, a circle, an arc or a point of a view';
    if (picks.length === 2) return 'Click where the dimension goes · Esc picks again';
    if (picks[0].kind === 'point') return 'Pick a second point, or the centre of a circle or an arc';
    return 'Click where the dimension goes (beside a line: horizontal or vertical), or pick a second line or point';
  }
  const describePick = (pick) => (pick.kind === 'point' ? (pick.p === 'c' ? 'a centre' : 'a point') : pick.source.f !== undefined ? 'a silhouette' : 'a curve');

  // ---- Note text -----------------------------------------------------------------------------------------------------------------------
  // A text field over the sheet where the note's text goes: Enter (or a click elsewhere) keeps it as one Undo step, Esc drops it.
  function openNoteEditor(spec) {
    finishNoteEditor(false);
    const sheet = sheetOf();
    const view = sheet?.views.find((item) => item.id === spec.view);
    if (!sheet || !view || !camera) return;
    const [, h] = paperSize(sheet);
    const point = [view.at[0] + spec.at[0], view.at[1] + spec.at[1]];
    const size = Math.max(11, styleOf(sheet).text * camera.k);
    const input = html('input', { type: 'text', class: 'drawing-note-editor', 'aria-label': 'Note text', maxlength: NOTE_LIMIT, value: spec.text, placeholder: 'Note text' });
    input.style.left = `${Math.round(camera.x + point[0] * camera.k)}px`;
    input.style.top = `${Math.round(camera.y + (h - point[1]) * camera.k - size * 1.25)}px`;
    input.style.fontSize = `${Math.round(size)}px`;
    // The document and sheet it was opened on: its text is kept there (also when another document tab is shown: reset).
    const editor = { ...spec, doc: docKey(), input, done: false };
    noteEditor = editor;
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); finishNoteEditor(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finishNoteEditor(false); }
    });
    input.addEventListener('blur', () => { if (noteEditor === editor) finishNoteEditor(true); });
    root.append(input);
    input.focus({ preventScroll: true });
    input.select();
    changed();
  }
  function finishNoteEditor(keep) {
    const editor = noteEditor;
    if (!editor || editor.done) return;
    editor.done = true;
    noteEditor = null;
    const text = editor.input.value;
    editor.input.remove();
    // Kept only in the document it was typed in (the editor on screen is that document's until reset hands it over).
    if (keep && text.trim() && editor.doc === docKey()) {
      if (editor.id) {
        const next = attempt(() => updateAnnotation(committed(), editor.sheetId, editor.id, { text }));
        if (next) commit(next);
      } else {
        const sheet = sheetOf(committed(), editor.sheetId);
        const id = sheet ? freshAnnotationId(sheet) : null;
        const next = id ? attempt(() => addAnnotation(committed(), editor.sheetId, { kind: 'note', view: editor.view, refs: editor.leader ? [editor.leader] : [], at: editor.at, text }, { id }).drawings) : null;
        if (next && commit(next)) marked = new Set([id]);
      }
    }
    if (session?.kind === 'note') { session.target = null; session.leader = null; session.view = null; renderPanel(); }
    root.focus({ preventScroll: true });
    refresh();
  }
  function editNote(id) {
    const sheet = sheetOf(committed());
    const note = annotationById(id, sheet);
    if (!note || note.kind !== 'note') { block('Select one note first.'); return; }
    openNoteEditor({ sheetId: sheet.id, id, view: note.view, at: note.at, text: note.text });
  }
  function removeMarked() {
    const sheet = sheetOf(committed());
    if (!sheet || !marked.size) return;
    const ids = [...marked].filter((id) => annotationById(id, sheet));
    const next = attempt(() => deleteAnnotations(committed(), sheet.id, ids));
    if (next && commit(next, `${ids.length === 1 ? '1 dimension or note' : `${ids.length} dimensions and notes`} deleted · Undo brings ${ids.length === 1 ? 'it' : 'them'} back`)) marked = new Set();
  }

  // ---- Drawing the sheet -------------------------------------------------------------------------------------------------------------
  const drawn = new Map(); // view id -> { signature, group }
  const boxes = new Map(); // view id -> box on the sheet (mm), of the line work shown
  let frameSignature = '';
  function autoTitle(sheet, ctx) {
    const ids = new Set();
    for (const view of sheet.views) for (const id of bodiesOf(sheet, view, ctx)) ids.add(id);
    return { title: fileStem(projectName()), material: ctx.material([...ids]), scale: sheetScale(sheet) };
  }
  function drawFrame(sheet, drawings, ctx) {
    const index = drawings.sheets.indexOf(sheet), count = drawings.sheets.length;
    const auto = autoTitle(sheet, ctx);
    const notes = modelNotes(editor.state);
    canvas.dataset.sheetNotes = JSON.stringify(notes);
    const signature = JSON.stringify([sheet.size, sheet.orientation, sheet.projection, sheet.title, index, count, auto, notes]);
    if (signature === frameSignature) return;
    frameSignature = signature;
    const [w, h] = paperSize(sheet);
    paper.setAttribute('width', w);
    paper.setAttribute('height', h);
    flip.setAttribute('transform', `matrix(1 0 0 -1 0 ${h})`);
    const plot = plotSheet({ ...sheet, views: [], annotations: [] }, new Map(), { index, count, auto, notes });
    const parts = [];
    const byClass = new Map();
    for (const stroke of plot.strokes) {
      const name = stroke.layer === 'border' ? 'dw-border' : stroke.weight > 0.3 ? 'dw-title' : 'dw-title-thin';
      (byClass.get(name) ?? byClass.set(name, []).get(name)).push(svgPath(stroke.curve));
    }
    for (const [name, list] of byClass) parts.push(svg('path', { class: name, d: list.join('') }));
    for (const text of plot.texts) {
      const node = svg('text', { class: text.layer === 'note' ? 'dw-sheet-note' : text.layer === 'dimension' ? 'dw-text dw-units' : text.bold ? 'dw-text dw-bold' : 'dw-text', transform: `matrix(1 0 0 -1 ${round(text.at[0])} ${round(text.at[1])})`, 'font-size': text.size });
      node.textContent = text.text;
      parts.push(node);
    }
    frameGroup.replaceChildren(...parts);
  }
  // A view with nothing to draw has no state label: its note says why, on screen as on the exported sheet (sheetNoteOf).
  const STATE_LABEL = { stale: 'Out of date', computing: 'Computing…', waiting: 'Waiting…', failed: 'Failed' };
  function viewGroup(sheet, view, entry, note) {
    const g = svg('g', { class: 'dw-view', 'data-view': view.id });
    const result = entry.result;
    let box = result ? viewBox(sheet, { ...view, at: [0, 0] }, result) : null;
    if (result) {
      const byClass = new Map();
      for (const stroke of viewStrokes(sheet, { ...view, at: [0, 0] }, result)) {
        const name = stroke.layer === 'visible' ? 'dw-visible' : stroke.layer === 'hidden' ? 'dw-hidden' : stroke.layer === 'centre' ? 'dw-centre' : 'dw-tangent';
        (byClass.get(name) ?? byClass.set(name, []).get(name)).push(svgPath(stroke.curve));
      }
      for (const name of ['dw-tangent', 'dw-centre', 'dw-hidden', 'dw-visible']) if (byClass.has(name)) g.append(svg('path', { class: name, d: byClass.get(name).join('') }));
    }
    if (!box) box = { min: [-PLACEHOLDER[0] / 2, -PLACEHOLDER[1] / 2], max: [PLACEHOLDER[0] / 2, PLACEHOLDER[1] / 2] };
    const [x0, y0] = [box.min[0] - HIT_PAD, box.min[1] - HIT_PAD], [x1, y1] = [box.max[0] + HIT_PAD, box.max[1] + HIT_PAD];
    g.prepend(svg('rect', { class: 'dw-hit', x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
    g.append(svg('rect', { class: 'dw-outline', x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
    // A failed view is marked here; its failure's words are the canvas notice's (failureText), and this mark's tooltip.
    const label = STATE_LABEL[entry.state] ?? '';
    if (label) {
      const text = svg('text', { class: `dw-state dw-state-${entry.state}`, transform: `matrix(1 0 0 -1 ${round(x0)} ${round(y1 + 1.2)})` });
      text.textContent = label;
      if (entry.state === 'failed' && entry.error) { const title = svg('title'); title.textContent = entry.error; text.append(title); g.dataset.error = entry.error; }
      g.append(text);
    }
    if (note) {
      const text = svg('text', { class: 'dw-note', transform: `matrix(1 0 0 -1 ${round(x0)} ${round(y0 - 3.4)})` });
      text.textContent = note.length > 120 ? `${note.slice(0, 119)}…` : note;
      const title = svg('title');
      title.textContent = note;
      text.append(title);
      g.append(text);
      g.dataset.note = note;
    }
    g.dataset.state = entry.state;
    return { group: g, box };
  }
  let lastEntries = new Map();
  const resultIds = new WeakMap();
  let resultSerial = 0;
  const resultId = (result) => { if (!result) return 0; if (!resultIds.has(result)) resultIds.set(result, ++resultSerial); return resultIds.get(result); };
  function redraw() {
    if (!active) return;
    const started = performance.now();
    drawSheet();
    // Read-only hook for tests: how long the last redraw of the sheet took (ms).
    canvas.dataset.redrawMs = String(Math.round((performance.now() - started) * 100) / 100);
  }
  function drawSheet() {
    const drawings = shown();
    const sheet = sheetOf(drawings);
    root.dataset.sheet = sheet?.id ?? '';
    empty.hidden = Boolean(sheet);
    canvas.style.visibility = sheet ? 'visible' : 'hidden';
    if (!sheet) { empty.textContent = 'This design has no drawing sheets. New Drawing (Workspace menu or the command palette) makes one.'; return; }
    if (!camera || camera.sheet !== sheet.id) fit();
    const state = editor.state;
    const ctx = context(state);
    drawFrame(sheet, drawings, ctx);
    const jobs = jobsOf(sheet, state, ctx);
    const entries = entriesOf(sheet, jobs);
    lastEntries = entries;
    const keep = new Set();
    const order = [];
    const notes = {};
    for (const [index, view] of sheet.views.entries()) {
      const entry = entries.get(view.id);
      const note = noteOf(entry, ctx);
      if (note) notes[view.id] = note;
      const shownNote = sheetNoteOf(entry, ctx);
      const signature = JSON.stringify([resultId(entry.result), entry.state, entry.error ?? '', baseScale(sheet, view), view.hidden, view.tangent, view.centres, shownNote]);
      let item = drawn.get(view.id);
      if (!item || item.signature !== signature) {
        const made = viewGroup(sheet, view, entry, shownNote);
        item?.group.remove();
        item = { signature, group: made.group, box: made.box };
        drawn.set(view.id, item);
      }
      item.group.setAttribute('transform', `translate(${round(view.at[0])} ${round(view.at[1])})`);
      // Read-only hook for tests: the direction the view looks along (first and third angle place views differently).
      item.group.dataset.normal = jobs[index]?.request.normal?.map((value) => round(value)).join(',') ?? '';
      item.group.classList.toggle('dw-selected', selected.has(view.id));
      item.group.classList.toggle('dw-draft', Boolean(session?.viewId === view.id || session?.made?.includes(view.id)));
      item.group.classList.toggle('dw-parent', session?.kind === 'projected' && session.parent === view.id);
      boxes.set(view.id, { min: [item.box.min[0] + view.at[0], item.box.min[1] + view.at[1]], max: [item.box.max[0] + view.at[0], item.box.max[1] + view.at[1]] });
      keep.add(view.id);
      order.push(item.group);
    }
    for (const [id, item] of drawn) if (!keep.has(id)) { item.group.remove(); drawn.delete(id); boxes.delete(id); }
    // Keep the document order of the groups as the sheet's, without moving nodes that are already in place.
    order.forEach((node, index) => { if (viewsGroup.children[index] !== node) viewsGroup.insertBefore(node, viewsGroup.children[index] ?? null); });
    if (session?.kind !== 'projected') ghost.setAttribute('visibility', 'hidden');
    const laid = drawAnnotations(sheet, entries);
    drawUnits(sheet, entries, laid, ctx);
    drawTool();
    canvas.dataset.views = String(sheet.views.length);
    canvas.dataset.current = String([...entries.values()].filter((entry) => entry.state === 'current').length);
    canvas.dataset.states = JSON.stringify(Object.fromEntries([...entries].map(([id, entry]) => [id, entry.state])));
    canvas.dataset.notes = JSON.stringify(notes);
    lastNotes = notes;
  }
  let lastNotes = {};
  let reportedFailure = '';           // what failureText last gave render.js for the canvas notice
  // The views of the open sheet that failed, as the one canvas notice says it ('' when none): the first by name, with its failure.
  function failureText() {
    const sheet = active ? sheetOf() : null;
    const failed = sheet ? sheet.views.filter((view) => lastEntries.get(view.id)?.state === 'failed') : [];
    if (!failed.length) return sheet ? lostText(sheet) : '';
    const error = String(lastEntries.get(failed[0].id).error ?? '').trim().replace(/[.\s]+$/, '');
    const more = failed.length > 1 ? ` (and ${failed.length === 2 ? '1 more view' : `${failed.length - 1} more views`})` : '';
    return `${sheet.name}, ${viewName(sheet, failed[0])} could not be drawn${more}: ${error}. Update Views tries again.`;
  }
  // Dimensions and notes of the open sheet whose geometry is gone, as one canvas notice ('' when none): how many, the first by name
  // with why, and what to do. They stay on the sheet (drawn where they were, their values struck through) until re-attached or deleted.
  function lostText(sheet) {
    const lost = [...lastMeasured.values()].filter((item) => item.state === 'lost');
    if (!lost.length) return '';
    const first = lost[0];
    const notes = lost.every((item) => item.annotation.kind === 'note'), dimensions = lost.every((item) => item.annotation.kind !== 'note');
    const noun = lost.length === 1 ? (notes ? '1 note' : '1 dimension') : `${lost.length} ${notes ? 'notes' : dimensions ? 'dimensions' : 'dimensions and notes'}`;
    const label = first.annotation.kind === 'note' ? `the note "${first.text.length > 30 ? `${first.text.slice(0, 29)}…` : first.text}"` : `${(KIND_LABELS[first.annotation.kind] ?? 'Dimension').toLowerCase()} ${first.text}`;
    const view = sheet.views.find((item) => item.id === first.view);
    return `${sheet.name}: ${noun} lost ${lost.length === 1 ? 'its' : 'their'} geometry (${label} on the ${viewName(sheet, view).replace(/^./, (c) => c.toLowerCase())}: ${first.reason}). Select ${lost.length === 1 ? 'it' : 'one'} to re-attach or delete ${lost.length === 1 ? 'it' : 'it'}.`;
  }
  const baseScale = (sheet, view) => {
    const byId = new Map(sheet.views.map((item) => [item.id, item]));
    let current = view, guard = 0;
    while (current?.kind === 'projected' && guard++ <= sheet.views.length) current = byId.get(current.parent);
    return current?.scale ?? 1;
  };

  // ---- Computing ---------------------------------------------------------------------------------------------------------------------
  // The results of the sheet on screen are held (drawing-compute.js hold) while it is shown: however small the cache, the views on
  // screen never push each other out. The new hold is taken before the old one ends, so keys in both are never let go in between.
  let shownHold = { keys: '', release: () => {} };
  function holdShown(keys) {
    const id = keys.join('\n');
    if (id === shownHold.keys) return;
    const release = compute.hold(keys);
    shownHold.release();
    shownHold = { keys: id, release };
  }
  function want(state) {
    if (!active || !ready() || state.pending) return;
    const ctx = context(state);
    const hash = modelHash(state);
    if (pausedHash !== null && pausedHash !== hash) pausedHash = null;
    if (exporting) { compute.want(exporting.jobs.filter((job) => !job.empty)); return; }
    if (pausedHash !== null) return;
    const sheet = sheetOf();
    if (!sheet) return;
    // The command's new views first, then the sheet in order.
    const jobs = jobsOf(sheet, state, ctx).filter((job) => !job.empty);
    const first = new Set([session?.viewId, ...(session?.made ?? [])].filter(Boolean).map((id) => `${docKey(state)}/${sheet.id}/${id}`));
    holdShown(jobs.map((job) => job.key));
    compute.want([...jobs.filter((job) => first.has(job.slot)), ...jobs.filter((job) => !first.has(job.slot))]);
  }
  // Progress alone changes only the status line's words: it is passed on a few times a second, never every frame, so the page keeps
  // its frames for panning and zooming while views compute.
  let progressTimer = null;
  function queueProgress() {
    if (refreshQueued || progressTimer !== null) return;
    progressTimer = setTimeout(() => { progressTimer = null; if (active) statusChanged(); }, PROGRESS_MS);
  }
  function queueRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    // A view's state or result changed: the sheet, the commands that depend on the computation (Stop Updating) and the status words.
    // A view that failed, or no longer fails, changes the canvas notice: a full render, not only the status words.
    requestAnimationFrame(() => { refreshQueued = false; redraw(); if (autoScale()) { want(editor.state); redraw(); } refreshCommands(); if (failureText() !== reportedFailure) changed(); else statusChanged(); });
  }
  // A new base view takes the largest standard scale that leaves room for projected views around it, once its extent is known.
  function autoScale() {
    if (session?.kind !== 'base' || !session.autoScale || !session.viewId) return false;
    const sheet = sheetOf();
    const view = sheet?.views.find((item) => item.id === session.viewId);
    const entry = lastEntries.get(session.viewId);
    if (!view || entry?.state !== 'current' || !entry.result?.extent || session.fitted === entry.key) return false;
    session.fitted = entry.key;
    const [w, h] = paperSize(sheet);
    const room = [(w - 2 * MARGIN) * 0.4, (h - 2 * MARGIN - TITLE_SIZE[1]) * 0.42];
    const extent = entry.result.extent;
    const scale = fittingScale([extent.max[0] - extent.min[0], extent.max[1] - extent.min[1]], room);
    if (scale !== view.scale) {
      const { sheetId: target, viewId: id } = session;
      const done = apply((drawings) => updateView(drawings, target, id, { scale }));
      renderPanel();
      return done;
    }
    return false;
  }
  function refresh() { want(editor.state); redraw(); renderPanel(); changed(); }

  // ---- Sessions (commands with a panel) -----------------------------------------------------------------------------------------------
  const field = (label, control, hint = '') => html('div', { class: 'panel-row' }, html('span', { class: 'row-label', text: label, title: hint || null }), control);
  const select = (name, options, value, label) => {
    const node = html('select', { name, 'aria-label': label });
    for (const [key, text] of options) node.append(html('option', { value: key, text, selected: key === value }));
    return node;
  };
  function footer(okLabel = 'OK', okDisabled = false) {
    const ok = html('button', { id: 'drawing-ok', class: 'primary', type: 'button', text: okLabel, disabled: okDisabled });
    const cancel = html('button', { id: 'drawing-cancel', type: 'button', text: 'Cancel' });
    ok.addEventListener('click', () => accept());
    cancel.addEventListener('click', () => cancelSession());
    return html('footer', {}, ok, cancel);
  }
  function startSession(next) {
    if (session) cancelSession();
    closeMenus();
    session = { ops: [], memo: null, ...next };
    message = '';
    panelError = '';
    renderPanel(true);
    refresh();
  }
  function cancelSession() {
    if (!session) return;
    finishNoteEditor(false);
    session = null;
    hover = null;
    toolGroup.replaceChildren();
    panelError = '';
    panel.hidden = true;
    ghost.setAttribute('visibility', 'hidden');
    refresh();
    root.focus({ preventScroll: true });
  }
  function accept() {
    if (!session) return;
    // A tool has nothing left to apply: every dimension or note it placed is already one Undo step.
    if (session.tool) { finishNoteEditor(true); endTool(); return; }
    const done = session;
    // The panel's edits on the sheets as they are now; one that no longer applies (its sheet or view went away) cancels the command.
    const edited = draft();
    if (done.broken) { cancelSession(); fail(`${done.broken} The command was cancelled.`); return; }
    if (done.kind === 'new') {
      const made = attempt(() => addSheet(committed(), { size: done.size, orientation: done.orientation, projection: done.projection, id: freshId(committed().sheets, 's') }));
      if (!made || !commit(made.drawings)) return;
      session = null;
      panelError = '';
      panel.hidden = true;
      open(made.id);
      startBase();
      return;
    }
    if (done.kind === 'sheet') {
      const name = done.name.trim();
      // Only what the panel changed, applied to the sheets as they are now.
      let next = edited;
      if (name && name !== sheetOf(next, done.sheetId)?.name) next = attempt(() => renameSheet(next, done.sheetId, name));
      if (!next) return;
      if (next !== committed() && !commit(next)) return;
    } else if (done.kind === 'projected') {
      if (done.made.length && !commit(edited)) return;
    } else if (done.kind === 'base' || done.kind === 'edit') {
      if (done.ops.length && !commit(edited)) return;
      if (done.kind === 'base') selected = new Set([done.viewId]);
    }
    session = null;
    panelError = '';
    panel.hidden = true;
    ghost.setAttribute('visibility', 'hidden');
    refresh();
    root.focus({ preventScroll: true });
  }
  function startNew() {
    const size = sheetOf(committed())?.size ?? 'A3';
    startSession({ kind: 'new', size, orientation: 'landscape', projection: defaultProjection(size) });
  }
  function startBase(orientation = 'front') {
    const sheet = sheetOf(committed());
    if (!sheet) return;
    const [w, h] = paperSize(sheet);
    // The first view goes to the lower left of the free area (Fusion places the front view there), later ones to the middle.
    const at = sheet.views.length ? [w / 2, h / 2 + TITLE_SIZE[1] / 2] : [MARGIN + (w - 2 * MARGIN) * 0.3, MARGIN + TITLE_SIZE[1] + (h - 2 * MARGIN - TITLE_SIZE[1]) * 0.35];
    const view = { kind: 'base', orientation, scale: 1, at, bodies: { mode: 'visible' } };
    if (orientation === 'current') {
      const pose = cameraPose();
      if (!pose) { fail('The current model orientation is not known.'); return; }
      const frame = frameFromPose(pose);
      view.frame = { normal: frame.normal, up: frame.up };
    }
    const id = freshId(sheet.views, 'v'), target = sheet.id;
    const op = (drawings) => addView(drawings, target, view, { id }).drawings;
    if (!attempt(() => op(committed()))) return;
    selected = new Set();
    startSession({ kind: 'base', sheetId: sheet.id, ops: [op], viewId: id, autoScale: true, placed: false, fitted: null });
  }
  function startProjected() {
    const sheet = sheetOf(committed());
    if (!sheet) return;
    if (!sheet.views.length) { block('Place a base view first: Projected View projects from an existing view.'); return; }
    const parent = selected.size === 1 ? [...selected][0] : sheet.views.length === 1 ? sheet.views[0].id : null;
    startSession({ kind: 'projected', sheetId: sheet.id, parent, made: [] });
  }
  function startEdit(id = [...selected][0]) {
    const sheet = sheetOf(committed());
    const view = sheet?.views.find((item) => item.id === id);
    if (!view) { block('Select a view to edit first.'); return; }
    startSession({ kind: 'edit', sheetId: sheet.id, viewId: view.id });
  }
  function startSheetSettings(focusName = false) {
    const sheet = sheetOf(committed());
    if (!sheet) return;
    startSession({ kind: 'sheet', sheetId: sheet.id, name: sheet.name, focusName });
  }
  // Apply a change to the open command's views or sheet.
  function change(update) {
    panelError = '';
    if (session) session.editorError = '';
    if (apply(update)) refresh();
    else showPanelLine();
  }

  function renderPanel(fresh = false) {
    if (!session) { panel.hidden = true; return; }
    if (!fresh && panel.contains(document.activeElement) && document.activeElement.matches('input[type="text"], input:not([type])')) {
      // Typing in a field: only the parts that do not hold focus are brought up to date.
      if (session.kind === 'base' || session.kind === 'edit') { const scale = panel.querySelector('[name="scale"]'); if (scale && document.activeElement !== scale) scale.value = formatScale(currentView()?.scale ?? 1); }
      return;
    }
    const focusedName = document.activeElement?.getAttribute?.('name');
    panel.hidden = false;
    const ctx = context(editor.state);
    const rows = [];
    if (session.kind === 'new') {
      panel.setAttribute('aria-label', 'New Drawing');
      rows.push(html('header', { text: 'NEW DRAWING' }));
      const size = select('size', SHEET_SIZE_NAMES.map((name) => [name, `${name} (${SHEET_SIZES[name][0]} × ${SHEET_SIZES[name][1]} mm)`]), session.size, 'Sheet size');
      size.addEventListener('change', () => { session.size = size.value; session.projection = defaultProjection(size.value); renderPanel(true); });
      const orientation = select('orientation', [['landscape', 'Landscape'], ['portrait', 'Portrait']], session.orientation, 'Orientation');
      orientation.addEventListener('change', () => { session.orientation = orientation.value; });
      const projection = select('projection', [['first', 'First angle (ISO)'], ['third', 'Third angle (ASME)']], session.projection, 'Projection angle');
      projection.addEventListener('change', () => { session.projection = projection.value; });
      rows.push(field('Sheet size', size), field('Orientation', orientation), field('Projection', projection, 'Where projected views go: first angle puts the view from the left on the right, third angle on the left'));
      rows.push(html('p', { class: 'drawing-note', text: 'OK makes the sheet and starts Base View.' }), footer());
    } else if (session.kind === 'sheet') {
      panel.setAttribute('aria-label', 'Sheet Settings');
      const sheet = sheetOf();
      rows.push(html('header', { text: 'SHEET SETTINGS' }));
      const name = html('input', { name: 'name', type: 'text', value: session.name, 'aria-label': 'Sheet name', maxlength: 80 });
      name.addEventListener('input', () => { session.name = name.value; });
      const size = select('size', SHEET_SIZE_NAMES.map((item) => [item, item]), sheet.size, 'Sheet size');
      size.addEventListener('change', () => change((drawings) => updateSheet(drawings, session.sheetId, { size: size.value })));
      const orientation = select('orientation', [['landscape', 'Landscape'], ['portrait', 'Portrait']], sheet.orientation, 'Orientation');
      orientation.addEventListener('change', () => change((drawings) => updateSheet(drawings, session.sheetId, { orientation: orientation.value })));
      const projection = select('projection', [['first', 'First angle (ISO)'], ['third', 'Third angle (ASME)']], sheet.projection, 'Projection angle');
      projection.addEventListener('change', () => change((drawings) => updateSheet(drawings, session.sheetId, { projection: projection.value })));
      rows.push(field('Name', html('span', { class: 'field' }, name)), field('Sheet size', size), field('Orientation', orientation), field('Projection', projection, 'Changing it turns the projected views to the other side'));
      rows.push(html('div', { class: 'drawing-subhead', text: 'Title block' }));
      const auto = autoTitle(sheet, ctx);
      for (const key of TITLE_FIELDS) {
        const input = html('input', { name: `title-${key}`, type: 'text', value: sheet.title[key], 'aria-label': TITLE_LABELS[key], placeholder: auto[key] ? `${auto[key]} (automatic)` : '', maxlength: 120 });
        input.addEventListener('input', () => change((drawings) => updateSheet(drawings, session.sheetId, { title: { [key]: input.value } })));
        rows.push(field(TITLE_LABELS[key], html('span', { class: 'field' }, input), auto[key] !== undefined ? 'Leave it empty for the automatic value' : ''));
      }
      // The sheet's dimension style: text height, arrow size, precision and units (values are measured in the document's millimetres).
      rows.push(html('div', { class: 'drawing-subhead', text: 'Dimensions' }));
      const style = styleOf(sheet);
      const length = (key, label, hint) => {
        const [lo, hi] = STYLE_LIMITS[key];
        const input = html('input', { name: `dim-${key}`, type: 'number', min: lo, max: hi, step: 0.5, value: style[key], 'aria-label': label, title: hint });
        input.addEventListener('change', () => {
          const value = Number(input.value);
          const valid = Number.isFinite(value) && value >= lo && value <= hi;
          input.setAttribute('aria-invalid', String(!valid));
          if (!valid) { fail(`${label} must be between ${lo} and ${hi} mm.`); return; }
          change((drawings) => updateDimStyle(drawings, session.sheetId, { [key]: value }));
        });
        return field(label, html('span', { class: 'field' }, input), hint);
      };
      rows.push(length('text', 'Text height', 'Height of dimension and note text on paper, mm'), length('arrow', 'Arrow size', 'Length of the arrowheads on paper, mm'));
      const decimals = select('dim-decimals', [0, 1, 2, 3, 4, 5, 6].map((value) => [String(value), value ? `0.${'0'.repeat(value)}` : '0']), String(style.decimals), 'Precision');
      decimals.addEventListener('change', () => change((drawings) => updateDimStyle(drawings, session.sheetId, { decimals: Number(decimals.value) })));
      const units = select('dim-units', Object.entries(DIM_UNITS).map(([key, unit]) => [key, `${unit.words[0].toUpperCase()}${unit.words.slice(1)} (${unit.label})`]), style.units, 'Units');
      units.addEventListener('change', () => change((drawings) => updateDimStyle(drawings, session.sheetId, { units: units.value })));
      rows.push(field('Precision', decimals, 'Decimals at most; trailing zeros are not written'), field('Units', units, 'The model is in millimetres; other units convert the values shown'));
      rows.push(footer());
    } else if (session.kind === 'base' || session.kind === 'edit') {
      const sheet = sheetOf();
      const view = currentView();
      if (!view) { cancelSession(); return; }
      const base = view.kind === 'base';
      panel.setAttribute('aria-label', session.kind === 'base' ? 'Base View' : 'Edit View');
      rows.push(html('header', { text: session.kind === 'base' ? 'BASE VIEW' : base ? 'EDIT VIEW' : 'EDIT PROJECTED VIEW' }));
      if (base) {
        const options = [...STANDARD_ORIENTATIONS, ...ISO_ORIENTATIONS, 'current'].map((key) => [key, ORIENTATION_LABELS[key]]);
        const orientation = select('orientation', options, view.orientation, 'Orientation');
        orientation.addEventListener('change', () => {
          const patch = { orientation: orientation.value };
          if (orientation.value === 'current') {
            const pose = cameraPose();
            if (!pose) { fail('The current model orientation is not known.'); return; }
            const frame = frameFromPose(pose);
            patch.frame = { normal: frame.normal, up: frame.up };
          }
          // An isometric view shows no hidden lines and thin tangent edges, as Fusion's do.
          if (orientation.value.startsWith('iso') && !view.orientation.startsWith('iso')) Object.assign(patch, { hidden: 'off', tangent: 'thin', centres: false });
          change((drawings) => updateView(drawings, session.sheetId, session.viewId, patch));
          renderPanel(true);
        });
        rows.push(field('Orientation', orientation));
        const standard = STANDARD_SCALES.some((value) => Math.abs(value - view.scale) < 1e-12);
        const scaleList = select('scale-list', [...STANDARD_SCALES.map((value) => [String(value), formatScale(value)]), ['custom', 'Custom…']], standard ? String(STANDARD_SCALES.find((value) => Math.abs(value - view.scale) < 1e-12)) : 'custom', 'Scale');
        const scaleInput = html('input', { name: 'scale', type: 'text', value: formatScale(view.scale), 'aria-label': 'Scale (typed)', title: 'Type a scale such as 1:2.5, 3:1 or 0.4' });
        scaleList.addEventListener('change', () => {
          if (scaleList.value === 'custom') { scaleInput.focus(); scaleInput.select(); return; }
          session.autoScale = false;
          change((drawings) => updateView(drawings, session.sheetId, session.viewId, { scale: Number(scaleList.value) }));
          renderPanel(true);
        });
        scaleInput.addEventListener('input', () => {
          const value = parseScale(scaleInput.value);
          scaleInput.setAttribute('aria-invalid', String(!Number.isFinite(value)));
          if (!Number.isFinite(value)) return;
          session.autoScale = false;
          change((drawings) => updateView(drawings, session.sheetId, session.viewId, { scale: value }));
        });
        rows.push(field('Scale', html('span', { class: 'drawing-scale' }, scaleList, html('span', { class: 'field' }, scaleInput))));
        const mode = select('bodies', Object.entries(BODY_LABEL).filter(([key]) => key !== 'component' || ctx.components.length), view.bodies.mode, 'Bodies');
        mode.addEventListener('change', () => {
          const value = mode.value;
          const bodies = value === 'visible' ? { mode: 'visible' } : value === 'bodies' ? { mode: 'bodies', ids: ctx.visible.length ? [...ctx.visible] : ctx.bodies.map(({ id }) => id).slice(0, 1) } : { mode: 'component', id: ctx.components[0]?.id };
          if (value === 'bodies' && !bodies.ids.length) { renderPanel(true); fail('There are no bodies to choose.'); return; }
          change((drawings) => updateView(drawings, session.sheetId, session.viewId, { bodies }));
          renderPanel(true);
        });
        rows.push(field('Bodies', mode));
        if (view.bodies.mode === 'bodies') {
          const list = html('div', { class: 'drawing-bodies', role: 'group', 'aria-label': 'Bodies to draw' });
          for (const body of ctx.bodies) {
            const box = html('input', { type: 'checkbox', checked: view.bodies.ids.includes(body.id), 'aria-label': body.name });
            box.addEventListener('change', () => {
              const ids = ctx.bodies.map(({ id }) => id).filter((id) => (id === body.id ? box.checked : view.bodies.ids.includes(id)));
              if (!ids.length) { box.checked = true; fail('A view needs at least one body.'); return; }
              change((drawings) => updateView(drawings, session.sheetId, session.viewId, { bodies: { mode: 'bodies', ids } }));
              renderPanel(true);
            });
            list.append(html('label', {}, box, ` ${body.name}`));
          }
          rows.push(list);
        } else if (view.bodies.mode === 'component') {
          const component = select('component', ctx.components.map(({ id, name }) => [id, name]), view.bodies.id, 'Component');
          component.addEventListener('change', () => change((drawings) => updateView(drawings, session.sheetId, session.viewId, { bodies: { mode: 'component', id: component.value } })));
          rows.push(field('Component', component));
        }
      } else {
        const parent = sheet.views.find((item) => item.id === view.parent);
        rows.push(html('p', { class: 'drawing-note', text: `Projected from ${viewName(sheet, parent)} · scale ${formatScale(baseScale(sheet, view))} and bodies follow the base view` }));
      }
      const hidden = select('hidden', [['dashed', 'Dashed'], ['off', 'Off']], view.hidden, 'Hidden lines');
      hidden.addEventListener('change', () => change((drawings) => updateView(drawings, session.sheetId, session.viewId, { hidden: hidden.value })));
      const tangent = select('tangent', [['off', 'Off'], ['thin', 'Thin'], ['full', 'Full']], view.tangent, 'Tangent edges');
      tangent.addEventListener('change', () => change((drawings) => updateView(drawings, session.sheetId, session.viewId, { tangent: tangent.value })));
      const centres = html('input', { name: 'centres', type: 'checkbox', checked: view.centres, 'aria-label': 'Centre marks and centrelines' });
      centres.addEventListener('change', () => change((drawings) => updateView(drawings, session.sheetId, session.viewId, { centres: centres.checked })));
      rows.push(field('Hidden lines', hidden), field('Tangent edges', tangent, 'Edges between faces that meet smoothly'), field('Centre marks', centres, 'Centre marks on circles and centrelines on cylinders seen from the side'));
      if (session.kind === 'base') rows.push(html('p', { class: 'drawing-note', text: session.placed ? 'Click the sheet to move the view · OK places it' : 'Click the sheet where the view goes · OK places it' }));
      rows.push(footer());
    } else if (session.tool) {
      const dimension = session.kind === 'dimension';
      const title = dimension ? (session.reattach ? 'Re-attach Dimension' : 'Dimension') : 'Note';
      panel.setAttribute('aria-label', title);
      rows.push(html('header', { text: title.toUpperCase() }));
      if (session.reattach) rows.push(html('p', { class: 'drawing-note', text: `${KIND_LABELS[annotationById(session.reattach)?.kind] ?? 'Dimension'}: the new picks replace what it measured` }));
      const picked = dimension ? session.picks : session.target ? [session.target] : [];
      rows.push(field(dimension ? 'Picked' : 'Leader to', html('span', { class: 'drawing-value', 'data-picks': String(picked.length), text: picked.length ? picked.map(describePick).join(', ') : 'nothing yet' })));
      rows.push(html('p', { class: 'drawing-note drawing-prompt', text: toolPrompt() }));
      const close = html('button', { id: 'drawing-close', class: 'primary', type: 'button', text: 'Close', title: 'Close the tool (Enter); what it placed stays' });
      close.addEventListener('click', () => accept());
      rows.push(html('footer', {}, close));
    } else if (session.kind === 'projected') {
      panel.setAttribute('aria-label', 'Projected View');
      const sheet = sheetOf();
      const parent = sheet.views.find((item) => item.id === session.parent);
      rows.push(html('header', { text: 'PROJECTED VIEW' }));
      rows.push(field('Parent view', html('span', { class: 'drawing-value', text: parent ? viewName(sheet, parent) : 'Click a view' })));
      rows.push(field('Placed', html('span', { class: 'drawing-value', text: String(session.made.length) })));
      rows.push(html('p', { class: 'drawing-note', text: parent ? `${sheet.projection === 'third' ? 'Third' : 'First'} angle · click or drag out from the parent: beside, above or below gives an aligned view, a corner an isometric one · OK places them` : 'Click the view to project from' }));
      rows.push(footer('OK', false));
    }
    // The panel's own message line, just above OK / Cancel (the footer is the last row of every panel).
    rows.splice(rows.length - 1, 0, panelLine);
    panel.replaceChildren(...rows);
    showPanelLine();
    if (fresh) {
      const first = session.kind === 'sheet' && session.focusName ? panel.querySelector('[name="name"]') : null;
      (first ?? panel.querySelector(focusedName ? `[name="${focusedName}"]` : 'select, input'))?.focus({ preventScroll: true });
      if (first) first.select();
    } else if (focusedName) panel.querySelector(`[name="${focusedName}"]`)?.focus({ preventScroll: true });
  }
  const currentView = () => sheetOf()?.views.find((item) => item.id === session?.viewId) ?? null;
  function viewName(sheet, view) {
    if (!view) return 'View';
    if (view.kind === 'base') return `${ORIENTATION_LABELS[view.orientation]} view`;
    const [sx, sy] = view.step;
    if (sx && sy) return 'Isometric projected view';
    return `Projected view ${sx > 0 ? 'right' : sx < 0 ? 'left' : sy > 0 ? 'above' : 'below'}`;
  }

  // ---- Commands ----------------------------------------------------------------------------------------------------------------------
  // Why a command cannot run now ('' when it can).
  function blocked(id) {
    const drawings = committed();
    const sheet = sheetOf(drawings);
    if (id === 'new') return canEnter() || active ? '' : 'Finish the open command first.';
    if (id === 'open') return drawings.sheets.length ? (canEnter() || active ? '' : 'Finish the open command first.') : 'This design has no drawing sheets yet; New Drawing makes one.';
    if (!active) return 'Open a drawing first.';
    if (id === 'finish') return '';
    if (editor.state.pending && ['new-sheet', 'sheet-settings', 'rename-sheet', 'duplicate-sheet', 'delete-sheet', 'base-view', 'projected-view', 'iso-view', 'edit-view', 'delete-view', 'dimension', 'note', 'edit-note', 'switch-radial', 'reattach', 'delete-annotation'].includes(id)) return 'The model is updating; wait for it to finish.';
    if (!sheet && id !== 'new-sheet') return 'There is no open sheet.';
    if (id === 'projected-view' && !sheet.views.length) return 'Place a base view first.';
    if (['dimension', 'note'].includes(id) && !sheet.views.length) return 'Place a view first: dimensions and notes belong to a view.';
    const markedOnes = [...marked].map((item) => annotationById(item, sheet)).filter(Boolean);
    if (id === 'edit-note' && !(markedOnes.length === 1 && markedOnes[0].kind === 'note')) return 'Select one note first.';
    if (id === 'reattach' && !(markedOnes.length === 1 && markedOnes[0].kind !== 'note')) return 'Select one dimension first.';
    if (id === 'switch-radial' && !(markedOnes.length === 1 && switchedRadialKind(markedOnes[0]))) return 'Select one diameter or radius dimension first.';
    if (id === 'delete-annotation' && !markedOnes.length) return 'Select dimensions or notes first.';
    if ((id === 'edit-view') && selected.size !== 1) return 'Select one view first.';
    if (id === 'delete-view' && !selected.size) return 'Select views first.';
    if (id === 'stop-views' && !compute.status().busy) return 'No view is being computed.';
    if (['base-view', 'iso-view', 'projected-view'].includes(id) && !ready()) return 'The geometry engine is not ready.';
    if (['export-pdf', 'export-svg', 'export-dxf', 'print'].includes(id) && exporting) return 'An export is running.';
    return '';
  }
  function refreshCommands() {
    const items = [...Object.values(commands).map((command) => [command.id, command.items]), ['new', [newItem]], ['open', [openItem]]];
    for (const [id, buttons] of items) {
      const reason = blocked(id);
      for (const button of buttons) {
        button.disabled = Boolean(reason);
        if (reason) button.dataset.reason = reason; else delete button.dataset.reason;
      }
    }
    // Delete View says what it takes with it: the views projected from the selected ones and the dimensions and notes on them.
    const sheet = active ? sheetOf(committed()) : null;
    const plan = sheet && selected.size ? deleteViewsPlan(sheet, [...selected]) : null;
    for (const button of commands['delete-view']?.items ?? []) button.title = plan ? `Delete ${deleteViewsText(plan)}` : T.removeView.title;
    designItem.setAttribute('aria-checked', String(!active));
    drawingItem.setAttribute('aria-checked', String(active));
    drawingItem.disabled = !active && Boolean(blocked('open'));
    if (drawingItem.disabled) drawingItem.dataset.reason = blocked('open'); else delete drawingItem.dataset.reason;
  }
  function run(id) {
    const reason = blocked(id);
    if (reason) { block(reason); return; }
    message = '';
    if (id === 'new') { if (!active) enter(null); startNew(); return; }
    if (id === 'open') { enter(sheetId ?? committed().sheets[0]?.id ?? null); return; }
    if (id === 'finish') { leave(); return; }
    if (session && !['update-views', 'stop-views', 'delete-annotation'].includes(id)) cancelSession();
    const sheet = sheetOf(committed());
    switch (id) {
      case 'new-sheet': {
        const id = freshId(committed().sheets, 's');
        const made = attempt(() => addSheet(committed(), sheet ? { size: sheet.size, orientation: sheet.orientation, projection: sheet.projection, id } : { id }));
        if (made && commit(made.drawings)) open(made.id);
        break;
      }
      case 'sheet-settings': startSheetSettings(false); break;
      case 'rename-sheet': startSheetSettings(true); break;
      case 'duplicate-sheet': {
        const made = attempt(() => duplicateSheet(committed(), sheet.id, { id: freshId(committed().sheets, 's') }));
        if (made && commit(made.drawings)) open(made.id);
        break;
      }
      case 'delete-sheet': {
        const index = committed().sheets.indexOf(sheet);
        const next = attempt(() => deleteSheet(committed(), sheet.id));
        if (next && commit(next, `${sheet.name} deleted · Undo brings it back`)) {
          const other = next.sheets[Math.min(index, next.sheets.length - 1)];
          if (other) open(other.id); else { sheetId = null; leave(); }
        }
        break;
      }
      case 'base-view': startBase('front'); break;
      case 'iso-view': startBase('iso-top-right'); break;
      case 'projected-view': startProjected(); break;
      case 'edit-view': startEdit(); break;
      case 'delete-view': removeSelected(); break;
      case 'dimension': startTool('dimension'); break;
      case 'note': startTool('note'); break;
      case 'reattach': startTool('dimension', [...marked][0]); break;
      case 'switch-radial': switchRadial([...marked][0]); break;
      case 'edit-note': editNote([...marked][0]); break;
      case 'delete-annotation': removeMarked(); break;
      case 'update-views': pausedHash = null; compute.retry(lastJobs().map((job) => job.key)); refresh(); break;
      case 'stop-views': stopComputing(); break;
      case 'export-pdf': void exportDrawing('pdf'); break;
      case 'export-svg': void exportDrawing('svg'); break;
      case 'export-dxf': void exportDrawing('dxf'); break;
      case 'print': void exportDrawing('print'); break;
      default: break;
    }
    refresh();
  }
  const lastJobs = () => { const sheet = sheetOf(); return sheet ? jobsOf(sheet, editor.state, context(editor.state)) : []; };
  function removeSelected() {
    const sheet = sheetOf(committed());
    if (!sheet || !selected.size) return;
    const result = attempt(() => deleteViews(committed(), sheet.id, [...selected]));
    // The views, the views projected from them and every dimension and note on them go in one step, one Undo brings them all back.
    if (result && commit(result.drawings, deleteViewsText(result.plan, { done: true }))) selected = new Set();
  }
  // The selected diameter shown as a radius, or radius as a diameter: the dimension's stored kind, one Undo step.
  function switchRadial(id) {
    const sheet = sheetOf(committed());
    const annotation = sheet ? annotationById(id, sheet) : null;
    const kind = switchedRadialKind(annotation);
    if (!kind) return;
    const next = attempt(() => updateAnnotation(committed(), sheet.id, id, { kind }));
    if (next) commit(next, `Shown as a ${kind === 'diameter' ? 'diameter (Ø)' : 'radius (R)'} · saved with the dimension`);
  }
  function stopComputing() {
    pausedHash = modelHash(editor.state);
    compute.stop();
    if (exporting) exporting.stopped = true;
    message = 'Stopped · the views stay out of date until Update Views';
  }

  // ---- Export ------------------------------------------------------------------------------------------------------------------------
  async function exportDrawing(format) {
    const drawings = committed();
    const sheets = format === 'pdf' || format === 'print' ? drawings.sheets : [sheetOf(drawings)].filter(Boolean);
    if (!sheets.length) return;
    const state = editor.state;
    const ctx = context(state);
    // An export that writes nothing is a file failure of the document it was started in (document-switching.js fileNotify): the canvas notice, kept
    // for that document until its next export works, Dismiss or its tab closing; never the status line.
    const doc = currentDocument();
    const failed = (reason) => {
      message = '';
      const what = format === 'print' ? 'Could not print the drawing' : `Could not export the drawing as ${format.toUpperCase()}`;
      fileNotify(`${what}: ${String(reason).trim().replace(/[.\s]+$/, '')}. Nothing was ${format === 'print' ? 'printed' : 'exported'}.`, true, doc);
    };
    const done = (text) => { message = text; fileNotify('', false, doc); };
    const perSheet = sheets.map((sheet) => ({ sheet, jobs: jobsOf(sheet, state, ctx) }));
    exporting = { format, jobs: perSheet.flatMap(({ jobs }) => jobs), stopped: false };
    pausedHash = null;
    // The results of every view the export takes are kept out of eviction until they have been collected (drawing-compute.js hold),
    // however many views the sheets have and however large their results are.
    const unhold = compute.hold(exporting.jobs.filter((job) => !job.empty).map((job) => job.key));
    refresh();
    let collected;
    try { collected = await collect(); } finally { unhold(); }
    if (!collected) return;
    const { plots, notes, sheetNotes } = collected;
    async function collect() {
      const complete = await compute.settled();
      const run = exporting;
      exporting = null;
      if (!complete || run.stopped) { message = 'Export stopped.'; refresh(); return null; }
      // Every view must be current: an export never writes out-of-date or failed line work.
      const plots = [];
      const notes = [];
      const sheetNotes = modelNotes(state);
      for (const { sheet, jobs } of perSheet) {
        const results = new Map();
        for (const [index, view] of sheet.views.entries()) {
          const job = jobs[index];
          if (!job) { failed(`${sheet.name}: its views depend on each other in a cycle`); refresh(); return null; }
          if (job.empty) {
            // Nothing to draw (every body it was given is gone, or none is visible): the sheet still says why, as on screen.
            const note = sheetNoteOf({ state: 'empty', gone: job.gone }, ctx);
            results.set(view.id, { result: null, state: 'empty', note });
            notes.push(`${sheet.name}, ${viewName(sheet, view)}: ${note}`);
            continue;
          }
          const entry = compute.entry(job.slot, job.key);
          if (entry.state !== 'current') {
            failed(entry.state === 'failed' ? `${sheet.name}, ${viewName(sheet, view)} could not be drawn: ${entry.error}` : `${sheet.name}: a view is not up to date`);
            refresh();
            return null;
          }
          // What the view leaves out is written under it on the exported sheet, as on screen.
          const note = noteOf({ ...entry, gone: job.gone }, ctx);
          results.set(view.id, { result: entry.result, state: 'current', ...(note ? { note } : {}) });
          if (note) notes.push(`${sheet.name}, ${viewName(sheet, view)}: ${note}`);
        }
        const index = drawings.sheets.indexOf(sheet);
        plots.push({ sheet, plot: plotSheet(sheet, results, { index, count: drawings.sheets.length, auto: autoTitle(sheet, ctx), notes: sheetNotes, last: memoryOf(sheet) }) });
      }
      return { plots, notes, sheetNotes };
    }
    const stem = fileStem(projectName());
    // What the drawing leaves out is printed on its sheets (their notes); the status line only points to them.
    const noteCount = sheetNotes.length + notes.length;
    // Dimensions and notes whose geometry is gone (an edge removed, their view drawing no bodies now) are written in the lost style.
    const lostItems = plots.flatMap(({ plot }) => (plot.annotations ?? []).filter((item) => item.state === 'lost'));
    const lostNotes = lostItems.filter((item) => item.kind === 'note').length, lostCount = lostItems.length - lostNotes;
    const leftOut = (noteCount ? ` · ${noteCount === 1 ? '1 note on the drawing says' : `${noteCount} notes on the drawing say`} what it leaves out` : '')
      + (lostCount ? ` · ${lostCount === 1 ? '1 dimension whose geometry is gone is' : `${lostCount} dimensions whose geometry is gone are`} struck through` : '')
      + (lostNotes ? ` · ${lostNotes === 1 ? '1 note points' : `${lostNotes} notes point`} to geometry that is gone` : '');
    try {
      if (format === 'pdf' || format === 'print') {
        const bytes = writePdf(plots.map(({ plot }) => plot), { title: stem });
        if (format === 'print') { printPdf(bytes); done(''); }
        else {
          const saved = await saveFile({ data: bytes, fileName: `${stem}.pdf`, mime: 'application/pdf', description: 'PDF document', extensions: ['.pdf'] });
          if (saved?.cancelled) message = ''; else done(`Exported ${plots.length === 1 ? '1 sheet' : `${plots.length} sheets`} as PDF${leftOut}`);
        }
      } else if (format === 'svg') {
        const { sheet, plot } = plots[0];
        const text = writeSvg(plot, { title: `${stem} – ${sheet.name}` });
        const saved = await saveFile({ data: new TextEncoder().encode(text), fileName: `${stem} - ${fileStem(sheet.name)}.svg`, mime: 'image/svg+xml', description: 'SVG drawing (the open sheet only)', extensions: ['.svg'] });
        if (saved?.cancelled) message = ''; else done(`Exported ${sheet.name} as SVG (the open sheet; Export PDF writes every sheet)${leftOut}`);
      } else if (format === 'dxf') {
        const { sheet, plot } = plots[0];
        const { text } = writeDxf(plot);
        const saved = await saveFile({ data: new TextEncoder().encode(text), fileName: `${stem} - ${fileStem(sheet.name)}.dxf`, mime: 'application/dxf', description: 'DXF drawing (the open sheet only)', extensions: ['.dxf'] });
        if (saved?.cancelled) message = ''; else done(`Exported ${sheet.name} as DXF (the open sheet; Export PDF writes every sheet)${leftOut}`);
      }
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error));
    }
    root.dataset.exported = format;
    refresh();
  }
  // Print: the PDF in a hidden frame, printed by the browser's PDF viewer (or opened in a new tab where a frame cannot print it).
  function printPdf(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const frame = html('iframe', { class: 'drawing-print', title: 'Drawing to print', src: url });
    frame.addEventListener('load', () => {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); message = 'Printing the drawing'; }
      catch { window.open(url, '_blank', 'noopener'); message = 'The drawing opened as a PDF in a new tab: print it from there'; }
      changed();
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000);
    });
    document.body.append(frame);
  }

  // ---- Workspace --------------------------------------------------------------------------------------------------------------------
  function forgetSheet() {
    selected = new Set(); marked = new Set(); hover = null; camera = null; frameSignature = ''; lastEntries = new Map(); lastNotes = {}; lastMeasured = new Map();
    for (const item of drawn.values()) item.group.remove();
    for (const item of annotationsDrawn.values()) item.group.remove();
    drawn.clear(); boxes.clear(); annotationsDrawn.clear();
    toolGroup.replaceChildren();
  }
  function open(id) {
    if (id !== sheetId) forgetSheet();
    sheetId = id;
    refresh();
  }
  function enter(id) {
    closeMenus();
    if (!active) {
      active = true;
      document.body.classList.add('drawing-mode');
      root.hidden = false;
      nav.hidden = false;
      tab.hidden = false;
      workspaceLabel.textContent = 'DRAWING ';
      showSolid();
      onModeChange(true);
    }
    open(id ?? sheetId ?? committed().sheets[0]?.id ?? null);
    root.focus({ preventScroll: true });
  }
  // `quiet`: the app is switching documents and renders itself afterwards.
  function leave({ quiet = false } = {}) {
    if (!active) return;
    finishNoteEditor(false);
    if (session) cancelSession();
    if (exporting) exporting.stopped = true;
    compute.stop();
    holdShown([]);
    pausedHash = null;
    active = false;
    pointer = null;
    document.body.classList.remove('drawing-mode');
    root.hidden = true;
    nav.hidden = true;
    tab.hidden = true;
    panel.hidden = true;
    workspaceLabel.textContent = 'DESIGN ';
    showSolid();
    message = '';
    if (quiet) return;
    onModeChange(false);
    changed();
  }

  function renderTree(state) {
    const drawings = drawingsOf(state.metadata);
    const signature = JSON.stringify([drawings.sheets.map((sheet) => [sheet.id, sheet.name, sheet.views.length]), active ? sheetId : null, folded]);
    tree.hidden = !drawings.sheets.length;
    if (signature === treeSignature) return;
    treeSignature = signature;
    const rows = [];
    const title = html('div', { class: 'tree-row depth-1 drawings-folder' });
    const twist = html('button', { type: 'button', class: 'tree-twist', 'aria-expanded': String(!folded), 'aria-label': 'Expand or collapse Drawings', text: folded ? '▸' : '▾' });
    twist.addEventListener('click', () => { folded = !folded; treeSignature = ''; renderTree(editor.state); });
    title.append(twist, html('span', { class: 'tree-name', text: 'Drawings' }));
    rows.push(title);
    for (const sheet of drawings.sheets) {
      const row = html('div', { class: 'tree-row depth-2 drawing-sheet-row', 'data-sheet': sheet.id, 'aria-selected': String(active && sheet.id === sheetId), hidden: folded });
      const name = html('button', { type: 'button', class: 'drawing-sheet-name', title: `Open ${sheet.name} (double-click renames it)`, 'aria-label': `Open sheet ${sheet.name}`, text: sheet.name });
      name.addEventListener('click', () => { if (!active && !canEnter()) { block('Finish the open command first.'); return; } enter(sheet.id); });
      name.addEventListener('dblclick', () => { if (active && sheet.id === sheetId) run('rename-sheet'); });
      row.append(name, html('span', { class: 'drawing-sheet-count', text: sheet.views.length === 1 ? '1 view' : `${sheet.views.length} views` }));
      rows.push(row);
    }
    tree.replaceChildren(...rows);
  }

  // A panel is open (a tool only while it holds picks, so Undo and Redo reach the dimensions it placed), a view or a dimension is being
  // dragged, or a note's text is being written.
  const editingNow = () => active && ((Boolean(session) && !(session.tool && !toolBusy())) || pointer?.kind === 'move' || pointer?.kind === 'annotation' || Boolean(noteEditor));

  // ---- Keys --------------------------------------------------------------------------------------------------------------------------
  // Keys while the workspace is shown. Returns true when the key was taken.
  function key(event) {
    if (!active) return false;
    const typing = event.target?.matches?.('input, select, textarea, [contenteditable="true"]');
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (![...popups.map(({ menu }) => menu), workspaceMenu].every((menu) => menu.hidden)) closeMenus();
      else if (pointer) { const done = pointer; pointer = null; if (done.kind === 'move' || done.kind === 'annotation') redraw(); }
      else if (toolBusy()) dropPicks();
      else if (session) cancelSession();
      else if (exporting || compute.status().busy) { stopComputing(); refresh(); }
      else if (editor.state.pending) stopOperation();
      else if (selected.size || marked.size) { selected = new Set(); marked = new Set(); redraw(); }
      changed();
      return true;
    }
    if (event.key === 'Enter' && session && !event.repeat && (!typing || event.target.closest('#drawing-panel'))) {
      if (event.target?.tagName === 'BUTTON') return false;
      event.preventDefault();
      accept();
      return true;
    }
    if (typing) return false;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (editingNow() || event.repeat || editor.state.pending) return true;
      if (event.key.toLowerCase() === 'y' || event.shiftKey) void editor.redo(); else void editor.undo();
      return true;
    }
    if (event.key === 'Delete' && plain && (!session || (session.tool && !toolBusy())) && marked.size) { event.preventDefault(); if (!event.repeat) run('delete-annotation'); return true; }
    if (event.key === 'Delete' && plain && !session && selected.size) { event.preventDefault(); if (!event.repeat) run('delete-view'); return true; }
    if (event.key === 'Enter' && plain && !session && marked.size === 1 && annotationById([...marked][0])?.kind === 'note') { event.preventDefault(); if (!event.repeat) run('edit-note'); return true; }
    if (event.key.toLowerCase() === 'f' && plain && !event.shiftKey) { event.preventDefault(); fit(); return true; }
    return false;
  }

  // ---- Render (after every app render) ------------------------------------------------------------------------------------------------
  function render(state) {
    lastState = state;
    renderTree(state);
    refreshCommands();
    // The document's history was replaced (a project opened in this tab): what was kept for the one before is let go.
    const doc = docKey(state);
    if (doc !== shownDocument) {
      if (shownDocument !== null && !switched) release(shownDocument);
      shownDocument = doc;
      switched = false;
      finishNoteEditor(false);
      if (session) { session = null; panel.hidden = true; }
      forgetSheet();
    }
    if (!active) return;
    showSolid();
    if (session?.broken) { const broken = session.broken; cancelSession(); fail(`${broken} The command was cancelled.`); return; }
    if (session) showPanelMessage(panelLine, panelMessage(state));
    const drawings = committed();
    // The open sheet went away (Undo of New Sheet, a project opened): show another, or none.
    if (sheetId && !drawings.sheets.some((sheet) => sheet.id === sheetId) && !session?.drawings?.sheets.some((sheet) => sheet.id === sheetId)) {
      if (session) { session = null; panel.hidden = true; }
      open(drawings.sheets[0]?.id ?? null);
      return;
    }
    if (!sheetId && drawings.sheets.length) { open(drawings.sheets[0].id); return; }
    // A session over a sheet that changed underneath (Undo while it was open) is ended.
    if (session && session.sheetId && !drawings.sheets.some((sheet) => sheet.id === session.sheetId)) cancelSession();
    selected = new Set([...selected].filter((id) => sheetOf()?.views.some((view) => view.id === id)));
    marked = new Set([...marked].filter((id) => annotationById(id)));
    if (session?.reattach && !annotationById(session.reattach)) endTool();
    want(state);
    redraw();
  }

  function statusText() {
    if (message) return message;
    const status = compute.status();
    if (exporting) return `Exporting ${exporting.format === 'print' ? 'for print' : exporting.format.toUpperCase()} · ${status.busy ? computeText(status) : 'writing…'} · Esc stops`;
    if (status.busy) return `${computeText(status)} · Esc stops`;
    const sheet = sheetOf();
    if (!sheet) return 'Drawing · no sheets · New Drawing makes one';
    if (session?.kind === 'new') return 'New Drawing · choose the sheet size and projection · Enter: OK · Esc: Cancel';
    if (session?.kind === 'sheet') return 'Sheet Settings · Enter: OK · Esc: Cancel';
    if (session?.kind === 'base') return 'Base View · click the sheet to place it · Enter: OK · Esc: Cancel';
    if (session?.kind === 'edit') return 'Edit View · Enter: OK · Esc: Cancel';
    if (session?.kind === 'projected') return session.parent ? `Projected View · click or drag out from the parent to place views (${session.made.length} placed) · Enter: OK · Esc: Cancel` : 'Projected View · click the view to project from';
    if (noteEditor) return 'Note · type its text · Enter keeps it · Esc drops it';
    if (session?.tool) return `${session.kind === 'note' ? 'Note' : session.reattach ? 'Re-attach Dimension' : 'Dimension'} · ${toolPrompt()} · ${toolBusy() ? 'Esc: pick again' : 'Esc or Enter: close the tool'}`;
    const states = [...lastEntries.values()].map((entry) => entry.state);
    const stale = states.filter((state) => state === 'stale' || state === 'waiting').length;
    const noted = Object.keys(lastNotes).length;
    const parts = [`${sheet.name} · ${sheet.views.length === 1 ? '1 view' : `${sheet.views.length} views`}`];
    // A view that sticks out of the paper (the sheet was made smaller, or the view was dragged there) is not printed whole.
    const [w, h] = paperSize(sheet);
    const off = sheet.views.filter((view) => { const box = boxes.get(view.id); return box && (box.min[0] < 0 || box.min[1] < 0 || box.max[0] > w || box.max[1] > h); }).length;
    if (off) parts.push(`${off === 1 ? '1 view goes' : `${off} views go`} off the paper`);
    // Views that failed are the canvas notice's, and what the sheet and its views leave out is said by their notes on the sheet (a
    // failed step's own failure is the canvas notice's too); the line only counts the views with a note.
    if (noted) parts.push(noted === 1 ? '1 view leaves something out (see the note under it)' : `${noted} views leave something out (see the notes under them)`);
    if (stale) parts.push(`${stale} out of date${pausedHash !== null ? ' · Update Views recomputes' : ''}`);
    const annotationCount = annotationsOf(sheet).length;
    if (annotationCount) parts.push(annotationCount === 1 ? '1 dimension or note' : `${annotationCount} dimensions and notes`);
    if (marked.size) {
      const notes = [...marked].every((id) => annotationById(id, sheet)?.kind === 'note');
      parts.push(`${marked.size === 1 ? (notes ? '1 note' : '1 dimension') : `${marked.size} selected`} · drag to move · Delete removes${notes && marked.size === 1 ? ' · double-click or Enter edits its text' : ''}`);
    } else if (selected.size) parts.push(`${selected.size === 1 ? '1 view' : `${selected.size} views`} selected · drag to move · double-click to edit · Delete removes ${deleteViewsText(deleteViewsPlan(sheet, [...selected]))}`);
    else if (sheet.views.length) parts.push('drag a view to move it · double-click to edit it · drag the paper to pan · wheel zooms');
    else parts.push('Base View places the first view');
    return parts.join(' · ');
  }

  // Leaving the document (another tab shown): the workspace closes, its computations stop and no view keeps the lines it showed (the
  // results stay, by their keys, for when the tab is shown again).
  // A note being typed is kept first, in the document it belongs to (document-switching.js calls this while that document is still the one shown).
  function reset() { finishNoteEditor(true); leave({ quiet: true }); sheetId = null; compute.stop(); compute.forget(); forgetSheet(); switched = true; }
  // A document is gone (its tab closed, or a project was opened in its place): its results go with it. `historyId`: editor state's.
  function release(document) {
    const key = typeof document === 'string' ? document : `h${document}`;
    compute.release(key);
    highWater.delete(key);
  }
  // Rebuild from scratch (engine-status.js): the shown document's results were drawn from the bodies before the rebuild, and their keys (the
  // feature list and the view requests) do not change with it, so they go: every view is computed again from the rebuilt model.
  // Sheet and view ids stay as handed out (never reused).
  function rebuilt() { compute.release(docKey()); }

  render(lastState);
  return {
    get active() { return active; },
    get busy() { return compute.status().busy || Boolean(exporting); },
    // A panel is open or a view is being dragged: Undo and Redo wait for it (main.js, keyboard-shortcuts.js).
    get editing() { return editingNow(); },
    popups,
    render,
    key,
    statusText,
    closeMenus,
    enter: (id) => enter(id),
    leave: () => leave(),
    reset,
    release: (historyId) => release(historyId),
    rebuilt: () => rebuilt(),
    run,
    clearMessage() { message = ''; },
    // render.js routing (docs/MESSAGES.md): the open panel ({ kind: 'drawing' } while one is shown), what its line says, and the
    // views that failed for the canvas notice.
    get panelOpen() { return active && Boolean(session); },
    panelMessage: (state) => panelMessage(state),
    failureText: () => (reportedFailure = failureText()),
  };
}
