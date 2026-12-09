// The reported cup-and-pin model as recipes, for the kernel tests of Circular Pattern axis references (pattern-axis-kernel.test.js).
import { shellFaceReference } from '../src/shell.js';
import { evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

export const run = (features) => evaluateDocument(resolveFeatures(features));
export const cupCylinder = (rest = {}) => ({ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 50, ...rest });
export const pin = (rest = {}) => ({ id: 'f3', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 21.4, v: 0, diameter: 3, height: 50, ...rest });
// The cup: the cylinder shelled 2 mm inside with its top face removed.
export function cupFeatures(cylinder = cupCylinder()) {
  const top = run([cylinder]).faces.find((face) => face.body === cylinder.id && face.plane && face.normal === '+z');
  return [cylinder, { id: 'f2', type: 'shell', body: cylinder.id, faces: [shellFaceReference(top)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false }];
}
// The face record of the cup's outer (radius 20) or inner (radius 18) cylindrical wall, and its circular rim edges at the top.
export const wall = (mesh, radius, body = 'f1') => mesh.faces.find((face) => face.body === body && face.axis?.kind === 'cylinder' && Math.abs(face.axis.radius - radius) < 1e-6);
export const rim = (mesh, radius, z, body = 'f1') => mesh.selectionEdges.find((edge) => edge.body === body && edge.circle && Math.abs(edge.circle.radius - radius) < 1e-6 && Math.abs(edge.circle.center[2] - z) < 1e-6);
export const circular = (axis, rest = {}) => ({ id: 'p', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], compute: 'identical', suppressed: [], axis, count: 6, angle: 360, ...rest });
