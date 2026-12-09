// Browser > Joints: every joint, as-built joint, joint origin, rigid group and motion link of the document (rolled-back, suppressed
// and broken ones too, so they can be repaired), with an eye for the canvas glyph, the step's status, and an actions menu: Edit,
// Drive Joints, Edit Joint Limits, Suppress / Unsuppress, Rename, Delete. Every action is the timeline's own (one Undo step each).
import { dofsOf, isAssemblyFeature, isJoint } from './joint-math.js';

const esc = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ICONS = { joint: 'i-joint', 'joint-origin': 'i-joint-origin', 'rigid-group': 'i-rigid-group', 'motion-link': 'i-motion-link' };

export function createAssembleBrowser({ editor, folder, assemble, displayName, edit, drive, limits, rename, remove, changed }) {
  const menu = document.createElement('div');
  menu.id = 'joint-menu'; menu.hidden = true; menu.setAttribute('role', 'menu'); document.body.append(menu);
  let signature = '';
  const state = () => editor.state;
  const locked = () => state().pending || Boolean(state().draft);

  function render() {
    const current = state();
    const rows = current.features.map((feature, index) => ({ feature, index })).filter(({ feature }) => isAssemblyFeature(feature));
    folder.hidden = rows.length === 0;
    const eyeAll = folder.querySelector('.eye-button');
    if (eyeAll) eyeAll.setAttribute('aria-pressed', String(!assemble.allGlyphsHidden));
    const next = JSON.stringify([rows.map(({ feature, index }) => [feature.id, feature.type, displayName(current.features, feature.id), current.featureStates[index]?.status, current.featureStates[index]?.error, assemble.isGlyphHidden(feature.id)]),
      assemble.selectedJoint, locked(), assemble.allGlyphsHidden]);
    if (next === signature) return;
    signature = next;
    folder.parentElement.querySelectorAll('.joint-row').forEach((row) => row.remove());
    let after = folder;
    for (const { feature, index } of rows) {
      const status = current.featureStates[index]?.status ?? 'active';
      const error = current.featureStates[index]?.error ?? '';
      const name = displayName(current.features, feature.id);
      const item = document.createElement('li');
      item.className = 'tree-row depth-2 joint-row';
      item.dataset.joint = feature.id;
      item.dataset.status = status;
      item.dataset.selected = String(assemble.selectedJoint === feature.id);
      const glyph = isJoint(feature) || feature.type === 'joint-origin';
      item.innerHTML = (glyph ? `<button type="button" class="eye-button" data-act="eye" aria-pressed="${!assemble.isGlyphHidden(feature.id)}" aria-label="${esc(name)} glyph visibility" title="Show or hide the glyph of ${esc(name)}"><svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg></button>` : '<span class="eye-spacer" aria-hidden="true"></span>')
        + `<button type="button" class="plane-row joint-name" data-act="select" title="${esc(error ? `${name}: ${error}` : `${name}: click to select or use it; double-click to edit`)}"><svg class="icon" aria-hidden="true"><use href="#${ICONS[feature.type]}" /></svg><span class="row-label">${esc(name)}${status === 'error' ? ' <span class="joint-error" aria-label="error">⚠</span>' : status === 'suppressed' ? ' <span class="joint-muted">(suppressed)</span>' : status === 'future' ? ' <span class="joint-muted">(rolled back)</span>' : ''}</span></button>`
        + `<button type="button" class="component-more" data-act="menu" aria-haspopup="menu" aria-label="${esc(name)} actions" title="Joint actions">⋯</button>`;
      after.after(item);
      after = item;
    }
  }
  function openMenu(id, anchor) {
    const current = state();
    const index = current.features.findIndex((feature) => feature.id === id);
    const feature = current.features[index];
    if (!feature) return;
    const suppressed = feature.timelineSuppressed === true;
    const movable = isJoint(feature) && dofsOf(feature.motion, feature).length > 0;
    const items = [['edit', 'Edit…', !suppressed], ['drive', 'Drive Joints…', movable && !suppressed], ['limits', 'Edit Joint Limits…', movable && !suppressed],
      ['suppress', suppressed ? 'Unsuppress' : 'Suppress', true], ['rename', 'Rename…', true], ['delete', 'Delete', true]];
    menu.replaceChildren(...items.map(([key, text, enabled]) => {
      const button = document.createElement('button');
      button.type = 'button'; button.setAttribute('role', 'menuitem'); button.dataset.action = key; button.textContent = text; button.disabled = !enabled || locked();
      return button;
    }));
    menu.dataset.joint = id;
    const rect = anchor.getBoundingClientRect();
    menu.style.left = `${Math.min(rect.left, window.innerWidth - 190)}px`;
    menu.style.top = `${Math.min(rect.bottom + 2, window.innerHeight - 240)}px`;
    menu.hidden = false;
    menu._invoker = anchor;
    menu.querySelector('button:not(:disabled)')?.focus();
  }
  const closeMenu = (focus = false) => { if (menu.hidden) return; menu.hidden = true; if (focus && menu._invoker?.isConnected) menu._invoker.focus(); };
  menu.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const id = menu.dataset.joint;
    closeMenu();
    const index = state().features.findIndex((feature) => feature.id === id);
    if (index < 0) return;
    ({ edit: () => edit(index), drive: () => drive(id), limits: () => limits(id), suppress: () => editor.setFeatureSuppressed(index, !state().features[index].timelineSuppressed), rename: () => rename(id), delete: () => remove(id) })[button.dataset.action]?.();
    changed();
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll('button:not(:disabled)')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') closeMenu(true);
    else if (event.key === 'ArrowDown') items[(at + 1) % items.length]?.focus();
    else if (event.key === 'ArrowUp') items[(at - 1 + items.length) % items.length]?.focus();
    else return;
    event.preventDefault(); event.stopPropagation();
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); });
  const host = folder.parentElement;
  host.addEventListener('click', (event) => {
    const eyeAll = event.target.closest('#browser-joints > .eye-button');
    if (eyeAll) { assemble.setAllGlyphsHidden(!assemble.allGlyphsHidden); return; }
    const button = event.target.closest('.joint-row button[data-act]');
    if (!button) return;
    const id = button.closest('.joint-row').dataset.joint;
    if (button.dataset.act === 'eye') assemble.setGlyphHidden(id, !assemble.isGlyphHidden(id));
    else if (button.dataset.act === 'select') { assemble.pickJointRow(id); changed(); }
    else if (button.dataset.act === 'menu') openMenu(id, button);
  });
  host.addEventListener('dblclick', (event) => {
    const row = event.target.closest('.joint-row');
    if (!row || locked()) return;
    const index = state().features.findIndex((feature) => feature.id === row.dataset.joint);
    if (index >= 0) edit(index);
  });
  host.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('.joint-row');
    if (!row) return;
    event.preventDefault();
    openMenu(row.dataset.joint, row.querySelector('.component-more'));
  });
  return { render, closeMenu, get menuOpen() { return !menu.hidden; } };
}
