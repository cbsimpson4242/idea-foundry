// Radial menu: the pinned commands in a ring around the pointer.
//
// A right-click on the canvas (or the ` key) opens it where the pointer is. Move toward a command and click, or keep the
// right button (or the key) held, move, and release over the command. Commands are pinned and unpinned in the command
// palette; like the palette, an entry stands for a ribbon button and running it clicks that button.

export const RADIAL_PINS_KEY = 'idea-foundry.radial-pins';
export const RADIAL_LIMIT = 8;
// Shown until the user pins or unpins something. Solid commands show outside a sketch, sketch commands inside one.
export const DEFAULT_PINS = [
  'create-menu-sketch', 'create-menu-extrude', 'modify-menu-press-pull', 'modify-menu-round', 'modify-menu-move', 'create-menu-box', 'modify-menu-shell', 'inspect-menu-measure',
  'sketch-create-menu:Line', 'sketch-create-menu:2-Point Rectangle', 'sketch-create-menu:Center Circle', 'sketch-create-menu:3-Point Arc',
  'sketch-modify-menu:Trim', 'sketch-modify-menu:Offset', 'sketch-constraints-menu:Sketch Dimension', 'sketch-finish',
];

export function readPins(storage, defaults = DEFAULT_PINS) {
  try {
    const raw = storage?.getItem(RADIAL_PINS_KEY);
    if (raw === null || raw === undefined) return [...defaults];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? [...new Set(list.filter((key) => typeof key === 'string' && key))] : [...defaults];
  } catch { return [...defaults]; }
}

export function createPins(storage, defaults = DEFAULT_PINS) {
  let pinned = readPins(storage, defaults);
  const save = () => { try { storage?.setItem(RADIAL_PINS_KEY, JSON.stringify(pinned)); } catch { /* the pins last for this session only */ } };
  return {
    list: () => [...pinned],
    has: (key) => pinned.includes(key),
    toggle(key) {
      const had = pinned.includes(key);
      pinned = had ? pinned.filter((item) => item !== key) : [...pinned, key];
      save();
      return { pinned: !had };
    },
  };
}

// The pinned commands the app offers right now, in pin order. The newest pins win a place when there are more than fit.
// `fixed` items (Repeat, and OK and Cancel of an open command) come first, always in the same slots; the pins keep their own
// eight places after them (the ring grows instead).
export function radialItems(commands, pinned, limit = RADIAL_LIMIT, fixed = []) {
  const byKey = new Map(commands.map((command) => [command.key, command]));
  const taken = new Set(fixed.map((command) => command.key));
  const present = pinned.map((key) => byKey.get(key)).filter((command) => command && !taken.has(command.key));
  return [...fixed, ...(present.length > limit ? present.slice(present.length - limit) : present)];
}

// Slot 0 is straight up; the rest follow clockwise. Screen coordinates (y grows downward).
export function slotAngle(index, count) {
  return -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(1, count);
}
export function slotOffset(index, count, radius) {
  const angle = slotAngle(index, count);
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}
// Which slot the pointer points at, from its offset to the centre; -1 inside the dead zone or with nothing to point at.
export function slotAt(dx, dy, count, deadZone) {
  if (count < 1 || Math.hypot(dx, dy) < deadZone) return -1;
  const turn = (Math.atan2(dy, dx) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
  return Math.round(turn / ((2 * Math.PI) / count)) % count;
}
// Keeps the whole ring inside the window.
export function clampCentre(x, y, width, height, reach) {
  const fit = (value, size) => (size < reach * 2 ? size / 2 : Math.max(reach, Math.min(size - reach, value)));
  return { x: fit(x, width), y: fit(y, height) };
}

// Eight 80 x 62 items clear each other on a ring of this radius; more (the fixed Repeat, OK and Cancel besides the pins) need a
// wider ring, keeping about 96 px between neighbours. REACH is the ring plus half an item.
const RADIUS = 132, DEAD_ZONE = 34, ITEM_REACH = 44;
export const ringRadius = (count) => Math.max(RADIUS, Math.round(48 / Math.sin(Math.PI / Math.max(2, count))));
export const isRadialKey = (event) => event.code === 'Backquote' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

export function createRadialMenu({ doc = document, root, ring, centre, collect, pins, fixed = () => [] }) {
  const view = doc.defaultView;
  let open = false, items = [], active = -1, at = { x: 0, y: 0 }, held = null, travelled = false;
  let picking = false, swallowClick = false;

  const label = (command) => command.label.replace(/…$/, '');
  const setActive = (index) => {
    active = index;
    [...ring.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
    const command = items[active];
    centre.textContent = command ? (command.disabled ? `${label(command)} · ${command.reason || 'not available now'}` : label(command)) : items.length ? '' : 'Pin commands from the palette: Ctrl+Enter on a command';
    centre.dataset.empty = String(!items.length);
  };
  const copyIcon = (source) => {
    const copy = source.cloneNode(true);
    const style = view?.getComputedStyle?.(source);
    if (style) for (const property of ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin']) copy.style[property] = style[property];
    return copy;
  };
  const close = () => {
    if (!open) return;
    open = false;
    held = null;
    picking = false;
    root.hidden = true;
    ring.replaceChildren();
  };
  const run = (index) => {
    const command = items[index];
    if (!command) return false;
    if (command.disabled || command.button.disabled) { setActive(index); return false; }
    close();
    command.button.click();
    return true;
  };
  // `hold` names what is being held down ('pointer' or 'key'): releasing it over a command runs that command.
  const openAt = (x, y, { hold = null } = {}) => {
    if (doc.querySelector('dialog[open]')) return false;
    items = radialItems(collect(), pins.list(), RADIAL_LIMIT, fixed());
    const radius = ringRadius(items.length);
    at = clampCentre(x, y, view?.innerWidth ?? 0, view?.innerHeight ?? 0, radius + ITEM_REACH);
    open = true;
    held = hold;
    travelled = false;
    root.hidden = false;
    root.style.left = `${at.x}px`;
    root.style.top = `${at.y}px`;
    ring.replaceChildren(...items.map((command, index) => {
      const item = doc.createElement('button');
      item.type = 'button';
      item.className = 'radial-item';
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      item.dataset.command = command.key;
      if (command.disabled) item.setAttribute('aria-disabled', 'true');
      if (command.fixed) item.dataset.fixed = 'true';
      const offset = slotOffset(index, items.length, radius);
      item.style.left = `${offset.x}px`;
      item.style.top = `${offset.y}px`;
      const icon = doc.createElement('span');
      icon.className = 'radial-icon';
      if (command.icon) icon.append(copyIcon(command.icon));
      else icon.textContent = label(command).slice(0, 2);
      const text = doc.createElement('span');
      text.className = 'radial-label';
      text.textContent = label(command);
      item.append(icon, text);
      return item;
    }));
    setActive(-1);
    return true;
  };
  const point = (event) => {
    const dx = event.clientX - at.x, dy = event.clientY - at.y;
    if (Math.hypot(dx, dy) >= DEAD_ZONE) travelled = true;
    const slot = slotAt(dx, dy, items.length, DEAD_ZONE);
    if (slot !== active) setActive(slot);
  };

  doc.addEventListener('pointermove', (event) => { if (open) point(event); }, true);
  doc.addEventListener('pointerdown', (event) => {
    if (!open) return;
    // Any press while it is open belongs to the menu: nothing underneath sees it.
    event.preventDefault();
    event.stopPropagation();
    point(event);
    if (event.button === 0) picking = true;
    else close();
  }, true);
  doc.addEventListener('pointerup', (event) => {
    if (!open) return;
    if (event.button === 0 && picking) {
      // A left click picks the pointed-at command, or dismisses from the middle.
      picking = false;
      event.preventDefault();
      event.stopPropagation();
      point(event);
      // The click this release produces must not land on the model underneath; it arrives before the timer does.
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      if (active < 0) close();
      else run(active);
      return;
    }
    if (held !== 'pointer' || event.button !== 2) return;
    held = null;
    event.preventDefault();
    event.stopPropagation();
    point(event);
    // Press, move, release: runs the command under the pointer. A plain right-click leaves the menu open to be clicked.
    if (travelled && active >= 0) run(active);
  }, true);
  doc.addEventListener('click', (event) => {
    // Only the real click of that release: a command's own programmatic click must pass.
    if (!swallowClick || !event.isTrusted) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  view?.addEventListener('keydown', (event) => {
    if (!open) return;
    // Nothing else may see the key: Esc here must not also cancel a command underneath.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter') { if (active >= 0) run(active); }
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { if (items.length) setActive((active + 1) % items.length); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { if (items.length) setActive((active + items.length - 1 + (active < 0 ? 1 : 0)) % items.length); }
    else if (/^[1-9]$/.test(event.key) && Number(event.key) <= items.length) run(Number(event.key) - 1);
  }, true);
  view?.addEventListener('keyup', (event) => {
    if (!open || held !== 'key' || event.code !== 'Backquote') return;
    event.stopImmediatePropagation();
    held = null;
    if (travelled && active >= 0) run(active);
  }, true);
  view?.addEventListener('blur', close);
  view?.addEventListener('resize', close);

  return { get open() { return open; }, openAt, close };
}
