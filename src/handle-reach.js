import { placeSketchHandle } from './sketch-handles.js';

// On-canvas drag handles sit on the model point they edit, but a command panel, the ViewCube, the navigation bar or the
// document banner can be drawn over that point (in a narrow window the panels move to the bottom and span the canvas). A
// handle whose point is covered is drawn at the nearest clear spot instead, with a leader back to its point, so it can
// always be grabbed. Every handle here drags by pointer movement (or by the nearest model point to the pointer), never by
// where the grip itself sits, so moving the grip does not change what a drag means.

// Everything drawn over the canvas that a handle must stay out from under.
const COVERS = 'section[role="group"],section[role="dialog"],#view-cube,#home-view,#nav-bar,#doc-banner';

// The visible covers inside `container`, in its own pixel coordinates.
export function coverRects(container) {
  const area = container.getBoundingClientRect();
  const rects = [];
  for (const element of container.querySelectorAll(COVERS)) {
    if (element.hidden || element.closest('[hidden]')) continue;
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    rects.push({ left: box.left - area.left, top: box.top - area.top, width: box.width, height: box.height });
  }
  return rects;
}

// Where a grip of `radius` px drawn for `point` (container pixels) can be grabbed: the point itself when it is inside the
// canvas and nothing covers it, otherwise the nearest clear spot. `moved` says whether a leader is needed.
export function reachableSpot(point, container, radius = 14, covers = coverRects(container)) {
  const spot = placeSketchHandle(point, container.clientWidth, container.clientHeight, covers, radius);
  return { x: spot.x, y: spot.y, moved: Math.hypot(spot.x - point.x, spot.y - point.y) > 0.5 };
}
