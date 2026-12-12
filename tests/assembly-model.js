// A synthetic multi-part document shaped like a real assembly: many independent bodies laid out on a grid, each built by a short
// chain of steps (a block, holes, a boss placed on the block's top face, a cut placed on the boss's top face, a slot), a few parts
// that are circular Features patterns of one small cut around a disc, and late steps placed on faces of early parts.
// Used by tests/step-reuse-benchmark.js (full size) and tests/step-reuse.test.js (small sizes).
//
// assemblyModel({ parts = 40, patterns = 2, count = 90, late = 8, patternAfter = [10, 30] }) -> features (unresolved)
const xy = { origin: 'XY' };
const onFace = (feature, normal = '+z') => ({ face: { feature, normal } });
const cylinder = (id, operation, placement, u, v, diameter, height) => ({ id, type: 'cylinder', operation, placement, u, v, diameter, height });
const box = (id, operation, placement, u, v, length, width, height) => ({ id, type: 'box', operation, placement, u, v, length, width, height });

export const SPACING = 70;
export const partOrigin = (part) => [(part % 8) * SPACING, Math.floor(part / 8) * SPACING];

// The seven steps of one part; its first step (the block) is `b<part>`.
export function partSteps(part) {
  const [u, v] = partOrigin(part);
  return [
    box(`b${part}`, 'new', xy, u, v, 40, 40, 10),
    cylinder(`c${part}a`, 'cut', xy, u + 8, v + 8, 6, 12),
    cylinder(`c${part}b`, 'cut', xy, u + 32, v + 8, 6, 12),
    cylinder(`j${part}`, 'join', onFace(`b${part}`), u + 20, v + 20, 14, 8),
    cylinder(`k${part}`, 'cut', onFace(`j${part}`), u + 20, v + 20, 6, -6),
    cylinder(`c${part}c`, 'cut', xy, u + 8, v + 32, 6, 12),
    box(`x${part}`, 'cut', onFace(`b${part}`), u + 28, v + 28, 8, 8, -4),
  ];
}

// A disc, one small hole near its rim and a circular Features pattern of that hole (`count` instances in all; up to about 120 the
// holes stay apart, so the disc stays one body).
export function patternedPart(index, count) {
  const centre = [-120, index * 90];
  return [
    cylinder(`d${index}`, 'new', xy, centre[0], centre[1], 60, 8),
    cylinder(`s${index}`, 'cut', xy, centre[0] + 25, centre[1], 1.2, 10),
    { id: `p${index}`, type: 'pattern', kind: 'circular', objectType: 'features', objects: [`s${index}`], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [centre[0], centre[1], 0] }, count, angle: 360 },
  ];
}

export function assemblyModel({ parts = 40, patterns = 2, count = 90, late = 8, patternAfter = [10, 30] } = {}) {
  const features = [];
  for (let part = 0; part < parts; part++) {
    features.push(...partSteps(part));
    patternAfter.forEach((after, index) => { if (index < patterns && part === Math.min(after, parts - 1)) features.push(...patternedPart(index, count)); });
  }
  // Late steps on the top faces of early blocks: an edit of the block carries them along.
  for (let i = 0; i < late; i++) {
    const part = (i * 5) % parts;
    const [u, v] = partOrigin(part);
    const round = Math.floor((i * 5) / parts) % 4; // a part that gets a second late step gets it beside the first
    features.push(cylinder(`l${i}`, 'cut', onFace(`b${part}`), u + 16 + round * 5, v + 4, 3, -10));
  }
  return features;
}
