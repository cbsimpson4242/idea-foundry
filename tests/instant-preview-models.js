// The parts the instant-preview benchmark and browser test round, built once in Node with the real kernel and saved as project
// files (opened through File > Open, as tests/pad-browser.js does), so every run starts from the same exact model:
//   cylinder  Ø40 × 40 mm; its top rim is the edge of the reported case (Chamfer, Two Distances 16.4 × 17.7 mm).
//   box       40 × 30 × 20 mm; its top front edge (y = 0) is filleted.
//   vented    the 100 × 100 × 40 mm body on four filleted foot pads (tests/pad-model.js) with 36 Ø6 mm vents cut through it;
//             its top front edge (y = -50) is filleted, which OpenCascade carries round the whole tangent loop of the top face.
// Each case names the edge to pick (its exact record from the kernel) and the camera-visible point to aim at.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { padModel } from './pad-model.js';

const close = (a, b, t = 1e-6) => Math.abs(a - b) <= t;

export function ventedModel(run) {
  const features = padModel(run);
  let next = features.length + 1;
  for (const x of [-30, -18, -6, 6, 18, 30]) for (const y of [-30, -18, -6, 6, 18, 30]) {
    features.push({ id: `f${next++}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: x, v: y, diameter: 6, height: 40 });
  }
  return features;
}

export async function instantPreviewProjects() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const run = (list) => evaluateDocument(resolveFeatures(list));
  const directory = await mkdtemp(join(tmpdir(), 'foundry-instant-'));
  const save = async (name, features) => {
    const path = join(directory, `${name}.foundry.json`);
    await writeFile(path, serializeProject({ name, features, metadata: {}, timelinePosition: features.length }));
    return path;
  };
  const cylinder = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 40 }];
  const box = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 }];
  const vented = ventedModel(run);
  const cases = {};
  for (const [name, features, pick, aim] of [
    ['cylinder', cylinder, (edge) => edge.curve === 'CIRCLE' && close(edge.m[2], 40), [0, -20, 40]],
    ['box', box, (edge) => edge.curve === 'LINE' && close(edge.a[1], 0) && close(edge.b[1], 0) && close(edge.a[2], 20) && close(edge.b[2], 20), [20, 0, 20]],
    ['vented', vented, (edge) => edge.curve === 'LINE' && close(edge.a[1], -50) && close(edge.b[1], -50) && close(edge.a[2], 40) && close(edge.b[2], 40), [0, -50, 40]],
  ]) {
    const mesh = run(features);
    const edge = mesh.edges.find(pick);
    if (!edge) throw new Error(`${name}: the edge to round was not found`);
    cases[name] = { path: await save(name, features), count: features.length, volume: mesh.volume, triangles: mesh.triangles.length / 3, edge: { key: edge.key, a: edge.a, m: edge.m, b: edge.b }, aim };
  }
  return cases;
}
