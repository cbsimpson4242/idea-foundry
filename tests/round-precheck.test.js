// The checks a Fillet makes before building (src/round-check.js blendOverlap and arcPastAxis, for constant and chord-length fillets of
// one size; two-size fillets, variable radius and chamfers have none) may refuse only what would fail anyway. First, every round
// kind on six shapes (straight edges, whole circles and part circles) at sizes either side of a check's limit, against the answers
// the app gave before the checks existed (tests/fixtures/round-precheck-main.json): a round that was one sound solid then builds
// with the same volume now, and a check refuses only where the round was refused or unsound then. Then, built directly:
// on more shapes, sizes just inside and just outside each check's limit are built without it, the way the kernel builds a round
// (OpenCascade's blend builder and the soundness check, then round-sweep.js where the builder fails or its result is unsound). Just
// outside, every route refuses; just inside, the check lets the size through and the round builds as one sound body. So a round
// that builds without the checks still builds with them, and existing project files rebuild as they did.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Face, cast, draw, getOC, makeBox, makeCylinder, measureVolume } from 'replicad';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { PRECHECK_KINDS, PRECHECK_SHAPES, precheckCases } from './round-precheck-cases.js';
import { bindEdgeTable, computeEdgeTable } from '../src/edge-table-kernel.js';
import { arcPastAxis, blendOverlap, roundCheck } from '../src/round-check.js';
import { SweepUnsupported, sweepRound } from '../src/round-sweep.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) <= tolerance;
// A solid of revolution about Z from a closed profile in (radius, height).
const revolved = (points) => {
  let pen = draw(points[0]);
  for (const point of points.slice(1)) pen = pen.lineTo(point);
  return pen.close().sketchOnPlane('XZ').revolve();
};
// A prism along Y (length `depth`) from a closed profile in (x, z).
const prism = (points, depth) => {
  let pen = draw(points[0]);
  for (const point of points.slice(1)) pen = pen.lineTo(point);
  return pen.close().sketchOnPlane('XZ').extrude(depth);
};

// A constant fillet of `radius` on `items` of `shape`, built as the kernel builds it but with no check before building.
// -> { built: 'builder' | 'sweep', volume } or { refused: { builder: why the builder's answer was not one sound solid, sweep: why
// round-sweep.js refused (null: it does not apply, and the builder's answer stands) } }.
function withoutPrecheck(shape, items, radius) {
  const oc = getOC();
  const builder = new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  let unsound = 'OpenCascade could not build it';
  try {
    for (const item of items) builder.Add(radius, item.edge.wrapped);
    try { builder.Build(new oc.Message_ProgressRange()); } catch { /* IsDone */ }
    if (builder.IsDone()) {
      const result = cast(builder.Shape());
      const blends = items.map((item) => {
        const list = builder.Generated(item.edge.wrapped);
        const out = [];
        while (list.Size() > 0) { const face = cast(list.First()); if (face instanceof Face) out.push(face); else face.delete(); list.RemoveFirst(); }
        return out;
      });
      try {
        // Judged as an existing project's rebuild is (kernel.js): one solid, valid for OpenCascade's analyser, volume down.
        unsound = roundCheck(shape, result, { items, full: true });
        if (!unsound) return { built: 'builder', volume: measureVolume(result) };
      } finally { free(blends.flat()); result.delete(); }
    }
  } finally { builder.delete(); }
  const faces = shape.faces;
  try {
    const swept = sweepRound(shape, items.map((item) => ({ item, s1: radius * item.frame.k, s2: radius * item.frame.k, fillet: true })), { faces, feature: { id: 'f9' } });
    try { return { built: 'sweep', volume: measureVolume(swept.shape) }; } finally { swept.shape.delete(); }
  } catch (error) {
    return { refused: { builder: unsound, sweep: error instanceof SweepUnsupported ? null : error.message } };
  } finally { free(faces); }
}

test('every round kind either side of each check\'s limit: what built soundly before builds the same, and only what did not is refused', async () => {
  const before = JSON.parse(await readFile(new URL('./fixtures/round-precheck-main.json', import.meta.url), 'utf8'));
  const run = (features) => evaluateDocument(resolveFeatures(features));
  const cases = precheckCases(run);
  assert.equal(cases.length, PRECHECK_SHAPES.length * PRECHECK_KINDS.length * 3);
  const refusedBefore = new Set();
  for (const { key, shape, base, round } of cases) {
    assert.ok(key in before, key);
    let now;
    try { now = run([...base, round]).volume; } catch (error) { now = String(error.message); }
    const then = before[key];
    if (typeof then === 'number') assert.ok(typeof now === 'number' && Math.abs(now - then) <= 1e-9 * then, `${key}: built ${then} before, now ${now}`);
    if (typeof now === 'string' && /either side of the|its arc would cross the axis/.test(now)) {
      assert.notEqual(typeof then, 'number', `${key}: refused before building, but it built soundly before`);
      assert.ok(round.kind === 'fillet' && round.size2 === undefined && round.radiusType !== 'variable', `${key}: only constant and chord fillets are checked before building`);
      refusedBefore.add(shape.name);
    }
  }
  // Each shape's check does refuse past its limit.
  assert.deepEqual([...refusedBefore].sort(), PRECHECK_SHAPES.map((shape) => shape.name).sort());
});

// The edges of `shape` whose midpoints pass `pick`, bound for building; `run(items)` gets them and must not keep them.
function withEdges(shape, pick, run) {
  const bound = bindEdgeTable(computeEdgeTable(shape), shape);
  try { return run(bound.found.filter((item) => pick(item.m, item))); } finally { bound.release(); shape.delete(); }
}

const overlap = (items, radius) => blendOverlap(items.map((item) => ({ item, setbacks: [radius * item.frame.k, radius * item.frame.k], per: [item.frame.k, item.frame.k] })));
const arc = (items, radius) => items.map((item) => arcPastAxis(item, radius)).filter(Boolean).sort((a, b) => a.limit - b.limit)[0] ?? null;

const CASES = [
  { name: 'the two long edges of a box\'s 8 mm face', check: overlap, limit: 4,
    make: () => makeBox([0, 0, 0], [12, 8, 30]), pick: (m) => m[0] === 12 && m[2] === 15 },
  { name: 'the two rims of a washer\'s 10 mm wide top face', check: overlap, limit: 5,
    make: () => revolved([[10, 0], [20, 0], [20, 15], [10, 15]]), pick: (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 15, 1e-6) },
  { name: 'both rims of a 6 mm high disc', check: overlap, limit: 3,
    make: () => makeCylinder(10, 6), pick: (m, item) => item.frame.kind === 'CIRCLE' },
  { name: 'the two top edges of a trapezoid prism (8 mm top, sides at 59 degrees to it)', check: overlap, limit: 8 / (2 * Math.tan(Math.atan2(10, 6) / 2)),
    make: () => prism([[0, 0], [20, 0], [14, 10], [6, 10]], 30), pick: (m) => near(m[2], 10, 1e-6) && (near(m[0], 6, 1e-6) || near(m[0], 14, 1e-6)) },
  { name: 'the top rim of a 10 mm cylinder', check: arc, limit: 5,
    make: () => makeCylinder(5, 20), pick: (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 20, 1e-6) },
  { name: 'the top rim of a 45 degree frustum, 10 mm across the top', check: arc, limit: 5 / Math.tan(Math.PI / 8),
    make: () => revolved([[0, 0], [25, 0], [5, 20], [0, 20]]), pick: (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 20, 1e-6) },
  { name: 'the base rim of a 45 degree cone, 20 mm across', check: arc, limit: 10 / Math.tan(3 * Math.PI / 8),
    make: () => revolved([[0, 0], [10, 0], [0.5, 9.5], [0, 9.5]]), pick: (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 0, 1e-6) },
];

// Each case: a shape, its edges, the check and its limit. Just inside (limit − 0.1) and just outside (limit + 0.1), the check must
// agree with what building without it gives.
for (const { name, check, limit, make, pick } of CASES) {
  test(`before building, ${name}: refused just past ${Math.round(limit * 1000) / 1000} mm, where every route fails; built just inside`, () => {
    const shape = make();
    withEdges(shape, pick, (items) => {
      assert.ok(items.length >= 1, 'the edges are found');
      const found = check(items, limit + 0.1);
      assert.ok(found && near(found.limit, limit, 1e-6), `the limit: ${found?.limit} vs ${limit}`);
      assert.equal(check(items, limit - 0.1), null, 'just inside, the check lets it through');
      const outside = withoutPrecheck(shape, items, limit + 0.1);
      // Just outside, the builder fails or makes an unsound result, and the other route refuses too.
      assert.ok(outside.refused?.builder && outside.refused.sweep, `just outside, built without the check: ${JSON.stringify(outside)}`);
      const inside = withoutPrecheck(shape, items, limit - 0.1);
      assert.ok(inside.built, `just inside: ${JSON.stringify(inside)}`);
    });
  });
}

test('a knee that turns little keeps its arc far from the axis: the reported rod takes its 3.2 mm fillet as OpenCascade builds it', () => {
  // A 5 mm rod whose lower end is chamfered to a cone (2.4 radially by 6 along the axis): the knee turns by atan(2.4 / 6).
  const make = () => revolved([[0, 0], [0.1, 0], [2.5, 6], [2.5, 45], [0, 45]]);
  const turn = Math.atan2(2.4, 6);
  withEdges(make(), (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 6, 1e-6), (items) => {
    assert.equal(items.length, 1);
    assert.equal(arcPastAxis(items[0], 3.2), null);
    const past = arcPastAxis(items[0], 1000);
    assert.ok(past && near(past.limit, 2.5 / (1 - Math.cos(turn)), 1e-6), JSON.stringify(past));
    assert.match(past.message, /^a 1000 mm fillet does not fit on this 2\.5 mm radius edge: its arc would cross the axis the edge turns about, which it reaches at 34\.9\d* mm\.$/);
  });
  const shape = make();
  withEdges(shape, (m, item) => item.frame.kind === 'CIRCLE' && near(m[2], 6, 1e-6), (items) => {
    assert.equal(withoutPrecheck(shape, items, 3.2).built, 'builder');
  });
});
