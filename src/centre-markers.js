const SVG = 'http://www.w3.org/2000/svg';

// Circle centre markers while a primitive is placed (centre-snap.js): a dot in a ring with a cross at each circle centre on offer,
// drawn over the model so a centre floating over an opening or a hole on the far side is seen. The same look as Create > Hole's
// markers (create.css `.create-centre`). Display only: it never takes pointer events and owns no document state.
// Hooks: each marker is `[data-centre]` with its `data-state` (normal | hover | snapped) and its screen point `data-x` / `data-y`.
export function createCentreMarkers(host, viewport) {
  const layer = document.createElementNS(SVG, 'svg');
  layer.id = 'primitive-centres';
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  let items = [];
  const element = (name, attributes) => {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  function draw() {
    layer.replaceChildren();
    for (const item of items) {
      const q = viewport.project(item.point);
      if (q.visible === false || !Number.isFinite(q.x + q.y)) continue;
      const group = element('g', { class: 'create-centre', 'data-centre': item.key, 'data-state': item.state ?? 'normal', 'data-x': q.x.toFixed(2), 'data-y': q.y.toFixed(2) });
      const arm = 7;
      group.append(
        element('line', { x1: q.x - arm, y1: q.y, x2: q.x + arm, y2: q.y, class: 'create-centre-cross' }),
        element('line', { x1: q.x, y1: q.y - arm, x2: q.x, y2: q.y + arm, class: 'create-centre-cross' }),
        element('circle', { cx: q.x, cy: q.y, r: 4.5, class: 'create-centre-ring' }),
        element('circle', { cx: q.x, cy: q.y, r: 1.8, class: 'create-centre-dot' }),
      );
      layer.append(group);
    }
  }
  return {
    // list: [{ key, point (world), state }] or null (none shown).
    update(list) {
      const next = list ?? [];
      if (!next.length && !items.length) return;
      items = next;
      draw();
    },
    // After every viewport frame: the markers follow the view.
    draw() { if (items.length) draw(); },
    dispose() { layer.remove(); },
  };
}
