// Overlay layouts: per-primitive dimension labels, leaders and handles (LAYOUTS, one per primitive type).
import { rectCorners } from './box-params.js';
import { frameOf, planePoint } from './frames.js';
import { LABEL_HEIGHT, LABEL_WIDTH, leaderEnd, placeLabel } from './overlay-layout.js';
import { PRIMITIVES, primitiveHasHeight } from './primitives.js';
import { placeSketchHandle } from './sketch-handles.js';
import { cornerHandles, heightHandle, labels, leaders } from './app-elements.js';
import { gizmo, viewport } from './app-state.js';
import { fieldsOf } from './primitive-ui.js';
const unit = (from, to, fallback) => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length < 1e-6 ? fallback : { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
};
const put = (element, rect) => { element.style.left = `${rect.left}px`; element.style.top = `${rect.top}px`; };
const rotateHandle = (handle, direction) => { handle.style.transform = `rotate(${Math.atan2(direction.y, direction.x) + Math.PI / 2}rad)`; };
const setLeaders = (lines) => leaders.forEach((line, index) => {
  const pair = lines[index];
  line.style.display = pair ? '' : 'none';
  if (!pair) return;
  line.setAttribute('x1', pair[0].x); line.setAttribute('y1', pair[0].y);
  line.setAttribute('x2', pair[1].x); line.setAttribute('y2', pair[1].y);
});
const HANDLE_SIZE = 26;
// Handles own the pointer, so labels are kept clear of them as well as of the panel.
// A handle whose spot is under the panel or the view controls (narrow windows dock the panel over the canvas) moves to the
// nearest clear spot; every drag is press-relative, so where the grip sits never changes what a drag means.
const putHandle = (handle, x, y, area, others = []) => {
  // Handles already placed count as obstacles too, so two covered handles never land on the same clear spot.
  const at = area ? placeSketchHandle({ x, y }, area.width, area.height, [...area.obstacles, ...others], HANDLE_SIZE / 2) : { x, y };
  const rect = { left: at.x - HANDLE_SIZE / 2, top: at.y - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE }; put(handle, rect); return rect;
};
// Height arrow and its dimension line, shared by every extruded primitive. `others` are
// handles already placed that the height label must avoid.
function layoutHeight(feature, [u, v], area, others = []) {
  const centre = (offset) => planePoint(feature.plane, u, v, offset);
  const top = viewport.project(centre(feature.height));
  const baseAt = viewport.project(centre(0));
  const normal = frameOf(feature.plane).normal.map((component) => component * Math.sign(feature.height));
  const lift = viewport.screenVector(centre(feature.height), normal);
  const direction = unit({ x: 0, y: 0 }, lift, { x: 0, y: -1 });
  const handle = putHandle(heightHandle, top.x, top.y, area, others);
  rotateHandle(heightHandle, direction);
  heightHandle.dataset.dragX = String(lift.x);
  heightHandle.dataset.dragY = String(lift.y);
  // Height dimension line from base to top, with its label to the side.
  const mid = { x: (top.x + baseAt.x) / 2, y: (top.y + baseAt.y) / 2 };
  const label = placeLabel(mid, [[56, -LABEL_HEIGHT / 2], [-56 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [56, 36], [-56 - LABEL_WIDTH, 36]], area.width, area.height, [...area.obstacles, handle, ...others]);
  put(labels.height, label);
  return { line: [baseAt, top], leader: [mid, leaderEnd(mid, label)], label, handle };
}

// A box's Length and Width labels beside the middle of the first two edges of its rectangle (projected `corners`), out from its
// centre, clear of `avoid` as well as the canvas obstacles.
function placeEdgeLabels(corners, area, avoid = []) {
  const centre = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
  const placed = [...avoid];
  [['length', corners[0], corners[1], { x: 0, y: -1 }], ['width', corners[1], corners[2], { x: 1, y: 0 }]].forEach(([slot, a, b, fallback]) => {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const out = unit(centre, mid, fallback);
    const offsets = [[out.x * 34 - LABEL_WIDTH / 2, out.y * 28 - LABEL_HEIGHT / 2], [-out.x * 34 - LABEL_WIDTH / 2, -out.y * 28 - LABEL_HEIGHT / 2],
      [out.x * 90 - LABEL_WIDTH / 2, out.y * 60 - LABEL_HEIGHT / 2]];
    const spot = placeLabel(mid, offsets, area.width, area.height, [...area.obstacles, ...placed]);
    placed.push(spot);
    put(labels[slot], spot);
  });
}

export const LAYOUTS = {
  box: {
    // All three on the canvas, so Tab goes round Length, Width and Height without leaving it (Fusion's Box does the same).
    editSlots: ['length', 'width', 'height'],
    cornerHandles: 4,
    topCentre: (box) => [box.u + box.length / 2, box.v + box.width / 2],
    size(sketch, area) {
      placeEdgeLabels(rectCorners(sketch).map(([u, v]) => viewport.project(planePoint(sketch.plane, u, v, 0))), area);
      setLeaders([]);
    },
    edit(box, area) {
      const topCorners = rectCorners(box).map(([u, v]) => viewport.project(planePoint(box.plane, u, v, box.height)));
      const topCentre = { x: topCorners.reduce((sum, p) => sum + p.x, 0) / 4, y: topCorners.reduce((sum, p) => sum + p.y, 0) / 4 };
      const placed = [];
      topCorners.forEach((corner, index) => {
        const out = unit(topCentre, corner, { x: 1, y: -1 });
        rotateHandle(cornerHandles[index], out);
        placed.push(putHandle(cornerHandles[index], corner.x - out.x * 17, corner.y - out.y * 17, area, placed));
      });
      const { line, leader, label, handle } = layoutHeight(box, this.topCentre(box), area, placed);
      // Length and Width stay beside the base edges where they were while sizing, clear of the arrows, the height label and the
      // Move gizmo that positions the new box (a label over a gizmo handle would take its clicks).
      const base = rectCorners(box).map(([u, v]) => viewport.project(planePoint(box.plane, u, v, 0)));
      placeEdgeLabels(base, area, [...placed, label, handle, ...(gizmo?.obstacles() ?? [])]);
      setLeaders([line, leader]);
    },
  },
  cylinder: {
    editSlots: ['length', 'height'],
    cornerHandles: 1,
    topCentre: (cylinder) => [cylinder.u, cylinder.v],
    size(sketch, area) {
      const rim = viewport.project(planePoint(sketch.plane, sketch.u + Math.abs(sketch.diameter) / 2, sketch.v, 0));
      const spot = placeLabel(rim, [[18, -LABEL_HEIGHT / 2], [-18 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [18, 30], [-18 - LABEL_WIDTH, 30]], area.width, area.height, area.obstacles);
      put(labels.length, spot);
      setLeaders([]);
    },
    edit(cylinder, area) {
      const { right, up } = frameOf(cylinder.plane);
      const topWorld = planePoint(cylinder.plane, cylinder.u, cylinder.v, cylinder.height);
      // The radial direction that points most to the right on screen keeps the diameter
      // arrow and its label in the open, away from the height arrow at the centre.
      const radial = [right, up, right.map((c) => -c), up.map((c) => -c)]
        .map((direction) => ({ direction, screen: viewport.screenVector(topWorld, direction) }))
        .reduce((best, item) => (item.screen.x > best.screen.x ? item : best));
      const radius = cylinder.diameter / 2;
      const along = (sign) => viewport.project(topWorld.map((value, axis) => value + radial.direction[axis] * radius * sign));
      const rim = along(1);
      const opposite = along(-1);
      const out = unit(viewport.project(topWorld), rim, { x: 1, y: 0 });
      rotateHandle(cornerHandles[0], out);
      const rimHandle = putHandle(cornerHandles[0], rim.x + out.x * 17, rim.y + out.y * 17, area);
      const { line, leader, label, handle } = layoutHeight(cylinder, this.topCentre(cylinder), area, [rimHandle]);
      const mid = { x: (rim.x + opposite.x) / 2, y: (rim.y + opposite.y) / 2 };
      const spot = placeLabel(rim, [[30, -LABEL_HEIGHT / 2], [-30 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [30, 34], [-30 - LABEL_WIDTH, 34]],
        area.width, area.height, [...area.obstacles, label, handle, rimHandle]);
      put(labels.length, spot);
      setLeaders([line, leader, [opposite, rim], [mid, leaderEnd(rim, spot)]]);
    },
  },
};

// Sphere, Torus and Coil: arrows on the rim (one per `handles` entry, each along its own radial direction in the plane), their
// dimension labels beside them, and the height arrow for a coil that has a height.
function rimLayout(editSlots) {
  return {
    editSlots,
    cornerHandles: 0,
    topCentre: (feature) => [feature.u, feature.v],
    size: (sketch, area) => LAYOUTS.cylinder.size(sketch, area),
    edit(feature, area) {
      const { right, up } = frameOf(feature.plane);
      const handles = PRIMITIVES[feature.type].handles;
      const centre = planePoint(feature.plane, feature.u, feature.v, 0);
      const screenCentre = viewport.project(centre);
      const radials = [right, up, right.map((c) => -c), up.map((c) => -c)].map((direction) => ({ direction, screen: viewport.screenVector(centre, direction) }));
      const order = [radials.reduce((best, item) => (item.screen.x > best.screen.x ? item : best))];
      order.push(radials.filter((item) => item !== order[0]).reduce((best, item) => (item.screen.y > best.screen.y ? item : best)));
      const placed = [];
      const lines = [];
      handles.forEach((rim, index) => {
        const radial = order[index % order.length].direction;
        const point = viewport.project(centre.map((value, axis) => value + radial[axis] * rim.radius(feature)));
        const out = unit(screenCentre, point, index ? { x: 0, y: 1 } : { x: 1, y: 0 });
        rotateHandle(cornerHandles[index], out);
        const rect = putHandle(cornerHandles[index], point.x + out.x * 17, point.y + out.y * 17, area, placed);
        placed.push(rect);
        lines.push([screenCentre, point]);
        const slot = fieldsOf(feature.type).find((field) => field.key === rim.key)?.slot;
        if (slot) {
          const spot = placeLabel(point, [[30, -LABEL_HEIGHT / 2], [-30 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [30, 34], [-30 - LABEL_WIDTH, 34]], area.width, area.height, [...area.obstacles, ...placed]);
          placed.push(spot);
          put(labels[slot], spot);
          lines.push([point, leaderEnd(point, spot)]);
        }
      });
      if (primitiveHasHeight(feature)) {
        const { line, leader } = layoutHeight(feature, [feature.u, feature.v], area, placed);
        lines.push(line, leader);
      }
      setLeaders(lines);
    },
  };
}
LAYOUTS.sphere = rimLayout(['length']);
LAYOUTS.torus = rimLayout(['length', 'width']);
LAYOUTS.coil = rimLayout(['length', 'height']);
