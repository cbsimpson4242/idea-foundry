import { makeThreePointArc } from 'replicad';
import { createInspector } from '../src/inspect-kernel.js';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { angleBetween, bodyEntity, componentEntity, edgeEntity, faceEntity, measurementModel, vertexEntity } from '../src/inspect.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const sessions = [];
after(() => sessions.forEach((session) => session.dispose()));

// ---- Fixtures ----------------------------------------------------------------------------------
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const move = (bodies, t, r, pivot, id = 'm') => ({ id, type: 'move', bodies, t, r, pivot });

function scene(features) {
  const session = createDocumentEvaluator();
  sessions.push(session);
  const resolved = resolveFeatures(features);
  const mesh = session.evaluate(resolved);
  return {
    session, resolved, mesh,
    topology: () => session.inspect(resolved, { op: 'topology' }),
    measure: (...entities) => session.inspect(resolved, { op: 'measure', entities: entities.map(request) }),
  };
}
// The worker only ever sees references, exactly as the interface sends them.
const request = (entity) => JSON.parse(JSON.stringify(entity));
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const nearAll = (actual, expected, tolerance = 1e-6) => expected.forEach((value, axis) => near(actual[axis], value, tolerance));
const same = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);
const faceOf = (mesh, body, normal) => {
  const found = mesh.faces.find((face) => face.body === body && face.normal === normal);
  assert.ok(found, `${body} has a ${normal} face`);
  return faceEntity(found);
};
const curvedFaces = (mesh, body) => mesh.faces.filter((face) => face.body === body && !face.plane).map(faceEntity);
const edgeOf = (topology, body, p, q) => {
  const found = topology.edges.find((edge) => edge.body === body && ((same(edge.a, p) && same(edge.b, q)) || (same(edge.a, q) && same(edge.b, p))));
  assert.ok(found, `${body} has an edge ${p} - ${q}`);
  return edgeEntity(found);
};
const circleEdge = (topology, body, z) => {
  const found = topology.edges.find((edge) => edge.body === body && edge.type === 'CIRCLE' && Math.abs(edge.center[2] - z) < 1e-6);
  assert.ok(found, `${body} has a circular edge at z = ${z}`);
  return edgeEntity(found);
};

// ---- Exact single-item metrics ------------------------------------------------------------------
test('a cylinder reports exact circular edge, cylindrical face, planar face and body metrics', () => {
  const s = scene([cylinder('c', { diameter: 20, height: 30 })]);
  const topology = s.topology();
  assert.equal(topology.edges.length, 2, 'two circular rims; the seam is not an edge anyone can see or pick');
  assert.ok(topology.edges.every((edge) => edge.type === 'CIRCLE' && edge.points.length === 3 * 49));
  assert.equal(topology.vertices.length, 2);

  const rim = s.measure(circleEdge(topology, 'c', 30)).details[0];
  assert.equal(rim.curve, 'CIRCLE');
  near(rim.radius, 10);
  near(rim.length, 2 * Math.PI * 10);
  assert.equal(rim.closed, true);
  nearAll(rim.center, [0, 0, 30]);
  near(Math.abs(rim.axis[2]), 1);

  const [side] = curvedFaces(s.mesh, 'c');
  const wall = s.measure(side).details[0];
  assert.equal(wall.surface, 'CYLINDRE');
  near(wall.radius, 10);
  near(wall.area, 2 * Math.PI * 10 * 30);
  near(wall.perimeter, 2 * 2 * Math.PI * 10, 1e-6); // two rims; the seam line is not part of the boundary
  near(Math.abs(wall.axis[2]), 1);

  const top = s.measure(faceOf(s.mesh, 'c', '+z')).details[0];
  assert.equal(top.surface, 'PLANE');
  near(top.area, Math.PI * 100);
  near(top.perimeter, 2 * Math.PI * 10);
  nearAll(top.normal, [0, 0, 1]);
  assert.equal(top.radius, undefined);

  const body = s.measure(bodyEntity('c')).details[0];
  near(body.volume, Math.PI * 100 * 30);
  near(body.area, 2 * Math.PI * 10 * 30 + 2 * Math.PI * 100);
  assert.equal(body.faces, 3);
  nearAll(body.centroid, [0, 0, 15]);
});

test('every face of the display mesh resolves to the same exact face: areas add up to the body surface area', () => {
  const s = scene([box('a', { length: 40, width: 30, height: 20 }), cylinder('c', { u: 10, v: 10, diameter: 10, height: 20, operation: 'cut' })]);
  const total = s.mesh.faces.filter((face) => face.body === 'a').map((face) => {
    assert.ok(Number.isInteger(face.index), 'the mesh carries each face\'s position in the exact body');
    return s.measure(faceEntity(face)).details[0].area;
  });
  near(total.reduce((sum, area) => sum + area, 0), s.measure(bodyEntity('a')).details[0].area);
  assert.equal(new Set(s.mesh.faces.filter((face) => face.body === 'a').map((face) => face.index)).size, total.length);
});

test('a box edge is an exact line; edges and faces give the angles between them', () => {
  const s = scene([box('a', { length: 10, width: 20, height: 30 })]);
  const topology = s.topology();
  assert.equal(topology.edges.length, 12);
  assert.equal(topology.vertices.length, 8);
  const alongX = s.measure(edgeOf(topology, 'a', [0, 0, 0], [10, 0, 0])).details[0];
  assert.equal(alongX.curve, 'LINE');
  near(alongX.length, 10);
  nearAll(alongX.direction.map(Math.abs), [1, 0, 0]);
  assert.equal(alongX.radius, undefined);
  const alongY = s.measure(edgeOf(topology, 'a', [0, 0, 0], [0, 20, 0])).details[0];
  near(angleBetween(alongX, alongY), 90);
  const top = s.measure(faceOf(s.mesh, 'a', '+z')).details[0];
  const side = s.measure(faceOf(s.mesh, 'a', '+x')).details[0];
  near(angleBetween(top, side), 90);
  near(angleBetween(alongX, top), 0, 1e-6);
  near(angleBetween(s.measure(edgeOf(topology, 'a', [0, 0, 0], [0, 0, 30])).details[0], top), 90);
});

// ---- Exact bounded shortest distances ------------------------------------------------------------
test('separated parallel faces: exact distance and a closest pair that differs only along the normal', () => {
  const s = scene([box('a'), box('b', { u: 30 })]);
  const { distance } = s.measure(faceOf(s.mesh, 'a', '+x'), faceOf(s.mesh, 'b', '-x'));
  near(distance.value, 20);
  near(distance.points[1][0] - distance.points[0][0], 20);
  near(distance.points[1][1] - distance.points[0][1], 0);
  near(distance.points[1][2] - distance.points[0][2], 0);
  near(s.measure(bodyEntity('a'), bodyEntity('b')).distance.value, 20);
});

test('a face is bounded: a point beside it is measured to its boundary, not to the plane it lies in', () => {
  const s = scene([box('a')]);
  const face = faceOf(s.mesh, 'a', '+x'); // the square x = 10, y and z from 0 to 10
  const beside = s.measure(vertexEntity([10, 30, 0]), face).distance;
  near(beside.value, 20, 1e-7);
  nearAll(beside.points[0], [10, 30, 0]);
  nearAll(beside.points[1], [10, 10, 0]);
  near(s.measure(vertexEntity([25, 5, 5]), face).distance.value, 15);
  const edge = edgeOf(s.topology(), 'a', [0, 0, 0], [10, 0, 0]);
  near(s.measure(vertexEntity([30, 0, 0]), edge).distance.value, 20, 1e-7); // the edge is a segment, not an infinite line
  near(s.measure(vertexEntity([5, 0, 3]), edge).distance.value, 3, 1e-7);
});

test('skew edges: the exact distance and the one closest pair between them', () => {
  const s = scene([box('a'), box('b', { u: 5, v: -5 }), move(['b'], [0, 0, 20], [0, 0, 0], [0, 0, 0])]);
  const topology = s.topology();
  const a = edgeOf(topology, 'a', [0, 0, 10], [10, 0, 10]);
  const b = edgeOf(topology, 'b', [5, -5, 20], [5, 5, 20]);
  const { details, distance } = s.measure(a, b);
  near(distance.value, 10);
  nearAll(distance.points[0], [5, 0, 10]);
  nearAll(distance.points[1], [5, 0, 20]);
  near(angleBetween(details[0], details[1]), 90);
});

test('a rotated body is measured as the rotated solid it is, not as its bounding box', () => {
  const s = scene([box('a'), box('b', { u: 20 }), move(['b'], [0, 0, 0], [0, 0, 45], [25, 5, 5])]);
  const expected = 15 - 5 * Math.SQRT2; // face x = 10 to the nearest corner edge of the turned square
  const faceToBody = s.measure(faceOf(s.mesh, 'a', '+x'), bodyEntity('b')).distance;
  near(faceToBody.value, expected, 1e-7);
  near(faceToBody.points[1][0] - faceToBody.points[0][0], expected, 1e-7);
  near(faceToBody.points[1][1], 5, 1e-7);
  near(s.measure(bodyEntity('a'), bodyEntity('b')).distance.value, expected, 1e-7);
  const cornerOf = s.topology().vertices.filter((vertex) => vertex.body === 'b').map((vertex) => vertex.point).sort((p, q) => p[0] - q[0])[0];
  near(cornerOf[0], 25 - 5 * Math.SQRT2, 1e-7);
  assert.ok(cornerOf[0] > 10 + 5, 'the turned square reaches in from the right, so the gap is larger than that of its axis-aligned footprint at x = 20');
});

// Measure keeps hovering vertices, edges and faces after a body or component was preselected, so the pair can be mixed.
test('a preselected body or component paired with an edge, face or vertex is measured exactly', () => {
  const s = scene([box('a'), box('b', { u: 30 })]);
  const topology = s.topology();
  const edge = edgeOf(topology, 'b', [30, 0, 0], [30, 0, 10]);
  const withEdge = s.measure(bodyEntity('a'), edge);
  near(withEdge.distance.value, 20);
  assert.deepEqual(withEdge.details.map((detail) => detail.kind), ['body', 'edge']);
  near(withEdge.details[0].volume, 1000);
  near(withEdge.details[1].length, 10);
  near(s.measure(bodyEntity('a'), faceOf(s.mesh, 'b', '-x')).distance.value, 20);
  near(s.measure(faceOf(s.mesh, 'b', '+x'), bodyEntity('a')).distance.value, 30);
  near(s.measure(bodyEntity('a'), vertexEntity([30, 10, 10], { body: 'b' })).distance.value, 20);
  const component = s.measure(componentEntity('c', ['a'], 'Part'), faceOf(s.mesh, 'b', '-x'));
  near(component.distance.value, 20);
  const rows = Object.fromEntries(measurementModel([bodyEntity('a'), edge], withEdge).sections.flatMap((section) => section.rows).map((row) => [row.id, row.text]));
  assert.equal(rows['results.distance'], '20.000 mm');
  assert.equal(rows['s2.length'], '10.000 mm');
});

test('touching and intersecting shapes measure exactly zero', () => {
  const touching = scene([box('a'), box('b', { u: 10 })]);
  near(touching.measure(faceOf(touching.mesh, 'a', '+x'), faceOf(touching.mesh, 'b', '-x')).distance.value, 0, 1e-7);
  near(touching.measure(bodyEntity('a'), bodyEntity('b')).distance.value, 0, 1e-7);

  const overlapping = scene([box('a'), box('b', { u: 5, v: 3 })]);
  near(overlapping.measure(bodyEntity('a'), bodyEntity('b')).distance.value, 0, 1e-7);
  near(overlapping.measure(faceOf(overlapping.mesh, 'a', '+x'), bodyEntity('b')).distance.value, 0, 1e-7);

  const crossing = scene([box('a'), box('b', { u: 4, v: 4, length: 2, width: 2, height: 30 })]);
  const { distance } = crossing.measure(faceOf(crossing.mesh, 'a', '+z'), edgeOf(crossing.topology(), 'b', [4, 4, 0], [4, 4, 30]));
  near(distance.value, 0, 1e-7);

  const inside = scene([box('a', { length: 20, width: 20, height: 20 }), box('c', { u: 5, v: 5, length: 2, width: 2, height: 2 }), move(['c'], [0, 0, 5], [0, 0, 0], [0, 0, 0])]);
  const contained = inside.measure(bodyEntity('a'), bodyEntity('c')).distance;
  near(contained.value, 0, 1e-7);
  assert.equal(contained.inside, true, 'a solid inside a solid is reported as such');
});

test('a cut hole: curved face, rim and bounded distances in the geometry the Boolean actually made', () => {
  const s = scene([box('p', { length: 20, width: 20, height: 10 }), cylinder('h', { u: 10, v: 10, diameter: 10, height: 10, operation: 'cut' })]);
  const [hole] = curvedFaces(s.mesh, 'p');
  const wall = s.measure(hole).details[0];
  assert.equal(wall.surface, 'CYLINDRE');
  near(wall.radius, 5);
  near(wall.area, Math.PI * 10 * 10);
  near(s.measure(hole, faceOf(s.mesh, 'p', '-x')).distance.value, 5, 1e-7);
  const topology = s.topology();
  const rim = circleEdge(topology, 'p', 10);
  near(s.measure(rim).details[0].radius, 5);
  near(s.measure(rim, vertexEntity([0, 0, 10], { body: 'p' })).distance.value, Math.hypot(10, 10) - 5, 1e-7);
  near(s.measure(rim, bodyEntity('p')).distance.value, 0, 1e-7);
});

test('patterned bodies are real solids: instance spacing is measured between exact faces', () => {
  const pattern = { id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['a'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 20 }] };
  const s = scene([box('a'), pattern]);
  assert.equal(s.mesh.bodies.length, 3);
  const reach = (body) => s.mesh.faces.filter((face) => face.body === body).reduce((max, face) => Math.max(max, face.bounds.max[0]), -Infinity);
  const ids = s.mesh.bodies.map(({ id }) => id).sort((x, y) => reach(x) - reach(y));
  assert.equal(ids[0], 'a');
  near(s.measure(faceOf(s.mesh, 'a', '+x'), faceOf(s.mesh, ids[2], '-x')).distance.value, 30);
  near(s.measure(bodyEntity(ids[0]), bodyEntity(ids[1])).distance.value, 10);
  near(s.measure(bodyEntity(ids[1]), bodyEntity(ids[2])).distance.value, 10);
});

test('snap points and the world origin measure like vertices, and only real ones are accepted', () => {
  const s = scene([box('a')]);
  const topology = s.topology();
  const mid = vertexEntity([5, 0, 0], { body: 'a', snap: 'mid' });
  near(s.measure(mid, faceOf(s.mesh, 'a', '-z')).distance.value, 0, 1e-7);
  near(s.measure(vertexEntity([0, 0, 0], { origin: true }), bodyEntity('a')).distance.value, 0, 1e-7);
  near(s.measure(vertexEntity([0, 0, 0], { origin: true }), vertexEntity([10, 10, 10], { body: 'a' })).distance.value, Math.hypot(10, 10, 10), 1e-7);
  const centre = vertexEntity([5, 5, 10], { body: 'a', snap: 'face' });
  near(s.measure(centre, faceOf(s.mesh, 'a', '-z')).distance.value, 10);
  assert.throws(() => s.measure(vertexEntity([5, 0.5, 0], { body: 'a', snap: 'mid' }), faceOf(s.mesh, 'a', '+z')), /no longer exists/);
  assert.throws(() => s.measure(vertexEntity([1, 2, 3], { body: 'a' }), faceOf(s.mesh, 'a', '+z')), /no longer exists/);
  assert.equal(topology.edges.length, 12);
});

// ---- Rejection ------------------------------------------------------------------------------------
const stale = (pattern) => (error) => error.stale === true && pattern.test(error.message);

test('references that no longer match the document are refused, never guessed', () => {
  const s = scene([box('a')]);
  const top = faceOf(s.mesh, 'a', '+z');
  const edge = edgeOf(s.topology(), 'a', [0, 0, 0], [10, 0, 0]);
  assert.throws(() => s.measure({ ...top, center: [5, 5, 99] }), stale(/face no longer exists/));
  assert.throws(() => s.measure({ ...top, center: null }), stale(/cannot be verified/));
  assert.throws(() => s.measure({ ...edge, m: [5, 3, 0] }), stale(/edge no longer exists/));
  assert.throws(() => s.measure({ ...edge, a: null }), stale(/cannot be verified/));
  assert.throws(() => s.measure(bodyEntity('gone')), stale(/Body gone no longer exists/));
  assert.throws(() => s.measure({ ...top, body: 'gone' }), stale(/Body gone no longer exists/));
  assert.throws(() => s.measure({ type: 'solid', body: 'a' }), /Select a vertex, edge, face or body/);
  assert.throws(() => s.measure(), /one or two/);
  assert.throws(() => s.measure(top, top, top), /one or two/);
  assert.throws(() => s.session.inspect(s.resolved, { op: 'nonsense' }), /Unknown inspect request/);
});

test('a stale index is recovered only when exactly one face or edge still matches the geometry', () => {
  const s = scene([box('a')]);
  const top = faceOf(s.mesh, 'a', '+z');
  assert.equal(s.measure({ ...top, index: 99 }).details[0].surface, 'PLANE', 'the right geometry under a wrong index is the same face');
  const wrong = faceOf(s.mesh, 'a', '-z');
  nearAll(s.measure({ ...top, index: wrong.index }).details[0].center, [5, 5, 10]);
});

test('a reference taken from an earlier document is refused against the edited one', () => {
  const before = scene([box('a')]);
  const top = faceOf(before.mesh, 'a', '+z');
  const edge = edgeOf(before.topology(), 'a', [0, 0, 0], [10, 0, 0]);
  const taller = scene([box('a', { height: 25 })]);
  assert.throws(() => taller.measure(top), stale(/face no longer exists/));
  assert.equal(taller.measure(edge).details[0].length, 10, 'an edge that still exists is still found');
  const moved = scene([box('a', { u: 3 })]);
  assert.throws(() => moved.measure(top), stale(/face no longer exists/));
  assert.throws(() => moved.measure(edge), stale(/edge no longer exists/));
});

// ---- Cache and ownership ------------------------------------------------------------------------------
test('inspecting neither changes the evaluation cache nor the exact meshes, and works on a cold worker', () => {
  const features = resolveFeatures([box('a'), cylinder('c', { u: 30, diameter: 8 })]);
  const warm = createDocumentEvaluator();
  sessions.push(warm);
  const first = warm.evaluate(features);
  const top = faceEntity(first.faces.find((face) => face.body === 'a' && face.normal === '+z'));
  const hot = warm.inspect(features, { op: 'measure', entities: [request(top)] }).details[0];
  warm.inspect(features, { op: 'topology' });
  assert.deepEqual(warm.evaluate(features), first, 'the cached evaluation is unchanged');
  assert.deepEqual(warm.evaluate(features), evaluateDocument(features));

  const cold = createDocumentEvaluator();
  sessions.push(cold);
  const replayed = cold.inspect(features, { op: 'measure', entities: [request(top)] }).details[0];
  near(replayed.area, hot.area);
  nearAll(replayed.center, hot.center);
  assert.equal(replayed.surface, hot.surface, 'replaying from scratch gives the same exact answer');
  assert.equal(cold.inspect(features, { op: 'topology' }).bodies.length, 2);
});

test('a refused document cannot be inspected and leaves the worker usable', () => {
  const session = createDocumentEvaluator();
  sessions.push(session);
  const bad = resolveFeatures([box('a'), box('b', { operation: 'cut', u: 100 })]);
  assert.throws(() => session.inspect(bad, { op: 'topology' }), /OCCT/);
  const good = resolveFeatures([box('a')]);
  assert.equal(session.inspect(good, { op: 'topology' }).edges.length, 12);
});

test('two circular rims return minimum, center, and maximum distances from exact geometry', () => {
  const s=scene([cylinder('a',{diameter:4,height:5}),cylinder('b',{u:10,diameter:6,height:5})]);
  const t=s.topology(), result=s.measure(circleEdge(t,'a',5),circleEdge(t,'b',5));
  near(result.distance.value,5); near(result.circular.center.value,10);near(result.circular.maximum.value,15);
  const disks=s.measure(faceOf(s.mesh,'a','+z'),faceOf(s.mesh,'b','+z'));
  near(disks.circular.center.value,10);near(disks.circular.maximum.value,15);
});
test('finished sketches are measurable without solids, including exact profile areas',()=>{
  const sketch={id:'s',type:'sketch',placement:{origin:'XZ'},points:[{id:'p1',u:0,v:0},{id:'p2',u:3,v:4},{id:'p3',u:20,v:0}],entities:[{id:'l',kind:'line',a:'p1',b:'p2',construction:false},{id:'c',kind:'circle',c:'p3',r:2,construction:false}],constraints:[],next:4};
  const session=createDocumentEvaluator();sessions.push(session);const features=resolveFeatures([sketch]);
  const t=session.inspect(features,{op:'topology'});assert.deepEqual(t.bodies,[]);
  const owner=t.owners.find(x=>x.kind==='curve' && x.key==='l');assert.ok(owner);
  const edge=t.edges.find(x=>x.body===owner.body);assert.ok(edge);
  near(session.inspect(features,{op:'measure',entities:[edgeEntity(edge)]}).details[0].length,5);
  const profile=t.profiles.find(x=>x.sketch==='s');assert.ok(profile);
  const face=session.inspect(features,{op:'measure',entities:[faceEntity(profile)]}).details[0];
  near(face.area,4*Math.PI);near(face.perimeter,4*Math.PI);
  assert.ok(t.vertices.some(v=>same(v.point,[3,0,4])),'sketch vertices use the actual support frame');
});

test('a translated partial circular edge is not classified as a complete circle', () => {
  const shape = makeThreePointArc([1e9 + 10, 0, 0], [1e9, 10, 0], [1e9 - 10, 0, 0]);
  const inspector = createInspector([{ id: 'arc', shape }]);
  try {
    const edge = inspector.topology().edges[0];
    const detail = inspector.measure([edgeEntity(edge)]).details[0];
    assert.equal(detail.closed, false);
    near(detail.length, 10 * Math.PI);
  } finally { inspector.dispose(); shape.delete(); }
});
