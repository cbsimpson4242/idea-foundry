// The sketch Text tool (Fusion: Sketch > Create > Text): its panel, placement, live preview and Edit Text, and the screen paths of
// texts in the sketch being drawn. The model is sketch-text.js and sketch-text-edit.js; sketch-ui.js hosts this module.
//
// Placing: with the Text tool a click on the sketch (object snaps apply: an existing point is shared, a point on a curve is held
// there) opens the panel with a live preview at that point; another click moves it. Editing: a double-click on a text, Edit Text
// in its context menu (right-click), or the panel's Edit Text button for the selected text reopens the panel with its values.
// The panel's OK (Enter in a field, Ctrl+Enter in the text box) adds the text, or its changes, to the sketch as one draft Undo
// step; Cancel (Esc) leaves the sketch as it was. The Height field takes numbers, parameters and expressions, kept in the sketch as
// `text.<id>.height` (parameters.js), like a dimension's.
import { readField } from './expression-field.js';
import { withExpression } from './parameters.js';
import { addConstraint } from './sketch-solver.js';
import { snapSpecs } from './sketch-infer.js';
import { entityOf } from './sketch-model.js';
import { distance } from './sketch-geometry.js';
import { screenPath } from './sketch-screen-path.js';
import { showFailure } from './failure-view.js';
import { frameOf } from './frames.js';
import { FONTS, H_ALIGN, V_ALIGN, familyOf, fontFile, hasStyle, isText, textGeometry, textHeightPath } from './sketch-text.js';
import { onFontsChanged, requestFont } from './sketch-text-fonts.js';
import { TEXT_DEFAULTS, createText, textAngle, updateText } from './sketch-text-edit.js';

const H_LABELS = { left: 'Left', center: 'Center', right: 'Right' };
const V_LABELS = { bottom: 'Bottom', middle: 'Middle', top: 'Top' };
const round = (value) => String(Number(Number(value).toFixed(6)));

const PANEL = `
  <header><span aria-hidden="true">&#8722;</span> <span id="sketch-text-title">TEXT</span></header>
  <label class="panel-row sketch-text-string"><span class="row-label">Text</span><textarea id="sketch-text-string" rows="3" aria-label="Text string" spellcheck="false" placeholder="Type the text"></textarea></label>
  <div class="panel-row"><span class="row-label">Font</span><select id="sketch-text-font" aria-label="Font">${FONTS.map((f) => `<option value="${f.family}">${f.label}</option>`).join('')}</select></div>
  <div class="panel-row"><span class="row-label">Height</span><span class="field"><input id="sketch-text-height" aria-label="Text height" type="text" inputmode="decimal" data-expression="" data-unit="mm" title="Height of a capital letter: a number, a parameter or an expression"><span class="unit">mm</span></span></div>
  <div class="panel-row"><span class="row-label">Angle</span><span class="field"><input id="sketch-text-angle" aria-label="Text angle" type="text" inputmode="decimal" data-expression="" data-unit="deg" title="Direction of the baseline from the sketch X axis"><span class="unit">deg</span></span></div>
  <div class="panel-row"><span class="row-label">Style</span><span class="sketch-text-toggles"><label><input id="sketch-text-bold" type="checkbox"> Bold</label><label><input id="sketch-text-italic" type="checkbox"> Italic</label></span></div>
  <div class="panel-row"><span class="row-label">Horizontal</span><select id="sketch-text-halign" aria-label="Horizontal alignment">${H_ALIGN.map((v) => `<option value="${v}">${H_LABELS[v]}</option>`).join('')}</select></div>
  <div class="panel-row"><span class="row-label">Vertical</span><select id="sketch-text-valign" aria-label="Vertical alignment">${V_ALIGN.map((v) => `<option value="${v}">${V_LABELS[v]}</option>`).join('')}</select></div>
  <div class="panel-row"><span class="row-label">Flip</span><label><input id="sketch-text-mirror" type="checkbox"> Mirror</label></div>
  <p id="sketch-text-hint" class="row-hint"></p>
  <p id="sketch-text-error" class="panel-error" role="alert" hidden></p>
  <footer><button id="sketch-text-ok" class="primary" type="button">OK</button><button id="sketch-text-cancel" type="button">Cancel</button></footer>`;

// `host` (sketch-ui.js): sketch() the draft's sketch (without the preview), draft() the draft, plane() the sketch plane,
// construction() whether new geometry is construction, project(world) a screen point, pending() whether the editor is busy,
// redraw() refreshes the sketch display, committed(id) after OK.
export function createSketchTextUI({ container, anchor, host }) {
  const panel = document.createElement('section');
  panel.id = 'sketch-text-panel'; panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', 'Text'); panel.hidden = true;
  panel.innerHTML = PANEL;
  anchor.after(panel);
  const $ = (id) => panel.querySelector('#sketch-text-' + id);
  const fields = { text: $('string'), font: $('font'), height: $('height'), angle: $('angle'), bold: $('bold'), italic: $('italic'), halign: $('halign'), valign: $('valign'), mirror: $('mirror') };
  const ok = $('ok'), cancelButton = $('cancel'), errorLine = $('error'), hint = $('hint'), title = $('title');
  // The open panel: the text being edited (null: a new one), the sketch it changes, where a new one goes, and the last preview.
  let session = null, scheduled = 0;
  // A new text starts with the values of the last one placed (except its string), as Fusion keeps them.
  let lastValues = { font: TEXT_DEFAULTS.font, height: String(TEXT_DEFAULTS.height), bold: false, italic: false, halign: TEXT_DEFAULTS.halign, valign: TEXT_DEFAULTS.valign, mirror: false };

  const texts = () => ({ text: fields.text.value, font: fields.font.value, height: fields.height.value, angle: fields.angle.value, bold: fields.bold.checked, italic: fields.italic.checked, halign: fields.halign.value, valign: fields.valign.value, mirror: fields.mirror.checked });
  function load(values) {
    fields.text.value = values.text ?? ''; fields.font.value = values.font; fields.height.value = values.height; fields.angle.value = values.angle;
    fields.bold.checked = Boolean(values.bold); fields.italic.checked = Boolean(values.italic); fields.halign.value = values.halign; fields.valign.value = values.valign; fields.mirror.checked = Boolean(values.mirror);
  }
  // The family offers Bold / Italic only where it has the style (B612 Mono is Regular only).
  function styles() {
    const font = fields.font.value, family = familyOf(font);
    const can = { bold: hasStyle(font, true, false) || hasStyle(font, true, true), italic: hasStyle(font, false, true) || hasStyle(font, true, true) };
    for (const [key, input] of [['bold', fields.bold], ['italic', fields.italic]]) {
      if (!can[key]) input.checked = false;
      input.disabled = !can[key] || host.pending();
      input.closest('label').title = can[key] ? '' : `${family?.family ?? 'This font'} has no ${key} style.`;
    }
    if (fields.bold.checked && fields.italic.checked && !hasStyle(font, true, true)) fields.italic.checked = false;
  }

  // The preview: { ok, sketch, id } or { ok: false, error }.
  function build() {
    if (!session) return null;
    const t = texts();
    if (!t.text.trim()) return { ok: false, error: '', empty: true };
    const height = readField(t.height, 'mm');
    if (height.error) return { ok: false, error: `Height: ${height.error}` };
    if (!Number.isFinite(height.value)) return { ok: false, error: 'Type the text height.' };
    const angle = readField(t.angle, 'deg');
    if (angle.error) return { ok: false, error: `Angle: ${angle.error}` };
    if (!Number.isFinite(angle.value)) return { ok: false, error: 'Type the text angle.' };
    const values = { text: t.text, font: t.font, height: height.value, bold: t.bold, italic: t.italic, halign: t.halign, valign: t.valign, mirror: t.mirror };
    let r;
    if (session.id === null) {
      r = createText(session.base, { at: session.at, point: session.point, angle: angle.value, construction: host.construction(), ...values });
      // A point placed on a curve, a midpoint or an intersection stays there (sketch-infer.js), as a drawn point does.
      if (r.ok) for (const spec of snapSpecs(session.snap, entityOf(r.sketch, r.line).a)) { const c = addConstraint(r.sketch, spec); if (c.ok) r = { ...r, sketch: c.sketch }; }
    } else {
      // The angle goes through the solver only when it was changed (constraints on the baseline may hold it).
      r = updateText(session.base, session.id, values, { angle: t.angle.trim() === session.angleText.trim() ? null : angle.value });
    }
    if (!r.ok) return r;
    return { ...r, sketch: withExpression(r.sketch, textHeightPath(r.id), t.height) };
  }
  function rebuild() {
    if (scheduled) { cancelAnimationFrame(scheduled); scheduled = 0; }
    if (!session) return;
    session.preview = build();
    render();
    host.redraw();
  }
  // Typing coalesces to one preview a frame.
  const schedule = () => { if (!scheduled) scheduled = requestAnimationFrame(() => { scheduled = 0; rebuild(); }); };

  function render() {
    if (!session) { panel.hidden = true; return; }
    panel.hidden = false;
    title.textContent = session.id === null ? 'TEXT' : `EDIT TEXT ${session.id}`;
    styles();
    const preview = session.preview;
    showFailure(errorLine, preview && !preview.ok ? preview.error : '', { command: 'sketch' });
    ok.disabled = !preview?.ok || host.pending();
    hint.textContent = session.id === null ? 'Click on the sketch to move the text · Ctrl+Enter: OK · Esc: Cancel' : 'Ctrl+Enter: OK · Esc: Cancel';
    container.dataset.sketchText = JSON.stringify({ id: session.id, ok: Boolean(preview?.ok), error: preview?.error ?? '' });
  }

  function openPanel(next, values) {
    session = next;
    load(values);
    rebuild();
    fields.text.focus();
    fields.text.select();
  }
  // A click with the Text tool at `p` (with what it snapped to): opens the panel there, or moves the new text being placed.
  function place(p, snap = null) {
    if (session && session.id !== null) return;
    const base = session?.base ?? host.sketch();
    // Snapped onto an existing point (a vertex or a centre): the text's anchor is that point.
    const shared = snap && ['point', 'center'].includes(snap.kind) ? base.points.find((q) => distance([q.u, q.v], p) < 1e-9) : null;
    const where = { at: p, point: shared?.id ?? null, snap: shared ? null : snap };
    if (session) { Object.assign(session, where); rebuild(); fields.text.focus(); return; }
    openPanel({ id: null, base, angleText: '0', preview: null, ...where }, { text: '', angle: '0', ...lastValues });
  }
  // Reopens the panel for the text `id` of the sketch being drawn.
  function edit(id) {
    const base = host.sketch(), entity = entityOf(base, id);
    if (!isText(entity) || host.pending()) return false;
    if (session) close();
    const angleText = round(textAngle(base, id));
    openPanel({ id, base, angleText, preview: null }, {
      text: entity.text, font: entity.font, height: base.expressions?.[textHeightPath(id)] ?? round(entity.height), angle: angleText,
      bold: entity.bold, italic: entity.italic, halign: entity.halign, valign: entity.valign, mirror: entity.mirror,
    });
    return true;
  }
  function close() {
    if (scheduled) { cancelAnimationFrame(scheduled); scheduled = 0; }
    session = null; panel.hidden = true; delete container.dataset.sketchText;
  }
  function cancel() {
    if (!session) return false;
    close(); host.redraw(); container.focus({ preventScroll: true });
    return true;
  }
  // OK: the preview into the draft as one Undo step. -> whether it was added (false keeps the panel open with the reason).
  function commit() {
    if (!session || host.pending()) return false;
    rebuild();
    const preview = session.preview;
    if (!preview?.ok) { if (preview?.empty) { session.preview = { ok: false, error: 'Type the text to place.' }; render(); } return false; }
    try { host.draft().replace(preview.sketch); } catch (error) { session.preview = { ok: false, error: error.message }; render(); return false; }
    const t = texts();
    lastValues = { font: t.font, height: t.height, bold: t.bold, italic: t.italic, halign: t.halign, valign: t.valign, mirror: t.mirror };
    const id = preview.id;
    close();
    host.committed(id);
    container.focus({ preventScroll: true });
    return true;
  }

  // A font arrives while the panel waits for it (a preview says "still loading"): the preview is built again.
  onFontsChanged(() => { if (session) schedule(); });
  // The Text tool was chosen: its font starts loading before the first click (sketch-text-font-loader.js).
  function prepare() {
    const values = { ...TEXT_DEFAULTS, ...lastValues };
    requestFont(fontFile(values.font, Boolean(values.bold), Boolean(values.italic)));
  }

  for (const input of Object.values(fields)) input.addEventListener(input.type === 'checkbox' || input.tagName === 'SELECT' ? 'change' : 'input', schedule);
  fields.font.addEventListener('change', styles);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    if (event.key !== 'Enter' || event.target.tagName === 'BUTTON') return;
    // Enter in the text box starts a new line; Ctrl+Enter (or Enter in any other field) is OK.
    if (event.target === fields.text && !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault(); event.stopPropagation();
    commit();
  });
  panel.addEventListener('pointerdown', (event) => event.stopPropagation());
  ok.addEventListener('click', () => commit());
  cancelButton.addEventListener('click', () => cancel());

  // ---- The context menu of a text (right-click): Edit Text, Delete --------------------------------------------------------------
  const menu = document.createElement('div');
  menu.id = 'sketch-text-menu'; menu.className = 'sk-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Sketch text'); menu.hidden = true;
  menu.innerHTML = '<button role="menuitem" type="button" data-text-menu="edit">Edit Text</button><button role="menuitem" type="button" data-text-menu="delete">Delete</button>';
  container.append(menu);
  let menuFor = null;
  const closeMenu = () => { if (!menu.hidden) { menu.hidden = true; menuFor = null; } };
  function contextMenu(event, id) {
    event.preventDefault(); event.stopPropagation();
    const box = container.getBoundingClientRect();
    menuFor = id; menu.hidden = false;
    menu.style.left = `${Math.min(event.clientX - box.left, box.width - 140)}px`; menu.style.top = `${Math.min(event.clientY - box.top, box.height - 70)}px`;
    menu.querySelector('button').focus({ preventScroll: true });
  }
  menu.addEventListener('pointerdown', (event) => event.stopPropagation());
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-text-menu]'), id = menuFor;
    closeMenu();
    if (!item || !id) return;
    if (item.dataset.textMenu === 'edit') edit(id); else host.remove(id);
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll('button')], at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { closeMenu(); container.focus({ preventScroll: true }); } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); else return;
    event.preventDefault(); event.stopPropagation();
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.contains(event.target)) closeMenu(); }, true);

  // ---- Drawing the sketch being drawn ----------------------------------------------------------------------------------------------
  // A text's outline on screen, re-projected only when the text or the view changed (a sketch is redrawn on every pointer move).
  const outlines = new Map();
  const worldPoints = (frame, points) => { const out = new Float64Array(points.length * 3); points.forEach(([u, v], i) => { for (let a = 0; a < 3; a++) out[i * 3 + a] = frame.origin[a] + frame.right[a] * u + frame.up[a] * v; }); return out; };
  function outlinePath(s, entity, view) {
    const geometry = textGeometry(s, entity), plane = host.plane();
    const known = outlines.get(entity.id);
    if (known && known.geometry === geometry && known.view === view && known.plane === plane) return known.d;
    const frame = frameOf(plane);
    const d = geometry.contours.map((c) => screenPath(worldPoints(frame, c.polygon), true, host.project)).join(' ');
    outlines.set(entity.id, { geometry, view, plane, d });
    if (outlines.size > 256) outlines.delete(outlines.keys().next().value);
    return d;
  }
  // The text's frame (its layout box) on screen: what picks the text in the sketch being drawn.
  function framePath(s, entity) {
    const corners = textGeometry(s, entity).corners;
    if (!corners) return '';
    const frame = frameOf(host.plane());
    return screenPath(worldPoints(frame, corners), true, host.project);
  }
  // A second press on the same text soon after the first is a double-click (the first redraws the layer, so the browser's own
  // dblclick never reaches one element).
  let lastPress = null;
  function doublePress(id) {
    const now = performance.now();
    const twice = lastPress && lastPress.id === id && now - lastPress.at < 450;
    lastPress = twice ? null : { id, at: now };
    return Boolean(twice);
  }

  return {
    get open() { return Boolean(session); },
    get editing() { return session?.id ?? null; },
    // The sketch to show while the panel is open: the preview, or (when it is refused) the sketch as it was.
    get shown() { return session ? (session.preview?.ok ? session.preview.sketch : session.base) : null; },
    owns: (target) => panel.contains(target) || menu.contains(target),
    // Closes the panel without a redraw (the host is ending the tool or the sketch and redraws itself).
    dismiss: close,
    place, edit, cancel, commit, render, contextMenu, closeMenu, outlinePath, framePath, doublePress, prepare,
  };
}
