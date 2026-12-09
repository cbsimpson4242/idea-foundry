import test from 'node:test';
import assert from 'node:assert/strict';
import { faceKey } from '../src/face-selection.js';
import { applyAssemblyAction, emptyAssembly } from '../src/components.js';
import { boxSelect, candidateStack, chooseCandidate, defaultSelectOptions, normalizeRect, pickId, setFilter, setThrough, vertexKey } from '../src/selection.js';
import { facesOfBodies, gatherBoxItems, gatherCandidates, nearestOnPolyline } from '../src/select-pick.js';

// Two 10 mm cubes, f1 at the origin and f2 shifted 30 mm along x, seen by a fixed oblique "camera" looking along +y:
// screen x = 10x + 4y, screen y = -(10z + 4y). Anything with y > 5 is behind the front half of its cube, so it is hidden.
const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const FACES = [
  { normal: '-y', corners: [0, 1, 5, 4], plane: { axis: 'y', sign: -1, offset: 0 } },
  { normal: '+y', corners: [2, 3, 7, 6], plane: { axis: 'y', sign: 1, offset: 10 } },
  { normal: '-x', corners: [0, 2, 6, 4], plane: { axis: 'x', sign: -1, offset: 0 } },
  { normal: '+x', corners: [1, 3, 7, 5], plane: { axis: 'x', sign: 1, offset: 10 } },
  { normal: '-z', corners: [0, 1, 3, 2], plane: { axis: 'z', sign: -1, offset: 0 } },
  { normal: '+z', corners: [4, 5, 7, 6], plane: { axis: 'z', sign: 1, offset: 10 } },
];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
function twoCubes() {
  const vertices = [];
  const triangles = [];
  const faces = [];
  const edges = [];
  for (const [bodyIndex, body] of ['f1', 'f2'].entries()) {
    const shift = bodyIndex * 30;
    const base = vertices.length / 3;
    for (const [x, y, z] of CORNERS) vertices.push(x * 10 + shift, y * 10, z * 10);
    for (const face of FACES) {
      const start = triangles.length / 3;
      const [a, b, c, d] = face.corners.map((corner) => base + corner);
      triangles.push(a, b, c, a, c, d);
      const plane = { ...face.plane, offset: face.plane.axis === 'x' ? face.plane.offset + shift : face.plane.offset };
      faces.push({ body, start, count: 2, normal: face.normal, plane, bounds: { min: [shift, 0, 0], max: [shift + 10, 10, 10] }, ref: null });
    }
    for (const [from, to] of EDGES) {
      const a = [CORNERS[from][0] * 10 + shift, CORNERS[from][1] * 10, CORNERS[from][2] * 10];
      const b = [CORNERS[to][0] * 10 + shift, CORNERS[to][1] * 10, CORNERS[to][2] * 10];
      edges.push({ key: `${body}|${a}|${b}`, body, a, b, m: a.map((v, i) => (v + b[i]) / 2), points: [...a, ...b], moved: false });
    }
  }
  return { vertices, triangles: Uint32Array.from(triangles), faces, edges, bodies: [{ id: 'f1' }, { id: 'f2' }] };
}
const mesh = twoCubes();
const screen = ([x, y, z]) => ({ x: 10 * x + 4 * y, y: -(10 * z + 4 * y), visible: true });
const hidden = (point) => point[1] > 5;

// A stand-in viewport: picking is nearest-in-screen-space over the same data the real one would see.
function fakeViewport({ stackAt = () => [] } = {}) {
  const near = (candidates, at, radius, through, depthOf) => candidates
    .map((candidate) => ({ candidate, d: Math.hypot(screen(candidate.at).x - at.x, screen(candidate.at).y - at.y) }))
    .filter(({ candidate, d }) => d <= radius && (through || !hidden(candidate.at)))
    .sort((a, b) => a.d - b.d).map(({ candidate }) => ({ ...candidate.value, depth: depthOf(candidate.at) }));
  return {
    project: screen,
    pointHidden: hidden,
    cameraDistance: (point) => 100 + point[1],
    pickFaceStack: (clientX, clientY) => stackAt(clientX, clientY),
    pickPoints: (candidates, clientX, clientY, radius, { through = false } = {}) => near(candidates.map((c) => ({ at: c.point, value: c })), { x: clientX, y: clientY }, radius, through, (p) => 100 + p[1]),
    pickEdges: (records, clientX, clientY, radius, { through = false } = {}) => near(records.map((record) => ({ at: record.m, value: { record } })), { x: clientX, y: clientY }, radius, through, (p) => 100 + p[1]),
  };
}
const faceOf = (body, normal) => mesh.faces.find((face) => face.body === body && face.normal === normal);
const assembly = applyAssemblyAction(applyAssemblyAction(emptyAssembly(), { type: 'create', id: 'c1', name: 'Left' }, { bodyIds: ['f1', 'f2'] }), { type: 'assign', component: 'c1', bodies: ['f1'] }, { bodyIds: ['f1', 'f2'] });
const frontCenter = screen([5, 0, 5]);
const at = (point) => ({ clientX: point.x, clientY: point.y, x: point.x, y: point.y });

test('a click on a face offers the face, its body, and its component (root-owned bodies have none)', () => {
  const viewport = fakeViewport({ stackAt: () => [{ face: faceOf('f1', '-y'), distance: 100 }] });
  const found = gatherCandidates({ viewport, mesh, assembly, options: defaultSelectOptions(), at: at(frontCenter) });
  assert.deepEqual(found.map(pickId), [`face:${faceKey(faceOf('f1', '-y'))}`, 'body:f1', 'component:c1']);
  const rootOwned = fakeViewport({ stackAt: () => [{ face: faceOf('f2', '-y'), distance: 100 }] });
  assert.deepEqual(gatherCandidates({ viewport: rootOwned, mesh, assembly, options: defaultSelectOptions(), at: at(frontCenter) }).map((c) => c.kind), ['face', 'body']);
});

test('the filters decide what the same click selects: a face by default, then its body, then its component', () => {
  const viewport = fakeViewport({ stackAt: () => [{ face: faceOf('f1', '-y'), distance: 100 }] });
  const click = (options) => chooseCandidate(gatherCandidates({ viewport, mesh, assembly, options, at: at(frontCenter) }), options);
  assert.equal(click(defaultSelectOptions()).kind, 'face');
  assert.equal(click(defaultSelectOptions()).key, faceKey(faceOf('f1', '-y')), 'with nothing configured a click on the front takes that face');
  assert.equal(click(setFilter(defaultSelectOptions(), 'faces', false)).kind, 'body');
  assert.equal(click(setFilter(defaultSelectOptions(), 'faces', false)).key, 'f1');
  assert.deepEqual(click(setFilter(setFilter(defaultSelectOptions(), 'faces', false), 'bodies', false)), { kind: 'component', key: 'c1', depth: 100 });
  assert.equal(click(setFilter(setFilter(setFilter(defaultSelectOptions(), 'faces', false), 'bodies', false), 'components', false)), null, 'every solid kind off: a click on a face selects nothing');
});

test('a corner beats the edge beside it, an edge beats the face behind it, hidden ones are skipped', () => {
  const frontLeftBottom = screen([0, 0, 0]);
  const viewport = fakeViewport({ stackAt: () => [{ face: faceOf('f1', '-y'), distance: 100 }] });
  const options = defaultSelectOptions();
  const pick = (point, through = false) => chooseCandidate(gatherCandidates({ viewport, mesh, assembly, options: setThrough(options, through), at: at(point) }), options);
  assert.deepEqual([pick(frontLeftBottom).kind, pick(frontLeftBottom).key], ['vertex', vertexKey('f1', [0, 0, 0])]);
  const edgeMiddle = screen([5, 0, 0]);
  assert.equal(pick(edgeMiddle).kind, 'edge');
  assert.equal(pick(frontCenter).kind, 'face');
  // The back-top edge of f1 is hidden behind the cube: ignored until Through is on.
  const backEdge = screen([5, 10, 10]);
  const hiddenFront = fakeViewport({ stackAt: () => [] });
  const found = (through) => gatherCandidates({ viewport: hiddenFront, mesh, assembly, options: setThrough(options, through), at: at(backEdge) }).filter((c) => c.kind === 'edge');
  assert.equal(found(false).length, 0);
  assert.equal(found(true).length >= 1, true);
});

test('the select-through stack walks front to back across overlapping surfaces', () => {
  const hits = [{ face: faceOf('f1', '-y'), distance: 100 }, { face: faceOf('f1', '+y'), distance: 110 }, { face: faceOf('f2', '-y'), distance: 120 }];
  const viewport = fakeViewport({ stackAt: () => hits });
  const options = setFilter(setFilter(defaultSelectOptions(), 'bodies', false), 'components', false);
  const found = gatherCandidates({ viewport, mesh, assembly, options, at: at(frontCenter), stack: true });
  const stack = candidateStack(found, options).filter((c) => c.kind === 'face');
  assert.deepEqual(stack.map((c) => c.depth), [100, 110, 120]);
  // A plain click only ever sees the front surface.
  const plain = gatherCandidates({ viewport, mesh, assembly, options, at: at(frontCenter) });
  assert.equal(plain.filter((c) => c.kind === 'face').length, 1);
});

test('sketch curves are picked within a few pixels, behind-the-model ones need Through', () => {
  const curves = [
    { key: 's1|a', sketch: 's1', entity: 'a', points: [[15, 0, 5], [25, 0, 5]] },
    { key: 's1|b', sketch: 's1', entity: 'b', points: [[15, 10, 5], [25, 10, 5]] },
  ];
  const viewport = fakeViewport();
  const options = defaultSelectOptions();
  const near = screen([20, 0, 5]);
  const choose = (point, o = options) => chooseCandidate(gatherCandidates({ viewport, mesh, assembly, sketch: curves, options: o, at: at({ x: point.x + 2, y: point.y + 2 }) }), o);
  assert.deepEqual([choose(near).kind, choose(near).key], ['sketch', 's1|a']);
  assert.equal(choose({ x: 400, y: 400 }), null);
  const behind = screen([20, 10, 5]);
  assert.equal(choose(behind), null, 'the curve is hidden behind the model');
  assert.equal(choose(behind, setThrough(options, true))?.key, 's1|b');
  assert.equal(choose(near, setFilter(options, 'sketch', false)) === null || choose(near, setFilter(options, 'sketch', false)).kind !== 'sketch', true);
  const found = nearestOnPolyline(viewport, curves[0].points, { x: near.x, y: near.y + 3 });
  assert.ok(Math.abs(found.distance - 3) < 1e-9);
  assert.deepEqual(found.world.map((v) => Math.round(v * 1000) / 1000), [20, 0, 5]);
});

const run = (rect, options, sketch = [], over = fakeViewport()) => boxSelect(gatherBoxItems({ viewport: over, mesh, assembly, sketch, options }), rect, options).map(pickId).sort();
const frontOfF1 = (crossing) => normalizeRect(crossing ? { x: 108, y: 5 } : { x: -2, y: -102 }, crossing ? { x: -2, y: -102 } : { x: 108, y: 5 });
const only = (...ids) => ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch'].reduce((o, id) => setFilter(o, id, ids.includes(id)), defaultSelectOptions());
const whole = normalizeRect({ x: -5, y: -150 }, { x: 160, y: 20 });
const everything = normalizeRect({ x: -5, y: -150 }, { x: 500, y: 20 });

test('with no configuration a box takes whole bodies, not the faces, edges and corners of one', () => {
  // The rectangle holds f1 entirely: its faces, twelve edges and eight corners are all inside it, yet only the body is picked.
  assert.deepEqual(run(whole, defaultSelectOptions()), ['body:f1']);
  assert.deepEqual(run(everything, defaultSelectOptions()), ['body:f1', 'body:f2']);
  // A window around only the front face holds no whole body, so it selects nothing (it used to take the face, edges and corners).
  assert.deepEqual(run(frontOfF1(false), defaultSelectOptions()), []);
  assert.deepEqual(run(frontOfF1(false), setThrough(defaultSelectOptions(), true)), []);
  // A crossing that only touches the front takes the whole body.
  assert.deepEqual(run(frontOfF1(true), defaultSelectOptions()), ['body:f1']);
  // No component beside the body, even though f1 belongs to c1.
  assert.ok(!run(whole, defaultSelectOptions()).some((id) => id.startsWith('component:')));
});

test('a hidden body is not boxed unless Through is on', () => {
  const behindEverything = { ...fakeViewport(), pointHidden: () => true };
  assert.deepEqual(run(whole, defaultSelectOptions(), [], behindEverything), []);
  assert.deepEqual(run(whole, setThrough(defaultSelectOptions(), true), [], behindEverything), ['body:f1']);
});

test('components stand in for bodies only when Bodies is off and Components is on', () => {
  const components = only('components');
  // Components: c1 owns f1 only; the root-owned f2 has no component of its own.
  assert.deepEqual(run(whole, components), ['component:c1']);
  assert.deepEqual(run(normalizeRect({ x: 500, y: 20 }, { x: -5, y: -150 }), components), ['component:c1'], 'the root-owned body has no component of its own');
  assert.deepEqual(run(whole, setFilter(defaultSelectOptions(), 'bodies', false)), ['component:c1'], 'Bodies off, the rest on: components, not faces or edges');
  // A window must hold every body of the component, a crossing any of them.
  assert.deepEqual(run(frontOfF1(false), components), []);
  assert.deepEqual(run(frontOfF1(true), components), ['component:c1']);
});

// The keys a box gives for f1's corners, edges and faces, written as a click would pick them.
const corner = (index) => CORNERS[index].map((value) => value * 10);
const edgeId = (from, to) => `edge:f1|${corner(from)}|${corner(to)}`;
const around = (point, half, crossing) => {
  const p = screen(point);
  const [from, to] = [{ x: p.x - half, y: p.y - half }, { x: p.x + half, y: p.y + half }];
  return crossing ? normalizeRect(to, from) : normalizeRect(from, to);
};
const curves = [
  { key: 's1|a', sketch: 's1', entity: 'a', points: [[15, 0, 5], [25, 0, 5]] },
  { key: 's1|b', sketch: 's1', entity: 'b', points: [[15, 10, 5], [25, 10, 5]] }, // behind the front half: hidden
];
const sketchWindow = normalizeRect({ x: 140, y: -100 }, { x: 300, y: -40 });

test('with Bodies and Components off a window takes the faces, edges, corners and curves entirely inside it, visible ones only', () => {
  // The window around f1's front face holds that face whole, its four edges, the bottom-left edge running back (y 0 to 10, half
  // in view) and five corners, one of them behind the cube.
  const front = frontOfF1(false);
  assert.deepEqual(run(front, only('faces')), [`face:${faceKey(faceOf('f1', '-y'))}`]);
  const frontEdges = [edgeId(0, 1), edgeId(4, 5), edgeId(0, 4), edgeId(1, 5), edgeId(0, 2)].sort();
  assert.deepEqual(run(front, only('edges', 'sketch')), frontEdges);
  const frontCorners = [0, 1, 4, 5].map((index) => `vertex:${vertexKey('f1', corner(index))}`).sort();
  assert.deepEqual(run(front, only('vertices')), frontCorners, 'the hidden back corner is left out');
  assert.deepEqual(run(front, setThrough(only('vertices'), true)), [...frontCorners, `vertex:${vertexKey('f1', corner(2))}`].sort(), 'Through takes it too');
  // Several kinds at once, and nothing of f2, which lies outside the window.
  assert.deepEqual(run(front, only('faces', 'edges', 'vertices', 'sketch')), [...frontEdges, `face:${faceKey(faceOf('f1', '-y'))}`, ...frontCorners].sort());
  // Sketch curves: the one in view, the one behind the model only with Through.
  assert.deepEqual(run(sketchWindow, only('sketch'), curves), ['sketch:s1|a']);
  assert.deepEqual(run(sketchWindow, setThrough(only('sketch'), true), curves), ['sketch:s1|a', 'sketch:s1|b']);
  assert.deepEqual(run(sketchWindow, only('edges', 'sketch'), curves), ['sketch:s1|a'], 'the Edges mode boxes curves as well');
  // A window inside the front face contains no face, edge or corner.
  assert.deepEqual(run(around([5, 0, 5], 20, false), only('faces', 'edges', 'vertices', 'sketch')), []);
});

test('with Bodies and Components off a crossing takes what it touches, and skips what the model hides unless Through is on', () => {
  // On the middle of the front face: that face; the back face behind it (also under the rectangle) is hidden.
  assert.deepEqual(run(around([5, 0, 5], 3, true), only('faces')), [`face:${faceKey(faceOf('f1', '-y'))}`]);
  assert.deepEqual(run(around([5, 0, 5], 3, true), setThrough(only('faces'), true)), [`face:${faceKey(faceOf('f1', '-y'))}`, `face:${faceKey(faceOf('f1', '+y'))}`].sort());
  // On the middle of the front bottom edge: that edge only. On the middle of the hidden back bottom edge: nothing, or it with Through.
  assert.deepEqual(run(around([5, 0, 0], 3, true), only('edges')), [edgeId(0, 1)]);
  assert.deepEqual(run(around([5, 10, 0], 3, true), only('edges')), []);
  assert.deepEqual(run(around([5, 10, 0], 3, true), setThrough(only('edges'), true)), [edgeId(2, 3)]);
  assert.deepEqual(run(around([5, 0, 0], 3, false), only('edges')), [], 'the same rectangle as a window contains no edge');
  // A crossing on a corner takes it.
  assert.deepEqual(run(around([0, 0, 0], 3, true), only('vertices')), [`vertex:${vertexKey('f1', [0, 0, 0])}`]);
});

test('a box and a click pick the same face, edge or corner with the same key', () => {
  const viewport = fakeViewport({ stackAt: () => [{ face: faceOf('f1', '-y'), distance: 100 }] });
  const clicked = (point, options) => pickId(chooseCandidate(gatherCandidates({ viewport, mesh, assembly, options, at: at(screen(point)) }), options));
  assert.deepEqual(run(around([5, 0, 0], 3, true), only('edges')), [clicked([5, 0, 0], only('edges'))]);
  assert.deepEqual(run(around([0, 0, 0], 3, true), only('vertices')), [clicked([0, 0, 0], only('vertices'))]);
  assert.deepEqual(run(around([5, 0, 5], 3, true), only('faces')), [clicked([5, 0, 5], only('faces'))]);
});

test('a box builds items only for the enabled kinds, and leaves out bodies the view takes away', () => {
  const items = (options, viewport = fakeViewport()) => gatherBoxItems({ viewport, mesh, assembly, sketch: curves, options });
  const kinds = (list) => [...new Set(list.map((item) => item.kind))].sort();
  assert.deepEqual(kinds(items(only('faces'))), ['face']);
  assert.equal(items(only('faces')).length, 12, 'one per face of each cube');
  assert.equal(items(only('edges')).length, 24);
  assert.equal(items(only('vertices')).length, 16);
  assert.deepEqual(kinds(items(only('edges', 'sketch'))), ['edge', 'sketch']);
  assert.deepEqual(items(only()), [], 'every filter off: nothing is built');
  assert.deepEqual(kinds(items(defaultSelectOptions())), ['body'], 'the default still builds bodies only');
  assert.ok(items(only('faces', 'edges', 'vertices')).every((item) => item.bounds), 'every item has the screen-bounds shortcut');
  // An analysis that isolates one body hides the other one's faces, edges and corners, and one that cuts a point away hides it.
  const isolated = { ...fakeViewport(), bodyVisible: (body) => body === 'f2' };
  assert.ok(items(only('faces', 'edges', 'vertices'), isolated).every((item) => item.key.startsWith('f2|')));
  const cut = { ...fakeViewport(), pointVisible: (point) => point[0] > 1 };
  assert.deepEqual(run(around([0, 0, 0], 3, true), only('vertices'), [], cut), [], 'a corner cut away by a section is not boxed');
  // Turning the other filters on brings bodies back: a box then gives whole bodies only, as it always has.
  assert.deepEqual(run(everything, only('bodies', 'faces', 'edges', 'vertices', 'sketch'), curves), ['body:f1', 'body:f2']);
});

test('a box never takes a hidden body, nor its faces, edges or corners, whatever the filters and Through say', () => {
  // The viewport says f1 is hidden (its Browser eye, V or a hidden component): hidden-pick.js bodyPickable, bodyVisible.
  const hiddenF1 = { ...fakeViewport(), bodyPickable: (body) => body !== 'f1', bodyVisible: (body) => body !== 'f1' };
  assert.deepEqual(run(everything, defaultSelectOptions(), [], hiddenF1), ['body:f2']);
  assert.deepEqual(run(everything, setThrough(defaultSelectOptions(), true), [], hiddenF1), ['body:f2']);
  assert.deepEqual(run(whole, defaultSelectOptions(), [], hiddenF1), [], 'a box around the hidden body alone takes nothing');
  const parts = run(everything, setThrough(only('faces', 'edges', 'vertices'), true), [], hiddenF1);
  assert.ok(parts.length > 0 && parts.every((id) => id.split(':')[1].startsWith('f2|')), parts.join(' '));
});

test('hover and Browser previews use the faces of the bodies', () => {
  assert.equal(facesOfBodies(mesh, ['f2']).length, 6);
  assert.equal(facesOfBodies(mesh, ['f1', 'f2']).length, 12);
  assert.deepEqual(facesOfBodies(mesh, ['nope']), []);
  assert.deepEqual(facesOfBodies(null, ['f1']), []);
});
