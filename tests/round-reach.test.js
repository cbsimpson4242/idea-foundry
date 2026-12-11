// How far a Fillet / Chamfer reaches, against the real kernel: OpenCascade's blend builder stops one 0.1 mm step short of a size that
// consumes a whole neighbouring face, and accepted some sizes that are not sound (src/round-check.js, src/round-sweep.js). Each
// case: the size the builder alone stops at (the old limit), the size the round reaches now, and the exact volume (a sound body)
// at every 0.1 mm step across the old limit. The survey these come from is tests/round-limit-survey.js.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Face, cast, getOC, makeBox, makeCylinder } from 'replicad';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { bindEdgeTable, computeEdgeTable } from '../src/edge-table-kernel.js';
import { arcPastAxis, blendOverlap, roundCheck } from '../src/round-check.js';
import { sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const near = (actual, expected, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const box = (x, y, z) => ({ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: x, width: y, height: z });
const cylinder = (diameter, height) => ({ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter, height });
const round = (kind, size, edges, rest = {}) => ({ id: 'f9', type: 'round', body: 'f1', kind, size, edges: edges.map(ref), ...rest });
const at = (mesh, test) => mesh.edges.filter((edge) => test(edge.m, edge));
const tenths = (from, to) => Array.from({ length: Math.round((to - from) * 10) + 1 }, (_, i) => Math.round(from * 10 + i) / 10);
// Simpson's rule (on smooth integrands only).
const integrate = (f, a, b, n = 2000) => { const h = (b - a) / n; let s = f(a) + f(b); for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2); return (s * h) / 3; };
// The area of a circle of radius r between the chords at w = from and w = r (from the centre), halved: ∫ sqrt(r² − w²) dw.
const segment = (r, from) => { const F = (w) => (w * Math.sqrt(Math.max(0, r * r - w * w)) + r * r * Math.asin(w / r)) / 2; return F(r) - F(from); };
// Every size in `sizes` builds one body of exactly `volume(size)`.
function sound(features, sizes, make, volume) {
  for (const size of sizes) {
    const mesh = run([...features, make(size)]);
    assert.equal(mesh.bodies.length, 1, `${size}: one body`);
    near(mesh.volume, volume(size), 1e-7);
    assert.ok(mesh.faces.some((face) => face.round === 'f9'), `${size}: the round's faces are marked`);
  }
}

// OpenCascade's builder alone on the edges of `shape` whose midpoints are `mids`: the result, or null when it refuses.
function builderAlone(shape, kind, mids, size) {
  const oc = getOC();
  const bound = bindEdgeTable(computeEdgeTable(shape), shape);
  const items = mids.map((m) => bound.found.find((item) => item.m.every((value, axis) => Math.abs(value - m[axis]) < 1e-6)));
  const builder = kind === 'chamfer' ? new oc.BRepFilletAPI_MakeChamfer(shape.wrapped) : new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  try {
    for (const item of items) builder.Add(size, item.edge.wrapped);
    try { builder.Build(new oc.Message_ProgressRange()); } catch { /* IsDone */ }
    if (!builder.IsDone()) return { items, bound, result: null };
    const blends = items.map((item) => { const list = builder.Generated(item.edge.wrapped); const out = []; while (list.Size() > 0) { const face = cast(list.First()); if (face instanceof Face) out.push(face); list.RemoveFirst(); } return out; });
    return { items, bound, result: cast(builder.Shape()), blends };
  } finally { builder.delete(); }
}

test('end chamfers on a 12 x 12 x 375 bar: OpenCascade stops at 11.9; the chamfer plane now carries on past the 12 mm end face', () => {
  const bar = box(12, 12, 375);
  const ends = at(run([bar]), (m) => m[0] === 12 && (m[2] === 0 || m[2] === 375));
  assert.equal(ends.length, 2);
  // Each chamfer cuts the corner triangle with legs d, less what lies past the end face's far edge, along the 12 mm edge.
  const volume = (d) => 12 * 12 * 375 - 2 * 12 * (d * d / 2 - Math.max(0, d - 12) ** 2 / 2);
  const shape = makeBox([0, 0, 0], [12, 12, 375]);
  try {
    assert.ok(builderAlone(shape, 'chamfer', ends.map((e) => e.m), 11.9).result, 'the builder makes 11.9');
    assert.equal(builderAlone(shape, 'chamfer', ends.map((e) => e.m), 12).result, null, 'and refuses 12 (the old limit)');
  } finally { shape.delete(); }
  sound([bar], tenths(11.5, 13), (d) => round('chamfer', d, ends), volume);
  sound([bar], [20, 100, 187.5], (d) => round('chamfer', d, ends), volume);
});

test('a 7 mm plate edge chamfered past the 60 mm end face, until nothing would be left', () => {
  const plate = box(100, 60, 7);
  const edge = at(run([plate]), (m) => m[0] === 0 && m[1] === 0);
  const triangle = (d) => d * d / 2 - Math.max(0, d - 60) ** 2 / 2 - Math.max(0, d - 100) ** 2 / 2;
  sound([plate], tenths(59.5, 61), (d) => round('chamfer', d, edge), (d) => 42000 - 7 * triangle(d));
  sound([plate], [100, 150, 159.9], (d) => round('chamfer', d, edge), (d) => 42000 - 7 * triangle(d));
  assert.throws(() => run([plate, round('chamfer', 160, edge)]), /The distance is too large for this edge: nothing would be left of the body\.$/);
});

test('fillets on both long edges of a 12 mm face reach exactly the full round at 6 and no further', () => {
  const bar = box(12, 12, 375);
  const long = at(run([bar]), (m) => m[0] === 12 && m[2] === 187.5);
  const shape = makeBox([0, 0, 0], [12, 12, 375]);
  try {
    assert.ok(builderAlone(shape, 'fillet', long.map((e) => e.m), 5.9).result);
    assert.equal(builderAlone(shape, 'fillet', long.map((e) => e.m), 6).result, null, 'OpenCascade refuses the full round');
  } finally { shape.delete(); }
  const volume = (r) => 54000 - 2 * (1 - Math.PI / 4) * r * r * 375;
  sound([bar], tenths(5.5, 6), (r) => round('fillet', r, long), volume);
  // The full round: the 12 mm face is gone and the two blends meet tangentially (their shared edge is not roundable).
  const full = run([bar, round('fillet', 6, long)]);
  assert.ok(!full.faces.some((face) => face.plane && Math.abs(face.bounds.min[0] - 12) < 1e-9 && Math.abs(face.bounds.max[0] - 12) < 1e-9), 'no flat face left at x = 12');
  const blends = full.faces.filter((face) => face.round === 'f9');
  // The two blends share their axis and radius, so they are one half cylinder.
  assert.equal(blends.length, 1);
  for (const face of blends) near(face.bounds.max[0], 12, 1e-9);
  for (const r of [6.1, 6.5, 9]) {
    assert.throws(() => run([bar, round('fillet', r, long)]), /The radius is too large for these edges: the fillets on the edges either side of the 12 mm face would overlap\. 6 mm each meets in a full round across that face\.$/);
  }
});

test('OpenCascade\'s accepted 6.1 mm fillet round all four edges of a 12 mm face gains volume: the check refuses it', () => {
  const shape = makeBox([0, 0, 0], [12, 12, 375]);
  const loop = [[12, 0, 187.5], [12, 12, 187.5], [12, 6, 0], [12, 6, 375]];
  const { items, bound, result, blends } = builderAlone(shape, 'fillet', loop, 6.1);
  try {
    assert.ok(result, 'the builder says it is done');
    assert.equal(roundCheck(shape, result, { items, blends }), 'the result would gain material where the round should remove it');
    // And the app refuses it before building (the blends would overlap across the face).
    const bar = box(12, 12, 375);
    assert.throws(() => run([bar, round('fillet', 6.1, at(run([bar]), (m) => m[0] === 12))]), /would overlap/);
    const sound59 = builderAlone(shape, 'fillet', loop, 5.9);
    assert.equal(roundCheck(shape, sound59.result, { items: sound59.items, blends: sound59.blends }), null);
    sound59.bound.release();
  } finally { bound.release(); result?.delete(); shape.delete(); }
});

test('a rod chamfered to a cone takes a fillet at the knee larger than the rod radius, and the body sections and cuts cleanly', () => {
  const rod = cylinder(5, 45);
  const top = at(run([rod]), (m) => m[2] === 45);
  const chamfered = [rod, { id: 'f2', type: 'round', body: 'f1', kind: 'chamfer', chamferType: 'two', size: 2.4, size2: 6, edges: top.map(ref) }];
  const knee = at(run(chamfered), (m) => Math.abs(m[2] - 39) < 1e-6);
  assert.equal(knee.length, 1);
  // The knee turns by only 21.8 degrees: the fillet's arc stays far from the axis (only the arc has to; its rolling ball may cross it),
  // so the reported 3.2 builds as OpenCascade makes it.
  // The section through the axis is the profile, less the fillet's corner: r² (tan(β/2) − β/2) for the β the generators turn by.
  const beta = Math.atan(2.4 / 6);
  const profile = (r) => 2 * (2.5 * 39 + (2.5 + 0.1) / 2 * 6 - r * r * (Math.tan(beta / 2) - beta / 2));
  const evaluator = createDocumentEvaluator();
  for (const r of [1, 2.5, 3.2]) {
    const features = resolveFeatures([...chamfered, round('fillet', r, knee)]);
    const mesh = run(features.map((f) => f));
    assert.equal(mesh.bodies.length, 1);
    const section = evaluator.analyze(features, { op: 'section', planes: [{ origin: [0, 0, 0], normal: [0, 1, 0] }] });
    near(section.caps.faces.reduce((sum, face) => sum + face.area, 0), profile(r), 1e-6);
    // A Cut through the filleted knee (half the rod) leaves exactly half.
    const cut = run([...chamfered, round('fillet', r, knee), { id: 'f10', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: -10, length: 10, width: 20, height: 50 }]);
    near(cut.volume, mesh.volume / 2, 1e-7);
  }
});

test('a fin\'s four side edges of two slanted faces cannot be filleted past half its thickness', () => {
  // A 12 mm fin whose top is two slanted faces meeting at a shallow knee; their long side edges meet at the knee, so each face's two
  // fillets meet there too: no size above 6 (half the face's width) has a rolling-ball blend.
  const points = [[0, 0], [120, 0], [120, 14], [60, 24], [0, 30]];
  const sketch = sketchOf({ id: 'f1', placement: { origin: 'XZ' }, points: Object.fromEntries(points.map((p, i) => [`p${i}`, p])), lines: Object.fromEntries(points.map((_, i) => [`e${i}`, [`p${i}`, `p${(i + 1) % points.length}`]])) });
  const fin = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['e0+e1+e2+e3+e4'], operation: 'new', distance: -12 }];
  const base = run(fin);
  const sides = base.edges.filter((edge) => (Math.abs(edge.m[1]) < 1e-6 || Math.abs(Math.abs(edge.m[1]) - 12) < 1e-6) && Math.abs(edge.a[2] - edge.b[2]) > 1 && Math.abs(edge.a[0] - edge.b[0]) > 1);
  assert.equal(sides.length, 4);
  const fillet = (r) => ({ id: 'f9', type: 'round', body: 'f2', kind: 'fillet', size: r, edges: sides.map(ref) });
  assert.equal(run([...fin, fillet(5.9)]).bodies.length, 1);
  for (const r of [6.1, 7, 8.5]) assert.throws(() => run([...fin, fillet(r)]), /would overlap\. 6 mm each meets in a full round across that face\./);
});

test('one fillet past the narrower face keeps its arc tangent to the wider one and ends at a sharp edge where it leaves the body', () => {
  const block = box(20, 10, 30);
  const edge = at(run([block]), (m) => m[0] === 0 && m[1] === 0);
  // The corner region under the arc (centre at r, r in the section), cut off where the 10 mm face ends.
  const area = (r) => { const y = Math.min(r, 10); return r * y - segment(r, r - y); };
  sound([block], tenths(9.5, 11), (r) => round('fillet', r, edge), (r) => 6000 - 30 * area(r));
  sound([block], [15, 20], (r) => round('fillet', r, edge), (r) => 6000 - 30 * area(r));
  assert.throws(() => run([block, round('fillet', 20.1, edge)]), /the fillet would no longer touch either face beside the edge/);
  // A chamfer goes on until nothing is left.
  const chamfer = (d) => d * d / 2 - Math.max(0, d - 10) ** 2 / 2 - Math.max(0, d - 20) ** 2 / 2;
  sound([block], [...tenths(9.8, 10.3), 12.5, 20, 29.9], (d) => round('chamfer', d, edge), (d) => 6000 - 30 * chamfer(d));
});

test('a cylinder rim fillet past the side wall, and chamfer, stop short of the axis', () => {
  const disc = cylinder(10, 4);
  const rim = at(run([disc]), (m) => m[2] === 4);
  // The corner region under the arc (centre at radius 5 − r, height 4 − r), clipped at the bottom, turned about the axis: over the
  // arc's angle θ, z = 4 − r + r sin θ and the ring outside it is π (25 − ρ²), ρ = 5 − r + r cos θ.
  const removed = (r) => integrate((t) => Math.PI * (25 - (5 - r + r * Math.cos(t)) ** 2) * r * Math.cos(t), Math.max(0, Math.asin((r - 4) / r)), Math.PI / 2);
  sound([disc], tenths(3.8, 4.9), (r) => round('fillet', r, rim), (r) => Math.PI * 100 - removed(r));
  assert.throws(() => run([disc, round('fillet', 5.1, rim)]), /The radius is too large for this edge: a 5\.1 mm fillet does not fit on this 5 mm radius edge: its arc would cross the axis the edge turns about, which it reaches at 5 mm\.$/);
  assert.throws(() => run([disc, round('chamfer', 5, rim)]), /the chamfer would reach the axis the edge turns about/);
});

test('an inside fillet fills exactly to the far edges of its faces, and no further', () => {
  const points = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]];
  const sketch = sketchOf({ id: 'f1', placement: { origin: 'XZ' }, points: Object.fromEntries(points.map((p, i) => [`p${i}`, p])), lines: Object.fromEntries(points.map((_, i) => [`e${i}`, [`p${i}`, `p${(i + 1) % points.length}`]])) });
  const l = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['e0+e1+e2+e3+e4+e5'], operation: 'new', distance: -20 }];
  const base = run(l);
  const inside = base.edges.filter((edge) => edge.convex === false);
  assert.equal(inside.length, 1);
  const fillet = (r) => ({ id: 'f9', type: 'round', body: 'f2', kind: 'fillet', size: r, edges: inside.map(ref) });
  for (const r of [29.9, 30]) near(run([...l, fillet(r)]).volume, base.volume + (1 - Math.PI / 4) * r * r * 20, 1e-7);
  assert.throws(() => run([...l, fillet(30.1)]), /needs 30\.1 mm of the flat face beside the edge .* only 30 mm wide there\. Use a radius of at most 30 mm/);
});

test('the checks before building: overlapping fillets across a face, and a fillet\'s arc past the axis', () => {
  const shape = makeBox([0, 0, 0], [12, 8, 30]);
  const bound = bindEdgeTable(computeEdgeTable(shape), shape);
  try {
    const long = bound.found.filter((item) => item.m[0] === 12 && item.m[2] === 15);
    const entries = (r) => long.map((item) => ({ item, setbacks: [r, r], per: [1, 1] }));
    assert.equal(blendOverlap(entries(4)), null, 'half of the 8 mm face each: a full round');
    const over = blendOverlap(entries(4.1));
    assert.ok(over && Math.abs(over.width - 8) < 1e-9 && Math.abs(over.limit - 4) < 1e-9);
    // Edges that meet at a corner, or do not face each other across a face, never overlap here.
    const corner = bound.found.filter((item) => (item.m[0] === 12 && item.m[1] === 0 && item.m[2] === 15) || (item.m[0] === 12 && item.m[2] === 30));
    assert.equal(corner.length, 2);
    assert.equal(blendOverlap(corner.map((item) => ({ item, setbacks: [9, 9], per: [1, 1] }))), null);
  } finally { bound.release(); shape.delete(); }
  // A rim between a flat end and a 2.5 mm cylinder: the arc's end on the flat face sits r in from the rim, so 2.5 is the most.
  const rod = makeCylinder(2.5, 10);
  const rim = bindEdgeTable(computeEdgeTable(rod), rod);
  try {
    const item = rim.found.find((entry) => entry.frame.kind === 'CIRCLE' && Math.abs(entry.m[2] - 10) < 1e-9);
    assert.equal(arcPastAxis(item, 2.5), null);
    const past = arcPastAxis(item, 2.6);
    assert.ok(past && Math.abs(past.limit - 2.5) < 1e-9, JSON.stringify(past));
  } finally { rim.release(); rod.delete(); }
});

test('a counterbore rim fillet reaches the floor and no further: past the wall it would cut a groove into the body below', () => {
  const flange = [
    cylinder(100, 30),
    { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 12, lift: 18 },
    { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 30 },
  ];
  const rim = at(run(flange), (m) => Math.abs(m[2] - 30) < 1e-6 && Math.abs(Math.hypot(m[0], m[1]) - 20) < 1e-3);
  assert.equal(rim.length, 1);
  // The corner region under the arc (centre at radius 20 + r, height 30 − r), turned about the axis (as for the rim above).
  const removed = (r) => integrate((t) => Math.PI * ((20 + r - r * Math.cos(t)) ** 2 - 400) * r * Math.cos(t), 0, Math.PI / 2);
  const base = run(flange).volume;
  sound(flange, [11.8, 11.9, 12], (r) => ({ ...round('fillet', r, rim), body: 'f1' }), (r) => base - removed(r));
  for (const r of [12.1, 15]) assert.throws(() => run([...flange, round('fillet', r, rim)]), /The radius is too large for this edge: the fillet would cut into the body past the end of a face beside the edge\.$/);
});

test('the faces of a round built past a face keep their names: a later fillet on its edge follows an upstream size change', () => {
  // A 12 x 12 bar whose top edge is chamfered 15 mm: past the 12 mm top face, which OpenCascade's builder refuses, so round-sweep.js
  // builds it. The chamfer face is named after the stored edge (f2:blend:0.0) and the trimmed side keeps its box name (f1:-v).
  const bar = (height) => ({ ...box(12, 12, height), id: 'f1' });
  const reference = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name } : {}) });
  const top = (height) => at(run([bar(height)]), (m) => m[0] === 12 && m[2] === height);
  const chamfer = { id: 'f2', type: 'round', body: 'f1', kind: 'chamfer', size: 15, edges: top(60).map(reference) };
  assert.ok(chamfer.edges[0].name, 'the top edge is stored with its name');
  const chamfered = run([bar(60), chamfer]);
  near(chamfered.volume, 12 * 12 * 60 - 12 * (15 * 15 / 2 - 3 * 3 / 2), 1e-9);
  const edge = chamfered.edges.filter((item) => JSON.stringify(item.name?.faces) === JSON.stringify([['f1:-v'], ['f2:blend:0.0']]));
  assert.equal(edge.length, 1, 'the edge between the chamfer face and the -v side is named after both');
  const fillet = { id: 'f3', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [reference(edge[0])] };
  // The bar grows by 10 mm: the chamfer follows its top edge by name, and the later fillet its edge on the chamfer face.
  const grown = run([bar(70), chamfer, fillet]);
  const made = grown.faces.filter((face) => face.round === 'f3');
  assert.ok(made.length, 'the later fillet is built');
  assert.ok(made.every((face) => Math.abs(face.center[1]) < 1 && face.center[2] > 54 && face.center[2] < 68), JSON.stringify(made.map((face) => face.center)));
  // Found by its coordinates alone, the fillet's edge is gone from where it was stored.
  assert.throws(() => run([bar(70), chamfer, { ...fillet, edges: [ref(edge[0])] }]), /no longer exists/);
});
