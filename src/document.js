import { describeInstanceFeature, instanceFeatureName, isInstanceFeature, validateInstanceFeature } from './instance.js';
import { isShell, validateShell, shellEqual, describeShell } from './shell.js';
import { isThread, validateThread, threadEqual, describeThread } from './thread.js';
import { isSplit, validateSplit, splitEqual, describeSplit, resolveSplit } from './split.js';
import { describeFaceOp, faceOpEqual, faceOpLabel, isFaceOp, resolveFaceOp, validateFaceOp } from './face-ops.js';
import {isAssetFeature,validateAssetFeature,assetFeatureEqual,describeAssetFeature} from './asset-features.js';
import { isPattern, validatePattern, patternEqual, describePattern } from './pattern.js';
import { PRIMITIVES, PRIMITIVE_TYPES, parameterKeys } from './primitives.js';
import { formatMm } from './box-params.js';
import { moveEqual, validateMove } from './move-math.js';
import { moveExtrasEqual, movedSketch, sketchMoveProblem, validateMoveExtras } from './move-refs.js';
import { validateAlign } from './align.js';
import { faceEditEqual, isFaceEdit, validateFaceEdit } from './face-edit.js';
import { extrudeEqual, isExtrude, isMixedExtrude, validateExtrude } from './extrude.js';
import { describeRound, isRound, roundEqual, validateRound } from './round.js';
import { combineEqual, describeCombine, isCombine, validateCombine } from './combine.js';
import { NAMED_PLANES, canonicalPlane, frameOf, isValidPlane, liftPlane, planeFromNormal, planePoint, samePlane, toPlaneCoordinates } from './frames.js';
import { isSketch } from './sketch-model.js';
import { validateSketch } from './sketch-solver.js';
import { isProfileExtrude, profileExtrudeEqual, validateProfileExtrude } from './sketch-extrude.js';
import { constructionEqual, describeConstruction, isPlane, resolveConstruction, resolvePoint, resolveSupport, validateConstruction } from './construction.js';
import { describeExtrudeOptions, resolveExtrudeObjects } from './extrude-options.js';
import { describeForm, formEqual, isForm, resolveFormObjects, validateForm } from './form-features.js';
import { describePipe, isPipe, pipeEqual, validatePipe } from './pipe.js';
import { describeRib, isRibOrWeb, ribEqual, validateRib } from './rib.js';
import { boundaryFillEqual, describeBoundaryFill, isBoundaryFill, resolveBoundaryFill, validateBoundaryFill } from './boundary-fill.js';
import { describeHole, holeEqual, isHole, validateHole } from './hole.js';
import { describeMirror, isMirror, mirrorEqual, resolveMirrorPlane, validateMirror } from './mirror.js';
import { axisPointEqual, describeAxisPoint, isAxis, isAxisOrPoint, isConstructionPoint, resolveAxisPoint, validateAxisPoint } from './construction-axes.js';
import { applyMotionLink, assemblyFeatureEqual, assemblyFeatureName, describeAssemblyFeature, isAssemblyFeature, isMotionLink, validateAssemblyFeature } from './joint-math.js';
import { isDisplayFeature, displayFeatureEqual, describeDisplayFeature, resolveDisplayFeature, validateDisplayFeature, displayFeatureName } from './display-features.js';
import { setFeatureNamer, validateFeatureExpressions } from './parameters.js';
import { checkFaceName } from './face-names.js';

// The document is an ordered list of features. Each feature is one primitive:
//   { id, type, operation, placement, u, v, ...parameters }
// `placement` says where the sketch sits, symbolically, so it survives edits:
//   { origin: 'XY' }                          an origin plane
//   { face: { feature: id, normal: '+z' } }   a flat face of an earlier feature
//   { frame: { axis, sign, offset } }         any other flat face, as a fixed plane
// A face placement may also carry `name` ({ body, faces, ... }, face-names.js): the picked face's persistent name. The kernel finds
// the face by it and, when an earlier step has moved the face, brings the placement up to date (a `frame` of the face's plane now).
// `resolveFeatures` turns that into the concrete `plane` the kernel builds on, so editing
// an earlier feature carries later features that sit on its faces along with it.
// An optional `lift` (absent = 0) raises the feature along its support plane's normal; the
// resolved plane already includes it, so the kernel and later placements see the lifted feature.
//
// A Move is another kind of feature: `{ id, type: 'move', bodies, t, r, pivot }`. It
// carries the named bodies (by id) as one rigid group; it has no placement or operation.
// A face edit, `{ id, type: 'face', body, plane, pivot, distance, tilt }`, pushes and tilts one
// flat face of one body (see face-edit.js). An extrude, `{ id, type: 'extrude', body, plane, pivot,
// distance, operation }`, pushes one flat face of one body out or in as a prism (see extrude.js).
// A round, `{ id, type: 'round', body, edges, kind, size }`, fillets or chamfers edges of one body
// (see round.js). None of these builds a new shape from a sketch.
// A sketch, `{ id, type: 'sketch', placement, points, entities, constraints, next }`, is planar
// geometry on a placement plane (see sketch-model.js); it builds no body by itself. A profile
// extrude, `{ id, type: 'profile-extrude', sketch, profiles, operation, distance }`, turns closed
// profiles of an earlier sketch into solids (see sketch-extrude.js). `resolveFeatures` gives a sketch
// its concrete `plane`, resolved against the features before it, and a profile extrude the resolved
// sketch it uses as `source`, so each is rebuilt from exactly the history it sits in.
// A construction plane, `{ id, type: 'plane', method, ...references }`, is reference geometry: it
// resolves to a concrete `plane` (see construction.js), can be a placement (`{ construction: id }`)
// or the reference of a later plane, and never becomes a body.
// A combine, `{ id, type: 'combine', target, tools, operation, keep }`, merges existing bodies by id
// (see combine.js); it is an edit too, with no placement.
// Revolve, Sweep and Loft, `{ id, type: 'revolve' | 'sweep' | 'loft', ... }`, build solids from sketch profiles or planar faces
// (see form-features.js); like a profile extrude they are not edits and have no placement.
// Pipe, Hole and Mirror, `{ id, type: 'pipe' | 'hole' | 'mirror', ... }` (see pipe.js, hole.js, mirror.js), are Create features with
// their own references (a path, a face or sketch points, a mirror plane); like Revolve they have no placement. Sphere, Torus and Coil
// are primitives (primitives.js).
// Extrude features also carry optional Fusion Extrude options (start, direction, extent, taper, side 2) whose plane references
// `resolveFeatures` resolves to concrete planes (see extrude-options.js).
export const OPERATIONS = ['new', 'join', 'cut', 'intersect'];
export const OPERATION_LABELS = { new: 'New Body', join: 'Join', cut: 'Cut', intersect: 'Intersect', 'new-component': 'New Component' };

const missingFace = () => new Error('The face this feature sits on no longer exists.');

export function resolvePlacement(placement, resolved = [], ids = null) {
  if (typeof placement === 'string') placement = { origin: placement };
  if (placement && typeof placement === 'object') {
    if (placement.origin !== undefined) {
      if (!Object.hasOwn(NAMED_PLANES, placement.origin)) throw new Error('Unknown origin plane.');
      return placement.origin;
    }
    if (placement.frame) {
      if (!isValidPlane(placement.frame)) throw new Error('Invalid placement plane.');
      return canonicalPlane(placement.frame);
    }
    if (placement.construction !== undefined) return resolveSupport({ construction: placement.construction }, { before: resolved, ids });
    if (placement.face) {
      const owner = resolved.find((feature) => feature.id === placement.face.feature);
      const face = owner && Object.hasOwn(PRIMITIVES, owner.type) && PRIMITIVES[owner.type].faces(owner).find(({ normal }) => normal === placement.face.normal);
      if (!face) throw missingFace();
      return face.plane;
    }
  }
  throw new Error('A feature needs a placement plane.');
}

export const isMove = (feature) => feature?.type === 'move';
export { isSketch, isProfileExtrude, isThread };
// Sketches and the extrudes of their profiles are not primitives: they have no faces of their own.
export const isSketchFeature = (feature) => isSketch(feature) || isProfileExtrude(feature);
// Pipe, Hole and Mirror: Create features that read their own references instead of a placement.
export const isCreateFeature = (feature) => isPipe(feature) || isHole(feature) || isMirror(feature) || isRibOrWeb(feature) || isBoundaryFill(feature);
export { isPipe, isHole, isMirror };
export { isFaceEdit, isExtrude, isRound, isPlane, isCombine, isPattern, isShell, isSplit, isFaceOp };
export { isAxis, isConstructionPoint, isAxisOrPoint, isDisplayFeature };
// Features that are never bodies and change no solid: construction planes, axes and points, canvases and decals.
export const isReferenceFeature = (feature) => isPlane(feature) || isAxisOrPoint(feature) || isDisplayFeature(feature);
// Features that change existing bodies instead of sketching a new shape.
export const isEdit = (feature) => isThread(feature) || isMove(feature) || isFaceEdit(feature) || isExtrude(feature) || isRound(feature) || isCombine(feature) || isPattern(feature) || isShell(feature) || isSplit(feature) || isFaceOp(feature);

// A Move of whole sketches (move-refs.js): each sketch's resolved entry is replaced by the moved sketch, so every later step (profile
// extrudes, revolves, holes on its points, the sketch display) sees it moved. The entry keeps the version before as `before` and the
// move's id as `movedBy`; the kernel gives steps between the sketch and the move that earlier version (kernel.js historyBefore).
function moveSketches(feature, resolved) {
  for (const id of feature.sketches) {
    const at = resolved.findIndex((item) => item.id === id && isSketch(item));
    const problem = sketchMoveProblem(at < 0 ? null : resolved[at]);
    if (problem) throw new Error(problem);
    const moved = movedSketch(resolved[at], feature, { frameOf, planeFromNormal, planePoint, toPlaneCoordinates });
    resolved[at] = { ...moved, movedBy: feature.id, before: resolved[at] };
  }
  return feature;
}

export function resolveFeatures(features) {
  const resolved = [];
  const ids = new Set(features.map(({ id }) => id));
  for (const feature of features) resolveFeatureStep(feature, resolved, ids);
  return resolved;
}

// One step of resolveFeatures: resolves `feature` against `resolved` (the steps before it, already resolved) and appends the result.
// `ids` is every id of the document being resolved; it only chooses the wording of a missing-reference error. A Move of sketches
// and a motion link also replace earlier entries of `resolved` (the moved sketches, the driven joint), so a caller that may have to
// undo a failed step passes a copy (timeline.js plans each step once this way instead of resolving its whole prefix again).
export const stepReplacesResolved = (feature) => isMotionLink(feature) || (isMove(feature) && Boolean(feature.sketches?.length));
export function resolveFeatureStep(feature, resolved, ids) {
  if (isAssetFeature(feature) || isInstanceFeature(feature)) { resolved.push(feature); return; }
  // Assemble (joint-math.js): joints resolve their origins in the kernel; a motion link sets its second joint's linked value.
  if (isMotionLink(feature)) { resolved.push(applyMotionLink(feature, resolved)); return; }
  if (isAssemblyFeature(feature)) { resolved.push(feature); return; }
  if (isPlane(feature)) { resolved.push({ ...feature, plane: resolveConstruction(feature, { before: resolved, ids }) }); return; }
  if (isAxisOrPoint(feature)) { resolved.push(resolveAxisPoint(feature, { before: resolved, ids })); return; }
  if (isDisplayFeature(feature)) { resolved.push(resolveDisplayFeature(feature, { before: resolved, ids })); return; }
  if (isSplit(feature)) { resolved.push(resolveSplit(feature, { before: resolved, ids })); return; }
  if (isFaceOp(feature)) { resolved.push(resolveFaceOp(feature, { before: resolved, ids })); return; }
  if (isExtrude(feature)) {
    // A mixed Extrude (sketch profiles beside its faces) reads its sketch as a sketch-profile Extrude does.
    const source = isMixedExtrude(feature) ? resolved.find((item) => item.id === feature.sketch && isSketch(item)) : null;
    if (isMixedExtrude(feature) && !source) throw new Error('The sketch this extrude uses no longer exists.');
    resolved.push({ ...resolveExtrudeObjects(feature, { before: resolved, ids }), ...(source ? { source } : {}) });
    return;
  }
  if (isForm(feature)) { resolved.push(resolveFormObjects(feature, { before: resolved, ids })); return; }
  if (isMirror(feature)) { resolved.push(resolveMirrorPlane(feature, { before: resolved, ids })); return; }
  if (isHole(feature) && (feature.at !== undefined || (feature.extent === 'object' && feature.object?.kind === 'plane'))) {
    const ctx = { before: resolved, ids };
    // A Single Hole placed at a construction point (or vertex, sketch point) takes its point from that reference.
    const at = feature.at !== undefined ? { point: resolvePoint(feature.at, ctx) } : {};
    const object = feature.extent === 'object' && feature.object?.kind === 'plane' ? { object: { ...feature.object, plane: resolveSupport(feature.object.ref, ctx) } } : {};
    resolved.push({ ...feature, ...at, ...object });
    return;
  }
  if (isBoundaryFill(feature)) { resolved.push(resolveBoundaryFill(feature, { before: resolved, ids })); return; }
  if (isCreateFeature(feature)) { resolved.push(feature); return; }
  if (isMove(feature) && feature.sketches?.length) { resolved.push(moveSketches(feature, resolved)); return; }
  if (isEdit(feature)) { resolved.push(feature); return; }
  if (isSketch(feature)) { resolved.push({ ...feature, plane: resolvePlacement(feature.placement, resolved, ids) }); return; }
  if (isProfileExtrude(feature)) {
    const source = resolved.find((item) => item.id === feature.sketch && isSketch(item));
    if (!source) throw new Error('The sketch this extrude uses no longer exists.');
    resolved.push({ ...resolveExtrudeObjects(feature, { before: resolved, ids }), source });
    return;
  }
  const plane = liftPlane(resolvePlacement(feature.placement, resolved, ids), feature.lift);
  resolved.push({ ...feature, plane });
}

// Structure and parameters only; the placement's target is checked when it is resolved. Any feature may carry `expressions`
// (parameters.js): the expressions behind its numeric inputs, whose evaluated numbers the inputs themselves hold.
export function validateFeature(feature) {
  validateFeatureExpressions(feature);
  // A placement picked on a named face keeps the face's persistent name (face-names.js).
  if (feature?.placement && typeof feature.placement === 'object') checkFaceName(feature.placement.name, 'placement face', { body: true });
  validateFeatureShape(feature);
}
function validateFeatureShape(feature) {
  if (isInstanceFeature(feature)) { validateInstanceFeature(feature); return; }
  if (isAssemblyFeature(feature)) { validateAssemblyFeature(feature); return; }
  if (isShell(feature)) { validateShell(feature); return; }
  if (isThread(feature)) { validateThread(feature); return; }
  if (isSplit(feature)) { validateSplit(feature); return; }
  if (isFaceOp(feature)) { validateFaceOp(feature); return; }
  if (isAssetFeature(feature)) { validateAssetFeature(feature); return; }
  if (isPattern(feature)) { validatePattern(feature); return; }
  if (isForm(feature)) { validateForm(feature); return; }
  if (isPipe(feature)) { validatePipe(feature); return; }
  if (isHole(feature)) { validateHole(feature); return; }
  if (isMirror(feature)) { validateMirror(feature); return; }
  if (isRibOrWeb(feature)) { validateRib(feature); return; }
  if (isBoundaryFill(feature)) { validateBoundaryFill(feature); return; }
  if (isSketch(feature)) {
    validateSketch(feature);
    if (Object.hasOwn(feature, 'plane') && !isValidPlane(feature.plane)) throw new Error('Invalid sketch plane.');
    return;
  }
  if (isProfileExtrude(feature)) {
    validateProfileExtrude(feature);
    return;
  }
  if (isPlane(feature)) {
    validateConstruction(feature);
    return;
  }
  if (isAxisOrPoint(feature)) { validateAxisPoint(feature); return; }
  if (isDisplayFeature(feature)) { validateDisplayFeature(feature); return; }
  if (isMove(feature)) {
    validateMoveExtras(feature, { validateAlign });
    validateMove(feature);
    return;
  }
  if (isFaceEdit(feature)) {
    validateFaceEdit(feature);
    return;
  }
  if (isExtrude(feature)) {
    validateExtrude(feature);
    return;
  }
  if (isRound(feature)) {
    validateRound(feature);
    return;
  }
  if (isCombine(feature)) {
    validateCombine(feature);
    return;
  }
  if (!feature || typeof feature !== 'object' || !PRIMITIVE_TYPES.includes(feature.type)) throw new Error('Unknown primitive.');
  if (!OPERATIONS.includes(feature.operation)) throw new Error('Unknown operation.');
  if (!feature.placement) throw new Error(`${PRIMITIVES[feature.type].label} requires a placement plane.`);
  if (feature.lift !== undefined && !Number.isFinite(feature.lift)) throw new Error('Position must be a finite number.');
  PRIMITIVES[feature.type].validate(feature);
}

const sketchEqual = (a, b) => a.id === b.id && a.type === b.type && JSON.stringify([a.placement, a.points, a.entities, a.constraints, a.patterns ?? []]) === JSON.stringify([b.placement, b.points, b.entities, b.constraints, b.patterns ?? []]);
// Equal recipes: the same inputs and the same expressions behind them ("10" and "5 + 5" are different recipes of one value).
export const featureEqual = (a, b) => Boolean(a && b) && JSON.stringify(a.expressions ?? null) === JSON.stringify(b.expressions ?? null) && featureEqualInputs(a, b);
const featureEqualInputs = (a, b) => (isAssemblyFeature(a) || isAssemblyFeature(b) ? assemblyFeatureEqual(a, b) : isAssetFeature(a)||isAssetFeature(b) ? assetFeatureEqual(a,b) : isForm(a) || isForm(b) ? a.id === b.id && formEqual(a, b)
  : isCreateFeature(a) || isCreateFeature(b) ? a.type === b.type && (isPipe(a) ? pipeEqual(a, b) : isHole(a) ? holeEqual(a, b) : isRibOrWeb(a) ? ribEqual(a, b) : isBoundaryFill(a) ? boundaryFillEqual(a, b) : mirrorEqual(a, b)) : isSketchFeature(a) || isSketchFeature(b)
  ? a.type === b.type && (isSketch(a) ? sketchEqual(a, b) : profileExtrudeEqual(a, b))
  : isPlane(a) || isPlane(b) ? constructionEqual(a, b) : isAxisOrPoint(a) || isAxisOrPoint(b) ? a.type === b.type && axisPointEqual(a, b)
  : isDisplayFeature(a) || isDisplayFeature(b) ? a.type === b.type && displayFeatureEqual(a, b) : isEdit(a) || isEdit(b)
  ? a.type === b.type && a.id === b.id && (isMove(a)
    ? JSON.stringify(a.bodies) === JSON.stringify(b.bodies) && moveEqual(a, b) && moveExtrasEqual(a, b)
    : isFaceOp(a) ? faceOpEqual(a, b) : isThread(a) ? threadEqual(a, b) : isSplit(a) ? splitEqual(a, b) : isShell(a) ? shellEqual(a, b) : isPattern(a) ? patternEqual(a, b) : isExtrude(a) ? extrudeEqual(a, b) : isRound(a) ? roundEqual(a, b) : isCombine(a) ? combineEqual(a, b) : faceEditEqual(a, b))
  : featureEqualPrimitive(a, b));
const featureEqualPrimitive = (a, b) => a.id === b.id && a.type === b.type && a.operation === b.operation &&
  JSON.stringify(a.placement) === JSON.stringify(b.placement) && (a.lift ?? 0) === (b.lift ?? 0) && parameterKeys(a.type).every((key) => a[key] === b[key]);

export function describeSketch(feature) {
  const count = (kind) => feature.entities.filter((entity) => entity.kind === kind).length;
  const parts = [['line', 'lines'], ['circle', 'circles'], ['arc', 'arcs'], ['ellipse', 'ellipses'], ['ellipseArc', 'ellipse arcs'], ['spline', 'splines'], ['point', 'points']].map(([one, many]) => [count(one), count(one) === 1 ? one : many]).filter(([n]) => n)
    .map(([n, word]) => `${n} ${word}`);
  if (feature.constraints.length) parts.push(`${feature.constraints.length} ${feature.constraints.length === 1 ? 'constraint' : 'constraints'}`);
  return ['Sketch', ...(parts.length ? parts : ['empty'])].join(' · ');
}

export function describeFeature(feature) {
  if (isInstanceFeature(feature)) return describeInstanceFeature(feature);
  if (isAssemblyFeature(feature)) return describeAssemblyFeature(feature);
  if (isShell(feature)) return describeShell(feature, formatMm);
  if (isThread(feature)) return describeThread(feature);
  if (isSplit(feature)) return describeSplit(feature, formatMm);
  if (isFaceOp(feature)) return describeFaceOp(feature, formatMm);
  if (isAssetFeature(feature)) return describeAssetFeature(feature);
  if (isPattern(feature)) return describePattern(feature);
  if (isForm(feature)) return describeForm(feature, formatMm);
  if (isPipe(feature)) return describePipe(feature, formatMm);
  if (isHole(feature)) return describeHole(feature, formatMm);
  if (isMirror(feature)) return describeMirror(feature);
  if (isRibOrWeb(feature)) return describeRib(feature, formatMm);
  if (isBoundaryFill(feature)) return describeBoundaryFill(feature);
  if (isSketch(feature)) return describeSketch(feature);
  if (isProfileExtrude(feature)) {
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const picked = [feature.profiles.length ? count(feature.profiles.length, 'profile', 'profiles') : '', feature.curves?.length ? count(feature.curves.length, 'curve', 'curves') : ''].filter(Boolean).join(' + ');
    return `Extrude · ${OPERATION_LABELS[feature.operation]} · ${formatMm(feature.distance)} mm · ${picked}${describeExtrudeOptions(feature, formatMm)}`;
  }
  if (isPlane(feature)) return describeConstruction(feature, formatMm);
  if (isAxisOrPoint(feature)) return describeAxisPoint(feature, formatMm);
  if (isDisplayFeature(feature)) return describeDisplayFeature(feature, formatMm);
  if (isCombine(feature)) return describeCombine(feature);
  if (isMixedExtrude(feature)) {
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return `Extrude · ${OPERATION_LABELS[feature.operation]} · ${formatMm(feature.distance)} mm · ${count(feature.profiles.length, 'profile', 'profiles')} + ${count((feature.extraFaces?.length ?? 0) + 1, 'face', 'faces')}${describeExtrudeOptions(feature, formatMm)}`;
  }
  if (isExtrude(feature)) return `Extrude · ${OPERATION_LABELS[feature.operation]} · ${formatMm(feature.distance)} mm${feature.extraFaces?.length ? ` · ${feature.extraFaces.length + 1} faces` : ''}${describeExtrudeOptions(feature, formatMm)}`;
  if (isRound(feature)) return describeRound(feature, formatMm);
  if (isFaceEdit(feature) && feature.extraFaces?.length) {
    const bodies = new Set([feature.body, ...feature.extraFaces.map((face) => face.body)]).size;
    return `Face · ${formatMm(feature.distance)} mm · ${feature.extraFaces.length + 1} faces${bodies > 1 ? ` · ${bodies} bodies` : ''}`;
  }
  if (isFaceEdit(feature)) return `Face · ${formatMm(feature.distance)} mm · ${feature.tilt.map(formatMm).join('°, ')}°`;
  if (isMove(feature)) return describeMove(feature);
  const text = PRIMITIVES[feature.type].describe(feature);
  return feature.operation === 'new' ? text : `${OPERATION_LABELS[feature.operation]} ${text}`;
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
// "Move · 2 bodies · 10, 0, 0 mm · 0, 0, 90°" (unchanged for free moves); copies, components, sketches, point moves and Align say so.
export function describeMove(feature) {
  const what = feature.sketches?.length ? plural(feature.sketches.length, 'sketch', 'sketches') : feature.components?.length
    ? plural(feature.components.length, 'component', 'components') : plural(feature.bodies.length, 'body', 'bodies');
  const transform = `${feature.t.map(formatMm).join(', ')} mm · ${feature.r.map(formatMm).join(', ')}°`;
  if (feature.align) return `Align · ${what} · ${feature.align.flip ? 'flipped · ' : ''}${formatMm(feature.align.angle ?? 0)}°`;
  const head = feature.copy ? 'Copy' : 'Move';
  if (feature.moveType === 'rotate') return `${head} · ${what} · Rotate ${formatMm(feature.angle)}°`;
  if (feature.moveType === 'point') return `${head} · ${what} · Point to Point · ${feature.t.map(formatMm).join(', ')} mm`;
  if (feature.moveType === 'position') return `${head} · ${what} · Point to Position · ${feature.t.map(formatMm).join(', ')} mm`;
  return `${head} · ${what} · ${transform}`;
}

export function nextFeatureId(features) {
  const highest = features.reduce((top, { id }) => Math.max(top, Number(String(id).replace(/^f/, '')) || 0), 0);
  return `f${highest + 1}`;
}

// Ordinal of a feature among those of its type ("Box 2"), used to name placement faces.
export function featureName(features, id) {
  const index = features.findIndex((feature) => feature.id === id);
  if (index < 0) return 'Feature';
  const { type } = features[index];
  if (isAssemblyFeature(features[index])) return assemblyFeatureName(features, index);
  if (isAssetFeature(features[index])) return features[index].name??(type==='validate'?'Validate':type==='mesh-convert'?'Convert Mesh to Solid':'Mesh Face Groups');
  if (isInstanceFeature(features[index])) return instanceFeatureName(features, index);
  if (type === 'split') return `Split ${features.slice(0, index + 1).filter(isSplit).length}`;
  if (isFaceOp(features[index])) return `${faceOpLabel(type)} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
  if (type === 'shell') return `Shell ${features.slice(0, index + 1).filter(isShell).length}`;
  if (type === 'thread') return 'Thread '+features.slice(0,index+1).filter(isThread).length;
  if (isForm(features[index])) return `${{ revolve: 'Revolve', sweep: 'Sweep', loft: 'Loft' }[type]} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
  if (isCreateFeature(features[index])) return `${{ pipe: 'Pipe', hole: 'Hole', mirror: 'Mirror', rib: 'Rib', web: 'Web', 'boundary-fill': 'Boundary Fill' }[type]} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
  if (type === 'pattern') return `Pattern ${features.slice(0, index + 1).filter(isPattern).length}`;
  if (type === 'plane') return `Plane ${features.slice(0, index + 1).filter(isPlane).length}`;
  if (type === 'axis') return `Axis ${features.slice(0, index + 1).filter(isAxis).length}`;
  if (type === 'point') return `Point ${features.slice(0, index + 1).filter(isConstructionPoint).length}`;
  if (isDisplayFeature(features[index])) return displayFeatureName(features, index);
  if (type === 'move' && features[index].align) return `Align ${features.slice(0, index + 1).filter((feature) => isMove(feature) && feature.align).length}`;
  if (type === 'move') return `Move ${features.slice(0, index + 1).filter((feature) => isMove(feature) && !feature.align).length}`;
  if (type === 'extrude' || type === 'profile-extrude') return `Extrude ${features.slice(0, index + 1).filter((feature) => isExtrude(feature) || isProfileExtrude(feature)).length}`;
  if (type === 'sketch') return `Sketch ${features.slice(0, index + 1).filter(isSketch).length}`;
  if (type === 'round') return `Round ${features.slice(0, index + 1).filter(isRound).length}`;
  if (type === 'combine') return `Combine ${features.slice(0, index + 1).filter(isCombine).length}`;
  if (type === 'face') return `Face edit ${features.slice(0, index + 1).filter(isFaceEdit).length}`;
  return `${PRIMITIVES[type].label} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
}
setFeatureNamer((features, feature) => featureName(features, feature.id));

// Which feature's flat face is this face of the evaluated model? The latest feature whose
// own face lies in the same plane, faces the same way and contains it wins. Faces carved
// by a Cut (or anything unmatched) are not tied to a feature and place as a fixed plane.
export function matchFaceRef(face, resolved, tolerance = 1e-6) {
  for (let index = resolved.length - 1; index >= 0; index--) {
    const feature = resolved[index];
    if (!Object.hasOwn(PRIMITIVES,feature.type) || isEdit(feature) || isPlane(feature) || isSketchFeature(feature) || feature.operation === 'cut' || feature.operation === 'intersect') continue;
    const { min, max } = PRIMITIVES[feature.type].bounds(feature);
    const inside = face.bounds.min.every((value, axis) => value >= min[axis] - tolerance) &&
      face.bounds.max.every((value, axis) => value <= max[axis] + tolerance);
    if (!inside) continue;
    const match = PRIMITIVES[feature.type].faces(feature).find(({ plane }) => samePlane(plane, face.plane, tolerance));
    if (match) return { feature: feature.id, normal: match.normal };
  }
  return null;
}
