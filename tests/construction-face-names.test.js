// Construction axes and points picked on a body's faces (a plane slot's face, a point on a face). The version before the names of
// Move, Align and construction references stored those faces' names in the step's `faceNames` and never read them: its planes stay
// where they were picked, whatever an upstream edit does to the faces. tests/fixtures/construction-face-names-main.json was recorded
// on that version (tests/construction-face-names-record.js, the commit in its `release`), with steps as its Construct tool saved them:
// such a file must resolve here exactly as there. This version keeps writing `faceNames` as that version wrote it (still unread) and
// stores the names it follows in `refNames`, so the same picks made here follow their faces.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { faceSlotOf, storedFaceName } from '../src/face-names.js';
import { EDITS, casesOf, initialize, modelSteps, modulesOf, valuesOf } from './construction-face-names-record.js';

const recorded = JSON.parse(await readFile(new URL('./fixtures/construction-face-names-main.json', import.meta.url), 'utf8'));
let modules, mesh, cases;
before(async () => {
  modules = await modulesOf();
  await initialize(modules);
  mesh = run(modelSteps());
  cases = casesOf(modules, mesh);
});
const run = (features) => modules.kernel.evaluateDocument(modules.document.resolveFeatures(features));
const values = (features, kind) => valuesOf(modules, features, kind);
const sameJSON = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) <= 1e-9);
const withoutRefNames = ({ refNames: _refNames, ...step }) => step;
const withoutNames = ({ refNames: _refNames, faceNames: _faceNames, ...step }) => step;
const resultOf = ({ refresh: _refresh, ...rest }) => rest;

for (const [id, item] of Object.entries(recorded.cases)) {
  test(`${id}, as the version before saved it (face names it did not read): it resolves here as there, before and after each upstream edit`, () => {
    const got = Object.fromEntries(['model', ...EDITS].map((edit) => [edit, values([...modelSteps(edit === 'model' ? null : edit), item.step], item.kind)]));
    assert.deepEqual(got, item.results);
  });
}

test('this version\'s Construct tool writes `faceNames` exactly as the version before did, and the face names it follows in `refNames`', () => {
  for (const { id, step } of cases) {
    const then = recorded.cases[id].step;
    assert.deepEqual(step.faceNames, then.faceNames, `${id}: the same face names`);
    // Every other field but the names this version adds is the same too.
    const added = Object.keys(step.refNames ?? {});
    assert.deepEqual(withoutRefNames(step), then, `${id}: nothing else differs`);
    for (const slot of added) {
      const entry = step.refNames[slot];
      if (faceSlotOf(step[slot])) assert.deepEqual(Object.keys(entry).sort(), ['body', 'name'], `${id} ${slot}: a face's name and its body`);
    }
    const faceSlots = Object.keys(step).filter((slot) => faceSlotOf(step[slot]));
    assert.deepEqual(faceSlots.filter((slot) => !step.refNames?.[slot]), [], `${id}: every face slot's face named in refNames`);
    modules.document.validateFeature(step);
  }
});

// The steps as a fresh pick of the same faces, vertex and edge (by their names) would store them on the edited model, without names.
function freshPick(now, step) {
  let out = withoutNames(step);
  const edgesNamed = (body, name) => now.edges.filter((edge) => edge.body === body && edge.name && sameJSON(edge.name, name));
  for (const [slot, entry] of Object.entries(step.refNames ?? {})) {
    const held = step[slot];
    const face = faceSlotOf(held);
    if (face) {
      const found = now.faces.filter((item) => item.body === entry.body && item.name && sameJSON(storedFaceName(item.name), entry.name));
      assert.equal(found.length, 1, `the face named ${JSON.stringify(entry.name)}`);
      out = { ...out, [slot]: face.nested ? { ...held, plane: { frame: found[0].plane } } : { frame: found[0].plane } };
    } else if (held.xyz) {
      const [edge] = edgesNamed(entry.body, entry.name), [other] = edgesNamed(entry.body, entry.meets);
      const shared = [edge.a, edge.b].filter((end) => near(end, other.a) || near(end, other.b));
      assert.equal(shared.length, 1);
      out = { ...out, [slot]: { xyz: shared[0] } };
    } else if (held.segment) {
      const [edge] = edgesNamed(entry.body, entry.name);
      const along = [0, 1, 2].reduce((sum, axis) => sum + (edge.b[axis] - edge.a[axis]) * (held.segment.b[axis] - held.segment.a[axis]), 0);
      out = { ...out, [slot]: { segment: along >= 0 ? { a: edge.a, b: edge.b } : { a: edge.b, b: edge.a } } };
    } else assert.fail(`${slot}: unexpected`);
  }
  return out;
}

test('picked here (the names in `refNames`), an axis or a point follows its faces through each upstream edit, as a fresh pick of them there', () => {
  for (const edit of EDITS) {
    const steps = modelSteps(edit);
    const now = run(steps);
    for (const { id, kind, step } of cases) {
      const got = values([...steps, step], kind);
      assert.ok(!got.failed, `${id} after ${edit}: ${got.message}`);
      const want = values([...steps, freshPick(now, step)], kind);
      assert.deepEqual(resultOf(got), resultOf(want), `${id} after ${edit}`);
      // The block made taller or reversed moves the faces: the step is brought up to date (and then differs from the version before's).
      if (edit === 'taller' || edit === 'reverse') {
        assert.ok(got.refresh?.[id], `${id} after ${edit}: brought up to date`);
        assert.notDeepEqual(resultOf(got), resultOf(recorded.cases[id].results[edit]), `${id} after ${edit}: on the moved face`);
      }
    }
  }
});

test('Axis Perpendicular at Point keeps its point and takes its face\'s plane: it follows the face along its normal and its tilt, not a slide within the plane', () => {
  const step = cases.find((item) => item.id === 'axNormalAt').step;
  assert.deepEqual(step.support, { plane: { frame: { axis: 'z', sign: 1, offset: 12 } }, at: [5, 5] });
  assert.deepEqual(resultOf(values([...modelSteps(), step], 'axis')), { line: { point: [5, 5, 12], dir: [0, 0, 1] } });
  // The face moved along its normal (the block made taller): the axis follows it.
  assert.deepEqual(resultOf(values([...modelSteps('taller'), step], 'axis')), { line: { point: [5, 5, 16], dir: [0, 0, 1] } });
  // The block resized sideways (4 long: the face now spans x 0 to 4), and the block slid along the face's plane: the stored point stays
  // where it was, now off the face; nothing is refused.
  for (const steps of [modelSteps('narrow'), modelSteps().map((item) => (item.id === 'b1' ? { ...item, u: 10 } : item))]) {
    const got = values([...steps, step], 'axis');
    assert.deepEqual(resultOf(got), { line: { point: [5, 5, 12], dir: [0, 0, 1] } });
    assert.equal(got.refresh, null, 'the plane is where it was stored: nothing brought up to date');
  }
  // The face tilted (the block turned 30 degrees about X before the Move that carries it up): the axis takes the tilted plane, the
  // stored point read in that plane's own coordinates.
  const turned = [modelSteps()[0], { id: 'r0', type: 'move', bodies: ['b1'], t: [0, 0, 0], r: [30, 0, 0], pivot: [0, 0, 0] }, modelSteps().at(-1)];
  const tilted = values([...turned, step], 'axis');
  assert.ok(tilted.refresh?.axNormalAt, 'brought up to date');
  const top = run(turned).faces.find((face) => face.body === 'b1' && face.name && sameJSON(storedFaceName(face.name).faces, ['b1:+n']));
  // (Within rounding: the display record's plane and the kernel's are rounded apart.)
  const want = values([...turned, { ...withoutNames(step), support: { plane: { frame: top.plane }, at: [5, 5] } }], 'axis');
  assert.ok([...tilted.line.point, ...tilted.line.dir].every((value, i) => Math.abs(value - [...want.line.point, ...want.line.dir][i]) <= 1e-5), JSON.stringify([tilted, want]));
  assert.ok(Math.abs(tilted.line.dir[2] - Math.cos(Math.PI / 6)) < 1e-6, 'along the tilted normal');
});
