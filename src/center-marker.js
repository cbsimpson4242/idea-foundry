const SVG = 'http://www.w3.org/2000/svg';

// The support face's centre, drawn over the viewport while a primitive is being placed: a
// diamond with a crosshair, deliberately unlike the Move gizmo's round white pivot dot (that
// one is the primitive being placed; this one is the face under it). When the primitive is
// aligned to it the marker turns green, adds a ring and reads "Centered". Display only: it
// never takes pointer events and owns no document state.
export function createCenterMarker(host, viewport) {
  const root = document.createElement('div');
  root.id = 'support-center';
  root.hidden = true;
  root.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-16 -16 32 32');
  const shapes = [
    ['circle', { class: 'sc-ring', r: 14 }],
    ['path', { class: 'sc-diamond', d: 'M0 -9 L9 0 L0 9 L-9 0 Z' }],
    ['path', { class: 'sc-cross', d: 'M-14 0 H-4 M4 0 H14 M0 -14 V-4 M0 4 V14' }],
  ];
  for (const [name, attributes] of shapes) {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    svg.append(element);
  }
  const label = document.createElement('span');
  label.className = 'sc-label';
  root.append(svg, label);
  host.append(root);

  return {
    element: root,
    // state: null (hide) or { world, aligned }.
    update(state) {
      const at = state && viewport.project(state.world);
      const visible = Boolean(at?.visible);
      root.hidden = !visible;
      root.dataset.aligned = String(Boolean(state?.aligned));
      label.textContent = state?.aligned ? 'Centered' : 'Face center';
      if (!visible) return;
      root.style.left = `${at.x}px`;
      root.style.top = `${at.y}px`;
    },
    dispose() { root.remove(); },
  };
}
