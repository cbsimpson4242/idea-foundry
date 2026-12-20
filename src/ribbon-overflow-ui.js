// The SOLID ribbon's More button (ribbon-overflow.js holds the rules). When the window is too narrow for every ribbon group, a
// MORE button at the right end of the ribbon's tab strip opens a menu of the groups that are off screen (cut off at either end of the ribbon): each
// group's tools and its own menu. Every entry stands for the real control and runs it: a click on an entry clicks the ribbon button
// (which keeps its own enabled state, pressed state and command), and a group's menu entry opens that group's real menu under its
// button. The entries copy their source's disabled and pressed states while the menu is open and carry no ids of their own, so the
// page has no duplicate ids. When everything fits, the button is hidden (`display: none`) and the ribbon is laid out as before.
// Keys: Down / Up on the button open the menu; in it Down / Up (wrapping), Home / End, Enter / Space; Esc closes it and returns
// focus to the button; Tab closes it.
import { placePopup } from './ribbon.js';
import { groupEntries, groupName, menuStep, offscreenGroups, ribbonOverflows } from './ribbon-overflow.js';

const OBSERVED = ['disabled', 'aria-pressed', 'hidden', 'aria-label', 'title'];

// `ribbon`: #ribbon; `closeMenus()`: closes the ribbon's other menus (main.js closeMenu).
export function installRibbonOverflow({ ribbon, closeMenus = () => {} }) {
  const body = ribbon.querySelector('.ribbon-body');
  const solid = ribbon.querySelector('#solid-ribbon');
  const wrap = document.createElement('div');
  wrap.className = 'ribbon-more';
  wrap.hidden = true;
  wrap.innerHTML = '<button id="ribbon-more" class="group-label" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="ribbon-more-menu" aria-label="More ribbon tools" title="Ribbon groups the window is too narrow to show">MORE <span aria-hidden="true">▾</span></button>';
  body.after(wrap);
  const button = wrap.querySelector('#ribbon-more');
  // The menu lives outside #ribbon: the command palette lists the ribbon's own menus (command-palette.js), and the wheel over the
  // ribbon scrolls it sideways (ribbon.js); neither must take these stand-in entries.
  const menu = document.createElement('div');
  menu.id = 'ribbon-more-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'More ribbon tools');
  menu.hidden = true;
  document.body.append(menu);
  let sources = []; // the real control behind each entry, by index
  const groups = () => [...solid.querySelectorAll(':scope > .ribbon-group')];
  const isOpen = () => !menu.hidden;
  const shownNow = () => !solid.hidden && solid.offsetParent !== null && ribbonOverflows(body);

  // The groups not wholly in view, described for ribbon-overflow.js.
  function hiddenGroups() {
    const view = body.getBoundingClientRect();
    const list = groups();
    return offscreenGroups(list.map((group) => group.getBoundingClientRect()), view).map((at) => list[at]);
  }
  const describe = (group) => {
    const label = group.querySelector(':scope > .group-label');
    const tools = [...group.querySelectorAll(':scope > .ribbon-tools > button')];
    return {
      element: group, tools, label,
      plan: groupEntries({
        name: groupName(label?.textContent),
        tools: tools.map((tool) => ({ label: tool.getAttribute('aria-label') || tool.textContent.trim(), title: tool.title, disabled: tool.disabled, pressed: tool.hasAttribute('aria-pressed') ? tool.getAttribute('aria-pressed') === 'true' : null, hidden: tool.hidden })),
        menu: label?.hasAttribute('aria-controls') ? { disabled: label.disabled } : null,
      }),
    };
  };
  // Each entry copies its source's state (also while the menu is open: a selection can enable a tool).
  function mirror(entry, source) {
    entry.disabled = source.disabled;
    entry.hidden = source.hidden;
    if (source.hasAttribute('aria-pressed')) entry.setAttribute('aria-checked', source.getAttribute('aria-pressed'));
    if (source.title) entry.title = source.title;
  }
  function build() {
    sources = [];
    menu.replaceChildren();
    for (const group of hiddenGroups().map(describe)) {
      const section = document.createElement('div');
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', group.plan.name);
      section.className = 'ribbon-more-group';
      section.innerHTML = `<div class="ribbon-more-heading" aria-hidden="true"></div>`;
      section.firstChild.textContent = group.plan.name;
      for (const item of group.plan.items) {
        const source = item.kind === 'menu' ? group.label : group.tools[item.source];
        const entry = document.createElement('button');
        entry.type = 'button';
        entry.setAttribute('role', item.pressed === null ? 'menuitem' : 'menuitemcheckbox');
        if (item.kind === 'menu') entry.setAttribute('aria-haspopup', source.getAttribute('aria-haspopup') || 'true');
        entry.dataset.entry = String(sources.length);
        const icon = item.kind === 'tool' ? source.querySelector('svg')?.cloneNode(true) : null;
        if (icon) { icon.removeAttribute('id'); icon.setAttribute('aria-hidden', 'true'); entry.append(icon); }
        entry.append(document.createTextNode(item.kind === 'menu' ? `${item.label}…` : item.label));
        mirror(entry, source);
        sources.push(source);
        section.append(entry);
      }
      menu.append(section);
    }
    observer.disconnect();
    for (const source of sources) observer.observe(source, { attributes: true, attributeFilter: OBSERVED });
    menu.dataset.groups = JSON.stringify([...menu.querySelectorAll('[role="group"]')].map((group) => group.getAttribute('aria-label')));
  }
  const observer = new MutationObserver(() => {
    menu.querySelectorAll('[data-entry]').forEach((entry) => mirror(entry, sources[Number(entry.dataset.entry)]));
  });

  function place() {
    const view = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    menu.style.maxHeight = 'none';
    const spot = placePopup(button.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, view);
    Object.assign(menu.style, { left: `${spot.left}px`, top: `${spot.top}px`, maxHeight: `${spot.maxHeight}px` });
  }
  const entries = () => [...menu.querySelectorAll('[data-entry]:not(:disabled):not([hidden])')];
  function open(focus = null) {
    if (isOpen()) return;
    closeMenus();
    build();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    place();
    if (focus !== null) { const list = entries(); list[focus === 'last' ? list.length - 1 : 0]?.focus(); }
    if (focus !== null && !menu.contains(document.activeElement)) menu.querySelector('[data-entry]')?.focus(); // all disabled: still inside
  }
  function close({ refocus = false } = {}) {
    if (!isOpen()) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    observer.disconnect();
    menu.replaceChildren();
    sources = [];
    if (refocus) button.focus();
  }
  // Shows the button only when the groups do not fit; the wide layout is left exactly as it was.
  function refresh() {
    const show = shownNow();
    if (wrap.hidden === !show) { if (show && isOpen()) place(); return; }
    if (!show) close();
    wrap.hidden = !show;
    ribbon.dataset.ribbonMore = String(show);
  }

  button.addEventListener('click', (event) => { if (isOpen()) close(); else open(event.detail === 0 ? 'first' : null); });
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (!isOpen()) open(event.key === 'ArrowUp' ? 'last' : 'first');
    else { const list = entries(); list[event.key === 'ArrowUp' ? list.length - 1 : 0]?.focus(); }
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ refocus: true }); return; }
    if (event.key === 'Tab') { close({ refocus: true }); return; } // Tab then moves on from the More button
    const list = entries();
    const at = menuStep(list.indexOf(document.activeElement), list.length, event.key);
    if (at === null) return;
    event.preventDefault();
    event.stopPropagation();
    list[at].focus();
  });
  menu.addEventListener('click', (event) => {
    const entry = event.target.closest('[data-entry]');
    if (!entry || entry.disabled) return;
    const source = sources[Number(entry.dataset.entry)];
    const viaKeyboard = event.detail === 0;
    close();
    if (!source?.isConnected || source.disabled) { button.focus(); return; }
    if (entry.hasAttribute('aria-haspopup')) {
      // The group's own menu, opened under its button (ribbon.js scrolls the button back into the ribbon to hang it from).
      source.focus();
      source.click();
      const controlled = document.getElementById(source.getAttribute('aria-controls'));
      if (viaKeyboard && controlled && !controlled.hidden && !controlled.contains(document.activeElement)) {
        controlled.querySelector('[role^="menuitem"]:not(:disabled):not([hidden]), button:not(:disabled):not([hidden])')?.focus();
      }
      return;
    }
    source.click();
    // A tool that opens no panel of its own leaves focus where a keyboard user can find it again.
    if (document.activeElement === document.body || menu.contains(document.activeElement)) button.focus();
  });
  document.addEventListener('pointerdown', (event) => { if (isOpen() && !wrap.contains(event.target) && !menu.contains(event.target)) close(); }, true);

  // Window resize and browser zoom (both change the CSS pixel width), group contents changing, the Sketch tab replacing the ribbon.
  const update = () => { refresh(); if (isOpen()) place(); };
  window.addEventListener('resize', update);
  if (typeof ResizeObserver === 'function') {
    const resize = new ResizeObserver(update);
    resize.observe(body);
    for (const group of groups()) resize.observe(group);
  }
  new MutationObserver(update).observe(solid, { attributes: true, attributeFilter: ['hidden'] });
  refresh();
  return { refresh, close, open: () => open('first'), get active() { return isOpen(); }, get shown() { return !wrap.hidden; } };
}
