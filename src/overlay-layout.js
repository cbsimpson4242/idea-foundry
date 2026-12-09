export const LABEL_WIDTH = 112;
export const LABEL_HEIGHT = 26;
const MARGIN = 6;

const overlaps = (x, y, other, gap, w, h) => x < other.left + other.width + gap && x + w + gap > other.left &&
  y < other.top + other.height + gap && y + h + gap > other.top;

// Places one upright dimension label near a projected anchor. Candidate offsets are
// tried in order; the first that stays inside the canvas and clear of every obstacle
// (ViewCube, Box panel, other labels) wins. If nothing is free, the clamped first
// candidate is used so the label always stays reachable. `size` is the label's own size when it is not the dimension label's
// (a gizmo's typed field, gizmo-field.js); `gap` how far it keeps from obstacles.
export function placeLabel(anchor, offsets, width, height, obstacles = [], { size = null, gap = MARGIN } = {}) {
  const w = size?.width ?? LABEL_WIDTH;
  const h = size?.height ?? LABEL_HEIGHT;
  const clampX = (x) => Math.max(MARGIN, Math.min(x, Math.max(MARGIN, width - w - MARGIN)));
  const clampY = (y) => Math.max(MARGIN, Math.min(y, Math.max(MARGIN, height - h - MARGIN)));
  const candidates = offsets.map(([dx, dy]) => [clampX(anchor.x + dx), clampY(anchor.y + dy)]);
  const clear = ([x, y]) => !obstacles.some((box) => overlaps(x, y, box, gap, w, h));
  let free = candidates.find(clear);
  // Crowded canvas: widen outward around the anchor until a clear spot appears.
  for (let radius = 48; !free && radius <= 480; radius += 32) {
    for (let step = 0; !free && step < 16; step++) {
      const angle = step * Math.PI / 8;
      const spot = [clampX(anchor.x - w / 2 + Math.cos(angle) * radius), clampY(anchor.y - h / 2 + Math.sin(angle) * radius)];
      if (clear(spot)) free = spot;
    }
  }
  const [left, top] = free || candidates[0];
  return { left, top, width: w, height: h };
}

// Closest point of a label rectangle to an anchor: leader lines end on its edge.
export const leaderEnd = (anchor, label) => ({
  x: Math.max(label.left, Math.min(anchor.x, label.left + label.width)),
  y: Math.max(label.top, Math.min(anchor.y, label.top + label.height)),
});
