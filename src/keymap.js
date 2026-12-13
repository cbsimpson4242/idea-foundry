// Custom keyboard shortcuts: any command the palette lists can be given a key of the user's choice.
// A custom key wins over the built-in key of the same name, and the choice is remembered on this computer.

export const KEYMAP_KEY = 'idea-foundry.keymap';

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'OS', 'Dead', 'Unidentified', 'Process']);
// Keys that keep their fixed meaning: confirming, cancelling, moving focus, deleting, the palette itself, and the file and undo keys.
const RESERVED = new Set([
  'Escape', 'Enter', 'Tab', 'Space', 'Backspace', 'Delete', 'Shift+Tab', 'Shift+Space', 'Shift+Enter',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
  'Ctrl+K', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+O', 'Ctrl+F1',
  'Ctrl+C', 'Ctrl+V', 'Ctrl+Shift+V', 'Ctrl+X', 'Ctrl+A', 'Ctrl+R', 'Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Ctrl+Shift+R', 'Ctrl+Shift+T', 'Ctrl+Shift+N', 'Ctrl+Shift+I', 'F5', 'F11', 'F12',
  // Next / Previous Document (document tabs).
  'Ctrl+Tab', 'Ctrl+Shift+Tab',
]);

// The key of a keydown as text: "E", "Shift+F", "Ctrl+Alt+3", "F6". Letters and digits come from the physical key,
// so Shift+2 is "Shift+2" on every layout. Empty for a bare modifier. Cmd counts as Ctrl.
export function comboOf(event) {
  const key = String(event.key ?? '');
  if (!key || MODIFIER_KEYS.has(key)) return '';
  const code = String(event.code ?? '');
  let name;
  if (/^Key[A-Z]$/.test(code)) name = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) name = code.slice(5);
  else if (/^Numpad[0-9]$/.test(code)) name = `Num${code.slice(6)}`;
  else if (key === ' ') name = 'Space';
  else if (key.length === 1) name = key.toUpperCase();
  else name = key;
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(name);
  return parts.join('+');
}

export const isReservedCombo = (combo) => !combo || RESERVED.has(combo);

// A stored keymap is a plain { combo: commandKey } object; anything else reads as empty.
export function readKeymap(storage) {
  try {
    const value = JSON.parse(storage?.getItem(KEYMAP_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([combo, command]) => typeof command === 'string' && command && !isReservedCombo(combo)));
  } catch { return {}; }
}

export function writeKeymap(storage, keymap) {
  try {
    if (Object.keys(keymap).length) storage?.setItem(KEYMAP_KEY, JSON.stringify(keymap));
    else storage?.removeItem(KEYMAP_KEY);
  } catch { /* the keys last for this session only */ }
}

export const commandForCombo = (keymap, combo) => (combo && Object.hasOwn(keymap, combo) ? keymap[combo] : null);
export const comboForCommand = (keymap, command) => Object.keys(keymap).find((combo) => keymap[combo] === command) ?? '';

// One key per command and one command per key: assigning moves the key from whatever had it.
// Returns the new keymap and the command that lost the key, if any.
export function assignCombo(keymap, combo, command) {
  if (isReservedCombo(combo)) return { keymap, ok: false, displaced: null };
  const displaced = commandForCombo(keymap, combo);
  const next = Object.fromEntries(Object.entries(keymap).filter(([key, value]) => key !== combo && value !== command));
  next[combo] = command;
  return { keymap: next, ok: true, displaced: displaced && displaced !== command ? displaced : null };
}

export function unassignCommand(keymap, command) {
  return Object.fromEntries(Object.entries(keymap).filter(([, value]) => value !== command));
}

// The keymap as the app uses it: reads once, saves on every change.
export function createKeymap(storage) {
  let keymap = readKeymap(storage);
  const save = (next) => { keymap = next; writeKeymap(storage, keymap); };
  return {
    get size() { return Object.keys(keymap).length; },
    entries: () => ({ ...keymap }),
    commandFor: (combo) => commandForCombo(keymap, combo),
    comboFor: (command) => comboForCommand(keymap, command),
    isReserved: isReservedCombo,
    assign(combo, command) { const result = assignCombo(keymap, combo, command); if (result.ok) save(result.keymap); return result; },
    unassign(command) { const had = comboForCommand(keymap, command); if (had) save(unassignCommand(keymap, command)); return had; },
  };
}
