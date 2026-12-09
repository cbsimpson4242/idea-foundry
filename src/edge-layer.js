const SVG = 'http://www.w3.org/2000/svg';

// Selected and pre-selected edges, drawn as thick screen-space polylines over the canvas, and selected or
// pre-selected vertices as dots. `update({ selected, preselect, vertices, preVertex })` takes lists of flat
// world-space point arrays ([x, y, z, x, y, z, ...]) for edges and [x, y, z] points for vertices; it is cheap and
// is called on every view change.
export function createEdgeLayer(host, viewport) {
  const make = (className) => {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('class', className);
    host.append(path);
    return path;
  };
  const preselectPath = make('edge-pre');
  const selectedPath = make('edge-selected');
  const dots = [];
  const draw = (path, lists) => {
    let d = '';
    for (const points of lists) {
      let connected = false;
      for (let at = 0; at < points.length; at += 3) {
        const p = viewport.project([points[at], points[at + 1], points[at + 2]]);
        if (!p.visible) { connected = false; continue; }
        d += `${connected ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        connected = true;
      }
    }
    path.setAttribute('d', d);
  };
  // Reused circles: one per vertex marker, `kind` is 'selected' or 'pre'.
  const drawDots = (list) => {
    while (dots.length < list.length) {
      const dot = document.createElementNS(SVG, 'circle');
      host.append(dot);
      dots.push(dot);
    }
    dots.forEach((dot, index) => {
      const item = list[index];
      dot.setAttribute('visibility', item ? 'visible' : 'hidden');
      if (!item) return;
      const p = viewport.project(item.point);
      dot.setAttribute('visibility', p.visible ? 'visible' : 'hidden');
      dot.setAttribute('class', item.kind === 'pre' ? 'vertex-pre' : 'vertex-selected');
      dot.setAttribute('cx', p.x.toFixed(1));
      dot.setAttribute('cy', p.y.toFixed(1));
      dot.setAttribute('r', item.kind === 'pre' ? '5' : '5.5');
    });
  };
  return {
    update({ selected = [], preselect = [], vertices = [], preVertex = null } = {}) {
      const markers = [...vertices.map((point) => ({ point, kind: 'selected' })), ...(preVertex ? [{ point: preVertex, kind: 'pre' }] : [])];
      host.toggleAttribute('hidden', !selected.length && !preselect.length && !markers.length);
      draw(selectedPath, selected);
      draw(preselectPath, preselect);
      drawDots(markers);
    },
  };
}
