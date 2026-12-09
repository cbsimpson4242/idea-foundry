// Non-uniform scale (an affinity: x, y and z scaled by different factors about a point). OCCT does this with
// BRepBuilderAPI_GTransform, which converts every surface to a B-spline and scales its poles. The replicad OCCT build
// (replicad-opencascadejs 1.1.0) does not compile GTransform, NurbsConvert or Geom_RectangularTrimmedSurface in, so the
// affinity cannot be applied to analytic faces exactly here. Equal factors are a uniform scale and are done exactly.
export function nonUniformScale(shape, point, factors) {
  if (factors.every((value) => Math.abs(value - factors[0]) <= 1e-12 * Math.max(1, factors[0]))) return shape.scale(factors[0], point);
  throw new Error('Non Uniform scale needs BRepBuilderAPI_GTransform, which this OpenCascade build does not include. Use Uniform, or equal X, Y and Z factors.');
}
