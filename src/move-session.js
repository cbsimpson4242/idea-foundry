// The Move/Copy command's session (move-ui.js owns the DOM, the gizmo and the editor draft): which objects move, the move type and its
// references or typed values, Create Copy and the Set Pivot axes, and the Move feature they stand for. Pure; no DOM.
//   session: { phase: 'select' | 'edit', type: 'free' | 'translate' | 'rotate' | 'point' | 'position', objectType: 'bodies' |
//              'components' | 'sketches', components, sketches, texts: { tx, ty, tz, rx, ry, rz }, angleText, axis, from, to,
//              positionMode, positionTexts: { px, py, pz }, copy, pivotAxes, field: null | 'axis' | 'from' | 'to', pivotMode,
//              pivotCustom, locked, drag, hover }
import { formatMm } from './box-params.js';
import { eulerFromMatrix, identityMove, rotationMatrix } from './move-math.js';
import { isWorldAxes, pointToPointMove, pointToPositionMove, refGeometry, rotateMove } from './move-refs.js';
import { expressionRecorder } from './expression-field.js';

// A field shows the input's expression when the move has one (parameters.js); a gizmo drag writes plain numbers.
const shown = (move, path, value) => move.expressions?.[path] ?? formatMm(value);
export const moveTexts = (move) => ({ tx: shown(move, 't.0', move.t[0]), ty: shown(move, 't.1', move.t[1]), tz: shown(move, 't.2', move.t[2]), rx: shown(move, 'r.0', move.r[0]), ry: shown(move, 'r.1', move.r[1]), rz: shown(move, 'r.2', move.r[2]) });
export const OBJECT_TYPES = ['bodies', 'faces', 'components', 'sketches'];
export const OBJECT_LABELS = { bodies: 'Bodies', faces: 'Faces', components: 'Components', sketches: 'Sketch Objects' };

export const newMoveSession = (type = 'free', objectType = 'bodies') => ({
  phase: 'select', type, objectType, components: [], sketches: [], pivotMode: false, pivotCustom: false, locked: false,
  texts: moveTexts(identityMove()), drag: null, field: type === 'rotate' ? 'axis' : type === 'point' || type === 'position' ? 'from' : null,
  angleText: '0', axis: null, from: null, to: null, positionMode: 'offset', positionTexts: { px: '0', py: '0', pz: '0' },
  copy: false, pivotAxes: null, hover: null,
});

// The session state an existing Move feature restores (re-edit from the timeline): every option as it was stored.
export function sessionFromFeature(feature, base = newMoveSession()) {
  const type = feature.moveType ?? 'free';
  return {
    ...base, type,
    objectType: feature.sketches?.length ? 'sketches' : feature.components?.length ? 'components' : 'bodies',
    components: [...(feature.components ?? [])], sketches: [...(feature.sketches ?? [])],
    texts: moveTexts(feature), angleText: shown(feature, 'angle', feature.angle ?? 0), axis: feature.axis ?? null, from: feature.from ?? null, to: feature.to ?? null,
    positionMode: feature.positionMode ?? 'offset',
    positionTexts: feature.position ? { px: shown(feature, 'position.0', feature.position[0]), py: shown(feature, 'position.1', feature.position[1]), pz: shown(feature, 'position.2', feature.position[2]) } : { px: '0', py: '0', pz: '0' },
    copy: feature.copy === true, pivotAxes: feature.pivotAxes ?? null, field: null,
  };
}

// What the session still needs before it describes a move (null when complete).
export function missingReference(session) {
  if (session.type === 'point') return !session.from ? 'Select the origin point' : !session.to ? 'Select the target point' : null;
  if (session.type === 'position') return !session.from ? 'Select the point to move' : null;
  return null;
}
// Does the type use the typed X/Y/Z distances and angles (and the gizmo)?
export const usesFreeTransform = (session) => session.type === 'free' || session.type === 'translate' || (session.type === 'rotate' && !session.axis);

// The Move feature the session stands for. `base` is { bodies, pivot }: the bodies that move and the default pivot. Typed values are
// numbers or expressions; the move keeps the expressions (expression-field.js).
export function moveFeature(session, base, id) {
  const r = expressionRecorder();
  return r.attach(moveFromTexts(session, base, id, r.num));
}
function moveFromTexts(session, base, id, num) {
  const common = {
    id, type: 'move', bodies: session.objectType === 'sketches' ? [] : [...base.bodies],
    ...(session.objectType === 'components' && session.components.length ? { components: [...session.components] } : {}),
    ...(session.objectType === 'sketches' ? { sketches: [...session.sketches] } : {}),
    ...(session.copy && session.objectType !== 'sketches' ? { copy: true } : {}),
  };
  if (session.type === 'rotate' && session.axis) {
    const angle = num('angle', session.angleText, 'deg');
    const move = Number.isFinite(angle) ? rotateMove(refGeometry(session.axis), angle) : { t: [0, 0, 0], r: [NaN, NaN, NaN], pivot: [...base.pivot] };
    return { ...common, ...move, moveType: 'rotate', axis: session.axis, angle };
  }
  if (session.type === 'point' || session.type === 'position') {
    if (missingReference(session)) return { ...common, ...identityMove(base.pivot) };
    const from = refGeometry(session.from).point;
    if (session.type === 'point') return { ...common, ...pointToPointMove(from, refGeometry(session.to).point), moveType: 'point', from: session.from, to: session.to };
    const position = ['px', 'py', 'pz'].map((key, i) => num(`position.${i}`, session.positionTexts[key]));
    const move = position.every(Number.isFinite) ? pointToPositionMove(from, position, session.positionMode) : { t: [NaN, NaN, NaN], r: [0, 0, 0], pivot: from };
    return { ...common, ...move, moveType: 'position', from: session.from, position, ...(session.positionMode === 'offset' ? {} : { positionMode: session.positionMode }) };
  }
  return {
    ...common,
    t: ['tx', 'ty', 'tz'].map((key, i) => num(`t.${i}`, session.texts[key])),
    r: ['rx', 'ry', 'rz'].map((key, i) => num(`r.${i}`, session.texts[key], 'deg')),
    pivot: [...base.pivot],
    ...(session.pivotAxes && !isWorldAxes(session.pivotAxes) ? { pivotAxes: session.pivotAxes.map((axis) => [...axis]) } : {}),
  };
}
// The text shown in the Selection chip.
export function selectionText(session, bodies) {
  const count = session.objectType === 'components' ? session.components.length : session.objectType === 'sketches' ? session.sketches.length : bodies.length;
  return count ? `${count} selected` : 'Select';
}
export const hasObjects = (session, bodies) => (session.objectType === 'components' ? session.components.length > 0 : session.objectType === 'sketches' ? session.sketches.length > 0 : bodies.length > 0);
// The prompt beside the pointer.
export function movePrompt(session) {
  if (session.phase === 'select') return session.objectType === 'components' ? 'Select components to move' : session.objectType === 'sketches' ? 'Select sketches to move' : 'Select bodies to move';
  if (session.field === 'axis') return 'Select an axis: a cylindrical face, a circular edge, a straight edge, a construction axis or an origin axis';
  if (session.field === 'from') return session.type === 'point' ? 'Select the origin point' : 'Select the point to move';
  if (session.field === 'to') return 'Select the target point';
  if (session.pivotMode) return 'Click a vertex, edge or face to snap the pivot, or drag the gizmo';
  return '';
}

// ---- Typed handles (gizmo-field.js) ----------------------------------------------------------------------------------------
// The pill and field at a gizmo handle is a view of panel fields. An arrow is one distance (X/Y/Z Distance), a plane handle its two
// in-plane distances (in X, Y, Z order), an arc one angle (X/Y/Z Angle): `{ kind: 't' | 'r', index }` per field.
export const TRANSLATE_KEYS = ['tx', 'ty', 'tz'];
export const ROTATE_KEYS = ['rx', 'ry', 'rz'];
export function handleComponents(handle) {
  const { type, axis } = handle ?? {};
  if (![0, 1, 2].includes(axis)) return [];
  if (type === 'axis') return [{ kind: 't', index: axis }];
  if (type === 'plane') return [(axis + 1) % 3, (axis + 2) % 3].sort((a, b) => a - b).map((index) => ({ kind: 't', index }));
  if (type === 'rotate') return [{ kind: 'r', index: axis }];
  return [];
}
export const componentKey = ({ kind, index }) => (kind === 'r' ? ROTATE_KEYS : TRANSLATE_KEYS)[index];
// Handles in the order Tab walks them: the arrows, then the arcs (plane handles keep their own two fields).
export const TAB_HANDLES = [['axis', 0], ['axis', 1], ['axis', 2], ['rotate', 0], ['rotate', 1], ['rotate', 2]].map(([type, axis]) => ({ type, axis }));

// Turned Set Pivot axes (an edge or a face) have no panel fields of their own: the panel's X/Y/Z values are world values. Along
// the turned axes A = [a0 a1 a2] a pose reads as the translation's components along each axis and the angles of Aᵀ R A, the
// same X-then-Y-then-Z angles taken about the turned axes; a turn about a1 by a gizmo arc changes only that angle, as a world
// arc changes only its world angle. `worldPose` is the inverse.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const conjugate = (matrix, axes, inverse) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => (inverse
  ? [0, 1, 2].reduce((sum, a) => sum + [0, 1, 2].reduce((inner, b) => inner + axes[a][i] * matrix[a][b] * axes[b][j], 0), 0)
  : dot(axes[i], [0, 1, 2].map((k) => dot(matrix[k], axes[j]))))));
export function turnedPose(t, r, axes) {
  return { t: axes.map((axis) => dot(t, axis)), r: r.every(Number.isFinite) ? eulerFromMatrix(conjugate(rotationMatrix(r), axes, false)) : [NaN, NaN, NaN] };
}
export function worldPose(t, r, axes) {
  return { t: [0, 1, 2].map((k) => axes.reduce((sum, axis, i) => sum + axis[k] * t[i], 0)), r: r.every(Number.isFinite) ? eulerFromMatrix(conjugate(rotationMatrix(r), axes, true)) : [NaN, NaN, NaN] };
}
// The panel texts a value typed into a turned field means: component `c` of the turned pose `base` (the pose when the typing
// began) becomes `value`, and the world X/Y/Z values it changes are written exactly (to 1e-9, as a drag writes plain numbers).
// Text that is not a number goes, as typed, into each panel field the component feeds, so the panel refuses it exactly as if
// it had been typed there.
export function turnedTexts(base, axes, component, value, raw) {
  const keys = component.kind === 'r' ? ROTATE_KEYS : TRANSLATE_KEYS;
  if (!Number.isFinite(value)) {
    const fed = component.kind === 'r' ? keys : keys.filter((_, k) => Math.abs(axes[component.index][k]) > 1e-12);
    return Object.fromEntries(fed.map((key) => [key, raw]));
  }
  const turned = { t: [...base.t], r: [...base.r] };
  turned[component.kind][component.index] = value;
  const world = worldPose(turned.t, turned.r, axes)[component.kind];
  return Object.fromEntries(keys.map((key, k) => [key, String(Math.round(world[k] * 1e9) / 1e9 + 0)]));
}
