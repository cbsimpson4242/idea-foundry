// Builds the documents of tests/fixtures/shell-notch2-*.foundry.json and records what a build gives for them, so the values in
// tests/fixtures/shell-notch2-main-values.json can be made again and checked. Not part of the test suite (no `.test.js`): it is run
// on a checkout of the release the values stand for (the commit named in that file's `release`), with the six earlier notch fixtures
// (tests/fixtures/shell-notch-main-{f,g,both}.foundry.json) copied into its tests/fixtures/ and this file into its tests/:
//
//   RELEASE=<commit> node tests/shell-notch-main-generate.js <out dir>
//
// It writes the new fixtures as that release saves them (the names its picks store) and `shell-notch2-main-values.json` into
// `<out dir>`, and prints the values. Run on this version instead, it prints what this version gives (the documents it would write
// are then this version's picks, not the release's: compare the values only).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellFaceReference } from '../src/shell.js';
import { exactFaceReference } from '../src/face-reference.js';
import { parseProject, serializeProject } from '../src/project.js';

const SAVED = '2026-12-12T12:00:00.000Z';
const APP = 'Idea Foundry 3.0';
const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
// A model's values (as tests/shell-thread-naming.test.js notchValues): volume, bodies, faces, display vertices (count and hash), the
// blend faces' names and boxes, and what was brought up to date; or the step that failed and its message.
export const notchValues = (features) => {
  try {
    const mesh = run(features);
    const blends = mesh.faces.filter((face) => face.name?.faces.some((name) => /:blend:/.test(name)))
      .map((face) => ({ name: face.name.faces.join('|'), min: face.bounds.min.map((value) => Math.round(value * 1e6) / 1e6 + 0), max: face.bounds.max.map((value) => Math.round(value * 1e6) / 1e6 + 0) }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return { volume: mesh.volume, bodies: mesh.bodies.map((body) => body.id), faces: mesh.faces.length, vertices: mesh.vertices.length,
      hash: createHash('sha1').update(Buffer.from(new Float32Array(mesh.vertices).buffer)).digest('hex'), blends, refresh: mesh.faceRefresh ?? null };
  } catch (error) { return { failed: error.featureId, message: error.message }; }
};

// The second notch: a rectangle across G (the front's second e5 piece, x 29 to 40) from x 33 to 36, added to the block's sketch (f1),
// so G is cut in two (G1, x 29 to 33; G2, x 36 to 40), and the block's Extrude (f2) takes the region it took before (the one with e1).
export const secondNotch = (features) => features.map((step) => {
  if (step.id === 'f1') {
    const points = [...step.points, { id: 'm1', u: 33, v: -3 }, { id: 'm2', u: 36, v: -3 }, { id: 'm3', u: 36, v: 3 }, { id: 'm4', u: 33, v: 3 }];
    const entities = [...step.entities, ...[['e10', 'm1', 'm2'], ['e11', 'm2', 'm3'], ['e12', 'm3', 'm4'], ['e13', 'm4', 'm1']].map(([id, a, b]) => ({ id, kind: 'line', a, b, construction: false }))];
    return { ...step, points, entities };
  }
  if (step.id === 'f2') {
    const sketch = secondNotch(features.filter((other) => other.id === 'f1'))[0];
    const keys = analyzeSketch(sketch).profiles.map((profile) => profile.key).filter((key) => key.includes('\\"e1\\"'));
    if (keys.length !== 1) throw new Error(`expected one region with e1, found ${keys.length}`);
    return { ...step, profiles: keys };
  }
  return step;
});
// e1 runs to x 20, so F's middle point lies on e1 (as tests/shell-thread-naming.test.js notchLonger).
export const notchLonger = (features) => features.map((step) => (step.id === 'f1' ? { ...step, points: step.points.map((point) => (point.id === 'p2' ? { ...point, u: 20 } : point)) } : step));

// The front faces of the shelled block (y 0, facing -y), from left to right.
const fronts = (mesh) => mesh.faces.filter((face) => face.body === 'f2' && face.normal === '-y' && Math.abs(face.bounds.min[1]) < 1e-9).sort((a, b) => a.bounds.min[0] - b.bounds.min[0]);

// A block 40 x 20 x 10 (f1) with a slot cut across its top from x 18 to 22, 4 mm deep (f2): its top is two faces of one name, and so
// are the two edges along its front; a box (f3) Joined at its back right, x 30 to 50, y 2 to 20, 5 mm tall (its top below the block's);
// a Fillet on the right front-top edge (f4), picked on the model it sees. No Shell and no face edit.
const slotBase = () => [
  { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 20, height: 10 },
  { id: 'f2', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: 6 } }, u: 18, v: -1, length: 4, width: 22, height: 5 },
  { id: 'f3', type: 'box', operation: 'join', placement: XY, u: 30, v: 2, length: 20, width: 18, height: 5 },
];
// The upstream edit: the box (f3) 10 mm tall, its top in the plane of the block's right top piece, with which it merges.
export const slotRaised = (features) => features.map((step) => (step.id === 'f3' ? { ...step, height: 10 } : step));

const project = (name, features) => serializeProject({ name, features, metadata: {}, timelinePosition: features.length }, { now: new Date(SAVED), app: APP });

async function main() {
  const out = process.argv[2];
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const fixture = async (key) => parseProject(await readFile(new URL(`./fixtures/shell-notch-main-${key}.foundry.json`, import.meta.url), 'utf8')).features;
  const [f, g, both] = [await fixture('f'), await fixture('g'), await fixture('both')];
  const shelled = f.slice(0, 3);
  const [F] = fronts(run(shelled));
  // A face Extrude of F as a new body, and an Offset Face of F, picked on the shelled block as the interface picks them.
  const extrude = [...shelled, { id: 'f4', type: 'extrude', body: 'f2', plane: F.plane, pivot: [...F.center], faceRef: exactFaceReference(F, { named: true }), distance: 3, operation: 'new' }];
  const offset = [...shelled, { id: 'f4', type: 'offset-face', body: 'f2', faces: [shellFaceReference(F)], distance: 1 }];
  const base = slotBase();
  const front = run(base).edges.filter((edge) => edge.body === 'f1' && Math.abs(edge.m[1]) < 1e-9 && Math.abs(edge.m[2] - 10) < 1e-9).sort((a, b) => a.m[0] - b.m[0]);
  if (front.length !== 2) throw new Error(`expected two front-top edges, found ${front.length}`);
  const right = front[1];
  const slot = [...base, { id: 'f4', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [{ a: right.a, m: right.m, b: right.b, d: right.d, ...(right.name ? { name: right.name } : {}) }] }];
  const documents = {
    extrude: project('Closed shell over a notched front, its first front face pushed out', extrude),
    offset: project('Closed shell over a notched front, its first front face offset', offset),
    slot: project('Slotted block with a Fillet on the right front-top edge', slot),
  };
  // The model after each step but a sketch.
  const steps = (features) => Object.fromEntries(features.flatMap((step, at) => (step.type === 'sketch' ? [] : [[step.id, notchValues(features.slice(0, at + 1))]])));
  const values = {
    release: process.env.RELEASE ?? null,
    f: { notched: notchValues(secondNotch(f)), longer: notchValues(notchLonger(f)), longerNotched: notchValues(secondNotch(notchLonger(f))) },
    g: { notched: notchValues(secondNotch(g)), longer: notchValues(notchLonger(g)), longerNotched: notchValues(secondNotch(notchLonger(g))) },
    both: { notched: notchValues(secondNotch(both)), longer: notchValues(notchLonger(both)), longerNotched: notchValues(secondNotch(notchLonger(both))) },
    extrude: { steps: steps(extrude), notched: notchValues(secondNotch(extrude)) },
    offset: { steps: steps(offset), notched: notchValues(secondNotch(offset)) },
    slot: { stored: slot[3].edges[0].name ?? null, steps: steps(slot), raised: notchValues(slotRaised(slot)) },
  };
  if (out) {
    await mkdir(out, { recursive: true });
    for (const [key, text] of Object.entries(documents)) await writeFile(`${out}/shell-notch2-main-${key}.foundry.json`, text);
    await writeFile(`${out}/shell-notch2-main-values.json`, `${JSON.stringify(values)}\n`);
  }
  console.log(JSON.stringify(values, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
