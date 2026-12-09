import { VIEW_FACES, faceRegions, cssFaceMatrix } from './view-orientation.js';

export const CUBE_SIZE = 64;

// Fusion-style ViewCube built from CSS 3D: six faces, each split 3 x 3 into the face
// itself, four edges and four corners. Regions sharing an edge/corner across faces
// highlight together. Only the camera's rotation drives it, so it redraws on view
// changes and never runs its own loop.
export function createViewCube(host, { onSelect, onHome }) {
  host.classList.add('viewcube');
  const stage = document.createElement('div');
  stage.className = 'viewcube-stage';
  const cube = document.createElement('div');
  cube.className = 'viewcube-cube';
  stage.append(cube);

  const faces = VIEW_FACES.map((face) => {
    const element = document.createElement('div');
    element.className = 'viewcube-face';
    element.dataset.face = face.name;
    for (const region of faceRegions(face)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `viewcube-region ${region.kind}`;
      button.dataset.key = region.key;
      button.dataset.view = region.name;
      button.setAttribute('aria-label', `${region.name} view`);
      button.title = `${region.name} view`;
      // Only the six faces are tab stops; edges and corners stay reachable by pointer.
      if (region.kind !== 'face') button.tabIndex = -1;
      else button.textContent = region.name;
      button.addEventListener('click', () => onSelect(region.direction));
      element.append(button);
    }
    cube.append(element);
    return { face, element };
  });

  // Highlight every region of the hovered edge/corner/face, including its twin on the neighbour.
  const setHot = (key) => host.querySelectorAll('.viewcube-region').forEach((region) =>
    region.classList.toggle('hot', key !== null && region.dataset.key === key));
  stage.addEventListener('pointerover', (event) => setHot(event.target.closest?.('.viewcube-region')?.dataset.key ?? null));
  stage.addEventListener('pointerleave', () => setHot(null));
  stage.addEventListener('focusin', (event) => setHot(event.target.closest?.('.viewcube-region')?.dataset.key ?? null));
  stage.addEventListener('focusout', () => setHot(null));

  const home = document.createElement('button');
  home.type = 'button';
  home.className = 'viewcube-home';
  home.title = 'Home view';
  home.setAttribute('aria-label', 'Home view');
  home.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 9-8 9 8M5.5 9.5V20h13V9.5"/></svg>';
  home.addEventListener('click', () => onHome());
  host.append(stage, home);

  return {
    // `rotation` is the camera's world -> view 3 x 3 matrix, row-major.
    update(rotation) {
      for (const { face, element } of faces) {
        element.style.transform = `matrix3d(${cssFaceMatrix(face, rotation, CUBE_SIZE).map((value) => +value.toFixed(5)).join(',')})`;
      }
      // Third row of the rotation is the camera's offset direction in world space.
      host.dataset.direction = rotation[2].map((value) => (Math.abs(value) < 0.005 ? 0 : value).toFixed(2)).join(',');
    },
  };
}
