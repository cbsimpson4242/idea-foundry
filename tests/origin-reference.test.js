import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createReferences, ORIGIN_PIXELS } from '../src/reference-geometry.js';

const find = (references, name) => references.origin.children.find((child) => child.name === name);

test('origin builds amber positive-quadrant patches, RGB axes and a light point at world zero', () => {
  const references = createReferences();
  try {
    for (const name of ['XY', 'XZ', 'YZ']) {
      const fill = find(references, `origin-plane-${name}`);
      assert.ok(fill?.isMesh, `${name} patch exists`);
      assert.equal(fill.material.color.getHex(), 0xe8a23a, 'amber');
      assert.ok(fill.material.transparent && fill.material.opacity < 0.5, 'translucent');
      const box = new THREE.Box3().setFromBufferAttribute(fill.geometry.getAttribute('position'));
      assert.deepEqual(box.min.toArray(), [0, 0, 0]);
      assert.deepEqual(box.max.toArray(), [1, 1, 0], 'unit patch from the corner');
      assert.ok(find(references, `origin-plane-${name}-outline`), `${name} outline exists`);
    }
    // Each patch lies in its coordinate plane, in the positive quadrant.
    const corner = (name) => new THREE.Vector3(1, 1, 0).applyMatrix4(find(references, `origin-plane-${name}`).matrix).toArray();
    assert.deepEqual(corner('XY'), [1, 1, 0]);
    assert.deepEqual(corner('XZ').map(Math.abs), [1, 0, 1]);
    assert.deepEqual(corner('YZ'), [0, 1, 1]);
    assert.ok(corner('XZ')[1] === 0 || Object.is(corner('XZ')[1], -0));
    for (const [axis, hex] of [['X', 0xe5534b], ['Y', 0x57ab5a], ['Z', 0x4c8dff]]) {
      const line = find(references, `origin-axis-${axis}`);
      assert.equal(line.material.color.getHex(), hex);
      const end = line.geometry.getAttribute('position');
      assert.deepEqual([end.getX(0), end.getY(0), end.getZ(0)], [0, 0, 0]);
    }
    const point = find(references, 'origin-point');
    assert.ok(point?.isPoints);
    assert.deepEqual(point.geometry.getAttribute('position').array.length, 3);
    assert.ok(point.material.color.r > 0.85 && point.material.color.g > 0.85, 'light point');
  } finally {
    references.dispose();
  }
});

test('origin is compact, sized by setExtent, readable through bodies and never pickable', () => {
  const references = createReferences();
  try {
    assert.equal(ORIGIN_PIXELS, 64, 'a constant 64 px on screen (viewport.js converts it to world units each frame)');
    references.setExtent(12.5);
    assert.equal(references.origin.scale.x, 12.5);
    references.setExtent(0);
    assert.ok(references.origin.scale.x > 0, 'never a zero scale');
    references.setExtent(1);
    assert.equal(find(references, 'origin-point').material.size, 4, 'small origin point');
    for (const child of references.origin.children) {
      assert.equal(child.material.depthTest, false, `${child.name} drawn through bodies`);
      const hits = [];
      child.raycast(new THREE.Raycaster(new THREE.Vector3(0.5, 0.5, 5), new THREE.Vector3(0, 0, -1)), hits);
      assert.equal(hits.length, 0, `${child.name} is not pickable`);
    }
  } finally {
    references.dispose();
  }
});

test('origin toggles independently of the grid', () => {
  const references = createReferences();
  try {
    references.setVisible({ grid: true, origin: false });
    assert.equal(references.origin.visible, false);
    assert.equal(references.grid.visible, true);
    references.setVisible({ grid: false, origin: true });
    assert.equal(references.origin.visible, true);
    assert.equal(references.grid.visible, false);
  } finally {
    references.dispose();
  }
});

test('disposing references releases every origin geometry and material', () => {
  const references = createReferences();
  const disposed = [];
  for (const child of references.origin.children) {
    child.geometry.addEventListener('dispose', () => disposed.push(child.geometry));
    child.material.addEventListener('dispose', () => disposed.push(child.material));
  }
  references.dispose();
  for (const child of references.origin.children) {
    assert.ok(disposed.includes(child.geometry), `${child.name} geometry disposed`);
    assert.ok(disposed.includes(child.material), `${child.name} material disposed`);
  }
});
