// Records what version 22 (the release before the names of pattern and Mirror copies) gives for six pattern and Mirror models, so
// tests/pattern-main.test.js can check that this version's view of version 22 (topology-names.js INSTANCE_ONLY, mainSets) gives the
// same names and resolves the references that version stored as it does. Not part of the test suite (no `.test.js`): it is run on a
// checkout of that release (the commit named in the output's `release`), with this file copied into its tests/:
//
//   RELEASE=<commit> node tests/pattern-main-record.js <out file>
//
// For each model (a Features pattern fused into its body, a Combined pattern, a Bodies pattern, a Mirror of a feature, a Mirror of a
// body joined to it, a Mirror as a new body) it records every face and edge record's stored name (`name`, with its order and mark) and
// the release's name (`priorName`), and which bodies have no names; a Fillet and a sketch picked on the source and on a copy as that
// release picks them (the steps as it stores them); and what a build gives with each pick (the blend faces, what was brought up to
// date, or the step that failed), before and after three upstream edits (one moves the source's picked top), with the names after
// each edit. Run on this version instead,
// it writes what this version gives (its picks, not the release's: compare the values only).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { storedFaceName } from '../src/face-names.js';

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const round6 = (value) => Math.round(value * 1e6) / 1e6 + 0;
const point = (p) => p.map(round6);
const block = (id, u, v, length, width, height, operation = 'new', offset = 0) => ({ id, type: 'box', operation, placement: offset ? { frame: { axis: 'z', sign: 1, offset } } : XY, u, v, length, width, height });
const hole = (id, u, v) => ({ id, type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u, v, diameter: 2, height: 20 });
const mirrorPlane = (offset) => ({ kind: 'plane', ref: offset ? { frame: { axis: 'x', sign: 1, offset } } : { origin: 'YZ' } });

// Each model: steps(options), and where the picks are (body and a point: the edge's midpoint, the face's centre, a top facing +z).
export const MODELS = {
  // A block 60 x 10 x 10 (b1), a boss 4 x 4 x 3 joined on its top (b2, x 1 to 5), patterned along X three times 10 apart (p1, one
  // Boolean each). Source: b2's boss; copy: instance 1's (x 11 to 15).
  featuresJoined: {
    steps: ({ spacing = 10, insert = false, height = 3 } = {}) => [block('b1', 0, 0, 60, 10, 10), ...(insert ? [hole('h1', 55, 5)] : []), block('b2', 1, 3, 4, 4, height, 'join', 10),
      { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['b2'], directions: [{ reference: { origin: 'X' }, count: 3, spacing }] }],
    source: { body: 'b1', edge: [3, 3, 13], face: [3, 5, 13] }, copy: { body: 'b1', edge: [13, 3, 13], face: [13, 5, 13] },
    edits: { spacing: { spacing: 12 }, insert: { insert: true }, taller: { height: 4 } },
  },
  // A pocket 4 x 4, 4 deep (b2, x 2 to 6) in a block 60 x 10 x 10, patterned along X three times 10 apart as one Boolean (Combined).
  // Source: the pocket floor's front edge and floor; copy: instance 1's (x 12 to 16).
  combinedPockets: {
    steps: ({ spacing = 10, insert = false, depth = 4 } = {}) => [block('b1', 0, 0, 60, 10, 10), ...(insert ? [hole('h1', 55, 5)] : []), block('b2', 2, 3, 4, 4, depth + 1, 'cut', 10 - depth),
      { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', booleans: 'combined', objects: ['b2'], directions: [{ reference: { origin: 'X' }, count: 3, spacing }] }],
    source: { body: 'b1', edge: [4, 3, 6], face: [4, 5, 6] }, copy: { body: 'b1', edge: [14, 3, 6], face: [14, 5, 6] },
    edits: { spacing: { spacing: 12 }, insert: { insert: true }, deeper: { depth: 5 } },
  },
  // A box 20 x 10 x 10 (b1) patterned as a body along X three times 30 apart (p1). Source: b1's top-front edge and top; copy: instance
  // 1's (p1:1,0:b1, x 30 to 50).
  bodies: {
    steps: ({ spacing = 30, length = 20, height = 10 } = {}) => [block('b1', 0, 0, length, 10, height),
      { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'X' }, count: 3, spacing }] }],
    source: { body: 'b1', edge: [10, 0, 10], face: [10, 5, 10] }, copy: { body: 'p1:1,0:b1', edge: [40, 0, 10], face: [40, 5, 10] },
    edits: { spacing: { spacing: 35 }, longer: { length: 24 }, taller: { height: 12 } },
  },
  // A block 40 x 10 x 10 (b1), a boss (b2, x 2 to 6) joined on it, mirrored as a feature about x = 20 (m1: its image joins b1, x 34
  // to 38). Source: b2's boss; copy: the image.
  mirrorFeature: {
    steps: ({ offset = 20, insert = false, height = 3 } = {}) => [block('b1', 0, 0, 40, 10, 10), ...(insert ? [hole('h1', 20, 5)] : []), block('b2', 2, 3, 4, 4, height, 'join', 10),
      { id: 'm1', type: 'mirror', objectType: 'features', objects: ['b2'], plane: mirrorPlane(offset) }],
    source: { body: 'b1', edge: [4, 3, 13], face: [4, 5, 13] }, copy: { body: 'b1', edge: [36, 3, 13], face: [36, 5, 13] },
    edits: { plane: { offset: 21 }, insert: { insert: true }, taller: { height: 4 } },
  },
  // A block 10 x 10 x 10 (b1, x 0 to 10) with a boss (b2, x 1 to 5) mirrored as a body about x = 0 and joined to it (m1: one body, the
  // image's boss at x -5 to -1). Source: b2's boss; copy: the image's boss.
  mirrorJoin: {
    steps: ({ length = 4, insert = false, height = 3 } = {}) => [block('b1', 0, 0, 10, 10, 10), ...(insert ? [hole('h1', 8, 5)] : []), block('b2', 1, 3, length, 4, height, 'join', 10),
      { id: 'm1', type: 'mirror', objectType: 'bodies', objects: ['b1'], operation: 'join', plane: mirrorPlane(0) }],
    source: { body: 'b1', edge: [3, 3, 13], face: [3, 5, 13] }, copy: { body: 'b1', edge: [-3, 3, 13], face: [-3, 5, 13] },
    edits: { longer: { length: 5 }, insert: { insert: true }, taller: { height: 4 } },
  },
  // A box 10 x 10 x 10 (b1, x 5 to 15) mirrored as a new body about x = 0 (m1:mirror:b1, x -15 to -5). Source: b1's top-front edge and
  // top; copy: the image's.
  mirrorNew: {
    steps: ({ offset = 0, length = 10, height = 10 } = {}) => [block('b1', 5, 0, length, 10, height),
      { id: 'm1', type: 'mirror', objectType: 'bodies', objects: ['b1'], operation: 'new', plane: mirrorPlane(offset) }],
    source: { body: 'b1', edge: [10, 0, 10], face: [10, 5, 10] }, copy: { body: 'm1:mirror:b1', edge: [-10, 0, 10], face: [-10, 5, 10] },
    edits: { plane: { offset: 1 }, longer: { length: 12 }, taller: { height: 12 } },
  },
};

const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);
const one = (list, what) => { if (list.length !== 1) throw new Error(`expected one ${what}, found ${list.length}`); return list[0]; };
// What a pick stores (round-ui.js edgeReferenceOf; a sketch's placement on a face, primitive-ui.js supportFromPick).
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
const placementOn = (face) => ({ frame: face.plane, ...(face.name ? { name: storedFaceName(face.name, face.body) } : {}) });
const sketchOn = (id, face) => ({ id, type: 'sketch', placement: placementOn(face), points: [{ id: 'p1', u: 0, v: 0 }, { id: 'p2', u: 1, v: 0 }, { id: 'p3', u: 1, v: 1 }, { id: 'p4', u: 0, v: 1 }],
  entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false }, { id: 'e3', kind: 'line', a: 'p3', b: 'p4', construction: false }, { id: 'e4', kind: 'line', a: 'p4', b: 'p1', construction: false }],
  constraints: [], next: 100 });
export function picksOf(model, mesh) {
  const pick = (where, tag) => {
    const edge = one(mesh.edges.filter((item) => item.body === where.body && near(item.m, where.edge)), `edge of ${where.body} at ${where.edge}`);
    const face = one(mesh.faces.filter((item) => item.body === where.body && item.normal === '+z' && near(item.center, where.face)), `top of ${where.body} at ${where.face}`);
    return { [`r${tag}`]: { id: `r${tag}`, type: 'round', body: where.body, kind: 'fillet', size: 0.5, edges: [edgeReferenceOf(edge)] }, [`s${tag}`]: sketchOn(`s${tag}`, face) };
  };
  return { ...pick(model.source, 1), ...pick(model.copy, 2) };
}
// Every face and edge record's stored name and the release's name, and the bodies without names.
export function namesOf(mesh) {
  const faces = mesh.faces.map((face) => ({ body: face.body, index: face.index, center: point(face.center), name: face.name ?? null, ...(face.priorName !== undefined ? { priorName: face.priorName } : {}) }));
  const edges = mesh.edges.map((edge) => ({ body: edge.body, a: point(edge.a), m: point(edge.m), b: point(edge.b), name: edge.name ?? null, ...(edge.priorName !== undefined ? { priorName: edge.priorName } : {}) }));
  const unnamed = mesh.bodies.map((body) => body.id).filter((id) => ![...mesh.faces, ...mesh.edges].some((item) => item.body === id && item.name));
  return { faces, edges, unnamed };
}
// What a build gives: the bodies, the volume and face count, the blend faces (names and boxes), what was brought up to date; or the
// step that failed and its message.
export function valuesOf(features) {
  try {
    const mesh = run(features);
    const blends = mesh.faces.filter((face) => face.name?.faces.some((name) => /:blend:/.test(name)))
      .map((face) => ({ body: face.body, min: point(face.bounds.min), max: point(face.bounds.max) }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return { bodies: mesh.bodies.map((body) => body.id), volume: round6(mesh.volume), faces: mesh.faces.length, blends, refresh: mesh.faceRefresh ?? null };
  } catch (error) { return { failed: error.featureId ?? null, message: error.message }; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const out = { release: process.env.RELEASE ?? null, models: {} };
  for (const [key, model] of Object.entries(MODELS)) {
    const steps = model.steps();
    const mesh = run(steps);
    const picks = picksOf(model, mesh);
    const results = (list) => Object.fromEntries(Object.entries(picks).map(([id, step]) => [id, valuesOf([...list, step])]));
    const edits = Object.fromEntries(Object.entries(model.edits).map(([label, options]) => {
      const after = model.steps(options);
      return [label, { options, names: namesOf(run(after)), results: results(after) }];
    }));
    out.models[key] = { steps, picks, names: namesOf(mesh), results: results(steps), edits };
    console.log(key, JSON.stringify(out.models[key].results));
  }
  if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify(out)}\n`);
}
