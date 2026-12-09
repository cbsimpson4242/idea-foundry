import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getOC } from 'replicad';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { featureName, resolveFeatures } from '../src/document.js';
import { brokenInstance, failureMessage, instanceHealthy } from '../src/kernel-failure.js';

// The worker's classification (kernel.worker.js), provoked for real in this replicad-opencascadejs build. The tests run in order:
// the ordinary failures first, then an abort, then a corrupted heap, which leaves this process's instance unusable on purpose.
let aborted = '';
let oc;
before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))), onAbort: (what) => { aborted = String(what ?? '') || 'abort'; } });
  oc = getOC();
});
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
const run = (features) => evaluateDocument(resolveFeatures(features));
const caught = (fn) => { try { fn(); } catch (error) { return error; } assert.fail('expected a failure'); };
const corner = (mesh) => mesh.edges.find((edge) => edge.m[0] === 0 && edge.m[1] === 0 && edge.a[2] !== edge.b[2]);
const fillet = (mesh, size) => { const { a, m, b, d } = corner(mesh); return { id: 'f2', type: 'round', body: 'f1', edges: [{ a, m, b, d }], kind: 'fillet', size }; };

test('an ordinary modeling failure stays a failure of its step, keeps its message, and the instance keeps working', () => {
  const error = caught(() => run([box, fillet(run([box]), 40)]));
  assert.equal(error.featureId, 'f2');
  assert.equal(brokenInstance(error, aborted), '');
  assert.equal(failureMessage(error, { features: [box, fillet(run([box]), 40)], oc }), error.message);
  assert.match(error.message, /^OCCT round failed: The radius is too large/);
  assert.equal(instanceHealthy(oc), true);
  assert.equal(Math.round(run([box]).volume), 1000);
});

test('an OpenCascade C++ exception is a WebAssembly.Exception with a readable class, not a broken instance', () => {
  const exception = caught(() => new oc.gp_Dir(0, 0, 0));
  assert.ok(exception instanceof WebAssembly.Exception, 'native wasm exceptions in this build');
  assert.equal(String(exception), '[object WebAssembly.Exception]');
  assert.equal(brokenInstance(exception, aborted), '');
  assert.deepEqual(oc.getExceptionMessage(exception), ['Standard_ConstructionError', 'gp_Dir() - input vector has zero norm']);
  // Unwrapped (thrown outside a step): the kernel's class and text are shown instead of "[object WebAssembly.Exception]".
  assert.equal(failureMessage(exception, { oc }), 'OCCT evaluation failed: The geometry kernel could not build this (Standard_ConstructionError: gp_Dir() - input vector has zero norm). Try other values.');
  // Wrapped by kernel.js as a step failure ("OCCT round failed: [object WebAssembly.Exception]") or a bare number from an older
  // build: a plain sentence that names the step.
  const features = resolveFeatures([box, fillet(run([box]), 1)]);
  for (const text of ['[object WebAssembly.Exception]', '5263128']) {
    const wrapped = Object.assign(new Error(`OCCT round failed: ${text}`), { featureId: 'f2' });
    assert.equal(brokenInstance(wrapped, aborted), '');
    assert.equal(failureMessage(wrapped, { features, oc }), `OCCT round failed: ${featureName(features, 'f2')} could not be built with these values. Try other values.`);
  }
  assert.equal(instanceHealthy(oc), true, 'the instance is still usable after the exception');
  assert.equal(Math.round(run([box]).volume), 1000);
});

test('a JavaScript failure with a readable message is kept as it is', () => {
  assert.equal(failureMessage(new Error('Pick a face first.')), 'OCCT evaluation failed: Pick a face first.');
  assert.equal(failureMessage(new Error('Pick a face first.'), { prefix: 'OCCT measure failed: ' }), 'OCCT measure failed: Pick a face first.');
  assert.equal(brokenInstance(new Error('Pick a face first.')), '');
  assert.equal(brokenInstance(new RangeError('Invalid array length')), '');
});

test('memory exhausted inside the engine aborts it: a WebAssembly.RuntimeError, and onAbort runs, even if the error is rewrapped', () => {
  assert.equal(aborted, '');
  const error = caught(() => oc.__Znwj(4000000000));
  assert.ok(error instanceof WebAssembly.RuntimeError);
  assert.match(error.message, /^Aborted\(/);
  assert.notEqual(aborted, '', 'Module.onAbort saw it');
  assert.ok(brokenInstance(error, ''), 'the RuntimeError alone identifies it');
  // kernel.js rewraps step errors with a friendly message: the abort still counts.
  assert.ok(brokenInstance(Object.assign(new Error('OCCT round failed: These sizes cannot be built for this edge; use smaller ones.'), { featureId: 'f2' }), aborted));
  assert.ok(brokenInstance(Object.assign(new Error('OCCT round failed: Aborted(). Build with -sASSERTIONS for more info.'), { featureId: 'f2' }), ''));
});

test('a corrupted heap traps; kernel.js reports it as a failure of the step, and the classification sees a broken instance', () => {
  // The heap is put back afterwards, so the garbage collector's clean-up of live objects does not trap for the rest of the run.
  const heap = new Uint8Array(oc.wasmMemory.buffer);
  const saved = heap.slice();
  try {
    heap.fill(0xff);
    const error = caught(() => run([box]));
    assert.equal(error.featureId, 'f1', 'kernel.js blames the step that was running');
    assert.match(error.message, /^OCCT box failed: memory access out of bounds/);
    assert.equal(brokenInstance(error, ''), 'memory access out of bounds');
    assert.equal(instanceHealthy(oc), false, 'the health check after a failure finds it too');
  } finally { new Uint8Array(oc.wasmMemory.buffer).set(saved); }
});
