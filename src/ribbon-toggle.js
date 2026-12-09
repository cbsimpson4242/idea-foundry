// The ribbon is optional. This keeps the choice across sessions and mirrors it on <body>, where the
// stylesheet hides the ribbon and shows the sketch palette's own Finish / Cancel buttons instead.
export const RIBBON_HIDDEN_KEY = 'idea-foundry.ribbon-hidden';

export function readRibbonHidden(storage) {
  try { return storage?.getItem(RIBBON_HIDDEN_KEY) === '1'; } catch { return false; }
}

export function writeRibbonHidden(storage, hidden) {
  try {
    if (hidden) storage?.setItem(RIBBON_HIDDEN_KEY, '1');
    else storage?.removeItem(RIBBON_HIDDEN_KEY);
  } catch { /* private mode or a full store: the choice lasts for this session only */ }
}

// Ctrl+F1 (Cmd+F1 on macOS), the usual "collapse the ribbon" key.
export function isRibbonToggleKey(event) {
  return event.key === 'F1' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

export function installRibbonToggle({ root, button, storage, onChange }) {
  let hidden = readRibbonHidden(storage);
  const apply = () => {
    root.classList.toggle('ribbon-hidden', hidden);
    button.setAttribute('aria-pressed', String(!hidden));
    const label = hidden ? 'Show the ribbon' : 'Hide the ribbon';
    button.setAttribute('aria-label', label);
    button.title = `${label} (Ctrl+F1)`;
  };
  const set = (next) => {
    if (next === hidden) return;
    hidden = next;
    writeRibbonHidden(storage, hidden);
    apply();
    onChange?.(hidden);
  };
  button.addEventListener('click', () => set(!hidden));
  apply();
  return { get hidden() { return hidden; }, set, toggle: () => set(!hidden) };
}
