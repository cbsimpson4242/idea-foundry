// Cost of naming pattern and Mirror copies (docs/TOPOLOGY_NAMING.md, Cost): the editor's preview of a pattern and its Apply, driven
// in Node against the real kernel as the worker runs it (createDocumentEvaluator: the steps before the pattern evaluated first, then
// the pattern previewed in a session, then applied). Cases: a 10 x 10 Bodies pattern of a box with its four top edges filleted; a
// 50-instance Features pattern of a Ø4 cylinder cut through a plate, one Boolean per instance and Combined; a Bodies pattern of 50
// copies of a plate holding a 10 x 10 pattern of 19-sided holes (about 1900 faces). Prints wall times, the evaluator's
// meshRecords phase, and the longest name and the name count of the pattern's result.
// Usage: npm run bench:pattern-naming -- [runs] [case ...] (node tests/pattern-naming-benchmark.js)   (cases: bodies, features, combined, big)
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';

await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const edgeRef = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });

function filletedBox() {
  const box = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 8, width: 8, height: 4 };
  const top = run([box]).edges.filter((edge) => edge.a[2] > 3.9 && edge.b[2] > 3.9);
  const round = { id: 'r1', type: 'round', body: 'b1', kind: 'fillet', size: 1, edges: top.map(edgeRef) };
  const pattern = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'X' }, count: 10, spacing: 12 }, { reference: { origin: 'Y' }, count: 10, spacing: 12 }] };
  return { before: [box, round], pattern };
}
function holes(booleans) {
  const plate = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 400, width: 20, height: 5 };
  const hole = { id: 'h1', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 4, v: 10, diameter: 4, height: 8 };
  const pattern = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['h1'], ...(booleans ? { booleans } : {}), directions: [{ reference: { origin: 'X' }, count: 50, spacing: 7.8 }] };
  return { before: [plate, hole], pattern };
}
function bigBody() {
  // A plate 200 x 200 x 6 (b1, z -3 to 3) with a 10 x 10 Features pattern (one Boolean each) of a 19-sided hole cut through it (a
  // profile Extrude, Symmetric: 19 named side faces each), about 1900 faces; patterned again as a body, 50 copies along Z.
  const plate = { id: 'b1', type: 'box', operation: 'new', placement: { frame: { axis: 'z', sign: 1, offset: -3 } }, u: 0, v: 0, length: 200, width: 200, height: 6 };
  const sides = 19, points = {}, lines = {};
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    points[`p${i}`] = [10 + 4 * Math.cos(a), 10 + 4 * Math.sin(a)];
    lines[`e${i}`] = [`p${i}`, `p${(i + 1) % sides}`];
  }
  const sketch = sketchOf({ id: 's1', points, lines });
  const hole = { id: 'h1', type: 'profile-extrude', sketch: 's1', profiles: [analyzeSketch(sketch).profiles[0].key], operation: 'cut', distance: 5, direction: 'symmetric' };
  const grid = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['h1'], directions: [{ reference: { origin: 'X' }, count: 10, spacing: 18 }, { reference: { origin: 'Y' }, count: 10, spacing: 18 }] };
  const pattern = { id: 'p9', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'Z' }, count: 50, spacing: 10 }] };
  return { before: [plate, sketch, hole, grid], pattern };
}
const CASES = { bodies: ['10 x 10 Bodies pattern of a filleted box', filletedBox], features: ['50-instance Features pattern, one Boolean each', () => holes(null)], combined: ['50-instance Features pattern, Combined', () => holes('combined')], big: ['Bodies pattern of 50 copies of a ~1900-face plate', bigBody] };

const runs = Number(process.argv[2] ?? 3);
const chosen = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(CASES);
const ms = (value) => Math.round(value);
for (const key of chosen) {
  const [label, make] = CASES[key];
  const { before, pattern } = make();
  const evaluator = createDocumentEvaluator();
  try {
    const base = resolveFeatures(before);
    let started = performance.now();
    evaluator.evaluate(base);
    const setup = performance.now() - started;
    const rows = [];
    for (let at = 0; at < runs; at++) {
      const features = resolveFeatures([...before, { ...pattern, directions: pattern.directions?.map((d) => ({ ...d, spacing: d.spacing + at * 1e-3 })) }]);
      started = performance.now();
      const preview = evaluator.evaluate(features, { preview: true, timing: true, session: { id: `s${at}`, before: pattern.id } });
      const previewMs = performance.now() - started;
      started = performance.now();
      const applied = evaluator.evaluate(features, { timing: true });
      const applyMs = performance.now() - started;
      let names = 0, longest = 0;
      const count = (set) => { for (const name of set) { names++; if (name.length > longest) longest = name.length; } };
      for (const face of preview.faces) if (face.name) count(face.name.faces);
      for (const edge of preview.edges) if (edge.name) { count(edge.name.faces[0]); count(edge.name.faces[1]); }
      rows.push({ previewMs: ms(previewMs), previewRecords: ms(preview.timing?.phases?.meshRecords ?? NaN), applyMs: ms(applyMs), applyRecords: ms(applied.timing?.phases?.meshRecords ?? NaN), faces: preview.faces.length, edges: preview.edges.length, names, longest, heapMB: ms(process.memoryUsage().heapUsed / 2 ** 20) });
    }
    console.log(JSON.stringify({ case: label, setupMs: ms(setup), rows }));
  } finally { evaluator.dispose(); }
}
