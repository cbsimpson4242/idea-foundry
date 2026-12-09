import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildShellProxy, offsetDirection, removedFaces } from '../src/shell-proxy.js';
import { meshVolume } from './proxy-test-helpers.js';

// The Shell instant preview (shell-proxy.js) against the real kernel: the model before the shell comes from OCCT, the proxy is its
// mesh with the removed faces left out and the rest offset, and its volume is compared with the exact shell's.
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} vs ${b}`);
const topOf = (mesh, z) => mesh.faces.find((face) => face.plane && Math.abs(face.center[2] - z) < 1e-6);
const shell = (mesh, { top = 20, ...extra }) => {
  const face = topOf(mesh, top);
  return { id: 'f9', type: 'shell', body: 'f1', faces: [{ index: face.index, center: face.center }], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: true, ...extra };
};

test('offset directions keep every face plane at the offset distance', () => {
  assert.deepEqual(offsetDirection([[0, 0, 1]]), [0, 0, 1]);
  assert.deepEqual(offsetDirection([[1, 0, 0], [0, 1, 0], [1, 0, 0]]), [1, 1, 0]);
  const corner = offsetDirection([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  corner.forEach((value) => near(value, 1, 1e-12, 'a box corner'));
  const smooth = offsetDirection([[1, 0, 0], [Math.cos(0.01), Math.sin(0.01), 0]]);
  near(Math.hypot(...smooth), 1, 1e-3, 'nearly one direction is one surface');
});

test('an open box: inside, outside and both thicknesses give the exact shell\'s volume', () => {
  const mesh = run([box]);
  for (const extra of [{}, { direction: 'outside', insideThickness: 0, outsideThickness: 2 }, { direction: 'both', insideThickness: 1, outsideThickness: 3 }, { insideThickness: 3.5 }]) {
    const feature = shell(mesh, extra);
    const proxy = buildShellProxy(mesh, feature);
    assert.equal(proxy.reason, undefined, proxy.reason);
    assert.equal(proxy.kind, 'shell');
    near(meshVolume(proxy.mesh), run([box, feature]).volume, 1e-6 * 24000, JSON.stringify(extra));
    assert.equal(proxy.mesh.faces.filter((face) => face.index === topOf(mesh, 20).index).length, 0, 'the removed face is left out');
  }
});

test('an open cylinder: the offset is a fine polygon of the exact one', () => {
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 30 };
  const mesh = run([cylinder]);
  const feature = shell(mesh, { top: 30, insideThickness: 3 });
  const proxy = buildShellProxy(mesh, feature);
  assert.equal(proxy.reason, undefined, proxy.reason);
  const exact = run([cylinder, feature]).volume;
  near(meshVolume(proxy.mesh), exact, 0.01 * exact, 'within 1 %');
});

test('what cannot be drawn gives a reason', () => {
  const mesh = run([box]);
  assert.match(buildShellProxy(mesh, { ...shell(mesh, {}), faces: [{ index: 99, center: [0, 0, 0] }] }).reason, /not in the mesh/);
  assert.match(buildShellProxy(mesh, { ...shell(mesh, {}), insideThickness: 0 }).reason, /no thickness/);
  assert.equal(removedFaces(mesh, { ...shell(mesh, {}), faces: [] }).length, 0, 'a closed hollow body removes nothing');
});
