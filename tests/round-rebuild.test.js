// An existing project rebuilds as it did before the Fillet / Chamfer checks (src/round-check.js) existed. The fixture
// (tests/fixtures/rounds-each-kind-v7.foundry.json) holds rounds of each kind, each on a body of its own: a variable fillet on every
// edge of a box whose vertical edges were filleted first, equal, two-distance and distance-and-angle chamfers, a chord-length fillet,
// a fillet of two edge sets, a two-size fillet whose blends cross in a ridge on an 8 mm face, cylinder rim rounds, the rod's 3.2 mm
// knee fillet, and an inside fillet. The volumes are those the app built from it before the checks (the main line at the time).
//
// The variable fillet is the case the stricter checks fail although OpenCascade's result is one valid solid that removed material:
// its blend builder reports no generated face for some of the edges. Rebuilt from the document it is kept, as before; edited (a new
// or changed round) it is refused with the reason, never built another way, so what Apply commits is what a later rebuild gives.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject } from '../src/project.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const fixture = async () => parseProject(await readFile(new URL('./fixtures/rounds-each-kind-v7.foundry.json', import.meta.url), 'utf8'));
const MAIN = {
  f1: 1770.1718976691707, // box, vertical edges filleted 2, then a variable fillet 3 to 1 on every edge
  f4: 1852.5, // equal chamfer 1.5 on the top edges
  f6: 1876.9059892324149, // two distances 2 and 1; distance 2 at 30 degrees
  f9: 1891.3671380152216, // chord length 2; two edge sets 1 and 2.5
  f12: 2752.0439285181196, // two sizes 5 and 2 on both long top edges of an 8 mm face
  f14: 1083.219286806252, // cylinder: top rim fillet 2, bottom rim chamfer 1
  f17: 806.2989794663787, // rod: two-distance chamfer to a cone, 3.2 knee fillet
  f20: 3191.1769983530753, // inside fillet 3
};

test('a project with rounds of each kind rebuilds with exactly the volumes it had before the checks', async () => {
  const features = resolveFeatures((await fixture()).features);
  for (const mesh of [evaluateDocument(features), createDocumentEvaluator().evaluate(structuredClone(features), { accepted: true })]) {
    assert.deepEqual(mesh.bodies.map((body) => body.id).sort(), Object.keys(MAIN).sort());
    for (const body of mesh.bodies) assert.ok(Math.abs(body.volume - MAIN[body.id]) <= 1e-9 * MAIN[body.id], `${body.id}: ${body.volume} vs ${MAIN[body.id]}`);
  }
});

test('the variable fillet the stricter checks fail is kept when rebuilt, refused when edited, and never built another way', async () => {
  const upTo = resolveFeatures((await fixture()).features.slice(0, 3));
  assert.equal(upTo[2].radiusType, 'variable');
  const rebuilt = createDocumentEvaluator().evaluate(structuredClone(upTo), { accepted: true });
  assert.ok(Math.abs(rebuilt.volume - MAIN.f1) <= 1e-9 * MAIN.f1);
  assert.throws(() => createDocumentEvaluator().evaluate(structuredClone(upTo), { preview: true, edited: 'f3' }), /an edge would be left without its blend/);
  // Editing another step leaves it as rebuilt.
  const other = createDocumentEvaluator().evaluate(structuredClone(upTo), { preview: true, edited: 'f2' });
  assert.ok(Math.abs(other.volume - MAIN.f1) <= 1e-9 * MAIN.f1);
});
