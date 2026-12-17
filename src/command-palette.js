// Command palette: type to find any command and run it, with or without the ribbon.
//
// The ribbon menus stay the single source of truth. Every entry here stands for one of their buttons:
// it is listed with that button's label, description and enabled state, and running it clicks the button,
// so a command behaves exactly as it does from the ribbon.

export const RECENT_COMMANDS_KEY = 'idea-foundry.recent-commands';
const RECENT_LIMIT = 8;

// "Extrude (E) — select a flat face first" -> "E"; "Undo (Ctrl/Cmd+Z)" -> "Ctrl/Cmd+Z".
export function parseShortcut(title) {
  const match = /\(((?:(?:Ctrl\/Cmd|Ctrl|Cmd|Shift|Alt)\+)*(?:F\d{1,2}|Num[0-9]|[A-Z0-9]))\)/.exec(String(title ?? ''));
  return match ? match[1] : '';
}

// "Extrude (E) — select a flat face first" -> "select a flat face first"; a title without a name prefix is kept whole.
export function describeTitle(title, label) {
  const text = String(title ?? '').trim();
  if (!text) return '';
  const dash = text.indexOf(' — ');
  if (dash > 0 && text.slice(0, dash).toLowerCase().startsWith(String(label ?? '').toLowerCase().slice(0, 4))) return text.slice(dash + 3).trim();
  return text;
}

const isWordStart = (text, index) => index === 0 || !/[a-z0-9]/.test(text[index - 1]);

// How well one typed word matches a piece of text: start of the text, start of a word, inside a word,
// or its letters in order. -1 means no match.
export function matchScore(text, token) {
  const hay = String(text ?? '').toLowerCase();
  const needle = String(token ?? '').toLowerCase();
  if (!needle) return 0;
  let at = hay.indexOf(needle);
  if (at === 0) return hay.length === needle.length ? 120 : 100;
  let inside = -1;
  while (at > 0) {
    if (isWordStart(hay, at)) return 80;
    inside = at;
    at = hay.indexOf(needle, at + 1);
  }
  if (inside > 0) return 55;
  // Letters in order from the start of a word ("rvl" -> "revolve", "cc" -> "center circle").
  if (needle.length < 2) return -1;
  let best = -1;
  for (let start = hay.indexOf(needle[0]); start >= 0; start = hay.indexOf(needle[0], start + 1)) {
    if (!isWordStart(hay, start)) continue;
    let from = start + 1, last = start, ok = true;
    for (const char of needle.slice(1)) {
      const found = hay.indexOf(char, from);
      if (found < 0) { ok = false; break; }
      last = found;
      from = found + 1;
    }
    if (ok) best = Math.max(best, Math.max(5, 30 - (last - start + 1 - needle.length)));
  }
  return best;
}

// Every typed word must match the label, the group or the description; the label counts most.
export function commandScore(command, query) {
  const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  let total = 0;
  for (const token of tokens) {
    const label = matchScore(command.label, token);
    const group = matchScore(command.group, token);
    const hint = String(command.description ?? '').toLowerCase().includes(token) ? 15 : -1;
    const best = Math.max(label, group >= 0 ? group * 0.4 : -1, hint);
    if (best < 0) return -1;
    total += best;
  }
  // File, Edit and View entries rank a little below modeling commands: "re" in a sketch means Rectangle before Rename Project.
  return command.secondary ? total * 0.75 : total;
}

// With nothing typed: recently used commands first, then every command in ribbon order.
// With a query: best match first; among equals, available commands before unavailable ones, then recent ones.
export function rankCommands(commands, query, recents = []) {
  const recentRank = (command) => { const i = recents.indexOf(command.key); return i < 0 ? Infinity : i; };
  const rows = commands.map((command, order) => ({ command, order, recent: recentRank(command), score: commandScore(command, query) })).filter((row) => row.score >= 0);
  if (!String(query ?? '').trim()) {
    const head = rows.filter((row) => row.recent !== Infinity && !row.command.disabled).sort((a, b) => a.recent - b.recent);
    const taken = new Set(head);
    return [...head, ...rows.filter((row) => !taken.has(row))].map((row) => row.command);
  }
  return rows.sort((a, b) => b.score - a.score || Number(a.command.disabled) - Number(b.command.disabled) || a.recent - b.recent || a.order - b.order).map((row) => row.command);
}

export function readRecentCommands(storage) {
  try {
    const list = JSON.parse(storage?.getItem(RECENT_COMMANDS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((key) => typeof key === 'string').slice(0, RECENT_LIMIT) : [];
  } catch { return []; }
}

export function rememberCommand(storage, recents, key) {
  const next = [key, ...recents.filter((item) => item !== key)].slice(0, RECENT_LIMIT);
  try { storage?.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next)); } catch { /* the list lasts for this session only */ }
  return next;
}

// Ctrl+K (Cmd+K on macOS) anywhere.
export function isPaletteKey(event) {
  return String(event.key).toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

// Space opens the palette, except where Space already means something: typing in a field, or pressing a
// control that was reached with the keyboard (Tab, arrows). A button that merely kept focus after a mouse
// click does not count, so Space works straight after clicking a tool. The viewport is focusable only so that a command
// that ends can hand the keys back to it (`data-shortcut-surface`): it is not a control and Space there opens the palette.
export function isPaletteSpace(event, reachedByKeyboard = () => false) {
  if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const target = event.target;
  if (!target?.closest) return true;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return false;
  const control = target.closest('button, a[href], summary, [role="menuitem"], [role="menuitemcheckbox"], [role="option"], [tabindex]');
  return !control || control.hasAttribute?.('data-shortcut-surface') || !reachedByKeyboard(control);
}

// Remembers whether the focused element got its focus from the keyboard. This has to be noted when focus
// arrives: once a key is pressed the browser treats every focused element as keyboard-focused.
export function trackKeyboardFocus(doc) {
  let keyboardFocused = null;
  doc.addEventListener('focusin', (event) => {
    let visible = false;
    try { visible = Boolean(event.target?.matches?.(':focus-visible')); } catch { visible = false; }
    keyboardFocused = visible ? event.target : null;
  }, true);
  doc.addEventListener('focusout', () => { keyboardFocused = null; }, true);
  return (element) => Boolean(keyboardFocused) && (element === keyboardFocused || Boolean(element.contains?.(keyboardFocused)));
}

// A command's own title: command-flow-ui.js adds the reason it is unavailable to the tooltip, and keeps the title as it was in data-base-title.
const ownTitle = (node) => node.dataset?.baseTitle ?? node.title ?? '';
const text = (node) => [...node.childNodes].filter((child) => child.nodeType === 3 || (child.nodeType === 1 && !['KBD', 'SVG'].includes(child.tagName.toUpperCase()))).map((child) => child.textContent).join('').replace(/\s+/g, ' ').trim();
const plainName = (label) => String(label ?? '').replace(/^create\s+/i, '').trim().toLowerCase();

// Commands outside the ribbon menus that are worth finding by name.
const EXTRA_BUTTONS = [
  { selector: '#undo', group: 'Edit' }, { selector: '#redo', group: 'Edit' },
  { selector: '#sketch-finish', group: 'Sketch' }, { selector: '#sketch-cancel', group: 'Sketch' },
  { selector: '#fit', group: 'View' }, { selector: '#toggle-grid', group: 'View', label: 'Show or hide the grid' },
  { selector: '#ribbon-toggle', group: 'View' },
  { selector: '#kernel-stop', group: 'Edit', label: 'Stop the Running Operation' },
  { selector: '#repeat-command', group: 'Edit' },
];

// Reads the commands the app offers right now from its menus: label, group, description, shortcut, icon and
// whether each is available. A menu in a ribbon tab that is not showing (SOLID while sketching, SKETCH otherwise) is skipped.
export function collectCommands(doc) {
  const shortcuts = new Map(), icons = new Map();
  for (const tool of doc.querySelectorAll('#ribbon .tool, #ribbon [data-sketch-tool]')) {
    const name = plainName(tool.getAttribute('aria-label') || text(tool));
    const shortcut = parseShortcut(ownTitle(tool));
    if (name && shortcut && !shortcuts.has(name)) shortcuts.set(name, shortcut);
    const icon = tool.querySelector('svg');
    if (name && icon && !icons.has(name)) icons.set(name, icon);
  }
  const commands = [], seen = new Set();
  const add = (button, group, label, key, secondary = false) => {
    if (!button || button.hidden || !label || seen.has(key)) return;
    seen.add(key);
    const name = plainName(label);
    const kbd = button.querySelector('kbd');
    commands.push({
      key, label, group, button, secondary,
      description: describeTitle(ownTitle(button), label),
      shortcut: (kbd ? kbd.textContent.trim() : '') || parseShortcut(ownTitle(button)) || shortcuts.get(name) || '',
      icon: button.querySelector('svg') ?? icons.get(name) ?? null,
      disabled: Boolean(button.disabled),
      // Why it cannot run now (command-flow-ui.js), shown instead of its description while it is unavailable.
      reason: button.disabled ? button.dataset.reason ?? '' : '',
      checked: button.getAttribute('aria-checked') === 'true',
    });
  };
  // Ribbon menus first, in ribbon order, then the selection commands, the File menu, the display styles and the views. Several sketch items share one tool id
  // (the polygon and slot kinds), so the label is part of the key.
  for (const menu of [...doc.querySelectorAll('#ribbon [role="menu"]'), ...doc.querySelectorAll('#select-commands-menu, #file-menu, #display-style-menu, #view-commands-menu, #engine-commands-menu')]) {
    if (menu.closest('nav')?.hidden) continue;
    const group = menu.getAttribute('aria-label') || '';
    for (const item of menu.querySelectorAll('button[role^="menuitem"]')) {
      const label = text(item);
      add(item, group, label, item.id || `${menu.id}:${label}`, ['file-menu', 'display-style-menu', 'view-commands-menu', 'engine-commands-menu'].includes(menu.id));
    }
  }
  const sketchRibbon = doc.querySelector('#sketch-ribbon');
  if (sketchRibbon && !sketchRibbon.hidden) {
    const inMenus = new Set([...sketchRibbon.querySelectorAll('[data-sketch-menu-tool]')].map((item) => item.dataset.sketchMenuTool));
    for (const tool of sketchRibbon.querySelectorAll('[data-sketch-tool]')) {
      if (!inMenus.has(tool.dataset.sketchTool)) add(tool, 'Sketch', text(tool), `sketch-tool:${tool.dataset.sketchTool}`);
    }
  }
  for (const extra of EXTRA_BUTTONS) {
    const button = doc.querySelector(extra.selector);
    if (!button || button.closest('nav[hidden]')) continue;
    add(button, extra.group, extra.label || button.getAttribute('aria-label') || text(button), extra.selector.slice(1), extra.group !== 'Sketch');
  }
  return commands;
}

// `keymap` (keymap.js) lets a row be given a key: Tab or a right-click on the row, then the key.
// `pins` (radial-menu.js) lets a row be pinned to the radial menu: Ctrl+Enter or the row's pin.
// `model` (model-reveal-ui.js) adds a second group, "This model", under the commands while something is typed: the steps, bodies
// and components that match ({ search(query) → entries, detail(entry), icon(entry), editState(entry) → { available, reason },
// reveal(entry), edit(entry) }). Enter on such a row reveals it (view only); Alt+Enter or its Edit mark edits it. These rows are
// never recent commands, pinned or given a key.
export function createCommandPalette({ doc = document, root, input, list, hint, button, storage, keymap = null, pins = null, comboOf = () => '', collect = () => collectCommands(doc), model = null }) {
  let open = false, rows = [], nodes = [], active = 0, recents = readRecentCommands(storage);
  let availableOnly = false; // the "what can I do now" view: only commands that would run
  let capture = null;        // the command waiting for its new key
  let note = '';             // one-off message that replaces the description until the highlight moves

  const HELP = ['Enter runs it', keymap ? 'Tab sets its key' : '', pins ? 'Ctrl+Enter pins it to the radial menu' : '', 'Esc closes'].filter(Boolean).join(' · ');
  const describeModel = (entry) => {
    const edit = model.editState(entry);
    return [model.detail(entry), 'Enter reveals it', edit.available ? 'Alt+Enter edits it' : edit.reason ? `Edit: ${edit.reason}` : '', 'Esc closes'].filter(Boolean).join(' · ');
  };
  const describe = (command) => {
    if (!command) return availableOnly ? 'Nothing matching is available right now' : model ? 'No matching command or part of this model' : 'No matching command';
    if (command.entry) return describeModel(command.entry);
    if (command.disabled) return ['Not available now', command.reason || command.description].filter(Boolean).join(' · ');
    return command.description || HELP;
  };
  // The key shown on a row: the user's own, else the built-in one unless the user gave that key to another command.
  const shownShortcut = (command) => {
    const own = keymap?.comboFor(command.key) ?? '';
    if (own) return { text: own, custom: true };
    if (!command.shortcut) return null;
    const taken = keymap?.commandFor(command.shortcut);
    return taken && taken !== command.key ? null : { text: command.shortcut, custom: false };
  };
  // A menu icon is drawn by its menu's stylesheet rules (outline or filled); the copy keeps that look outside the menu.
  const copyIcon = (source) => {
    const copy = source.cloneNode(true);
    const style = doc.defaultView?.getComputedStyle?.(source);
    if (style) for (const property of ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin']) copy.style[property] = style[property];
    return copy;
  };
  const showHint = () => {
    if (capture) hint.textContent = `Press the key for ${capture.label} · Backspace removes its key · Esc cancels`;
    else hint.textContent = note || describe(rows[active]);
    root.dataset.capture = String(Boolean(capture));
  };
  const setActive = (index, scroll = true) => {
    active = rows.length ? Math.max(0, Math.min(rows.length - 1, index)) : 0;
    nodes.forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
    const node = nodes[active];
    if (node) { input.setAttribute('aria-activedescendant', node.id); if (scroll) node.scrollIntoView?.({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
    showHint();
  };
  // A "This model" row: the entry's icon, name (with how many share it), where it is and an Edit mark when it can be edited.
  const modelRow = (item, index) => {
    const { entry } = item;
    const row = doc.createElement('li');
    row.id = `command-palette-row-${index}`;
    row.setAttribute('role', 'option');
    row.className = 'cp-model';
    row.dataset.command = item.key;
    row.dataset.kind = entry.kind;
    row.dataset.status = entry.status;
    const icon = doc.createElement('span');
    icon.className = 'cp-icon';
    const glyph = model.icon?.(entry);
    if (glyph) icon.append(glyph);
    const label = doc.createElement('span');
    label.className = 'cp-label';
    label.textContent = entry.label;
    if (entry.duplicate) { const same = doc.createElement('span'); same.className = 'cp-same'; same.textContent = ` (${entry.duplicate} named so)`; label.append(same); }
    const detail = doc.createElement('span');
    detail.className = 'cp-group cp-detail';
    detail.textContent = model.detail(entry);
    row.append(icon, label, detail);
    const edit = model.editState(entry);
    const mark = doc.createElement('span');
    mark.className = 'cp-edit';
    mark.dataset.available = String(edit.available);
    mark.textContent = edit.available ? 'Edit' : '';
    mark.title = edit.available ? 'Edit (Alt+Enter)' : edit.reason;
    row.append(mark);
    return row;
  };
  const heading = (text) => {
    const node = doc.createElement('li');
    node.className = 'cp-heading';
    node.setAttribute('role', 'presentation');
    node.textContent = text;
    return node;
  };
  const render = ({ keep = null } = {}) => {
    const all = collect();
    rows = rankCommands(availableOnly ? all.filter((command) => !command.disabled && !command.secondary) : all, input.value, recents);
    const recentSet = new Set(input.value.trim() ? [] : recents);
    // The model group: only while something is typed, never in the "available now" view.
    const found = model && !availableOnly && input.value.trim() ? model.search(input.value) : [];
    const modelItems = found.map((entry) => ({ key: `model:${entry.key}`, label: entry.label, group: 'This model', entry, disabled: false }));
    const commandCount = rows.length;
    rows = [...rows, ...modelItems];
    nodes = rows.map((command, index) => {
      if (command.entry) return modelRow(command, index);
      const row = doc.createElement('li');
      row.id = `command-palette-row-${index}`;
      row.setAttribute('role', 'option');
      row.dataset.command = command.key;
      if (command.disabled) row.setAttribute('aria-disabled', 'true');
      const icon = doc.createElement('span');
      icon.className = 'cp-icon';
      if (command.icon) icon.append(copyIcon(command.icon));
      const label = doc.createElement('span');
      label.className = 'cp-label';
      label.textContent = command.checked ? `${command.label} ✓` : command.label;
      const group = doc.createElement('span');
      group.className = 'cp-group';
      group.textContent = recentSet.has(command.key) && !command.disabled ? `Recent · ${command.group}` : command.group;
      row.append(icon, label, group);
      const shortcut = shownShortcut(command);
      if (shortcut) { const kbd = doc.createElement('kbd'); kbd.textContent = shortcut.text; if (shortcut.custom) kbd.dataset.custom = 'true'; row.append(kbd); }
      if (pins) {
        const pin = doc.createElement('span');
        pin.className = 'cp-pin';
        pin.dataset.pinned = String(pins.has(command.key));
        pin.title = pins.has(command.key) ? 'Pinned to the radial menu: click to unpin' : 'Pin to the radial menu';
        pin.textContent = pins.has(command.key) ? '●' : '○';
        row.append(pin);
      }
      return row;
    });
    const children = [...nodes];
    if (modelItems.length) {
      children.splice(commandCount, 0, heading('This model'));
      if (commandCount) children.unshift(heading('Commands'));
    }
    list.replaceChildren(...children);
    root.dataset.modelResults = String(modelItems.length);
    list.hidden = !rows.length;
    const kept = keep ? rows.findIndex((command) => command.key === keep) : -1;
    setActive(kept >= 0 ? kept : 0);
  };
  const close = ({ restoreFocus = true } = {}) => {
    if (!open) return;
    open = false;
    rows = []; // A model result may refer to a large mesh from a document that will close.
    capture = null;
    note = '';
    root.hidden = true;
    root.dataset.capture = 'false';
    button?.setAttribute('aria-expanded', 'false');
    input.value = '';
    if (restoreFocus) button?.focus?.({ preventScroll: true });
    else input.blur?.();
  };
  const show = ({ available = false } = {}) => {
    // A modal dialog owns the page; the palette would open underneath it.
    if (open || doc.querySelector('dialog[open]')) return;
    open = true;
    availableOnly = available;
    capture = null;
    note = '';
    root.hidden = false;
    root.dataset.view = availableOnly ? 'available' : 'all';
    button?.setAttribute('aria-expanded', 'true');
    input.value = '';
    input.placeholder = availableOnly ? 'Available now…' : model ? 'Search commands and this model…' : 'Search commands…';
    render();
    input.focus({ preventScroll: true });
  };
  // Enter on a model row: close (focus goes where the reveal puts it), then reveal. Never a recent command.
  const reveal = (item) => {
    close({ restoreFocus: false });
    model.reveal(item.entry);
    return true;
  };
  const editEntry = (item) => {
    const state = model.editState(item.entry);
    if (!state.available) { say(state.reason || 'This cannot be edited.', item.key); return false; }
    close({ restoreFocus: false });
    model.edit(item.entry);
    return true;
  };
  const run = (command) => {
    if (command?.entry) return reveal(command);
    if (!command || command.disabled || command.button.disabled) { note = ''; hint.textContent = describe(command); return false; }
    recents = rememberCommand(storage, recents, command.key);
    // Close first: the command decides where focus goes next.
    close({ restoreFocus: false });
    command.button.click();
    return true;
  };
  const say = (message, keep) => { note = message; render({ keep }); };
  const beginCapture = (command) => {
    if (command?.entry) { say('Only commands can be given a key', command.key); return; }
    if (!keymap || !command) return;
    capture = command;
    note = '';
    showHint();
  };
  // The next key pressed while a command waits for its key.
  const captureKey = (event) => {
    const command = capture;
    event.preventDefault();
    if (event.key === 'Escape') { capture = null; showHint(); return; }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      capture = null;
      const had = keymap.unassign(command.key);
      say(had ? `${had} no longer runs ${command.label}` : `${command.label} has no key of its own`, command.key);
      return;
    }
    const combo = comboOf(event);
    if (!combo) return; // a modifier on its own: keep waiting
    capture = null;
    if (keymap.isReserved(combo)) { say(`${combo} keeps its fixed meaning and cannot be reassigned`, command.key); return; }
    const all = collect();
    const result = keymap.assign(combo, command.key);
    const lost = result.displaced ? all.find((item) => item.key === result.displaced)?.label ?? 'another command' : '';
    const builtin = all.find((item) => item.key !== command.key && item.shortcut === combo && !keymap.comboFor(item.key));
    say([`${combo} now runs ${command.label}`, lost ? `it no longer runs ${lost}` : '', !lost && builtin ? `instead of ${builtin.label}` : ''].filter(Boolean).join(' · '), command.key);
  };
  const togglePin = (command) => {
    if (command?.entry) { say('Only commands can be pinned to the radial menu', command.key); return; }
    if (!pins || !command) return;
    const result = pins.toggle(command.key);
    say(result.pinned ? `${command.label} is pinned to the radial menu` : `${command.label} is no longer on the radial menu`, command.key);
  };
  const rowAt = (event) => {
    const row = event.target.closest?.('[role="option"]');
    return row ? nodes.indexOf(row) : -1;
  };

  input.addEventListener('input', () => { note = ''; capture = null; render(); });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    // The palette owns the keyboard while it is open; nothing typed here reaches a modeling shortcut.
    event.stopPropagation();
    if (capture) { captureKey(event); return; }
    if (isPaletteKey(event)) { event.preventDefault(); close(); return; }
    const moved = () => { note = ''; };
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); moved(); if (rows.length) setActive((active + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length); }
    else if (event.key === 'PageDown' || event.key === 'PageUp') { event.preventDefault(); moved(); setActive(active + (event.key === 'PageDown' ? 8 : -8)); }
    else if (event.key === 'Home' && event.ctrlKey) { event.preventDefault(); moved(); setActive(0); }
    else if (event.key === 'End' && event.ctrlKey) { event.preventDefault(); moved(); setActive(rows.length - 1); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); if (!event.repeat) togglePin(rows[active]); }
    else if (event.key === 'Enter' && event.altKey && rows[active]?.entry) { event.preventDefault(); if (!event.repeat) editEntry(rows[active]); }
    else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) run(rows[active]); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if (event.key === 'Tab') { event.preventDefault(); if (!event.repeat && !event.shiftKey) beginCapture(rows[active]); }
  });
  list.addEventListener('pointermove', (event) => {
    const index = rowAt(event);
    if (index >= 0 && index !== active && !capture) { note = ''; setActive(index, false); }
  });
  list.addEventListener('click', (event) => {
    const index = rowAt(event);
    if (index < 0) return;
    capture = null;
    setActive(index, false);
    if (event.target.closest?.('.cp-pin')) { togglePin(rows[index]); input.focus({ preventScroll: true }); return; }
    if (event.target.closest?.('.cp-edit[data-available="true"]') && rows[index]?.entry) { editEntry(rows[index]); return; }
    if (!run(rows[index])) input.focus({ preventScroll: true });
  });
  // A right-click on a row asks for its key.
  list.addEventListener('contextmenu', (event) => {
    const index = rowAt(event);
    if (index < 0 || !keymap) return;
    event.preventDefault();
    setActive(index, false);
    beginCapture(rows[index]);
    input.focus({ preventScroll: true });
  });
  // Keep typing focus while the list is clicked or scrolled.
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  doc.addEventListener('pointerdown', (event) => {
    if (open && !root.contains(event.target) && !button?.contains(event.target)) close({ restoreFocus: false });
  }, true);
  button?.addEventListener('click', () => { if (open) close(); else show(); });

  return { get open() { return open; }, get capturing() { return Boolean(capture); }, show, close, toggle: () => { if (open) close(); else show(); } };
}
