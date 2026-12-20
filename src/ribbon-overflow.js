// The SOLID ribbon's More menu (ribbon-overflow-ui.js draws it): which ribbon groups the window cannot show, and what the menu lists
// for each. Pure: rectangles and descriptions in, plans out; no DOM.

const TOLERANCE = 1; // px: a group within this of the ribbon's edges still counts as shown (sub-pixel layout, zoom)

// Whether the ribbon needs the More button: its groups are wider than the space they have.
export const ribbonOverflows = ({ scrollWidth, clientWidth }) => scrollWidth > clientWidth + TOLERANCE;

// The indexes of the groups that are not wholly inside the ribbon's visible span `visible` ({ left, right }), each given as
// { left, right } in the same coordinates. A group cut off at either end counts as off screen.
export function offscreenGroups(groups, visible) {
  const out = [];
  groups.forEach((group, at) => {
    if (group.right - group.left <= 0) return; // not laid out (hidden)
    if (group.left < visible.left - TOLERANCE || group.right > visible.right + TOLERANCE) out.push(at);
  });
  return out;
}

// A group's name for the menu from its label button text ("INSPECT ▾" -> "Inspect").
export function groupName(text) {
  const word = String(text ?? '').replace(/[▾▸▼]/g, '').replace(/\s+/g, ' ').trim();
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : 'Tools';
}

// What the More menu shows for one group. `group` = { name, tools: [{ label, title, disabled, pressed, hidden }], menu:
// { label, disabled } | null } -> { name, items: [{ kind: 'tool' | 'menu', source: index, label, title, disabled, pressed }] }.
// Hidden tools are left out; a group's own menu comes last, named after the group ("Inspect menu").
export function groupEntries(group) {
  const items = [];
  group.tools.forEach((tool, source) => {
    if (tool.hidden) return;
    items.push({ kind: 'tool', source, label: tool.label || tool.title || 'Tool', title: tool.title ?? '', disabled: Boolean(tool.disabled), pressed: tool.pressed ?? null });
  });
  if (group.menu) items.push({ kind: 'menu', source: -1, label: `${group.name} menu`, title: `Open the ${group.name} menu`, disabled: Boolean(group.menu.disabled), pressed: null });
  return { name: group.name, items };
}

// Where a navigation key moves focus in a list of `count` items from `index` (-1: none yet), or null for another key. Arrows wrap.
export function menuStep(index, count, key) {
  if (!count) return null;
  if (key === 'ArrowDown') return index < 0 ? 0 : (index + 1) % count;
  if (key === 'ArrowUp') return index < 0 ? count - 1 : (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
