// Display styles: how bodies are drawn in the viewport. A style changes the picture only, never the model.
//
// Shaded is the normal lit view with appearances and component colours. The others replace those with one look
// for every body, so shape reads without colour: X-Ray (see-through, every edge visible), two matcaps (a fixed
// studio shading that turns with the view) and Hidden Line (edges only, faces in the background colour).
// Selection, Combine tools and analysis overlays keep their colours in every style.

export const DISPLAY_STYLE_KEY = 'idea-foundry.display-style';
export const DISPLAY_STYLES = [
  { id: 'shaded', label: 'Shaded', description: 'Lit bodies with their appearances and colours' },
  { id: 'xray', label: 'X-Ray', description: 'See-through bodies with every edge visible' },
  { id: 'ceramic', label: 'Ceramic', description: 'A light matcap: one studio shading for every body' },
  { id: 'dark', label: 'Dark Gloss', description: 'A dark glossy matcap that shows surface highlights' },
  { id: 'hidden', label: 'Hidden Line', description: 'Edges only, with hidden edges removed' },
];
export const isDisplayStyle = (id) => DISPLAY_STYLES.some((style) => style.id === id);

export function readDisplayStyle(storage) {
  try { const id = storage?.getItem(DISPLAY_STYLE_KEY); return isDisplayStyle(id) ? id : 'shaded'; } catch { return 'shaded'; }
}
export function writeDisplayStyle(storage, id) {
  try {
    if (id === 'shaded' || !isDisplayStyle(id)) storage?.removeItem(DISPLAY_STYLE_KEY);
    else storage?.setItem(DISPLAY_STYLE_KEY, id);
  } catch { /* the style lasts for this session only */ }
}

// Alt+Z flips X-Ray on and off; turning it off returns to the style that was showing before.
export function toggleXray(current, before = 'shaded') {
  if (current !== 'xray') return 'xray';
  return isDisplayStyle(before) && before !== 'xray' ? before : 'shaded';
}
export const isXrayKey = (event) => event.code === 'KeyZ' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

// How each style draws: the body edges' colour and whether they show through bodies, and for a matcap the stops
// of its sphere shading from the highlight (0) to the rim (1). The highlight sits up and to the left.
export const STYLE_LOOK = {
  shaded: { edge: 0x1b2028, edgesThrough: false },
  xray: { edge: 0x93a0ae, edgesThrough: true, opacity: 0.28 },
  ceramic: { edge: 0x2a2d33, edgesThrough: false, matcap: [[0, '#ffffff'], [0.22, '#ece9e3'], [0.55, '#bfbbb4'], [0.82, '#85827d'], [1, '#55524f']] },
  // Dark, but lighter than the black canvas everywhere, with a rim light and pale edges so the outline never disappears.
  dark: { edge: 0x8d97a3, edgesThrough: false, matcap: [[0, '#ffffff'], [0.07, '#c6ced7'], [0.24, '#737b85'], [0.58, '#3d424a'], [0.86, '#22252a'], [1, '#565d67']] },
  hidden: { edge: 0xd2d9e1, edgesThrough: false, face: 0x0d0e10 },
};
export const MATCAP_HIGHLIGHT = { x: 0.36, y: 0.3 };
