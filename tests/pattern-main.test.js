// Version 22 (the release before the names of pattern and Mirror copies) as this version reads it: tests/fixtures/pattern-main-values.json
// was recorded on that release (tests/pattern-main-record.js, the commit in its `release`) for six pattern and Mirror models. This
// version's view of version 22 (topology-names.js: a name of a copy is INSTANCE_ONLY; a record's `name` where it is not marked
// `full: 23`, else its `mainName`) must give every face and edge exactly the name that release stores for it (its order and its
// `full` mark included) and the release's own name where it differs, and leave unnamed the bodies it leaves unnamed; and the Fillets
// and sketches that release picked, on the source and on a copy, must resolve here as there, before and after three upstream edits
// each (the blend faces, what is brought up to date, or the same refusal).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { sameFaceName } from '../src/face-names.js';
import { sameEdgeName } from '../src/topology-names.js';
import { MODELS, namesOf, valuesOf } from './pattern-main-record.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const recorded = JSON.parse(await readFile(new URL('./fixtures/pattern-main-values.json', import.meta.url), 'utf8'));
const run = (features) => evaluateDocument(resolveFeatures(features));

// A record as version 22 hands it over: the name a pick on it stores there (marked `full: true` where the release's name differs) and
// the release's name where it differs. From this version's record: version 22's name is its `name` unless that is marked `full: 23`,
// then its `mainName` (absent on a copy whose every name is version 23's: none there); the release's name is its `priorName` where
// present, else version 22's.
const withoutMark = (name) => { if (!name) return null; const { full: _unused, ...rest } = name; return rest; };
function asVersion22(record, same) {
  const instance = record.name?.full === 23;
  const kept = instance ? record.mainName ?? null : withoutMark(record.name);
  const given = record.priorName !== undefined ? record.priorName : kept;
  if (!kept) return { name: null, ...(given ? { priorName: given } : {}) };
  return same(given, kept) ? { name: kept } : { name: { ...kept, full: true }, priorName: given };
}
const key = (point) => point.map((value) => Math.round(value * 1e4) / 1e4).join(',');
function checkNames(mesh, expected, what) {
  const now = namesOf(mesh);
  assert.equal(now.faces.length, expected.faces.length, `${what}: the same faces`);
  assert.equal(now.edges.length, expected.edges.length, `${what}: the same edges`);
  const faces = new Map(mesh.faces.map((face) => [`${face.body}|${face.index}`, face]));
  for (const want of expected.faces) {
    const face = faces.get(`${want.body}|${want.index}`);
    assert.ok(face && key(face.center) === key(want.center), `${what}: face ${want.body} ${want.index}`);
    const { priorName, ...rest } = want;
    assert.deepEqual(asVersion22(face, sameFaceName), { name: rest.name, ...(priorName !== undefined ? { priorName } : {}) }, `${what}: face ${want.body} ${want.index} at ${want.center}`);
  }
  const edges = new Map(mesh.edges.map((edge) => [`${edge.body}|${key(edge.m)}`, edge]));
  for (const want of expected.edges) {
    const edge = edges.get(`${want.body}|${key(want.m)}`);
    assert.ok(edge, `${what}: edge ${want.body} at ${want.m}`);
    assert.deepEqual(asVersion22(edge, sameEdgeName), { name: want.name, ...(want.priorName !== undefined ? { priorName: want.priorName } : {}) }, `${what}: edge ${want.body} at ${want.m}`);
  }
  for (const body of expected.unnamed) assert.ok([...mesh.faces, ...mesh.edges].filter((item) => item.body === body).every((item) => !asVersion22(item, () => true).name), `${what}: ${body} unnamed in version 22`);
  return now;
}

test('the fixture was recorded on version 22 from the models of tests/pattern-main-record.js', () => {
  assert.equal(recorded.release, '9987403');
  assert.deepEqual(Object.keys(recorded.models), Object.keys(MODELS));
  for (const [name, model] of Object.entries(MODELS)) {
    assert.deepEqual(recorded.models[name].steps, JSON.parse(JSON.stringify(model.steps())), name);
    assert.deepEqual(Object.keys(recorded.models[name].edits), Object.keys(model.edits), name);
  }
});

for (const [name, model] of Object.entries(recorded.models)) {
  test(`version 22's names and picks, as that release gives them: ${name}`, () => {
    const mesh = run(model.steps);
    const now = checkNames(mesh, model.names, name);
    // A copy is named here (version 23), though version 22 left it unnamed: the names differ there and only there.
    assert.ok(now.faces.some((face) => face.name?.full === 23), `${name}: this version names the copies`);
    for (const [id, step] of Object.entries(model.picks)) assert.deepEqual(valuesOf([...model.steps, step]), model.results[id], `${name}: ${id}`);
    for (const [label, edit] of Object.entries(model.edits)) {
      const steps = MODELS[name].steps(edit.options);
      checkNames(run(steps), edit.names, `${name}, ${label}`);
      for (const [id, step] of Object.entries(model.picks)) assert.deepEqual(valuesOf([...steps, step]), edit.results[id], `${name}, ${label}: ${id}`);
    }
  });
}
