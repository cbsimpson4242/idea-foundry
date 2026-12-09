// Joint glyphs on the canvas, in the manner of Fusion's: a round badge at each joint with the motion type's symbol and its free axis
// drawn through it, and a small X/Y/Z triad at each Joint Origin. An SVG overlay in screen pixels (so it keeps its size at any zoom),
// redrawn on view changes; display only, except that a click on a badge picks that joint.
const SVG = 'http://www.w3.org/2000/svg';
const SYMBOLS = { rigid: '▣', revolute: '⟳', slider: '⇕', cylindrical: '◎', 'pin-slot': '⊸', planar: '▱', ball: '●' };
const AXIS_COLORS = { x: '#d9534f', y: '#4cae4c', z: '#3b7dd8' };
const make = (tag, attributes = {}) => { const node = document.createElementNS(SVG, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };

export function createJointGlyphs(container, viewport, { onPick = () => {}, onEdit = () => {} } = {}) {
  const host = make('svg', { id: 'joint-glyphs', 'aria-hidden': 'true' });
  host.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:2';
  container.append(host);
  let items = [];
  let interactive = true;
  // Screen direction of a world direction at a point, `length` pixels long.
  const screenDir = (origin, dir, length) => {
    const reach = viewport.unitsPerPixel(origin) * 40;
    const a = viewport.project(origin);
    const b = viewport.project(origin.map((value, i) => value + dir[i] * reach));
    const dx = b.x - a.x, dy = b.y - a.y, size = Math.hypot(dx, dy);
    return size < 1e-6 ? null : [dx / size * length, dy / size * length];
  };
  const draw = () => {
    host.replaceChildren();
    host.setAttribute('viewBox', `0 0 ${container.clientWidth} ${container.clientHeight}`);
    for (const item of items) {
      if (!item.frame) continue;
      const p = viewport.project(item.frame.origin);
      if (!p.visible) continue;
      const group = make('g', { 'data-joint-glyph': item.id, 'data-kind': item.kind, ...(item.motion ? { 'data-motion': item.motion } : {}), 'data-selected': String(Boolean(item.selected)) });
      if (item.kind === 'origin') {
        for (const letter of ['x', 'y', 'z']) {
          const d = screenDir(item.frame.origin, item.frame[letter], 22);
          if (d) group.append(make('line', { x1: p.x, y1: p.y, x2: p.x + d[0], y2: p.y + d[1], stroke: AXIS_COLORS[letter], 'stroke-width': item.selected ? 3 : 2 }));
        }
        group.append(make('circle', { cx: p.x, cy: p.y, r: 4, fill: '#fff', stroke: '#444', 'stroke-width': 1.2 }));
      } else {
        for (const axis of item.axes ?? []) {
          const d = screenDir(item.frame.origin, axis, 30);
          if (d) group.append(make('line', { x1: p.x - d[0], y1: p.y - d[1], x2: p.x + d[0], y2: p.y + d[1], stroke: '#e8a23a', 'stroke-width': 2, 'stroke-dasharray': '4 3' }));
        }
        group.append(make('circle', { cx: p.x, cy: p.y, r: 11, fill: item.selected ? '#ffe7b3' : '#ffffff', stroke: item.loop ? '#a06cd5' : '#2b6cb0', 'stroke-width': item.selected ? 2.6 : 1.8 }));
        const text = make('text', { x: p.x, y: p.y + 4.5, 'text-anchor': 'middle', 'font-size': 13, fill: '#1d3c5e' });
        text.textContent = SYMBOLS[item.motion] ?? '?';
        group.append(text);
        const title = make('title');
        title.textContent = item.title ?? item.id;
        group.append(title);
      }
      // While a command picks, clicks go through to the canvas (a joint origin is then a snap, not a selection).
      group.style.pointerEvents = interactive ? 'auto' : 'none';
      group.style.cursor = 'pointer';
      group.addEventListener('pointerdown', (event) => { event.stopPropagation(); event.preventDefault(); });
      group.addEventListener('click', (event) => { event.stopPropagation(); onPick(item.id, item.kind); });
      group.addEventListener('dblclick', (event) => { event.stopPropagation(); onEdit(item.id); });
      host.append(group);
    }
    host.dataset.count = String(items.length);
  };
  return {
    // items: [{ id, kind: 'joint' | 'origin', motion?, frame, axes?: [dir], selected?, loop?, title? }]
    update(next = [], options = {}) {
      const key = JSON.stringify([next, options.interactive !== false]);
      if (key === host.dataset.key) return;
      host.dataset.key = key;
      items = next;
      interactive = options.interactive !== false;
      draw();
    },
    draw,
  };
}
