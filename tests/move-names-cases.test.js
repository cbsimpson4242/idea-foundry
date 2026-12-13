// Cases of Move, Align and construction references picked on named items (docs/TOPOLOGY_NAMING.md, *Move, Align and construction
// references*) that tests/move-names.test.js does not build: vertices where the edges meet at both ends, a `meets` edge split upstream,
// edge names that carry an order, an edge that only the nearest of several of its name could be, an item that lost its name, and the
// picks made through the pickers themselves (move-pick.js pickReference, construct-scene.js constructCandidate, the Construct tool).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { edgeLineRef, faceAxisRef, faceRefOf, namedRef, pickReference, snapshotName, vertexRef } from '../src/move-pick.js';
import { constructCandidate } from '../src/construct-scene.js';
import { createConstructionTool } from '../src/construction-tool.js';
import { edgeReference } from '../src/construction.js';
import { storedFaceName } from '../src/face-names.js';
import { edgeResolver, resolveEdgeIn } from '../src/topology-names.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';
import { modelSteps, valuesOf, withoutNames } from './move-main-record.js';
import { failOnLookupErrors } from './lookup-error-helpers.js';

failOnLookupErrors();
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const near = (p, q, tolerance = 1e-6) => p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance);
const sameJSON = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const resultOf = ({ refresh: _refresh, ...rest }) => rest;
const GONE = /no longer exists\. Edit the step and select it again\./;
const moving = { bodies: ['mb'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
// The block `mb` moved so that its corner (0, -20, 0) goes to the point `to` refers to.
const toPoint = (to) => ({ id: 'mv', type: 'move', ...moving, moveType: 'point', from: { kind: 'origin' }, to });
const rotateAbout = (axis) => ({ id: 'mv', type: 'move', ...moving, moveType: 'rotate', axis, angle: 30 });
const alignTo = (from, to) => ({ id: 'mv', type: 'move', ...moving, align: { from, to } });
const recordAt = (mesh, body, m) => mesh.selectionEdges.find((edge) => edge.body === body && near(edge.m, m));
// Where the moved block's box starts, as Point to Point moves it: from the origin to the point.
const movedTo = (result) => result.box && result.box.min.map((value, axis) => value - [0, -20, 0][axis]);

// ---- Vertices where two edges meet at both ends ------------------------------------------------------------------------------------
// A D-shaped plate (a straight edge and an arc sharing both ends) and a disc whose circle is two arcs, extruded as f2, with `mb` to move.
function dShape({ wide = 10, depth = 5 } = {}) {
  const sketch = sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [wide, 0], c: [wide / 2, 0] }, lines: { e1: ['p1', 'p2'] }, arcs: { e2: ['c', 'p2', 'p1', true] } });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [analyzeSketch(sketch).profiles[0].key], operation: 'new', distance: depth },
    { id: 'mb', type: 'box', operation: 'new', placement: XY, u: 0, v: -20, length: 4, width: 4, height: 4 }];
}
// A cylinder (f1) whose top face Split Face cut in two along the XZ plane: its top circle is two arcs sharing both ends.
function twoArcDisc({ diameter = 10 } = {}) {
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter, height: 5 };
  const top = run([cylinder]).faces.find((face) => face.body === 'f1' && face.normal === '+z');
  return [cylinder, { id: 'f2', type: 'split-face', body: 'f1', faces: [{ index: top.index, center: top.center }], tool: { kind: 'plane', ref: { origin: 'XZ' } }, extend: true },
    { id: 'mb', type: 'box', operation: 'new', placement: XY, u: 0, v: -20, length: 4, width: 4, height: 4 }];
}

test('a vertex of a D shape: named by an edge that shares just that end, it stays on its own corner through upstream edits', () => {
  const mesh = run(dShape());
  for (const corner of [[0, 0, 5], [10, 0, 5]]) {
    const edges = mesh.selectionEdges.filter((edge) => edge.body === 'f2' && (near(edge.a, corner) || near(edge.b, corner)));
    assert.equal(edges.length, 3, 'the line, the arc and the side edge end there');
    const line = edges.find((item) => item.line && near(item.m, [5, 0, 5])), arc = edges.find((item) => item.circle);
    const side = edges.find((item) => item !== line && item !== arc);
    assert.ok(line && arc && side && line.name && arc.name && side.name, 'the top line, the top arc and the side edge, all named');
    for (const edge of edges) {
      const ref = namedRef(mesh, vertexRef(edge, corner));
      // Every pick there stores a `meets`: on the top line or the top arc, the side edge (the one edge that shares just this end with
      // either: the line and the arc share both ends, so neither is ever the other's `meets`); on the side edge, the line or the arc.
      assert.ok(ref.meets, `${JSON.stringify(corner)}: a pick on ${edge === side ? 'the side edge' : edge === line ? 'the top line' : 'the top arc'} stores a meets edge`);
      if (edge === side) assert.ok(sameJSON(ref.meets, line.name) || sameJSON(ref.meets, arc.name), 'the side edge is met by the line or the arc');
      else assert.ok(sameJSON(ref.meets, side.name), 'the line and the arc are met by the side edge');
      const meets = mesh.selectionEdges.find((item) => item.body === 'f2' && sameJSON(item.name, ref.meets));
      const shared = [meets.a, meets.b].filter((end) => near(end, edge.a) || near(end, edge.b));
      assert.equal(shared.length, 1, 'the meets edge shares exactly this end');
      const step = toPoint(ref);
      validateFeature(step);
      // Wider, and extruded the other way: the corner on the same side (x 0 stays 0, x 10 becomes 14).
      for (const [options, want] of [[{ wide: 14 }, [corner[0] ? 14 : 0, 0, 5]], [{ depth: -5 }, null]]) {
        const got = valuesOf([...dShape(options), step], 'move');
        assert.ok(!got.failed, got.message);
        const at = movedTo(got);
        if (want) assert.ok(near(at, want), `${JSON.stringify(corner)} on ${JSON.stringify(options)}: ${JSON.stringify(at)}`);
        else assert.equal(at[0], corner[0], `${JSON.stringify(corner)} reversed: still the x ${corner[0]} corner (${JSON.stringify(at)})`);
      }
    }
  }
});

test('a vertex where only two arcs of one circle meet stores no name and stays on today\'s guard', () => {
  const mesh = run(twoArcDisc());
  const arcs = mesh.selectionEdges.filter((edge) => edge.body === 'f1' && edge.circle && edge.m[2] > 4.9);
  assert.equal(arcs.length, 2, 'the top circle is two arcs');
  assert.ok(arcs.every((arc) => arc.name), 'both named');
  for (const corner of [arcs[0].a, arcs[0].b]) {
    for (const arc of arcs) {
      assert.ok(near(arc.a, corner) || near(arc.b, corner), 'the two arcs share both ends');
      const ref = vertexRef(arc, corner);
      assert.deepEqual(namedRef(mesh, ref), ref, 'no other named edge shares exactly that one end: no name');
      assert.equal(snapshotName(mesh, { xyz: corner }, { body: 'f1' }), null, 'nor for a construction point');
      // Today's guard, as before names, through a change of diameter that keeps the counts (the index guard's rule).
      assert.deepEqual(valuesOf([...twoArcDisc({ diameter: 12 }), toPoint(ref)], 'move'), valuesOf([...twoArcDisc({ diameter: 12 }), withoutNames(toPoint(ref))], 'move'));
    }
  }
});

// ---- The block of tests/move-main-record.js with cuts inserted upstream --------------------------------------------------------------
// A box cut (x u..u+length, y v..v+width, z bottom..bottom+height) inserted before the Move that carries b1 2 mm up.
const cut = (id, u, v, length, width, bottom, height) => ({ id, type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: bottom } }, u, v, length, width, height });
const withCuts = (cuts, edit = null) => { const steps = modelSteps(edit); return [...steps.slice(0, -1), ...cuts, steps.at(-1)]; };

test('a vertex whose `meets` edge is split upstream: taken only where it is still exactly as stored, else refused', () => {
  const mesh = run(modelSteps());
  const corner = [20, 0, 12];
  const topFront = recordAt(mesh, 'b1', [10, 0, 12]);
  const ref = namedRef(mesh, vertexRef(topFront, corner));
  assert.deepEqual(ref.meets.faces, [['b1:+u'], ['b1:-v']], 'met there by the front right edge');
  // A notch in the front right edge (z 4 to 6 before the Move): two edges of that name now.
  const notch = cut('g0', 18, -1, 4, 2, 4, 2);
  const notched = run(withCuts([notch]));
  assert.equal(notched.selectionEdges.filter((edge) => edge.body === 'b1' && sameJSON(edge.name?.faces, ref.meets.faces)).length, 2);
  for (const edit of [null, 'hole']) {
    const steps = withCuts([notch], edit);
    const now = run(steps);
    const got = valuesOf([...steps, toPoint(ref)], 'move');
    // Exactly as stored: the edge at the stored index (the top front edge, not the one notched) still ends there with its stored end at
    // the stored point, so the vertex is taken where it was stored.
    const there = now.selectionEdges.find((edge) => edge.body === 'b1' && edge.index === ref.edge);
    assert.ok(there && near(vertexRef(there, corner).at, corner) && (near(there.a, corner) || near(there.b, corner)) && vertexRef(there, corner).end === ref.end, `${edit}: the stored index still holds the vertex exactly as stored`);
    assert.deepEqual(resultOf(got), resultOf(valuesOf([...modelSteps(), toPoint(ref)], 'move')), `${edit}: taken where it was stored`);
  }
  // Made taller as well: the vertex moved, so it is refused (never the other end of the top edge, never another vertex).
  const taller = withCuts([notch]).map((step) => (step.id === 'b1' ? { ...step, height: 14 } : step));
  assert.match(valuesOf([...taller, toPoint(ref)], 'move').message ?? '', GONE);
});

test('an edge name with an order: the reference stays on its own edge when another of its names goes, and is refused when its own goes', () => {
  // Two slots across the block's top front edge (z 9 to 11 before the Move): the edge is three edges of one name, ordered along x.
  const slots = [cut('s1', 5, -1, 2, 3, 9, 2), cut('s2', 13, -1, 2, 3, 9, 2)];
  const mesh = run(withCuts(slots));
  const pieces = [[2.5, 0, 12], [10, 0, 12], [17.5, 0, 12]].map((m) => recordAt(mesh, 'b1', m));
  assert.ok(pieces.every(Boolean));
  assert.deepEqual(pieces.map((edge) => [edge.name.index, edge.name.of]), [[0, 3], [1, 3], [2, 3]]);
  const own = (edge) => ({
    move: rotateAbout(namedRef(mesh, edgeLineRef(edge))),
    align: alignTo(namedRef(mesh, edgeLineRef(recordAt(mesh, 'mb', [2, -20, 4]))), namedRef(mesh, edgeLineRef(edge))),
    axis: { id: 'mv', type: 'axis', method: 'axisEdge', edge: edgeReference(edge.a, edge.b, [], { moved: true }), refNames: { edge: snapshotName(mesh, edgeReference(edge.a, edge.b, [], { moved: true }), { edge }) } },
  });
  // The first slot filled in: the first two pieces are one edge, the last stays as it was (now 1 of 2).
  const later = withCuts([slots[1]]);
  const now = run(later);
  const last = recordAt(now, 'b1', [17.5, 0, 12]);
  assert.deepEqual([last.name.index, last.name.of], [1, 2]);
  for (const [kind, step] of Object.entries(own(pieces[2]))) {
    const got = valuesOf([...later, step], kind === 'axis' ? 'axis' : 'move');
    assert.ok(!got.failed, `${kind}: ${got.message}`);
    const fresh = Object.values(own(last)).find((item) => item.type === step.type && Boolean(item.align) === Boolean(step.align));
    assert.deepEqual(resultOf(got), resultOf(valuesOf([...later, withoutNames(fresh)], kind === 'axis' ? 'axis' : 'move')), `${kind}: on its own edge`);
  }
  for (const [kind, step] of Object.entries(own(pieces[1]))) {
    assert.match(valuesOf([...later, step], kind === 'axis' ? 'axis' : 'move').message ?? '', GONE, `${kind}: its own edge went into another`);
  }
});

test('an edge that only the clearly nearest of several edges of its name could be is refused (Move, Align, construction)', () => {
  const mesh = run(modelSteps());
  const topFront = recordAt(mesh, 'b1', [10, 0, 12]);
  // A notch near the edge's left end: two edges of its name, one clearly the nearest to where it was.
  const later = withCuts([cut('g1', 1, -1, 2, 2, 9, 2)]);
  const now = run(later);
  const records = now.selectionEdges.filter((edge) => edge.body === 'b1');
  const found = resolveEdgeIn({ a: topFront.a, m: topFront.m, b: topFront.b, name: topFront.name }, edgeResolver(records), () => false);
  assert.equal(found?.by, 'name-near', 'a lookup with the stored coordinates would take the nearest');
  const segment = edgeReference(topFront.a, topFront.b, [], { moved: true });
  const steps = {
    move: rotateAbout(namedRef(mesh, edgeLineRef(topFront))),
    align: alignTo(namedRef(mesh, edgeLineRef(recordAt(mesh, 'mb', [2, -20, 4]))), namedRef(mesh, edgeLineRef(topFront))),
    axis: { id: 'mv', type: 'axis', method: 'axisEdge', edge: segment, refNames: { edge: snapshotName(mesh, segment, { edge: topFront }) } },
  };
  for (const [kind, step] of Object.entries(steps)) assert.match(valuesOf([...later, step], kind === 'axis' ? 'axis' : 'move').message ?? '', GONE, kind);
});

test('an item that lost its name on a body that still has names: taken only where still exactly as stored, refused once it moved', () => {
  // b1 with a lug joined on its right side (named k1), carried up by the Move.
  const lug = { id: 'k1', type: 'box', operation: 'join', placement: XY, u: 20, v: 6, length: 2, width: 4, height: 2 };
  const model = ({ unnamed = false, height = 10 } = {}) => {
    const steps = modelSteps();
    return [{ ...steps[0], height }, ...(unnamed ? [{ id: 'sc', type: 'scale', bodies: ['b1'], point: [0, 0, 0], kind: 'uniform', factor: 1 }] : []), lug, ...steps.slice(1)];
  };
  const mesh = run(model());
  const topFront = recordAt(mesh, 'b1', [10, 0, 12]);
  const step = rotateAbout(namedRef(mesh, edgeLineRef(topFront)));
  assert.ok(step.axis.name);
  // b1 scaled by 1 before the lug is joined: b1's own faces lose their names, the lug's keep theirs.
  const lost = run(model({ unnamed: true }));
  assert.ok(lost.faces.some((face) => face.body === 'b1' && face.name) && !recordAt(lost, 'b1', [10, 0, 12]).name, 'the body has names, the picked edge none');
  const same = valuesOf([...model({ unnamed: true }), step], 'move');
  assert.deepEqual(same, valuesOf([...model(), step], 'move'), 'still exactly as stored: taken, nothing brought up to date');
  // The block taller too (the same counts): the edge at the stored index moved. Today's guard takes it; the named reference is refused.
  const moved = model({ unnamed: true, height: 14 });
  assert.ok(!valuesOf([...moved, withoutNames(step)], 'move').failed, 'without its name, the index guard takes the moved edge');
  assert.match(valuesOf([...moved, step], 'move').message ?? '', GONE);
});

// ---- Picks made through the pickers themselves ----------------------------------------------------------------------------------
// A viewport that answers every pick with the given records (the pickers' own logic does the rest).
const viewportOf = ({ point = null, edge = null, face = null, support = null, vertex = null, at = null } = {}) => ({
  pickInspectPoint: (candidates) => (point ? candidates.find((item) => item.ref.kind === 'vertex' && near(item.point, point)) ?? null : null),
  pickInspectEdge: (edges) => (edge ? edges.find((item) => item.body === edge.body && item.index === edge.index) ?? null : null),
  pickAxis: () => null,
  pickFace: () => face,
  pickSupport: () => support,
  pickVertex: () => vertex,
  pickPoint: () => null,
  pointOnPlane: () => at,
});
const click = { clientX: 0, clientY: 0 };

test('Move and Align picks made by move-pick.js store the names the kernel follows', () => {
  const mesh = run(modelSteps());
  const topFront = recordAt(mesh, 'b1', [10, 0, 12]);
  const top = mesh.faces.find((face) => face.body === 'b1' && face.normal === '+z');
  const bottom = mesh.faces.find((face) => face.body === 'mb' && face.normal === '-z');
  const axis = pickReference(viewportOf({ edge: topFront }), mesh, click, 'line', { named: true }).ref;
  assert.deepEqual(axis, namedRef(mesh, edgeLineRef(topFront)));
  assert.deepEqual(axis.name.faces, [['b1:+n'], ['b1:-v']]);
  const corner = pickReference(viewportOf({ point: [20, 0, 12] }), mesh, click, 'point', { named: true }).ref;
  assert.equal(corner.kind, 'vertex');
  assert.ok(corner.name && corner.meets, 'a vertex: its edge and another ending there');
  const plane = pickReference(viewportOf({ support: { kind: 'face', face: top } }), mesh, click, 'any', { named: true, curvedFaces: true }).ref;
  assert.deepEqual(plane, namedRef(mesh, faceRefOf(mesh, top)));
  const from = pickReference(viewportOf({ support: { kind: 'face', face: bottom } }), mesh, click, 'any', { named: true, curvedFaces: true }).ref;
  const cylinder = mesh.faces.find((face) => face.body === 'c1' && face.axis?.kind === 'cylinder');
  const faceAxis = pickReference(viewportOf({ face: cylinder }), mesh, click, 'line', { named: true }).ref;
  assert.deepEqual(faceAxis, namedRef(mesh, faceAxisRef(mesh, cylinder)));
  // Without `named` (a picker that does not store names): the references as before.
  assert.equal(pickReference(viewportOf({ edge: topFront }), mesh, click, 'line').ref.name, undefined);
  const steps = { rotate: rotateAbout(axis), point: toPoint(corner), align: alignTo(from, plane), axis: rotateAbout(faceAxis) };
  // A hole inserted upstream (more faces and edges: the index guard refuses): each follows its item.
  const later = modelSteps('hole');
  const now = run(later);
  for (const [label, step] of Object.entries(steps)) {
    validateFeature(step);
    // (The hole is in the block: the cylinder's references keep their indices.)
    if (label !== 'axis') assert.ok(valuesOf([...later, withoutNames(step)], 'move').failed, `${label}: without names the index guard refuses`);
    const got = valuesOf([...later, step], 'move');
    assert.ok(!got.failed, `${label}: ${got.message}`);
    if (label !== 'axis') assert.ok(got.refresh?.mv, `${label}: brought up to date`);
  }
  // The rotation about the top front edge, as a fresh pick of it on the edited model gives it.
  const fresh = rotateAbout(edgeLineRef(recordAt(now, 'b1', [10, 0, 12])));
  assert.deepEqual(resultOf(valuesOf([...later, steps.rotate], 'move')), resultOf(valuesOf([...later, fresh], 'move')));
});

test('construction picks made by construct-scene.js and the Construct tool store the names the kernel follows', () => {
  const steps = modelSteps();
  const mesh = run(steps);
  const before = resolveFeatures(steps);
  const env = (viewport) => ({ viewport, before, editing: null, mesh, pickEdge: () => null, resolvePlane: () => null });
  const top = mesh.faces.find((face) => face.body === 'b1' && face.normal === '+z');
  const cylinder = mesh.faces.find((face) => face.body === 'c1' && face.axis?.kind === 'cylinder');
  const make = (method, kind, viewport, id) => {
    const found = constructCandidate(kind, click, env(viewport));
    assert.ok(found, `${method}: picked`);
    const tool = createConstructionTool();
    tool.start(method);
    assert.ok(tool.pick(found.kind, found.ref, found.name ?? null));
    const feature = tool.toFeature(id);
    validateFeature(feature);
    return feature;
  };
  const point = make('pointVertex', 'point', viewportOf({ vertex: { point: [20, 0, 12], body: 'b1', moved: true } }), 'pv');
  assert.deepEqual(point.vertex, { xyz: [20, 0, 12] });
  assert.ok(point.refNames.vertex.name && point.refNames.vertex.meets);
  const normal = make('axisNormalAt', 'facepoint', viewportOf({ support: { kind: 'face', face: top }, at: [5, 5] }), 'an');
  assert.deepEqual(normal.refNames.support, { body: 'b1', name: storedFaceName(top.name) });
  assert.equal(normal.faceNames, undefined);
  const axis = make('axisCylinder', 'revolved', viewportOf({ face: cylinder }), 'ac');
  assert.ok(axis.surface.surface && axis.refNames.surface.name);
  // The block and the cylinder extruded the other way: each follows its item.
  const later = modelSteps('reverse');
  assert.deepEqual(resultOf(valuesOf([...later, point], 'point')), { xyz: [20, 0, 2] });
  assert.deepEqual(resultOf(valuesOf([...later, normal], 'axis')), { line: { point: [5, 5, 2], dir: [0, 0, 1] } });
  assert.deepEqual(resultOf(valuesOf([...later, axis], 'axis')), { line: { point: [40, 5, 2], dir: [0, 0, 1] } });
  // Without the names: where they were picked.
  assert.deepEqual(resultOf(valuesOf([...later, withoutNames(point)], 'point')), { xyz: [20, 0, 12] });
});
