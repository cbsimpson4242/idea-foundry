import { initializeMeshSimplifier } from './mesh-simplify.js';
import { shellBodies } from './shell-kernel.js';
import { threadCylinder, threadBodies, cosmeticThreadSegments, transformThread } from './thread-kernel.js';
import { splitBodies } from './split-kernel.js';
import { deleteFaceBodies, draftBodies, facePoints, faceCollapses, isValidShape, moveFaceBodies, offsetFaceBodies, pushFaceEditBodies, pointDistance, removeBodies, replaceFaceBodies, splitFaceBodies, splitLines, unify } from './face-ops-kernel.js';
import { scaleBodies } from './scale-kernel.js';
import {isAssetFeature} from './asset-features.js';
import {applyAssetFeature,isSolidBody,meshAssetDisplay,moveMeshBody,transformFastener,transformLibraryLink} from './asset-kernel.js';
import { isPattern, patternInstanceId, patternTransforms, transformPatternPoint } from './pattern.js';
import { createPatternReferenceResolver } from './pattern-references.js';
import initOpenCascade from 'replicad-opencascadejs';
import { Face, Vector, assembleWire, basicFaceExtrusion, cast, getOC, makeBox, makeCircle, makeCompound, makeCylinder, makeEllipse, makeFace, makeLine, makeThreePointArc, makeVertex, measureVolume, setOC } from 'replicad';
import { boxBounds } from './box-params.js';
import { frameOf, isAxisPlane, planeFromNormal, planePoint, toPlaneCoordinates } from './frames.js';
import { applyMove, validateMove } from './move-math.js';
import { effectiveMove, faceAxisLine, resolveRefGeometry } from './move-kernel.js';
import { bindEdgeTable, computeEdgeTable, createRecordCache, shapeFaces } from './edge-table-kernel.js';
import { copyBodyId } from './move-refs.js';
import { describeFace, movedDisplay, patternMaps, rigidMaps, transformedDisplay } from './moved-display.js';
import { moveMotion, movedShape, patternMotion } from './located-shape.js';
import { createInstanceKernel } from './instance-kernel.js';
import { chamferTypeOf, edgeKey, edgeMatches, radiusTypeOf, roundSets } from './round.js';
import { buildEllipticTool, ellipticEnds, ellipticSupport, reachMessage } from './round-elliptic.js';
import { filletOpenEnds, sizeLimitMessage } from './round-ends.js';
import { arcPastAxis, blendOverlap, roundCheck } from './round-check.js';
import { SweepUnsupported, sweepRound, sweepSetbacks } from './round-sweep.js';
import { unit as unit3 } from './round-section.js';
import { faceEditNormal } from './face-edit.js';
import { extrudeBodies, extrudeFaceList, isExtrude, isMixedExtrude } from './extrude.js';
import { distance, extrusionTools, openThinWall, resolveObject } from './extrude-kernel.js';
import { participatesIn } from './extrude-targets.js';
import { bodyMention } from './body-mention.js';
import { chainSegments } from './thin-chain.js';
import { isRibOrWeb } from './rib.js';
import { ribTool } from './rib-kernel.js';
import { isBoundaryFill } from './boundary-fill.js';
import { boundaryCells, chosenCells, reportCells } from './boundary-kernel.js';
import { isSketch, curveOf } from './sketch-model.js';
import { isProfileExtrude } from './sketch-extrude.js';
import { isForm } from './form-features.js';
import { formTools } from './form-kernel.js';
import { coilShape, holeAxes, holeBoreRadius, holeCutter, pipeTools, sphereShape, torusShape } from './create-kernel.js';
import { isPipe } from './pipe.js';
import { isHole, holeThread } from './hole.js';
import { isMirror, mirrorBodyId, reflectPoint } from './mirror.js';
import { pickProfiles, profilesOf } from './sketch-profiles.js';
import { polygonArea, arcMiddle, ellipseAxes } from './sketch-geometry.js';
import { reverseSegment } from './sketch-arrangement.js';
import { ellipseArcEdge, resolveSketchProjections, sketchCurveEdges, splineEdges } from './sketch-kernel.js';
import { applyProjection, projectCurve } from './sketch-project.js';
import { solveSketch } from './sketch-solver.js';
import { isCombine } from './combine.js';
import { matchFaceRef, validateFeature } from './document.js';
import { isConstruction } from './construction.js';
import { checkDisplayFeature, isDisplayFeature, surfaceAxis } from './display-kernel.js';
import { runInspect } from './inspect-kernel.js';
import { IDENTITY, compose as composeTransform, inverse as inverseTransform, isAssemblyFeature, isIdentityTransform, moveOf, transformOfMove } from './joint-math.js';
import { createSupport, faceCentre, faceSamples, matchSamples } from './face-provenance-kernel.js';
import { checkJointOrigin, finalAssembly, solveJointStep, solveRigidGroup } from './joint-kernel.js';
import { runSolidAnalysis } from './solid-analysis.js';
import { readExactBodies, writeExactBodies } from './brep-transfer.js';
import { extrudeNames, historyNames, namedBoolean, namedRecord, namesOf, primitiveNames, sameFaceNames } from './topology-names-kernel.js';
import { builderNames, faceEditNaming, finishedNames, solidNames as namesOfSolid, startFaceEditNaming, unifyNames } from './face-ops-names-kernel.js';
import { copyNames, edgeNamesWithPrior, edgeRecordNames, instanceMarked, instanceNames, namedInView, resolveEdge, timelineRank, viewOf } from './topology-names.js';
import { faceRecordNames, mergeFaceRefresh } from './face-names.js';
import { faceFacts, faceNamesAt, faceNamesInView, findNamedFace, nameFaceExtrudeSides, refreshStep, reportLookupError, reresolveFrom } from './face-names-kernel.js';
import { namedItem } from './reference-names-kernel.js';
import { checkPatternSpeedup } from './pattern-speedup-kernel.js';
import { writeStepFile } from './step-export-kernel.js';
import { carryFactToken, carryToken, createStepReuse } from './step-reuse.js';
import { needsUnion, unitedProfileFace } from './sketch-text-kernel.js';

// Both the browser worker and Node tests load the same exact CAD kernel.
export async function initializeKernel(options = {}, initializer = initOpenCascade) {
  const [oc] = await Promise.all([initializer(options), initializeMeshSimplifier()]);
  return setOC(oc);
}

// Axis-angle (degrees) of the rotation whose columns are the images of local X, Y and Z.
function axisAngle([right, up, normal]) {
  const m = [[right[0], up[0], normal[0]], [right[1], up[1], normal[1]], [right[2], up[2], normal[2]]];
  const cosine = Math.max(-1, Math.min(1, (m[0][0] + m[1][1] + m[2][2] - 1) / 2));
  const skew = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]];
  const sine = Math.hypot(...skew) / 2;
  // Rounded canonical frames can have a trace of exactly 3 at small nonzero angles.
  // atan2 retains their off-diagonal rotation where acos(trace) would flatten the solid.
  const angle = Math.atan2(sine, cosine);
  if (angle < 1e-9) return null;
  let axis;
  if (Math.PI - angle < 1e-6) {
    // Half turn: the axis is the dominant column of (R + I) / 2.
    const diagonal = [0, 1, 2].map((i) => (m[i][i] + 1) / 2);
    const i = diagonal.indexOf(Math.max(...diagonal));
    const scale = Math.sqrt(diagonal[i]);
    axis = [0, 1, 2].map((j) => (j === i ? scale : (m[i][j] + m[j][i]) / (4 * scale)));
  } else {
    axis = skew.map((component) => component / (2 * sine));
  }
  return { degrees: angle * 180 / Math.PI, axis };
}

// A shape built in a plane's local coordinates (u right, v up, height along the normal,
// as if the plane were XY) placed onto that plane.
function placeOnPlane(shape, plane) {
  const { right, up, normal, origin } = frameOf(plane);
  const turn = axisAngle([right, up, normal]);
  let placed = shape;
  if (turn) { placed = shape.rotate(turn.degrees, [0, 0, 0], turn.axis); shape.delete(); }
  if (origin.some((component) => component !== 0)) { const moved = placed.translate(origin[0], origin[1], origin[2]); placed.delete(); placed = moved; }
  return placed;
}

// One builder per primitive type, given a feature that carries its resolved `plane`.
export const BUILDERS = {
  box(box) {
    if (!isAxisPlane(box.plane)) {
      const [u0, u1] = [box.u, box.u + box.length].sort((a, b) => a - b);
      const [v0, v1] = [box.v, box.v + box.width].sort((a, b) => a - b);
      const [h0, h1] = [0, box.height].sort((a, b) => a - b);
      return placeOnPlane(makeBox([u0, v0, h0], [u1, v1, h1]), box.plane);
    }
    const { min, max } = boxBounds(box);
    return makeBox(min, max);
  },
  cylinder(cylinder) {
    const { normal } = frameOf(cylinder.plane);
    const direction = normal.map((component) => component * Math.sign(cylinder.height));
    return makeCylinder(cylinder.diameter / 2, Math.abs(cylinder.height), planePoint(cylinder.plane, cylinder.u, cylinder.v, 0), direction);
  },
  // Sphere, Torus and Coil are built about the local +Z axis through the origin, then carried to (u, v) on their plane.
  sphere: (sphere) => placeOnPlane(centred(sphereShape(sphere.diameter / 2), sphere), sphere.plane),
  torus: (torus) => placeOnPlane(centred(torusShape(torus), torus), torus.plane),
  coil: (coil) => placeOnPlane(centred(coilShape(coil, (what) => failure(coil, what)), coil), coil.plane),
};
function centred(shape, feature) {
  if (feature.u === 0 && feature.v === 0) return shape;
  const moved = shape.translate(feature.u, feature.v, 0);
  shape.delete();
  return moved;
}

const MESH_OPTIONS = { tolerance: 0.1, angularTolerance: 0.2 };
const SAME_VOLUME = 1e-9;
const failure = (feature, what) => Object.assign(new Error(`OCCT ${feature.type} failed: ${what}`), { featureId: feature.id });
const free = (shapes) => shapes.forEach((shape) => { try { shape.delete(); } catch { /* already freed */ } });

// Bodies are single solids. A boolean may hand back a compound, so keep its solids.
const solidsOf = (shape) => {
  const solids = shape.solids;
  shape.delete();
  return solids;
};
const simplified = (solid) => {
  const result = solid.simplify();
  if (result !== solid) solid.delete();
  return result;
};
// A fuse of two solids is one solid exactly when they touch or overlap.
const isConnected = (fused) => {
  const solids = fused.solids;
  const connected = solids.length === 1;
  free(solids);
  return connected;
};

// A body is `{ id, shape, moved, marks }`. `moved` marks geometry that a Move has carried away from
// where its features were built, so its faces cannot be tied back to those features. `marks`
// remember which faces a fillet or chamfer made (`{ round, type, center }`), so that clicking
// such a face can reopen its round. `names` are its faces' persistent names, when it has them (topology-names-kernel.js).

// A solid of a Boolean result (its faces are the result's own faces) simplified as every body is, with its faces' names.
// `from` must still be held: the simplified solid's faces are looked up among its faces (a face simplification merged has no name).
function namedSolid(solid, from, names) {
  const shape = solid.simplify();
  let kept;
  try { kept = names ? namedRecord(shape, sameFaceNames(from, names, shape)) : undefined; } catch { kept = undefined; }
  if (shape !== solid) solid.delete();
  return { shape, names: kept };
}

// Join fuses the new solid with every body it itself touches or overlaps (not bodies that
// merely touch one of those) and keeps the first of them's identity. It owns `tool`. A body whose box is apart from the tool's
// (reachBox) is not tested with a Boolean. `toolNames`: the names of the tool's faces (topology-names-kernel.js), or null.
// `scope` (an Extrude with participating bodies, targetScope) limits it to the bodies that take part and names whose identity
// the result keeps: the first id of `keep` that names (or is in the lineage of) a fused body, else the first fused body as before.
// The face names travel through the fuse whichever body keeps its identity.
// A Boolean step's tool may change the bodies it reaches in place: it works on independent copies of them (onCopies), the bodies whose
// box meets the tool's (and that take part), which are the ones it would test with a Boolean.
const reachedBy = (tool, participates) => { const toolBox = reachBox(tool); return (body) => (!participates || participates(body)) && !apart(toolBox, reachBox(body.shape)); };
function join(feature, tool, bodies, toolNames = null, scope = {}) {
  return onCopies(bodies, reachedBy(tool, scope.participates), (working) => joinOn(feature, tool, working, toolNames, scope));
}
function joinOn(feature, tool, bodies, toolNames = null, scope = {}) {
  const { participates = null, keep = [] } = scope;
  const toolBox = reachBox(tool);
  const touched = bodies.filter((body) => {
    if (participates && !participates(body)) return false;
    if (apart(toolBox, reachBox(body.shape))) return false; // cannot touch: no Boolean needed
    const fused = tool.fuse(body.shape);
    const connected = isConnected(fused);
    fused.delete();
    return connected;
  });
  if (!touched.length) {
    tool.delete();
    throw failure(feature, participates ? 'Join needs the new shape to touch or overlap one of the bodies in Objects.' : 'Join needs the new shape to touch or overlap an existing body.');
  }
  let merged = tool;
  let names = toolNames;
  for (const body of touched) {
    const fused = namedBoolean('fuse', merged, names, body.shape, namesOf(body));
    merged.delete();
    merged = fused.shape;
    names = fused.names;
  }
  const solids = merged.solids;
  const made = namedSolid(solids[0], merged, names);
  free(solids.slice(1));
  merged.delete();
  const keeper = keep.map((id) => touched.find((body) => body.id === id) ?? touched.find((body) => (body.lineage ?? []).includes(id))).find(Boolean) ?? touched[0];
  const next = [];
  for (const body of bodies) {
    if (body === keeper) next.push({ id: body.id, shape: made.shape, moved: touched.some((other) => other.moved), marks: touched.flatMap((other) => other.marks ?? []), lineage: [...new Set(touched.flatMap(other => [other.id, ...(other.lineage ?? [])]))], ...(made.names ? { names: made.names } : {}) });
    if (touched.includes(body)) body.shape.delete();
    else next.push(body);
  }
  return next;
}
// The participating bodies of an Extrude that lists them (extrude-targets.js), as `join`, `cut` and `intersectBodies` take them:
// `participates` (null: every body) and, for Join, `keep`: the face's own bodies first (a face Extrude), then the list in order.
function targetScope(feature) {
  if (!feature.targets || !(isExtrude(feature) || isProfileExtrude(feature))) return {};
  return { participates: participatesIn(feature.targets), keep: [...(isExtrude(feature) ? extrudeBodies(feature) : []), ...feature.targets] };
}

// Where a shape can be: a box that encloses it (BRepBndLib, with every sub-shape's tolerance, widened by REACH_MARGIN), as plain
// [min, max] corners, or null when it has none. Kept per shape handle. A cut only removes material, so every piece it leaves lies inside
// the box of the body it came from: the pieces are given that box, and a run of cuts (a Features pattern) measures each body once.
const REACH_MARGIN = 1e-3;
const reachBoxes = new WeakMap();
// Step reuse (step-reuse.js) watches which bodies a step's reach tests found apart from its tools; null when nothing watches.
let reachWatch = null;
function reachBox(shape) {
  const corners = measuredReach(shape);
  reachWatch?.box(shape, corners);
  return corners;
}
function measuredReach(shape) {
  if (reachBoxes.has(shape)) return reachBoxes.get(shape);
  const oc = getOC();
  const box = new oc.Bnd_Box();
  let corners = null;
  try {
    oc.BRepBndLib.Add(shape.wrapped, box, false);
    if (!box.IsVoid()) {
      box.Enlarge(REACH_MARGIN);
      const low = box.CornerMin(), high = box.CornerMax();
      corners = [[low.X(), low.Y(), low.Z()], [high.X(), high.Y(), high.Z()]];
      low.delete(); high.delete();
      if (!corners.flat().every(Number.isFinite)) corners = null;
    }
  } finally { box.delete(); }
  reachBoxes.set(shape, corners);
  return corners;
}
// Two boxes with a gap between them on some axis: the shapes they enclose cannot share any material.
const boxesApart = (a, b) => Boolean(a && b) && [0, 1, 2].some((axis) => a[1][axis] < b[0][axis] || b[1][axis] < a[0][axis]);
const apart = (a, b) => { const result = boxesApart(a, b); reachWatch?.apart(a, b, result); return result; };

// Why a body is not a sound solid a Boolean can be trusted with, or '' when it is. A solid without positive volume (empty or inside
// out), or one OpenCascade's checker finds faults in (BRepCheck_Analyzer: a reversed face, faces that do not close it up), gives a
// Cut undefined results: a piece of no or negative volume, a body that vanishes, a wrong volume. Kept per shape.
const soundness = new WeakMap();
// Tests: `check(shape, volume)` in place of OpenCascade's checker (true: sound); null restores it.
let soundCheck = null;
export function setSoundnessCheck(check = null) { soundCheck = check; }
function unsoundReason(shape, volume) {
  if (soundness.has(shape)) return soundness.get(shape);
  const reason = !Number.isFinite(volume) || volume <= EMPTY_VOLUME ? 'its faces enclose no volume (it is empty or inside out)'
    : !(soundCheck ? soundCheck(shape, volume) : isValidShape(shape)) ? 'OpenCascade finds faults in its faces or edges (for example a reversed face, or faces that do not close it up)' : '';
  soundness.set(shape, reason);
  return reason;
}
// The same two marks as plain data, for the shapes the geometry cache keeps (cacheSource / seedCheckpoint): read back, a shape is a
// new one, and a piece would otherwise be measured and checked again where a full replay trusts what the Cut said of it.
function shapeMarks(shape) {
  const marks = {};
  if (reachBoxes.has(shape)) marks.reach = reachBoxes.get(shape);
  if (soundness.has(shape)) marks.sound = soundness.get(shape);
  return Object.keys(marks).length ? structuredClone(marks) : null;
}
const isCorners = (value) => value === null || (Array.isArray(value) && value.length === 2 && value.every((corner) => Array.isArray(corner) && corner.length === 3 && corner.every(Number.isFinite)));
function markShape(shape, marks) {
  if (!shape || !marks || typeof marks !== 'object') return;
  if ('reach' in marks && isCorners(marks.reach)) reachBoxes.set(shape, marks.reach);
  if (typeof marks.sound === 'string') soundness.set(shape, marks.sound);
}
// A new handle on the same shape (a checkpoint resumed, a step result reused) knows what the old one was known to be: the reach box it
// inherited (a piece keeps its parent's) and whether it is sound, so the steps after it decide exactly as they do on the original.
function cloneShape(shape) {
  if (!shape) return shape;
  const copy = shape.clone();
  if (reachBoxes.has(shape)) reachBoxes.set(copy, reachBoxes.get(shape));
  if (soundness.has(shape)) soundness.set(copy, soundness.get(shape));
  return copy;
}
// A copy of the shape that shares nothing with it (its own sub-shapes and geometry, the same topology in the same order and the same
// tolerances), knowing what the shape was known to be, for a step that would otherwise change the shapes it was given (extrudeFace).
// The copy has the shape's own reach box (the same corners array, which is what step reuse's watcher goes by).
function independentShape(shape) {
  const copy = meshFreeCopy(shape);
  reachBoxes.set(copy, measuredReach(shape));
  if (soundness.has(shape)) soundness.set(copy, soundness.get(shape));
  copyWatch?.(copy);
  return copy;
}
// Tests: `watch(copy)` is told of every independent copy onCopies makes; null stops it.
let copyWatch = null;
export function watchCopies(watch = null) { copyWatch = watch; }
// The copies the running onCopies call made (null outside one): a Boolean it runs that again works on copies (a face Extrude's Join)
// uses them as they are. The set lives only as long as that call, so no later call or step can take a shape a checkpoint or a
// recording holds for a copy. Shapes a step makes from copies are copied again by its next Boolean (each instance of a Features
// pattern, each tool of a multi-profile Join): that costs nothing measurable, and makes a run of overlapping Joins faster
// (docs/STEP_REUSE.md).
let copying = null;
// OpenCascade's Booleans (replicad's and namedBoolean, in its default destructive mode) may raise the tolerance of their arguments'
// edges and vertices in place. The bodies a step is given can be held by checkpoints and step recordings, and an evaluation that
// resumes there must find them exactly as they were built, whatever a later step did to them (it may since be edited or deleted:
// then the shape a fresh rebuild gives and the held one differ, and so can the next Boolean on it). So `run(working)` gets
// `bodies` with every body `pick` chooses replaced by an independent copy (independentShape, its face names carried over; a copy
// the running call made is used as it is, `copying`), and the step's Booleans run on the copies, in the same order as they would
// on the bodies, so the result is the one the bodies give. A copy the result hands back as it was stands for its body,
// which is handed back instead, and the copy is freed; so are copies no result body holds, and a body whose copy the step consumed
// is consumed (freed), as when the step works on it directly. If `run` throws, the copies it did not free are freed and the bodies
// are left as they were. A step's tool is not copied: a tool that shares edges with a held body is not covered (docs/STEP_REUSE.md).
function onCopies(bodies, pick, run) {
  const outer = !copying;
  if (outer) copying = new Set();
  try {
    const standIns = new Map();
    const working = bodies.map((body) => {
      if (!body.shape || copying.has(body.shape) || !pick(body)) return body;
      const shape = independentShape(body.shape);
      copying.add(shape);
      // The copy's faces are the body's faces in the same order, so they carry the body's face names.
      const copy = { ...body, shape, names: namedRecord(shape, namesOf(body)), display: undefined };
      standIns.set(copy, body);
      return copy;
    });
    if (!standIns.size) return run(bodies);
    let next;
    try { next = run(working); } catch (error) { for (const copy of standIns.keys()) if (alive(copy)) copy.shape.delete(); throw error; }
    const used = new Set(next.filter((body) => !standIns.has(body)).map((body) => body.shape));
    for (const [copy, body] of standIns) {
      if (!used.has(copy.shape) && alive(copy)) copy.shape.delete();
      if (!next.includes(copy)) body.shape.delete();
    }
    return next.map((body) => standIns.get(body) ?? body);
  } finally { if (outer) copying = null; }
}
// The least and the greatest value of `direction` · point over a shape, from its exact bounding box (turned so the direction is +Z
// when it is not a world axis). `boxes` keeps the world-axis boxes of the shapes already measured.
function extentAlong(shape, direction, boxes) {
  const axis = direction.findIndex((component) => Math.abs(Math.abs(component) - 1) < 1e-12);
  if (axis >= 0) {
    if (!boxes.has(shape)) boxes.set(shape, exactBounds(shape));
    const [min, max] = boxes.get(shape);
    return direction[axis] > 0 ? [min[axis], max[axis]] : [-max[axis], -min[axis]];
  }
  const turn = [direction[1], -direction[0], 0]; // direction × Z
  const turned = shape.clone().rotate(Math.atan2(Math.hypot(...turn), direction[2]) * 180 / Math.PI, [0, 0, 0], turn);
  try { const [min, max] = exactBounds(turned); return [min[2], max[2]]; } finally { turned.delete(); }
}
// Whether the tool can share no material with a shape, decided without a Boolean (which cannot be trusted with an unsound body).
// Either the plane of one of the tool's flat faces separates them: the whole tool lies on one side of it and the shape on the other,
// so they at most touch on it (as a rod hanging from the face a cut starts on does). The plane of a face of a tool that is not convex
// (two profiles fused into one tool, a counterbore's shoulder) does not do so, as the tool reaches past it, so the whole tool is
// measured, never only the face. Or the exact distance between them is positive.
const TOUCH = 1e-6;
function cannotShareMaterial(tool, shape) {
  const faces = tool.faces;
  const boxes = new Map();
  try {
    for (const face of faces) {
      if (face.geomType !== 'PLANE') continue;
      const normal = (() => { const vector = face.normalAt(); try { return vector.toTuple(); } finally { vector.delete(); } })();
      const point = (() => { const vector = face.center; try { return vector.toTuple(); } finally { vector.delete(); } })();
      const level = dot3(normal, point);
      const [toolLow, toolHigh] = extentAlong(tool, normal, boxes);
      if (toolHigh <= level + TOUCH && extentAlong(shape, normal, boxes)[0] >= level - TOUCH) return true;
      if (toolLow >= level - TOUCH && extentAlong(shape, normal, boxes)[1] <= level + TOUCH) return true;
    }
  } finally { free(faces); }
  return distance(tool, shape) > TOUCH;
}

// Cut removes the tool from every body it reaches and leaves the rest alone. A body
// fully consumed disappears; one split in two becomes two bodies. A body whose box is apart from the tool's is left as it is without
// a Boolean (one would remove nothing from it). Pieces with no volume to speak of (EMPTY_VOLUME) are not bodies and are dropped. A
// body that is not a sound solid (unsoundReason) is left as it is when the tool can only touch it; when the tool reaches into it the
// Cut is refused, naming the body (body-mention.js bodyMention: the app writes the name the Browser shows) and why, as it is when
// OpenCascade returns pieces that cannot be the rest of a body (no or negative volume, more than the body had). `participates`
// (Extrude Objects): only the bodies it accepts are cut.
function cut(feature, tool, bodies, allIds = bodies.map(body => body.id), toolNames = null, participates = null) {
  return onCopies(bodies, reachedBy(tool, participates), (working) => cutOn(feature, tool, working, allIds, toolNames, participates));
}
function cutOn(feature, tool, bodies, allIds, toolNames, participates) {
  const next = [];
  const used = new Set(allIds);
  const splitId = base => {
    for (let index = 2; ; index++) {
      const id = `${base}.${index}`;
      if (!used.has(id)) { used.add(id); return id; }
    }
  };
  // The bodies the cut changes keep their shapes until every body has been cut, so that a refusal leaves the step's input whole.
  const replaced = [];
  const made = [];
  const toolBox = reachBox(tool);
  try {
    for (const body of bodies) {
      if (participates && !participates(body)) { next.push(body); continue; }
      const bodyBox = reachBox(body.shape);
      if (apart(toolBox, bodyBox)) { next.push(body); continue; }
      const before = measureVolume(body.shape);
      const unsound = unsoundReason(body.shape, before);
      if (unsound) {
        if (cannotShareMaterial(tool, body.shape)) { next.push(body); continue; }
        throw failure(feature, `Cut cannot remove material from ${bodyMention(body.id)}: it is not a sound solid, because ${unsound}. Repair or replace that body, or change the cut so it does not reach into it.`);
      }
      const result = namedBoolean('cut', body.shape, namesOf(body), tool, toolNames);
      try {
        const solids = result.shape.solids;
        const volumes = solids.map((solid) => measureVolume(solid));
        const after = volumes.reduce((sum, volume) => sum + volume, 0);
        if (volumes.some((volume) => !Number.isFinite(volume) || volume < -EMPTY_VOLUME) || !(after <= before + Math.max(EMPTY_VOLUME, SAME_VOLUME * before))) {
          free(solids);
          throw failure(feature, `Cut could not be computed for ${bodyMention(body.id)}: OpenCascade returned pieces that cannot be what is left of it (no or negative volume, or more than the body had). Try a slightly different size or position.`);
        }
        if (Math.abs(before - after) <= SAME_VOLUME * Math.max(1, before)) {
          free(solids);
          next.push(body);
          continue;
        }
        replaced.push(body);
        let kept = 0;
        solids.forEach((solid, index) => {
          if (!(volumes[index] > EMPTY_VOLUME)) { solid.delete(); return; }
          // namedSolid reads the faces of result.shape, so it is freed only after every piece is named.
          const { shape, names } = namedSolid(solid, result.shape, result.names);
          made.push(shape);
          // What a sound body leaves after a Boolean with a sound tool, with sane volumes, is sound: a run of cuts checks it once.
          soundness.set(shape, '');
          if (bodyBox) reachBoxes.set(shape, bodyBox);
          next.push({ id: kept++ ? splitId(body.id) : body.id, shape, moved: body.moved, marks: body.marks, lineage: [...new Set([...(body.lineage ?? []), body.id])], ...(names ? { names } : {}) });
        });
      } finally { result.shape.delete(); }
    }
  } catch (error) { free(made); throw error; }
  const changed = replaced.length > 0;
  replaced.forEach((body) => body.shape.delete());
  if (!changed) throw failure(feature, participates ? 'Cut does not remove material from any of the bodies in Objects.' : 'Cut does not remove material from any body.');
  return next;
}

// Intersect (Extrude and primitives) keeps, of every body the tool overlaps, only the common volume; a body split by it becomes
// several bodies, and bodies the tool does not reach are left alone. No overlap with any body is refused, never accepted as empty.
// The tool is not consumed.
function intersectBodies(feature, tool, bodies, allIds = bodies.map(body => body.id), toolNames = null, participates = null) {
  return onCopies(bodies, reachedBy(tool, participates), (working) => intersectOn(feature, tool, working, allIds, toolNames, participates));
}
function intersectOn(feature, tool, bodies, allIds, toolNames, participates) {
  const used = new Set(allIds);
  const splitId = base => {
    for (let index = 2; ; index++) {
      const id = `${base}.${index}`;
      if (!used.has(id)) { used.add(id); return id; }
    }
  };
  const replaced = new Map();
  const toolBox = reachBox(tool);
  try {
    for (const body of bodies) {
      if (participates && !participates(body)) continue; // not in the Extrude's Objects: left alone
      if (apart(toolBox, reachBox(body.shape))) continue; // no overlap: left alone, as when the Boolean finds none
      const result = namedBoolean('intersect', body.shape, namesOf(body), tool, toolNames);
      let pieces;
      try {
        pieces = result.shape.solids.filter((solid) => {
          if (measureVolume(solid) > EMPTY_VOLUME) return true;
          solid.delete();
          return false;
        });
        // Each piece's face names, read while the result whose faces they are is still held.
        if (pieces.length) replaced.set(body, orderPieces(pieces).map((solid) => ({ solid, names: result.names ? sameFaceNames(result.shape, result.names, solid) : null })));
      } finally { result.shape.delete(); }
    }
  } catch (error) { free([...replaced.values()].flat().map((piece) => piece.solid)); throw error; }
  if (!replaced.size) throw failure(feature, participates ? 'Intersect finds no overlap between the new shape and any of the bodies in Objects.' : 'Intersect finds no overlap between the new shape and any body.');
  const next = [];
  for (const body of bodies) {
    const pieces = replaced.get(body);
    if (!pieces) { next.push(body); continue; }
    body.shape.delete();
    pieces.forEach(({ solid, names }, index) => {
      const made = namedSolid(solid, solid, names);
      next.push({ id: index ? splitId(body.id) : body.id, shape: made.shape, moved: true, marks: body.marks, lineage: [...new Set([...(body.lineage ?? []), body.id])], ...(made.names ? { names: made.names } : {}) });
    });
  }
  return next;
}
// Applies a tool with one operation to the bodies. It owns `tool`.
// `toolNames`: the names of the tool's faces (topology-names-kernel.js), or null.
function applyOperation(feature, tool, bodies, newId = feature.id, toolNames = null) {
  if (feature.operation === 'new') { const names = namedRecord(tool, toolNames); return [...bodies, { id: newId, shape: tool, ...(names ? { names } : {}) }]; }
  const scope = targetScope(feature);
  if (feature.operation === 'join') return join(feature, tool, bodies, toolNames, scope);
  try {
    const allIds = bodies.map((body) => body.id);
    return feature.operation === 'intersect' ? intersectBodies(feature, tool, bodies, allIds, toolNames, scope.participates) : cut(feature, tool, bodies, allIds, toolNames, scope.participates);
  } finally {
    tool.delete();
  }
}

// A Move carries the named bodies as one rigid group: X, Y then Z rotations about the world
// axes through the pivot (matching `rotationMatrix` in move-math.js), then the translation (located-shape.js moveMotion).
// A translation is put on the shape as a location, which shares its source's geometry; a motion that turns copies it, as before
// (located-shape.js). `consume`: the source handle is deleted.
function moveShape(shape, move, consume = true) {
  const moved = movedShape(shape, moveMotion(move));
  if (consume) shape.delete();
  return moved;
}
// A body carried by a move: its shape (consumed: the caller owns `body.shape` only when `consume`) and everything tied to it.
// `pose` is the rigid motion the body has been carried by so far (Move and joint steps): rigid groups and as-built joints restore
// their members' relative poses from it (joint-kernel.js).
const carriedPose = (body, move) => composeTransform(transformOfMove(move), body.pose ?? { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] });
// In a preview (`evaluate(..., { preview: true })`) a moved body's display record (tessellation, face and edge records) is
// carried through the rigid motion rather than rebuilt (moved-display.js): rebuilding it is the expensive part of every Move
// preview. The carried record agrees with a rebuild to rounding, not bit for bit, so any other evaluation (Apply, Undo, open,
// export) rebuilds a carried record and its result stays exactly what a fresh replay gives. `id` is the moved body's id.
let carryDisplays = false;
// The Fillet / Chamfer steps being edited (`evaluate(..., { edited: [ids] })`: a round draft's preview and its Apply when it differs
// from the step it replaces in more than refreshed edge references, and the rounds Change Parameters resizes; editor.js). Only
// those get the stricter per-blend checks of round-check.js; a step rebuilt from the document keeps OpenCascade's result whenever
// it is one solid that OpenCascade's analyser finds valid and whose volume moves the right way, exactly as before those checks
// existed, so an existing project rebuilds as it did (roundAccepts).
let editedFeatures = new Set();
// Where an evaluation's time goes (`evaluate(..., { timing: true })`, used by the benchmarks): milliseconds per replayed step and
// per display phase of each body that had to be (re)built. Null when not asked for; nothing else reads it.
let timing = null;
// The evaluator's cache of records of unchanged faces and edges (edge-table-kernel.js createRecordCache), while it evaluates.
let recordCache = null;
const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const timed = (key, run) => {
  if (!timing) return run();
  const started = now();
  try { return run(); } finally { timing.phases[key] = (timing.phases[key] ?? 0) + now() - started; }
};
function movedBody(body, move, consume = true, id = body.id) {
  if (body.kind==='mesh') return { ...moveMeshBody(body,move), id, pose: carriedPose(body, move) };
  // A rigid motion keeps every face (and the face order): the faces keep their names on the moved shape.
  const names = namesOf(body);
  const shape = moveShape(body.shape, move, consume);
  // Rounded faces travel with their body: carry their marks through the same rigid motion.
  let display;
  if (carryDisplays && body.display?.mesh) { try { display = movedDisplay(body.display, move, id); } catch { display = undefined; } }
  return { ...body, ...(body.instance ? { instance: instances.movedPlace(body.instance, move) } : {}), display, id, shape, names: namedRecord(shape, names), moved: true, pose: carriedPose(body, move), threads:body.threads?.map(t=>transformThread(t,p=>applyMove(move,p))), fastener:transformFastener(body.fastener,p=>applyMove(move,p)), link:transformLibraryLink(body.link,p=>applyMove(move,p)), marks: (body.marks ?? []).map((mark) => ({ ...mark, center: applyMove(move, mark.center) })) };
}
// A Move's transform is its stored one, or (Rotate about an edge, Point to Point, Point to Position, Align) the one its references
// give at this step. Create Copy leaves the sources and appends a moved copy of each, `<move>:copy:<source>`. A sketch-only move
// changes no body (resolveFeatures carries the sketches).
function moveBodies(feature, bodies, history = []) {
  const gone = feature.bodies.filter((id) => !bodies.some((body) => body.id === id));
  if (gone.length) throw failure(feature, `${gone.length === 1 ? 'Body' : 'Bodies'} ${gone.join(', ')} no longer ${gone.length === 1 ? 'exists' : 'exist'}.`);
  if (!feature.bodies.length) return bodies;
  const moving = new Set(feature.bodies);
  if (feature.align?.to?.body && moving.has(feature.align.to.body)) throw failure(feature, 'The To geometry is on a body that moves: pick it on the target.');
  let move;
  try { move = effectiveMove(feature, bodies, history); } catch (error) { throw failure(feature, error instanceof Error ? error.message : String(error)); }
  if (!feature.copy) return bodies.map((body) => (moving.has(body.id) ? movedBody(body, move) : body));
  const copies = [];
  try {
    for (const body of bodies) {
      if (!moving.has(body.id)) continue;
      const id = copyBodyId(feature, body.id);
      if (bodies.some((other) => other.id === id)) throw failure(feature, `Body ${id} already exists.`);
      const copy = { ...movedBody(body, move, false, id), id, lineage: [...new Set([body.id, ...(body.lineage ?? [])])] };
      // Move with Create Copy (including Paste New) takes a snapshot at this step, even from a linked placement.
      delete copy.instance;
      // Drawn with its source's display record carried through the Move in every evaluation, preview or not, as a Bodies pattern's
      // copies are (sourceDisplay / instanceDisplay), so a preview's copy is the one Apply and a cold replay draw.
      const source = sourceDisplay(body);
      if (source) copy.display = { instance: { source, move } };
      // The copy's faces are named under the Move that made it (topology-names.js copyNames), never as the source's.
      const sets = namesOf(copy);
      const named = sets ? namedRecord(copy.shape, copyNames(sets, feature.id)) : undefined;
      if (named) copy.names = named; else delete copy.names;
      copies.push(copy);
    }
  } catch (error) { free(copies.map((body) => body.shape)); throw error; }
  return [...bodies, ...copies];
}

// ---- Combine ----------------------------------------------------------------------
// Merges the named bodies and only those: the target is joined with, cut by or intersected with
// the union of the tools. Nothing is changed unless the whole operation succeeds. The result
// keeps the target's id (further pieces get the next unused `id.N`), takes the target's place in
// the body list, and is marked `moved` since its faces are no longer where any primitive built
// them. The tools are consumed unless `keep` is set. Untouched bodies are returned as they are.
const boundsKey = (solid) => {
  const box = solid.boundingBox;
  const min = box.bounds[0].map((value) => Math.round(value * 1e6) / 1e6);
  box.delete?.();
  return min;
};
function orderPieces(pieces) {
  const keyed = pieces.map((solid) => ({ solid, key: boundsKey(solid), volume: measureVolume(solid) }));
  keyed.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || b.volume - a.volume);
  return keyed.map(({ solid }) => solid);
}
// fuseAll, with the names of the faces of the union (`names`: each shape's face names, or null). -> { shape, owned, names }
function fuseAllNamed(shapes, names) {
  if (!names.some(Boolean)) return { ...fuseAll(shapes), names: null };
  let merged = shapes[0], mergedNames = names[0];
  let owned = false;
  try {
    for (const [index, shape] of shapes.entries()) {
      if (!index) continue;
      const next = namedBoolean('fuse', merged, mergedNames, shape, names[index]);
      if (owned) merged.delete();
      merged = next.shape;
      mergedNames = next.names;
      owned = true;
    }
  } catch (error) {
    if (owned) merged.delete();
    throw error;
  }
  return { shape: merged, owned, names: mergedNames };
}
// Fuses shapes one after another; every intermediate shape is freed and the inputs are not.
function fuseAll(shapes) {
  let merged = shapes[0];
  let owned = false;
  try {
    for (const shape of shapes.slice(1)) {
      const next = merged.fuse(shape);
      if (owned) merged.delete();
      merged = next;
      owned = true;
    }
  } catch (error) {
    if (owned) merged.delete();
    throw error;
  }
  return { shape: merged, owned };
}
function combineResult(feature, target, tools) {
  const before = measureVolume(target.shape);
  const toolShapes = tools.map((tool) => tool.shape);
  let working; // `{ shape }`: a new shape this function owns until it has been split into solids
  if (feature.operation === 'join') {
    working = { shape: fuseAll([target.shape, ...toolShapes]).shape };
  } else if (feature.operation === 'cut') {
    let shape = target.shape;
    let owned = false;
    try {
      for (const tool of toolShapes) {
        const next = shape.cut(tool);
        if (owned) shape.delete();
        shape = next;
        owned = true;
      }
    } catch (error) {
      if (owned) shape.delete();
      throw error;
    }
    working = { shape };
  } else {
    const union = fuseAll(toolShapes);
    try {
      working = { shape: target.shape.intersect(union.shape) };
    } finally {
      if (union.owned) union.shape.delete();
    }
  }
  const pieces = solidsOf(working.shape).filter((solid) => {
    const real = measureVolume(solid) > EMPTY_VOLUME;
    if (!real) solid.delete();
    return real;
  });
  const after = pieces.reduce((sum, solid) => sum + measureVolume(solid), 0);
  if (feature.operation === 'join' && pieces.length !== 1) {
    free(pieces);
    throw failure(feature, 'Join needs the target and every tool to form one connected solid.');
  }
  if (feature.operation === 'intersect' && !pieces.length) throw failure(feature, 'Intersect finds no overlap between the target and the tools.');
  if (feature.operation === 'cut' && Math.abs(before - after) <= SAME_VOLUME * Math.max(1, before)) {
    free(pieces);
    throw failure(feature, 'Cut does not remove material from the target.');
  }
  return orderPieces(pieces);
}
function combineBodies(feature, bodies) {
  const missing = [feature.target, ...feature.tools].filter((id) => !bodies.some((body) => body.id === id));
  if (missing.length) throw failure(feature, `${missing.length === 1 ? 'Body' : 'Bodies'} ${missing.join(', ')} no longer ${missing.length === 1 ? 'exists' : 'exist'}.`);
  const target = bodies.find((body) => body.id === feature.target);
  const tools = feature.tools.map((id) => bodies.find((body) => body.id === id));
  const pieces = combineResult(feature, target, tools);
  const marks = [...(target.marks ?? []), ...(feature.operation === 'cut' ? [] : tools.flatMap((tool) => tool.marks ?? []))];
  const used = new Set(bodies.map((body) => body.id));
  const nextId = (base) => {
    for (let index = 2; ; index++) {
      const candidate = `${base}.${index}`;
      if (!used.has(candidate)) { used.add(candidate); return candidate; }
    }
  };
  const made = pieces.map((solid, index) => ({ id: index ? nextId(target.id) : target.id, shape: simplified(solid), moved: true, marks, lineage: [...new Set([target.id, ...(target.lineage ?? [])])] }));
  const next = [];
  for (const body of bodies) {
    if (body === target) next.push(...made);
    else if (!feature.keep && tools.includes(body)) body.shape.delete();
    else next.push(body);
  }
  target.shape.delete();
  return next;
}

// A face edit pushes and tilts one flat face of one body. It works on the column of material
// the face closes off: its outline extruded along its own normal. Material above the face and
// below the new plane is added; material below the face and above the new plane is removed;
// the neighbouring walls (which must run along that normal) extend or trim to meet the new face.
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const PLANE_MATCH = 1e-3;
const EMPTY_VOLUME = 1e-7;
const volumeOf = (shape) => (shape ? measureVolume(shape) : 0);

function findFlatFace(edit, shape) {
  const { normal, origin } = frameOf(edit.plane);
  const offset = dot3(origin, normal), faces = shape.faces, matches = [];
  try {
    const candidates = edit.faceRef ? [faces[edit.faceRef.index]].filter(Boolean) : faces;
    for (const face of candidates) {
      if (face.geomType !== 'PLANE') continue;
      const center = face.center, here = face.normalAt();
      try {
        const point = center.toTuple();
        if (edit.faceRef && !point.every((value,axis) => Math.abs(value-edit.faceRef.center[axis]) <= 1e-5)) continue;
        if (dot3(here.toTuple(),normal) >= 1-1e-8 && Math.abs(dot3(point,normal)-offset) <= PLANE_MATCH) matches.push(face);
      } finally { center.delete(); here.delete(); }
    }
    if (edit.faceRef && !matches.length) throw failure(edit,'The selected face no longer matches this body. Select the face again.');
    free(faces.filter(face => !matches.includes(face)));
    return matches;
  } catch (error) { free(faces); throw error; }
}

// The faces beside `face` must be parallel to `direction`, or the face cannot be pushed along it.
function wallsRunAlong(face, shape, direction) {
  const edges = face.edges;
  return shape.faces.filter((other) => !other.isSame(face) && other.edges.some((edge) => edges.some((own) => own.isSame(edge))))
    .every((other) => other.edges.filter((edge) => edges.some((own) => own.isSame(edge)))
      .every((edge) => Math.abs(dot3(other.normalAt(edge.pointAt(0.5)).toTuple(), direction)) <= 1e-6));
}

// `naming`: the edit's naming of `shape` (face-ops-names-kernel.js), or null. -> { shape, names } (names: of the result's faces, or
// null): the pushed face's new place carries the face's names (the face of the half-space on the new plane is named after it before the
// Booleans, whose history carries it on), the walls lengthened or shortened keep theirs, and the faces merged after (simplify) are
// matched by a point of each.
function editFace(edit, shape, naming = null) {
  const matches = findFlatFace(edit, shape);
  try {
  if (!matches.length) throw failure(edit, 'The face this edit sits on no longer exists.');
  if (matches.length > 1) throw failure(edit, 'Several separate faces lie in this plane; select a single one.');
  const [face] = matches;
  const { normal } = frameOf(edit.plane);
  if (!wallsRunAlong(face, shape, normal)) throw failure(edit, 'The walls beside this face are not parallel to it, so it cannot be pushed or tilted.');
  const tilted = faceEditNormal(edit.plane, edit.tilt);
  const centre = edit.pivot.map((value, axis) => value + normal[axis] * edit.distance);
  const box = shape.boundingBox;
  const reach = 2 * (Math.hypot(...box.bounds[1].map((value, axis) => value - box.bounds[0][axis])) + Math.abs(edit.distance) + 10);
  const temporaries = [];
  const keep = (value) => { temporaries.push(value); return value; };
  try {
    // The half-space above the new plane, as a slab on that plane that reaches farther than
    // any point of the columns (which are `reach` long, and start within the body's size).
    const plane = planeFromNormal(tilted, centre);
    const [u, v] = toPlaneCoordinates(plane, centre);
    const above = keep(BUILDERS.box({ plane, u: u - 2 * reach, v: v - 2 * reach, length: 4 * reach, width: 4 * reach, height: 2 * reach }));
    // The half-space's face on the new plane (its outward normal against the tilted normal) is the pushed face's new place.
    const aboveNames = naming ? pushedFaceNames(above, tilted, naming.setOf(face)) : null;
    const column = (sign) => keep(basicFaceExtrusion(face, new Vector(normal.map((value) => value * sign * reach))));
    let next = keep(shape.clone()), names = naming?.sets ?? null;
    // The same Booleans as replicad's cut, fuse and intersect (namedBoolean), with the names of their results.
    const boolean = (kind, left, leftNames, right, rightNames) => { const made = namedBoolean(kind, left, leftNames, right, rightNames, { history: builderNames }); keep(made.shape); return made; };
    const added = boolean('cut', column(1), null, above, aboveNames);
    if (volumeOf(added.shape) > EMPTY_VOLUME) { const fused = boolean('fuse', next, names, added.shape, added.names); next.delete(); next = fused.shape; names = fused.names; }
    const removed = boolean('intersect', column(-1), null, above, aboveNames);
    if (volumeOf(removed.shape) > EMPTY_VOLUME) { const cutDown = boolean('cut', next, names, removed.shape, removed.names); next.delete(); next = cutDown.shape; names = cutDown.names; }
    // (`next` is freed with the temporaries, after its solid's names are read from it.)
    const solids = next.solids;
    if (solids.length !== 1) { free(solids); throw failure(edit, solids.length ? 'The result would split the body.' : 'The result would remove the whole body.'); }
    let solidNames = null;
    try { solidNames = names ? namesOfSolid(next, names, solids[0]) : null; } catch { solidNames = null; }
    const result = solids[0].simplify();
    let resultNames = null;
    try { resultNames = solidNames ? unifyNames(solids[0], solidNames, result) : null; } catch { resultNames = null; }
    if (result !== solids[0]) solids[0].delete();
    if (!(measureVolume(result) > EMPTY_VOLUME)) { result.delete(); throw failure(edit, 'The result would remove the whole body.'); }
    return { shape: result, names: resultNames };
  } finally {
    free(temporaries);
  }
  } finally { free(matches); }
}
function editFaceOfBody(edit, bodies, history = []) {
  if (edit.extraFaces?.length) return pushFaceEditBodies(edit, bodies, history); // several faces: one rigid Move Face of them all
  const target = bodies.find((body) => body.id === edit.body);
  if (!target) throw failure(edit, `Body ${edit.body} no longer exists.`);
  const sets = namesOf(target);
  if (sets) startFaceEditNaming();
  let naming = null;
  try { naming = sets ? faceEditNaming(target.shape, sets, edit.id, timelineRank(history)) : null; } catch { naming = null; }
  let edited;
  try { edited = editFace(edit, target.shape, naming); } finally { naming?.dispose(); }
  target.shape.delete();
  // Edited geometry is no longer where its features built it, so its faces are fixed planes. Its faces keep or get names (of the
  // public view alone: the version before left a face-edited body unnamed).
  const record = edited.names ? namedRecord(edited.shape, finishedNames(edited.names)) : undefined;
  return bodies.map((body) => (body === target ? { id: body.id, shape: edited.shape, moved: true, marks: body.marks, ...(record ? { names: record } : {}) } : body));
}
// The names of the faces of the half-space `above` of a face edit: its face on the new plane (outward normal against `tilted`) takes
// the pushed face's names `set`; -> names by face, or null.
function pushedFaceNames(above, tilted, set) {
  if (!set) return null;
  const faces = shapeFaces(above);
  try {
    const out = faces.map((item) => {
      if (item.geomType !== 'PLANE') return null;
      const n = item.normalAt();
      try { return dot3(n.toTuple(), tilted) <= -(1 - 1e-9) ? set : null; } finally { n.delete(); }
    });
    return out.filter(Boolean).length === 1 ? out : null;
  } finally { free(faces); }
}

// An extrude turns one flat face of one body into a prism along the face's outward normal
// (`distance` is signed: negative runs into the body) and then joins it, cuts it or keeps it as a
// new body, exactly like a primitive of that operation. Every body it changes is marked `moved`,
// since its faces are no longer where any primitive built them.
// `named` (optional): an array the tool's face names are pushed to (its caps, and its sides after the source face's neighbours).
function faceExtrusionTool(feature, bodies, history, face = feature, named = null) {
  const target = bodies.find((body) => body.id === face.body);
  if (!target) throw failure(feature, `Body ${face.body} no longer exists.`);
  const matches = findFlatFace({ ...feature, plane: face.plane, faceRef: face.faceRef }, target.shape);
  try {
    if (!matches.length) throw failure(feature, 'The face this extrude sits on no longer exists.');
    if (matches.length > 1) throw failure(feature, 'Several separate faces lie in this plane; select a single one.');
    const tool = extrusionTools(feature, [matches[0]], face.plane, { bodies, history, fail: (what) => failure(feature, what) })[0];
    if (named) {
      let names = extrudeNames(feature.id, tool, face.plane, extrudeSign(feature));
      try { names = nameFaceExtrudeSides(feature.id, tool, names, matches[0], target, frameOf(face.plane).normal.map((value) => value * extrudeSign(feature)), timelineRank(history)); } catch { /* sides unnamed */ }
      named.push(names);
    }
    return tool;
  } finally { free(matches); }
}
// Every selected face's tool solid (the first face first), all built on the bodies before this extrude.
function faceExtrusionTools(feature, bodies, history, named = null) {
  const tools = [];
  try {
    for (const face of extrudeFaceList(feature)) tools.push(faceExtrusionTool(feature, bodies, history, face, named));
    return tools;
  } catch (error) { free(tools); throw error; }
}
// Which way an Extrude runs along its profile's normal (+1 or -1), for the names of its caps (topology-names-kernel.js).
const extrudeSign = (feature) => (feature.extent?.type === 'all' ? (feature.extent.flip ? -1 : 1) : Math.sign(feature.distance || 1));
// The tool is built on the body's own face and shares that face's edges, which its Boolean with the body may change in place: the
// extrude works on independent copies of the bodies whose faces it extrudes (onCopies), and builds its tools on the copies' faces.
// A mixed Extrude builds its faces' and its profiles' tools inside the same call, on the copies (extrudeFaceOf).
function extrudeFace(feature, bodies, history = [], inference = null) {
  const sources = new Set(extrudeBodies(feature));
  return onCopies(bodies, (body) => sources.has(body.id), (working) => extrudeFaceOf(feature, working, history, inference));
}
function extrudeFaceOf(feature, bodies, history, inference) {
  // Each tool's face names: its caps, and its side faces after the faces beside its source face (face-names-kernel.js).
  const named = [];
  // A mixed Extrude: its faces' tools, then its sketch profiles' tools (each along its own normal), all built on the bodies before
  // the step and applied together as one step, as several faces are: New Body keeps each, Join fuses each in turn with the bodies
  // it reaches, Cut and Intersect act once with the union of every tool (so the order of the items never matters). A new step's
  // default Objects are the faces' own bodies, then the shown bodies the tools reach.
  if (isMixedExtrude(feature)) {
    const tools = faceExtrusionTools(feature, bodies, history, named);
    try {
      const profiled = profileStepTools(feature, bodies, history);
      tools.push(...profiled.tools);
      named.push(...profiled.names);
    } catch (error) { free(tools); throw error; }
    return applyProfileTools(feature, tools, bodies, inference, named, extrudeBodies(feature));
  }
  // Several faces act like several sketch profiles: one tool per face, then the profile Extrude operations.
  if (feature.extraFaces?.length) {
    const tools = faceExtrusionTools(feature, bodies, history, named);
    return applyProfileTools(feature, tools, bodies, null, named);
  }
  const tool = faceExtrusionTool(feature, bodies, history, feature, named);
  const next = applyOperation(feature, tool, bodies, feature.id, named[0] ?? null);
  return next.map((body) => (bodies.includes(body) ? body : { ...body, moved: true }));
}

// ---- Sketch profiles ---------------------------------------------------------------
// A sketch builds no body. A profile extrude builds one exact solid per selected profile: the
// outer loop's wire (lines, three-point arcs, circles) and its holes become one planar face on the
// sketch plane, extruded along the plane normal by the signed distance. The solids then join, cut or
// stand as new bodies just like a primitive. Every body it makes or changes is `moved`, since its
// faces were not built by a primitive.
// OCCT wants an outer wire counter-clockwise about the face normal and holes clockwise. (u, v) is
// right-handed about the normal, so the sign of the loop's area in plane coordinates says which it is.
function loopWire(loop, plane, normal, counterClockwise) {
  const world = ([u, v]) => planePoint(plane, u, v, 0);
  const reverse = (polygonArea(loop.polygon) > 0) !== counterClockwise;
  const segments = reverse ? loop.segments.slice().reverse().map((segment) => (segment.kind === 'ellipseArc' || segment.kind === 'spline' ? reverseSegment(segment) : { ...segment, from: segment.to, to: segment.from })) : loop.segments;
  const edges = segments.flatMap((segment) => {
    if (segment.kind === 'spline') return splineEdges(segment, plane);
    if (segment.kind === 'ellipseArc') return ellipseArcEdge(segment, plane, normal);
    if (segment.kind === 'line') return makeLine(world(segment.from), world(segment.to));
    if (segment.kind === 'arc') return makeThreePointArc(world(segment.from), world(segment.via), world(segment.to));
    if (segment.kind === 'ellipse') return ellipseEdge(segment, plane, counterClockwise ? normal : normal.map((component) => -component));
    return makeCircle(segment.radius, world(segment.center), counterClockwise ? normal : normal.map((component) => -component));
  });
  const wire = assembleWire(edges);
  free(edges);
  return wire;
}
// An exact OCCT ellipse (gp_Elips) from a sketch ellipse; OCCT wants the major axis first.
function ellipseEdge(curve, plane, normal) {
  const world = ([u, v]) => planePoint(plane, u, v, 0);
  const { a, b, x, y } = ellipseAxes(curve);
  const origin = world([0, 0]);
  const direction = (d) => world(d).map((value, axis) => value - origin[axis]);
  return a >= b ? makeEllipse(a, b, world(curve.c), normal, direction(x)) : makeEllipse(b, a, world(curve.c), normal, direction(y));
}
function profileFace(profile, plane) {
  // Touching letters of a sketch text are united exactly, as faces (sketch-text-kernel.js).
  if (needsUnion(profile)) return unitedProfileFace(profile, (part) => profileFace(part, plane));
  const { normal } = frameOf(plane);
  const wires = [loopWire(profile.outer, plane, normal, true), ...profile.holes.map((hole) => loopWire(hole, plane, normal, false))];
  try {
    return makeFace(wires[0], wires.slice(1));
  } finally {
    free(wires);
  }
}
// Sketches whose projected (linked) geometry was found again in the current evaluation: id -> the
// re-projected, re-solved sketch. A profile extrude uses that sketch instead of its stored copy.
let projectedSketches = new Map();
// Boundary Fill: the cells each boundary-fill step found in this evaluation (id -> [{ point, volume, bounds }]), for its panel.
let boundaryReports = new Map();
// Joint steps of the current replay (joint-kernel.js): glyph frames, values and the transform each side got, by feature id.
let jointReports = new Map();
const liveSketch = (source) => projectedSketches.get(source?.id) ?? source;
function projectSketch(feature, bodies, history = []) {
  if (!feature.projections?.length) return;
  const result = resolveSketchProjections(feature, bodies, { solve: solveSketch, project: projectCurve, apply: applyProjection, history });
  if (result.error) throw failure(feature, result.error);
  projectedSketches.set(feature.id, { ...result.sketch, plane: feature.plane });
}
// Named face references (face-names.js, docs/TOPOLOGY_NAMING.md): the steps whose stored references the current replay brought up
// to date with the faces they name (id -> the recipe fields that changed; reported as mesh.faceRefresh, which the interface applies
// to its recipe), and the later steps that no longer resolve once it did (id -> the message their step then fails with).
let faceRefresh = new Map();
let refreshFailures = new Map();
const beginFaceRefresh = () => { faceRefresh = new Map(); refreshFailures = new Map(); };
const refreshReport = () => Object.fromEntries([...faceRefresh].map(([id, fields]) => [id, structuredClone(fields)]));
// Before step `index` of `features` (the replay's own list) is replayed on `bodies`: each named face reference of the step is looked
// for by its name; one found where its stored values no longer say (an earlier step moved or resized the face) moves onto the face,
// and the steps from `index` on are resolved again from the brought-up-to-date recipe (a sketch on the face, a plane on it, a profile
// Extrude of the sketch, ...). `onChange(index)` hears that entries from `index` on were replaced. A reference whose name is not
// found is left to today's guard. Its time is the `names` phase of an evaluation's timing.
function refreshNamedFaces(features, index, bodies, onChange = null) {
  timed('names', () => refreshNamedStep(features, index, bodies, onChange));
}
function refreshNamedStep(features, index, bodies, onChange) {
  const feature = features[index];
  if (refreshFailures.has(feature.id)) throw failure(feature, refreshFailures.get(feature.id));
  const refreshed = refreshStep(feature, bodies, historyBefore(features, index), { namedLine, namedItem: (list, ref) => namedItem(list, ref, (body, only) => edgeTableOf(body.shape, body.display ?? null, { only })) });
  if (!refreshed) return;
  if (refreshed.refused) throw failure(feature, refreshed.refused);
  const { list, failures } = reresolveFrom(features, index, refreshed.raw, historyBefore(features, index));
  if (list.length !== features.length) return;
  features.splice(0, features.length, ...list);
  for (const [id, message] of failures) refreshFailures.set(id, message);
  faceRefresh.set(feature.id, mergeFaceRefresh(faceRefresh.get(feature.id), refreshed.fields));
  onChange?.(index);
  if (refreshFailures.has(feature.id)) throw failure(feature, refreshFailures.get(feature.id));
}
// A pattern's axis or direction picked on a face's axis or an edge (face-names.js namedReferences, `kind: 'line'`), found by its name on
// the reference's own body only (the face as a face reference is found, findNamedFace; the edge as a round's edge is, resolveEdge, by
// its name alone: neither its stored coordinates nor its index decide here), with the line it gives now, read by today's resolver
// from the found index and the body's count (move-kernel.js). -> { body, index, n, at: { point, dir }, center? | a?, m?, b?, still }
// or null (the body has no names in the view the stored name is read against: today's guard decides, as before names), or
// { refused: message } where the name finds the face or edge but it no longer gives a line of the kind picked (the face is no longer
// cylindrical, conical or toroidal; the edge, picked straight or circular, is no longer so): the step is refused with the repairable
// error, never handed to the index guard, which with an unchanged count could take another face or edge at the stored index. Not
// found on a body that has names (gone, or lost its name), or an error while it is looked for: the strict rule (lineStillStored).
function namedLine(bodies, ref) {
  const body = bodies.find((item) => item.id === ref.body && item.shape);
  if (!body) return null;
  try { return findNamedLine(bodies, body, ref); } catch (error) {
    // An error while it is looked for says nothing about the face or edge: the rule of a name not found (lineStillStored), never
    // today's guard, which with an unchanged count takes whatever the stored index gives.
    reportLookupError('by name', ref, error);
    return lineStillStored(bodies, body, ref);
  }
}
// Still where it was stored: the same index, and its line where the stored line is (the index guard's own test, move-kernel.js).
const nearly = (p, q) => Array.isArray(p) && Array.isArray(q) && p.length === 3 && p.every((value, axis) => Number.isFinite(q[axis]) && Math.abs(value - q[axis]) <= 1e-6 * Math.max(1, Math.abs(value), Math.abs(q[axis])));
const unitOfLine = (v) => { const length = Math.hypot(...v); return length > 0 ? v.map((value) => value / length) : v; };
const sameLine = (at, stored) => nearly(at.point, stored.point) && nearly(unitOfLine(at.dir), unitOfLine(stored.dir));
function findNamedLine(bodies, body, ref) {
  const still = (index, at) => index === ref.stored.index && sameLine(at, ref.stored.at);
  if (ref.entity === 'face') {
    if (!faceNamesInView(body, ref.name)) return null; // no names to tell by: today's guard, unchanged
    const face = findNamedFace(bodies, ref.body, ref.name, 'face', { index: ref.stored.index, center: ref.stored.center });
    if (!face || face.body !== ref.body) return lineStillStored(bodies, body, ref);
    const n = faceCount(body.shape);
    let line;
    try { line = faceAxisLine({ kind: 'face-axis', body: ref.body, face: face.index, n, at: ref.stored.at }, bodies); } catch { return { refused: lineGone(ref, 'cylindrical, conical or toroidal face') }; }
    const at = { point: line.point, dir: line.dir };
    return { body: ref.body, index: face.index, n, at, center: face.center, still: still(face.index, at) };
  }
  const sets = namesOf(body);
  if (!sets || !namedInView(sets, ref.name)) return null;
  const { a, m, b } = ref.stored;
  if (![a, m, b].every((point) => Array.isArray(point) && point.length === 3)) return null;
  const table = edgeTableOf(body.shape, body.display ?? null);
  const items = table.roundable;
  const { names, prior, main } = edgeNamesWithPrior(items.map((item) => ({ m: item.m, faces: item.faceIndices })), sets);
  const match = resolveEdge({ a, m, b, name: ref.name }, items, names, edgeMatches, { prior, main });
  // Found by its name alone (its exact name, its stored order, the one edge meeting it), as a Move's reference: never the clearly
  // nearest of several edges of the name (`name-near`) nor by the stored coordinates.
  if (!match || match.by !== 'name') return lineStillStored(bodies, body, ref);
  const index = items[match.index].edge, n = table.edges.length, edge = table.edges[index];
  // Picked straight (its stored midpoint on the line of its ends) or circular: the edge found must still be so.
  const straight = collinear(a, m, b);
  const what = straight ? 'straight edge' : 'circular edge';
  let line;
  try { line = resolveRefGeometry({ kind: 'edge', body: ref.body, edge: index, n, at: ref.stored.at }, bodies); } catch { return { refused: lineGone(ref, what) }; }
  if (line.kind !== 'line' || (line.source === 'line') !== straight) return { refused: lineGone(ref, what) };
  const at = { point: line.point, dir: line.dir };
  return { body: ref.body, index, n, at, a: [...edge.a], m: [...edge.m], b: [...edge.b], still: still(index, at) };
}
// The strict rule of a pattern's named axis or direction whose name does not find its face or edge on a body that has names (a Move's,
// reference-names-kernel.js stillStored): the face or edge at the stored index is taken only where it is still exactly as stored (its
// line, and a face's centre or an edge's ends and midpoint), no other face or edge of the body is exactly as stored too, and its own
// name does not say it is another one (named, it shares no name with the stored one; an edge: not both of its faces' names); else the
// repairable error. Never whatever the stored index now gives (today's guard with an unchanged count), so a lost name never moves the
// pattern onto another line without a word.
function lineStillStored(bodies, body, ref) {
  const { stored } = ref;
  const onFace = ref.entity === 'face';
  const what = onFace ? 'cylindrical, conical or toroidal face' : collinearStored(stored) ? 'straight edge' : 'circular edge';
  const refused = { refused: lineGone(ref, what) };
  const meets = (names, wanted) => Boolean(names?.some((value) => wanted?.includes(value)));
  try {
    if (onFace) {
      const n = faceCount(body.shape), index = stored.index;
      if (!(index >= 0 && index < n)) return refused;
      const exactly = (at) => {
        const facts = faceFacts(body, at);
        if (!facts || (Array.isArray(stored.center) && !nearly(facts.center, stored.center))) return null;
        let line;
        try { line = faceAxisLine({ kind: 'face-axis', body: ref.body, face: at, n, at: stored.at }, bodies); } catch { return null; }
        return sameLine(line, stored.at) ? { line, center: facts.center } : null;
      };
      const there = exactly(index);
      if (!there) return refused;
      const own = faceNamesAt(body, ref.name, index);
      if (own && !meets(own, ref.name.faces)) return refused;
      for (let at = 0; at < n; at++) if (at !== index && exactly(at)) return refused;
      return { body: ref.body, index, n, at: { point: there.line.point, dir: there.line.dir }, center: [...there.center], still: n === stored.n };
    }
    const table = edgeTableOf(body.shape, body.display ?? null);
    const n = table.edges.length, index = stored.index, row = table.edges[index];
    const exactly = (edge) => Boolean(edge) && nearly(edge.m, stored.m) && ((nearly(edge.a, stored.a) && nearly(edge.b, stored.b)) || (nearly(edge.a, stored.b) && nearly(edge.b, stored.a)));
    if (!exactly(row)) return refused;
    let line;
    try { line = resolveRefGeometry({ kind: 'edge', body: ref.body, edge: index, n, at: stored.at }, bodies); } catch { return refused; }
    if (line.kind !== 'line' || (line.source === 'line') !== collinearStored(stored) || !sameLine(line, stored.at)) return refused;
    if (table.edges.some((edge, at) => at !== index && exactly(edge))) return refused;
    const sets = namesOf(body);
    if (sets) {
      const items = table.roundable;
      const { names, prior, main } = edgeNamesWithPrior(items.map((item) => ({ m: item.m, faces: item.faceIndices })), sets);
      const at = items.findIndex((item) => item.edge === index);
      const own = at >= 0 ? viewOf(ref.name, names, prior, main)[at] : null;
      const [x, y] = own?.faces ?? [], [p, q] = ref.name.faces ?? [];
      if (own && !((meets(x, p) && meets(y, q)) || (meets(x, q) && meets(y, p)))) return refused;
    }
    return { body: ref.body, index, n, at: { point: line.point, dir: line.dir }, a: [...row.a], m: [...row.m], b: [...row.b], still: n === stored.n };
  } catch (error) {
    reportLookupError('stored item', ref, error);
    return refused;
  }
}
const collinearStored = ({ a, m, b }) => [a, m, b].every((point) => Array.isArray(point) && point.length === 3) && collinear(a, m, b);
// The repairable error of a pattern's axis or direction whose face or edge no longer gives its line (as move-kernel.js words a gone one).
const lineGone = (ref, what) => `The ${what} on ${ref.body} that this step references no longer exists. Edit the step and select it again.`;
// Do three points lie on one line (a straight edge's ends and midpoint)?
function collinear(a, m, b) {
  const d = b.map((value, axis) => value - a[axis]), e = m.map((value, axis) => value - a[axis]);
  const length = Math.hypot(...d);
  if (!(length > 0)) return false;
  const cross = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
  return Math.hypot(...cross) / length <= 1e-6 * Math.max(1, length);
}
const projectionReport = () => Object.fromEntries([...projectedSketches].map(([id, sketch]) => [id, { points: sketch.points, entities: sketch.entities, constraints: sketch.constraints, projections: sketch.projections, next: sketch.next }]));
// The exact tool solids of a profile extrude, one per selected profile, with every Extrude option applied. A Thin Extrude of an
// open chain of sketch curves (`curves`) adds the chain's wall as one more start face.
function profileTools(feature, profiles, bodies, history) {
  const faces = [], walls = [];
  const fail = (what) => failure(feature, what);
  try {
    for (const profile of profiles) faces.push(profileFace(profile, feature.source.plane));
    if (feature.curves?.length) walls.push(openThinWall(chainSegments(liveSketch(feature.source), feature.curves, fail), feature.source.plane, feature.thin, fail));
    return extrusionTools(feature, faces, feature.source.plane, { bodies, history, fail }, walls);
  } finally { free(faces); free(walls); }
}
// Exact temporary geometry for measuring finished sketch entities and closed profiles.
// These shapes are query-only: never insert them into the modeling replay or its caches.
function inspectSketchBodies(features) {
  const extra = [];
  const diagnostics = [];
  try {
    for (const sketch of features.filter(isSketch)) {
      const world = ([u,v]) => planePoint(sketch.plane,u,v,0);
      const normal = frameOf(sketch.plane).normal;
      const add = (kind,key,shape,rest={}) => extra.push({id:`inspect:${sketch.id}:${kind}:${key}`,shape,inspectOnly:true,inspect:{kind,sketch:sketch.id,key,...rest}});
      for (const point of sketch.points) add('point',point.id,makeVertex(world([point.u,point.v])));
      for (const entity of sketch.entities) {
        const curve=curveOf(sketch,entity);
        if(!curve)continue;
        const exact=sketchCurveEdges(curve,sketch.plane,normal);
        if(exact){exact.forEach((edge,index)=>add('curve',index?`${entity.id}#${index}`:entity.id,edge));continue;}
        const shape=curve.kind==='line' ? makeLine(world(curve.a),world(curve.b))
          : curve.kind==='circle' ? makeCircle(curve.r,world(curve.c),normal)
          : curve.kind==='ellipse' ? ellipseEdge(curve,sketch.plane,normal)
          : makeThreePointArc(world(curve.s),world(arcMiddle(curve.c,curve.s,curve.e,curve.ccw)),world(curve.e));
        add('curve',entity.id,shape);
      }
      let profiles=[];
      try { profiles=profilesOf(sketch); }
      catch(error){ diagnostics.push({sketch:sketch.id,message:error.message}); }
      for(const profile of profiles){
        let face;
        try { face=profileFace(profile,sketch.plane); } catch(error){ diagnostics.push({sketch:sketch.id,message:error.message}); continue; }
        add('profile',profile.key,face,{plane:sketch.plane,polygon:profile.outer.polygon.map(world),holes:profile.holes.map(hole=>hole.polygon.map(world))});
      }
    }
    return {extra,diagnostics};
  } catch(error){free(extra.map(body=>body.shape));throw error;}
}

// Split Face with sketch curves: every visible curve of the sketch swept along the sketch normal, far enough both ways to
// cross the whole body, as one compound of faces. The faces are then divided by its exact section with each chosen face.
function sketchSplitTool(feature, history, shape) {
  const sketch = liveSketch(resolvedSketchOf(feature.tool.sketch, history));
  const normal = frameOf(sketch.plane).normal;
  const world = ([u, v]) => planePoint(sketch.plane, u, v, 0);
  const box = shape.boundingBox;
  const reach = 2 * Math.hypot(...box.bounds[1].map((value, axis) => value - box.bounds[0][axis])) + 10;
  const oc = getOC();
  const edges = [];
  const faces = [];
  try {
    for (const entity of sketch.entities) {
      if (entity.construction || entity.kind === 'point') continue;
      const curve = curveOf(sketch, entity);
      if (!curve) continue;
      const exact = sketchCurveEdges(curve, sketch.plane, normal);
      if (exact) { edges.push(...exact); continue; }
      edges.push(curve.kind === 'line' ? makeLine(world(curve.a), world(curve.b))
        : curve.kind === 'circle' ? makeCircle(curve.r, world(curve.c), normal)
          : curve.kind === 'ellipse' ? ellipseEdge(curve, sketch.plane, normal)
            : makeThreePointArc(world(curve.s), world(arcMiddle(curve.c, curve.s, curve.e, curve.ccw)), world(curve.e)));
    }
    if (!edges.length) throw new Error('The sketch has no curves to split with.');
    for (const edge of edges) {
      const start = edge.translate(...normal.map((value) => -value * reach));
      const vector = new oc.gp_Vec(...normal.map((value) => value * 2 * reach));
      const prism = new oc.BRepPrimAPI_MakePrism(start.wrapped, vector, false, true);
      try { faces.push(cast(prism.Shape())); } finally { prism.delete(); vector.delete(); start.delete(); }
    }
    return makeCompound(faces);
  } finally { free(edges); free(faces); }
}
function resolvedSketchOf(id, history) {
  const sketch = history.find((item) => item.id === id && isSketch(item));
  if (!sketch?.plane) throw new Error('The splitting sketch no longer exists.');
  return sketch;
}

// Classification uses the same exact tools and input solids as the Boolean, not meshes,
// support ownership or distance sign. A face-only contact is not removed volume.
function profileOperation(tools, bodies) {
  for (const tool of tools) for (const body of bodies) {
    const common = tool.intersect(body.shape);
    try { if (measureVolume(common) > SAME_VOLUME * Math.max(1, Math.min(measureVolume(tool), measureVolume(body.shape)))) return 'cut'; }
    finally { common.delete(); }
  }
  for (const tool of tools) for (const body of bodies) {
    const fused = tool.fuse(body.shape);
    try { if (isConnected(fused)) return 'join'; } finally { fused.delete(); }
  }
  return 'new';
}
function extrudeProfiles(feature, bodies, inference = null, history = []) {
  const { tools, names } = profileStepTools(feature, bodies, history);
  return applyProfileTools(feature, tools, bodies, inference, names);
}
// The exact tool solids of a step's sketch profiles (a sketch-profile Extrude, or the profiles of a mixed Extrude), with the face
// names of each: { tools, names }.
function profileStepTools(feature, bodies, history) {
  let profiles = [];
  // A Thin Extrude of open curves alone needs no closed profile in its sketch.
  if (feature.profiles.length) try {
    profiles = profilesOf(liveSketch(feature.source));
  } catch (error) {
    throw failure(feature, error.message);
  }
  // A whole-text key picks every letter of the text (sketch-text.js).
  const { profiles: chosen, missing, error: lost } = pickProfiles(profiles, feature.profiles);
  if (missing) throw failure(feature, lost ?? `The profile ${missing} no longer exists in the sketch: select a profile again.`);
  let tools;
  try {
    tools = profileTools(feature, chosen, bodies, history);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('OCCT ')) throw error;
    throw failure(feature, `could not build the profile solid (${error instanceof Error ? error.message : error}).`);
  }
  // The profile pieces in plane coordinates, each with the sketch entity it is part of: the tools' side faces are named after them.
  // The tools are owned here until they are returned: a naming that throws frees them.
  try {
    const segments = chosen.flatMap((profile) => (profile.parts ?? [profile]).flatMap((part) => [part.outer, ...part.holes]).flatMap((loop) => loop.segments));
    const names = tools.map((tool) => extrudeNames(feature.id, tool, feature.source.plane, extrudeSign(feature), segments));
    return { tools, names };
  } catch (error) { free(tools); throw error; }
}
// What a profile Extrude, Revolve, Sweep or Loft does with its exact tool solids (one per profile, owned here): New Body keeps
// each, Join fuses each with the bodies it reaches, Cut and Intersect act once with their union. With `inference` the operation
// is the geometry-aware default (overlap: Cut, touching: Join, apart: New Body), written back to `inference.operation`. With
// `inference.targets` (a new Extrude whose participating bodies are still the default) only the bodies not in `inference.hidden`
// are considered, and the ones the tools reach (Join: touch or overlap; Cut, Intersect: overlap) become the step's `targets`,
// written back to `inference.targets` (none for New Body).
// `names`: the face names of each tool (topology-names-kernel.js), or null. `first`: bodies the inferred targets list first whether
// the tools reach them or not (a mixed Extrude's faces' own bodies, as a face Extrude lists them).
function applyProfileTools(feature, tools, bodies, inference = null, names = null, first = []) {
  let current = bodies;
  const toolNames = names ? [...names] : tools.map(() => null);
  try {
    if (inference) {
      const shown = inference.targets ? bodies.filter((body) => !inference.hidden?.has(body.id)) : bodies;
      if (inference.inferOperation !== false) inference.operation = profileOperation(tools, shown);
      else inference.operation = feature.operation;
      feature = { ...feature, operation: inference.operation };
      if (inference.targets) {
        const reached = ['join', 'cut', 'intersect'].includes(feature.operation) ? reachedBodies(tools, shown, feature.operation !== 'join') : [];
        inference.targets = [...new Set([...(['join', 'cut', 'intersect'].includes(feature.operation) ? first : []), ...reached.map((body) => body.id)])];
        // No shown body reached: Join, Cut or Intersect is refused below (no body takes part), never applied to a hidden one.
        feature = { ...feature, targets: inference.targets };
      }
    }
    const scope = targetScope(feature);
    if (feature.operation === 'cut' || feature.operation === 'intersect') {
      // One aggregate cut (or intersect): a selected profile that misses material must not refuse
      // the whole command when another selected profile legitimately removes it.
      const merged = fuseAllNamed(tools, toolNames);
      const allIds = bodies.map((body) => body.id);
      try { current = feature.operation === 'cut' ? cut(feature, merged.shape, bodies, allIds, merged.names, scope.participates) : intersectBodies(feature, merged.shape, bodies, allIds, merged.names, scope.participates); }
      finally { if (merged.owned) merged.shape.delete(); }
      free(tools); tools.length = 0;
    } else if (feature.operation === 'new') {
      current = [...bodies, ...tools.map((shape, index) => { const named = namedRecord(shape, toolNames[index]); return { id: index ? `${feature.id}.${index + 1}` : feature.id, shape, ...(named ? { names: named } : {}) }; })];
      tools.length = 0;
    } else {
      while (tools.length) {
        const tool = tools.shift();
        current = join(feature, tool, current, toolNames.shift() ?? null, scope);
      }
    }
  } catch (error) {
    free(tools);
    free(current.filter((body) => !bodies.includes(body)).map((body) => body.shape));
    throw error;
  }
  return current.map((body) => (bodies.includes(body) ? body : { ...body, moved: true }));
}
// The bodies, in body order, that any of the tools overlaps (`overlap`: shares volume with) or else touches or overlaps, by the
// same exact tests as profileOperation and join.
function reachedBodies(tools, bodies, overlap) {
  return bodies.filter((body) => tools.some((tool) => {
    if (apart(reachBox(tool), reachBox(body.shape))) return false;
    if (overlap) {
      const common = tool.intersect(body.shape);
      try { return measureVolume(common) > SAME_VOLUME * Math.max(1, Math.min(measureVolume(tool), measureVolume(body.shape))); }
      finally { common.delete(); }
    }
    const fused = tool.fuse(body.shape);
    try { return isConnected(fused); } finally { fused.delete(); }
  }));
}
// Revolve, Sweep and Loft (form-kernel.js): exact tool solids, then the same operations as a profile Extrude.
const formContext = (feature, bodies, history) => ({ bodies, history, fail: (what) => failure(feature, what), profileFace });
function formBodies(feature, bodies, inference = null, history = []) {
  let tools;
  try {
    tools = formTools(feature, formContext(feature, bodies, history));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('OCCT ')) throw error;
    throw failure(feature, `could not build the ${feature.type} solid (${error instanceof Error ? error.message : error}).`);
  }
  return applyProfileTools(feature, tools, bodies, inference);
}

// ---- Pipe, Hole and Mirror ----------------------------------------------------------
// Pipe (create-kernel.js): one exact tool, then the same operations as a profile Extrude.
function pipeBodies(feature, bodies, inference = null, history = []) {
  let tools;
  try {
    tools = pipeTools(feature, formContext(feature, bodies, history));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('OCCT ')) throw error;
    throw failure(feature, `could not build the pipe (${error instanceof Error ? error.message : error}).`);
  }
  return applyProfileTools(feature, tools, bodies, inference);
}
// The exact cutters of a hole feature, fused into one tool, and each hole's axis.
function holeTools(feature, bodies, history) {
  const ctx = formContext(feature, bodies, history);
  let axes;
  try { axes = holeAxes(feature, ctx); } catch (error) { throw error instanceof Error && error.message.startsWith('OCCT ') ? error : failure(feature, error.message); }
  const cutters = [];
  try {
    for (const axis of axes) cutters.push(holeCutter(feature, axis, ctx));
    const merged = fuseAll(cutters);
    const tool = merged.owned ? merged.shape : cutters[0].clone();
    return { tool, axes };
  } finally { free(cutters); }
}
// A hole cuts every body its cutters reach (refused when it removes nothing); a tapped hole then threads each bore wall with the
// Thread tool's own kernel (modeled grooves or a cosmetic thread), recorded under the hole's id.
function holeBodies(feature, bodies, history = []) {
  const { tool, axes } = holeTools(feature, bodies, history);
  let current;
  try { current = keepThreads(cut(feature, tool, bodies), bodies); } finally { tool.delete(); }
  if (feature.tap !== 'tapped') return current;
  const radius = holeBoreRadius(feature);
  const thread = holeThread(feature);
  const internal = feature.thread.threadType === 'ISO Metric profile' ? '6H' : '2B';
  try {
    for (const axis of axes) {
      const wall = findBoreWall(current, axis, radius);
      if (!wall) throw failure(feature, 'The tapped hole has no complete cylindrical wall to thread (it may break out of the body): use a cosmetic or untapped hole here.');
      const threadFeature = { id: feature.id, type: 'thread', faces: [{ body: wall.body, center: wall.center }], threadType: feature.thread.threadType, size: feature.thread.size, designation: feature.thread.designation, class: internal, direction: 'right', modeled: feature.thread.modeled, fullLength: true, reversed: false, offset: 0, length: wall.length };
      if (!thread) throw failure(feature, 'Choose a supported thread.');
      let next;
      try { next = threadBodies(threadFeature, current); } catch (error) { throw failure(feature, error instanceof Error ? error.message : String(error)); }
      current = next;
    }
    return current;
  } catch (error) { free(current.filter((body) => !bodies.includes(body)).map((body) => body.shape)); throw error; }
}
// Booleans make new body records; the thread records of the bodies they replace (by id or lineage) stay with them.
function keepThreads(next, before) {
  return next.map((body) => {
    if (body.threads || before.includes(body)) return body;
    const prior = before.find((item) => item.id === body.id) ?? before.find((item) => (body.lineage ?? []).includes(item.id));
    return prior?.threads?.length ? { ...body, threads: prior.threads } : body;
  });
}
// The internal cylindrical face of radius `radius` on the hole's axis: { body, center, length }.
function findBoreWall(bodies, axis, radius) {
  for (const body of bodies) {
    if (!body.shape) continue;
    const faces = body.shape.faces;
    try {
      for (const face of faces) {
        const cylinder = threadCylinder(face);
        if (!cylinder || !cylinder.internal || Math.abs(cylinder.radius - radius) > 1e-6 * Math.max(1, radius)) continue;
        if (Math.abs(Math.abs(dot3(unit3(cylinder.axis), axis.direction)) - 1) > 1e-9) continue;
        const offset = cylinder.origin.map((value, index) => value - axis.origin[index]);
        const along = dot3(offset, axis.direction);
        const off = Math.hypot(...offset.map((value, index) => value - along * axis.direction[index]));
        if (off > 1e-6 * Math.max(1, radius)) continue;
        return { body: body.id, center: face.center.toTuple(), length: cylinder.length };
      }
    } finally { free(faces); }
  }
  return null;
}

// Mirror (mirror.js). The plane is an origin / construction plane or a flat face, resolved at this step.
function mirrorPlaneOf(feature, bodies, history) {
  const object = resolveObject(feature.plane, bodies, history, (what) => failure(feature, what));
  if (!object.plane) { if (object.owned) object.shape.delete(); throw failure(feature, 'The mirror plane must be a plane or a flat face.'); }
  return { origin: object.plane.origin, normal: unit3(object.plane.normal) };
}
const mirroredShape = (shape, plane) => shape.clone().mirror(plane.normal, plane.origin);
// The instance key a Mirror's image is named under (topology-names.js instanceNames): its one copy, as a pattern's instance 1.
const MIRROR_INSTANCE = '1';
// A mirror image turns a right-handed thread into a left-handed one.
const mirrorThread = (thread, plane) => ({ ...transformThread(thread, (point) => reflectPoint(point, plane)), direction: thread.direction === 'left' ? 'right' : 'left' });
function mirrorBodies(feature, bodies, history = []) {
  const plane = mirrorPlaneOf(feature, bodies, history);
  if (feature.objectType === 'features') return mirrorFeatures(feature, bodies, history, plane);
  const sources = feature.objects.map((id) => {
    const body = bodies.find((item) => item.id === id);
    if (!body) throw failure(feature, `Body ${id} no longer exists.`);
    if (!body.shape) throw failure(feature, `Body ${id} is not an exact solid.`);
    return body;
  });
  let current = [...bodies];
  const made = [];
  try {
    for (const body of sources) {
      const shape = mirroredShape(body.shape, plane);
      // The image's faces are the body's faces in the same order, named under the Mirror's one instance (`<mirror id>#1:`).
      const sets = namesOf(body);
      const names = sets ? instanceNames(sets, feature.id, MIRROR_INSTANCE) : null;
      const record = namedRecord(shape, names);
      const copy = { id: mirrorBodyId(feature, body.id), shape, moved: true, ...(record ? { names: record } : {}), marks: (body.marks ?? []).map((mark) => ({ ...mark, center: reflectPoint(mark.center, plane) })), ...(body.threads?.length ? { threads: body.threads.map((thread) => mirrorThread(thread, plane)) } : {}) };
      if (current.some((other) => other.shape && coincidentPatternBody(other.shape, shape))) { shape.delete(); throw failure(feature, 'The mirror image coincides with an existing body: the body may be symmetric about this plane already.'); }
      if (feature.operation === 'new') { current = [...current, copy]; made.push(copy); continue; }
      const before = current;
      current = join(feature, shape, current, names);
      // The joined body keeps the threads of everything it absorbed.
      current = current.map((item) => (before.includes(item) ? item : { ...item, threads: [...(before.find((other) => other.id === item.id)?.threads ?? []), ...(copy.threads ?? [])] }));
    }
    return current.map((body) => (bodies.includes(body) ? body : { ...body, moved: true }));
  } catch (error) {
    free(current.filter((body) => !bodies.includes(body)).map((body) => body.shape));
    throw error;
  }
}
// Features: the exact tools of the selected features (as Solid Pattern repeats them) are mirrored and applied with their operations.
function mirrorFeatures(feature, bodies, history, plane) {
  const records = patternOperationRecords(feature, history);
  let current = null;
  try {
    current = clonePatternBodies(bodies);
    const used = new Set([...history.map((item) => item.id), feature.id, ...bodies.map((body) => body.id)]);
    const claim = (seed) => {
      const id = mirrorBodyId(feature, seed);
      if (used.has(id)) throw failure(feature, `Generated body id ${id} already exists.`);
      used.add(id); return id;
    };
    const point = (p) => reflectPoint(p, plane);
    for (const record of records) {
      for (const item of record.shapes) {
        current = applyRepeatedTool(feature, record, item, mirroredShape(item.shape, plane), current, () => claim(item.seed), point, (thread) => mirrorThread(thread, plane), coincidentPatternBody, item.toolNames ? instanceNames(item.toolNames, feature.id, MIRROR_INSTANCE) : null);
      }
    }
    free(bodies.map((body) => body.shape));
    return current;
  } catch (error) { if (current) free(current.map((body) => body.shape)); throw error; }
  finally { free(records.flatMap((record) => record.shapes.map((item) => item.shape))); }
}

// ---- Fillet and chamfer ---------------------------------------------------------
// An edge can be rounded when it is shared by two different faces that meet at an angle (not a seam, and not the
// tangent edge where a fillet already blends): straight, circular, elliptical and spline edges alike, between flat or
// curved faces, outside (convex) or inside (concave). OpenCascade decides whether a size fits.
const MARK_MATCH = 1e-4;

// The edge geometry of a body state (edge-table-kernel.js) is worked out once and kept beside the body's display record, which
// every clone of the same exact shape shares: the Fillet / Chamfer step and the display's edge records both read it. A display
// record belongs to one exact shape (every step that changes a body's shape drops its display or makes a new one, which is what
// lets the display mesh itself be reused), and as a guard the table is only used for a shape with the hash (TShape and location)
// of the one it was made from; bindEdgeTable also checks the face and edge counts. No handle is held: the shape is freed with its
// checkpoint as before.
// A named Move or construction reference found during the replay (reference-names-kernel.js) asks with `only` for the part of the
// table it reads (edge-table-kernel.js computeEdgeTable): the whole table where the display record already holds it, else that part,
// worked out for the lookup and not kept (the shape it is asked of is often one a later step replaces, never displayed).
const edgeTables = new WeakMap();
function edgeTableOf(shape, display = null, { only = null } = {}) {
  const held = display ? edgeTables.get(display) : null;
  const hash = shape.hashCode;
  if (held && held.hash === hash) return held.table;
  if (only) return computeEdgeTable(shape, { cache: recordCache, only });
  const table = computeEdgeTable(shape, { cache: recordCache });
  if (display) edgeTables.set(display, { table, hash });
  return table;
}

// Selection exposes every exact BRep edge, including tangent boundaries and seams.
// Round tools retain their narrower list and handle frames. Like edgeRecords, the records' arrays are copies.
function selectionEdgeRecords(body, table, roundable) {
  const byKey = new Map(roundable.map(edge => [edge.key, edge]));
  const found = new Map();
  table.edges.forEach(({ a, m, b, sa, kind, circle, points }, index) => {
    const key = edgeKey(body.id, a, m, b);
    if (found.has(key)) return;
    // A roundable edge keeps its own record (and samples); only the others have samples of their own here.
    const record = byKey.get(key) ?? { key, body: body.id, a: [...a], m: [...m], b: [...b], points: [...points], moved: Boolean(body.moved), roundable: false };
    // `index`, `n`, `sa` and `circle` let Move and Align reference this exact edge (move-refs.js, move-kernel.js edgeReferenceData).
    found.set(key, { ...record, index, n: table.edges.length, sa, ...(circle ? { circle: { center: [...circle.center], axis: [...circle.axis], radius: circle.radius } } : {}), ...(kind === 'LINE' ? { line: true } : {}) });
  });
  return [...found.values()];
}

// The records' arrays are copies: the table (whose values may be shared with the record cache, frozen) stays as it was made.
function edgeRecords(body, table) {
  return table.roundable.map(({ a, m, b, d, frame, faceIndices, points }) => (
    { key: edgeKey(body.id, a, m, b), body: body.id, a: [...a], m: [...m], b: [...b], d: [...d], u: frame.u.map((side) => [...side]), k: frame.k, convex: frame.convex, ...(frame.rimRoom ? { rimRoom: [...frame.rimRoom] } : {}), points: [...points], moved: Boolean(body.moved), faces: [...faceIndices], curve: frame.kind }));
}

// Reads the faces the builder made from `shape` (or from `edge`) and marks them as this round's.
function collectMarks(feature, list, marks) {
  while (list.Size() > 0) {
    const generated = cast(list.First());
    if (generated instanceof Face) marks.push({ round: feature.id, type: generated.geomType, center: generated.center.toTuple() });
    list.RemoveFirst();
  }
  list.delete();
}

// The faces the builder made from an edge (a list it hands over), as Faces the caller frees.
function generatedFaces(list) {
  const faces = [];
  while (list.Size() > 0) { const generated = cast(list.First()); if (generated instanceof Face) faces.push(generated); else generated.delete(); list.RemoveFirst(); }
  list.delete();
  return faces;
}

// What the interface needs to put the two handles of an edge back on the model later (see roundFrames).
const frameMark = (feature, index, item) => ({
  round: feature.id, type: 'edge-frame', center: item.m, edge: index,
  frame: { u: item.frame.u, k: item.frame.k, convex: item.frame.convex },
});

const roundWord = (feature) => (feature.kind === 'chamfer' ? 'distance' : 'radius');

// A fillet whose two sizes differ: cut the exact elliptical tools (round-elliptic.js) out of the body on outside edges,
// fuse the exact elliptical fills to it on inside edges, edge by edge.
function ellipticRound(feature, target, picked) {
  const oc = getOC();
  const tools = [];
  let current = target.shape;
  let intermediate = false;
  // The blend faces made so far, followed through every later cut or fuse (a later edge can trim an earlier blend).
  let blends = [];
  let bodyFaces = null;
  try {
    for (const item of picked) {
      const unsupported = ellipticSupport(item.frame);
      if (unsupported) throw new Error(unsupported);
      let ends = [];
      if (!item.frame.convex) {
        bodyFaces ??= target.shape.faces;
        ends = ellipticEnds(item.frame, bodyFaces);
      }
      try {
        tools.push(buildEllipticTool(item.frame, feature.size * item.frame.k, feature.size2 * item.frame.k, ends));
      } catch (error) {
        // A size that runs past its face: say which one, and how large it can be there.
        if (error?.reach) throw new Error(reachMessage(error.reach, [feature.size, feature.size2], item.frame.k, picked.length === 1 ? 'this edge' : 'one of these edges', error.reason));
        throw error;
      }
    }
    for (const { tool, blend, fill } of tools) {
      const cutter = fill ? new oc.BRepAlgoAPI_Fuse(current.wrapped, tool.wrapped) : new oc.BRepAlgoAPI_Cut(current.wrapped, tool.wrapped);
      let solid;
      try {
        cutter.Build();
        if (!cutter.IsDone()) throw new Error('The cut did not finish.');
        const result = cast(cutter.Shape());
        const followed = [];
        for (const earlier of blends) {
          const list = cutter.Modified(earlier.wrapped);
          if (list.Size() > 0) {
            while (list.Size() > 0) { const face = cast(list.First()); if (face instanceof Face) followed.push(face); list.RemoveFirst(); }
          } else if (!cutter.IsDeleted(earlier.wrapped)) {
            followed.push(earlier);
          }
          list.delete();
        }
        const made = cutter.Modified(blend.wrapped);
        if (made.Size() === 0 && !cutter.IsDeleted(blend.wrapped)) followed.push(blend);
        while (made.Size() > 0) { const face = cast(made.First()); if (face instanceof Face) followed.push(face); made.RemoveFirst(); }
        made.delete();
        blends = followed;
        const solids = solidsOf(result);
        if (solids.length !== 1 || !(measureVolume(solids[0]) > EMPTY_VOLUME)) { free(solids); throw new Error('The sizes are too large for this edge.'); }
        solid = solids[0];
      } finally {
        cutter.delete();
      }
      if (intermediate) current.delete();
      current = solid;
      intermediate = true;
    }
    // A fill ends flush on the face that closes each end of its edge, and its flat sides lie on the edge's faces: merge those
    // pieces with the faces they continue (keeping the body's own split lines), as OpenCascade's own fillet would end.
    if (intermediate && tools.some(({ fill }) => fill)) {
      const points = blends.map((face) => ({ type: face.geomType, at: facePoints(face, 1)[0]?.p })).filter((blend) => blend.at);
      const merged = unify(current, splitLines(target.shape));
      const solids = solidsOf(merged);
      merged.delete();
      if (solids.length !== 1 || !(measureVolume(solids[0]) > EMPTY_VOLUME)) { free(solids); throw new Error('The sizes are too large for this edge.'); }
      current.delete();
      current = solids[0];
      const faces = current.faces;
      // The blend faces of the merged body: those that hold a point of a blend face made above.
      blends = faces.filter((face) => points.some(({ type, at }) => face.geomType === type && pointDistance(face, at).value < 1e-6));
      free(faces.filter((face) => !blends.includes(face)));
    }
  } catch (error) {
    if (intermediate) current.delete();
    // Not one solid: the two sizes together do not fit; name them, since only they can be changed.
    const crowd = picked.length === 1 ? 'this edge' : 'these edges';
    const mm = (value) => String(Math.round(value * 1000) / 1000);
    const sizes = `Radius A (${mm(feature.size)} mm) with Radius B (${mm(feature.size2)} mm)`;
    const text = error instanceof Error ? error.message : '';
    throw failure(feature, text === 'The sizes are too large for this edge.' ? `${sizes} is too large for ${crowd}: the result would not be one solid. Try a smaller Radius A or Radius B.` : text || 'These sizes cannot be built for this edge; use smaller ones.');
  } finally {
    tools.forEach(({ tool }) => tool.delete());
    if (bodyFaces) free(bodyFaces);
  }
  // As on every route, the result must be sound (round-check.js): one solid, material removed on outside edges and added on inside
  // ones, valid blend faces (they are followed through the cuts above, not told apart per edge).
  const why = timed('round:check', () => roundCheck(target.shape, current, { items: picked }))
    ?? (blends.every((face) => isValidShape(face)) ? null : roundAccepts(feature, 'OpenCascade made an invalid blend face', target.shape, current, picked));
  if (why) {
    current.delete();
    const mm = (value) => String(Math.round(value * 1000) / 1000);
    throw failure(feature, `Radius A (${mm(feature.size)} mm) with Radius B (${mm(feature.size2)} mm) is too large for ${picked.length === 1 ? 'this edge' : 'these edges'}: ${why}.`);
  }
  const marks = blends.map((face) => ({ round: feature.id, type: face.geomType, center: face.center.toTuple() }));
  if (!marks.length) {
    current.delete();
    throw failure(feature, 'The elliptical blend was not created; use smaller sizes.');
  }
  if (tools.some((tool) => tool.held)) marks.push({ type: 'round-note', round: feature.id, note: 'rim', center: picked[0].m });
  return { shape: current, marks };
}

// Fillets or chamfers the named edges of one body (see round.js): one size or two (a chamfer with two distances, a fillet
// with an elliptical section), a chamfer at a distance and angle, a fillet whose radius varies linearly along each edge or is
// given as a chord length, and several edge sets with their own sizes, all in one feature. The faces the operation makes are
// recorded as marks so the interface can tell which round a clicked face belongs to.
// Each stored edge is found by its persistent name first (its two faces' names, topology-names.js resolveEdge) when both the
// reference and the body's faces have names, and by its exact coordinates otherwise, as it always was. `faceNames`: the names of
// the faces of the shape `found` was bound to, or null. Each group's `labels` are the blend names of its picked edges
// (`<set>.<edge>`: the first stored reference that found the edge).
function pickRoundEdges(feature, found, sets, frames, offset = 0, faceNames = null, setOffset = 0) {
  const groups = [];
  const edges = faceNames ? found.map((item) => ({ m: item.m, faces: item.faceIndices })) : null;
  // With the names the version before the face edits gave them, and those version 22 gave them, where they differ (a face has names
  // this version alone gives).
  const { names, prior, main } = faceNames ? edgeNamesWithPrior(edges, faceNames) : { names: null, prior: null, main: null };
  let index = offset;
  sets.forEach((set, setIndex) => {
    const picked = [], labels = [];
    set.edges.forEach((reference, edgeIndex) => {
      const match = resolveEdge(reference, found, names, edgeMatches, { prior, main });
      if (!match) throw failure(feature, 'An edge this rounding sits on no longer exists. Edit the feature and select the edges again.');
      const item = found[match.index];
      if (!picked.includes(item) && !groups.some((group) => group.picked.includes(item))) {
        picked.push(item);
        labels.push(`${setIndex + setOffset}.${edgeIndex}`);
        frames.push(frameMark(feature, index, item));
      }
      index++;
    });
    groups.push({ set, picked, labels });
  });
  return groups;
}
// Radius from a chord length: the blend between faces whose normals turn by phi spans 2 r sin(phi / 2). The faces must meet at
// one angle all along the edge, or the radius would vary.
function chordRadius(feature, item, chord) {
  const angles = [0.15, 0.5, 0.85].map((at) => {
    const point = item.edge.pointAt(at);
    try {
      const [n1, n2] = item.frame.faces.map((face) => unit3(face.normalAt(point).toTuple()));
      return Math.acos(Math.max(-1, Math.min(1, dot3(n1, n2))));
    } finally { point.delete(); }
  });
  if (Math.max(...angles) - Math.min(...angles) > 1e-6) throw failure(feature, 'Chord Length needs faces that meet at one angle along the whole edge; use Constant or Variable radius here.');
  return chord / (2 * Math.sin(angles[1] / 2));
}
// Which end of the OCCT edge is the stored end `a` (a variable radius starts there).
const startsAtA = (item) => { const start = item.edge.startPoint.toTuple(); return Math.hypot(...start.map((value, axis) => value - item.a[axis])) <= Math.hypot(...start.map((value, axis) => value - item.b[axis])); };

// A round result the stricter checks fail (`why`): on a step rebuilt from the document it is kept when it is one solid, valid for
// OpenCascade's analyser on the whole body, with its volume moved the right way (no reason left); on the step being edited the
// reason stands. `items`: the picked edges. -> the reason, or null.
function roundAccepts(feature, why, before, result, items) {
  if (!why || editedFeatures.has(feature.id)) return why;
  return timed('round:check', () => roundCheck(before, result, { items, full: true })) ? why : null;
}

function roundBodies(feature, bodies) {
  const target = bodies.find((body) => body.id === feature.body);
  if (!target) throw failure(feature, `Body ${feature.body} no longer exists.`);
  const word = roundWord(feature);
  const sets = roundSets(feature);
  const extended = new Set();
  const elliptic = (set) => feature.kind === 'fillet' && (extended.has(set) || (set.size2 !== undefined && set.size2 !== set.size));
  const frames = [];
  const marks = [];
  let shape = target.shape;
  let owned = false;
  const bound = [];
  // The input's edges, with handles on its shape (bindEdgeTable); the table is the one its display was (or will be) made with.
  const bind = (table, of) => { const item = bindEdgeTable(table, of); bound.push(item); return item.found; };
  // The names of the faces of `shape` as the round goes (topology-names-kernel.js), or null.
  let faceNames = null;
  try {
    const table = edgeTableOf(shape, target.display);
    const found = bind(table, shape);
    faceNames = namesOf(target);
    if (faceNames && faceNames.length !== table.faceCount) faceNames = null;
    const all = pickRoundEdges(feature, found, sets, frames, 0, faceNames);
    // A linked fillet crossing a rim also needs the constrained section. Keep
    // normal equal-radius chains on the native rolling-ball builder.
    if (feature.kind === 'fillet' && radiusTypeOf(feature) === 'constant') {
      for (const { set, picked } of all) {
        if (picked.length !== 1) continue;
        const { rimRoom, k } = picked[0].frame;
        if (rimRoom && set.size * k > Math.min(...rimRoom) + 1e-7) extended.add(set);
      }
    }
    const plain = all.filter((group) => !elliptic(group.set));
    const total = all.reduce((sum, group) => sum + group.picked.length, 0);
    const crowd = total === 1 ? 'this edge' : 'these edges';
    const tooLarge = (why) => failure(feature, `The ${word} is too large for ${crowd}: ${why}${/[.!?]$/.test(why) ? '' : '.'}`);
    // Sizes no route can make sound (round-check.js): fillets whose blends would overlap across a face, or whose arc would cross the
    // axis of a circular edge.
    if (feature.kind === 'fillet' && radiusTypeOf(feature) !== 'variable') {
      const sized = all.flatMap(({ set, picked }) => picked.map((item) => {
        const r = radiusTypeOf(feature) === 'chord' ? chordRadius(feature, item, set.size) : set.size;
        const r2 = elliptic(set) ? set.size2 ?? r : r;
        return { item, radius: r, plain: !elliptic(set), setbacks: [r * item.frame.k, r2 * item.frame.k], per: [item.frame.k, item.frame.k * r2 / r] };
      }));
      // Plain sets only: two-size fillets are cut one set at a time by ellipticRound, which can make a sound body where their
      // blends cross (a ridge), and a round that built before must still build.
      const plainSized = sized.filter((entry) => entry.plain);
      const refused = timed('round:precheck', () => blendOverlap(plainSized) ?? plainSized.map((entry) => arcPastAxis(entry.item, entry.radius)).find(Boolean));
      if (refused) throw tooLarge(refused.message);
    }
    if (plain.length) {
      const oc = getOC();
      const chamfer = chamferTypeOf(feature), radius = radiusTypeOf(feature);
      const builder = feature.kind === 'chamfer'
        ? new oc.BRepFilletAPI_MakeChamfer(shape.wrapped)
        : new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
      let built = null;
      let builtNames = null;
      // Constant (or chord) fillets can be rebuilt by round-ends.js when OpenCascade only fails to close an open end.
      const entries = [];
      for (const { set, picked, labels } of plain) picked.forEach((item, at) => entries.push({ item, set, name: `${feature.id}:blend:${labels[at]}` }));
      const radiusOf = ({ item, set }) => (radius === 'chord' ? chordRadius(feature, item, set.size) : set.size);
      let recovered = null;
      let unsound = null;
      try {
        for (const { set, picked } of plain) {
          for (const item of picked) {
            const faceA = item.frame.faces[0].wrapped;
            if (chamfer === 'angle') builder.AddDA(set.size, set.angle * Math.PI / 180, item.edge.wrapped, faceA);
            else if (chamfer === 'two' || (chamfer && set.size2 !== undefined && set.size2 !== set.size)) builder.Add(set.size, set.size2, item.edge.wrapped, faceA);
            else if (chamfer) builder.Add(set.size, item.edge.wrapped);
            else if (radius === 'variable') { const [r1, r2] = startsAtA(item) ? [set.size, set.endSize] : [set.endSize, set.size]; builder.Add(r1, r2, item.edge.wrapped); }
            else if (radius === 'chord') builder.Add(chordRadius(feature, item, set.size), item.edge.wrapped);
            else builder.Add(set.size, item.edge.wrapped);
          }
        }
        // OpenCascade always takes the whole chain of tangent edges into a contour; with Tangent Chain off that is refused.
        if (feature.chain === false && typeof builder.NbEdges === 'function') {
          let chained = 0;
          for (let contour = 1; contour <= builder.NbContours(); contour++) chained += builder.NbEdges(contour);
          if (chained > plain.reduce((sum, group) => sum + group.picked.length, 0)) throw new Error('chain');
        }
        built = cast(builder.Shape());
        if (!builder.IsDone()) throw new Error('not done');
        // OpenCascade's word that it is done is not enough: the result must be sound (round-check.js).
        const items = entries.map((entry) => entry.item);
        const blends = items.map((item) => generatedFaces(builder.Generated(item.edge.wrapped)));
        try { unsound = timed('round:check', () => roundCheck(shape, built, { items, blends })); } finally { blends.flat().forEach((face) => face.delete()); }
        // Only the stricter checks failed: a rebuilt step keeps the result (unsound becomes null); the edited step is refused with
        // the reason, not rerouted, so what it commits is what every later rebuild of it gives.
        if (unsound && !timed('round:check', () => roundCheck(shape, built, { items, full: true }))) {
          if (editedFeatures.has(feature.id)) throw tooLarge(unsound);
          unsound = null;
        }
        if (unsound) throw new Error('unsound');
        for (const { picked } of plain) for (const item of picked) collectMarks(feature, builder.Generated(item.edge.wrapped), marks);
        // The faces' names through the round, and each blend named after the stored edge it rounds.
        try {
          const generated = plain.flatMap(({ picked, labels }) => picked.map((item, at) => ({ shape: item.edge, name: `${feature.id}:blend:${labels[at]}` })));
          builtNames = historyNames(builder, [{ shape, names: faceNames }], built, generated);
        } catch { builtNames = null; }
      } catch (error) {
        if (built) built.delete();
        built = null;
        if (error?.message === 'chain') throw failure(feature, 'Tangent Chain is off, but an edge continues tangentially into others and OpenCascade always blends the whole tangent chain. Turn Tangent Chain on or pick edges that end at a corner.');
        if (error?.message?.startsWith('OCCT ')) throw error;
        const constant = feature.kind === 'fillet' && (radius === 'constant' || radius === 'chord');
        let sized = null;
        try { sized = constant ? entries.map((entry) => ({ item: entry.item, radius: radiusOf(entry) })) : null; } catch { sized = null; }
        // Only the open ends failed: the blends themselves were computed (see round-ends.js).
        let faulty = [];
        let contours = 1;
        try {
          contours = builder.NbFaultyContours();
          for (let index = 1; index <= builder.NbFaultyVertices(); index++) {
            const point = oc.BRep_Tool.Pnt(builder.FaultyVertex(index));
            faulty.push([point.X(), point.Y(), point.Z()]);
            point.delete();
          }
        } catch { faulty = []; }
        if (sized && !unsound && !contours && faulty.length) {
          try { recovered = filletOpenEnds(shape, found, sized, faulty, feature); } catch { recovered = null; }
          if (recovered) {
            const why = roundCheck(shape, recovered.shape, { items: sized.map((entry) => entry.item) });
            if (why) { recovered.shape.delete(); recovered = null; }
          }
        }
        // Built another exact way where the geometry allows it (round-sweep.js): a chamfer that runs on past a neighbouring face, a
        // full round, a fillet whose contact line leaves a face.
        if (!recovered && (constant || chamfer)) {
          const bodyFaces = shape.faces;
          try {
            const swept = entries.map((entry) => ({ item: entry.item, name: entry.name, ...sweepSetbacks(feature, entry.item, entry.set, radiusOf(entry)) }));
            recovered = timed('round:sweep', () => sweepRound(shape, swept, { faces: bodyFaces, feature, names: faceNames, strict: editedFeatures.has(feature.id) }));
          } catch (failed) {
            if (failed instanceof SweepUnsupported) { /* OpenCascade's answer stands */ } else {
              let measured = null;
              try { measured = (failed?.faceWidth || failed?.stray) && sized ? sizeLimitMessage(sized, word, bodyFaces, { most: true }) : null; } catch { measured = null; }
              // A fillet that would cut into another face past a narrow one: where, and the size that ends on that face.
              if (failed?.stray) throw tooLarge(measured ? `${failed.message}: ${measured}` : `${failed.message}. Use a smaller ${word}.`);
              throw tooLarge(measured || failed?.message || 'it cannot be built');
            }
          } finally { free(bodyFaces); }
        }
        if (!recovered && unsound) throw tooLarge(unsound);
        if (!recovered) {
          let limit = null;
          const bodyFaces = shape.faces;
          // Measured only where the setback is known: constant (or chord) fillets, and equal-distance chamfers.
          const measured = sized ?? (chamfer === 'equal' ? entries.map((entry) => ({ item: entry.item, radius: entry.set.size, need: entry.set.size })) : null);
          try { limit = measured && sizeLimitMessage(measured, word, bodyFaces); } catch { limit = null; } finally { free(bodyFaces); }
          throw failure(feature, limit ? `The ${word} is too large for ${crowd}: ${limit}` : `The ${word} is too large for ${crowd}, or ${total === 1 ? 'it' : 'they'} cannot be ${feature.kind === 'chamfer' ? 'chamfered' : 'filleted'} by OpenCascade.`);
        }
      } finally {
        builder.delete();
      }
      if (recovered) {
        // Checked in round-ends.js (one valid solid, every picked blend present, no completion blend left) or round-sweep.js, and above.
        // round-sweep.js names the faces through its Booleans (the blends after their edges); round-ends.js does not name them (yet):
        // the body is unnamed after it.
        shape = recovered.shape;
        marks.push(...recovered.marks);
        // A fillet run past a face beside its edge ends at a sharp edge there: the round panel says so while this size is shown.
        if (recovered.cliff) marks.push({ round: feature.id, type: 'round-note', note: 'cliff', center: entries[0].item.m });
        faceNames = recovered.names ?? null;
      } else {
        const solids = built.solids;
        if (solids.length !== 1 || !(measureVolume(solids[0]) > EMPTY_VOLUME)) {
          free(solids);
          built.delete();
          throw failure(feature, `The ${word} is too large for ${crowd}.`);
        }
        try { faceNames = builtNames ? sameFaceNames(built, builtNames, solids[0]) : null; } catch { faceNames = null; }
        built.delete();
        shape = solids[0];
      }
      owned = true;
    }
    // Two-size fillets are cut one set at a time from what the plain sets left, finding their edges again by position.
    for (const group of all.filter((item) => elliptic(item.set))) {
      const again = owned ? pickRoundEdges(feature, bind(computeEdgeTable(shape), shape), [group.set], [], 0, faceNames)[0].picked : group.picked;
      const result = ellipticRound({ ...feature, size: group.set.size, size2: group.set.size2 ?? group.set.size }, { shape }, again);
      if (owned) shape.delete();
      shape = result.shape;
      owned = true;
      marks.push(...result.marks);
      // A two-size fillet's cuts are not followed by name (yet): the body is unnamed after it.
      faceNames = null;
    }
  } catch (error) {
    if (owned) shape.delete();
    throw error;
  } finally { bound.forEach((item) => item.release()); }
  target.shape.delete();
  const names = faceNames && owned ? namedRecord(shape, faceNames) : undefined;
  return bodies.map((body) => (body === target ? { id: body.id, shape, moved: body.moved, marks: [...(body.marks ?? []), ...marks, ...frames], ...(names ? { names } : {}) } : body));
}

// The round a face was made by: the mark of its surface type at its centre (both read once per face by displayBody).
const roundOf = (type, center, marks = []) => marks.find((mark) => mark.type === type &&
  mark.center.every((value, axis) => Math.abs(value - center[axis]) <= MARK_MATCH))?.round ?? null;
// The surface types surfaceAxis describes (it is null for every other face).
const AXIAL_SURFACES = new Set(['CYLINDRE', 'CONE', 'TORUS', 'SPHERE']);

// ---- Solid patterns ---------------------------------------------------------------
// Always receive the complete prefix, even when the outer evaluator resumes a
// checkpoint. Feature tools are made at their own timeline position, from the
// bodies that step saw (stepFacts), never inferred from the final mesh or from
// the stock left after a cut.
const clonePatternBody = (body) => ({ ...body, shape: body.shape.clone(), marks: structuredClone(body.marks ?? []) });
function clonePatternBodies(bodies) {
  const result = [];
  try {
    for (const body of bodies) result.push(clonePatternBody(body));
    return result;
  } catch (error) { free(result.map(b => b.shape)); throw error; }
}
// Every body a pattern step hands on carries the step's layout (`metadata`: { id, instances }).
const withPatternLayout = (body, metadata) => ({ ...body, patterns: [...(body.patterns ?? []).filter(p => p.id !== metadata.id), metadata] });
// What a pattern step (with applyFeature) makes of a body it leaves alone: a new handle on its shape with the step's layout. Step
// reuse makes such bodies again this way (step-reuse.js); `inputs` are the step's input bodies.
const patternKept = (body, metadata, inputs) => withLayouts(withPatternLayout(clonePatternBody(body), metadata), inputs, layoutsOf(inputs));
// A pattern instance's shape: the source carried by the instance's transform (a location when it only translates; located-shape.js);
// the source is not consumed.
const transformedPatternShape = (shape, transform) => movedShape(shape, patternMotion(transform));
// A Bodies-pattern copy is drawn with its source's display record (tessellation, volume, face and edge records) carried through the
// copy's rigid transform (moved-display.js transformedDisplay) instead of tessellating and reading every face and edge of each copy
// from OCCT again: that was most of a many-instance preview after the coincidence test. Every evaluation (preview, Apply, open, a
// cached or cold replay) draws a copy this way, so they all agree. The source's own record is made by the pattern step, once (the
// record the source is drawn with too); a copy's record is filled when the copy is drawn (displayBody), so a copy a later step
// consumes costs nothing more. A source drawn only provisionally (a Move preview's carried record) gives its copies carried records,
// which any exact evaluation rebuilds by tessellation, as it does the source's. Exact solids only, whatever made them: a body with
// no kind and a `kind: 'solid'` body (an imported STEP / BRep solid, a linked or library part, a fastener, a mesh converted to a
// solid) are drawn by the same displayBody path, so the carried record is the one tessellating the copy gives (to rounding). Surface
// and mesh bodies never get here (a pattern refuses them); null for them, and when there is no record.
// A Move's copy is drawn the same way (moveBodies), from its source's record carried through the Move.
// `setPatternInstancing(false)` (tests only; the app never calls it) tessellates every copy instead, the record a carried one is
// compared with (tests/pattern-instances.test.js, tests/located-shape.test.js).
let patternInstancing = true;
export function setPatternInstancing(on = true) { patternInstancing = on !== false; }
function sourceDisplay(body) {
  if (!patternInstancing || (body.kind && body.kind !== 'solid') || !body.shape) return null;
  try { const display = displayBody(body); return display?.mesh ? display : null; } catch { return null; }
}
// Fill a copy's record from its source's; false (and the copy is tessellated) when that record is a provisional one here.
function instanceDisplay(display, id) {
  const { source, transform, move } = display.instance;
  delete display.instance;
  if (!source?.mesh || (source.carried && !carryDisplays)) return false;
  const made = timed('pattern:instances', () => transformedDisplay(source, move ? rigidMaps(move) : patternMaps(transform), id));
  Object.assign(display, made);
  if (timing) timing.instanced = (timing.instanced ?? 0) + 1;
  return true;
}
// Boundary Fill: the cells the tools enclose (boundary-kernel.js), reported for the panel; the chosen ones are filled with the
// step's operation (New Body: one body per separate piece). With no cell chosen yet nothing changes.
function boundaryBodies(feature, bodies) {
  const fail = (what) => failure(feature, what);
  const { cells } = boundaryCells(feature, bodies.filter((body) => body.shape), fail);
  boundaryReports.set(feature.id, reportCells(feature, cells));
  try {
    if (!feature.cells.length) return bodies;
    const chosen = chosenCells(feature, cells, fail);
    let tool = chosen[0].solid.clone();
    for (const cell of chosen.slice(1)) { const next = tool.fuse(cell.solid); tool.delete(); tool = next; }
    if (feature.operation !== 'new') return applyOperation(feature, tool, bodies);
    const pieces = solidsOf(tool);
    return [...bodies, ...pieces.map((shape, index) => ({ id: index ? `${feature.id}.${index + 1}` : feature.id, shape }))];
  } finally { free(cells.map((cell) => cell.solid)); }
}
// Rib and Web: the exact wall grown from the sketch curves to the bodies (rib-kernel.js), joined to the bodies it meets.
function ribBodies(feature, bodies, history) {
  const source = history.find((item) => item.id === feature.sketch && isSketch(item));
  if (!source?.plane) throw failure(feature, 'The sketch of the curves no longer exists.');
  const sketch = liveSketch(source);
  const tool = ribTool(feature, { ...sketch, plane: source.plane }, bodies.filter((body) => body.shape), (what) => failure(feature, what));
  return join(feature, tool, bodies);
}
// Steps a Features pattern repeats by their exact material change (see featurePatternTools).
const DELTA_REPLAY = {
  round: (feature, bodies) => roundBodies(feature, bodies),
  face: (feature, bodies) => editFaceOfBody(feature, bodies),
  'offset-face': offsetFaceBodies,
  'delete-face': deleteFaceBodies,
  'replace-face': replaceFaceBodies,
  'move-face': moveFaceBodies,
  draft: draftBodies,
  rib: (feature, bodies, history) => ribBodies(feature, bodies, history),
  'boundary-fill': (feature, bodies) => boundaryBodies(feature, bodies),
  web: (feature, bodies, history) => ribBodies(feature, bodies, history),
};
// The face edits among them: they find their faces by index and centre (or a primitive's face), and the names of their result are
// all the copies' names are for. The replay keeps only the material a step adds and removes and its marks, so a face edit's copies
// are handed on unnamed (naming them costs exact distances on every face; a step on an unnamed body names nothing). A Fillet's copies
// keep their names: it finds its edges by them.
const UNNAMED_REPLAY = new Set(['face', 'offset-face', 'delete-face', 'replace-face', 'move-face', 'draft']);
// The copies of `bodies` a Features pattern replays `feature` on (each with its own shape and marks).
export function deltaReplayInput(feature, bodies) {
  const input = clonePatternBodies(bodies);
  return UNNAMED_REPLAY.has(feature.type) ? input.map(({ names: _unused, ...body }) => body) : input;
}
const PATTERN_SOURCE_LABELS = { round: 'This fillet or chamfer', face: 'This face edit', 'offset-face': 'Offset Face', 'delete-face': 'Delete Face', 'replace-face': 'Replace Face', 'move-face': 'Move Face', draft: 'Draft', mirror: 'This Mirror', rib: 'This Rib', web: 'This Web', 'boundary-fill': 'This Boundary Fill' };
const patternSourceLabel = (feature) => PATTERN_SOURCE_LABELS[feature.type] ?? feature.type;
// Each tool shape carries the names of its faces where the step names them (`toolNames`: by face index, as the step's own tool is named:
// a primitive's, an Extrude's caps and sides, a Combine's tool bodies', a dress-up's material change after the faces it came from), so
// each instance can name its copy (topology-names.js instanceNames).
function featurePatternTools(feature, bodies, history = []) {
  feature = asNewBody(feature);
  let make = (shapes, targetIds = null, names = []) => ({ operation: feature.operation, shapes: shapes.map((shape, i) => ({ shape, seed: i ? `${feature.id}.${i + 1}` : feature.id, ...(names[i] ? { toolNames: names[i] } : {}) })), targetIds, affected: [] });
  // Extrude and primitive Intersect leave bodies the tool misses alone, unlike Combine (which only names its target).
  if (BUILDERS[feature.type]) { const tool = BUILDERS[feature.type](feature); return { ...make([tool], null, [primitiveNames(feature, tool)]), keepOthers: true }; }
  // An Extrude that lists its participating bodies repeats onto those bodies only (followed through lineage, like any targets),
  // and a Join keeps the same body's identity (targetScope).
  if (isExtrude(feature) || isProfileExtrude(feature)) {
    const scope = targetScope(feature);
    const plain = make;
    make = (shapes, _targets, names) => ({ ...plain(shapes, feature.targets ?? null, names), ...(scope.keep ? { keep: scope.keep } : {}) });
  }
  if (isExtrude(feature)) {
    const named = [];
    const tools = faceExtrusionTools(feature, bodies, history, named);
    // A mixed Extrude repeats its faces' and its profiles' tools together.
    if (isMixedExtrude(feature)) {
      try { const profiled = profileStepTools(feature, bodies, history); tools.push(...profiled.tools); named.push(...profiled.names); } catch (error) { free(tools); throw error; }
    }
    if (tools.length > 1 && (feature.operation === 'cut' || feature.operation === 'intersect')) {
      // Several faces cut (or intersect) as one aggregate tool, like extrudeFace.
      let merged;
      try { merged = fuseAllNamed(tools, named); } catch (error) { free(tools); throw error; }
      const shape = merged.owned ? merged.shape : tools[0].clone();
      free(tools);
      return { ...make([shape], null, [merged.names]), keepOthers: true };
    }
    return { ...make(tools, null, named), keepOthers: true };
  }
  if (isProfileExtrude(feature)) {
    const available = feature.profiles.length ? profilesOf(liveSketch(feature.source)) : [];
    let tools = [];
    try {
      const { profiles: chosen, missing, error: lost } = pickProfiles(available, feature.profiles);
      if (missing) throw failure(feature, lost ?? `Profile ${missing} no longer exists.`);
      tools = profileTools(feature, chosen, bodies, history);
      // The tools' faces named as the step names them (profileStepTools).
      const segments = chosen.flatMap((profile) => (profile.parts ?? [profile]).flatMap((part) => [part.outer, ...part.holes]).flatMap((loop) => loop.segments));
      const names = tools.map((tool) => extrudeNames(feature.id, tool, feature.source.plane, extrudeSign(feature), segments));
      if (feature.operation === 'cut' || feature.operation === 'intersect') {
        // Repeat the selected profiles as one Cut, just like extrudeProfiles:
        // an individual profile may miss while the aggregate removes material.
        const merged = fuseAllNamed(tools, names);
        const shape = merged.owned ? merged.shape : tools[0].clone();
        free(tools); tools.length = 0;
        return { ...make([shape], null, [merged.names]), keepOthers: true };
      }
      return make(tools, null, names);
    } catch (error) { free(tools); throw error; }
  }
  if (isForm(feature)) {
    // Revolve, Sweep and Loft repeat their exact tool solids, like a profile Extrude (Cut / Intersect as one aggregate tool).
    let tools = [];
    try {
      tools = formTools(feature, formContext(feature, bodies, history));
      if (feature.operation === 'cut' || feature.operation === 'intersect') {
        const merged = fuseAll(tools);
        const shape = merged.owned ? merged.shape : tools[0].clone();
        free(tools); tools.length = 0;
        return { ...make([shape]), keepOthers: true };
      }
      return make(tools);
    } catch (error) { free(tools); throw error; }
  }
  if (isPipe(feature)) {
    const tools = pipeTools(feature, formContext(feature, bodies, history));
    if (feature.operation === 'cut' || feature.operation === 'intersect') return { ...make(tools), keepOthers: true };
    return make(tools);
  }
  if (isHole(feature)) {
    // A hole repeats its exact removed material (bore, counterbore or countersink, drill point and any modeled thread grooves) and
    // its cosmetic thread records, not a re-evaluation at the new place.
    const input = clonePatternBodies(bodies);
    let output = input;
    const removed = [];
    try {
      output = holeBodies(feature, input, history);
      for (const before of bodies) {
        const after = output.filter(b => b.id === before.id || (b.lineage ?? []).includes(before.id));
        if (!after.length) { removed.push(before.shape.clone()); continue; }
        let rest = before.shape.clone();
        for (const piece of after) { const next = rest.cut(piece.shape); rest.delete(); rest = next; }
        if (measureVolume(rest) > EMPTY_VOLUME) removed.push(rest); else rest.delete();
      }
      if (!removed.length) throw failure(feature, 'The hole removes no material.');
      const union = fuseAll(removed);
      const shape = union.owned ? union.shape : removed[0].clone();
      const threads = output.flatMap(b => (b.threads ?? []).filter(t => t.id === feature.id));
      return { operation: 'cut', shapes: [{ shape, seed: feature.id }], targetIds: null, affected: [], keepOthers: true, threads };
    } finally { free(removed); free(output.map(b => b.shape)); }
  }
  if (isCombine(feature)) {
    const shapes = [], names = [];
    try {
      for (const id of feature.tools) {
        const body = bodies.find(b => b.id === id);
        if (!body) throw failure(feature, `Body ${id} no longer exists.`);
        shapes.push(body.shape.clone());
        names.push(namesOf(body));
      }
      // Combine treats all selected tools as one operation; a late tool may
      // bridge a disconnected earlier one, so never Join them independently.
      const union = fuseAllNamed(shapes, names);
      const shape = union.owned ? union.shape : shapes[0].clone();
      free(shapes);
      return make([shape], [feature.target], [union.names]);
    } catch (error) { free(shapes); throw error; }
  }
  if (DELTA_REPLAY[feature.type] || isMirror(feature)) {
    // Dress-ups, the face steps and Mirror repeat their exact added and removed BRep material (Fusion's Identical compute): the
    // step runs once on a copy of the bodies before it, and each body's change is the exact Boolean difference of before and after.
    // Never an owning-body copy and never a triangulated approximation.
    const input = deltaReplayInput(feature, bodies);
    let output = input;
    const shapes = [];
    try {
      output = isMirror(feature) ? mirrorBodies(feature, input, history) : DELTA_REPLAY[feature.type](feature, input, history);
      for (const [at, before] of bodies.entries()) {
        const after = output.find(b => b.id === before.id);
        if (after === input[at]) continue; // untouched
        if (!after) throw failure(feature, `${patternSourceLabel(feature)} merges or removes a body, so its change cannot be repeated on its own: pattern the bodies instead.`);
        // Each change named after the faces it came from (the Boolean's history: a Fillet's blend faces by their blend names).
        for (const [operation, a, aNames, b, bNames] of [['cut', before.shape, namesOf(before), after.shape, namesOf(after)], ['join', after.shape, namesOf(after), before.shape, namesOf(before)]]) {
          const { shape: delta, names } = namedBoolean('cut', a, aNames, b, bNames);
          if (measureVolume(delta) > EMPTY_VOLUME) shapes.push({ shape: delta, seed: feature.id, operation, ...(names ? { toolNames: names } : {}) });
          else delta.delete();
        }
      }
      // Bodies the step made (Mirror of bodies as New Body) are repeated as new bodies.
      for (const [index, made] of output.filter(b => !bodies.some(prior => prior.id === b.id)).entries()) { const names = namesOf(made); shapes.push({ shape: made.shape.clone(), seed: index ? `${feature.id}.${index + 1}` : feature.id, operation: 'new', ...(names ? { toolNames: names } : {}) }); }
      if (!shapes.length) throw failure(feature, `${patternSourceLabel(feature)} adds or removes no material, so there is nothing to repeat.`);
      const marks = output.flatMap(b => (b.marks ?? []).filter(m => m.round === feature.id));
      return { operation: 'delta', shapes, targetIds: null, affected: [], marks };
    } catch (error) { free(shapes.map(s => s.shape)); throw error; }
    finally { free(output.map(b => b.shape)); }
  }
  if (feature.type === 'split-face') throw failure(feature, 'Split Face changes no material (it only divides faces), so it cannot be repeated by a Features pattern: split the faces of each instance, or pattern the body.');
  if (feature.type === 'scale') throw failure(feature, 'Scale resizes whole bodies about a point, so it cannot be repeated as a feature: pattern the scaled body instead.');
  if (feature.type === 'remove') throw failure(feature, 'Remove takes whole bodies out of the model, so it cannot be repeated as a feature.');
  throw failure(feature, `Unsupported feature pattern source ${feature.type}${feature.operation ? `/${feature.operation}` : ''}. Select primitive, Extrude, Combine, round, or face-edit operations.`);
}
// A later rigid Move carries the exact tools of the records it moves (a Create Copy move leaves its sources, so it carries nothing).
function carryRecords(pattern, records, feature, move) {
  for (const prior of records) {
    const touched = prior.affected.filter(id => feature.bodies.includes(id));
    if (!touched.length) continue;
    if (touched.length !== prior.affected.length) throw failure(pattern, 'A later Move only carries part of a selected operation; select an unambiguous operation group.');
    for (const item of prior.shapes) {
      item.shape = moveShape(item.shape, move);
    }
    if (prior.marks) prior.marks = prior.marks.map(mark => ({ ...mark, center: applyMove(move, mark.center) }));
  }
}
const touchesRecords = (records, move) => records.some((prior) => prior.affected.some(id => move.bodies.includes(id)));
function checkRecords(pattern, selected, seen, records) {
  const missing = [...selected].filter(id => !seen.has(id));
  if (missing.length) throw failure(pattern, `Feature ${missing.join(', ')} no longer exists before this pattern.`);
  if (!records.length) throw failure(pattern, 'A Move alone is not a modeling operation to pattern.');
}
// The exact tools of the pattern's selected steps, each made from the bodies its own step saw and carried by later Moves. The replay
// in progress recorded them as it passed those steps (replayStep, stepFacts); this copies them. `history` is the resolved document
// before the pattern (historyBefore), so its indices are the replay's.
function patternOperationRecords(pattern, history) {
  const selected = new Set(pattern.objects), seen = new Set(), records = [];
  const fallback = () => { free(records.flatMap(r => r.shapes.map(s => s.shape))); records.length = 0; return replayedOperationRecords(pattern, history); };
  try {
    for (let index = 0; index < history.length; index++) {
      const feature = history[index];
      const fact = stepFacts.get(index);
      if (fact && fact.id !== feature.id) return fallback();
      if (selected.has(feature.id)) {
        seen.add(feature.id);
        if (feature.type !== 'move') {
          if (!fact?.record && !fact?.failed) return fallback();
          if (fact.failed) throw rethrown(fact.error);
          records.push(copyFact(fact).record);
        }
      }
      if (feature.type === 'move' && !feature.copy && touchesRecords(records, feature)) {
        if (!fact?.move) return fallback();
        carryRecords(pattern, records, feature, fact.move);
      }
    }
    checkRecords(pattern, selected, seen, records);
    return records;
  } catch (error) { free(records.flatMap(r => r.shapes.map(s => s.shape))); throw error; }
}
// The same records rebuilt by replaying `history` from its first step: only for a source step the replay did not record (the step a
// profile-operation inference classifies, evaluate's inferProfileOperation).
function replayedOperationRecords(pattern, history) {
  const selected = new Set(pattern.objects), seen = new Set(), records = [];
  let bodies = [];
  try {
    for (let index = 0; index < history.length; index++) {
      const feature = history[index];
      let record = null;
      if (selected.has(feature.id)) {
        seen.add(feature.id);
        if (feature.type !== 'move') { record = featurePatternTools(feature, bodies, history.slice(0, index)); records.push(record); }
      }
      // Later rigid moves transport the selected operation's exact tools too.
      if (feature.type === 'move' && !feature.copy && touchesRecords(records, feature)) carryRecords(pattern, records, feature, effectiveMove(feature, bodies, history.slice(0, index)));
      const before = bodies;
      bodies = applyFeature(feature, bodies, history.slice(0, index));
      if (record) record.affected = bodies.filter(b => !before.includes(b)).map(b => b.id);
    }
    checkRecords(pattern, selected, seen, records);
    return records;
  } catch (error) { free(records.flatMap(r => r.shapes.map(s => s.shape))); throw error; }
  finally { free(bodies.map(b => b.shape)); }
}
// One repeated exact tool (Solid Pattern, Mirror Features) applied to the current bodies with its feature's own operation. `tool` is
// owned here; `newId()` names a New Body copy; `point` and `thread` carry the record's marks and cosmetic threads to the copy.
// `toolNames`: the names of the copy's faces (topology-names.js instanceNames), or null: a New Body copy carries them, a Join or Cut
// hands them to the faces of the result they come from.
function applyRepeatedTool(feature, record, item, tool, current, newId, point, thread, coincident = coincidentPatternBody, toolNames = null) {
  const operation = item.operation ?? record.operation;
  if (operation === 'new') {
    let id;
    try { id = newId(); } catch (error) { tool.delete(); throw error; }
    try {
      if (timed('pattern:coincidence', () => current.some(b => coincident(b.shape, tool)))) throw failure(feature, 'Geometrically coincident body instances.');
    } catch (error) { tool.delete(); throw error; }
    const names = namedRecord(tool, toolNames);
    return [...current, { id, shape: tool, moved: true, ...(names ? { names } : {}) }];
  }
  const scoped = record.targetIds ? current.filter(b => record.targetIds.includes(b.id) || record.targetIds.some(id => (b.lineage ?? []).includes(id))) : current;
  if (!scoped.length) { tool.delete(); throw failure(feature, 'The patterned operation target no longer exists.'); }
  let changed;
  if (operation === 'join') changed = join(feature, tool, scoped, toolNames, { keep: record.keep });
  else if (operation === 'intersect') {
    try { changed = record.keepOthers ? intersectBodies(feature, tool, scoped, current.map(b => b.id), toolNames) : intersectPatternBodies(feature, tool, scoped, current.map(b => b.id)); }
    finally { tool.delete(); }
  } else { try { changed = cut(feature, tool, scoped, current.map(b => b.id), toolNames); } finally { tool.delete(); } }
  changed = keepThreads(changed, scoped);
  // A tapped hole's cosmetic (or modeled) thread record goes with the copy into the body it cut.
  const threads = (record.threads ?? []).map(thread);
  changed = changed.map(b => scoped.includes(b) ? b : { ...b, moved: true, marks: [...(b.marks ?? []), ...(record.marks ?? []).map(mark => ({ ...mark, center: point(mark.center) }))],
    ...(threads.length ? { threads: [...(b.threads ?? []), ...threads.filter(t => threadInBody(t, b))] } : {}) });
  return record.targetIds ? [...current.filter(b => !scoped.includes(b)), ...changed] : changed;
}
// Does the thread's wall belong to this body? Its axis start lies within one radius of the body's material.
function threadInBody(thread, body) {
  const vertex = makeVertex(thread.origin);
  try {
    const tool = new (getOC()).BRepExtrema_DistShapeShape();
    try {
      tool.LoadS1(vertex.wrapped); tool.LoadS2(body.shape.wrapped);
      if (!tool.Perform() || tool.NbSolution() < 1) return false;
      return tool.Value() <= thread.radius * 1.001 + 1e-6;
    } finally { tool.delete(); }
  } finally { vertex.delete(); }
}
function intersectPatternBodies(feature, tool, bodies, allIds) {
  const next = [];
  const pending = [];
  const used = new Set(allIds);
  const allocate = base => {
    for (let i = 2; ; i++) { const id = `${base}.${i}`; if (!used.has(id)) { used.add(id); return id; } }
  };
  const toolBox = reachBox(tool);
  try {
    for (const body of bodies) {
      if (apart(toolBox, reachBox(body.shape))) continue; // no overlap: the body is not kept, as when the Boolean finds none
      const pieces = solidsOf(body.shape.intersect(tool)).filter(shape => {
        if (measureVolume(shape) > EMPTY_VOLUME) return true;
        shape.delete(); return false;
      });
      pending.push(...pieces);
      for (const [index, shape] of orderPieces(pieces).entries()) {
        next.push({ id: index ? allocate(body.id) : body.id, shape: simplified(shape), moved: true, marks: body.marks, lineage: [...new Set([body.id, ...(body.lineage ?? [])])] });
      }
    }
    if (!next.length) throw failure(feature, 'Intersect finds no overlap between the target and the transformed tools.');
    free(bodies.map(b => b.shape));
    return next;
  } catch (error) { free(pending); free(next.map(b => b.shape)); throw error; }
}
const exactBounds = (shape) => { const box = shape.boundingBox; try { return box.bounds; } finally { box.delete(); } };
// `bounds` and `volume` measure a shape; coincidenceCheck passes ones that measure each shape once.
function coincidentPatternBody(a, b, bounds = exactBounds, volume = measureVolume) {
  const aa = bounds(a), bb = bounds(b);
  if (!aa.every((p, i) => p.every((v, j) => Math.abs(v - bb[i][j]) < 1e-6))) return false;
  const av = volume(a), bv = volume(b);
  if (Math.abs(av - bv) > 1e-7 * Math.max(1, av)) return false;
  const common = a.intersect(b);
  try { return Math.abs(measureVolume(common) - av) < 1e-7 * Math.max(1, av); }
  finally { common.delete(); }
}
// The coincidence test of one pattern step: every new instance is compared with every body there is, so each shape's exact bounding
// box (BRepBndLib::AddOptimal on its exact geometry, tens of milliseconds on a filleted body) and volume are measured once, not once
// per comparison. The same numbers as measuring every time (both are read from the exact shape alone), so the same answer. Keyed by
// the shape object: a step's bodies keep theirs while it runs.
function coincidenceCheck() {
  const boxes = new Map(), volumes = new Map();
  const once = (cache, measure) => (shape) => { if (!cache.has(shape)) cache.set(shape, measure(shape)); return cache.get(shape); };
  const bounds = once(boxes, exactBounds), volume = once(volumes, measureVolume);
  // Under step reuse's watch the test counts as a reach test: shapes whose reach boxes are apart cannot be coincident.
  return (a, b) => { if (reachWatch) apart(reachBox(a), reachBox(b)); return coincidentPatternBody(a, b, bounds, volume); };
}
// ---- Combined Booleans of a Features pattern (`booleans: 'combined'`, pattern.js) ------------------------------------------------
// By default every instance of a Features pattern is applied with its own Boolean, in order (applyRepeatedTool): a body with many
// instances is cut again and again while it gains faces, so each cut is slower than the last. A pattern with `booleans: 'combined'`
// cuts (or joins) each body once with all the instances that change it. The solid is the same; its faces and edges come out in a
// different order (OpenCascade numbers the result of one Boolean differently from the result of many), which is why it is the step's
// own choice and never applied to a step that did not ask for it: face and edge references, face appearances and joints name faces
// by their index. The combined result is used only when it provably matches what the instance-by-instance path gives, apart from
// that order: every instance is a Cut (or every one a Join) without cosmetic threads; the instances' tools are apart from each
// other (no two touch, so the order of the instances cannot matter and none can cut off a piece another removes); each instance
// clearly removes material from (Cut) or touches exactly one (Join) of the bodies it can reach; and every changed body comes out as
// one valid solid whose volume is what its instances add or remove. Anything else (an instance that misses, splits a body or
// touches another instance; an operation that is neither; a failed check) falls back to the instance-by-instance path, which
// gives the step its usual result or error. Every Boolean here leaves its inputs untouched (non-destructive), so a fallback starts
// from exactly the bodies the step was given.
const COMBINED_GAP = 1e-4; // tools closer than this count as touching
const COMBINED_HIT = 1e-7; // a share of the body's volume an instance must remove to count as cutting it (the per-instance test is 1e-9)
const COMBINED_MISS = 1e-12; // at most this share removed: the instance misses the body
const COMBINED_VOLUME = 1e-6; // how closely the combined body's volume must match what its instances remove or add
// Tests and benchmarks: null (each step's own `booleans`), 'per-instance' or 'combined' (every Features pattern, as if it asked).
let booleansOverride = null;
export function setPatternBooleans(mode = null) {
  if (![null, 'per-instance', 'combined'].includes(mode)) throw new Error(`Unknown pattern Boolean mode ${mode}.`);
  booleansOverride = mode;
}
// What each combined pattern did since the last call (tests, benchmarks): { patternId: 'combined' | why it fell back }.
const combinedLog = new Map();
export function patternBooleanReport() { const report = Object.fromEntries(combinedLog); combinedLog.clear(); return report; }
const wantsCombined = (feature) => feature.objectType === 'features' && (booleansOverride ?? feature.booleans ?? 'per-instance') === 'combined';
// One OpenCascade Boolean of `object` with every shape of `tools` ('cut', 'fuse' or 'common'), its inputs left as they are. Simplified
// as replicad's own Booleans are when `simplify`. Returns a new shape the caller owns. `history` (optional): { inputs } as
// historyNames takes them; the names of the result's faces are set on it as `names` (null when none, or when naming fails).
function booleanOf(kind, object, tools, simplify, history = null) {
  const oc = getOC();
  const builder = kind === 'cut' ? new oc.BRepAlgoAPI_Cut() : kind === 'fuse' ? new oc.BRepAlgoAPI_Fuse() : new oc.BRepAlgoAPI_Common();
  const objects = new oc.NCollection_List_TopoDS_Shape(), others = new oc.NCollection_List_TopoDS_Shape();
  const range = new oc.Message_ProgressRange();
  try {
    objects.Append(object.wrapped);
    for (const tool of tools) others.Append(tool.wrapped);
    builder.SetArguments(objects);
    builder.SetTools(others);
    builder.SetNonDestructive(true);
    builder.Build(range);
    if (builder.HasErrors() || !builder.IsDone()) throw new Error(`The combined ${kind} failed.`);
    if (simplify) builder.SimplifyResult(true, true, 0.001);
    const shape = cast(builder.Shape());
    if (history) { try { history.names = history.inputs.some((input) => input.names) ? historyNames(builder, history.inputs, shape) : null; } catch { history.names = null; } }
    return shape;
  } finally { range.delete(); objects.delete(); others.delete(); builder.delete(); }
}
// The volume of a Boolean result (any number of solids), which it frees.
const solidsVolume = (shape) => { const solids = solidsOf(shape); try { return solids.reduce((sum, solid) => sum + measureVolume(solid), 0); } finally { free(solids); } };
// Are the tools apart from one another (more than COMBINED_GAP between any two, neither inside the other)?
function toolsApart(uses) {
  const oc = getOC();
  for (let i = 0; i < uses.length; i++) {
    for (let j = i + 1; j < uses.length; j++) {
      if (apart(uses[i].box, uses[j].box)) continue;
      const distance = new oc.BRepExtrema_DistShapeShape();
      try {
        distance.LoadS1(uses[i].tool.wrapped); distance.LoadS2(uses[j].tool.wrapped);
        if (!distance.Perform() || distance.NbSolution() < 1 || distance.InnerSolution() || !(distance.Value() > COMBINED_GAP)) return false;
      } finally { distance.delete(); }
    }
  }
  return true;
}
// `bodies` are the pattern's working copies (owned by patternBodies). Returns the bodies after every instance, or null to apply
// the instances one by one. On success the replaced bodies' shapes are freed; on null nothing in `bodies` has changed.
function combinedPatternBodies(feature, records, copies, bodies) {
  const fallBack = (why) => { combinedLog.set(feature.id, why); return null; };
  const entries = records.flatMap((record) => record.shapes.map((item) => ({ record, item, operation: item.operation ?? record.operation })));
  if (!copies.length || !entries.length) return fallBack('no instances to apply');
  const operation = entries[0].operation;
  if (!['cut', 'join'].includes(operation) || entries.some((entry) => entry.operation !== operation)) return fallBack('the operations are not all Cut or all Join');
  if (records.some((record) => record.threads?.length)) return fallBack('the instances carry threads');
  const targets = JSON.stringify(records[0].targetIds ?? null);
  if (records.some((record) => JSON.stringify(record.targetIds ?? null) !== targets)) return fallBack('the operations have different targets');
  const { targetIds } = records[0];
  const scoped = targetIds ? bodies.filter((body) => targetIds.includes(body.id) || targetIds.some((id) => (body.lineage ?? []).includes(id))) : bodies;
  if (!scoped.length) return fallBack('no target body');
  // Every instance in the order the instance-by-instance path applies them, with its tool.
  const uses = [];
  const results = new Map();
  try {
    for (const transform of copies) {
      for (const entry of entries) {
        const tool = transformedPatternShape(entry.item.shape, transform);
        uses.push({ ...entry, transform, tool, box: reachBox(tool), hits: [], names: entry.item.toolNames ? instanceNames(entry.item.toolNames, feature.id, transform.key) : null });
      }
    }
    if (!toolsApart(uses)) return fallBack('instances touch or overlap each other');
    const volumes = new Map(scoped.map((body) => [body, measureVolume(body.shape)]));
    // What each instance removes from (Cut), or whether it touches (Join), each body it can reach, on its own.
    for (const use of uses) {
      for (const body of scoped) {
        if (apart(use.box, reachBox(body.shape))) continue;
        const volume = volumes.get(body), scale = Math.max(1, volume);
        if (operation === 'cut') {
          const amount = solidsVolume(booleanOf('common', body.shape, [use.tool], false));
          if (amount >= COMBINED_HIT * scale) use.hits.push({ body, amount });
          else if (amount > COMBINED_MISS * scale) return fallBack('an instance barely meets a body');
        } else {
          const fused = solidsOf(booleanOf('fuse', use.tool, [body.shape], false));
          try { if (fused.length === 1) use.hits.push({ body, amount: measureVolume(fused[0]) - volume }); } finally { free(fused); }
        }
      }
      if (operation === 'cut' ? !use.hits.length : use.hits.length !== 1) return fallBack(operation === 'cut' ? 'an instance removes no material' : 'an instance does not touch exactly one body');
    }
    const changes = new Map();
    for (const use of uses) for (const hit of use.hits) { if (!changes.has(hit.body)) changes.set(hit.body, []); changes.get(hit.body).push({ use, amount: hit.amount }); }
    const named = new Map();
    for (const [body, list] of changes) {
      // The faces' names through the one Boolean's history (each instance's faces by its instance names), every one of them of the
      // names version 22 did not give (it left a combined body unnamed: topology-names.js instanceMarked).
      const history = { inputs: [{ shape: body.shape, names: namesOf(body) }, ...list.map(({ use }) => ({ shape: use.tool, names: use.names }))] };
      const result = booleanOf(operation === 'cut' ? 'cut' : 'fuse', body.shape, list.map(({ use }) => use.tool), true, history);
      const solids = result.solids;
      if (solids.length !== 1) { free(solids); result.delete(); return fallBack('a body would split or vanish'); }
      let made;
      try { made = namedSolid(solids[0], result, history.names ? history.names.map(instanceMarked) : null); } finally { result.delete(); }
      const shape = made.shape;
      if (made.names) named.set(body, made.names);
      results.set(body, shape);
      const volume = volumes.get(body), change = list.reduce((sum, { amount }) => sum + amount, 0);
      const expected = operation === 'cut' ? volume - change : volume + change;
      if (!isValidShape(shape)) return fallBack('the combined Boolean gave an invalid solid');
      if (Math.abs(measureVolume(shape) - expected) > COMBINED_VOLUME * Math.max(1, volume)) return fallBack('the combined Boolean disagrees with its instances');
    }
    // The bodies as the instance-by-instance path leaves them: a changed body keeps its id, threads and place (or, for an operation
    // with a target, moves after the other bodies), is marked moved, gets its lineage and every applied instance's marks in order.
    const changed = scoped.map((body) => {
      const shape = results.get(body);
      if (!shape) return body;
      const marks = [...(body.marks ?? [])];
      for (const { use } of changes.get(body)) marks.push(...(use.record.marks ?? []).map((mark) => ({ ...mark, center: transformPatternPoint(use.transform, mark.center) })));
      const lineage = operation === 'cut' ? [...new Set([...(body.lineage ?? []), body.id])] : [...new Set([body.id, ...(body.lineage ?? [])])];
      const made = { id: body.id, shape, moved: true, marks, lineage, ...(named.has(body) ? { names: named.get(body) } : {}) };
      return body.threads?.length ? { ...made, threads: body.threads } : made;
    });
    results.clear();
    for (const body of scoped) if (changes.has(body)) body.shape.delete();
    combinedLog.set(feature.id, 'combined');
    return targetIds ? [...bodies.filter((body) => !scoped.includes(body)), ...changed] : changed;
  } catch (error) {
    return fallBack(`the combined Boolean failed (${error instanceof Error ? error.message : String(error)})`);
  } finally {
    free([...results.values()]);
    free(uses.map((use) => use.tool));
  }
}
function patternBodies(feature, bodies, history) {
  const resolver = createPatternReferenceResolver(history, bodies);
  let layout;
  try { layout = timed('pattern:layout', () => patternTransforms(feature, resolver)); } finally { resolver.dispose(); }
  const copies = layout.filter(t => !t.seed && !t.suppressed);
  const records = feature.objectType === 'features' ? patternOperationRecords(feature, history) : [];
  let current = null;
  try {
    const sources = feature.objectType === 'bodies' ? feature.objects.map(id => {
      const body = bodies.find(b => b.id === id);
      if (!body) throw failure(feature, `Body ${id} no longer exists.`);
      return body;
    }) : [];
    const toolCount = sources.length || records.reduce((sum, r) => sum + r.shapes.length, 0);
    if (toolCount * copies.length > 1000) throw failure(feature, 'Pattern exceeds the 1000 generated-solid budget.');
    current = clonePatternBodies(bodies);
    const used = new Set([...history.map(f => f.id), feature.id, ...bodies.map(b => b.id)]);
    const claim = (key, seed) => {
      const id = patternInstanceId(feature, key, seed);
      if (used.has(id)) throw failure(feature, `Generated body id ${id} already exists.`);
      used.add(id); return id;
    };
    const combined = wantsCombined(feature) ? combinedPatternBodies(feature, records, copies, current) : null;
    const coincident = coincidenceCheck();
    // Each source's display record, which its copies are drawn with (sourceDisplay); made on the working copy that later steps get.
    const displays = new Map(feature.objectType === 'bodies' && !combined ? sources.map(body => [body.id, sourceDisplay(current.find(b => b.id === body.id))]) : []);
    // Each source's face names: every copy carries them under its instance (topology-names.js instanceNames), keyed to the copy's
    // shape (a rigid motion keeps the faces and their order). No face is read for it.
    const sourceNames = new Map(feature.objectType === 'bodies' ? sources.map(body => [body.id, namesOf(body)]) : []);
    if (combined) current = combined;
    else for (const transform of copies) {
      if (feature.objectType === 'bodies') {
        for (const body of sources) {
          const id = claim(transform.key, body.id);
          const shape = timed('pattern:copy', () => transformedPatternShape(body.shape, transform));
          try {
            if (timed('pattern:coincidence', () => current.some(b => coincident(b.shape, shape)))) throw failure(feature, 'Geometrically coincident body instances.');
          } catch (error) { shape.delete(); throw error; }
          const sets = sourceNames.get(body.id);
          current.push({ ...body, display: displays.get(body.id) ? { instance: { source: displays.get(body.id), transform } } : undefined, id, shape, names: sets ? namedRecord(shape, instanceNames(sets, feature.id, transform.key)) : undefined, moved: true, threads:body.threads?.map(t=>transformThread(t,p=>transformPatternPoint(transform,p))), fastener:transformFastener(body.fastener,p=>transformPatternPoint(transform,p)), link:transformLibraryLink(body.link,p=>transformPatternPoint(transform,p)), marks: (body.marks ?? []).map(mark => ({ ...mark, center: transformPatternPoint(transform, mark.center) })) });
        }
      } else {
        for (const record of records) {
          for (const item of record.shapes) {
            const point = (p) => transformPatternPoint(transform, p);
            const names = item.toolNames ? instanceNames(item.toolNames, feature.id, transform.key) : null;
            current = applyRepeatedTool(feature, record, item, transformedPatternShape(item.shape, transform), current, () => claim(transform.key, item.seed), point, (thread) => transformThread(thread, point), coincident, names);
          }
        }
      }
    }
    const metadata = { id: feature.id, instances: layout };
    current = current.map(body => withPatternLayout(body, metadata));
    free(bodies.map(b => b.shape));
    return current;
  } catch (error) { if (current) free(current.map(b => b.shape)); throw error; }
  finally { free(records.flatMap(r => r.shapes.map(s => s.shape))); }
}

// What instance-kernel.js uses of the engine. An instance's placement is applied as a move (joint-math.js moveOf), the same way at the
// instance step and whenever its definition changes, so both give the same shape.
const instances = createInstanceKernel({
  failure,
  placedShape: (shape, place) => movedShape(shape, moveMotion(moveOf(place))),
  // An instance's faces: the definition's names under its step as a copy's (`<step>:copy#<name>`), or, placed by a Components pattern,
  // under its instance as a pattern copy's (`<pattern>#<key>:<name>`).
  namedCopy: (shape, definition, instance) => { const sets = namesOf(definition); return sets ? namedRecord(shape, instance.key !== undefined ? instanceNames(sets, instance.prefix, instance.key) : copyNames(sets, instance.prefix)) : undefined; },
  patternLayout: (feature, bodies, history) => {
    const resolver = createPatternReferenceResolver(history, bodies);
    try { return timed('pattern:layout', () => patternTransforms(feature, resolver)); } finally { resolver.dispose(); }
  },
  withLayout: (body, metadata) => withPatternLayout(body, metadata),
  displayOf: (definition, place) => { const source = sourceDisplay(definition); return source ? { instance: { source, move: moveOf(place) } } : undefined; },
  carried: (definition, place) => {
    const move = moveOf(place), point = (p) => applyMove(move, p);
    return { threads: definition.threads?.map((t) => transformThread(t, point)), fastener: transformFastener(definition.fastener, point), link: transformLibraryLink(definition.link, point), marks: (definition.marks ?? []).map((mark) => ({ ...mark, center: point(mark.center) })) };
  },
  isRigidStep: (feature) => rigidStep(feature),
  isMesh: (body) => body.kind === 'mesh',
  free: (shape) => { try { shape?.delete(); } catch { /* already gone */ } },
});
// Returns the new body list. `bodies` shapes are consumed only on success.
function applyFeature(feature, bodies, history = []) {
  const layouts = layoutsOf(bodies);
  // Instances (instance-kernel.js): instance steps, and every other step kept away from instance bodies it may not change, with each
  // instance following its definition afterwards.
  const next = instances.guard(feature, bodies, (given) => applyFeatureGeometry(feature, given, history), history);
  // Layout belongs to document history, not to one surviving shape. Keep it
  // through downstream moves, Boolean replacement and dress-ups as well.
  return next.map(body => withLayouts(body, bodies, layouts));
}
const layoutsOf = (bodies) => [...new Map(bodies.flatMap(b => b.patterns ?? []).map(p => [p.id, p])).values()];
function withLayouts(body, bodies, layouts) {
  const threads = body.threads ?? bodies.find(prior => prior.id === body.id)?.threads;
  const lineage = body.lineage ?? bodies.find(prior => prior.id === body.id)?.lineage;
  const merged = [...new Map([...layouts, ...(body.patterns ?? [])].map(p => [p.id, p])).values()];
  if (threads === body.threads && lineage === body.lineage && merged.length === (body.patterns?.length ?? 0) && merged.every((p, i) => p === body.patterns[i])) return body;
  return { ...body, ...(threads ? { threads } : {}), ...(lineage ? { lineage } : {}), ...(merged.length ? { patterns: merged } : {}) };
}
// A joint step moves the bodies of its moving group (joint-kernel.js); a joint origin is checked so a lost reference is an error.
function assemblyBodies(feature, bodies, history) {
  if (feature.type === 'joint-origin') { jointReports.set(feature.id, checkJointOrigin(feature, bodies, history)); return bodies; }
  if (feature.type !== 'joint' && feature.type !== 'rigid-group') return bodies;
  const { transforms, report } = feature.type === 'joint' ? solveJointStep(feature, bodies, history) : solveRigidGroup(feature, bodies, history);
  jointReports.set(feature.id, report);
  const pivot = report.frame?.origin ?? [0, 0, 0];
  return bodies.map((body) => (transforms.has(body.id) ? movedBody(body, moveOf(transforms.get(body.id), pivot)) : body));
}
const withAssembly = (mesh, bodies, features) => { if (mesh && (jointReports.size || bodies.some((body) => body.pose))) mesh.assembly = finalAssembly(jointReports, bodies, features); return mesh; };
// New Component (Extrude) is a New Body for the geometry: the component belongs to the document's metadata.
const asNewBody = (feature) => ((isExtrude(feature) || isProfileExtrude(feature)) && feature.operation === 'new-component' ? { ...feature, operation: 'new' } : feature);
function applyFeatureGeometry(feature, bodies, history = []) {
  feature = asNewBody(feature);
  if (isAssetFeature(feature)) return applyAssetFeature(feature,bodies);
  // Split Body reads every body (a surface body can be the tool) and checks its own target, so it skips the exact-solid partition below.
  if (feature.type==='split') return splitBodies(feature,bodies,history);
  // Remove takes any body (mesh and surface bodies too) out of the model.
  if (feature.type==='remove') return removeBodies(feature,bodies);
  if (feature.type==='move'||isSketch(feature)||isConstruction(feature)||isDisplayFeature(feature)) return applySolidFeatureGeometry(feature,bodies,history);
  // Assemble: a joint carries whole components (any kind of body) rigidly; joint origins, rigid groups and motion links change no body.
  if (isAssemblyFeature(feature)) return assemblyBodies(feature, bodies, history);
  const exact=bodies.filter(isSolidBody),other=bodies.filter(body=>!isSolidBody(body));
  const targetIds=feature.type==='thread'?feature.faces.map(f=>f.body):(feature.type==='pattern'||feature.type==='mirror')&&feature.objectType==='bodies'?feature.objects:feature.type==='mirror'||feature.type==='hole'||feature.type==='pipe'?[]:isExtrude(feature)?extrudeBodies(feature):feature.bodies??[feature.body,feature.target,...(feature.tools??[])].filter(Boolean);
  if(targetIds.some(id=>other.some(body=>body.id===id)))throw new Error('This operation requires exact solid bodies; mesh and open surface bodies cannot be used.');
  return [...applySolidFeatureGeometry(feature,exact,history),...other];
}
function applySolidFeatureGeometry(feature, bodies, history = []) {
  // A modeled Thread cuts the body's own shape, and a Shell cuts its walls out of it (with names carried through both): they work on
  // independent copies of the bodies they change (onCopies). A cosmetic thread makes no Boolean and keeps the body's shape.
  if (feature.type === 'thread') return feature.modeled ? onCopies(bodies, (body) => feature.faces.some((face) => face.body === body.id), (working) => threadBodies(feature, working)) : threadBodies(feature, bodies);
  if (isPattern(feature)) return patternBodies(feature, bodies, history);
  if (isConstruction(feature)) return bodies; // reference geometry: resolved by the document, never a body
  if (isDisplayFeature(feature)) { checkDisplayFeature(feature, bodies); return bodies; } // a canvas or decal: display only
  if (feature.type === 'move') return moveBodies(feature, bodies, history);
  if (isSketch(feature)) { projectSketch(feature, bodies, history); return bodies; }
  if (isProfileExtrude(feature)) return extrudeProfiles(feature, bodies, null, history);
  if (isForm(feature)) return formBodies(feature, bodies, null, history);
  if (isPipe(feature)) return pipeBodies(feature, bodies, null, history);
  if (isHole(feature)) return holeBodies(feature, bodies, history);
  if (isMirror(feature)) return mirrorBodies(feature, bodies, history);
  if (isCombine(feature)) return combineBodies(feature, bodies);
  if (isExtrude(feature)) return extrudeFace(feature, bodies, history);
  if (feature.type === 'face') return editFaceOfBody(feature, bodies, history);
  if (feature.type === 'round') return roundBodies(feature, bodies);
  if (feature.type === 'shell') return onCopies(bodies, (body) => body.id === feature.body, (working) => shellBodies(feature, working, history));
  if (feature.type === 'offset-face') return offsetFaceBodies(feature, bodies, history);
  if (feature.type === 'delete-face') return deleteFaceBodies(feature, bodies, history);
  if (feature.type === 'replace-face') return replaceFaceBodies(feature, bodies, history);
  if (feature.type === 'move-face') return moveFaceBodies(feature, bodies, history);
  if (isRibOrWeb(feature)) return ribBodies(feature, bodies, history);
  if (isBoundaryFill(feature)) return boundaryBodies(feature, bodies);
  if (feature.type === 'draft') return draftBodies(feature, bodies, history);
  if (feature.type === 'scale') return scaleBodies(feature, bodies);
  if (feature.type === 'split-face') return splitFaceBodies(feature, bodies, history, { sketchTool: (shape) => sketchSplitTool(feature, history, shape) });
  const tool = BUILDERS[feature.type](feature);
  const toolNames = primitiveNames(feature, tool);
  if (feature.operation === 'new') return applyOperation(feature, tool, bodies, feature.id, toolNames);
  if (!bodies.length) {
    tool.delete();
    throw failure(feature, `${{ join: 'Join', cut: 'Cut', intersect: 'Intersect' }[feature.operation]} needs an existing body.`);
  }
  return applyOperation(feature, tool, bodies, feature.id, toolNames);
}

// The tessellation a body is drawn with: modeled threads are meshed finer so their flanks keep their shape.
function displayMeshOptions(body) {
  const pitches=(body.threads??[]).filter(t=>t.modeled).map(t=>t.pitch);
  return pitches.length?{tolerance:Math.min(.05,Math.min(...pitches)/64),angularTolerance:.2}:MESH_OPTIONS;
}

// What a face record reads of the exact face. The surface type and the centre are each asked of OCCT once per face (each is a new
// adaptor or a surface integral there); the cylinder and the axis follow from them.
const NO_FACE = { surface: null, center: null, cylinder: null, axis: null };
function exactFace(owner) {
  const surface = owner.geomType ?? null;
  // Exact selector center; tessellation bounds are not accurate enough for cylindrical references.
  const center = (() => { const vector = owner.center; try { return vector.toTuple(); } finally { vector.delete(); } })();
  return { surface, center, cylinder: surface === 'CYLINDRE' ? threadCylinder(owner) : null, axis: AXIAL_SURFACES.has(surface) ? surfaceAxis(owner) : null };
}

// Display data belongs to one unchanged exact body, not to a document revision.
// Face ownership is deliberately resolved later against the complete current history.
function displayBody(body) {
  if(body.kind==='mesh')return meshAssetDisplay(body);
  // A display carried through a preview's Move is rebuilt by any exact evaluation (see carryDisplays).
  if (body.display?.carried && !carryDisplays) body.display = {};
  const display = body.display ??= {};
  if (display.mesh) return display;
  if (display.instance && instanceDisplay(display, body.id)) return display;
  const mesh = timed('tessellate', () => body.shape.mesh(displayMeshOptions(body)));
  const volume = body.kind==='surface'?null:timed('volume', () => measureVolume(body.shape));
  if ((body.kind!=='surface'&&(!Number.isFinite(volume) || volume <= 0)) || !mesh.triangles.length ||
      !mesh.vertices.every(Number.isFinite) || !mesh.normals.every(Number.isFinite)) {
    throw new Error('OCCT could not produce a valid body at these dimensions.');
  }
  const facesStarted = timing ? now() : 0;
  const ownerList = shapeFaces(body.shape);
  const owners = new Map(ownerList.map((owner) => [owner.hashCode, owner]));
  // `index` is the face's position in the body's exact face list, which Inspect > Measure resolves again later.
  const indices = new Map(ownerList.map((owner, index) => [owner.hashCode, index]));
  // How far Offset Face may shrink each curved face (face-ops.js offsetLimits).
  const collapses = faceCollapses(ownerList);
  const faces = mesh.faceGroups.map((group) => {
    const owner = owners.get(group.faceId);
    // What the face alone gives (its surface type, exact centre, thread cylinder and axis), served again for a face that is the very
    // same exact face as before (recordCache); the round marks are read from it.
    const { surface, center, cylinder, axis } = owner ? (recordCache ? recordCache.get('face', [owner], () => exactFace(owner)) : exactFace(owner)) : NO_FACE;
    return {
      start: group.start / 3, count: group.count / 3,
      index: indices.get(group.faceId) ?? null,
      ...describeFace(mesh.vertices, mesh.normals, mesh.triangles, group.start, group.count),
      center: center && [...center], surface,
      cylinder: cylinder && structuredClone(cylinder),
      axis: axis && structuredClone(axis),
      collapse: collapses[indices.get(group.faceId)] ?? null,
      round: owner ? roundOf(surface, center, body.marks) : null,
      faceCount: ownerList.length,
    };
  });
  free(ownerList);
  if (timing) timing.phases.faces = (timing.phases.faces ?? 0) + now() - facesStarted;
  const table = timed('edges', () => edgeTableOf(body.shape, display));
  const edges = timed('edges', () => edgeRecords(body, table));
  Object.assign(display, { mesh, volume, faces, edges, selectionEdges: timed('selectionEdges', () => selectionEdgeRecords(body, table, edges)) });
  if (timing) timing.rebuilt.push(body.id);
  return display;
}

// Tessellates every body into one mesh for the viewport, with a record per face (its
// triangle range, flat-plane description and the feature face it belongs to) for picking.
function meshBodies(bodies, features) {
  // Every body's display record first (in body order), then the merged arrays filled in place: the whole model is merged again for
  // every preview, so this is a copy per array rather than a push per number.
  const displays = bodies.map((body) => displayBody(body));
  const total = (key) => displays.reduce((sum, display) => sum + display.mesh[key].length, 0);
  const vertices = new Float32Array(total('vertices'));
  const normals = new Float32Array(total('normals'));
  const triangles = new Uint32Array(total('triangles'));
  let vertexLength = 0, normalLength = 0, triangleLength = 0;
  const faces = [];
  const edges = [];
  const selectionEdges = [];
  const summary = [];
  const roundFrames = {};
  const roundNotes = {};
  let volume = 0;
  for (const [at, body] of bodies.entries()) {
    const display = displays[at];
    // Where each rounded edge's two faces ran, so the editor can put the two handles back on the model.
    for (const mark of body.marks ?? []) if (mark.type === 'edge-frame') (roundFrames[mark.round] ??= [])[mark.edge] = mark.frame;
    // What a round's panel says about its result (a fillet that ends at a sharp edge past a face: 'cliff').
    for (const mark of body.marks ?? []) if (mark.type === 'round-note' && !(roundNotes[mark.round] ??= []).includes(mark.note)) roundNotes[mark.round].push(mark.note);
    const { mesh, volume: bodyVolume } = display;
    const vertexOffset = vertexLength / 3;
    const triangleOffset = triangleLength / 3;
    vertices.set(mesh.vertices, vertexLength);
    normals.set(mesh.normals, normalLength);
    for (let i = 0; i < mesh.triangles.length; i++) triangles[triangleLength + i] = mesh.triangles[i] + vertexOffset;
    vertexLength += mesh.vertices.length;
    normalLength += mesh.normals.length;
    triangleLength += mesh.triangles.length;
    // The face and edge records with their names (the `meshRecords` phase of an evaluation's timing).
    const recordsStarted = timing ? now() : 0;
    // Each face's persistent name (face-names.js), for a reference picked on it to store.
    const bodyFaceNames = namesOf(body);
    const fits = bodyFaceNames && display.faces?.[0]?.faceCount === bodyFaceNames.length;
    // Where a face's names differ from those the release (the version before the face edits) gives it (it has names this version
    // alone gives), those too, as `priorName` (null: the release gives it none), so the page finds a name the release stored as the
    // release does (thread.js); and what a pick on it stores is its name marked `full` (face-names.js faceRecordNames, as a drawing
    // view's model table has them). And where they differ from those version 22 gives (a pattern's or a Mirror's copy's names), those
    // as `mainName`; a pick then stores its name marked `full: 23`. A copy's names alone (a pattern's or a Mirror's copy: every name
    // INSTANCE_ONLY): every name is stored marked `full: 23`, and the records carry no `priorName` / `mainName` (faceRecordNames).
    const faceNamed = faceRecordNames(display.faces, fits ? bodyFaceNames : null);
    for (const [at, face] of structuredClone(display.faces).entries()) {
      faces.push({ ...faceNamed[at],
        body: body.id, start: triangleOffset + face.start, count: face.count, index: face.index,
        surface: face.surface, cylinder: face.cylinder, ...(face.axis ? { axis: face.axis } : {}), ...(face.collapse ? { collapse: face.collapse } : {}), plane: face.plane, normal: face.normal || null, bounds: face.bounds, center: face.center,
        ref: face.plane && !body.moved && !body.source && !body.fastener ? matchFaceRef(face, features) : null,
        round: face.round, ...(body.kind?{kind:body.kind}:{}), ...(face.meshGroup?{meshGroup:face.meshGroup}:{}), ...(face.faceCount?{faceCount:face.faceCount}:{}),
        moved: Boolean(body.moved),
      });
    }
    // Each roundable edge's persistent name (topology-names.js), for a round picked on it to store: from this body's face names, which
    // are not part of the display record (that belongs to the exact shape alone).
    // With the names the release (the version before the face edits) gives the edges, where they differ (`priorName`, null: none), so
    // a re-edited round finds a name the release stored as the release does (topology-names.js refreshEdgeRefs): both in one pass.
    // What a pick on an edge stores is its name, marked `full` where it is not the release's and `full: 23` where it is not version
    // 22's, with version 22's names where they differ (`mainName`; topology-names.js edgeRecordNames, as a drawing view's model table
    // has them).
    const edgeNamed = edgeRecordNames(display.edges, fits ? bodyFaceNames : null);
    const namedOf = new Map(display.edges.flatMap((edge, index) => (Object.keys(edgeNamed[index]).length ? [[edge.key, edgeNamed[index]]] : [])));
    // (Each record its own copy of a name: plain arrays of strings, copied without structuredClone.)
    const copyName = (name) => name && { ...name, faces: name.faces.map((set) => [...set]) };
    const withName = (edge) => {
      const named = namedOf.get(edge.key);
      if (!named) return edge;
      return { ...edge, ...('name' in named ? { name: copyName(named.name) } : {}), ...('priorName' in named ? { priorName: copyName(named.priorName) } : {}),
        ...('mainName' in named ? { mainName: copyName(named.mainName) } : {}) };
    };
    edges.push(...structuredClone(display.edges).map(withName));
    selectionEdges.push(...structuredClone(display.selectionEdges ?? display.edges).map(withName));
    if (timing) timing.phases.meshRecords = (timing.phases.meshRecords ?? 0) + now() - recordsStarted;
    summary.push({ id: body.id, volume: bodyVolume, ...(body.kind?{kind:body.kind}:{}), ...(body.name?{name:body.name}:{}), ...(body.conversion?{conversion:structuredClone(body.conversion)}:{}), ...(body.fastener?{fastener:body.fastener}:{}), ...(body.source?{source:body.source}:{}), ...(body.link?{link:body.link}:{}), ...(body.grouping?{grouping:{groupCount:body.grouping.groupCount,angle:body.grouping.angle,boundaryEdges:body.grouping.boundaryEdges,nonManifoldEdges:body.grouping.nonManifoldEdges,inconsistentEdges:body.grouping.inconsistentEdges}}:{}) });
    volume += bodyVolume??0;
  }
  return {
    vertices, normals, triangles,
    faces, edges, selectionEdges, bodies: summary, volume,
    cosmeticThreads: bodies.flatMap(b=>(b.threads??[]).filter(t=>!t.modeled).map(t=>({body:b.id,id:t.id,segments:cosmeticThreadSegments(t)}))),
    ...(Object.keys(roundFrames).length ? { roundFrames } : {}),
    ...(Object.keys(roundNotes).length ? { roundNotes } : {}),
    ...(bodies.some(b => b.patterns?.length) ? { patterns: [...new Map(bodies.flatMap(b => b.patterns ?? []).map(p => [p.id, p])).values()] } : {}),
    // Each instance body, its definition body and its placement (instance-kernel.js); absent without instances.
    ...(bodies.some(instances.isInstance) ? { instances: instances.report(bodies) } : {}),
  };
}

// File > Export STEP with the marker rolled back: the complete model's bodies, names and face records as the dialog needs them
// (step-export-ui.js), read from a retained evaluation without replaying or meshing anything. Null when a body has no display
// record of that evaluation (the caller then builds the model once).
function stepBodyList(bodies) {
  const faces = [];
  for (const body of bodies) {
    if (body.kind === 'mesh') continue;
    const display = body.display;
    if (!display?.mesh || display.carried || !Array.isArray(display.faces)) return null;
    for (const face of display.faces) faces.push({ body: body.id, index: face.index, center: face.center, ...(body.kind ? { kind: body.kind } : {}), ...(face.faceCount ? { faceCount: face.faceCount } : {}) });
  }
  return {
    bodies: bodies.map((body) => ({ id: body.id, volume: body.display?.volume ?? null, ...(body.kind ? { kind: body.kind } : {}), ...(body.name ? { name: body.name } : {}), ...(body.source ? { source: body.source } : {}), ...(body.link ? { link: body.link } : {}) })),
    faces: structuredClone(faces),
    ...instancePlaces(bodies),
  };
}
// Each instance body's definition and placement ({ R, t }, as the engine holds it), for the exports that write one part or mesh
// placed several times (export-placements.js); absent without instances.
function instancePlaces(bodies) {
  const list = bodies.filter(instances.isInstance).map((body) => ({ body: body.id, of: body.instance.of, place: structuredClone(body.instance.place) }));
  return list.length ? { instances: list } : {};
}

// ---- Export tessellation ---------------------------------------------------------------------------------------------
// STL and 3MF exports mesh the exact solids again at the export quality (export-quality.js) instead of writing the screen mesh.
// OpenCascade stores a face's triangulation (and its edges' polygons) on the face itself, and a body's faces are shared by its
// clones, the cached checkpoints and later booleans. Whether a later mesh call reuses a stored triangulation is up to the mesher
// (replicad 1.2 meshes again at the asked tolerance), so an export does not depend on it: it never meshes a body's own shape, only
// an independent copy of its geometry made without any triangulation, which it frees.
// The body's `display` (shared by reference across clones and checkpoints) is only read. Nothing here publishes a checkpoint.
function meshFreeCopy(shape) {
  const oc = getOC();
  const identity = new oc.gp_Trsf();
  const copier = new oc.BRepBuilderAPI_Transform(shape.wrapped, identity, true, false);
  try { return cast(copier.Shape()); } finally { copier.delete(); identity.delete(); }
}

// One exact body's export triangles: { mesh, faces: [{ start, count, index, center, faceCount }], tolerance, angularTolerance }.
// A body drawn finer than the chosen quality (modeled threads) keeps its finer tolerance; a body whose screen mesh already is that
// tessellation reuses it.
function exportTessellation(body, quality) {
  const own = displayMeshOptions(body);
  const options = { tolerance: Math.min(quality.tolerance, own.tolerance), angularTolerance: Math.min(quality.angularTolerance, own.angularTolerance) };
  const display = body.display?.mesh && !body.display.carried ? body.display : null;
  if (display && options.tolerance === own.tolerance && options.angularTolerance === own.angularTolerance) {
    return { mesh: display.mesh, faces: display.faces.map(({ start, count, index, center, faceCount }) => ({ start, count, index, center, faceCount })), ...options, reused: true };
  }
  const copy = meshFreeCopy(body.shape);
  let owners = [];
  try {
    const mesh = copy.mesh(options);
    if (!mesh.triangles.length || !mesh.vertices.every(Number.isFinite) || !mesh.normals.every(Number.isFinite)) throw new Error('OCCT could not mesh a body for export.');
    owners = copy.faces;
    // The copy's faces are the body's faces in the same order, so `index` (and face colours keyed by it) still apply.
    const indices = new Map(owners.map((owner, index) => [owner.hashCode, index]));
    const known = new Map((display?.faces ?? []).map((face) => [face.index, face]));
    const faces = mesh.faceGroups.map((group) => {
      const index = indices.get(group.faceId) ?? null;
      let center = known.get(index)?.center ?? null;
      if (!center && index !== null) { const vector = owners[index].center; try { center = vector.toTuple(); } finally { vector.delete(); } }
      return { start: group.start / 3, count: group.count / 3, index, center, faceCount: owners.length };
    });
    return { mesh, faces, ...options, reused: false };
  } finally {
    free(owners);
    copy.delete();
  }
}

// The export mesh of `bodies`: the same merged layout as the display mesh (vertices, normals, triangles, faces, bodies) with only
// what files need. `quality.bodies` (ids) limits which bodies are meshed; every body stays in the summary so export names
// ("Body3") keep their numbering. Open surfaces are listed but never meshed (no file format here takes them).
function exportBodies(bodies, quality) {
  const tolerance = Number(quality?.tolerance), angularTolerance = Number(quality?.angularTolerance);
  if (!(tolerance > 0) || !(angularTolerance > 0) || !Number.isFinite(tolerance) || !Number.isFinite(angularTolerance)) throw new Error('OCCT export needs a positive chord and angular tolerance.');
  const started = now();
  const only = Array.isArray(quality.bodies) ? new Set(quality.bodies) : null;
  const parts = [];
  const summary = [];
  const finer = [];
  let vertexCount = 0, triangleCount = 0, reused = 0;
  for (const body of bodies) {
    summary.push({ id: body.id, ...(body.kind ? { kind: body.kind } : {}), ...(body.name ? { name: body.name } : {}) });
    if ((only && !only.has(body.id)) || body.kind === 'surface') continue;
    const part = body.kind === 'mesh' ? { ...meshAssetDisplay(body), reused: true } : exportTessellation(body, { tolerance, angularTolerance });
    if (body.kind !== 'mesh' && part.tolerance < tolerance) finer.push(body.id);
    if (part.reused) reused++;
    parts.push({ id: body.id, kind: body.kind, part, vertexOffset: vertexCount, triangleOffset: triangleCount });
    vertexCount += part.mesh.vertices.length / 3;
    triangleCount += part.mesh.triangles.length / 3;
  }
  const vertices = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3), triangles = new Uint32Array(triangleCount * 3);
  const faces = [];
  for (const { id, kind, part, vertexOffset, triangleOffset } of parts) {
    const { mesh } = part;
    vertices.set(mesh.vertices, vertexOffset * 3);
    normals.set(mesh.normals, vertexOffset * 3);
    for (let i = 0; i < mesh.triangles.length; i++) triangles[triangleOffset * 3 + i] = mesh.triangles[i] + vertexOffset;
    for (const face of part.faces) {
      faces.push({ body: id, start: triangleOffset + face.start, count: face.count, index: face.index ?? null, center: face.center ?? null, ...(face.faceCount ? { faceCount: face.faceCount } : {}), ...(kind ? { kind } : {}) });
    }
  }
  return {
    vertices, normals, triangles, faces, bodies: summary, ...instancePlaces(bodies),
    export: { tolerance, angularTolerance, triangles: triangleCount, meshed: parts.length, reused, finer, ms: now() - started },
  };
}

// Replays the whole feature list (each carrying its resolved `plane`) and returns one
// merged mesh, or null when the document has no bodies.
export function evaluateDocument(input) {
  input.forEach(validateFeature);
  const features = [...input];
  const bodies = replayBodies(features, null, null, features);
  try {
    const mesh = bodies.length ? meshBodies(bodies, features) : null;
    if (mesh && faceRefresh.size) mesh.faceRefresh = refreshReport();
    if (mesh && projectedSketches.size) mesh.sketchProjections = projectionReport();
    if (mesh && boundaryReports.size) mesh.boundaryCells = Object.fromEntries(boundaryReports);
    return withAssembly(mesh, bodies, features);
  } finally {
    free(bodies.map((body) => body.shape));
  }
}

// A step's cache key: its resolved feature without what only labels it. The kernel reads neither a step's name nor the expressions
// behind its numbers (the numbers are in the feature), except that an imported or inserted asset names the bodies it makes
// (asset-kernel.js), so an asset keeps its name in its key. A rename therefore leaves every checkpoint valid, and a renamed asset
// still reports its new body name. A sketch's pre-move version (`before`, document.js) is keyed the same way.
function keyed(version) {
  if (!version || typeof version !== 'object') return version;
  const named = 'name' in version && !isAssetFeature(version);
  if (!named && !('expressions' in version) && version.before === undefined) return version;
  const copy = { ...version };
  if (named) delete copy.name;
  delete copy.expressions;
  if (copy.before !== undefined) copy.before = keyed(copy.before);
  return copy;
}
export const stepKey = (feature) => JSON.stringify(keyed(feature));

// ---- What later Features patterns need from a replay -------------------------------------------------------------------
// A Features pattern (and a Mirror of features) repeats the exact tools its selected steps made from the bodies each of them saw,
// carried by any later rigid Move of what they made (patternOperationRecords). The replay records them as it passes those steps
// (replayStep), so a pattern never replays the history before it: `stepFacts` maps a step's index in the resolved feature list to
// { id, record } (the step's tools and the bodies it changed), { id, failed, error } (its tools cannot be made: the pattern fails
// with that error when it asks for them, as it did when it remade them), or, for a Move after such a step, { id, move } (its
// effective motion there). Only the steps in `factSources` (selected by a Features pattern of the document) are recorded.
// Checkpoints keep copies, so an evaluation that resumes after a source step still has its exact records.
let stepFacts = new Map();
let factSources = new Set();
// The steps selected by the Features patterns and Mirrors of features at or after step `from`.
function patternSourcesFrom(features, from = 0) {
  const sources = new Set();
  for (let index = from; index < features.length; index++) {
    const feature = features[index];
    if ((isPattern(feature) || isMirror(feature)) && feature.objectType === 'features') for (const id of feature.objects ?? []) sources.add(id);
  }
  return sources;
}
const releaseFact = (fact) => { if (fact?.record) free(fact.record.shapes.map((item) => item.shape)); };
// An independent copy: its tool shapes are new handles on the same exact geometry, its marks and threads plain copies.
function copyFact(fact) {
  if (!fact.record) return carryFactToken(fact, { ...fact });
  const shapes = [];
  try { for (const item of fact.record.shapes) shapes.push({ ...item, shape: item.shape.clone() }); }
  catch (error) { free(shapes.map((item) => item.shape)); throw error; }
  const { record } = fact;
  return carryFactToken(fact, { ...fact, record: { ...record, shapes, affected: [...record.affected], ...(record.marks ? { marks: structuredClone(record.marks) } : {}), ...(record.threads ? { threads: structuredClone(record.threads) } : {}) } });
}
function copyFacts(facts, length = Infinity) {
  const copied = new Map();
  try {
    for (const [index, fact] of facts) if (index < length) copied.set(index, copyFact(fact));
    return copied;
  } catch (error) { copied.forEach(releaseFact); throw error; }
}
const rethrown = (error) => (error instanceof Error ? Object.assign(new Error(error.message), error) : error);
const beginFacts = (features, facts) => { stepFacts = facts ? copyFacts(facts) : new Map(); factSources = patternSourcesFrom(features); };
const endFacts = () => { stepFacts.forEach(releaseFact); stepFacts = new Map(); factSources = new Set(); };
const carriesRecords = (move) => [...stepFacts.values()].some((fact) => fact.record?.affected.some((id) => move.bodies.includes(id)));
// One step of a replay: its own result (`apply`, applyFeature unless the step is being classified), and what a later Features
// pattern needs from it, made from the same bodies and history before the step runs. Nothing is recorded for a failed step.
function replayStep(features, index, bodies, history, apply = applyFeature, record = true) {
  const feature = features[index];
  let fact = null;
  if (record && factSources.has(feature.id) && feature.type !== 'move') {
    try { fact = { id: feature.id, record: featurePatternTools(feature, bodies, history) }; }
    catch (error) { fact = { id: feature.id, failed: true, error }; }
  } else if (record && feature.type === 'move' && !feature.copy && carriesRecords(feature)) {
    // The Move computes the same motion from the same bodies; if it cannot, the step itself fails below.
    try { fact = { id: feature.id, move: effectiveMove(feature, bodies, history) }; } catch { fact = null; }
  }
  let next;
  try { next = apply(feature, bodies, history); }
  catch (error) { releaseFact(fact); throw error; }
  if (fact) {
    if (fact.record) fact.record.affected = next.filter((body) => !bodies.includes(body)).map((body) => body.id);
    stepFacts.set(index, fact);
  }
  return next;
}
// Can a checkpoint of `length` steps stand in for those steps? Only if it holds the records every Features pattern after it needs
// from them (and the motion of each Move that carries one); a checkpoint made before such a pattern existed does not.
function factsCover(facts, features, length) {
  const sources = patternSourcesFrom(features, length);
  if (!sources.size) return true;
  const affected = new Set();
  for (let index = 0; index < length; index++) {
    const feature = features[index], fact = facts?.get(index);
    if (sources.has(feature.id) && feature.type !== 'move') {
      if (fact?.id !== feature.id || !(fact.record || fact.failed)) return false;
      fact.record?.affected.forEach((id) => affected.add(id));
    } else if (feature.type === 'move' && !feature.copy && feature.bodies.some((id) => affected.has(id)) && !(fact?.id === feature.id && fact.move)) return false;
  }
  return true;
}

const stepFailure = (feature, error) => (error instanceof Error && error.message.startsWith('OCCT ') ? Object.assign(error, { featureId: feature.id }) : failure(feature, error instanceof Error ? error.message : String(error)));
// New handles on the same exact shapes, sharing each body's display record (its tessellation is not repeated).
function cloneBodies(bodies) {
  const cloned = [];
  try {
    for (const body of bodies) {
      const display = body.display ??= {};
      cloned.push(carryToken(body, { ...body, shape: cloneShape(body.shape), display }));
    }
    return cloned;
  } catch (error) {
    free(cloned.map((body) => body.shape));
    throw error;
  }
}
// A shape handle not yet deleted (a step that failed after consuming its input would leave one deleted).
const alive = (body) => { try { return !body.shape || Boolean(body.shape.wrapped); } catch { return false; } };

// The exact bodies a document produces; the caller owns and frees them. Nothing is meshed or cached. `from` (a checkpoint whose
// steps are the document's first ones) resumes after its steps instead of replaying them. `onStep(done, total)` hears of each
// step as it finishes (Inspect's analysis worker shows it while it rebuilds).
// `features` is the replay's own copy of the list, whose steps named face references bring up to date (refreshNamedFaces).
function replayBodies(input, from = null, onStep = null, features = [...input]) {
  let bodies = from ? cloneBodies(from.bodies) : [];
  beginFaceRefresh();
  projectedSketches = new Map(from?.projected ?? []);
  boundaryReports = new Map(from?.boundary ?? []);
  jointReports = new Map(from?.joints ?? []);
  try {
    beginFacts(features, from?.facts);
    for (let index = from?.keys.length ?? 0; index < features.length; index++) {
      const feature = features[index];
      try {
        refreshNamedFaces(features, index, bodies);
        bodies = replayStep(features, index, bodies, historyBefore(features, index));
      } catch (error) {
        throw stepFailure(feature, error);
      }
      onStep?.(index + 1, features.length);
    }
    return bodies;
  } catch (error) {
    free(bodies.map((body) => body.shape));
    throw error;
  } finally { endFacts(); }
}

// ---- Which step made a face (Pattern > Features picks) -------------------------------------------------------------------------
// One replay of the history before the pattern records, per body, what each step made (face-provenance-kernel.js): `entries` maps a
// body id to `{ step, feature, shapes }` in timeline order, where `shapes` are exact OCCT shapes in world space:
// - a New, Join or Intersect primitive, face or profile extrude, revolve, sweep, loft or pipe: its exact operation tools;
// - any other step that changes material (Cut tools, Hole, fillet and chamfer, face edits, Shell, Thread, Features patterns, ...):
//   its exact material delta, what it removed from and added to the bodies it changed (Boolean differences of before and after);
// - a body the step created out of nothing (a New body, a Mirror or pattern copy, a Move's copy): the whole body.
// A body inherits the entries of the bodies it came from (a cut's pieces, bodies a Join merged, a Combine's tool bodies; Combine
// itself makes no surface). A Move or joint carries a body's entries with it (its rigid motion, from the body's pose). The face then
// belongs to the latest entry of its body whose shapes hold every exact sample of the face (matchSamples).
const PROVENANCE_TOOL_STEPS = (feature) => (BUILDERS[feature.type] || isExtrude(feature) || isProfileExtrude(feature) || isForm(feature) || isPipe(feature)) && feature.operation !== 'cut';
const rigidStep = (feature) => feature.type === 'move' || isAssemblyFeature(feature);
const removesOnly = (feature) => isHole(feature) || (feature.operation === 'cut' && (Boolean(BUILDERS[feature.type]) || isExtrude(feature) || isProfileExtrude(feature) || isForm(feature) || isPipe(feature)));
const transportedShape = (shape, transform) => moveShape(shape, moveOf(transform), false);
function fusedOf(shapes) {
  if (shapes.length === 1) return shapes[0].clone();
  const union = fuseAll(shapes);
  return union.owned ? union.shape : shapes[0].clone();
}
// What one step made, per changed body. `before` are the bodies before the step (alive), `input` their clones handed to the step
// (an unchanged body comes back as the same object), `next` the step's result, `tools` its exact tools when it has them.
function recordProvenance(feature, step, before, input, next, tools, entries, own) {
  const kept = new Set(input);
  const changed = next.filter((body) => !kept.has(body));
  const nextIds = new Set(next.map((body) => body.id));
  const consumed = before.filter((body, index) => !next.includes(input[index]));
  const record = new Map();
  const deltas = new Map();
  const entry = (shapes) => ({ step, feature: feature.id, shapes });
  for (const body of changed) {
    if (!body.shape) continue; // an imported mesh body: no exact faces to classify
    const sources = consumed.filter((prior) => prior.shape && (prior.id === body.id || ((body.lineage ?? []).includes(prior.id) && (body.id.startsWith(`${prior.id}.`) || !nextIds.has(prior.id)))));
    let inherited = sources.flatMap((prior) => entries.get(prior.id) ?? []);
    const same = sources.find((prior) => prior.id === body.id);
    if (rigidStep(feature) && same) {
      const motion = composeTransform(body.pose ?? IDENTITY, inverseTransform(same.pose ?? IDENTITY));
      if (!isIdentityTransform(motion, 1e-12)) inherited = inherited.map((item) => ({ ...item, shapes: item.shapes.map((shape) => own(transportedShape(shape, motion))) }));
      record.set(body.id, inherited);
      continue;
    }
    if (isCombine(feature)) {
      // Combine rearranges existing material: the faces it leaves were made by the steps that made its target and tool bodies.
      inherited = [...inherited, ...feature.tools.flatMap((id) => entries.get(id) ?? [])];
      record.set(body.id, inherited.sort((a, b) => a.step - b.step));
      continue;
    }
    let made;
    if (!sources.length || body.kind === 'surface' || sources.some((prior) => prior.kind === 'surface')) made = [own(body.shape.clone())];
    else if (tools) made = tools.shapes.map((item) => own(item.shape.clone()));
    else {
      // The exact material delta of this body's group (the before bodies it came from, against every changed body from them).
      const key = sources.map((prior) => prior.id).sort().join('\u0000');
      if (!deltas.has(key)) {
        const group = changed.filter((other) => other.shape && sources.some((prior) => prior.id === other.id || ((other.lineage ?? []).includes(prior.id) && (other.id.startsWith(`${prior.id}.`) || !nextIds.has(prior.id)))));
        const shapes = [];
        const was = fusedOf(sources.map((prior) => prior.shape));
        try {
          const is = fusedOf(group.map((other) => other.shape));
          try {
            // A Cut or a Hole only removes material: its added delta is empty, so it is not computed.
            for (const delta of removesOnly(feature) ? [was.cut(is)] : [was.cut(is), is.cut(was)]) {
              if (measureVolume(delta) > EMPTY_VOLUME) shapes.push(own(delta)); else delta.delete();
            }
          } finally { is.delete(); }
        } finally { was.delete(); }
        deltas.set(key, shapes);
      }
      made = deltas.get(key);
    }
    record.set(body.id, made.length ? [...inherited, entry(made)] : inherited);
  }
  for (const [id, list] of record) entries.set(id, list);
  for (const id of [...entries.keys()]) if (!nextIds.has(id)) entries.delete(id);
}
// The replay itself, from the first step (no checkpoint holds what each step made). Owns and returns the final bodies and every
// recorded shape (`owned`); the caller frees both (releaseProvenance).
function provenanceReplay(list) {
  const features = [...list];
  let bodies = [];
  const owned = [];
  const own = (shape) => { owned.push(shape); return shape; };
  const entries = new Map();
  projectedSketches = new Map();
  boundaryReports = new Map();
  jointReports = new Map();
  beginFaceRefresh();
  try {
    beginFacts(features);
    for (let index = 0; index < features.length; index++) {
      try { refreshNamedFaces(features, index, bodies); } catch (error) { throw stepFailure(features[index], error); }
      const feature = features[index];
      const history = historyBefore(features, index);
      const input = cloneBodies(bodies);
      let tools = null;
      if (PROVENANCE_TOOL_STEPS(feature)) { try { tools = featurePatternTools(feature, input, history); } catch { tools = null; } }
      let next;
      try { next = replayStep(features, index, input, history); }
      catch (error) { free(input.map((body) => body.shape)); if (tools) free(tools.shapes.map((item) => item.shape)); throw stepFailure(feature, error); }
      try { recordProvenance(feature, index, bodies, input, next, tools, entries, own); }
      catch (error) { free(next.map((body) => body.shape)); throw error; }
      finally { if (tools) free(tools.shapes.map((item) => item.shape)); }
      free(bodies.map((body) => body.shape));
      bodies = next;
    }
    return { bodies, entries, owned };
  } catch (error) {
    free(bodies.map((body) => body.shape));
    free(owned);
    throw error;
  } finally { endFacts(); }
}
// Answers about one replayed state: every face of a body classified once (on demand, per body) and kept.
function createProvenance(features) {
  const { bodies, entries, owned } = provenanceReplay(features);
  const supports = new Map();
  const support = (item) => { if (!supports.has(item)) supports.set(item, createSupport(item.shapes)); return supports.get(item); };
  const classified = new Map();
  const featureIds = new Set(features.map((feature) => feature.id));
  function classify(id) {
    if (classified.has(id)) return classified.get(id);
    const body = bodies.find((item) => item.id === id);
    let result = null;
    if (body?.shape) {
      const list = (entries.get(id) ?? []).filter((item) => featureIds.has(item.feature)).map((item) => ({ step: item.step, feature: item.feature, support: () => support(item) }));
      const faces = body.shape.faces;
      try {
        result = faces.map((face) => ({ center: faceCentre(face), ...matchSamples(faceSamples(face), list) }));
      } finally { free(faces); }
    }
    classified.set(id, result);
    return result;
  }
  // The faces (of every body) that `feature` made.
  const facesOf = (feature) => [...entries].filter(([, list]) => list.some((item) => item.feature === feature))
    .flatMap(([id]) => (classify(id) ?? []).flatMap((face, index) => (face.feature === feature ? [{ body: id, index }] : [])));
  return {
    // `{ body, face, n, center }`: the face at `face` of the body's exact face list at this state (`n` its length, `center` its exact
    // centre, which must agree), or `{ feature }`. -> { feature, faces } | { reason, features }
    query(request) {
      if (typeof request?.feature === 'string') return { feature: request.feature, faces: facesOf(request.feature) };
      const faces = classify(request?.body);
      if (!faces) return { reason: 'none', features: [] };
      const close = (face) => Array.isArray(request.center) && face.center.every((value, axis) => Math.abs(value - request.center[axis]) <= 1e-6);
      let index = Number.isInteger(request.face) && faces[request.face] && (faces.length === request.n || request.n === undefined) && (!request.center || close(faces[request.face])) ? request.face : -1;
      if (index < 0 && request.center) { const found = faces.flatMap((face, at) => (close(face) ? [at] : [])); if (found.length === 1) [index] = found; }
      if (index < 0) return { reason: 'stale', features: [] };
      const answer = faces[index];
      return answer.feature ? { feature: answer.feature, faces: facesOf(answer.feature) } : { reason: answer.reason, features: answer.features };
    },
    dispose() {
      supports.forEach((item) => item.dispose());
      supports.clear();
      free(owned);
      free(bodies.map((body) => body.shape));
    },
  };
}

// ---- Checkpoints -----------------------------------------------------------------------------------------------------------
// A checkpoint is the exact bodies after the first `keys.length` steps of a document (new handles on shared geometry: replicad's
// clone), with that prefix's sketch projections, boundary and joint reports and pattern facts. A new evaluation resumes from the
// longest one whose keys are the start of its own and replays only the rest; any change to a step, or to an earlier one, gives a
// different key, so nothing is skipped that could differ. Every resumed result is what a cold replay of the same features gives.
//
// What is kept (createDocumentEvaluator):
// - the latest successful evaluation's `prefix` (the bodies before its last step) and `complete` result; one `recent` earlier result
//   whose display meshes are at most RECENT_BYTES (returning to the previous value or Undo/Redo need not rebuild it); the input of
//   the step being edited while an edit session is open (`session`); and the `accepted` document's result, pinned from an evaluation
//   asked with `{ accepted: true }` (the editor's commits, Undo/Redo, marker moves, opening) until the next one, so Inspect, Export
//   and Analysis of the accepted model find it however many previews come between. None of these is ever evicted.
// - a ladder of `rungs`: checkpoints taken during the replay of an evaluation that is not a preview, after RUNG_MS of replay since
//   the last checkpoint (so after any step that alone took that long), or after RUNG_STEPS steps once they took RUNG_MIN_MS. A
//   marker move, Undo, Suppress, Delete or re-opening an earlier step resumes from the nearest rung before the first step that
//   differs, not from the first step. Previews take no rungs: their later steps belong to a value that is passing.
// - a failed evaluation's exact prefixes: the input of the failed step, the rungs and the session input it made before it (never a
//   result), so the editor's retry without that step, and the next attempt with another value, start there.
// - superseded results and prefixes of evaluations that are not previews (and failed-step inputs), at most RETAINED_COUNT, and at
//   most RUNG_COUNT rungs, each least recently used first out (resuming from one counts as a use). While the estimated memory of
//   everything retained exceeds RETAINED_BYTES, the least recently used of the first kind goes first, then rungs: a long walk of the
//   marker leaves many results behind and must not push out the rungs it is about to need. A preview's own checkpoints are released
//   at the next publication unless they are one of the kept ones above.
// Checkpoints are published only when an evaluation ends (successfully or with a failed step), never part-way. The estimate
// (retainedBytes) counts each shared shape, display record and imported mesh once: a shape's BRep at FACE_BYTES per face, a drawn
// body's triangulation (OCCT) and display arrays (JavaScript) at 16 bytes per array element, an imported mesh at 8.
const RUNG_MS = 200;
const RUNG_STEPS = 8;
const RUNG_MIN_MS = 30;
const RETAINED_COUNT = 12;
const RUNG_COUNT = 16;
// Measured (tests/kernel-reuse-benchmark.js, CALIBRATE): the WebAssembly heap never shrinks, and its high-water mark is set by replay
// working memory, not by checkpoints: 40 retained checkpoints of the 40-step plate (estimated 33 MiB) left a 163 MiB heap, retaining
// nothing 239 MiB (every marker step replayed); the filleted, shelled model peaked at 714 MiB before this ladder and 287 MiB with it.
// 256 MiB of retained estimate leaves room for heavier models under the 4 GiB wasm32 limit.
const RETAINED_BYTES = 256 * 1024 * 1024;
const RECENT_BYTES = 24 * 1024 * 1024;
const FACE_BYTES = 6 * 1024;
const displayBytes = (checkpoint) => checkpoint.bodies.reduce((bytes, body) => {
  const m = body.display?.mesh;
  return bytes + (m ? (m.vertices.length + m.normals.length + m.triangles.length) * 8 : 0);
}, 0);
const sameKeys = (a, b) => a.length === b.length && a.every((key, index) => key === b[index]);
function faceCount(shape) {
  let faces = [];
  try { faces = shape.faces; return faces.length; } catch { return 1; } finally { free(faces); }
}

// The resolved features before step `index` as that step sees them. A later Move of a sketch replaces the sketch's resolved entry
// (document.js resolveFeatures), keeping the version before it as `before`; steps ahead of that move see that earlier version.
function historyBefore(features, index) {
  const slice = features.slice(0, index);
  if (!slice.some((item) => item?.movedBy)) return slice;
  const order = new Map(features.map((item, at) => [item.id, at]));
  return slice.map((item) => { let version = item; while (version?.movedBy && (order.get(version.movedBy) ?? -1) >= index) version = version.before; return version; });
}

// What step reuse (step-reuse.js) may use of a replay: the step itself (replayStep), its reports and pattern records, and the reach
// tests it watches.
const stepReuseAccess = {
  stepKey, now, free, copyFact, releaseFact, patternKept, clone: cloneShape,
  reachBox: measuredReach, apart: boxesApart,
  watch(watcher) { reachWatch = watcher; },
  projected: () => projectedSketches,
  reports: () => ({ projected: projectedSketches, boundary: boundaryReports, joints: jointReports }),
  log: () => combinedLog,
  facts: () => stepFacts,
  setFact(index, fact) { const old = stepFacts.get(index); if (old && old !== fact) releaseFact(old); stepFacts.set(index, fact); },
  wantsFact: (feature) => factSources.has(feature.id) && feature.type !== 'move',
  wantsMove: (feature) => feature.type === 'move' && !feature.copy && carriesRecords(feature),
  booleans: () => booleansOverride,
};

// `limits` (tests, benchmarks): { retainedCount, rungCount, retainedBytes, rungMs, rungSteps, rungMinMs } replace the defaults above;
// `stepReuse: false` turns step reuse off, `stepCount` bounds how many step results it keeps (`internedKeys`: its interned keys).
export function createDocumentEvaluator(limits = {}) {
  const retainedCount = limits.retainedCount ?? RETAINED_COUNT;
  const rungCount = limits.rungCount ?? RUNG_COUNT;
  const retainedBytesLimit = limits.retainedBytes ?? RETAINED_BYTES;
  const rungMs = limits.rungMs ?? RUNG_MS;
  const rungSteps = limits.rungSteps ?? RUNG_STEPS;
  const rungMinMs = limits.rungMinMs ?? RUNG_MIN_MS;
  // Records of faces and edges a preview did not change, served again by exact identity (edge-table-kernel.js); `recordCache:
  // false` turns it off.
  const records = limits.recordCache === false ? null : createRecordCache(limits.recordCache ?? {});
  // Step results reused when a step's own inputs are unchanged, however much earlier in the document changed (step-reuse.js).
  // Its recordings are counted in the estimate below and evicted with the checkpoints (evict), and kept within the bound during an
  // evaluation too (bound, in evaluate).
  const reuse = limits.stepReuse === false ? null : createStepReuse(stepReuseAccess, { stepCount: limits.stepCount, internedKeys: limits.internedKeys, bytesOf: (body) => bodyBytes(body) });
  let entries = []; // every retained checkpoint except the session's
  let last = { prefix: null, complete: null };
  // The last exact preview may still be displayed by the client. Keep only a receipt, never
  // the transferred arrays. It expires on the very next evaluation, including a failed one.
  let previewDisplay = null;
  let recent = null;
  let accepted = null;
  let session = null;
  let analysisSnapshot = null;
  // How many steps the latest evaluation took from step recordings (kernel.worker.js checks those against a full replay on request).
  let lastReused = 0;
  // Pattern > Features face picks: the last asked document and what each of its steps made (faceFeature).
  let provenance = null;
  let clock = 0;
  // Keys are interned: equal keys of retained checkpoints are one string, so comparing them never reads a large step twice.
  const interned = new Map();
  // Estimated BRep bytes by shape hash (a clone has its source's hash), for shapes some checkpoint holds.
  const shapeBytes = new Map();
  // How long each step (by its key) took when it was last replayed, while some checkpoint holds that key: what a cold rebuild of a
  // document would cost (the geometry cache keeps only what is worth keeping, and looks only when a replay ahead is long).
  const stepCost = new Map();
  const release = (checkpoint) => { free(checkpoint.bodies.map((body) => body.shape)); checkpoint.facts?.forEach(releaseFact); };
  const keysOf = (features, intern = false) => features.map((feature) => {
    const key = stepKey(feature);
    const known = interned.get(key);
    if (known !== undefined) return known;
    if (intern) interned.set(key, key);
    return key;
  });
  const matches = (checkpoint, keys, limit) => checkpoint.keys.length <= limit && checkpoint.keys.every((key, index) => key === keys[index]);
  const exact = (keys) => [...entries, ...(session ? [session] : [])].find((checkpoint) => sameKeys(checkpoint.keys, keys)) ?? null;
  // The longest retained prefix of `keys` (at most `limit` steps) that holds what the document's later patterns need. One that
  // holds a round being edited (`edited`) must have built it with the stricter checks (`strict`, the positions that did).
  const strictFor = (checkpoint, features, edited) => !edited?.size || features.slice(0, checkpoint.keys.length).every((feature, index) => !edited.has(feature.id) || checkpoint.strict?.has(index));
  const resumable = (keys, limit, features, edited = null) => {
    let best = null;
    for (const checkpoint of [...entries, ...(session ? [session] : [])]) {
      if (best && checkpoint.keys.length <= best.keys.length) continue;
      if (matches(checkpoint, keys, limit) && factsCover(checkpoint.facts, features, checkpoint.keys.length) && strictFor(checkpoint, features, edited)) best = checkpoint;
    }
    return best;
  };
  let strictOf = null;
  // A checkpoint of the replay's current state (or of `maps`, the reports as they were before a failed step).
  const snapshot = (keys, bodies, extra = {}, maps = null) => {
    const copied = cloneBodies(bodies);
    try {
      return { keys, bodies: copied, projected: new Map(maps?.projected ?? projectedSketches), boundary: new Map(maps?.boundary ?? boundaryReports), joints: new Map(maps?.joints ?? jointReports), facts: copyFacts(stepFacts, keys.length), ...(strictOf ? { strict: strictOf(keys.length) } : {}), ...extra };
    } catch (error) { free(copied.map((body) => body.shape)); throw error; }
  };
  // The estimate the memory bound uses, by kind: BRep shapes, drawn bodies (triangulation and display arrays), imported meshes.
  // One body's share of the estimate on its own (a step recording's): its drawn record and its shape.
  const bodyBytes = (body) => {
    const mesh = body.display?.mesh;
    let total = mesh ? (mesh.vertices.length + mesh.normals.length + mesh.triangles.length) * 16 : 0;
    if (body.meshData) total += ((body.meshData.vertices?.length ?? 0) + (body.meshData.triangles?.length ?? 0)) * 8;
    if (body.shape) { try { total += (body.display?.faces?.[0]?.faceCount ?? faceCount(body.shape)) * FACE_BYTES; } catch { /* freed */ } }
    return total;
  };
  // `also`: checkpoints an evaluation has made but not yet published (counted with the retained ones, each shape once).
  const retainedParts = ({ steps = true, also = [] } = {}) => {
    const parts = new Map();
    const seen = new Set();
    const total = { brep: 0, drawn: 0, meshes: 0 };
    const add = (key, kind, bytes) => { if (!parts.has(key)) { parts.set(key, bytes); total[kind] += bytes; } };
    const visit = (body) => {
      const mesh = body.display?.mesh;
      if (mesh) add(body.display, 'drawn', (mesh.vertices.length + mesh.normals.length + mesh.triangles.length) * 16);
      if (body.meshData) add(body.meshData, 'meshes', ((body.meshData.vertices?.length ?? 0) + (body.meshData.triangles?.length ?? 0)) * 8);
      if (!body.shape) return;
      let hash;
      try { hash = body.shape.hashCode; } catch { return; }
      seen.add(hash);
      // A drawn body's display record already counts its faces; only an undrawn one is walked (once per shape).
      if (!shapeBytes.has(hash)) shapeBytes.set(hash, (body.display?.faces?.[0]?.faceCount ?? faceCount(body.shape)) * FACE_BYTES);
      add(hash, 'brep', shapeBytes.get(hash));
    };
    for (const checkpoint of [...entries, ...(session ? [session] : []), ...also]) checkpoint.bodies.forEach(visit);
    if (steps) reuse?.forEachBody(visit);
    if (steps) for (const hash of shapeBytes.keys()) if (!seen.has(hash)) shapeBytes.delete(hash);
    return total;
  };
  const retainedBytes = () => { const total = retainedParts(); return total.brep + total.drawn + total.meshes; };
  const pinned = () => new Set([last.prefix, last.complete, recent, accepted].filter(Boolean));
  const evict = () => {
    const kept = pinned();
    const over = () => retainedBytes() > retainedBytesLimit;
    // Over the bound, step results the latest evaluation did not use go first, then checkpoints as below, then any step result.
    reuse?.evict(over, { staleOnly: true });
    // Least recently used first; of one evaluation's rungs, the shortest (the cheapest to replay again).
    const oldest = (pool) => pool.reduce((a, b) => (b.used < a.used || (b.used === a.used && b.keys.length < a.keys.length) ? b : a));
    for (;;) {
      const others = entries.filter((checkpoint) => !kept.has(checkpoint) && !checkpoint.rung);
      const rungs = entries.filter((checkpoint) => !kept.has(checkpoint) && checkpoint.rung);
      let victim = others.length > retainedCount ? oldest(others) : rungs.length > rungCount ? oldest(rungs) : null;
      if (!victim && (others.length || rungs.length) && retainedBytes() > retainedBytesLimit) victim = oldest(others.length ? others : rungs);
      if (!victim) break;
      entries = entries.filter((checkpoint) => checkpoint !== victim);
      release(victim);
    }
    reuse?.evict(over);
    const live = new Set([...entries, ...(session ? [session] : [])].flatMap((checkpoint) => checkpoint.keys));
    for (const key of interned.keys()) if (!live.has(key)) interned.delete(key);
    for (const key of stepCost.keys()) if (!live.has(key)) stepCost.delete(key);
  };
  // Publish what an evaluation made. `made` are owned checkpoints (each is placed once; a duplicate of a retained one is released and
  // the retained one counts as used); `complete` is null for a failed evaluation (and for a classification, which keeps the latest
  // result as it is).
  const publish = ({ made, prefix = null, complete = null, sessionPrefix = null, origin, accept = false, succeeded }) => {
    const stamp = ++clock;
    const place = (checkpoint) => {
      if (!checkpoint) return null;
      if (entries.includes(checkpoint)) { checkpoint.used = stamp; if (origin === 'model') checkpoint.origin = 'model'; return checkpoint; }
      const twin = entries.find((other) => sameKeys(other.keys, checkpoint.keys));
      if (twin) {
        release(checkpoint);
        twin.used = stamp;
        if (checkpoint.isResult) twin.isResult = true;
        if (checkpoint.rung) twin.rung = true;
        if (origin === 'model') twin.origin = 'model';
        return twin;
      }
      Object.assign(checkpoint, { used: stamp, origin });
      entries.push(checkpoint);
      return checkpoint;
    };
    made.forEach(place);
    const placedPrefix = place(prefix);
    const placedComplete = place(complete);
    if (succeeded) {
      if (placedComplete) {
        recent = [last.complete, recent].find((checkpoint) => checkpoint && checkpoint.isResult && !sameKeys(checkpoint.keys, placedComplete.keys) && displayBytes(checkpoint) <= RECENT_BYTES) ?? null;
        if (accept) accepted = placedComplete;
      }
      last = { prefix: placedPrefix, complete: placedComplete ?? last.complete };
    }
    if (sessionPrefix) { if (session) release(session); session = sessionPrefix; }
    const kept = pinned();
    entries = entries.filter((checkpoint) => {
      if (checkpoint.origin !== 'preview' || checkpoint.used === stamp || kept.has(checkpoint)) return true;
      release(checkpoint);
      return false;
    });
    evict();
  };
  return {
    // `onProgress` (evaluation-progress.js) hears of each replayed step as it starts and of the meshing after the last one.
    evaluate(input, options = {}, onProgress = null) {
      const offered = previewDisplay;
      previewDisplay = null;
      if (options.export) return this.exportMesh(input, options.export);
      input.forEach(validateFeature);
      // The evaluation's own list: steps whose named face references this replay brings up to date are replaced in it, and their keys
      // with them (refreshNamedFaces), so the checkpoints are those of the brought-up-to-date document the interface then holds.
      const features = [...input];
      const inferIndex = options.inferProfileOperation ? features.findIndex(f => f.id === options.inferProfileOperation && (isProfileExtrude(f) || isMixedExtrude(f) || isForm(f) || isPipe(f))) : -1;
      if (options.inferProfileOperation && inferIndex < 0) throw new Error('Missing profile extrusion to classify.');
      // `inferTargets: { hidden }` also finds a new Extrude's default participating bodies (applyProfileTools) among the bodies
      // that are not hidden; `keepOperation` keeps the step's own operation (one the user chose) instead of inferring it.
      const inference = inferIndex < 0 ? null : { inferOperation: !options.keepOperation, ...(options.inferTargets ? { targets: true, hidden: new Set(options.inferTargets.hidden ?? []) } : {}) };
      const keys = keysOf(features, true);
      const sessionId = options.session?.id ?? null;
      if (sessionId !== null && session && session.id !== sessionId) { release(session); session = null; }
      const lastIndex = inferIndex < 0 ? features.length - 1 : inferIndex;
      // The end-prefix already covers the last (or the classified) step; index 0 has no input to keep.
      const sessionIndex = sessionId === null ? -1 : features.findIndex((feature) => feature.id === options.session.before);
      const keepSession = sessionIndex > 0 && sessionIndex < lastIndex;
      const origin = options.preview === true ? 'preview' : 'model';
      const edited = new Set([options.edited ?? []].flat());
      const cached = resumable(keys, inferIndex < 0 ? keys.length : inferIndex, features, edited);
      if (cached) cached.used = ++clock;
      let bodies = cached ? cloneBodies(cached.bodies) : [];
      projectedSketches = new Map(cached?.projected ?? []);
      boundaryReports = new Map(cached?.boundary ?? []);
      jointReports = new Map(cached?.joints ?? []);
      beginFaceRefresh();
      combinedLog.clear(); // which Features patterns of this evaluation combined their Booleans, or why not (mesh.patternBooleans)
      const made = [];
      let prefix = null;
      let complete = null;
      let sessionPrefix = null;
      let published = false;
      carryDisplays = options.preview === true;
      editedFeatures = edited;
      // The positions a checkpoint of this evaluation holds that were built with the stricter checks: the edited rounds before it
      // (each ran, or came from a checkpoint that had them strict) and those its source had.
      strictOf = (length) => new Set([...(cached?.strict ?? []), ...features.slice(0, length).flatMap((feature, index) => (edited.has(feature.id) ? [index] : []))]);
      recordCache = records;
      records?.begin();
      timing = options.timing ? { steps: {}, phases: {}, rebuilt: [], cached: cached?.keys.length ?? 0, reused: 0 } : null;
      const evaluateStarted = timing ? now() : 0;
      // `stepReuse: false` (step-reuse-setting.js, the user's switch): this evaluation neither reuses nor records step results.
      const reusing = options.stepReuse === false ? null : reuse;
      lastReused = 0;
      reusing?.begin({ preview: origin === 'preview', session: sessionId });
      // What the checkpoints leave of the bound for step recordings while this evaluation runs: the retained ones and those this
      // evaluation makes (rungs, the end-prefix, the session input), measured again each time it makes one.
      const room = () => {
        if (!reusing) return { limit: 0, held: 0 };
        const parts = retainedParts({ steps: false, also: [...made, prefix, sessionPrefix].filter((checkpoint) => checkpoint && !entries.includes(checkpoint)) });
        const held = parts.brep + parts.drawn + parts.meshes;
        return { limit: Math.max(0, retainedBytesLimit - held), held };
      };
      let recordingRoom = room();
      try {
        beginFacts(features, cached?.facts);
        const start = cached?.keys.length ?? 0;
        const historyIds = new Set(features.slice(0, start).map((feature) => feature.id));
        // An identical evaluation (including confirming a settled preview) keeps its retained preceding checkpoint.
        if (start === keys.length) prefix = entries.find((checkpoint) => checkpoint.keys.length === keys.length - 1 && matches(checkpoint, keys, keys.length)) ?? null;
        let sinceMs = 0, sinceSteps = 0;
        let staleFrom = Infinity;
        for (let index = start; index < features.length; index++) {
          if (index === lastIndex) { prefix = timed('checkpoint', () => snapshot(keys.slice(0, index), bodies)); sinceMs = 0; sinceSteps = 0; recordingRoom = room(); reusing?.bound(recordingRoom.limit, recordingRoom.held, false); }
          // Replaying through the session's step means no retained checkpoint already holds its exact input.
          if (keepSession && index === sessionIndex && (!session || cached !== session)) { sessionPrefix = snapshot(keys.slice(0, index), bodies, { id: sessionId }); sinceMs = 0; sinceSteps = 0; recordingRoom = room(); reusing?.bound(recordingRoom.limit, recordingRoom.held, false); }
          const feature = features[index];
          onProgress?.({ phase: 'step', done: index - start, total: features.length - start, from: start, featureId: feature.id });
          const maps = { projected: new Map(projectedSketches), boundary: new Map(boundaryReports), joints: new Map(jointReports) };
          const stepStarted = now();
          let reusedMs = null;
          try {
            refreshNamedFaces(features, index, bodies, (from) => { staleFrom = Math.min(staleFrom, from); });
            // Steps from `staleFrom` on were resolved again: each is keyed once, as the replay reaches it.
            if (index >= staleFrom) keys[index] = keysOf([features[index]], true)[0];
            const history = historyBefore(features, index);
            if (index === inferIndex) bodies = replayStep(features, index, bodies, history, (step, given) => instances.guard(step, given, (kept) => (isMixedExtrude(step) ? extrudeFace(step, kept, history, inference) : (isForm(step) ? formBodies : isPipe(step) ? pipeBodies : extrudeProfiles)(step, kept, inference, history))), false);
            else if (reusing) {
              // The step's recorded result when its own inputs are unchanged; otherwise it runs (and is recorded).
              const stepInput = bodies;
              // A round being edited (`edited`) always runs: its stricter checks may refuse what a recording kept.
              const step = reusing.step({ features, index, bodies: stepInput, history, historyIds, key: keys[index], run: () => replayStep(features, index, stepInput, history), force: editedFeatures.has(feature.id) });
              bodies = step.bodies;
              if (step.reused) { reusedMs = step.ms ?? 0; lastReused++; }
              reusing.bound(recordingRoom.limit, recordingRoom.held);
            } else bodies = replayStep(features, index, bodies, history);
          } catch (error) {
            // The failed step's exact input (its reports as they were before it ran) is kept for the retry. Not after a classified
            // step: those bodies are not what the document's keys give.
            if (index > 0 && index <= lastIndex && bodies.every(alive)) {
              try { made.push(snapshot(keys.slice(0, index), bodies, {}, maps)); } catch { /* nothing kept */ }
            }
            throw stepFailure(feature, error);
          }
          historyIds.add(feature.id);
          const ms = now() - stepStarted;
          // A reused step still costs what it took to build (what a cold rebuild would spend on it).
          stepCost.set(keys[index], reusedMs ?? ms);
          if (timing) { if (reusedMs === null) timing.steps[feature.id] = ms; else timing.reused++; }
          // A rung after this step, unless the prefix or the session input is about to be taken there.
          if (origin === 'model' && index + 1 < lastIndex && !(keepSession && index + 1 === sessionIndex)) {
            sinceMs += ms; sinceSteps++;
            if (sinceMs >= rungMs || (sinceSteps >= rungSteps && sinceMs >= rungMinMs)) {
              made.push(timed('checkpoint', () => snapshot(keys.slice(0, index + 1), bodies, { rung: true })));
              sinceMs = 0; sinceSteps = 0;
              if (reusing) { recordingRoom = room(); reusing.bound(recordingRoom.limit, recordingRoom.held, false); }
            }
          }
        }
        const meshStarted = timing ? now() : 0;
        if (bodies.length) onProgress?.({ phase: 'display' });
        // resumable has already compared the complete ordered keys, pattern facts and strict
        // checks for edited rounds. Never use an earlier prefix or a provisional Move display.
        const reuseDisplay = offered && options.reuseDisplay === offered.id && options.accepted === true &&
          origin === 'model' && !inference && !options.fromScratch && sessionId === offered.sessionId &&
          cached === last.complete && cached === offered.checkpoint && start === keys.length;
        const mesh = reuseDisplay ? { reusedDisplay: offered.id } : bodies.length ? meshBodies(bodies, features) : null;
        if (timing) timing.phases.mesh = now() - meshStarted;
        if (mesh && faceRefresh.size) mesh.faceRefresh = refreshReport();
        if (!reuseDisplay && mesh && projectedSketches.size) mesh.sketchProjections = projectionReport();
        if (!reuseDisplay && mesh && boundaryReports.size) mesh.boundaryCells = Object.fromEntries(boundaryReports);
        // A preview's own Features patterns (the Pattern panel's default follows it, pattern-ui.js); a step resumed from a checkpoint has none.
        if (mesh && options.preview === true && combinedLog.size) mesh.patternBooleans = Object.fromEntries(combinedLog);
        if (!reuseDisplay) withAssembly(mesh, bodies, features);
        complete = inference ? null : timed('checkpoint', () => snapshot(keys, bodies, { isResult: true }));
        // Publish cache state only after the entire replay and mesh succeed.
        published = true;
        publish({ made, prefix, complete, sessionPrefix, origin, accept: options.accepted === true, succeeded: true });
        if (origin === 'preview' && mesh && !inference && !mesh.faceRefresh && Number.isSafeInteger(options.displayId) &&
            !bodies.some((body) => body.display?.carried)) {
          previewDisplay = { id: options.displayId, sessionId, checkpoint: last.complete, triangles: mesh.triangles.length / 3 };
        }
        if (timing && mesh) mesh.timing = { ...timing, totalMs: now() - evaluateStarted,
          ...(reuseDisplay ? { triangles: offered.triangles, reusedDisplay: true } : { triangles: mesh.triangles.length / 3 }),
          ...(records ? { records: records.report() } : {}) };
        return inference ? { mesh, operation: inference.operation, ...(Array.isArray(inference.targets) ? { targets: inference.targets } : {}) } : mesh;
      } catch (error) {
        // A failure publishes only exact prefixes (rungs, the session input, the end-prefix and the failed step's input), never a result.
        if (!published) {
          published = true;
          try { publish({ made, prefix: entries.includes(prefix) ? null : prefix, sessionPrefix, origin, succeeded: false }); }
          catch { /* the evaluation's own error is what is reported */ }
        }
        throw error;
      } finally {
        reusing?.end();
        carryDisplays = false;
        editedFeatures = new Set();
        strictOf = null;
        recordCache = null;
        timing = null;
        endFacts();
        free(bodies.map((body) => body.shape));
        if (!published) {
          made.forEach(release);
          if (prefix && !entries.includes(prefix)) release(prefix);
          if (complete) release(complete);
          if (sessionPrefix) release(sessionPrefix);
        }
      }
    },
    // File > Export: the document's bodies meshed at the export quality (exportBodies), or written as STEP from the exact bodies
    // (`{ format: 'step' }`, step-export-kernel.js). Like Inspect it reads the cached bodies of
    // an identical document, or replays it from the longest retained prefix without caching anything, and leaves every checkpoint,
    // session and display mesh as it was. `{ format: 'step-bodies' }` only lists the bodies of an identical retained document
    // (stepBodyList), and answers null rather than replay.
    exportMesh(features, quality) {
      features.forEach(validateFeature);
      const keys = keysOf(features);
      const hit = exact(keys);
      if (quality?.format === 'step-bodies') return hit ? stepBodyList(hit.bodies) : null;
      const bodies = hit ? hit.bodies : replayBodies(features, resumable(keys, keys.length, features));
      try { return bodies.length ? (quality?.format === 'step' ? writeStepFile(bodies, quality) : exportBodies(bodies, quality)) : null; }
      finally { if (!hit) free(bodies.map((body) => body.shape)); }
    },
    // How many steps the latest evaluation took from step recordings instead of running them.
    lastStepReuse() { return lastReused; },
    // The editor ends its edit session (Apply, Cancel): the session's input checkpoint is released.
    endSession(id) {
      if (previewDisplay?.sessionId === id) previewDisplay = null;
      if (session && session.id === id) { release(session); session = null; }
      // So are the step recordings its previews made that no evaluation since has used.
      reuse?.endSession(id);
      // What the session's previews made is released, except what the last evaluation used (the accepted result's faces and edges).
      records?.prune(1);
    },
    // Read-only test/diagnostic view of what is retained: key-prefix lengths, never the bodies.
    retained() {
      return { checkpoints: entries.map((checkpoint) => checkpoint.keys.length), session: session ? { id: session.id, length: session.keys.length } : null };
    },
    // The same in detail (tests, benchmarks): each checkpoint's length, origin and role, and the estimate the bounds use.
    retainedDetail() {
      const roles = (checkpoint) => [['prefix', last.prefix], ['complete', last.complete], ['recent', recent], ['accepted', accepted]].filter(([, held]) => held === checkpoint).map(([role]) => role);
      return {
        checkpoints: entries.map((checkpoint) => ({ length: checkpoint.keys.length, origin: checkpoint.origin, result: Boolean(checkpoint.isResult), rung: Boolean(checkpoint.rung), roles: roles(checkpoint) })),
        session: session ? { id: session.id, length: session.keys.length } : null,
        bytes: retainedBytes(),
        bytesBy: retainedParts(),
        steps: reuse ? reuse.stats() : null,
        limits: { retainedCount, rungCount, retainedBytes: retainedBytesLimit, rungMs, rungSteps, rungMinMs },
      };
    },
    // Inspect's hand-over: the exact bodies of an identical cached document (the one on screen, normally), written losslessly
    // (brep-transfer.js) for the analysis worker, so it need not rebuild what this engine already holds. null when no retained
    // checkpoint is that document, or a body cannot be written: the analysis worker then rebuilds it. Read-only, like inspect.
    exactBodies(features) {
      features.forEach(validateFeature);
      const hit = exact(keysOf(features));
      if (!hit) return null;
      try { return { bodies: writeExactBodies(hit.bodies) }; } catch { return null; }
    },
    // ---- The geometry cache (geometry-cache.js) ----
    // `keys` of `features`, how many of their first steps a retained checkpoint already holds (`start`), and what replaying the rest
    // is estimated to cost by the step times known here (a step never replayed here counts as Infinity: on a fresh engine every
    // document is worth a look in the cache).
    replayEstimate(features) {
      features.forEach(validateFeature);
      const keys = keysOf(features);
      const start = resumable(keys, keys.length, features)?.keys.length ?? 0;
      let cost = 0;
      for (let index = start; index < keys.length && cost < Infinity; index++) cost += stepCost.get(keys[index]) ?? Infinity;
      return { keys, start, cost };
    },
    // The retained checkpoint of exactly `features`, as a copy the cache owns while it writes it (release() frees it): new handles
    // on its shapes (sharing their display records), its reports, its pattern facts, and the time each of its steps took. null when
    // no checkpoint is that document.
    cacheSource(features) {
      features.forEach(validateFeature);
      const hit = exact(keysOf(features));
      if (!hit) return null;
      // Each body with its shape's marks (`shapeMarks`, plain data the cache keeps beside the record).
      const bodies = cloneBodies(hit.bodies).map((body) => { const marks = body.shape ? shapeMarks(body.shape) : null; return marks ? { ...body, shapeMarks: marks } : body; });
      let facts;
      try { facts = copyFacts(hit.facts ?? new Map()); } catch (error) { free(bodies.map((body) => body.shape)); throw error; }
      return {
        keys: hit.keys, bodies, facts, projected: new Map(hit.projected), boundary: new Map(hit.boundary), joints: new Map(hit.joints),
        stepMs: hit.keys.map((key) => stepCost.get(key) ?? 0),
        release() { free(bodies.map((body) => body.shape)); facts.forEach(releaseFact); },
      };
    },
    // A complete checkpoint read from the cache (geometry-cache.js checkpointOf; the evaluator takes ownership of its shapes): it is
    // retained like the result of an evaluation of those steps, so the next evaluation of that document, or of one that continues it,
    // resumes from it.
    seedCheckpoint({ keys, bodies, projected, boundary, joints, facts, stepMs = [] }) {
      for (const body of bodies) if ('shapeMarks' in body) { markShape(body.shape, body.shapeMarks); delete body.shapeMarks; }
      const held = keys.map((key) => { const known = interned.get(key); if (known !== undefined) return known; interned.set(key, key); return key; });
      const checkpoint = { keys: held, bodies, projected, boundary, joints, facts, isResult: true };
      const twin = entries.find((other) => sameKeys(other.keys, checkpoint.keys));
      if (twin) { release(checkpoint); twin.used = ++clock; return; }
      held.forEach((key, index) => { if (Number.isFinite(stepMs[index]) && !stepCost.has(key)) stepCost.set(key, stepMs[index]); });
      Object.assign(checkpoint, { used: ++clock, origin: 'model' });
      entries.push(checkpoint);
      evict();
    },
    // Expensive read-only tools use a separate worker and one exact-body snapshot. Repeated changes
    // to analysis settings reuse geometry without entering the modeling preview checkpoints. The snapshot is, in order of
    // preference: the one already held, `handed` (the modeling engine's own bodies of this document: exactBodies), a cached
    // checkpoint, or a rebuild that reports each step ({ phase: 'rebuild', current, total }). `{ op: 'prepare' }` only makes it.
    analyze(features, request, progress = () => {}, handed = null) {
      features.forEach(validateFeature);
      const keys = keysOf(features);
      let bodies;
      if (analysisSnapshot && sameKeys(analysisSnapshot.keys, keys)) bodies = cloneBodies(analysisSnapshot.bodies);
      else {
        const hit = exact(keys);
        if (hit) bodies = cloneBodies(hit.bodies);
        else if (handed) {
          progress({ phase: 'handover' });
          bodies = readExactBodies(handed);
        } else {
          const from = resumable(keys, keys.length, features);
          progress({ phase: 'rebuild', current: from?.keys.length ?? 0, total: features.length });
          bodies = replayBodies(features, from, (current, total) => progress({ phase: 'rebuild', current, total }));
        }
        try {
          const retained = cloneBodies(bodies);
          if (analysisSnapshot) release(analysisSnapshot);
          analysisSnapshot = { keys, bodies: retained };
        } catch (error) { free(bodies.map((body) => body.shape)); throw error; }
      }
      try { return request?.op === 'prepare' ? { prepared: true, bodies: bodies.length } : runSolidAnalysis(bodies, request, progress); }
      finally { free(bodies.map((body) => body.shape)); }
    },
    // Inspect > Measure: exact queries about the accepted document (pinned: see `accepted` above). They read the cached bodies of an
    // identical document (or replay it from the longest retained prefix without caching anything) and never change a checkpoint.
    inspect(features, request) {
      features.forEach(validateFeature);
      const keys = keysOf(features);
      const hit = exact(keys);
      const bodies = hit ? cloneBodies(hit.bodies) : replayBodies(features, resumable(keys, keys.length, features));
      let extras = [];
      try {
        // A face chain is about one exact body; sketch profiles and curves are not asked for.
        const sketches = request?.op === 'face-chain' ? { extra: [] } : inspectSketchBodies(features);
        extras = sketches.extra;
        const result = runInspect([...bodies.filter(body=>body.shape), ...extras], request);
        if (request?.op === 'topology') result.diagnostics = sketches.diagnostics;
        return result;
      } finally {
        free([...bodies, ...extras].map((body) => body.shape));
      }
    },
    // Pattern > Features: which step of `features` (the resolved document before the pattern) made a face, or the faces a step made
    // (createProvenance). The first question about a document replays it once with what each step made; later ones (hovering other
    // faces) read that. One document is kept; it never touches a checkpoint or the preview caches.
    faceFeature(features, request) {
      features.forEach(validateFeature);
      const keys = keysOf(features);
      if (!provenance || !sameKeys(provenance.keys, keys)) {
        if (provenance) provenance.state.dispose();
        provenance = null;
        provenance = { keys, state: createProvenance(features) };
      }
      return request?.op === 'prepare' ? { prepared: true } : provenance.state.query(request);
    },
    // Speed Up Pattern (pattern-speedup-kernel.js): `baseline` (the document) and `candidate` (the same with `request.patterns`
    // combined) built exactly and compared. The candidate is replayed from a checkpoint before its first converted pattern, so the
    // pattern is built and reports what it did; a candidate that passes is retained as a result checkpoint, so committing it does
    // not build it again. Nothing else changes.
    patternSpeedup(baseline, candidate, request = {}) {
      baseline.forEach(validateFeature);
      candidate.forEach(validateFeature);
      const build = (features, { from = null } = {}) => {
        const keys = keysOf(features);
        const hit = from === null ? exact(keys) : null;
        if (hit) return { keys, bodies: cloneBodies(hit.bodies), projected: hit.projected, boundary: hit.boundary, joints: hit.joints, combined: {} };
        patternBooleanReport();
        const bodies = replayBodies(features, resumable(keys, from ?? keys.length, features));
        return { keys, bodies, projected: new Map(projectedSketches), boundary: new Map(boundaryReports), joints: new Map(jointReports), combined: patternBooleanReport() };
      };
      const keep = (built) => this.seedCheckpoint({ keys: built.keys, bodies: built.bodies, projected: built.projected, boundary: built.boundary, joints: built.joints, facts: new Map() });
      return checkPatternSpeedup({ baseline, candidate, request, build, keep });
    },
    dispose() {
      if (provenance) provenance.state.dispose();
      provenance = null;
      records?.dispose();
      reuse?.dispose();
      entries.forEach(release);
      entries = [];
      previewDisplay = null;
      last = { prefix: null, complete: null };
      recent = null;
      accepted = null;
      if (session) release(session);
      session = null;
      if (analysisSnapshot) release(analysisSnapshot);
      analysisSnapshot = null;
      interned.clear();
      shapeBytes.clear();
      stepCost.clear();
    },
  };
}
