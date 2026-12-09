// Fusion-style timeline glyphs: one small SVG per feature kind, drawn on a 20 x 20 grid.
const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"';

const GLYPHS = {
  thread: '<path d="M5 4c0-2 10-2 10 0v12c0 2-10 2-10 0zM5 6l10-2M5 10l10-4M5 14l10-4M5 17l10-3" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  box: `<path ${'d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z"'} ${STROKE}/><path d="M3.5 6 10 9.5 16.5 6M10 9.5v8" ${STROKE}/>`,
  cylinder: `<ellipse cx="10" cy="5" rx="5.5" ry="2.3" ${STROKE}/><path d="M4.5 5v10c0 1.3 2.5 2.3 5.5 2.3s5.5-1 5.5-2.3V5" ${STROKE}/>`,
  move: `<path d="M10 2.5v15M2.5 10h15M10 2.5 8 4.5M10 2.5l2 2M10 17.5l-2-2M10 17.5l2-2M2.5 10l2-2M2.5 10l2 2M17.5 10l-2-2M17.5 10l-2 2" ${STROKE}/>`,
  rotate: `<path d="M15.5 10a5.5 5.5 0 1 1-1.8-4.1M14.5 2.8v3.4h-3.4" ${STROKE}/>`,
  moveRotate: `<path d="M8 2.5v11M2.5 8h11M8 2.5 6.3 4.2M8 2.5l1.7 1.7M8 13.5l-1.7-1.7M8 13.5l1.7-1.7M2.5 8l1.7-1.7M2.5 8l1.7 1.7M13.5 8l-1.7-1.7M13.5 8l-1.7 1.7" ${STROKE}/><path d="M18 14.5a3.5 3.5 0 1 1-1.2-2.6M17.6 10.4v2h-2" ${STROKE}/>`,
  extrude: `<path d="M3.5 15.5 10 18.5l6.5-3-6.5-3z" ${STROKE}/><path d="M3.5 15.5V9M16.5 15.5V9M10 12.5V6" ${STROKE}/><path d="M3.5 9 10 6l6.5 3" ${STROKE}/>`,
  revolve: `<path d="M5 2.5v15" stroke="#e8a23a" stroke-width="1.5" stroke-dasharray="2 1.6" stroke-linecap="round"/><path d="M8 5.5h4v9H8z" ${STROKE}/><path d="M12 5.5c4 .3 6 2 6 4.5s-2 4.2-6 4.5" ${STROKE}/><path d="m16.3 13 1.8 1.6-2.3.8" ${STROKE}/>`,
  sweep: `<ellipse cx="5" cy="14.5" rx="2.5" ry="3" ${STROKE}/><path d="M5 11.5C8 4 12 3.5 17.5 3.5M5 17.5c4-.8 7.5-4 9-8.5 1-2.6 2-3.5 3.5-3.5" ${STROKE}/><path d="M17.5 3.5v2" ${STROKE}/>`,
  loft: `<rect x="3" y="13" width="9" height="4.5" rx=".5" ${STROKE}/><ellipse cx="12.5" cy="5" rx="4.5" ry="2" ${STROKE}/><path d="M3 13 8 5M12 13l5-8M8 5" ${STROKE}/>`,
  sphere: `<circle cx="10" cy="10" r="7" ${STROKE}/><path d="M3 10c0 1.9 3.1 3.2 7 3.2s7-1.3 7-3.2" ${STROKE}/>`,
  torus: `<ellipse cx="10" cy="10.5" rx="8" ry="5" ${STROKE}/><path d="M6 10.2c1.2 1.4 6.8 1.4 8 0M7 11.3c1.5-.9 4.5-.9 6 0" ${STROKE}/>`,
  coil: `<path d="M4 16.5c0-1.4 12-1.4 12-2.8S4 12.3 4 10.9s12-1.4 12-2.8S4 6.7 4 5.3s12-1.4 12-2.8" ${STROKE}/>`,
  pipe: `<path d="M3 15.5c0-6 3.5-9.5 9.5-9.5h4.5" ${STROKE} stroke-width="4.2" stroke="currentColor" stroke-opacity=".35"/><path d="M3 15.5c0-6 3.5-9.5 9.5-9.5h4.5" ${STROKE}/>`,
  hole: `<path d="M2.5 7.5 10 4l7.5 3.5v6.5L10 17.5 2.5 14z" ${STROKE}/><ellipse cx="10" cy="7.6" rx="3" ry="1.4" fill="currentColor"/><path d="M7 7.6v5M13 7.6v5" ${STROKE} stroke-dasharray="1.6 1.4"/>`,
  mirror: `<path d="M10 2v16" stroke="#e8a23a" stroke-width="1.5" stroke-dasharray="2 1.6" stroke-linecap="round"/><path d="M8 5 3 7.5v6L8 16z" ${STROKE}/><path d="M12 5l5 2.5v6L12 16z" ${STROKE} stroke-dasharray="2 1.4"/>`,
  fillet: `<path d="M3.5 16.5h13v-13h-7a6 6 0 0 0-6 6z" ${STROKE}/>`,
  chamfer: `<path d="M3.5 16.5h13v-13h-7l-6 6z" ${STROKE}/>`,
  sketch: `<path d="M3.5 5.5h9v9h-9z" ${STROKE} stroke-dasharray="2.5 1.8"/><path d="M15.5 11.5v6M12.5 14.5h6" stroke="#7fd47f" stroke-width="1.8" stroke-linecap="round"/>`,
  face: `<path d="M3.5 13.5 10 17l6.5-3.5L10 10z" ${STROKE}/><path d="M10 10V3M7.5 5.5 10 3l2.5 2.5" ${STROKE}/>`,
  axis: `<path d="M3 17 17 3" stroke="#e8a23a" stroke-width="1.6" stroke-dasharray="2.4 1.8" stroke-linecap="round"/><path d="M6.5 8.5h5v5h-5z" ${STROKE}/>`,
  point: `<path d="M10 2.5v4M10 13.5v4M2.5 10h4M13.5 10h4" ${STROKE}/><circle cx="10" cy="10" r="2.6" fill="#e8a23a" stroke="currentColor" stroke-width="1.2"/>`,
  canvas: `<rect x="2.5" y="4" width="15" height="12" rx="1" ${STROKE}/><path d="m2.5 13.5 4.5-5 3.5 3.5 2.5-2.5 4.5 4" ${STROKE}/>`,
  decal: `<path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z" ${STROKE}/><path d="M10 9.5 15 7v5.5l-5 2.5z" fill="#e3ae61" fill-opacity=".6" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>`,
  plane: `<path d="m3 14.5 4.5-8.5h9.5l-4.5 8.5z" fill="#e8a23a" fill-opacity=".35" stroke="#e8a23a" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 10.3h5.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>`,
  patternRect: `<rect x="2.5" y="2.5" width="5.5" height="5.5" rx=".8" ${STROKE}/><rect x="12" y="2.5" width="5.5" height="5.5" rx=".8" ${STROKE}/><rect x="2.5" y="12" width="5.5" height="5.5" rx=".8" ${STROKE}/><rect x="12" y="12" width="5.5" height="5.5" rx=".8" ${STROKE}/>`,
  patternCircular: `<circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="3" r="1.6" fill="currentColor"/><circle cx="16.1" cy="6.5" r="1.6" fill="currentColor"/><circle cx="16.1" cy="13.5" r="1.6" fill="currentColor"/><circle cx="10" cy="17" r="1.6" fill="currentColor"/><circle cx="3.9" cy="13.5" r="1.6" fill="currentColor"/><circle cx="3.9" cy="6.5" r="1.6" fill="currentColor"/><path d="M10 10m-7 0a7 7 0 1 1 14 0" ${STROKE} stroke-dasharray="2.5 1.8"/>`,
  patternPath: `<path d="M2.5 17 C5 7,9 5,10 11 S15 3,17.5 3" ${STROKE}/><circle cx="4" cy="14" r="1.6" fill="currentColor"/><circle cx="8.5" cy="9.5" r="1.6" fill="currentColor"/><circle cx="12" cy="11" r="1.6" fill="currentColor"/><circle cx="16" cy="5" r="1.6" fill="currentColor"/>`,
  combine: `<rect x="2.5" y="2.5" width="9" height="9" rx="1.3" ${STROKE}/><rect x="6.5" y="6.5" width="9" height="9" rx="1.3" ${STROKE}/>`,
  shell: `<path d="M3.5 7 10 3.5 16.5 7v6.5L10 17l-6.5-3.5z" ${STROKE}/><path d="M6.7 8.8 10 7l3.3 1.8v3.4L10 14l-3.3-1.8z" fill="#8cc4f0" fill-opacity=".5" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>`,
  split: `<path d="M3.5 5.5 10 3l6.5 2.5v3.5h-13z" ${STROKE}/><path d="M3.5 11v3.5L10 17l6.5-2.5V11z" fill="#8cc4f0" fill-opacity=".5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M1.5 10h17" stroke="#e8a23a" stroke-width="1.5" stroke-dasharray="2.5 1.6" stroke-linecap="round"/>`,
  'offset-face': `<path d="M3.5 16.5h13v-6h-13z" ${STROKE}/><path d="M3.5 8h13" stroke="#e8a23a" stroke-width="1.5" stroke-dasharray="2.2 1.6" stroke-linecap="round"/><path d="M10 10.5V4M7.8 6.2 10 4l2.2 2.2" ${STROKE}/>`,
  draft: `<path d="M5.5 16.5 7.5 4h5l2 12.5z" ${STROKE}/><path d="M10 2v16" stroke="#e8a23a" stroke-width="1.3" stroke-dasharray="2 1.5" stroke-linecap="round"/><path d="M2.5 16.5h15" ${STROKE}/>`,
  scale: `<rect x="2.5" y="9.5" width="8" height="8" rx=".8" ${STROKE}/><path d="M6.5 13.5 16.5 3.5M12 3.5h4.5V8" ${STROKE}/>`,
  'split-face': `<path d="M3 15.5 8 4.5h9l-5 11z" ${STROKE}/><path d="M5.5 10h9" stroke="#e8a23a" stroke-width="1.5" stroke-linecap="round"/>`,
  'delete-face': `<path d="M3.5 16.5h13v-13h-7a6 6 0 0 0-6 6z" ${STROKE} stroke-dasharray="2.2 1.6"/><path d="M3.5 3.5h6M16.5 16.5V10" ${STROKE}/><path d="m11 11 5-5m0 5-5-5" stroke="#e26a5a" stroke-width="1.6" stroke-linecap="round"/>`,
  'move-face': `<path d="M3.5 16.5h9v-7h-9z" ${STROKE}/><path d="M12.5 9.5h4v7h-4" stroke="#e8a23a" stroke-width="1.5" stroke-dasharray="2.2 1.6" fill="none"/><path d="M9.5 5h6M13.5 3l2 2-2 2" ${STROKE}/>`,
  rib: `<path d="M3 17h14v-3H6V3H3z" ${STROKE}/><path d="M6 14V7l7 7z" fill="#8cc4f0" fill-opacity=".6" ${STROKE}/>`,
  web: `<path d="M2.5 17h15v-2.5h-15z" ${STROKE}/><path d="M5 14.5v-8M10 14.5v-8M15 14.5v-8" stroke="#8cc4f0" stroke-width="2"/>`,
  'boundary-fill': `<path d="M3 17V6l5-3h9v11l-5 3z" ${STROKE}/><path d="M6 14V8l3-2h5v6l-3 2z" fill="#8cc4f0" fill-opacity=".7"/>`,
  'replace-face': `<path d="M3.5 16.5h13v-7h-13z" ${STROKE}/><path d="m3 6.5 14-3" stroke="#e8a23a" stroke-width="1.6" stroke-linecap="round"/><path d="M10 9V6" ${STROKE}/>`,
  remove: `<path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z" ${STROKE} stroke-dasharray="2.2 1.6"/><path d="m6.5 7.5 7 5m0-5-7 5" stroke="#e26a5a" stroke-width="1.7" stroke-linecap="round"/>`,
  mesh: `<path d="M10 2.5 17 7.5 14 16.5H6L3 7.5z" ${STROKE}/><path d="M10 2.5 6 16.5M10 2.5l4 14M3 7.5h14" ${STROKE}/>`,
  'mesh-convert': `<path d="M1.8 16.2 6.2 7.4 10.6 16.2z" ${STROKE}/><path d="M1.8 16.2 6.2 12.8 10.6 16.2M6.2 7.4v8.8" ${STROKE}/><path d="M12.2 8.2 15.6 6.2 19 8.2v4.6l-3.4 2-3.4-2z" fill="#8cc4f0" fill-opacity=".5" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M12.2 8.2 15.6 10.2 19 8.2M15.6 10.2v4.6" ${STROKE}/>`,
  import: `<path d="M10 4.5 16.5 8v7L10 18.5 3.5 15V8z" ${STROKE}/><path d="M10 1.5v8M7.5 7 10 9.5 12.5 7" ${STROKE}/>`,
  joint: `<rect x="2.5" y="10" width="7.5" height="7.5" ${STROKE}/><rect x="10" y="2.5" width="7.5" height="7.5" ${STROKE}/><circle cx="10" cy="10" r="2.6" fill="#fff" stroke="#e8a23a" stroke-width="1.5"/>`,
  'as-built-joint': `<rect x="2.5" y="9" width="7.5" height="7.5" ${STROKE}/><rect x="10" y="9" width="7.5" height="7.5" ${STROKE}/><circle cx="10" cy="12.75" r="2.4" fill="#fff" stroke="#e8a23a" stroke-width="1.5"/><path d="M5 5h10m-2-2 2 2-2 2" ${STROKE}/>`,
  'joint-origin': `<path d="M8 12V3" stroke="#3b7dd8" stroke-width="1.6" stroke-linecap="round"/><path d="M8 12h9" stroke="#d9534f" stroke-width="1.6" stroke-linecap="round"/><path d="M8 12l-5 4.5" stroke="#4cae4c" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="12" r="2" fill="#fff" stroke="currentColor" stroke-width="1.2"/>`,
  'rigid-group': `<rect x="2.5" y="7" width="6.5" height="6.5" ${STROKE}/><rect x="11" y="7" width="6.5" height="6.5" ${STROKE}/><path d="M9 10.25h2" stroke="#e8a23a" stroke-width="2.4"/><path d="M4 4h12" ${STROKE}/>`,
  'motion-link': `<circle cx="6.5" cy="10" r="4" ${STROKE}/><circle cx="13.5" cy="10" r="4" ${STROKE}/><path d="M6.5 5.2a8 8 0 0 1 7 0M13.5 14.8a8 8 0 0 1-7 0" stroke="#e8a23a" stroke-width="1.4" fill="none"/>`,
  'mesh-groups': `<path d="M3 3h6.5v6.5H3zM10.5 3H17v6.5h-6.5zM3 10.5h6.5V17H3z" ${STROKE}/><path d="M10.5 10.5H17V17h-6.5z" ${STROKE} stroke-dasharray="2 1.6"/>`,
  fastener: `<path d="M5 2.5h10v4H5zM8 6.5v10.5l2 1.5 2-1.5V6.5M8 9.5h4M8 12.5h4" ${STROKE}/>`,
  validate: `<path d="M10 2.5 16.5 5v5c0 3.6-2.7 6.2-6.5 7.5C6.2 16.2 3.5 13.6 3.5 10V5z" ${STROKE}/><path d="m7 10 2.2 2.2L13.2 8" ${STROKE}/>`,
};

// Join / Cut badge in the bottom-right corner of a primitive's tile.
const BADGES = {
  join: '<circle cx="15.5" cy="15.5" r="4" fill="#2f3744" stroke="currentColor" stroke-width="1.2"/><path d="M13.6 15.5h3.8M15.5 13.6v3.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
  cut: '<circle cx="15.5" cy="15.5" r="4" fill="#2f3744" stroke="currentColor" stroke-width="1.2"/><path d="M13.6 15.5h3.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
  intersect: '<circle cx="15.5" cy="15.5" r="4" fill="#2f3744" stroke="currentColor" stroke-width="1.2"/><path d="M13.7 17.2v-2.6a1.8 1.8 0 0 1 3.6 0v2.6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
};

const nonZero = (values = []) => values.some((value) => Math.abs(value) > 1e-9);

// Which glyph a feature gets. A Move shows move, rotate or both depending on what it changes.
export function glyphFor(feature) {
  if (feature.type === 'move') {
    const moves = nonZero(feature.t);
    const turns = nonZero(feature.r);
    return moves && turns ? 'moveRotate' : turns ? 'rotate' : 'move';
  }
  if (feature.type === 'joint') return feature.asBuilt ? 'as-built-joint' : 'joint';
  if (feature.type === 'face') return 'face';
  if (feature.type === 'sketch') return 'sketch';
  if (feature.type === 'extrude' || feature.type === 'profile-extrude') return 'extrude';
  if (feature.type === 'plane') return 'plane';
  if (['axis', 'point', 'canvas', 'decal'].includes(feature.type)) return feature.type;
  if (feature.type === 'combine') return 'combine';
  if (feature.type === 'shell') return 'shell';
  if (feature.type === 'split') return 'split';
  if (feature.type === 'pattern') return feature.kind === 'circular' ? 'patternCircular' : feature.kind === 'path' ? 'patternPath' : 'patternRect';
  if (feature.type === 'round') return feature.kind === 'chamfer' ? 'chamfer' : 'fillet';
  return feature.type in GLYPHS ? feature.type : 'box';
}

export function timelineIcon(feature) {
  const badge = BADGES[feature.operation] ?? '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = GLYPHS[glyphFor(feature)] + badge;
  return svg;
}
