// Create > Coil (Fusion's Solid tab): the pure recipe maths. A coil is a primitive (see primitives.js): a centre on a placement plane,
// a base diameter, and a section swept along a helix (or a flat spiral) about the plane normal. The exact OCCT solid is built by
// create-kernel.js; this module has no DOM and no kernel.
//
//   { type: 'coil', placement, u, v, diameter, coilType, revolutions?, height?, pitch?, angle?, rotation, section, sectionPosition,
//     sectionSize, operation }
//
//   coilType         'revolutions-height' | 'revolutions-pitch' | 'height-pitch' | 'spiral'. Only the two values the type names are
//                    stored (revolutions + height, revolutions + pitch, height + pitch, revolutions + pitch); the third is derived.
//   height           signed: negative runs the coil below the plane, as a Cylinder's height does
//   pitch            axial distance per turn (radial per turn for Spiral); signed only for Revolution and Pitch, where the sign
//                    says which side of the plane the coil runs; positive otherwise
//   angle            taper in degrees (absent = 0): positive widens the coil along its length, negative narrows it. Not for Spiral.
//   rotation         'clockwise' (right-handed about the direction the coil advances, seen looking along it) | 'counterclockwise'
//   section          'circular' | 'square' | 'triangular-external' | 'triangular-internal'
//   sectionPosition  'inside' (the section's outer edge on the base diameter) | 'center' | 'outside' (its inner edge on it)
//   sectionSize      circle diameter, square side or triangle side
//
// The section lies in the plane through the coil axis (the way a thread profile does) and keeps that relation along the path, so the
// solid's volume is exactly (Pappus for a screw motion) n · 2π · x̄ · A for an untapered helix, x̄ the section centroid's radius.
export const COIL_TYPES = ['revolutions-height', 'revolutions-pitch', 'height-pitch', 'spiral'];
export const COIL_TYPE_LABELS = { 'revolutions-height': 'Revolution and Height', 'revolutions-pitch': 'Revolution and Pitch', 'height-pitch': 'Height and Pitch', spiral: 'Spiral' };
export const COIL_ROTATIONS = ['clockwise', 'counterclockwise'];
export const COIL_ROTATION_LABELS = { clockwise: 'Clockwise', counterclockwise: 'Counterclockwise' };
export const COIL_SECTIONS = ['circular', 'square', 'triangular-external', 'triangular-internal'];
export const COIL_SECTION_LABELS = { circular: 'Circular', square: 'Square', 'triangular-external': 'Triangular (External)', 'triangular-internal': 'Triangular (Internal)' };
export const SECTION_POSITIONS = ['inside', 'center', 'outside'];
export const SECTION_POSITION_LABELS = { inside: 'Inside', center: 'On Center', outside: 'Outside' };
export const MAX_COIL_REVOLUTIONS = 100;
export const MAX_COIL_ANGLE = 60;

const finite = (value) => Number.isFinite(value);
const fail = (message) => { throw new Error(message); };
const SQRT3 = Math.sqrt(3);

// Which of revolutions, height and pitch a type stores.
export const coilStores = (coilType) => ({
  revolutions: coilType !== 'height-pitch',
  height: coilType === 'revolutions-height' || coilType === 'height-pitch',
  pitch: coilType !== 'revolutions-height',
});

// { revolutions, pitch (signed axial, or radial for Spiral), height (signed, 0 for Spiral) } from whichever two a type stores.
export function coilSpan(coil) {
  const type = coil.coilType;
  if (type === 'revolutions-height') return { revolutions: coil.revolutions, height: coil.height, pitch: coil.height / coil.revolutions };
  if (type === 'revolutions-pitch') return { revolutions: coil.revolutions, pitch: coil.pitch, height: coil.revolutions * coil.pitch };
  if (type === 'height-pitch') return { revolutions: Math.abs(coil.height) / coil.pitch, pitch: Math.sign(coil.height) * coil.pitch, height: coil.height };
  return { revolutions: coil.revolutions, pitch: coil.pitch, height: 0 };
}

// The canonical stored form: only the values the type names, no zero angle.
export function normalizeCoil(coil) {
  const next = { ...coil };
  const stores = coilStores(next.coilType);
  for (const key of ['revolutions', 'height', 'pitch']) if (!stores[key]) delete next[key];
  if (next.angle === 0 || next.coilType === 'spiral') delete next.angle;
  return next;
}

// The section outline in the axial half-plane, as [radius, axial] points (a circle is { centre, radius }), with its radial and axial
// extents and its centroid radius. `base` is the base radius the section position refers to.
export function coilSection(coil, base = coil.diameter / 2) {
  const s = coil.sectionSize;
  const kind = coil.section;
  // Radial extent [inner, outer] relative to the section's own reference, before positioning.
  const width = kind === 'circular' || kind === 'square' ? s : s * SQRT3 / 2;
  const inner = coil.sectionPosition === 'inside' ? base - width : coil.sectionPosition === 'outside' ? base : base - width / 2;
  const outer = inner + width;
  const result = { inner, outer, width, axial: s };
  if (kind === 'circular') return { ...result, kind, circle: { centre: [inner + s / 2, 0], radius: s / 2 }, centroid: inner + s / 2, area: Math.PI * s * s / 4 };
  if (kind === 'square') return { ...result, kind, points: [[inner, -s / 2], [outer, -s / 2], [outer, s / 2], [inner, s / 2]], centroid: inner + s / 2, area: s * s };
  // External: the base lies along the axis on the inside and the apex points outward; Internal: the other way round.
  const external = kind === 'triangular-external';
  const points = external ? [[inner, -s / 2], [outer, 0], [inner, s / 2]] : [[outer, -s / 2], [outer, s / 2], [inner, 0]];
  return { ...result, kind, points, centroid: external ? inner + width / 3 : outer - width / 3, area: s * s * SQRT3 / 4 };
}

// Volume of the untapered coil (exact for a screw motion of a section in the axial plane); the Spiral's as the section's centroid
// travels outward. Used by tests and Inspect cross-checks.
export function coilVolume(coil) {
  const { revolutions, pitch } = coilSpan(coil);
  const section = coilSection(coil);
  if (coil.coilType === 'spiral') return section.area * 2 * Math.PI * revolutions * (section.centroid + Math.abs(pitch) * revolutions / 2);
  if (coil.angle) return NaN;
  return section.area * 2 * Math.PI * section.centroid * revolutions;
}

export function validateCoil(coil) {
  if (!coil || typeof coil !== 'object') fail('Unknown coil.');
  if (!finite(coil.u) || !finite(coil.v)) fail('Coil requires a centre point on its placement plane.');
  if (!finite(coil.diameter) || !(coil.diameter > 0)) fail('The coil diameter must be positive.');
  if (!COIL_TYPES.includes(coil.coilType)) fail('Unknown coil type.');
  const stores = coilStores(coil.coilType);
  if (stores.revolutions && !(finite(coil.revolutions) && coil.revolutions > 0)) fail('The number of revolutions must be positive.');
  if (stores.height && !(finite(coil.height) && coil.height !== 0)) fail('The coil height must be a non-zero number.');
  if (stores.pitch) {
    if (!finite(coil.pitch) || coil.pitch === 0) fail('The coil pitch must be a non-zero number.');
    if (coil.coilType !== 'revolutions-pitch' && coil.pitch < 0) fail('The coil pitch must be positive.');
  }
  if (!COIL_ROTATIONS.includes(coil.rotation)) fail('Choose Clockwise or Counterclockwise.');
  if (!COIL_SECTIONS.includes(coil.section)) fail('Unknown coil section.');
  if (!SECTION_POSITIONS.includes(coil.sectionPosition)) fail('Unknown section position.');
  if (!finite(coil.sectionSize) || !(coil.sectionSize > 0)) fail('The section size must be positive.');
  if (coil.angle !== undefined) {
    if (coil.coilType === 'spiral') fail('A spiral coil has no taper angle.');
    if (!finite(coil.angle) || Math.abs(coil.angle) > MAX_COIL_ANGLE) fail(`The coil angle must be between −${MAX_COIL_ANGLE}° and ${MAX_COIL_ANGLE}°.`);
  }
  const { revolutions, pitch, height } = coilSpan(coil);
  if (!(revolutions > 0) || !finite(revolutions)) fail('The coil needs a positive number of revolutions.');
  if (revolutions > MAX_COIL_REVOLUTIONS) fail(`A coil is limited to ${MAX_COIL_REVOLUTIONS} revolutions.`);
  if (revolutions < 0.05) fail('A coil needs at least 0.05 revolutions.');
  const section = coilSection(coil);
  // Adjacent turns may not touch or overlap: the pitch must exceed the section along the axis (radially for a spiral).
  const spacing = coil.coilType === 'spiral' ? section.width : section.axial;
  if (revolutions > 1 - 1e-9 && Math.abs(pitch) <= spacing * (1 + 1e-9)) fail(`The pitch (${round(Math.abs(pitch))} mm) must be larger than the section (${round(spacing)} mm), or the turns would intersect.`);
  if (!(section.inner > 1e-6 * coil.diameter)) fail('The section reaches the coil axis: increase the diameter, reduce the section size or choose another section position.');
  if (coil.angle) {
    const end = section.inner + Math.abs(height) * Math.tan(coil.angle * Math.PI / 180);
    if (!(end > 1e-6 * coil.diameter)) fail('The taper narrows the coil onto its axis before its end: reduce the angle or the height.');
  }
}
const round = (value) => Math.round(value * 1000) / 1000;

const format = (value) => String(Math.round(value * 1000) / 1000);
export function describeCoil(coil) {
  const { revolutions, height, pitch } = coilSpan(coil);
  const parts = [`Coil · Ø${format(coil.diameter)}`];
  if (coil.coilType === 'spiral') parts.push(`spiral ${format(revolutions)} rev × ${format(pitch)} mm`);
  else parts.push(`${format(revolutions)} rev`, `${format(height)} mm`, `pitch ${format(Math.abs(pitch))}`);
  parts.push(`${COIL_SECTION_LABELS[coil.section]} ${format(coil.sectionSize)}`);
  if (coil.angle) parts.push(`${format(coil.angle)}°`);
  return parts.join(' · ');
}

// Default options for a coil drawn with diameter `diameter`.
export function defaultCoil(diameter) {
  const size = Math.max(0.1, Math.round(Math.min(diameter / 8, 4) * 10) / 10);
  return { coilType: 'revolutions-height', revolutions: 5, height: Math.max(5, size * 2) * 5, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: size };
}
