// Prints every face and edge record name the kernel hands the page (`name`, `priorName`, `mainName`, the order fields inside them)
// for the naming models (tests/naming-models.js, tests/pattern-main-record.js and a few more), one line per record, so two versions
// of the kernel can be compared record for record (`diff` of two runs). Not a test.
// Usage: node tests/mesh-records-dump.js > records.txt
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject } from '../src/project.js';
import * as naming from './naming-models.js';
import { MODELS } from './pattern-main-record.js';

await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const run = (features) => evaluateDocument(resolveFeatures(features));
const XY = { origin: 'XY' };
const edgeRef = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
const cases = [];
const add = (label, steps) => cases.push([label, steps]);
const stepsOf = (model) => (Array.isArray(model) ? model : model.steps);

add('threeBlocks', naming.threeBlocks());
add('threeBlocks-longer', naming.threeBlocks({ length: 24 }));
add('laterJoin', naming.laterJoin());
add('laterJoin-reach', naming.laterJoin({ reach: 13 }));
const variants = {
  rectangularBodies: [{}, { count: 5 }, { count: 2 }, { spacing: 35 }, { length: 24 }, { insert: true }],
  featuresJoined: [{}, { count: 5 }, { count: 2 }, { spacing: 12 }, { length: 5 }, { insert: true }],
  circularBodies: [{}, { count: 6 }, { angle: 180 }, { height: 12 }, { insert: true }],
  combinedPockets: [{}, { count: 5 }, { spacing: 12 }, { length: 5 }, { insert: true }],
  mirroredBody: [{}, { offset: 1 }, { length: 12 }, { insert: true }],
  mirroredFeature: [{}, { offset: 21 }, { length: 5 }, { insert: true }],
  mirrorOfPatterned: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }, { plane: -60 }],
  patternOfMirrored: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }, { plane: 9 }],
  patternOfMirrorJoined: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }],
  patternOfBodyAndCopy: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }, { shift: 25 }],
  copyOfPatterned: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }],
  patternOfPatterned: [{}, { count: 4 }, { count: 2 }, { suppressed: ['1,0'] }],
  twoPatterns: [{}, { count: 4 }, { booleans: null }, { suppressed: ['1,0'] }],
  mergedInstances: [{}, { count: 4 }, { spacing: 6 }, { spacing: 2 }],
};
for (const [name, list] of Object.entries(variants)) for (const options of list) add(`${name}${JSON.stringify(options)}`, stepsOf(naming[name](options)));
for (const [name, model] of Object.entries(MODELS)) {
  add(`main:${name}`, model.steps());
  for (const [label, options] of Object.entries(model.edits)) add(`main:${name}:${label}`, model.steps(options));
}
// The benchmark's 10 x 10 Bodies pattern of a filleted box, and a 12-instance Features pattern of a hole (each and Combined).
{
  const box = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 8, width: 8, height: 4 };
  const top = run([box]).edges.filter((edge) => edge.a[2] > 3.9 && edge.b[2] > 3.9);
  const round = { id: 'r1', type: 'round', body: 'b1', kind: 'fillet', size: 1, edges: top.map(edgeRef) };
  add('bodies10x10', [box, round, { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'X' }, count: 10, spacing: 12 }, { reference: { origin: 'Y' }, count: 10, spacing: 12 }] }]);
  const plate = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 100, width: 20, height: 5 };
  const hole = { id: 'h1', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 4, v: 10, diameter: 4, height: 8 };
  for (const booleans of [undefined, 'combined']) add(`holes-${booleans ?? 'each'}`, [plate, hole, { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['h1'], ...(booleans ? { booleans } : {}), directions: [{ reference: { origin: 'X' }, count: 12, spacing: 7.8 }] }]);
}
// Recorded fixtures with Shell, Thread and face-edit names (the earlier and the prior views).
const fixtures = new URL('./fixtures/', import.meta.url);
for (const dir of ['', 'face-edits/']) {
  for (const file of (await readdir(new URL(dir, fixtures))).filter((name) => /main.*\.foundry\.json$/.test(name)).sort()) {
    add(`fixture:${dir}${file}`, parseProject(await readFile(new URL(`${dir}${file}`, fixtures), 'utf8')).features);
  }
}

let count = 0;
const pick = (record) => JSON.stringify({ name: record.name, priorName: record.priorName, mainName: record.mainName, keys: Object.keys(record).filter((key) => /name/i.test(key)) });
for (const [label, steps] of cases) {
  let mesh;
  try { mesh = run(steps); } catch (error) { console.log(`${label} FAILED ${error.message}`); continue; }
  for (const face of mesh.faces) { console.log(`${label} face ${face.body} ${face.index} ${pick(face)}`); count++; }
  for (const [list, kind] of [[mesh.edges, 'edge'], [mesh.selectionEdges, 'selection']]) {
    for (const edge of list) { console.log(`${label} ${kind} ${edge.body} ${edge.key ?? ''} ${edge.m.map((v) => v.toFixed(6)).join(',')} ${pick(edge)}`); count++; }
  }
}
console.error(`${cases.length} models, ${count} records`);
