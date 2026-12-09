import { boxBounds, describeBox, formatMm, rectCorners } from './box-params.js';
import { frameOf, isAxisPlane, isValidPlane, normalKey, planeFromNormal, planeParts, planePoint } from './frames.js';
import { COIL_ROTATIONS, COIL_ROTATION_LABELS, COIL_SECTIONS, COIL_SECTION_LABELS, COIL_TYPES, COIL_TYPE_LABELS, SECTION_POSITIONS, SECTION_POSITION_LABELS, coilSection, coilSpan, coilStores, defaultCoil, describeCoil, normalizeCoil, validateCoil } from './coil.js';

// The primitive contract. A primitive is a plain descriptor; the editor, history, face
// picking, Join/Cut, worker and Create menu are shared. Adding a primitive means adding a
// descriptor here, a builder in `kernel.js` (`BUILDERS`) and a ribbon/menu entry.
//
//   label        Menu / panel name.
//   fields       Editable parameters in panel order. `slot` is the on-screen dimension
//                field (`length`, `width` or `height`) the parameter is shown in.
//   sketch       How the footprint is drawn on the support plane before extruding:
//                  initialSize / sizeFrom(anchor, point) / valid(size) / fields(size)
//                  typed (parameter names typed while sizing) / outline(sketch) / prompts /
//                  centre(feature) -> [u, v], the footprint centre the Move gizmo drags and
//                  that snaps onto a support face centre (distinct from the anchor click).
//   validate     Throws when the parameters cannot describe a solid.
//   bounds       Axis-aligned world bounds (feature must carry its resolved `plane`).
//   faces        Flat faces the finished solid can expose: `{ normal, plane }` with the
//                outward normal key (`+z`...) and the face's own support plane.
//   describe     Timeline text.
// Optional (Sphere, Torus, Coil):
//   extra(size, height)  The parameters a new feature starts with besides the footprint (default `{ height }`).
//   hasHeight(feature)   Whether the feature has a height handle (default true).
//   options      Panel-only parameters after the dimension fields: { key, label, kind: 'select' | 'number', values, labels, unit,
//                show(feature) }. Numbers are typed like the fields; selects are chosen from `values`.
//   normalize    The canonical stored form (drops values the chosen options do not use).
//   handles      What each on-canvas rim handle drags: [{ key, radius(feature) -> its distance from the centre (mm),
//                value(feature, radius) -> the parameter that puts it there, label }].
// A field may carry `show(feature)` when only some option values use it.
const finite = (value) => Number.isFinite(value);
const CIRCLE_SEGMENTS = 64;
const circlePoints = (u, v, radius) => Array.from({ length: CIRCLE_SEGMENTS }, (_, index) => {
  const angle = index / CIRCLE_SEGMENTS * Math.PI * 2;
  return [u + Math.cos(angle) * radius, v + Math.sin(angle) * radius];
});

// Faces of a feature on a free plane are keyed locally (`+r` / `-r` along the sketch's
// right axis, `+u` / `-u` along its up axis, `+n` / `-n` along the extrusion normal).
const signedKey = (sign, name) => `${sign > 0 ? '+' : '-'}${name}`;
const boxFaces = (box) => {
  if (isAxisPlane(box.plane)) {
    const { min, max } = boxBounds(box);
    return ['x', 'y', 'z'].flatMap((axis, index) => [1, -1].map((sign) => (
      { normal: normalKey(axis, sign), plane: { axis, sign, offset: sign > 0 ? max[index] : min[index] } })));
  }
  const { right, up, normal } = frameOf(box.plane);
  const [u0, u1] = [box.u, box.u + box.length].sort((a, b) => a - b);
  const [v0, v1] = [box.v, box.v + box.width].sort((a, b) => a - b);
  const [h0, h1] = [0, box.height].sort((a, b) => a - b);
  const mid = [(u0 + u1) / 2, (v0 + v1) / 2, (h0 + h1) / 2];
  const at = (u, v, h) => planePoint(box.plane, u, v, h);
  const face = (name, sign, direction, point) => ({ normal: signedKey(sign, name), plane: planeFromNormal(direction.map((c) => c * sign), point) });
  return [
    face('r', 1, right, at(u1, mid[1], mid[2])), face('r', -1, right, at(u0, mid[1], mid[2])),
    face('u', 1, up, at(mid[0], v1, mid[2])), face('u', -1, up, at(mid[0], v0, mid[2])),
    face('n', 1, normal, at(mid[0], mid[1], h1)), face('n', -1, normal, at(mid[0], mid[1], h0)),
  ];
};

// Bounds of the cylinder's own sketch-aligned bounding box (a superset when the plane is tilted).
const cylinderBounds = (cylinder) => {
  const radius = Math.abs(cylinder.diameter) / 2;
  const corners = [-radius, radius].flatMap((du) => [-radius, radius].flatMap((dv) => [0, cylinder.height].map((height) => planePoint(cylinder.plane, cylinder.u + du, cylinder.v + dv, height))));
  return { min: [0, 1, 2].map((axis) => Math.min(...corners.map((corner) => corner[axis]))), max: [0, 1, 2].map((axis) => Math.max(...corners.map((corner) => corner[axis]))) };
};

// Only the two end caps are flat; the curved wall is never a placement plane.
function cylinderFaces(cylinder) {
  if (!isAxisPlane(cylinder.plane)) {
    const { normal } = frameOf(cylinder.plane);
    const direction = Math.sign(cylinder.height);
    const cap = (sign, height) => ({ normal: signedKey(sign * direction, 'n'), plane: planeFromNormal(normal.map((c) => c * sign * direction), planePoint(cylinder.plane, cylinder.u, cylinder.v, height)) });
    return [cap(-1, 0), cap(1, cylinder.height)];
  }
  const { axis, sign, offset } = planeParts(cylinder.plane);
  const direction = sign * Math.sign(cylinder.height);
  return [
    { normal: normalKey(axis, -direction), plane: { axis, sign: -direction, offset } },
    { normal: normalKey(axis, direction), plane: { axis, sign: direction, offset: offset + sign * cylinder.height } },
  ];
}

const placementValid = (feature) => !Object.hasOwn(feature, 'plane') || isValidPlane(feature.plane);

// Bounds of a solid of revolution about the plane normal through (u, v): radial reach `radius` in the plane, [low, high] along the normal.
const revolvedBounds = (feature, radius, low, high) => {
  const corners = [-radius, radius].flatMap((du) => [-radius, radius].flatMap((dv) => [low, high].map((h) => planePoint(feature.plane, feature.u + du, feature.v + dv, h))));
  return { min: [0, 1, 2].map((axis) => Math.min(...corners.map((corner) => corner[axis]))), max: [0, 1, 2].map((axis) => Math.max(...corners.map((corner) => corner[axis]))) };
};
const centreSketch = (prompts) => ({
  initialSize: [0],
  sizeFrom: (anchor, point) => [Math.hypot(point[0] - anchor[0], point[1] - anchor[1]) * 2],
  valid: (size) => finite(size[0]) && size[0] > 0,
  fields: (size) => ({ diameter: size[0] }),
  typed: ['diameter'],
  centre: (feature) => [feature.u, feature.v],
  outline: ({ u, v, diameter }) => circlePoints(u, v, Math.abs(diameter) / 2),
  prompts,
});
// Torus (Fusion's Position): Inside keeps the tube within the inner-diameter circle, On Center centres it on the circle, Outside
// keeps it outside. Returns the radius of the tube's centre circle.
export const TORUS_POSITIONS = ['inside', 'center', 'outside'];
export const TORUS_POSITION_LABELS = { inside: 'Inside', center: 'On Center', outside: 'Outside' };
export const torusMajorRadius = (torus) => torus.diameter / 2 + (torus.position === 'inside' ? -1 : torus.position === 'outside' ? 1 : 0) * torus.tube / 2;
const coilReach = (coil) => {
  const { height } = coilSpan(coil);
  const section = coilSection(coil);
  const pitch = Math.abs(coilSpan(coil).pitch);
  const flare = coil.coilType === 'spiral' ? pitch * coilSpan(coil).revolutions : Math.max(0, Math.abs(height) * Math.tan((coil.angle ?? 0) * Math.PI / 180));
  return { radius: section.outer + flare, low: Math.min(0, height) - section.axial / 2, high: Math.max(0, height) + section.axial / 2 };
};

export const PRIMITIVES = {
  box: {
    type: 'box',
    label: 'Box',
    fields: [
      { key: 'length', label: 'Length', slot: 'length' },
      { key: 'width', label: 'Width', slot: 'width' },
      { key: 'height', label: 'Height', slot: 'height' },
    ],
    sketch: {
      initialSize: [0, 0],
      sizeFrom: (anchor, point) => [point[0] - anchor[0], point[1] - anchor[1]],
      valid: (size) => size.every((value) => finite(value) && value !== 0),
      fields: (size) => ({ length: size[0], width: size[1] }),
      typed: ['length', 'width'],
      centre: (box) => [box.u + box.length / 2, box.v + box.width / 2],
      outline: (sketch) => rectCorners(sketch),
      prompts: { corner: 'Specify first corner point', size: 'Specify size of rectangle' },
    },
    validate(box) {
      const valid = box && typeof box === 'object' && placementValid(box) && finite(box.u) && finite(box.v) &&
        ['length', 'width', 'height'].every((key) => finite(box[key]) && box[key] !== 0);
      if (!valid) throw new Error('Box requires a placement plane and three non-zero finite dimensions.');
    },
    bounds: boxBounds,
    faces: boxFaces,
    describe: describeBox,
  },
  cylinder: {
    type: 'cylinder',
    label: 'Cylinder',
    fields: [
      { key: 'diameter', label: 'Diameter', slot: 'length' },
      { key: 'height', label: 'Height', slot: 'height' },
    ],
    sketch: {
      initialSize: [0],
      sizeFrom: (anchor, point) => [Math.hypot(point[0] - anchor[0], point[1] - anchor[1]) * 2],
      valid: (size) => finite(size[0]) && size[0] > 0,
      fields: (size) => ({ diameter: size[0] }),
      typed: ['diameter'],
      centre: (cylinder) => [cylinder.u, cylinder.v],
      outline: ({ u, v, diameter }) => circlePoints(u, v, Math.abs(diameter) / 2),
      prompts: { corner: 'Specify center point', size: 'Specify diameter' },
    },
    validate(cylinder) {
      const valid = cylinder && typeof cylinder === 'object' && placementValid(cylinder) && finite(cylinder.u) &&
        finite(cylinder.v) && finite(cylinder.diameter) && cylinder.diameter > 0 && finite(cylinder.height) && cylinder.height !== 0;
      if (!valid) throw new Error('Cylinder requires a placement plane, a positive diameter and a non-zero height.');
    },
    bounds: cylinderBounds,
    faces: cylinderFaces,
    describe: (cylinder) => `Cylinder · Ø${formatMm(cylinder.diameter)} × ${formatMm(cylinder.height)} mm`,
  },
  // A sphere centred on its placement plane at the picked point.
  sphere: {
    type: 'sphere',
    label: 'Sphere',
    fields: [{ key: 'diameter', label: 'Diameter', slot: 'length' }],
    sketch: centreSketch({ corner: 'Specify center point', size: 'Specify diameter' }),
    extra: () => ({}),
    hasHeight: () => false,
    handles: [{ key: 'diameter', radius: (sphere) => sphere.diameter / 2, value: (sphere, rho) => 2 * rho, label: 'Diameter' }],
    validate(sphere) {
      const valid = sphere && typeof sphere === 'object' && placementValid(sphere) && finite(sphere.u) && finite(sphere.v) && finite(sphere.diameter) && sphere.diameter > 0;
      if (!valid) throw new Error('Sphere requires a placement plane, a centre point and a positive diameter.');
    },
    bounds: (sphere) => revolvedBounds(sphere, sphere.diameter / 2, -sphere.diameter / 2, sphere.diameter / 2),
    faces: () => [],
    describe: (sphere) => `Sphere · Ø${formatMm(sphere.diameter)} mm`,
  },
  // A torus lying in its placement plane, centred at the picked point (its axis along the plane normal).
  torus: {
    type: 'torus',
    label: 'Torus',
    fields: [
      { key: 'diameter', label: 'Inner Diameter', slot: 'length' },
      { key: 'tube', label: 'Torus Diameter', slot: 'width' },
    ],
    sketch: centreSketch({ corner: 'Specify center point', size: 'Specify inner diameter' }),
    extra: (size) => ({ tube: Math.max(0.1, Math.round(size[0] / 5 * 10) / 10), position: 'inside' }),
    hasHeight: () => false,
    options: [{ key: 'position', label: 'Position', kind: 'select', values: TORUS_POSITIONS, labels: TORUS_POSITION_LABELS }],
    // The torus-diameter handle sits on the tube's free edge: inside it for Inside, outside it otherwise.
    handles: [
      { key: 'diameter', radius: (torus) => torus.diameter / 2, value: (torus, rho) => 2 * rho, label: 'Inner Diameter' },
      { key: 'tube', radius: (torus) => (torus.position === 'inside' ? torus.diameter / 2 - torus.tube : torus.position === 'center' ? torus.diameter / 2 + torus.tube / 2 : torus.diameter / 2 + torus.tube),
        value: (torus, rho) => (torus.position === 'inside' ? torus.diameter / 2 - rho : torus.position === 'center' ? 2 * (rho - torus.diameter / 2) : rho - torus.diameter / 2), label: 'Torus Diameter' },
    ],
    validate(torus) {
      const valid = torus && typeof torus === 'object' && placementValid(torus) && finite(torus.u) && finite(torus.v) &&
        finite(torus.diameter) && torus.diameter > 0 && finite(torus.tube) && torus.tube > 0;
      if (!valid) throw new Error('Torus requires a placement plane, a centre point and positive inner and torus diameters.');
      if (!TORUS_POSITIONS.includes(torus.position)) throw new Error('Choose the torus position: Inside, On Center or Outside.');
      if (!(torusMajorRadius(torus) > torus.tube / 2 * (1 + 1e-9))) throw new Error('The torus tube would reach its own axis: make the inner diameter larger than the torus diameter (twice it for Inside).');
    },
    bounds: (torus) => revolvedBounds(torus, torusMajorRadius(torus) + torus.tube / 2, -torus.tube / 2, torus.tube / 2),
    faces: () => [],
    describe: (torus) => `Torus · Ø${formatMm(torus.diameter)} · tube Ø${formatMm(torus.tube)} · ${TORUS_POSITION_LABELS[torus.position] ?? ''} mm`,
  },
  // A section swept along a helix or flat spiral about the plane normal through the picked centre (see coil.js).
  coil: {
    type: 'coil',
    label: 'Coil',
    fields: [
      { key: 'diameter', label: 'Diameter', slot: 'length' },
      { key: 'height', label: 'Height', slot: 'height', show: (coil) => coilStores(coil.coilType).height },
    ],
    sketch: centreSketch({ corner: 'Specify center point', size: 'Specify diameter' }),
    extra: (size) => defaultCoil(size[0]),
    hasHeight: (coil) => coilStores(coil.coilType).height,
    options: [
      { key: 'coilType', label: 'Type', kind: 'select', values: COIL_TYPES, labels: COIL_TYPE_LABELS },
      { key: 'revolutions', label: 'Revolutions', kind: 'number', unit: '', show: (coil) => coilStores(coil.coilType).revolutions },
      { key: 'pitch', label: 'Pitch', kind: 'number', unit: 'mm', show: (coil) => coilStores(coil.coilType).pitch },
      { key: 'angle', label: 'Angle', kind: 'number', unit: 'deg', show: (coil) => coil.coilType !== 'spiral' },
      { key: 'rotation', label: 'Rotation', kind: 'select', values: COIL_ROTATIONS, labels: COIL_ROTATION_LABELS },
      { key: 'section', label: 'Section', kind: 'select', values: COIL_SECTIONS, labels: COIL_SECTION_LABELS },
      { key: 'sectionPosition', label: 'Section Position', kind: 'select', values: SECTION_POSITIONS, labels: SECTION_POSITION_LABELS },
      { key: 'sectionSize', label: 'Section Size', kind: 'number', unit: 'mm' },
    ],
    normalize: normalizeCoil,
    handles: [{ key: 'diameter', radius: (coil) => coil.diameter / 2, value: (coil, rho) => 2 * rho, label: 'Diameter' }],
    validate(coil) {
      if (!placementValid(coil)) throw new Error('Coil requires a placement plane.');
      validateCoil(coil);
    },
    bounds: (coil) => { const { radius, low, high } = coilReach(coil); return revolvedBounds(coil, radius, low, high); },
    faces: () => [],
    describe: describeCoil,
  },
};
export const PRIMITIVE_TYPES = Object.keys(PRIMITIVES);

// Parameter keys that belong to a primitive (everything except placement/operation/id).
export const parameterKeys = (type) => ['u', 'v', ...PRIMITIVES[type].fields.map(({ key }) => key), ...(PRIMITIVES[type].options ?? []).map(({ key }) => key)];
// The canonical stored form of a primitive (identity for Box, Cylinder, Sphere and Torus).
export const normalizePrimitive = (feature) => (PRIMITIVES[feature?.type]?.normalize ? PRIMITIVES[feature.type].normalize(feature) : feature);
// Does this primitive draw a height arrow?
export const primitiveHasHeight = (feature) => (PRIMITIVES[feature.type].hasHeight ? PRIMITIVES[feature.type].hasHeight(feature) : true);
