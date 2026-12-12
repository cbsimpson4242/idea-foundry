// The documents of the Fillet / Chamfer pre-check survey (tests/round-precheck.test.js): for shapes where a check before building
// (src/round-check.js blendOverlap, arcPastAxis) has a limit, rounds of every kind at sizes just inside and just outside it. The
// same list was built by the app before the checks existed (the main line at the time); the test holds its answers (MAIN_ANSWERS)
// and requires the app now to build every round that was then one sound solid, with the same volume.
//
// `run(features)` evaluates a document (kernel.js evaluateDocument after resolveFeatures). -> [{ key, base, round }]: `base` the
// document without the round, `round` the round step.
const XY = { origin: 'XY' };
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const near = (x, y) => Math.abs(x - y) < 1e-6;
const cylinder = (id, diameter, height, operation = 'new', extra = {}) => ({ id, type: 'cylinder', operation, placement: XY, u: 0, v: 0, diameter, height, ...extra });
const box = (id, u, v, length, width, height, operation = 'new', extra = {}) => ({ id, type: 'box', operation, placement: XY, u, v, length, width, height, ...extra });

// Each shape: its document, the edges, and the limit of the constant fillet radius there (k = 1: the faces meet square).
export const PRECHECK_SHAPES = [
  // blendOverlap: the two vertical edges either side of the 8 mm face x = 12.
  { name: 'box face pair', check: 'overlap', limit: 4, features: [box('f1', 0, 0, 12, 8, 30)], pick: (e) => e.curve === 'LINE' && near(e.m[0], 12) && near(e.m[2], 15) },
  // blendOverlap: the inner and outer top rims of a washer, 10 mm apart across its top face.
  { name: 'washer rims', check: 'overlap', limit: 5, features: [cylinder('f1', 40, 15), cylinder('f2', 20, 15, 'cut')], pick: (e) => e.curve === 'CIRCLE' && near(e.m[2], 15) },
  // blendOverlap: both rims of a 6 mm high disc, across its side.
  { name: 'disc rims', check: 'overlap', limit: 3, features: [cylinder('f1', 20, 6)], pick: (e) => e.curve === 'CIRCLE' },
  // blendOverlap on part circles: the top arcs of half a washer.
  { name: 'half washer arcs', check: 'overlap', limit: 5, features: [cylinder('f1', 40, 15), cylinder('f2', 20, 15, 'cut'), box('f3', -30, -30, 60, 30, 15, 'cut')], pick: (e) => e.curve === 'CIRCLE' && near(e.m[2], 15) },
  // arcPastAxis: the top rim of a 10 mm cylinder.
  { name: 'cylinder rim', check: 'axis', limit: 5, features: [cylinder('f1', 10, 20)], pick: (e) => e.curve === 'CIRCLE' && near(e.m[2], 20) },
  // arcPastAxis on a part circle: the top rim arc of half a 10 mm cylinder.
  { name: 'half cylinder rim arc', check: 'axis', limit: 5, features: [cylinder('f1', 10, 20), box('f2', -10, -10, 20, 10, 20, 'cut')], pick: (e) => e.curve === 'CIRCLE' && near(e.m[2], 20) },
];

// The round kinds at size `s` (for the constant radius limit L, `s` is L − 0.1, L + 0.1 or L + 1).
export const PRECHECK_KINDS = [
  ['fillet', (s) => ({ kind: 'fillet', size: s })],
  // A chord between faces that meet square is r √2.
  ['chord', (s) => ({ kind: 'fillet', radiusType: 'chord', size: Math.round(s * Math.SQRT2 * 1000) / 1000 })],
  ['two-size A', (s) => ({ kind: 'fillet', size: s, size2: Math.round(s * 50) / 100 })],
  ['two-size B', (s) => ({ kind: 'fillet', size: Math.round(s * 50) / 100, size2: s })],
  ['variable', (s) => ({ kind: 'fillet', radiusType: 'variable', size: s, endSize: Math.round(s * 50) / 100 })],
  ['chamfer', (s) => ({ kind: 'chamfer', size: s })],
  ['chamfer two', (s) => ({ kind: 'chamfer', chamferType: 'two', size: s, size2: Math.round(s * 50) / 100 })],
  ['chamfer angle', (s) => ({ kind: 'chamfer', chamferType: 'angle', size: s, angle: 30 })],
];
export const PRECHECK_STEPS = [-0.1, 0.1, 1];

export function precheckCases(run) {
  const cases = [];
  for (const shape of PRECHECK_SHAPES) {
    const edges = run(shape.features).edges.filter(shape.pick).map(ref);
    for (const [kind, make] of PRECHECK_KINDS) {
      for (const step of PRECHECK_STEPS) {
        const size = Math.round((shape.limit + step) * 1000) / 1000;
        cases.push({ key: `${shape.name} · ${kind} · ${size}`, shape, kind, size, base: shape.features, round: { id: 'f9', type: 'round', body: 'f1', edges, ...make(size) } });
      }
    }
  }
  return cases;
}
