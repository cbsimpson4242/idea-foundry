import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

before(async () => {
  await kernel.initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});
const base = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const tool = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 0, diameter: 10, height: 10 };
const evaluator = () => kernel.createDocumentEvaluator();
const run = (session, features) => session.evaluate(resolveFeatures(features));
const equalMesh = (actual, expected) => assert.deepEqual(actual, expected);

test('a changing primitive reuses its exact unchanged history instead of rebuilding it', () => {
  const session = evaluator();
  const build = kernel.BUILDERS.box;
  let builds = 0;
  kernel.BUILDERS.box = (...args) => { builds++; return build(...args); };
  try {
    run(session, [base]);
    for (const height of [10, 12, 14, 16]) run(session, [base, { ...tool, height }]);
    assert.equal(builds, 1, 'the unchanged base must be built only once');
  } finally { kernel.BUILDERS.box = build; session.dispose(); }
});

test('cached evaluation agrees with fresh replay across new, Join, Cut, upstream edits and Undo/Redo', () => {
  const session = evaluator();
  const joining = { ...tool, operation: 'join', u: 15, v: 10 };
  const cutting = { ...joining, operation: 'cut', height: 40 };
  const programs = [[base], [base, tool], [base, { ...tool, height: 12 }], [base, joining], [base, cutting],
    [{ ...base, length: 40 }, cutting], [base, tool], [base], [], [base, tool]];
  try {
    for (const features of programs) equalMesh(run(session, features), kernel.evaluateDocument(resolveFeatures(features)));
  } finally { session.dispose(); }
});

test('refused evaluations cannot poison the cached base, and output buffers remain independently owned', () => {
  const session = evaluator();
  try {
    const first = run(session, [base, tool]);
    structuredClone(first, { transfer: [first.vertices.buffer, first.normals.buffer, first.triangles.buffer] });
    const invalid = { ...tool, operation: 'join', u: 200 };
    assert.throws(() => run(session, [base, invalid]), /Join needs/);
    assert.throws(() => run(session, [{ ...base, length: 0 }, tool]), /non-zero/);
    equalMesh(run(session, [base, tool]), kernel.evaluateDocument(resolveFeatures([base, tool])));
    session.dispose();
    equalMesh(run(session, [base]), kernel.evaluateDocument(resolveFeatures([base])));
  } finally { session.dispose(); }
});

test('face ownership is recalculated even when an unchanged body reuses its display data', () => {
  const session = evaluator();
  const overlap = { ...base, id: 'f2' };
  try {
    run(session, [base]);
    equalMesh(run(session, [base, overlap]), kernel.evaluateDocument(resolveFeatures([base, overlap])));
    equalMesh(run(session, [base, { ...overlap, lift: 3 }]), kernel.evaluateDocument(resolveFeatures([base, { ...overlap, lift: 3 }])));
  } finally { session.dispose(); }
});

test('cached dress-ups, moves, face edits and extrudes retain geometry and face/edge provenance', () => {
  const session = evaluator();
  const mesh = kernel.evaluateDocument(resolveFeatures([base]));
  const { a, m, b, d } = mesh.edges.find(edge => edge.m[0] === 0 && edge.m[1] === 0 && edge.a[2] !== edge.b[2]);
  const rounded = { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: [{ a, m, b, d }] };
  const moved = { id: 'f3', type: 'move', bodies: ['f1'], t: [3, 4, 5], r: [0, 0, 30], pivot: [0, 0, 0] };
  const face = { id: 'f2', type: 'face', body: 'f1', plane: { axis: 'z', sign: 1, offset: 25 }, pivot: [15, 10, 25], distance: 3, tilt: [0, 0] };
  const extrude = { id: 'f2', type: 'extrude', body: 'f1', plane: { axis: 'z', sign: 1, offset: 25 }, pivot: [15, 10, 25], distance: 4, operation: 'join' };
  const nextTool = { ...tool, id: 'f4' };
  try {
    for (const history of [[base, rounded], [base, rounded, moved], [base, face], [base, extrude]]) {
      run(session, history);
      for (const height of [10, 13]) {
        const document = [...history, { ...nextTool, height }];
        equalMesh(run(session, document), kernel.evaluateDocument(resolveFeatures(document)));
      }
    }
    const document = [base, { ...tool, u: 15, v: 10, operation: 'cut', height: 40 }];
    for (let repeat = 0; repeat < 8; repeat++) {
      equalMesh(run(session, document), kernel.evaluateDocument(resolveFeatures(document)));
      equalMesh(run(session, [base, tool]), kernel.evaluateDocument(resolveFeatures([base, tool])));
    }
  } finally { session.dispose(); }
});

test('mutable caller inputs and returned picking records cannot change a cached document', () => {
  const session = evaluator();
  const document = structuredClone([base, tool]);
  try {
    const result = run(session, document);
    result.faces[0].bounds.min[0] = 999;
    result.edges[0].points[0] = 999;
    document[0].height = 35;
    equalMesh(run(session, document), kernel.evaluateDocument(resolveFeatures(document)));
    equalMesh(run(session, [base, tool]), kernel.evaluateDocument(resolveFeatures([base, tool])));
    const tilted = { ...tool, placement: { frame: { axis: 'x', sign: -1, offset: 8 } }, height: -12 };
    equalMesh(run(session, [base, tilted]), kernel.evaluateDocument(resolveFeatures([base, tilted])));
  } finally { session.dispose(); }
});

// With no room for superseded checkpoints (retainedCount 0) only the pinned ones stay: the latest result, its prefix and one recent.
// (Checkpoints alone: a step recording, step-reuse.js, would serve B again.)
test('returning to the previous dimensions reuses a bounded recent result and still evicts older variants', () => {
  const session=kernel.createDocumentEvaluator({retainedCount:0,stepReuse:false}),build=kernel.BUILDERS.box;let builds=0;
  kernel.BUILDERS.box=(...args)=>{builds++;return build(...args);};
  try {
    const a=[base],b=[{...base,length:31}],c=[{...base,length:32}];
    const first=run(session,a);run(session,b);
    equalMesh(run(session,a),first);
    assert.equal(builds,2,'return to A must reuse its complete geometry, not replay the box');
    run(session,c);run(session,b);
    assert.equal(builds,4,'B was evicted: only the current result and one recent variant survive');
    assert.throws(()=>run(session,[{...base,length:0}]),/non-zero/);
    equalMesh(run(session,c),kernel.evaluateDocument(resolveFeatures(c)));
    assert.equal(builds,5,'the invalid attempt must not discard C; only the independent comparison builds');
  } finally {kernel.BUILDERS.box=build;session.dispose();}
});

test('by default superseded results stay retained, least recently used first out, within the count bound', () => {
  const session=evaluator(),build=kernel.BUILDERS.box;let builds=0;
  kernel.BUILDERS.box=(...args)=>{builds++;return build(...args);};
  try {
    const variant=(length)=>[{...base,length}];
    for (const length of [30,31,32,33]) run(session,variant(length));
    assert.equal(builds,4);
    for (const length of [30,31,32,33]) equalMesh(run(session,variant(length)),kernel.evaluateDocument(resolveFeatures(variant(length))));
    assert.equal(builds,8,'each variant is still retained: only the independent comparisons build');
  } finally {kernel.BUILDERS.box=build;session.dispose();}
});
