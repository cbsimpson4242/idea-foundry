// Scale (Fusion: Modify > Scale) in the exact kernel. Uniform scaling is one exact similarity about the point (gp_Trsf::SetScale):
// planes stay planes and every radius scales, so the body keeps its analytic faces. Non-uniform scaling is an affinity; the
// replicad OCCT build has no BRepBuilderAPI_GTransform, so it is rebuilt face by face in nonuniform-scale-kernel.js.
import { measureVolume } from 'replicad';
import { failure, isValidShape } from './face-ops-kernel.js';
import { nonUniformScale } from './nonuniform-scale-kernel.js';

export function scaleBodies(feature, bodies) {
  const targets = feature.bodies.map((id) => {
    const body = bodies.find((item) => item.id === id);
    if (!body) throw failure(feature, `Body ${id} no longer exists.`);
    if (!body.shape || body.kind === 'mesh') throw failure(feature, 'A mesh body cannot be scaled exactly; convert it to a solid first.');
    return body;
  });
  const made = new Map();
  try {
    for (const body of targets) {
      const before = measureVolume(body.shape);
      let shape;
      if (feature.kind === 'uniform') {
        shape = body.shape.scale(feature.factor, feature.point);
      } else {
        shape = nonUniformScale(body.shape, feature.point, feature.factors);
      }
      made.set(body, shape);
      if (!isValidShape(shape)) throw new Error('The scaled body is not a valid solid.');
      const expected = feature.kind === 'uniform' ? feature.factor ** 3 : feature.factors.reduce((product, value) => product * value, 1);
      if (body.kind !== 'surface' && Math.abs(measureVolume(shape) - before * expected) > 1e-6 * Math.max(1, Math.abs(before * expected))) {
        throw new Error('The scaled body does not have the scaled volume; OCCT could not rebuild it exactly.');
      }
    }
  } catch (cause) {
    for (const shape of made.values()) shape.delete();
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  }
  return bodies.map((body) => {
    if (!made.has(body)) return body;
    body.shape.delete();
    // Scaled geometry is no longer where its features built it: later references to its faces are exact, not symbolic.
    return { ...body, shape: made.get(body), display: undefined, moved: true };
  });
}
