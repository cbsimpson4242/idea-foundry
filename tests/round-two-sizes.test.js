import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { hasTwoSizes, roundSizes, validateRound } from '../src/round.js';
import { sectionConic } from '../src/round-section.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10 };
const run = (features) => evaluateDocument(resolveFeatures(features));
const reference = ({ a, m, b, d }) => ({ a, m, b, d });
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const round = (kind, size, size2, picks, id = 'f2') => ({ id, type: 'round', body: 'f1', edges: picks.map(reference), kind, size, ...(size2 === undefined ? {} : { size2 }) });
// The top edge of the box that runs along y at x = 0.
const topEdge = (mesh) => mesh.edges.find((edge) => edge.m[0] === 0 && edge.m[2] === 10 && edge.a[1] !== edge.b[1]);
const rim = (mesh, z) => mesh.edges.find((edge) => edge.m[2] === z);
const madeFace = (mesh, id = 'f2') => mesh.faces.filter((face) => face.round === id);
// Vertices of one face's triangles.
const faceVertices = (mesh, face) => {
  const seen = new Set();
  const points = [];
  for (let at = face.start * 3; at < (face.start + face.count) * 3; at++) {
    const index = mesh.triangles[at];
    if (seen.has(index)) continue;
    seen.add(index);
    points.push([mesh.vertices[index * 3], mesh.vertices[index * 3 + 1], mesh.vertices[index * 3 + 2]]);
  }
  return points;
};
// Volume of the ring swept by a polygon in the (radius, height) half plane (Pappus).
const revolvedVolume = (polygon) => {
  let area = 0;
  let moment = 0;
  for (let index = 0; index < polygon.length; index++) {
    const [x0, z0] = polygon[index];
    const [x1, z1] = polygon[(index + 1) % polygon.length];
    const cross = x0 * z1 - x1 * z0;
    area += cross / 2;
    moment += (x0 + x1) * cross / 6;
  }
  return 2 * Math.PI * Math.abs(moment);
};

test('every edge reports which way its two faces run and how far a fillet radius reaches', () => {
  const mesh = run([box]);
  for (const edge of mesh.edges) {
    assert.equal(edge.u.length, 2);
    near(Math.hypot(...edge.u[0]), 1);
    near(Math.hypot(...edge.u[1]), 1);
    near(edge.u[0].reduce((sum, value, axis) => sum + value * edge.u[1][axis], 0), 0);
    near(edge.k, 1);
    assert.equal(edge.convex, true);
  }
  // Face A leaves the edge more horizontally: for a top edge that is the top face, B is the wall.
  const top = topEdge(mesh);
  assert.deepEqual(top.u[0].map((value) => value + 0), [1, 0, 0]);
  assert.deepEqual(top.u[1].map((value) => value + 0), [0, 0, -1]);
  // A cylinder rim: face A is the flat top running inward, B the wall running down.
  const rimTop = rim(run([cylinder]), 10);
  near(rimTop.u[0][2], 0);
  near(rimTop.u[1][2], -1);
  assert.ok(rimTop.u[0][0] * rimTop.m[0] < 0, 'the flat face leaves the rim toward the axis');
});

test('a chamfer with two distances cuts the exact wedge and its flat face has the two legs', () => {
  const base = run([box]);
  const mesh = run([box, round('chamfer', 2, 3, [topEdge(base)])]);
  near(mesh.volume, 1000 - 0.5 * 2 * 3 * 10, 1e-9);
  const [face] = madeFace(mesh);
  assert.equal(madeFace(mesh).length, 1);
  assert.ok(face.plane, 'a chamfer is flat');
  // 2 mm across the top (x), 3 mm down the wall (z).
  near(face.bounds.min[0], 0); near(face.bounds.max[0], 2);
  near(face.bounds.min[2], 7); near(face.bounds.max[2], 10);
  // Unequal legs mean the plane is not at 45°.
  const normal = face.plane.normal ?? face.plane;
  assert.ok(normal, 'the face records its plane');
});

test('swapping the two distances swaps the legs, so each size really belongs to its own face', () => {
  const base = run([box]);
  const mesh = run([box, round('chamfer', 3, 1, [topEdge(base)])]);
  const [face] = madeFace(mesh);
  near(face.bounds.max[0], 3);
  near(face.bounds.min[2], 9);
  near(mesh.volume, 1000 - 0.5 * 3 * 1 * 10, 1e-9);
});

test('a fillet with two sizes has a true elliptical section and its own face', () => {
  const base = run([box]);
  const mesh = run([box, round('fillet', 2, 3, [topEdge(base)])]);
  near(mesh.volume, 1000 - (6 - Math.PI * 6 / 4) * 10, 1e-6);
  const made = madeFace(mesh);
  assert.equal(made.length, 1);
  assert.equal(made[0].plane, null, 'the blend is a curved face');
  // Every vertex of the blend sits on the ellipse ((x - 2) / 2)^2 + ((z - 7) / 3)^2 = 1, which no circle does.
  const points = faceVertices(mesh, made[0]);
  assert.ok(points.length > 8);
  for (const [x, , z] of points) near(((x - 2) / 2) ** 2 + ((z - 7) / 3) ** 2, 1, 1e-5);
  const radii = new Set(points.map(([x, , z]) => Math.hypot(x - 2, z - 7).toFixed(2)));
  assert.ok(radii.size > 3, 'the distance from the centre varies, so it is not a circle');
  // The blend is tangent to the top (z = 10 at x = 2) and to the wall (x = 0 at z = 7): both tangent edges are smooth, not creases.
  assert.equal(mesh.faces.filter((face) => face.round && face.round !== 'f2').length, 0);
  near(Math.min(...points.map(([x]) => x)), 0, 1e-9);
  near(Math.max(...points.map(([, , z]) => z)), 10, 1e-9);
  // Exactly one blend face plus the six originals; the flat top and wall keep their identity.
  assert.equal(mesh.faces.length, 7);
});

test('a round with equal sizes, written either way, is the old circular round', () => {
  const base = run([box]);
  const old = run([box, round('fillet', 2, undefined, [topEdge(base)])]);
  const same = run([box, round('fillet', 2, 2, [topEdge(base)])]);
  near(old.volume, same.volume, 1e-12);
  near(old.volume, 1000 - (1 - Math.PI / 4) * 4 * 10, 1e-9);
  assert.equal(madeFace(old).length, madeFace(same).length);
});

test('a cylinder top rim takes a fillet with different widths on the top and on the wall', () => {
  const base = run([cylinder]);
  const mesh = run([cylinder, round('fillet', 2, 4, [rim(base, 10)])]);
  const conic = sectionConic([-1, 0, 0], [0, 0, -1], 2, 4);
  const polygon = [[5, 10], [3, 10]];
  for (let step = 0; step <= 400; step++) {
    const w = conic.start + (conic.end - conic.start) * step / 400;
    const point = [conic.centre[0] + conic.a * Math.cos(w) * conic.major[0] + conic.b * Math.sin(w) * conic.minor[0], conic.centre[2] + conic.a * Math.cos(w) * conic.major[2] + conic.b * Math.sin(w) * conic.minor[2]];
    polygon.push([5 + point[0], 10 + point[1] * 1]);
  }
  polygon.push([5, 6]);
  // Region between the corner and the arc, in (radius, height): u1 = inward (-r), u2 = down (-z).
  const region = [[5, 10]];
  for (let step = 0; step <= 400; step++) {
    const w = conic.start + (conic.end - conic.start) * step / 400;
    const local = [0, 1, 2].map((axis) => conic.centre[axis] + conic.a * Math.cos(w) * conic.major[axis] + conic.b * Math.sin(w) * conic.minor[axis]);
    region.push([5 + local[0], 10 + local[2]]);
  }
  near(mesh.volume, Math.PI * 25 * 10 - revolvedVolume(region), 2e-4);
  const made = madeFace(mesh);
  assert.equal(made.length, 1);
  assert.equal(made[0].plane, null);
  // The flat top is now a smaller disc of radius 3 and the wall starts 4 mm lower.
  const points = faceVertices(mesh, made[0]);
  near(Math.max(...points.map(([, , z]) => z)), 10, 1e-9);
  near(Math.min(...points.map(([, , z]) => z)), 6, 1e-6);
  near(Math.min(...points.map(([x, y]) => Math.hypot(x, y))), 3, 1e-6);
  assert.ok(mesh.faces.some((face) => face.plane && face.round === null && face.normal === '+z'), 'the flat top face remains');
  // Only the untouched bottom rim is offered again.
  assert.equal(mesh.edges.length, 1);
});

test('a cylinder bottom rim takes a chamfer with two distances', () => {
  const base = run([cylinder]);
  const mesh = run([cylinder, round('chamfer', 2, 3, [rim(base, 0)])]);
  // Face A is the flat bottom (2 mm in from the rim), B the wall (3 mm up).
  const removed = revolvedVolume([[5, 0], [3, 0], [5, 3]]);
  near(mesh.volume, Math.PI * 25 * 10 - removed, 1e-9);
  const made = madeFace(mesh);
  assert.equal(made.length, 1);
  assert.equal(made[0].plane, null, 'a cone, not a plane');
});

test('the evaluated document says where each edge faces ran, for re-editing the handles', () => {
  const base = run([box]);
  const edge = topEdge(base);
  const mesh = run([box, round('fillet', 2, 3, [edge])]);
  assert.deepEqual(mesh.roundFrames.f2[0].u, edge.u);
  assert.equal(mesh.roundFrames.f2[0].k, 1);
  assert.equal(run([box]).roundFrames, undefined);
  // The old equal round records it too.
  assert.deepEqual(run([box, round('chamfer', 1, undefined, [edge])]).roundFrames.f2[0].u, edge.u);
});

test('sizes that do not fit are refused with a message, not rounded off to something else', () => {
  const base = run([box]);
  // The message says which size is too large and how large it can be there, and that size does build.
  assert.throws(() => run([box, round('fillet', 2, 40, [topEdge(base)])]), /OCCT round failed: Radius B \(40 mm\) is too large for this edge: the fillet would run past the face beside it\. Radius B fits up to 10 mm there\.$/);
  assert.doesNotThrow(() => run([box, round('fillet', 2, 10, [topEdge(base)])]));
  // A chamfer is a plane: past the 10 mm face it carries on and cuts the corner wedge (round-sweep.js): 2 mm along the top, 40 mm
  // down the side, of which the 10 mm box keeps the part above its bottom (a trapezoid 2 mm to 1.5 mm wide, 10 mm deep).
  near(run([box, round('chamfer', 2, 40, [topEdge(base)])]).volume, 1000 - 10 * (2 + 1.5) / 2 * 10, 1e-9);
  // Until nothing would be left.
  assert.throws(() => run([box, round('chamfer', 30, 30, [topEdge(base)])]), /OCCT round failed: The distance is too large for this edge: nothing would be left of the body\.$/);
  const cyl = run([cylinder]);
  assert.throws(() => run([cylinder, round('fillet', 6, 2, [rim(cyl, 10)])]), /OCCT round failed: Radius A \(6 mm\) is too large for this edge: the fillet would reach the axis the edge turns about\. Radius A fits up to 4\.99 mm there\.$/);
  assert.doesNotThrow(() => run([cylinder, round('fillet', 4.99, 2, [rim(cyl, 10)])]));
});

test('a two-size fillet works on an inside edge too, and a two-distance chamfer still does', () => {
  const notch = { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 4, v: -1, length: 12, width: 12, height: 5 };
  const base = run([box, notch]);
  // The floor of the notch meets its wall in an inside (concave) corner.
  const inside = base.edges.find((edge) => edge.convex === false);
  assert.ok(inside, 'the notch has an inside edge');
  const mesh = run([box, notch, { id: 'f3', type: 'round', body: 'f1', edges: [reference(inside)], kind: 'fillet', size: 1, size2: 2 }]);
  near(mesh.volume - base.volume, (2 - Math.PI * 2 / 4) * 10, 1e-6);
  assert.equal(madeFace(mesh, 'f3').length, 1);
  // One radius, or a two-distance chamfer, is still fine there.
  assert.doesNotThrow(() => run([box, notch, { id: 'f3', type: 'round', body: 'f1', edges: [reference(inside)], kind: 'fillet', size: 1 }]));
  assert.doesNotThrow(() => run([box, notch, { id: 'f3', type: 'round', body: 'f1', edges: [reference(inside)], kind: 'chamfer', size: 1, size2: 1.5 }]));
});

test('a later Move and a later round both keep working after a two-size round', () => {
  const base = run([box]);
  const move = { id: 'f3', type: 'move', bodies: ['f1'], t: [5, 6, 7], r: [0, 0, 90], pivot: [0, 0, 0] };
  const mesh = run([box, round('fillet', 2, 3, [topEdge(base)]), move]);
  assert.equal(madeFace(mesh).length, 1);
  near(mesh.volume, 1000 - (6 - Math.PI * 6 / 4) * 10, 1e-6);
  const second = run([box, round('chamfer', 1, 2, [topEdge(base)]), { id: 'f3', type: 'round', body: 'f1', edges: [reference(base.edges.find((edge) => edge.m[2] === 0 && edge.m[0] === 0))], kind: 'fillet', size: 1, size2: 2 }]);
  assert.equal(madeFace(second, 'f2').length, 1);
  assert.equal(madeFace(second, 'f3').length, 1);
});

test('at every vertical corner of a box face A is the x-running face, so a four-edge round is consistent', () => {
  const base = run([box]);
  const vertical = base.edges.filter((edge) => edge.a[2] !== edge.b[2]);
  assert.equal(vertical.length, 4);
  for (const edge of vertical) assert.ok(Math.abs(edge.u[0][0]) === 1 && Math.abs(edge.u[1][1]) === 1, `A runs along x and B along y at ${edge.m}`);
  const mesh = run([box, round('chamfer', 1, 2, vertical)]);
  // Every corner loses 1 mm along x and 2 mm along y.
  near(mesh.volume, 1000 - 4 * 0.5 * 1 * 2 * 10, 1e-9);
  for (const face of madeFace(mesh)) near(face.bounds.max[0] - face.bounds.min[0], 1, 1e-6);
});

test('several edges can be rounded with two sizes at once', () => {
  const base = run([box]);
  const tops = base.edges.filter((edge) => edge.m[2] === 10);
  assert.equal(tops.length, 4);
  const chamfered = run([box, round('chamfer', 1, 2, tops)]);
  assert.equal(madeFace(chamfered).length, 4);
  assert.ok(chamfered.volume < 1000);
  const filleted = run([box, round('fillet', 1, 2, [tops[0], tops[2]])]);
  assert.equal(madeFace(filleted).length, 2);
});

test('document helpers validate, compare and describe a round with two sizes', () => {
  const base = run([box]);
  const feature = round('chamfer', 1.5, 2.5, [topEdge(base)]);
  validateFeature(feature);
  assert.equal(describeFeature(feature), 'Chamfer · 1.5 × 2.5 mm · 1 edge');
  assert.equal(describeFeature({ ...feature, kind: 'fillet', size2: undefined }), 'Fillet · 1.5 mm · 1 edge');
  assert.equal(describeFeature({ ...feature, size2: 1.5 }), 'Chamfer · 1.5 mm · 1 edge');
  assert.ok(hasTwoSizes(feature));
  assert.ok(!hasTwoSizes({ ...feature, size2: 1.5 }));
  assert.deepEqual(roundSizes(feature), [1.5, 2.5]);
  assert.deepEqual(roundSizes({ ...feature, size2: undefined }), [1.5, 1.5]);
  assert.ok(featureEqual(feature, structuredClone(feature)));
  assert.ok(!featureEqual(feature, { ...feature, size2: 2 }));
  assert.ok(!featureEqual(feature, { ...feature, size2: undefined }));
  assert.throws(() => validateRound({ ...feature, size2: 0 }), /second distance must be at least/);
  assert.throws(() => validateRound({ ...feature, kind: 'fillet', size2: Number.NaN }), /second radius must be at least/);
  // It survives a JSON round trip (persistence) unchanged.
  assert.ok(featureEqual(feature, JSON.parse(JSON.stringify(feature))));
});

// ---- Wedge angles other than 90°, arcs and cones -------------------------------------
// Area between the corner and the blend for one edge record, from the exact section.
const sectionArea = (edge, size, size2 = size) => sectionConic(edge.u[0], edge.u[1], size * edge.k, size2 * edge.k).area;
// Volume of the same blend revolved round the z axis through a circular edge at radius `radius`.
function revolvedBlend(edge, size, size2 = size) {
  const conic = sectionConic(edge.u[0], edge.u[1], size * edge.k, size2 * edge.k);
  const radial = Math.hypot(edge.m[0], edge.m[1]);
  const inward = (vector) => -(vector[0] * edge.m[0] + vector[1] * edge.m[1]) / radial;
  const region = [[radial, edge.m[2]]];
  for (let step = 0; step <= 400; step++) {
    const w = conic.start + (conic.end - conic.start) * step / 400;
    const local = [0, 1, 2].map((axis) => conic.centre[axis] + conic.a * Math.cos(w) * conic.major[axis] + conic.b * Math.sin(w) * conic.minor[axis]);
    region.push([radial - inward(local), edge.m[2] + local[2]]);
  }
  return revolvedVolume(region);
}
const tilted = [box, { id: 'f2', type: 'plane', method: 'angle', axis: { axis: 'x' }, angle: 30 }, { id: 'f3', type: 'box', operation: 'cut', placement: { construction: 'f2' }, u: -1, v: -20, length: 12, width: 30, height: 20 }];
const sharpEdge = (mesh) => mesh.edges.find((edge) => Math.abs(edge.m[0] - 5) < 1e-6 && Math.abs(edge.m[2] - 10) < 1e-6 && edge.k > 1.7 && edge.k < 1.8);
const roundOf = (id, kind, size, size2, edge) => ({ id, type: 'round', body: 'f1', edges: [reference(edge)], kind, size, ...(size2 === undefined ? {} : { size2 }) });

test('the radius-to-setback factor is exact: the classic circular fillet in a 60° wedge matches the exact section', () => {
  const base = run(tilted);
  const edge = sharpEdge(base);
  assert.ok(edge, 'the tilted cut leaves a 60° edge');
  near(edge.k, 1 / Math.tan(Math.PI / 6), 1e-9);
  const classic = run([...tilted, roundOf('f4', 'fillet', 1, undefined, edge)]);
  near(base.volume - classic.volume, 10 * sectionArea(edge, 1), 2e-4);
});

test('a two-size fillet in a 60° wedge is the exact ellipse of that wedge', () => {
  const base = run(tilted);
  const edge = sharpEdge(base);
  const mesh = run([...tilted, roundOf('f4', 'fillet', 1, 2, edge)]);
  near(base.volume - mesh.volume, 10 * sectionArea(edge, 1, 2), 2e-4);
  assert.equal(madeFace(mesh, 'f4').length, 1);
  assert.equal(madeFace(mesh, 'f4')[0].plane, null);
  // The tangent edges are smooth: a third of the faces of the blend are not creases (no other round faces appear).
  assert.equal(mesh.faces.filter((face) => face.round && face.round !== 'f4').length, 0);
});

test('a two-distance chamfer in a 60° wedge takes a triangle with the two legs and that angle', () => {
  const base = run(tilted);
  const edge = sharpEdge(base);
  const mesh = run([...tilted, roundOf('f4', 'chamfer', 1, 2, edge)]);
  near(base.volume - mesh.volume, 10 * 0.5 * 1 * 2 * Math.sin(Math.PI / 3), 1e-6);
});

test('a half-circle rim (an arc edge) takes a two-size fillet and a two-distance chamfer', () => {
  const half = { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: -6, length: 6, width: 12, height: 12 };
  const base = run([cylinder, half]);
  const arc = base.edges.find((edge) => edge.m[2] === 10 && Math.hypot(edge.a[0] - edge.b[0], edge.a[1] - edge.b[1]) > 1);
  assert.ok(arc, 'the half cylinder keeps an arc of the top rim');
  const filleted = run([cylinder, half, roundOf('f3', 'fillet', 1.5, 3, arc)]);
  near(base.volume - filleted.volume, revolvedBlend(arc, 1.5, 3) / 2, 5e-4);
  assert.equal(madeFace(filleted, 'f3').length, 1);
  const chamfered = run([cylinder, half, roundOf('f3', 'chamfer', 1.5, 3, arc)]);
  assert.ok(base.volume - chamfered.volume > 0);
  assert.equal(madeFace(chamfered, 'f3').length, 1);
});

test('the edge between a chamfer cone and the cylinder wall takes a two-size fillet', () => {
  const chamfered = run([cylinder, roundOf('f2', 'chamfer', 2, undefined, rim(run([cylinder]), 0))]);
  const seam = chamfered.edges.find((edge) => Math.abs(edge.m[2] - 2) < 1e-6 && Math.abs(Math.hypot(edge.m[0], edge.m[1]) - 5) < 1e-6);
  assert.ok(seam, 'the cone meets the wall in a circular edge');
  const mesh = run([cylinder, roundOf('f2', 'chamfer', 2, undefined, rim(run([cylinder]), 0)), roundOf('f3', 'fillet', 0.5, 1, seam)]);
  near(chamfered.volume - mesh.volume, revolvedBlend(seam, 0.5, 1), 1e-3);
  assert.equal(madeFace(mesh, 'f3').length, 1);
});

// ---- Inside (concave) edges ------------------------------------------------------------------
// On an inside edge a two-size fillet adds the region between the corner and the quarter ellipse (A along face A, B along
// face B): A·B − πA·B/4 per unit length at a right angle.
const spandrel = (a, b) => a * b * (1 - Math.PI / 4);
// An L: a 40 × 30 × 20 block with a 40 × 10 × 40 step along its front; the inside edge runs along x at y = 10, z = 20.
const lower = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const step = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 10, height: 40 };
const ell = [lower, step];
const insideOf = (mesh) => mesh.edges.find((edge) => edge.convex === false && edge.curve === 'LINE' && near2(edge.m[1], 10) && near2(edge.m[2], 20));
const near2 = (a, b) => Math.abs(a - b) < 1e-6;
const inL = (id, kind, size, size2, edges, extra = {}) => ({ id, type: 'round', body: 'f1', edges: edges.map(reference), kind, size, ...(size2 === undefined ? {} : { size2 }), ...extra });

test('an inside straight edge takes a two-size fillet: the exact elliptical fill, A on the floor and B up the wall', () => {
  const base = run(ell);
  const edge = insideOf(base);
  assert.ok(edge && edge.k === 1, 'the L has a right-angled inside edge');
  // Face A is the floor (it leaves the edge horizontally, along +y), face B the wall (up, +z).
  assert.deepEqual(edge.u.map((u) => u.map((value) => value + 0)), [[0, 1, 0], [0, 0, 1]]);
  const mesh = run([...ell, inL('f3', 'fillet', 2, 3, [edge])]);
  near(mesh.volume - base.volume, spandrel(2, 3) * 40, 1e-9);
  const made = madeFace(mesh, 'f3');
  assert.equal(made.length, 1);
  assert.equal(made[0].plane, null, 'the blend is curved');
  // Every vertex of the blend lies on the ellipse centred 2 mm out on the floor and 3 mm up the wall.
  const points = faceVertices(mesh, made[0]);
  assert.ok(points.length > 8);
  for (const [, y, z] of points) near(((y - 12) / 2) ** 2 + ((z - 23) / 3) ** 2, 1, 1e-5);
  assert.ok(new Set(points.map(([, y, z]) => Math.hypot(y - 12, z - 23).toFixed(2))).size > 3, 'not a circle');
  near(Math.max(...points.map(([, y]) => y)), 12, 1e-9);
  near(Math.max(...points.map(([, , z]) => z)), 23, 1e-9);
  // The fill ends flush on the two end faces, which stay single faces: the body has exactly one face more than before.
  assert.equal(mesh.faces.length, base.faces.length + 1);
  // The re-edit handles find the edge frame again.
  assert.deepEqual(mesh.roundFrames.f3[0].u, edge.u);
  assert.equal(mesh.roundFrames.f3[0].convex, false);
});

test('swapping A and B on an inside edge swaps where the fill touches the floor and the wall', () => {
  const base = run(ell);
  const mesh = run([...ell, inL('f3', 'fillet', 3, 2, [insideOf(base)])]);
  near(mesh.volume - base.volume, spandrel(3, 2) * 40, 1e-9);
  const points = faceVertices(mesh, madeFace(mesh, 'f3')[0]);
  for (const [, y, z] of points) near(((y - 13) / 3) ** 2 + ((z - 22) / 2) ** 2, 1, 1e-5);
  near(Math.max(...points.map(([, y]) => y)), 13, 1e-9);
  near(Math.max(...points.map(([, , z]) => z)), 22, 1e-9);
});

// A 40 × 40 × 5 plate with a Ø10 boss 15 mm high in the middle: the inside edge is the circle r = 5 at z = 5.
const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -20, v: -20, length: 40, width: 40, height: 5 };
const boss = { id: 'f2', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 15 };
const footOf = (mesh) => mesh.edges.find((edge) => edge.convex === false && edge.curve === 'CIRCLE');
// Pappus: the spandrel (area A·B(1 − π/4), centroid A(10 − 3π)/(12 − 3π) out from the corner) turned round the boss axis at r = 5.
const bossFill = (a, b) => 2 * Math.PI * (5 + a * (10 - 3 * Math.PI) / (12 - 3 * Math.PI)) * spandrel(a, b);

test('an inside circular edge (a boss on a plate) takes a revolved two-size fillet, exact by Pappus', () => {
  const base = run([plate, boss]);
  const foot = footOf(base);
  assert.ok(foot, 'the boss meets the plate in an inside circle');
  near(Math.hypot(foot.m[0], foot.m[1]), 5);
  const mesh = run([plate, boss, inL('f3', 'fillet', 2, 4, [foot])]);
  near(mesh.volume - base.volume, bossFill(2, 4), 1e-6);
  const made = madeFace(mesh, 'f3');
  assert.equal(made.length, 1);
  const points = faceVertices(mesh, made[0]);
  // A runs 2 mm out across the plate, B 4 mm up the boss.
  near(Math.max(...points.map(([x, y]) => Math.hypot(x, y))), 7, 1e-6);
  near(Math.max(...points.map(([, , z]) => z)), 9, 1e-6);
  // Swapped: 4 mm out, 2 mm up.
  const swapped = run([plate, boss, inL('f3', 'fillet', 4, 2, [foot])]);
  near(swapped.volume - base.volume, bossFill(4, 2), 1e-6);
  const other = faceVertices(swapped, madeFace(swapped, 'f3')[0]);
  near(Math.max(...other.map(([x, y]) => Math.hypot(x, y))), 9, 1e-6);
  near(Math.max(...other.map(([, , z]) => z)), 7, 1e-6);
});

test('an inside arc that ends on a flat face through its axis takes the revolved fill over the arc only', () => {
  // A plate on x < 0 with the boss centred on its end face: half the boss stands on the plate.
  const half = { ...plate, u: -20, length: 20 };
  const base = run([half, boss]);
  const arc = footOf(base);
  assert.ok(arc && Math.hypot(arc.a[0] - arc.b[0], arc.a[1] - arc.b[1]) > 9, 'a half-circle inside edge');
  const mesh = run([half, boss, inL('f3', 'fillet', 2, 4, [arc])]);
  near(mesh.volume - base.volume, bossFill(2, 4) / 2, 1e-6);
  assert.equal(madeFace(mesh, 'f3').length, 1);
  assert.equal(mesh.faces.length, base.faces.length + 1, 'the fill ends flush on the plate end face');
});

test('two-distance and distance-and-angle chamfers on inside edges put A and B on the right faces', () => {
  const base = run(ell);
  const edge = insideOf(base);
  for (const [a, b] of [[2, 3], [3, 2]]) {
    const mesh = run([...ell, inL('f3', 'chamfer', a, b, [edge])]);
    near(mesh.volume - base.volume, 0.5 * a * b * 40, 1e-9);
    const [face] = madeFace(mesh, 'f3');
    near(face.bounds.max[1], 10 + a, 1e-9);
    near(face.bounds.max[2], 20 + b, 1e-9);
  }
  const angled = run([...ell, inL('f3', 'chamfer', 2, undefined, [edge], { chamferType: 'angle', angle: 30 })]);
  near(angled.volume - base.volume, 0.5 * 2 * 2 * Math.tan(Math.PI / 6) * 40, 1e-9);
  const [face] = madeFace(angled, 'f3');
  near(face.bounds.max[1], 12, 1e-9);
  near(face.bounds.max[2], 20 + 2 * Math.tan(Math.PI / 6), 1e-6);
  // The boss foot: a cone with legs 2 out and 3 up, by Pappus.
  const bossBase = run([plate, boss]);
  const cone = run([plate, boss, inL('f3', 'chamfer', 2, 3, [footOf(bossBase)])]);
  near(cone.volume - bossBase.volume, 2 * Math.PI * (5 + 2 / 3) * 0.5 * 2 * 3, 1e-9);
});

test('one fillet feature rounds outside and inside edges with two sizes, edge by edge', () => {
  const base = run(ell);
  const inside = insideOf(base);
  // The top front edge of the step (y = 0, z = 40) and the back top edge of the block (y = 30, z = 20) are outside edges.
  const outside = base.edges.filter((edge) => edge.convex && edge.curve === 'LINE' && edge.a[0] !== edge.b[0] && ((near2(edge.m[1], 0) && near2(edge.m[2], 40)) || (near2(edge.m[1], 30) && near2(edge.m[2], 20))));
  assert.equal(outside.length, 2);
  const mesh = run([...ell, inL('f3', 'fillet', 2, 3, [outside[0], inside, outside[1]])]);
  // (OCCT measures the volume of a body cut by an elliptical tool to about 1e-5 of the result, as above.)
  near(mesh.volume - base.volume, (1 - 2) * spandrel(2, 3) * 40, 1e-4);
  assert.equal(madeFace(mesh, 'f3').length, 3);
  assert.deepEqual(mesh.roundFrames.f3.map((frame) => frame.convex), [true, false, true]);
  // As separate edge sets with their own sizes too.
  const sets = run([...ell, inL('f3', 'fillet', 2, 3, [inside], { sets: [{ edges: [reference(outside[0])], size: 1, size2: 2 }] })]);
  near(sets.volume - base.volume, (spandrel(2, 3) - spandrel(1, 2)) * 40, 1e-4);
});

test('a two-size fillet on an inside edge that does not fit is refused, not approximated', () => {
  const base = run(ell);
  const edge = insideOf(base);
  // The wall above the floor is 20 mm high and the floor 20 mm deep.
  assert.throws(() => run([...ell, inL('f3', 'fillet', 2, 25, [edge])]), /OCCT round failed: Radius B \(25 mm\) is too large for this edge: the fillet would run past the face beside it\. Radius B fits up to 20 mm there\.$/);
  assert.throws(() => run([...ell, inL('f3', 'fillet', 25, 2, [edge])]), /OCCT round failed: Radius A \(25 mm\) is too large for this edge: the fillet would run past the face beside it\. Radius A fits up to 20 mm there\.$/);
  assert.doesNotThrow(() => run([...ell, inL('f3', 'fillet', 20, 19, [edge])]));
  // The largest sizes the refusals quote build.
  assert.doesNotThrow(() => run([...ell, inL('f3', 'fillet', 2, 20, [edge])]));
  assert.doesNotThrow(() => run([...ell, inL('f3', 'fillet', 20, 2, [edge])]));
  // A rib whose end is rounded: its inside edge runs on into a curved face, where the fill cannot end exactly.
  const rib = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: -10, v: -2, length: 20, width: 4, height: 15 };
  const end = { id: 'f3', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 10, v: 0, diameter: 4, height: 15 };
  const ribbed = run([plate, rib, end]);
  const side = ribbed.edges.find((edge) => edge.convex === false && edge.curve === 'LINE' && near2(edge.m[1], 2) && near2(edge.m[2], 5));
  assert.ok(side, 'the rib meets the plate in a straight inside edge');
  assert.throws(() => run([plate, rib, end, { id: 'f4', type: 'round', body: 'f1', edges: [reference(side)], kind: 'fillet', size: 1, size2: 2 }]), /stop at one flat face; here it ends at a curved face/);
  assert.doesNotThrow(() => run([plate, rib, end, { id: 'f4', type: 'round', body: 'f1', edges: [reference(side)], kind: 'fillet', size: 1 }]));
});

test('a later round on the same body still finds its edges after an inside two-size fillet', () => {
  const base = run(ell);
  const first = run([...ell, inL('f3', 'fillet', 2, 3, [insideOf(base)])]);
  const top = first.edges.find((edge) => edge.convex && edge.curve === 'LINE' && near2(edge.m[1], 0) && near2(edge.m[2], 40));
  const mesh = run([...ell, inL('f3', 'fillet', 2, 3, [insideOf(base)]), inL('f4', 'fillet', 1, 2, [top])]);
  near(mesh.volume - base.volume, (spandrel(2, 3) - spandrel(1, 2)) * 40, 1e-4);
  assert.equal(madeFace(mesh, 'f3').length, 1);
  assert.equal(madeFace(mesh, 'f4').length, 1);
});

test('a partition in an open box: its inside edges run into the walls and stop flush on them', () => {
  const part = (id, u, v, length, width, height, operation = 'join') => ({ id, type: 'box', operation, placement: { origin: 'XY' }, u, v, length, width, height });
  // A 60 × 60 floor 5 mm thick, two side walls 4 mm thick and a 4 mm partition across the middle, all 40 mm high.
  const features = [part('f1', 0, 0, 60, 60, 5, 'new'), part('f2', 0, 0, 4, 60, 40), part('f3', 56, 0, 4, 60, 40), part('f4', 0, 28, 60, 4, 40)];
  const base = run(features);
  const feet = base.edges.filter((edge) => edge.convex === false && edge.curve === 'LINE' && near2(edge.m[2], 5) && Math.abs(edge.a[0] - edge.b[0]) > 1 && (near2(edge.m[1], 28) || near2(edge.m[1], 32)));
  assert.equal(feet.length, 2, 'the partition stands on the floor in two inside edges, each 52 mm long between the side walls');
  const mesh = run([...features, { id: 'f5', type: 'round', body: 'f1', edges: feet.map(reference), kind: 'fillet', size: 6, size2: 3 }]);
  near(mesh.volume - base.volume, 2 * spandrel(6, 3) * 52, 1e-9);
  assert.equal(madeFace(mesh, 'f5').length, 2);
  // The vertical inside edges where the partition meets the side walls end on the floor and on the top faces.
  const corners = base.edges.filter((edge) => edge.convex === false && edge.curve === 'LINE' && Math.abs(edge.a[2] - edge.b[2]) > 1);
  assert.equal(corners.length, 4);
  const upright = run([...features, { id: 'f5', type: 'round', body: 'f1', edges: corners.map(reference), kind: 'fillet', size: 3, size2: 2 }]);
  near(upright.volume - base.volume, 4 * spandrel(3, 2) * 35, 1e-9);
  assert.equal(madeFace(upright, 'f5').length, 4);
});

test('an inside edge whose end face is slanted: the fill is cut off exactly on that face', () => {
  // The L with its x = 0 end cut on a vertical plane at 30° to the end: the inside edge now starts at x = 10 / √3.
  const slanted = [...ell, { id: 'p', type: 'plane', method: 'angle', axis: { axis: 'z' }, angle: 60 },
    { id: 'c', type: 'box', operation: 'cut', placement: { construction: 'p' }, u: -50, v: -50, length: 100, width: 100, height: -100 }];
  const base = run(slanted);
  const [edge] = base.edges.filter((item) => item.convex === false);
  near(Math.min(edge.a[0], edge.b[0]), 10 / Math.sqrt(3));
  for (const [a, b] of [[2, 3], [3, 2]]) {
    const mesh = run([...slanted, { id: 'f5', type: 'round', body: 'f1', edges: [reference(edge)], kind: 'fillet', size: a, size2: b }]);
    // Each slice of the fill at y runs from the end plane x = y / √3 to x = 40: (40 − ȳ / √3) times the area, ȳ its centroid.
    const centroid = 10 + a * (10 - 3 * Math.PI) / (12 - 3 * Math.PI);
    near(mesh.volume - base.volume, spandrel(a, b) * (40 - centroid / Math.sqrt(3)), 1e-5);
    assert.equal(mesh.faces.length, base.faces.length + 1, 'the cut-off end lies in the slanted end face');
  }
});
