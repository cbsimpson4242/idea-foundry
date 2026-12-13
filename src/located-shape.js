// Rigid motions as OpenCascade locations (docs/INSTANCES.md, C1). A body carried by a Move, a joint, an import's placement or a
// Bodies pattern used to be rebuilt by replicad's translate / rotate (BRepBuilderAPI_Transform with geometry copy), so every moved
// body and every copy held its own transformed copy of each surface, curve and triangulation. A motion that is a pure translation is
// now put on the shape as a location instead (TopoDS_Shape.Located): the moved shape shares every surface, curve and stored
// triangulation with its source and costs a few hundred bytes. The translations of the steps are summed with the shape's own
// (translation) location into one datum, so locations never chain.
//
// Why translations only: a located body must come back from the geometry cache (brep-transfer.js, OCCT's BinTools) bit for bit as it
// was built, or a resumed evaluation would differ from a rebuild. BinTools stores a location's matrix and reads it back through
// gp_Trsf::SetValues, which divides by the cube root of the determinant and re-orthogonalises; for a rotation that changes the last
// bits, and repeating it need not settle (measured: about 40% of random rotations still changed after 20 rounds; the test
// tests/located-shape.test.js shows such rotations).
// A translation written in SetValues' own form (the identity matrix, scale 1) reads back exactly, so that is the form used here. A
// motion with any rotation, or a shape whose own location turns it, keeps the deep copy it always had.
//
// What changes and what does not:
// - Faces keep their order and their geometry (to rounding: a point is mapped through the location when it is read instead of when
//   the copy is made), so volumes, face lists, face names, Booleans and the binary round trip agree with a deep copy.
// - OpenCascade's hash and IsSame include the location: a moved shape and each copy are different shapes, as deep copies were.
//   IsPartner (the same TShape, any location) is true between a source and its located copies; nothing in the engine uses it.
// - Face names are keyed by the shape's hash (topology-names-kernel.js), and every caller re-keys them on the new shape, as before.
// - Shared sub-shapes are already normal here: clones, checkpoints and Booleans share TShapes (kernel.js meshFreeCopy), and the
//   Booleans that may raise tolerances in place work on copies (docs/STEP_REUSE.md), so nothing changes shared geometry.
//
// Mirrors and scaling are not rigid and still copy geometry (kernel.js mirroredShape). `setLocatedMotions(false)` (tests only; the
// app never calls it) restores deep copies for translations too, the reference the located shapes are compared with.
import { cast, getOC } from 'replicad';

let located = true;
export function setLocatedMotions(on = true) { located = on !== false; }
export const locatedMotions = () => located;

const DEG2RAD = Math.PI / 180;

// One elementary motion: { degrees, point, axis } (a rotation about the axis through the point) or { translation: [x, y, z] }.
function stepTrsf(oc, step) {
  const trsf = new oc.gp_Trsf();
  if (step.translation) {
    const vector = new oc.gp_Vec(step.translation[0], step.translation[1], step.translation[2]);
    try { trsf.SetTranslation(vector); } finally { vector.delete(); }
    return trsf;
  }
  const origin = new oc.gp_Pnt(step.point[0], step.point[1], step.point[2]);
  const direction = new oc.gp_Dir(step.axis[0], step.axis[1], step.axis[2]);
  const axis = new oc.gp_Ax1(origin, direction);
  try { trsf.SetRotation(axis, step.degrees * DEG2RAD); } finally { axis.delete(); direction.delete(); origin.delete(); }
  return trsf;
}

// The motion of `steps` applied in order, as one gp_Trsf (the caller deletes it).
export function motionTrsf(steps) {
  const oc = getOC();
  const total = new oc.gp_Trsf();
  for (const step of steps) {
    const trsf = stepTrsf(oc, step);
    try { total.PreMultiply(trsf); } finally { trsf.delete(); }
  }
  return total;
}

// The translation of `trsf` when it is exactly a translation (identity matrix, scale 1), else null.
function pureTranslation(trsf) {
  if (trsf.ScaleFactor() !== 1) return null;
  for (let row = 1; row <= 3; row++) for (let column = 1; column <= 3; column++) if (trsf.Value(row, column) !== (row === column ? 1 : 0)) return null;
  return [trsf.Value(1, 4), trsf.Value(2, 4), trsf.Value(3, 4)];
}
// A translation in the form OCCT reads a stored location back in (gp_Trsf::SetValues), so it survives the binary round trip exactly.
function translationTrsf(oc, [x, y, z]) {
  const trsf = new oc.gp_Trsf();
  trsf.SetValues(1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z);
  return trsf;
}
// The deep copy of before: one BRepBuilderAPI_Transform with geometry copy per step, as replicad's rotate / translate.
function copiedShape(oc, shape, steps) {
  let current = shape.clone();
  try {
    for (const step of steps) {
      const trsf = stepTrsf(oc, step);
      const builder = new oc.BRepBuilderAPI_Transform(current.wrapped, trsf, true, false);
      try { const next = cast(builder.ModifiedShape(current.wrapped)); current.delete(); current = next; } finally { builder.delete(); trsf.delete(); }
    }
    return current;
  } catch (error) { current.delete(); throw error; }
}
// Whether `steps` only translate (so the motion can be a location).
export const translatesOnly = (steps) => steps.every((step) => step.translation);

// A new shape: `shape` carried by `steps` (not consumed). With no step it is a new handle on the same shape.
export function movedShape(shape, steps) {
  if (!steps.length) return shape.clone();
  const oc = getOC();
  if (!located || !translatesOnly(steps)) return copiedShape(oc, shape, steps);
  const own = shape.wrapped.Location();
  const ownTrsf = own.Transformation();
  const base = own.IsIdentity() ? [0, 0, 0] : pureTranslation(ownTrsf);
  own.delete();
  ownTrsf.delete?.();
  if (!base) return copiedShape(oc, shape, steps);
  const offset = steps.reduce((sum, step) => sum.map((value, axis) => value + step.translation[axis]), base);
  const trsf = translationTrsf(oc, offset);
  const location = new oc.TopLoc_Location(trsf);
  try { return cast(shape.wrapped.Located(location, false)); } finally { location.delete(); trsf.delete(); }
}

// The elementary steps of a Move ({ t, r, pivot }, move-math.js): X, Y then Z rotations about the world axes through the pivot,
// then the translation; a zero part is skipped, as kernel.js always did.
const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export function moveMotion(move) {
  const steps = [];
  move.r.forEach((degrees, axis) => { if (degrees !== 0) steps.push({ degrees, point: move.pivot, axis: AXES[axis] }); });
  if (move.t.some((value) => value !== 0)) steps.push({ translation: move.t });
  return steps;
}
// The steps of a pattern instance's transform ({ rotation: { degrees, point, axis }, translation }, pattern.js).
export function patternMotion(transform) {
  const steps = [];
  const { degrees, point, axis } = transform.rotation;
  if (Math.abs(degrees) > 1e-10) steps.push({ degrees, point, axis });
  if (transform.translation.some((value) => Math.abs(value) > 1e-10)) steps.push({ translation: transform.translation });
  return steps;
}
