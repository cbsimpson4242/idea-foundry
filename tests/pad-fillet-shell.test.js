// A body standing on four filleted foot pads (tests/pad-model.js), the model behind two reports from real use:
//   A. Fillet of the edges where a pad meets the body: one edge at 1.2 mm worked, two edges at 2.3 mm were refused.
//      Cause: the pad's rim fillet leaves only padH - rimR of straight wall; a blend larger than that runs onto the rim,
//      which OpenCascade computes, but it cannot close the blend at an open end against the short wall (faulty end
//      vertices, no faulty contour). The same edges as one closed loop always worked.
//   B. Inside Shell of 5 mm with the top removed was refused. Cause: OpenCascade cannot offset a convex fillet inward by
//      its radius or more (the body's 5 mm corners and the 3.5 mm rims), and with the rims present its Sharp offset fails
//      even at 2 mm.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { createEditor } from '../src/editor.js';
import { PROJECT_VERSION, parseProject, serializeProject } from '../src/project.js';
import { coveArea, edgeRef, junctionEdges, padModel, padModelVolume, padShellVolume } from './pad-model.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const fillet = (edges, size, id = 'r') => ({ id, type: 'round', body: 'f1', edges: edges.map(edgeRef), kind: 'fillet', size });
const topFace = (mesh) => mesh.faces.find((face) => face.plane?.axis === 'z' && face.plane.sign === 1);
const shell = (mesh, kind, thickness, direction = 'inside', id = 's') => ({ id, type: 'shell', body: 'f1', faces: [shellFaceReference(topFace(mesh))], direction, insideThickness: direction === 'outside' ? 0 : thickness, outsideThickness: direction === 'inside' ? 0 : thickness, kind, tangentChain: false });
const models = new Map();
const model = (options = {}) => {
  const key = JSON.stringify(options);
  if (!models.has(key)) { const features = padModel(run, options); models.set(key, { features, mesh: run(features) }); }
  return models.get(key);
};

test('the reconstructed model has the exact volume of its boxes, fillets and mitred pad rims', () => {
  for (const options of [{}, { rimR: 0 }, { bodyR: 3, rimR: 2, padH: 3 }, { pads: false }]) {
    const { mesh } = model(options);
    near(mesh.volume, padModelVolume(options), 1e-7);
    assert.equal(mesh.bodies.length, 1);
  }
});

// ---- A. Fillet -----------------------------------------------------------------------------------------------------
test('a pad edge blends onto the rim fillet when the radius exceeds the straight wall: one and two open edges, exact section', () => {
  const { features, mesh } = model();
  const base = mesh.volume;
  const { far, right } = junctionEdges(mesh);
  // 1.2 mm fits on the 1.5 mm wall: the plain OpenCascade fillet (as before).
  near(run([...features, fillet([far], 1.2)]).volume - base, 40 * coveArea(1.2, 1.5, 3.5), 1e-6);
  for (const size of [1.6, 2.3, 3]) {
    const one = run([...features, fillet([far], size)]);
    // The blend touches the rim; its ends are flush with the end walls: the exact section times the 40 mm edge. (Where the
    // two rims of the pad mitre below an open end, the end keeps OpenCascade's own corner: below 1e-5 of the blend.)
    near(one.volume - base, 40 * coveArea(size, 1.5, 3.5), 1e-5);
    assert.equal(one.bodies.length, 1);
    const two = run([...features, fillet([far, right], size)]);
    const loop = run([...features, fillet([far, right, junctionEdges(mesh).near, junctionEdges(mesh).left], size)]);
    // Two edges: twice the edge, plus the mitred corner the closed loop has four of.
    const corner = (loop.volume - base - 160 * coveArea(size, 1.5, 3.5)) / 4;
    assert.ok(corner > 0);
    near(two.volume - base, 80 * coveArea(size, 1.5, 3.5) + corner, 1e-5);
  }
});

test('the 2.3 mm two-edge fillet re-edits, undoes and redoes through the editor and survives project save and open', async () => {
  const { features, mesh } = model();
  const { far, right } = junctionEdges(mesh);
  const evaluator = createDocumentEvaluator();
  try {
    const editor = createEditor({ evaluate: async (fs) => evaluator.evaluate(fs), cancel() {} });
    for (const feature of features) { editor.begin(feature); assert.equal(await editor.apply(editor.state.draft), true); }
    const base = editor.state.mesh.volume;
    editor.begin(fillet([far, right], 1.2, 'f9'));
    assert.equal(await editor.apply(editor.state.draft), true);
    const small = editor.state.mesh.volume;
    // Re-edit the committed fillet to the size that used to be refused.
    editor.begin(null, features.length);
    assert.equal(await editor.apply({ ...editor.state.draft, size: 2.3 }), true);
    const big = editor.state.mesh.volume;
    assert.ok(big > small && small > base);
    near(big, run([...features, fillet([far, right], 2.3, 'f9')]).volume, 1e-9);
    assert.ok(big - base > 80 * coveArea(2.3, 1.5, 3.5));
    assert.equal(await editor.undo(), true);
    near(editor.state.mesh.volume, small);
    assert.equal(await editor.redo(), true);
    near(editor.state.mesh.volume, big);
    // Save and open: the stored round is unchanged in form (no new fields, same project version) and replays the same body.
    const text = serializeProject({ name: 'Pads', features: editor.state.features, metadata: {}, timelinePosition: editor.state.features.length });
    const opened = parseProject(text);
    assert.equal(JSON.parse(text).version <= PROJECT_VERSION, true);
    assert.deepEqual(Object.keys(opened.features.at(-1)).sort(), ['body', 'edges', 'id', 'kind', 'size', 'type']);
    near(run(opened.features).volume, big, 1e-9);
  } finally { evaluator.dispose(); }
});

test('a radius the face beside the edge cannot carry is refused naming the measured width and the largest radius', () => {
  // A 3 mm pad without a rim: the wall is 3 mm tall and its bottom edge is sharp. OpenCascade refuses a 3 mm blend (it would need all
  // of the wall); the exact fill (round-sweep.js) uses exactly all of it, and a larger one would run off the wall.
  const { features, mesh } = model({ rimR: 0, padH: 3 });
  const { far } = junctionEdges(mesh, { rimR: 0, padH: 3 });
  assert.throws(() => run([...features, fillet([far], 3.1)]), /The radius is too large for this edge: a 3\.1 mm radius needs 3\.1 mm of the flat face beside the edge at \(-25, -5, 0\), but that face is only 3 mm wide there\. Use a radius of at most 3 mm/);
  near(run([...features, fillet([far], 3)]).volume - mesh.volume, 40 * coveArea(3, 3, 1e-9), 1e-6);
  near(run([...features, fillet([far], 2.9)]).volume - mesh.volume, 40 * coveArea(2.9, 3, 1e-9), 1e-6);
});

// ---- B. Shell ------------------------------------------------------------------------------------------------------
test('Sharp Inside 5 mm (thicker than every fillet, pads as tall as the wall) is the exact offset of the body', () => {
  for (const options of [{}, { bodyR: 3 }, { bodyR: 5, rimR: 2 }, { inset: 6, gap: 12 }]) {
    const { features, mesh } = model(options);
    const result = run([...features, shell(mesh, 'sharp', 5)]);
    assert.equal(result.bodies.length, 1);
    near(result.volume, padShellVolume('sharp', 5, options), 2e-6);
  }
});

test('Sharp and Rounded Inside at several thicknesses, with and without pads, match the closed form', () => {
  const cases = [
    [{}, 'sharp', 2], [{}, 'sharp', 3], [{}, 'rounded', 2], [{}, 'rounded', 5],
    [{ rimR: 0 }, 'sharp', 2], [{ rimR: 0 }, 'rounded', 3],
    [{ pads: false }, 'sharp', 5], [{ pads: false, bodyR: 3 }, 'rounded', 3],
  ];
  for (const [options, kind, t] of cases) {
    const { features, mesh } = model(options);
    const result = run([...features, shell(mesh, kind, t)]);
    assert.equal(result.bodies.length, 1, `${JSON.stringify(options)} ${kind} ${t}`);
    near(result.volume, padShellVolume(kind, t, options), 2e-6);
  }
});

test('the reported body with the 1.2 mm junction fillet shells Sharp Inside 5 mm', () => {
  const { features, mesh } = model();
  const { far } = junctionEdges(mesh);
  const filleted = [...features, fillet([far], 1.2, 'f9')];
  const withFillet = run(filleted);
  const result = run([...filleted, shell(withFillet, 'sharp', 5, 'inside', 'f10')]);
  assert.equal(result.bodies.length, 1);
  // The cove adds its section outside. Inside, a smooth concave blend is offset as a surface (radius 1.2 + 5 = 6.2 round
  // its axis), not as a sharp corner: along the 30 mm of the edge clear of the two side corners the cavity takes, from the
  // 5 × 5 sharp corner, the part outside that circle (the circle runs from 1.2 to 6.2 mm from its axis in both directions).
  const R = 6.2, a = 1.2;
  const inCircle = (R * R / 2) * (Math.PI / 2 - Math.asin(a / R)) - (a / 2) * Math.sqrt(R * R - a * a) - a * (R - a);
  near(result.volume, padShellVolume('sharp', 5) + 40 * coveArea(1.2, 1.5, 3.5) - 30 * (25 - inCircle), 1e-6);
});

test('Outside and Both on the pad body, and Outside past a concave fillet', () => {
  const options = { rimR: 0, inset: 4, gap: 12 };
  const { features, mesh } = model(options);
  const outside = run([...features, shell(mesh, 'sharp', 2, 'outside')]);
  assert.equal(outside.bodies.length, 1);
  const both = run([...features, shell(mesh, 'sharp', 2, 'both')]);
  near(both.volume, outside.volume + padShellVolume('sharp', 2, options), 2e-6);
  // Outside past a concave 1.2 mm blend at 2 mm: OpenCascade refuses and the blend cannot be defeatured, so the refusal
  // names the blend, where it is and the largest thickness.
  const { far } = junctionEdges(mesh, options);
  const coved = [...features, fillet([far], 1.2, 'f9')];
  assert.throws(() => run([...coved, shell(run(coved), 'sharp', 2, 'outside', 'f10')]), /Outside Thickness 2 mm is larger than the 1\.2 mm rounded face at \(.*\).*Use a thickness below 1\.2 mm, or delete that fillet first/);
});

test('shells of the pad body re-edit, undo and redo through the editor', async () => {
  const { features, mesh } = model();
  const evaluator = createDocumentEvaluator();
  try {
    const editor = createEditor({ evaluate: async (fs) => evaluator.evaluate(fs), cancel() {} });
    for (const feature of features) { editor.begin(feature); assert.equal(await editor.apply(editor.state.draft), true); }
    editor.begin(shell(mesh, 'sharp', 5, 'inside', 'f9'));
    assert.equal(await editor.apply(editor.state.draft), true);
    near(editor.state.mesh.volume, padShellVolume('sharp', 5), 2e-6);
    editor.begin(null, features.length);
    assert.equal(await editor.apply({ ...editor.state.draft, insideThickness: 2 }), true);
    near(editor.state.mesh.volume, padShellVolume('sharp', 2), 2e-6);
    await editor.undo();
    near(editor.state.mesh.volume, padShellVolume('sharp', 5), 2e-6);
    await editor.redo();
    near(editor.state.mesh.volume, padShellVolume('sharp', 2), 2e-6);
  } finally { evaluator.dispose(); }
});
