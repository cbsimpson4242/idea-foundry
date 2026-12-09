// Screen markers for Move/Copy and Align references: the picked points and lines (blue: on the moving objects, amber: the target)
// and the one a click would take under the pointer. An SVG overlay redrawn on view changes; display only.
const SVG = 'http://www.w3.org/2000/svg';
export function createMoveMarkers(container, viewport) {
  const host = document.createElementNS(SVG, 'svg');
  host.id = 'move-markers';
  host.setAttribute('aria-hidden', 'true');
  container.append(host);
  let items = [];
  const draw = () => {
    host.replaceChildren();
    host.setAttribute('viewBox', `0 0 ${container.clientWidth} ${container.clientHeight}`);
    for (const item of items) {
      if (item.point) {
        const p = viewport.project(item.point);
        if (!p.visible) continue;
        const dot = document.createElementNS(SVG, 'circle');
        dot.setAttribute('class', 'mm-dot'); dot.setAttribute('data-role', item.role ?? 'from');
        dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y); dot.setAttribute('r', item.role === 'hover' ? 4.5 : 5.5);
        host.append(dot);
        if (item.label) {
          const text = document.createElementNS(SVG, 'text');
          text.setAttribute('class', 'mm-label'); text.setAttribute('x', p.x + 8); text.setAttribute('y', p.y - 8); text.textContent = item.label;
          host.append(text);
        }
      }
      if (item.line) {
        const [a, b] = [item.line.a, item.line.b].map((point) => viewport.project(point));
        const line = document.createElementNS(SVG, 'line');
        line.setAttribute('class', 'mm-line'); line.setAttribute('data-role', item.role ?? 'from');
        for (const [key, value] of [['x1', a.x], ['y1', a.y], ['x2', b.x], ['y2', b.y]]) line.setAttribute(key, value);
        host.append(line);
      }
    }
    host.dataset.count = String(items.length);
  };
  return {
    // items: [{ point?, line?: { a, b }, role: 'from' | 'to' | 'hover', label? }]
    update(next = []) {
      const key = JSON.stringify(next);
      if (key === host.dataset.key) return;
      host.dataset.key = key;
      items = next;
      draw();
    },
    draw,
  };
}
// Markers for a reference's geometry: a point is a dot; a line a short segment along it through its point; a plane a dot at its origin.
export function markersOf(geometry, role, label = '') {
  if (!geometry) return [];
  if (geometry.kind === 'point') return [{ point: geometry.point, role, label }];
  if (geometry.kind === 'line') {
    const reach = 12;
    return [{ line: { a: geometry.point.map((value, axis) => value - geometry.dir[axis] * reach), b: geometry.point.map((value, axis) => value + geometry.dir[axis] * reach) }, role }, { point: geometry.point, role, label }];
  }
  return [{ point: geometry.origin, role, label }];
}
