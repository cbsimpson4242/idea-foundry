// Inspect > Bill of Materials: the panel (bom.js holds the rules, bom-view.js the presentation rules). A non-modal panel that lists
// the model on screen (the accepted model at the timeline marker) and follows it: an edit, Undo / Redo, a moved marker or a material
// change shows at once. It changes nothing in the document and makes no timeline step. Copy CSV puts the bill on the clipboard
// (bom.js bomCsv); where the page may not write the clipboard, the CSV is shown selected for the user to copy.
//
// Two views: docked (a resizable column at the left of the canvas, a sheet along its bottom on a narrow screen) with a compact
// quantity / name / mass list whose rows expand to their details, and Full table (every column, over the canvas). A redraw keeps the
// reader's place and keyboard focus by row identity (bom-view.js resolveRow). Pointing at or focusing a row highlights its visible
// bodies on the canvas through `preview` (the Browser's own hover); Assign material selects the bodies without one and opens
// Modify > Physical Material through `assignMaterial`.
import { billOfMaterials, bomCsv, materialText, plainNumber, typeText } from './bom.js';
import { anchoredScroll, clampDockWidth, dockPlacement, maxDockWidth, missingMaterials, readBomView, resizeByKey, resolveRow, rowBodies, rowStep, rowTokens, shortNotes, topAnchor, writeBomView, DOCK_WIDTH } from './bom-view.js';
import { formatMass } from './materials.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const volumeText = (value) => (Number.isFinite(value) ? `${plainNumber(value, 3)} mm³` : '—');
const bodiesText = (count) => (count === 1 ? '1 body' : `${count} bodies`);

// `state()`: the editor state (mesh, features, metadata, timelinePosition, pending); `bodyName(id)`: how a body is named;
// `area()`: the canvas rectangle the docked view sits in; `preview(bodies)`: highlight these bodies on the canvas ([] clears);
// `assignMaterial(bodies)`: select them and open Physical Material -> { selected, hidden } or null when it cannot start now;
// `storage`: where the view and width are remembered.
export function createBomUI({ state, bodyName = null, area = null, preview = () => {}, assignMaterial = null, storage = globalThis.localStorage }) {
  // A section, not a <dialog>: an open dialog holds the app's keyboard shortcuts (keyboard-shortcuts.js), and this panel must not.
  const panel = document.createElement('section');
  panel.id = 'bom-window';
  panel.className = 'bom-window';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'bom-title');
  panel.hidden = true;
  panel.innerHTML = '<header><h2 id="bom-title">Bill of Materials</h2>'
    + '<button type="button" class="bom-mode" data-act="mode" aria-pressed="false" title="Show every column over the canvas">Full table</button>'
    + '<button type="button" class="bom-close" data-act="close" aria-label="Close Bill of Materials" title="Close (Esc)">×</button></header>'
    + '<p class="bom-scope"></p><div class="bom-missing" role="note" hidden></div>'
    + '<div class="bom-scroll" tabindex="-1"></div>'
    + '<footer><span class="bom-status" role="status" aria-live="polite"></span><button type="button" data-act="copy">Copy CSV</button><button type="button" data-act="close" class="primary">Close</button></footer>'
    + '<div class="bom-fallback-slot"></div>'
    + `<div class="bom-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="bom-window" aria-label="Resize Bill of Materials" aria-valuemin="${DOCK_WIDTH.min}"></div>`;
  document.body.append(panel);
  const part = (selector) => panel.querySelector(selector);
  const scroller = part('.bom-scroll');
  const resizer = part('.bom-resize');
  const isOpen = () => !panel.hidden;
  const view = readBomView(storage);
  let invoker = null;
  let shown = null; // the state fields the panel was drawn from
  let bom = null;
  let fallback = false; // the CSV is shown for copying by hand
  let expanded = new Set(); // row tokens (bom-view.js rowTokens) of the rows whose details are open
  let drawnRows = []; // the rows as last drawn: { key, tokens }
  let drawnRowsBefore = []; // and as drawn before that, while a redraw finds its rows again
  let highlighted = null; // the key of the row highlighted on the canvas

  const canvasArea = () => {
    const rect = (area?.() ?? document.getElementById('viewport')?.getBoundingClientRect()) || null;
    return rect && rect.width > 0 ? rect : { left: 0, top: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
  };
  // Places the docked view (the full table is placed by bom.css alone).
  function layout() {
    panel.dataset.mode = view.mode;
    part('.bom-mode').setAttribute('aria-pressed', String(view.mode === 'full'));
    part('.bom-mode').title = view.mode === 'full' ? 'Back to the docked view beside the canvas' : 'Show every column over the canvas';
    if (view.mode === 'full') { panel.style.cssText = ''; delete panel.dataset.narrow; resizer.hidden = true; return; }
    const rect = canvasArea();
    const spot = dockPlacement(rect, view.width);
    panel.dataset.narrow = String(spot.narrow);
    Object.assign(panel.style, { left: `${spot.left}px`, top: `${spot.top}px`, width: `${spot.width}px`, height: `${spot.height}px` });
    resizer.hidden = spot.narrow;
    resizer.setAttribute('aria-valuemax', String(maxDockWidth(rect.width)));
    resizer.setAttribute('aria-valuenow', String(spot.width));
    resizer.setAttribute('aria-valuetext', `${spot.width} pixels wide`);
  }
  function setWidth(width) {
    view.width = clampDockWidth(width, canvasArea().width);
    layout();
  }

  const isExpanded = (row) => rowTokens(row).some((token) => expanded.has(token));
  const detailId = (row) => `bom-detail-${row.item}`;
  function compactRow(row) {
    const open = isExpanded(row);
    const mass = row.totalMass === null ? '<span class="bom-none">No mass</span>' : esc(formatMass(row.totalMass));
    const notes = shortNotes(row);
    let html = `<tr data-key="${esc(row.key)}" data-kind="${row.kind}" class="bom-row"${row.totalMass === null ? ' data-mass="none"' : ''}>`
      + `<td class="bom-number" data-col="quantity">${row.quantity}</td>`
      + `<th scope="row"><button type="button" class="bom-name" data-act="toggle" data-primary aria-expanded="${open}" aria-controls="${detailId(row)}">${esc(row.name)}</button></th>`
      + `<td class="bom-number" data-col="total-mass">${mass}</td></tr>`;
    if (open) {
      html += `<tr class="bom-detail" id="${detailId(row)}" data-detail-for="${esc(row.key)}"><td colspan="3"><dl>`
        + `<dt>Type</dt><dd>${esc(typeText(row))}</dd><dt>Material</dt><dd>${esc(materialText(row))}</dd>`
        + `<dt>Bodies per unit</dt><dd>${row.bodiesPerUnit}</dd><dt>Unit volume</dt><dd>${esc(volumeText(row.unitVolume))}</dd>`
        + `<dt>Unit mass</dt><dd>${esc(formatMass(row.unitMass))}</dd><dt>Placements</dt><dd>${esc(row.placements.map((placement) => placement.name).join(', '))}</dd>`
        + (notes.length ? `<dt>Notes</dt><dd class="bom-note">${esc(notes.join('. '))}</dd>` : '')
        + `</dl>${row.missingBodies?.length && assignMaterial ? `<button type="button" data-act="assign">Assign material to ${bodiesText(row.missingBodies.length)}…</button>` : ''}</td></tr>`;
    }
    return html;
  }
  function fullRow(row) {
    const notes = shortNotes(row);
    return `<tr data-key="${esc(row.key)}" data-kind="${row.kind}" class="bom-row" tabindex="0" data-primary${row.totalMass === null ? ' data-mass="none"' : ''}>`
      + `<td>${row.item}</td><th scope="row">${esc(row.name)}</th><td>${esc(typeText(row))}</td><td class="bom-number" data-col="quantity">${row.quantity}</td>`
      + `<td>${esc(materialText(row))}</td><td class="bom-number">${esc(volumeText(row.unitVolume))}</td>`
      + `<td class="bom-number" data-col="unit-mass">${esc(formatMass(row.unitMass))}</td><td class="bom-number" data-col="total-mass">${esc(formatMass(row.totalMass))}</td>`
      + `<td class="bom-notes">${esc(row.placements.map((placement) => placement.name).join(', '))}${notes.length ? `<span class="bom-note">${esc(notes.join('. '))}</span>` : ''}`
      + `${row.missingBodies?.length && assignMaterial ? `<button type="button" data-act="assign">Assign material…</button>` : ''}</td></tr>`;
  }
  function tableHtml() {
    const { totals } = bom;
    const total = totals.complete ? formatMass(totals.mass) : `${formatMass(totals.mass)} known`;
    const incomplete = totals.complete ? '' : `<span class="bom-note">Incomplete: ${totals.missing === 1 ? '1 item has' : `${totals.missing} items have`} no mass (see its notes); the total is of the others.</span>`;
    const caption = `<caption class="bom-caption">${totals.items === 1 ? '1 item' : `${totals.items} items`}, ${totals.quantity} placed, ${bodiesText(totals.bodies)}</caption>`;
    if (view.mode === 'full') {
      return `<table class="bom-table">${caption}`
        + '<thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Qty</th><th scope="col">Material</th><th scope="col">Unit volume</th><th scope="col">Unit mass</th><th scope="col">Total mass</th><th scope="col">Placements and notes</th></tr></thead>'
        + `<tbody>${bom.rows.map(fullRow).join('')}</tbody><tfoot><tr><th scope="row" colspan="3">Total</th><td class="bom-number">${totals.quantity}</td><td></td><td></td><td></td><td class="bom-number" data-col="total-mass">${esc(total)}</td>`
        + `<td>${incomplete}</td></tr></tfoot></table>`;
    }
    return `<table class="bom-table bom-compact">${caption}`
      + '<thead><tr><th scope="col" class="bom-number">Qty</th><th scope="col">Name</th><th scope="col" class="bom-number">Mass</th></tr></thead>'
      + `<tbody>${bom.rows.map(compactRow).join('')}</tbody><tfoot><tr><td class="bom-number">${totals.quantity}</td><th scope="row">Total</th><td class="bom-number" data-col="total-mass">${esc(total)}</td></tr>`
      + (incomplete ? `<tr class="bom-incomplete"><td colspan="3">${incomplete}</td></tr>` : '') + '</tfoot></table>';
  }

  // Where the reader is before a redraw: the row at the top of the list and the focused control (its row and role).
  function remember() {
    const top = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const rows = [...scroller.querySelectorAll('tr.bom-row')].map((tr) => { const r = tr.getBoundingClientRect(); return { key: tr.dataset.key, top: r.top - top, bottom: r.bottom - top }; });
    const active = document.activeElement;
    const row = panel.contains(active) ? active.closest?.('tr[data-key], tr[data-detail-for]') : null;
    const focus = !panel.contains(active) ? null
      : row ? { key: row.dataset.key ?? row.dataset.detailFor, act: active.dataset.act ?? (active === row ? 'row' : null) }
        : active === scroller ? { scroller: true } : active.dataset?.act ? { act: active.dataset.act, outside: true } : null;
    return { anchor: topAnchor(rows, scroller.scrollTop), focus };
  }
  function restore({ anchor, focus }) {
    const rowEl = (row) => (row ? scroller.querySelector(`tr.bom-row[data-key="${CSS.escape(row.key)}"]`) : null);
    if (anchor) {
      const target = rowEl(resolveRow(anchor.key, drawnRowsBefore, bom.rows));
      if (target) {
        const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
        scroller.scrollTop = anchoredScroll(top, anchor.offset, scroller.scrollHeight - scroller.clientHeight);
      }
    }
    if (!focus) return;
    let next = null;
    if (focus.outside) next = part(`[data-act="${focus.act}"]:not([disabled])`);
    else if (focus.key !== undefined) {
      const tr = rowEl(resolveRow(focus.key, drawnRowsBefore, bom.rows));
      if (tr) {
        const detail = focus.act === 'assign' ? scroller.querySelector(`[data-detail-for="${CSS.escape(tr.dataset.key)}"] [data-act="assign"]`) ?? tr.querySelector('[data-act="assign"]') : null;
        next = detail ?? (tr.matches('[data-primary]') ? tr : tr.querySelector('[data-primary]'));
      }
    }
    (next ?? scroller).focus({ preventScroll: true });
  }

  function drawScope(current) {
    const rolled = current.timelinePosition < current.features.length;
    part('.bom-scope').innerHTML = `${rolled ? `The model at the timeline marker (step ${current.timelinePosition} of ${current.features.length}): later steps are not included.` : 'The whole model.'} One row per component and its instances, per linked part and save, and per body outside components. Mass is the exact volume times the physical material's density.${current.pending ? ' <strong>Updating…</strong>' : ''}`;
  }
  function drawTable(current) {
    const before = remember();
    drawnRowsBefore = drawnRows;
    bom = billOfMaterials({ mesh: current.mesh, features: current.features, metadata: current.metadata, bodyName });
    // Open details follow their rows; tokens of rows that are gone are dropped.
    expanded = new Set(bom.rows.filter(isExpanded).flatMap(rowTokens));
    scroller.innerHTML = bom.empty ? '<p class="bom-empty">The model has no bodies.</p>' : tableHtml();
    const missing = missingMaterials(bom);
    const note = part('.bom-missing');
    note.hidden = !missing;
    note.innerHTML = missing ? `<span>${esc(missing.text)}</span>${assignMaterial ? `<button type="button" data-act="assign-all">Assign material to ${bodiesText(missing.bodies.length)}…</button>` : ''}` : '';
    part('[data-act="copy"]').disabled = bom.empty;
    part('.bom-fallback-slot').innerHTML = fallback ? `<label class="bom-fallback">CSV (select and copy)<textarea readonly rows="6">${esc(bomCsv(bom))}</textarea></label>` : '';
    restore(before);
    drawnRows = bom.rows.map((row) => ({ key: row.key, tokens: rowTokens(row) }));
    // A highlighted row follows its identity (its key, or a placement it keeps); one that is gone takes its highlight with it.
    if (highlighted !== null) {
      const old = new Set(drawnRowsBefore.find((row) => row.key === highlighted)?.tokens ?? [`k:${highlighted}`]);
      highlight(bom.rows.find((row) => rowTokens(row).some((token) => old.has(token))) ?? null);
    }
    // The test hook: the rows as the panel shows them.
    panel.dataset.bom = JSON.stringify({ rows: bom.rows.map(({ item, name, kind, quantity, bodiesPerUnit, materials, unitVolume, unitMass, totalMass, part: linked, instances }) => ({ item, name, kind, quantity, bodiesPerUnit, materials, unitVolume, unitMass, totalMass, instances, ...(linked ? { version: linked.version } : {}) })), totals: bom.totals });
  }

  function highlight(row) {
    const key = row?.key ?? null;
    highlighted = key;
    if (key === null) delete panel.dataset.highlight; else panel.dataset.highlight = key;
    preview(row ? rowBodies(row) : []);
  }
  const rowOf = (element) => {
    const tr = element?.closest?.('tr[data-key], tr[data-detail-for]');
    const key = tr?.dataset.key ?? tr?.dataset.detailFor;
    return key === undefined ? null : bom?.rows.find((row) => row.key === key) ?? null;
  };

  const modelChanged = (current) => !shown || shown.mesh !== current.mesh || shown.metadata !== current.metadata || shown.features !== current.features || shown.timelinePosition !== current.timelinePosition;
  function sync(current = state()) {
    if (!isOpen() || !current) return;
    const table = modelChanged(current);
    if (!table && shown.pending === current.pending) return;
    shown = { mesh: current.mesh, metadata: current.metadata, features: current.features, timelinePosition: current.timelinePosition, pending: current.pending };
    drawScope(current);
    if (table) drawTable(current);
  }
  function redraw() { shown = null; sync(); }
  function open(from = document.activeElement) {
    invoker = from;
    fallback = false;
    shown = null;
    panel.hidden = false;
    layout();
    sync();
    part('[data-act="copy"]:not([disabled])')?.focus() ?? part('.bom-close')?.focus();
  }
  function close() {
    if (!isOpen()) return;
    highlight(null);
    panel.hidden = true;
    scroller.replaceChildren();
    part('.bom-fallback-slot').replaceChildren();
    shown = null;
    bom = null;
    drawnRows = [];
    delete panel.dataset.bom;
    if (invoker?.isConnected) invoker.focus();
  }
  const say = (text) => { part('.bom-status').textContent = text; };
  async function copy() {
    if (!bom || bom.empty) return;
    const text = bomCsv(bom);
    const lines = bom.rows.length === 1 ? '1 row' : `${bom.rows.length} rows`;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      say(`Copied ${lines} as CSV`);
    } catch {
      fallback = true;
      redraw();
      const area = part('.bom-fallback textarea');
      area?.focus();
      area?.select();
      say('The browser did not allow copying: the CSV is selected below, copy it with Ctrl+C');
    }
  }
  function assign(bodies) {
    if (!assignMaterial || !bodies.length) return;
    const result = assignMaterial(bodies);
    if (!result) { say('Physical Material cannot start now: finish the current command first.'); return; }
    const hidden = result.hidden ? ` ${bodiesText(result.hidden)} hidden: show ${result.hidden === 1 ? 'it' : 'them'} to include ${result.hidden === 1 ? 'it' : 'them'}.` : '';
    say(result.selected ? `Selected ${bodiesText(result.selected)} without a material: pick one in Physical Material.${hidden}` : `Nothing selected.${hidden}`);
  }
  function setMode(mode) {
    if (view.mode === mode) return;
    view.mode = mode;
    writeBomView(storage, view);
    layout();
    redraw();
  }

  panel.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    const act = button.dataset.act;
    if (act === 'close') close();
    else if (act === 'copy') void copy();
    else if (act === 'mode') setMode(view.mode === 'full' ? 'dock' : 'full');
    else if (act === 'assign-all') assign(missingMaterials(bom)?.bodies ?? []);
    else if (act === 'assign') assign(rowOf(button)?.missingBodies ?? []);
    else if (act === 'toggle') {
      const row = rowOf(button);
      if (!row) return;
      const tokens = rowTokens(row);
      if (isExpanded(row)) for (const token of tokens) expanded.delete(token); else for (const token of tokens) expanded.add(token);
      redraw();
    }
  });
  // Pointing at or focusing a row highlights its bodies; leaving the rows clears it.
  scroller.addEventListener('pointerover', (event) => { const row = rowOf(event.target); if (row && row.key !== highlighted) highlight(row); });
  scroller.addEventListener('pointerleave', () => highlight(scroller.contains(document.activeElement) ? rowOf(document.activeElement) : null));
  scroller.addEventListener('focusin', (event) => { const row = rowOf(event.target); if (row && row.key !== highlighted) highlight(row); });
  scroller.addEventListener('focusout', (event) => { if (!scroller.contains(event.relatedTarget) && !scroller.matches(':hover')) highlight(null); });
  // Esc closes the panel; Ctrl+C in the CSV text is the browser's own copy. Up / Down / Home / End move between rows. Other keys reach
  // the app (Undo, Redo, the timeline).
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.target.closest('textarea')) { event.stopPropagation(); return; }
    if (event.target === resizer) {
      const width = resizeByKey(view.width, canvasArea().width, event);
      if (width === null) return;
      event.preventDefault(); event.stopPropagation();
      setWidth(width);
      writeBomView(storage, view);
      return;
    }
    if (!event.target.matches('[data-primary]') || event.ctrlKey || event.metaKey || event.altKey) return;
    const primaries = [...scroller.querySelectorAll('[data-primary]')];
    const at = rowStep(primaries.indexOf(event.target), primaries.length, event.key);
    if (at === null) return;
    event.preventDefault(); event.stopPropagation();
    primaries[at].focus();
    primaries[at].scrollIntoView({ block: 'nearest' });
  });
  // Dragging the handle resizes the docked view.
  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    resizer.setPointerCapture?.(event.pointerId);
    const from = { x: event.clientX, width: view.width };
    const move = (e) => setWidth(from.width + e.clientX - from.x);
    const end = () => { resizer.removeEventListener('pointermove', move); resizer.removeEventListener('pointerup', end); resizer.removeEventListener('pointercancel', end); writeBomView(storage, view); };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', end);
    resizer.addEventListener('pointercancel', end);
  });
  // The docked view follows the canvas (window resize, browser zoom, the Browser panel's width).
  const relayout = () => { if (isOpen()) layout(); };
  window.addEventListener('resize', relayout);
  if (typeof ResizeObserver === 'function') {
    const target = document.getElementById('viewport');
    if (target) new ResizeObserver(relayout).observe(target);
  }

  return { open, close, sync, copy, get active() { return isOpen(); }, get bill() { return bom; }, get view() { return { ...view }; }, setMode };
}
