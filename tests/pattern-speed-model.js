// The model of the pattern speed benchmarks (tests/pattern-speed-benchmark.js, tests/pattern-preview-benchmark.js): a base plate,
// two detailed bodies and one thin vertical slat. `run(features)` evaluates a document (returns the mesh with `edges`).
// A detailed body: a Ø120 × 60 cylinder centred at (x, 0), 24 Ø6 holes through it on a 45 mm circle (one Features pattern, combined
// Booleans) and its top rim filleted.
function driver(n, x, run) {
  const [c, h, p, r] = [0, 1, 2, 3].map((i) => `f${n + i}`);
  const steps = [
    { id: c, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: x, v: 0, diameter: 120, height: 60 },
    { id: h, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: x + 45, v: 0, diameter: 6, height: 70 },
    { id: p, type: 'pattern', kind: 'circular', objectType: 'features', objects: [h], axis: { vector: [0, 0, 1], point: [x, 0, 0] }, count: 24, angle: 360, booleans: 'combined' },
  ];
  const edges = run(steps).edges.filter((e) => e.body === c && Math.abs(e.m[2] - 60) < 1e-6 && Math.abs(Math.hypot(e.m[0] - x, e.m[1]) - 60) < 1e-6);
  if (!edges.length) throw new Error('the top rim was not found');
  steps.push({ id: r, type: 'round', body: c, edges: edges.map(({ a, m, b, d }) => ({ a, m, b, d })), kind: 'fillet', size: 4 });
  return steps;
}
// Step ids are the app's own (f1, f2, ...) so the model saves as a project file. The slat is SLAT.
export const SLAT = 'f10';
export function patternSpeedModel(run) {
  return [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -400, v: -250, length: 800, width: 500, height: 5 },
    ...driver(2, -250, run),
    ...driver(6, 250, run),
    // The slat: 20 × 2 × 100, standing 150–170 mm from the Z axis.
    { id: SLAT, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 150, v: -1, length: 20, width: 2, height: 100 },
  ];
}
