// Move, Align and construction references picked on a named edge, vertex or face store its persistent name beside what they stored
// before (move-pick.js namedRef, snapshotName; docs/TOPOLOGY_NAMING.md, *Move, Align and construction references*), and the kernel
// finds the item by its name first (reference-names-kernel.js), bringing the stored index, count and geometry (a Move's) or the fixed
// snapshot (a construction step's) up to date: the step follows the item through upstream edits that move it and shift the bodies'
// indices, and is refused, never moved onto another item, where the item is gone or no longer gives what the step needs.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { centerRef, edgeLineRef, faceAxisRef, faceCenterRef, faceRefOf, midpointRef, namedRef, otherEdgeAt, snapshotName, vertexRef } from '../src/move-pick.js';
import { applyFaceRefresh, faceSlotOf, fullNamesVersion, namedReferences, slotPath, storedFaceName } from '../src/face-names.js';
import { curveFromSamples, edgeReference, surfaceReference } from '../src/construction.js';
import { createConstructionTool } from '../src/construction-tool.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';
import { EDITS, casesOf, chamferEdgeOf, modelSteps, valuesOf, withoutNames } from './move-main-record.js';
import { failOnLookupErrors } from './lookup-error-helpers.js';


const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const near = (p, q, tolerance = 1e-6) => p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance);
const sameJSON = (x, y) => JSON.stringify(x) === JSON.stringify(y);

// ---- Picks with names, as the Move, Align and Construct pickers make them ---------------------------------------------------------
const MOVE_PATHS = [['axis'], ['from'], ['to'], ['align', 'from'], ['align', 'to']];
const at = (value, path) => path.reduce((item, key) => item?.[key], value);
const put = (value, path, leaf) => {
  const [key, ...rest] = path;
  const next = rest.length ? put(value[key], rest, leaf) : leaf;
  return Array.isArray(value) ? value.map((item, index) => (index === key ? next : item)) : { ...value, [key]: next };
};
// A Move step's references with their names (move-pick.js namedRef, which pickReference({ named: true }) applies).
const namedMove = (mesh, step) => MOVE_PATHS.reduce((out, path) => (at(out, path) ? put(out, path, namedRef(mesh, at(out, path))) : out), step);
// The edge record a construction snapshot was picked on (an edge's records by its ends, a circle's by its samples' plane).
const edgeRecord = (mesh, ref) => (ref.segment
  ? mesh.edges.find((edge) => (near(edge.a, ref.segment.a) && near(edge.b, ref.segment.b)) || (near(edge.a, ref.segment.b) && near(edge.b, ref.segment.a)))
  : mesh.edges.find((edge) => edge.curve === 'CIRCLE' && edge.body === ref.curve.body && near(curveFromSamples(edge.points, edge.body).curve.center, ref.curve.center)));
// A construction step with the names its pickers store (construct-scene.js / construction-ui.js: snapshotName beside each snapshot; on an axis or
// a point, a plane slot's face and a point on a face's face in `refNames` too, its `faceNames` as the version before wrote them).
function namedConstruction(mesh, step) {
  const slots = step.method === 'threePoints' ? ['p0', 'p1', 'p2'] : Object.keys(step).filter((key) => !['id', 'type', 'method', 'faceNames', 'distance', 'angle', 'position', 'along'].includes(key));
  const refNames = {};
  const faceOf = (frame) => mesh.faces.find((item) => item.plane && sameJSON(item.plane, frame));
  for (const slot of slots) {
    const ref = at(step, slotPath(slot));
    let name = null;
    if (ref?.segment || ref?.curve) name = snapshotName(mesh, ref, { edge: edgeRecord(mesh, ref) });
    else if (ref?.xyz) name = snapshotName(mesh, ref, { body: mesh.edges.find((edge) => near(edge.a, ref.xyz) || near(edge.b, ref.xyz))?.body });
    else if (ref?.surface) name = snapshotName(mesh, ref, { face: mesh.faces.find((face) => face.body === ref.surface.body && face.axis?.kind === ref.surface.kind) });
    else if (step.type !== 'plane' && faceSlotOf(ref)) {
      const face = faceOf(faceSlotOf(ref).plane.frame);
      if (face?.name) name = { body: face.body, name: storedFaceName(face.name) };
    }
    if (name) refNames[slot] = name;
  }
  return { ...step, ...(Object.keys(refNames).length ? { refNames } : {}) };
}
const named = (mesh, { kind, step }) => (kind === 'move' ? namedMove(mesh, step) : namedConstruction(mesh, step));

// The model as picked, its picks with names, and the chamfer the 'chamfer' edit inserts.
let base, mesh, chamfer, cases;
failOnLookupErrors();
before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  base = modelSteps();
  mesh = run(base);
  chamfer = chamferEdgeOf(mesh);
  cases = casesOf(mesh).map((item) => ({ ...item, named: named(mesh, item) }));
});
const edited = (edit) => modelSteps(edit, chamfer);

test('every reference shape picked on a named item stores the item\'s name beside what it stored before', () => {
  for (const { id, kind, step, named: picked } of cases) {
    validateFeature(picked);
    assert.deepEqual(withoutNames(picked), withoutNames(step), `${id}: nothing else changes`);
    if (kind === 'move') {
      for (const path of MOVE_PATHS) {
        const ref = at(picked, path);
        if (!ref?.body) continue;
        assert.ok(ref.name, `${id} ${path.join('.')}: named`);
        if (ref.kind === 'vertex') assert.ok(ref.meets, `${id}: a vertex names the edge that meets it there`);
        if (ref.kind === 'edge') assert.equal(typeof ref.straight, 'boolean', `${id}: whether the edge was straight`);
      }
    } else {
      const snapshots = (step.method === 'threePoints' ? ['p0', 'p1', 'p2'] : Object.keys(step)).filter((slot) => ['segment', 'curve', 'xyz', 'surface'].some((key) => at(step, slotPath(slot))?.[key]));
      for (const slot of snapshots) assert.ok(picked.refNames?.[slot]?.name && picked.refNames[slot].body, `${id} ${slot}: named`);
      if (step.method === 'axisNormalAt') assert.deepEqual(picked.refNames.support, { body: 'b1', name: { faces: ['b1:+n'] } }, 'a point on a face names the face');
      if (step.type !== 'plane') assert.deepEqual(picked.faceNames, step.faceNames, `${id}: an axis's or a point's face names as the version before wrote them`);
    }
    assert.ok(namedReferences(picked).length > 0, `${id}: the kernel looks for it by name`);
  }
  const rotate = cases.find((item) => item.id === 'rotEdge').named;
  assert.deepEqual(rotate.axis.name, { faces: [['b1:+n'], ['b1:-v']] });
  const vertex = cases.find((item) => item.id === 'ptVertex').named;
  assert.deepEqual([vertex.to.name, vertex.to.meets].map((name) => name.faces), [[['b1:+n'], ['b1:-v']], [['b1:+u'], ['b1:-v']]], 'the top front edge, met there by the front right edge');
});

// The item a named reference means, found again on an edited model by a fresh pick of the record carrying the same name (and for a
// vertex, the end that the record of its `meets` name shares): the reference the pickers would make there, or null where no record
// carries the name (the item is gone). Construction snapshots are oriented as the kernel keeps them (the stored sense).
function freshPick(now, picked, kind) {
  const edgeNamed = (body, name) => now.selectionEdges.filter((edge) => edge.body === body && sameJSON(edge.name, name));
  const faceNamed = (body, name) => now.faces.filter((face) => face.body === body && face.name && sameJSON(storedFaceName(face.name), name));
  const vertexPoint = (body, name, meets) => {
    const [edge] = edgeNamed(body, name), [other] = edgeNamed(body, meets);
    if (!edge || !other) return null;
    const ends = [edge.a, edge.b].filter((end) => near(end, other.a, 1e-9) || near(end, other.b, 1e-9));
    return ends.length === 1 ? { edge, point: ends[0] } : null;
  };
  if (kind === 'move') {
    let out = picked;
    for (const path of MOVE_PATHS) {
      const ref = at(picked, path);
      if (!ref?.name) continue;
      let fresh = null;
      if (ref.kind === 'vertex') { const found = vertexPoint(ref.body, ref.name, ref.meets); fresh = found && vertexRef(found.edge, found.point); }
      else if (['midpoint', 'center', 'edge'].includes(ref.kind)) {
        const [edge] = edgeNamed(ref.body, ref.name);
        fresh = edge && (ref.kind === 'midpoint' ? midpointRef(edge) : ref.kind === 'center' ? edge.circle && centerRef(edge) : edgeLineRef(edge));
      } else {
        const [face] = faceNamed(ref.body, ref.name);
        fresh = face && (ref.kind === 'face' ? faceRefOf(now, face) : ref.kind === 'face-center' ? faceCenterRef(now, face) : faceAxisRef(now, face));
        // (A face's axis keeps its picked sense, move-kernel.js faceAxisLine.)
        if (fresh?.kind === 'face-axis' && fresh.at.dir.reduce((sum, value, i) => sum + value * ref.at.dir[i], 0) < 0) fresh = { ...fresh, at: { ...fresh.at, dir: fresh.at.dir.map((value) => -value) } };
      }
      if (!fresh) return null;
      out = put(out, path, fresh);
    }
    return out;
  }
  let out = picked;
  for (const [slot, entry] of Object.entries(picked.refNames ?? {})) {
    const path = slotPath(slot), ref = at(picked, path);
    let fresh = null;
    if (faceSlotOf(ref)) {
      const [face] = faceNamed(entry.body, entry.name);
      if (!face?.plane) return null;
      out = put(out, path, faceSlotOf(ref).nested ? { ...ref, plane: { frame: face.plane } } : { frame: face.plane });
      continue;
    }
    if (ref.xyz) fresh = (() => { const found = vertexPoint(entry.body, entry.name, entry.meets); return found && { xyz: found.point }; })();
    else if (ref.segment) {
      const [edge] = edgeNamed(entry.body, entry.name);
      if (edge?.line !== false && edge && edge.points.length === 6) {
        const ab = edgeReference(edge.a, edge.b, [], { moved: true }).segment;
        const along = (ab.b[0] - ab.a[0]) * (ref.segment.b[0] - ref.segment.a[0]) + (ab.b[1] - ab.a[1]) * (ref.segment.b[1] - ref.segment.a[1]) + (ab.b[2] - ab.a[2]) * (ref.segment.b[2] - ref.segment.a[2]);
        fresh = { segment: along >= 0 ? ab : { a: ab.b, b: ab.a } };
      }
    } else if (ref.curve) {
      const [edge] = edgeNamed(entry.body, entry.name);
      if (edge?.curve === 'CIRCLE') {
        // As a pick on it makes it, run the way the stored curve runs (its sense about its axis kept).
        const sense = (curve) => (curve.kind === 'circle' ? curve.normal : curve.normal.map((value) => value * Math.sign(curve.sweep)));
        let curve = curveFromSamples(edge.points, edge.body).curve;
        if (sense(curve).reduce((sum, value, i) => sum + value * sense(ref.curve)[i], 0) < 0) {
          const points = [];
          for (let i = edge.points.length / 3 - 1; i >= 0; i--) points.push(...edge.points.slice(i * 3, i * 3 + 3));
          curve = curveFromSamples(points, edge.body).curve;
        }
        fresh = { curve };
      }
    } else if (ref.surface) {
      const [face] = faceNamed(entry.body, entry.name);
      const surface = face && face.axis?.kind === ref.surface.kind ? surfaceReference(face, []) : null;
      if (surface) {
        const flip = surface.surface.dir.reduce((sum, value, i) => sum + value * ref.surface.dir[i], 0) < 0;
        fresh = { surface: { ...surface.surface, dir: flip ? surface.surface.dir.map((value) => -value) : surface.surface.dir } };
      }
    }
    if (!fresh) return null;
    out = put(out, path, fresh);
  }
  // (A construction plane's face names; an axis's or a point's are not read.)
  for (const [slot, name] of Object.entries(picked.type === 'plane' ? picked.faceNames ?? {} : {})) {
    const [face] = faceNamed(name.body, withoutBody(name));
    if (!face?.plane) return null;
    const held = picked[slot];
    out = { ...out, [slot]: held.plane && Array.isArray(held.at) ? { ...held, plane: { frame: face.plane } } : { frame: face.plane } };
  }
  return out;
}
const withoutBody = ({ body: _body, ...rest }) => rest;
const closeValues = (x, y) => (typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= 1e-5
  : Array.isArray(x) ? Array.isArray(y) && x.length === y.length && x.every((item, i) => closeValues(item, y[i]))
    : x && typeof x === 'object' ? Boolean(y) && typeof y === 'object' && Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((key) => closeValues(x[key], y[key])) : x === y);
const resultOf = ({ refresh: _refresh, ...rest }) => rest;

test('property: after each upstream edit every named reference resolves to the same named item, or is refused', () => {
  for (const edit of EDITS) {
    const steps = edited(edit);
    const now = run(steps);
    for (const { id, kind, named: picked } of cases) {
      const got = valuesOf([...steps, picked], kind);
      const fresh = freshPick(now, picked, kind);
      if (!fresh) { assert.ok(got.failed, `${id} after ${edit}: the item is gone, so the step is refused: ${JSON.stringify(got)}`); continue; }
      assert.ok(!got.failed, `${id} after ${edit}: ${got.message}`);
      const want = valuesOf([...steps, withoutNames(fresh)], kind);
      // (A circle's snapshot is brought up to date from the edge's exact points, a pick makes it from the display's samples of it:
      // the same circle to far better than a micrometre.)
      assert.ok(closeValues(resultOf(got), resultOf(want)), `${id} after ${edit}: on the same item as a fresh pick of it: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
    }
  }
});

test('the main-recorded unnamed references and their named picks agree wherever nothing upstream changed', () => {
  for (const { id, kind, step, named: picked } of cases) {
    const plain = valuesOf([...base, withoutNames(step)], kind), withNames = valuesOf([...base, picked], kind);
    assert.deepEqual(withNames, plain, `${id}: as picked, a name changes nothing (nothing brought up to date)`);
  }
});

test('a Move follows its named edge, vertex and face where the index guard refuses, and brings the stored values up to date', () => {
  const steps = edited('hole');
  for (const id of ['rotEdge', 'ptVertex', 'ptMid', 'ptFace', 'alPlane', 'alLine', 'alFront', 'posVertex']) {
    const picked = cases.find((item) => item.id === id).named;
    assert.ok(valuesOf([...steps, withoutNames(picked)], 'move').failed, `${id}: without its names, the hole upstream (more faces and edges) makes the index guard refuse`);
    const mesh2 = run([...steps, picked]);
    assert.ok(mesh2.faceRefresh?.[id], `${id}: brought up to date`);
    const moved = applyFaceRefresh([picked], mesh2.faceRefresh)[0];
    validateFeature(moved);
    // Brought up to date, the step resolves by today's guard alone (its index, count and geometry), names or not, to the same place.
    assert.deepEqual(valuesOf([...steps, withoutNames(moved)], 'move'), { ...valuesOf([...steps, picked], 'move'), refresh: null });
    for (const path of MOVE_PATHS) if (at(picked, path)?.name) assert.deepEqual(at(moved, path).name, at(picked, path).name, 'the stored name is kept');
  }
});

test('a construction axis, point or plane follows its named edge, vertex or face; without names its snapshot stays where it was', () => {
  for (const [id, want] of [['axEdge', { line: { point: [0, 0, 2], dir: [1, 0, 0] } }], ['poVertex', { xyz: [20, 0, 2] }], ['poCenter', { xyz: [40, 5, -8] }], ['axCylinder', { line: { point: [40, 5, 2], dir: [0, 0, 1] } }]]) {
    const item = cases.find((entry) => entry.id === id);
    const got = valuesOf([...edited('reverse'), item.named], item.kind);
    assert.deepEqual(resultOf(got), want, `${id} on the reversed block or cylinder`);
    assert.ok(got.refresh?.[id], `${id}: the snapshot brought up to date`);
    assert.equal(valuesOf([...edited('reverse'), withoutNames(item.step)], item.kind).refresh, null, `${id} without names: fixed`);
  }
  const resized = cases.find((entry) => entry.id === 'poPathLine');
  assert.deepEqual(resultOf(valuesOf([...edited('resize'), resized.named], 'point')), { xyz: [6.5, 0, 12] }, 'a quarter of the way along the longer edge');
  const facepoint = cases.find((entry) => entry.id === 'axNormalAt');
  assert.deepEqual(resultOf(valuesOf([...edited('reverse'), facepoint.named], 'axis')), { line: { point: [5, 5, 2], dir: [0, 0, 1] } }, 'a point on the face rides with the face');
});

test('a named reference whose item is removed upstream is refused, never moved onto another item', () => {
  // A chamfer on the top front edge itself: the edge, and the vertex at its right end, are gone.
  const topFront = mesh.edges.find((edge) => edge.body === 'b1' && near(edge.m, [10, 0, 12]));
  const cut = [...base.slice(0, -1), { id: 'r1', type: 'round', body: 'b1', kind: 'chamfer', size: 1, edges: [{ a: topFront.a, m: topFront.m, b: topFront.b, d: topFront.d, name: topFront.name }] }, base.at(-1)];
  for (const id of ['rotEdge', 'ptVertex', 'posVertex', 'axEdge', 'axTwoPoints', 'poVertex', 'poTwoEdges', 'poPathLine', 'plAngle', 'plTwoEdges', 'plThreePoints', 'plPerpendicular']) {
    const item = cases.find((entry) => entry.id === id);
    const got = valuesOf([...cut, item.named], item.kind);
    assert.ok(got.failed === id && /no longer exists\. Edit the step and select it again\./.test(got.message), `${id}: ${JSON.stringify(got)}`);
  }
  // The cylinder made a box (same id): its side, circles and axis are gone.
  const boxed = base.map((step) => (step.id === 'c1' ? { id: 'c1', type: 'box', operation: 'new', placement: XY, u: 37, v: 2, length: 6, width: 6, height: 10 } : step));
  for (const id of ['rotCircle', 'rotFace', 'ptCenter', 'alAxis', 'axCylinder', 'poCenter', 'poPathCurve', 'plTangent', 'plPathCurve']) {
    const item = cases.find((entry) => entry.id === id);
    const got = valuesOf([...boxed, item.named], item.kind);
    assert.ok(got.failed === id && /no longer exists/.test(got.message), `${id}: ${JSON.stringify(got)}`);
  }
});

// A D-shaped profile (e1 bottom, e2 an arc bulging along +X about (10, 5), e3 top, e4 left) extruded as a body (f2), with a small block
// (f3) to move: `straight` makes e2 a line (the same ids and counts), `swapped` makes e2 a line and e1 an arc, so e1's cylinder takes
// the index e2's side had, with the same count (tests/pattern-names.test.js).
function dBody({ straight = false, swapped = false } = {}) {
  const sketch = swapped
    ? sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], d: [5, 0] }, lines: { e4: ['p4', 'p1'], e2: ['p2', 'p3'], e3: ['p3', 'p4'] }, arcs: { e1: ['d', 'p1', 'p2', true] } })
    : sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], c: [10, 5] },
      lines: { e1: ['p1', 'p2'], e3: ['p3', 'p4'], e4: ['p4', 'p1'], ...(straight ? { e2: ['p2', 'p3'] } : {}) },
      arcs: straight ? {} : { e2: ['c', 'p2', 'p3', true] } });
  const key = analyzeSketch(sketch).profiles[0].key;
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [key], operation: 'new', distance: 5 },
    { id: 'f3', type: 'box', operation: 'new', placement: XY, u: 30, v: 0, length: 4, width: 4, height: 4 }];
}
test('a named face or edge that no longer gives what the step needs is refused; with the count unchanged the index guard alone would take another', () => {
  const curved = run(dBody());
  const side = curved.faces.find((face) => face.body === 'f2' && face.axis?.kind === 'cylinder');
  const arc = curved.selectionEdges.find((item) => item.body === 'f2' && item.circle && item.m[2] > 4.9);
  const rotate = (axis) => ({ id: 'f4', type: 'move', bodies: ['f3'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis, angle: 30 });
  const onFace = rotate(namedRef(curved, faceAxisRef(curved, side)));
  const onArc = rotate(namedRef(curved, edgeLineRef(arc)));
  assert.equal(onArc.axis.straight, false);
  const surface = { id: 'f4', type: 'axis', method: 'axisCylinder', surface: surfaceReference(side, []) };
  const axis = { ...surface, refNames: { surface: snapshotName(curved, surface.surface, { face: side }) } };
  for (const step of [onFace, onArc, axis]) assert.ok(!run([...dBody(), step]).error);
  // e2 made a line: the name finds the side, flat now, and the top edge, straight now.
  for (const step of [onFace, onArc, axis]) assert.throws(() => run([...dBody({ straight: true }), step]), /on f2 that this step references no longer exists\. Edit the step and select it again\./);
  // e2 a line and e1 an arc: the stored index and count find e1's cylinder, which the index guard takes without the name.
  assert.ok(!run([...dBody({ swapped: true }), withoutNames(onFace)]).error, 'without the name, the index guard takes e1\'s cylinder (as before names)');
  assert.throws(() => run([...dBody({ swapped: true }), onFace]), /The cylindrical, conical or toroidal face on f2 that this step references no longer exists\./);
});

test('a named Move reference whose name is not on a named body is refused where the index guard would take what the stored index now gives', () => {
  // The block's top front edge picked, then the block rebuilt from a box of another id under the same body id? No: a named body whose
  // edge is gone while the count stays: a box whose top front edge is replaced by the same count of edges (a chamfer of another edge
  // of the same body adds as many edges as the first chamfer).
  const topFront = mesh.edges.find((edge) => edge.body === 'b1' && near(edge.m, [10, 0, 12]));
  const topBack = mesh.edges.find((edge) => edge.body === 'b1' && near(edge.m, [10, 10, 12]));
  const chamferOn = (edge) => [...base.slice(0, -1), { id: 'r1', type: 'round', body: 'b1', kind: 'chamfer', size: 1, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] }, base.at(-1)];
  const picked = run(chamferOn(topBack));
  const edge = picked.selectionEdges.find((item) => item.body === 'b1' && item.line && near(item.m, [10, 0, 12]));
  const move = { id: 'mv', type: 'move', bodies: ['mb'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis: namedRef(picked, edgeLineRef(edge)), angle: 30 };
  assert.ok(!run([...chamferOn(topBack), move]).error);
  // The chamfer moved onto the picked edge itself: the same counts, the picked edge gone, another edge at its index.
  const other = run(chamferOn(topFront));
  assert.equal(other.selectionEdges.filter((item) => item.body === 'b1').length, picked.selectionEdges.filter((item) => item.body === 'b1').length, 'the same edge count');
  assert.ok(!valuesOf([...chamferOn(topFront), withoutNames(move)], 'move').failed, 'without the name, the index guard takes the edge now at the stored index');
  assert.match(valuesOf([...chamferOn(topFront), move], 'move').message, /The edge on b1 that this step references no longer exists/);
});

test('on a body without names (a step not named yet made it last) a named reference resolves by today\'s guard, unchanged', () => {
  const scaled = (edit) => [...edited(edit), { id: 'sc', type: 'scale', bodies: ['b1', 'c1'], point: [0, 0, 0], kind: 'uniform', factor: 1 }];
  const now = run(scaled(null));
  assert.ok(!now.faces.some((face) => face.body === 'b1' && face.name), 'the scaled block has no names');
  for (const edit of EDITS) {
    for (const { id, kind, named: picked } of cases) {
      assert.deepEqual(valuesOf([...scaled(edit), picked], kind), valuesOf([...scaled(edit), withoutNames(picked)], kind), `${id} after ${edit}`);
    }
  }
});

// ---- Names with marks: picks on a pattern's copy, a Mirror's image, a shelled and a face-edited body ---------------------------------
test('a pick on a pattern copy, a Mirror image, a shelled or a face-edited body stores the mark its names need, and the file version follows', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const mover = { id: 'f9', type: 'box', operation: 'new', placement: XY, u: 0, v: -30, length: 4, width: 4, height: 4 };
  const models = {
    pattern: { steps: [box, { id: 'f2', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 20 }] }], body: 'f2:1,0:f1', full: 23, version: 23 },
    mirror: { steps: [box, { id: 'f2', type: 'mirror', objectType: 'bodies', objects: ['f1'], operation: 'new', plane: { kind: 'plane', ref: { origin: 'YZ' } } }], body: 'f2:mirror:f1', full: 23, version: 23 },
    // (The release names a shelled body's faces as this version does: a pick there stores the name unmarked.)
    shell: { steps: [box, { id: 'f2', type: 'shell', body: 'f1', faces: [], direction: 'inside', insideThickness: 1, outsideThickness: 0, kind: 'sharp', tangentChain: false }], body: 'f1', full: undefined, version: 9 },
    faceEdit: { steps: [box, { id: 'f2', type: 'offset-face', body: 'f1', faces: [{ index: 1, center: [10, 5, 5] }], distance: 2 }], body: 'f1', full: true, version: 22 },
    plain: { steps: [box], body: 'f1', full: undefined, version: 9 },
  };
  for (const [label, model] of Object.entries(models)) {
    const steps = [...model.steps, mover];
    const now = run(steps);
    assert.ok(!now.error, `${label}: ${now.error}`);
    const top = now.faces.find((face) => face.body === model.body && face.normal === '+z' && face.plane);
    const edge = now.selectionEdges.find((item) => item.body === model.body && item.line && item.name && Math.abs(item.m[2] - Math.max(...now.faces.filter((face) => face.body === model.body).map((face) => face.bounds.max[2]))) < 1e-6);
    assert.ok(top?.name && edge?.name, `${label}: named`);
    const align = { id: 'f8', type: 'move', bodies: ['f9'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], align: { from: namedRef(now, faceRefOf(now, now.faces.find((face) => face.body === 'f9' && face.normal === '-z'))), to: namedRef(now, faceRefOf(now, top)) } };
    const rotate = { id: 'f8', type: 'move', bodies: ['f9'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis: namedRef(now, edgeLineRef(edge)), angle: 15 };
    assert.equal(align.align.to.name.full, model.full, `${label}: the face's mark`);
    assert.equal(rotate.axis.name.full, model.full, `${label}: the edge's mark`);
    for (const step of [align, rotate]) {
      validateFeature(step);
      assert.equal(fullNamesVersion(step), model.version >= 22 ? model.version : 0);
      assert.equal(projectVersionFor([...steps, step]), Math.max(model.version, projectVersionFor(steps)), `${label}: the file version`);
      assert.ok(!run([...steps, step]).error, `${label}: resolves`);
    }
    const axis = { id: 'f8', type: 'axis', method: 'axisEdge', edge: edgeReference(edge.a, edge.b, [], { moved: true }) };
    const namedAxis = { ...axis, refNames: { edge: snapshotName(now, axis.edge, { edge }) } };
    validateFeature(namedAxis);
    assert.equal(namedAxis.refNames.edge.name.full, model.full);
    assert.equal(projectVersionFor([...steps, namedAxis]), Math.max(model.version === 9 ? 8 : model.version, projectVersionFor(steps)), `${label}: a construction axis's file version`);
  }
});

test('a Move picked on a pattern copy follows that copy through a spacing change, and is refused when the copy is gone', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const pattern = (count, spacing) => ({ id: 'f2', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count, spacing }] });
  const block = { id: 'f0', type: 'box', operation: 'new', placement: XY, u: -5, v: 0, length: 100, width: 10, height: 2 };
  const target = (count, spacing) => [block, { ...box, operation: 'join' }, pattern(count, spacing)];
  const mover = { id: 'mb', type: 'box', operation: 'new', placement: XY, u: 0, v: -30, length: 4, width: 4, height: 4 };
  const now = run([...target(3, 20), mover]);
  const copyTop = now.faces.find((face) => face.body === 'f0' && face.normal === '+z' && face.name?.faces.some((name) => name.startsWith('f2#2,0:')));
  assert.ok(copyTop, 'the second copy\'s top');
  assert.equal(storedFaceName(copyTop.name).full, 23);
  const step = { id: 'f8', type: 'move', bodies: ['mb'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'point', from: namedRef(now, faceCenterRef(now, now.faces.find((face) => face.body === 'mb' && face.normal === '-z'))), to: namedRef(now, faceCenterRef(now, copyTop)) };
  assert.deepEqual(resultOf(valuesOf([...target(3, 20), mover, step], 'move')).box.min, [43, 3, 10]);
  assert.deepEqual(resultOf(valuesOf([...target(3, 25), mover, step], 'move')).box.min, [53, 3, 10], 'on the second copy, moved with the spacing');
  assert.match(valuesOf([...target(2, 20), mover, step], 'move').message ?? '', /no longer exists/, 'the second copy gone: refused, never the first copy');
});

// ---- Files ---------------------------------------------------------------------------------------------------------------------
test('save and open keep the names; a file without names opens, resolves the same and saves the same bytes', () => {
  // (A project file's step ids are f<n>: the model's ids renamed throughout, names included.)
  const ids = new Map([...base, ...cases.map((item) => item.step)].map((step, index) => [step.id, `f${index + 1}`]));
  const renamed = (value) => JSON.parse(JSON.stringify(value).replace(/\b(b1|c1|mb|m0|[a-z]+[A-Z][A-Za-z]*)\b/g, (id) => ids.get(id) ?? id));
  const withNames = renamed([...base, ...cases.map((item) => item.named)]);
  const text = serializeProject({ name: 'Names', features: withNames, timelinePosition: withNames.length }, { now: new Date(0) });
  assert.deepEqual(parseProject(text).features, withNames, 'every name kept');
  assert.equal(JSON.parse(text).version, 9, 'unmarked names need no version of their own (a reference-driven Move is version 9)');
  const unnamed = renamed([...base, ...cases.map((item) => withoutNames(item.step))]);
  const old = serializeProject({ name: 'Old', features: unnamed, timelinePosition: unnamed.length }, { now: new Date(0) });
  const reopened = parseProject(old).features;
  assert.deepEqual(reopened, unnamed);
  // Built after an upstream edit, an unnamed reference is never brought up to date (the kernel's refresh is the only path that changes
  // stored references, and it takes named ones only), so nothing gains a name: saved again, the same bytes.
  for (const item of cases) {
    const result = valuesOf([...edited('resize'), withoutNames(item.step)], item.kind);
    assert.ok(result.failed || result.refresh === null, `${item.id}: nothing brought up to date`);
  }
  assert.equal(serializeProject({ name: 'Old', features: reopened, timelinePosition: reopened.length }, { now: new Date(0) }), old);
});

test('the Construct tool keeps a snapshot\'s name with its slot, through a re-edit, and drops it when the slot is picked again', () => {
  const item = cases.find((entry) => entry.id === 'plTwoEdges');
  const tool = createConstructionTool();
  tool.start('twoEdges');
  tool.pick('line', item.named.a, item.named.refNames.a);
  tool.pick('line', item.named.b, item.named.refNames.b);
  const feature = tool.toFeature('pl');
  assert.deepEqual(feature.refNames, item.named.refNames);
  tool.load(feature, 3);
  assert.deepEqual(tool.toFeature().refNames, item.named.refNames, 'kept through a re-edit');
  tool.setActive(0);
  tool.pick('line', { axis: 'x' });
  assert.deepEqual(tool.toFeature().refNames, { b: item.named.refNames.b }, 'an origin axis picked instead stores no name');
  const facepoint = createConstructionTool();
  facepoint.start('axisNormalAt');
  const named = cases.find((entry) => entry.id === 'axNormalAt').named;
  facepoint.pick('facepoint', named.support, { ...named.refNames.support.name, body: named.refNames.support.body });
  assert.deepEqual(facepoint.toFeature('ax').refNames, named.refNames, 'a point on a face: its face\'s name in the slot\'s refNames entry');
  assert.equal(facepoint.toFeature('ax').faceNames, undefined, 'and no face names (the version before wrote none for it)');
});

test('the pickers name a vertex by the other named edge ending there, and store no name where none does', () => {
  const edges = mesh.selectionEdges.filter((edge) => edge.body === 'b1');
  const corner = [20, 0, 12];
  const first = edges.find((edge) => near(edge.a, corner) || near(edge.b, corner));
  const meets = otherEdgeAt(edges, first, corner);
  assert.ok(meets && meets !== first && (near(meets.a, corner) || near(meets.b, corner)));
  const unnamedMesh = { ...mesh, selectionEdges: mesh.selectionEdges.map(({ name: _name, ...rest }) => rest), edges: mesh.edges.map(({ name: _name, ...rest }) => rest), faces: mesh.faces.map(({ name: _name, ...rest }) => rest) };
  const vertex = vertexRef(first, corner);
  assert.deepEqual(namedRef(unnamedMesh, vertex), vertex, 'no names on the model: the reference as before');
  assert.equal(snapshotName(unnamedMesh, { xyz: corner }, { body: 'b1' }), null);
});
