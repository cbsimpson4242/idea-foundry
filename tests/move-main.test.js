// Move, Align and construction references stored without names resolve exactly as the version before their names resolved them:
// tests/fixtures/move-main-values.json was recorded on that version (tests/move-main-record.js, the commit in its `release`) for every
// reference shape a Move, an Align, a construction axis, point or plane stores on a body, picked as that version picks them, before
// and after upstream edits (a resize, a hole inserted, a chamfer adding edges so the indices shift, a direction reversed). Each
// unnamed reference must give here what it gave there: the moved block's box, the resolved line, point or plane, nothing brought up
// to date, or the same refusal. A construction plane's face names were stored and followed then too, and still are, the same way.
// A construction axis's or point's face names were stored then but not read (only a plane's were), and still are not: the planes stay
// where that version stored them after every edit, as there (this version follows the names it stores in `refNames` instead:
// tests/move-names.test.js, tests/construction-face-names.test.js).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel } from '../src/kernel.js';
import { EDITS, modelSteps, valuesOf } from './move-main-record.js';
import { failOnLookupErrors } from './lookup-error-helpers.js';

failOnLookupErrors();
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const recorded = JSON.parse(await readFile(new URL('./fixtures/move-main-values.json', import.meta.url), 'utf8'));

const runs = (step, kind, edits = ['model', ...EDITS]) => Object.fromEntries(edits.map((edit) => [edit, valuesOf([...modelSteps(edit === 'model' ? null : edit, recorded.chamfer), step], kind)]));

for (const [id, item] of Object.entries(recorded.cases)) {
  test(`${id}: stored without a name, it resolves as before names, before and after each upstream edit`, () => {
    assert.deepEqual(runs(item.unnamed.step, item.kind), item.unnamed.results);
  });
  const faceNamed = Boolean(item.picked.step.faceNames);
  if (!faceNamed) continue;
  test(`${id}: as that version picked it (with its face names), it resolves as there, before and after each upstream edit`, () => {
    assert.deepEqual(runs(item.picked.step, item.kind), item.picked.results);
  });
}
