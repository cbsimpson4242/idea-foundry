// Inspect > Bill of Materials: the panel (bom.js holds the rules). A non-modal panel over the canvas that lists the model on screen
// (the accepted model at the timeline marker) and follows it: an edit, Undo / Redo, a moved marker or a material change shows at
// once. It changes nothing in the document and makes no timeline step. Copy CSV puts the bill on the clipboard (bom.js bomCsv);
// where the page may not write the clipboard, the CSV is shown selected for the user to copy.
import { billOfMaterials, bomCsv, materialText, plainNumber, typeText } from './bom.js';
import { formatMass } from './materials.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const volumeText = (value) => (Number.isFinite(value) ? `${plainNumber(value, 3)} mm³` : '—');

// `state()`: the editor state (mesh, features, metadata, timelinePosition, pending); `bodyName(id)`: how a body is named.
export function createBomUI({ state, bodyName = null }) {
  // A section, not a <dialog>: an open dialog holds the app's keyboard shortcuts (keyboard-shortcuts.js), and this panel must not.
  const panel = document.createElement('section');
  panel.id = 'bom-window';
  panel.className = 'bom-window';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'bom-title');
  panel.hidden = true;
  document.body.append(panel);
  const isOpen = () => !panel.hidden;
  let invoker = null;
  let shown = null; // the state fields the panel was drawn from
  let bom = null;
  let fallback = false; // the CSV is shown for copying by hand

  function draw(current) {
    bom = billOfMaterials({ mesh: current.mesh, features: current.features, metadata: current.metadata, bodyName });
    const rolled = current.timelinePosition < current.features.length;
    const { totals } = bom;
    const rows = bom.rows.map((row) => `<tr data-key="${esc(row.key)}" data-kind="${row.kind}">`
      + `<td>${row.item}</td><th scope="row">${esc(row.name)}</th><td>${esc(typeText(row))}</td><td class="bom-number" data-col="quantity">${row.quantity}</td>`
      + `<td>${esc(materialText(row))}</td><td class="bom-number">${esc(volumeText(row.unitVolume))}</td>`
      + `<td class="bom-number" data-col="unit-mass">${esc(formatMass(row.unitMass))}</td><td class="bom-number" data-col="total-mass">${esc(formatMass(row.totalMass))}</td>`
      + `<td class="bom-notes">${esc(row.placements.map((placement) => placement.name).join(', '))}${row.notes.length ? `<span class="bom-note">${esc(row.notes.join('. '))}</span>` : ''}</td></tr>`).join('');
    const total = totals.complete ? formatMass(totals.mass) : `${formatMass(totals.mass)} known`;
    panel.innerHTML = `<header><h2 id="bom-title">Bill of Materials</h2><button type="button" class="bom-close" data-act="close" aria-label="Close Bill of Materials" title="Close (Esc)">×</button></header>`
      + `<p class="bom-scope">${rolled ? `The model at the timeline marker (step ${current.timelinePosition} of ${current.features.length}): later steps are not included.` : 'The whole model.'} One row per component and its instances, per linked part and save, and per body outside components. Mass is the exact volume times the physical material's density.${current.pending ? ' <strong>Updating…</strong>' : ''}</p>`
      + (bom.empty ? '<p class="bom-empty">The model has no bodies.</p>' : `<div class="bom-scroll"><table class="bom-table"><caption class="bom-caption">${totals.items === 1 ? '1 item' : `${totals.items} items`}, ${totals.quantity} placed, ${totals.bodies === 1 ? '1 body' : `${totals.bodies} bodies`}</caption>`
        + '<thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Qty</th><th scope="col">Material</th><th scope="col">Unit volume</th><th scope="col">Unit mass</th><th scope="col">Total mass</th><th scope="col">Placements and notes</th></tr></thead>'
        + `<tbody>${rows}</tbody><tfoot><tr><th scope="row" colspan="3">Total</th><td class="bom-number">${totals.quantity}</td><td></td><td></td><td></td><td class="bom-number" data-col="total-mass">${esc(total)}</td>`
        + `<td>${totals.complete ? '' : `<span class="bom-note">Incomplete: ${totals.missing === 1 ? '1 item has' : `${totals.missing} items have`} no mass (see its notes); the total is of the others.</span>`}</td></tr></tfoot></table></div>`)
      + `<footer><span class="bom-status" role="status" aria-live="polite"></span><button type="button" data-act="copy" ${bom.empty ? 'disabled' : ''}>Copy CSV</button><button type="button" data-act="close" class="primary">Close</button></footer>`
      + (fallback ? `<label class="bom-fallback">CSV (select and copy)<textarea readonly rows="6">${esc(bomCsv(bom))}</textarea></label>` : '');
    // The test hook: the rows as the panel shows them.
    panel.dataset.bom = JSON.stringify({ rows: bom.rows.map(({ item, name, kind, quantity, bodiesPerUnit, materials, unitVolume, unitMass, totalMass, part, instances }) => ({ item, name, kind, quantity, bodiesPerUnit, materials, unitVolume, unitMass, totalMass, instances, ...(part ? { version: part.version } : {}) })), totals });
  }

  const sameAs = (current) => shown && shown.mesh === current.mesh && shown.metadata === current.metadata && shown.features === current.features && shown.timelinePosition === current.timelinePosition && shown.pending === current.pending;
  function sync(current = state()) {
    if (!isOpen() || !current || sameAs(current)) return;
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset?.act ?? null : null;
    shown = { mesh: current.mesh, metadata: current.metadata, features: current.features, timelinePosition: current.timelinePosition, pending: current.pending };
    draw(current);
    if (focused) panel.querySelector(`[data-act="${focused}"]`)?.focus();
  }
  function open(from = document.activeElement) {
    invoker = from;
    fallback = false;
    shown = null;
    panel.hidden = false;
    sync();
    panel.querySelector('[data-act="copy"]:not([disabled])')?.focus() ?? panel.querySelector('.bom-close')?.focus();
  }
  function close() {
    if (!isOpen()) return;
    panel.hidden = true;
    panel.replaceChildren();
    shown = null;
    delete panel.dataset.bom;
    if (invoker?.isConnected) invoker.focus();
  }
  const say = (text) => { const status = panel.querySelector('.bom-status'); if (status) status.textContent = text; };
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
      shown = null;
      sync();
      const area = panel.querySelector('.bom-fallback textarea');
      area?.focus();
      area?.select();
      say('The browser did not allow copying: the CSV is selected below, copy it with Ctrl+C');
    }
  }
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    if (button.dataset.act === 'close') close();
    else if (button.dataset.act === 'copy') void copy();
  });
  // Esc closes the panel; Ctrl+C in the CSV text is the browser's own copy. Other keys reach the app (Undo, Redo, the timeline).
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.target.closest('textarea')) event.stopPropagation();
  });

  return { open, close, sync, copy, get active() { return isOpen(); }, get bill() { return bom; } };
}
