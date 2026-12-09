import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABEL_HEIGHT, LABEL_WIDTH, leaderEnd, placeLabel } from '../src/overlay-layout.js';

const inside = (label, width, height) => label.left >= 0 && label.top >= 0 &&
  label.left + label.width <= width && label.top + label.height <= height;

test('labels use the first free offset and stay inside the canvas', () => {
  const label = placeLabel({ x: 300, y: 200 }, [[20, 0], [-150, 0]], 800, 600);
  assert.deepEqual([label.left, label.top], [320, 200]);
  const edge = placeLabel({ x: 790, y: 595 }, [[20, 20]], 800, 600);
  assert.ok(inside(edge, 800, 600));
  const tiny = placeLabel({ x: 5, y: 5 }, [[-200, -200]], 90, 40);
  assert.ok(tiny.left >= 6 && tiny.top >= 6);
});

test('labels skip obstacles such as the Box panel and ViewCube', () => {
  const panel = { left: 500, top: 100, width: 250, height: 300 };
  const label = placeLabel({ x: 480, y: 200 }, [[20, 0], [-150, 0]], 800, 600, [panel]);
  assert.equal(label.left, 330, 'moved to the second, clear candidate');
  assert.ok(label.left + LABEL_WIDTH <= panel.left || label.left >= panel.left + panel.width);
  const wide = placeLabel({ x: 480, y: 200 }, [[20, 0]], 800, 600, [panel]);
  assert.ok(inside(wide, 800, 600) && !(wide.left < 750 && wide.left + LABEL_WIDTH > 500 && wide.top < 400 && wide.top + LABEL_HEIGHT > 100),
    'a crowded anchor searches outward for a clear spot');
  const blocked = placeLabel({ x: 40, y: 30 }, [[20, 0]], 120, 60, [{ left: 0, top: 0, width: 120, height: 60 }]);
  assert.ok(inside(blocked, 120, 60), 'with nowhere clear the label is still reachable');
});

test('leader lines end on the label border nearest the anchor', () => {
  const label = { left: 100, top: 50, width: LABEL_WIDTH, height: LABEL_HEIGHT };
  assert.deepEqual(leaderEnd({ x: 0, y: 0 }, label), { x: 100, y: 50 });
  assert.deepEqual(leaderEnd({ x: 150, y: 400 }, label), { x: 150, y: 50 + LABEL_HEIGHT });
  assert.deepEqual(leaderEnd({ x: 120, y: 60 }, label), { x: 120, y: 60 });
});
