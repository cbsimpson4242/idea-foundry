// Modify > Align (Fusion's Solid tab): the moving objects turn and slide so that a piece of geometry on them (From) coincides with a
// piece of geometry on a target (To). Stored as a Move feature with `align: { from, to, flip?, angle? }` (move-refs.js); its
// transform is re-made from the references on every rebuild, so an Align follows upstream edits of either body. Pure maths.
//
// Geometry is a point, a line (a straight edge, a circle's axis, an origin axis) or a plane (a flat face, an origin plane). For
// every pairing the motion is the smallest one that makes the From geometry lie on the To geometry:
//   rotation   line → line      the From direction turns onto the To direction (Flip: onto its reverse)
//              plane → plane    the From normal turns opposite the To normal, so the faces meet face to face (Flip: same way)
//              line → plane     the From direction turns into the plane (onto its projection; Flip reverses it)
//              plane → line     the From normal turns square to the line, so the plane contains it (Flip reverses the normal)
//              to or from a point: no rotation
//   Angle      a further turn of `angle` degrees about the To line or the To plane's normal (Fusion cycles 90° steps)
//   landing    the From anchor (the point; an edge's midpoint or a circle's centre; a face's centre) lands on the To anchor for
//              point, line → line and plane → plane; otherwise on the nearest place that makes the geometry coincide: its foot on
//              the To line or plane, or the move along the From normal that puts the To geometry in the From plane.
// An undefined pairing (a line perpendicular to the plane it should lie in) is refused with a message.
import { add, axisAngleMatrix, cross, dot, moveFromMatrix, norm, rotationBetween, scale, sub, unit, validateRef } from './move-refs.js';
import { multiply, transformVector } from './move-math.js';

export const MAX_ALIGN_ANGLE = 360;
const fail = (message) => { throw new Error(message); };

export function validateAlign(align) {
  if (!align || typeof align !== 'object') fail('Select the From and To geometry.');
  validateRef(align.from, null, 'From geometry');
  validateRef(align.to, null, 'To geometry');
  if (align.from.kind === 'origin' || align.from.kind === 'axis' || align.from.kind === 'origin-plane') fail('The From geometry must be on a moving object, not the origin.');
  if (align.flip !== undefined && typeof align.flip !== 'boolean') fail('Flip must be on or off.');
  if (align.angle !== undefined && (!Number.isFinite(align.angle) || Math.abs(align.angle) > MAX_ALIGN_ANGLE)) fail(`The angle must be a number of at most ${MAX_ALIGN_ANGLE}°.`);
}
// Is Flip or Angle meaningful for this pairing (the panel greys them out otherwise)?
export const alignOptions = (fromKind, toKind) => ({
  flip: fromKind !== 'point' && toKind !== 'point',
  angle: toKind !== 'point' && !(fromKind === 'point'),
});

// The rigid motion for From → To: { t, r, pivot } with the pivot at the From anchor.
export function alignMove(from, to, { flip = false, angle = 0 } = {}) {
  const sign = flip ? -1 : 1;
  const anchor = from.kind === 'point' ? from.point : from.kind === 'line' ? from.point : from.origin;
  let base;
  if (from.kind === 'line' && to.kind === 'line') base = rotationBetween(from.dir, scale(to.dir, sign));
  else if (from.kind === 'plane' && to.kind === 'plane') base = rotationBetween(from.normal, scale(to.normal, -sign));
  else if (from.kind === 'line' && to.kind === 'plane') {
    const inPlane = sub(from.dir, scale(to.normal, dot(from.dir, to.normal)));
    if (norm(inPlane) < 1e-9) fail('The From line is perpendicular to the To plane, so it cannot be turned into it: pick another pair.');
    base = rotationBetween(from.dir, scale(unit(inPlane), sign));
  } else if (from.kind === 'plane' && to.kind === 'line') {
    const square = sub(from.normal, scale(to.dir, dot(from.normal, to.dir)));
    if (norm(square) < 1e-9) fail('The From plane is perpendicular to the To line, so it cannot contain it: pick another pair.');
    base = rotationBetween(from.normal, scale(unit(square), sign));
  } else base = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const spin = angle && (to.kind === 'line' || to.kind === 'plane') && from.kind !== 'point' ? axisAngleMatrix(to.kind === 'line' ? to.dir : to.normal, angle) : null;
  const matrix = spin ? multiply(spin, base) : base;
  // Where the anchor lands (the motion turns about the anchor, so only its landing is needed).
  let landing;
  if (to.kind === 'point') {
    if (from.kind === 'point') landing = to.point;
    else if (from.kind === 'line') {
      const dir = transformVector(matrix, from.dir);
      const foot = add(anchor, dir, dot(sub(to.point, anchor), dir));
      landing = add(anchor, sub(to.point, foot));
    } else {
      const normal = transformVector(matrix, from.normal);
      landing = add(anchor, normal, dot(sub(to.point, anchor), normal));
    }
  } else if (to.kind === 'line') {
    if (from.kind === 'plane') {
      const normal = transformVector(matrix, from.normal);
      landing = add(anchor, normal, dot(sub(to.point, anchor), normal));
    } else if (from.kind === 'line') landing = to.point;
    else landing = add(to.point, to.dir, dot(sub(anchor, to.point), to.dir));
  } else if (from.kind === 'plane') landing = to.origin;
  else landing = sub(anchor, scale(to.normal, dot(sub(anchor, to.origin), to.normal)));
  return moveFromMatrix(matrix, anchor, landing);
}

// The four in-plane orientations Fusion's Angle button cycles through.
export const nextAlignAngle = (angle = 0) => ((Math.round(angle / 90) + 1) % 4) * 90;
export { cross };
