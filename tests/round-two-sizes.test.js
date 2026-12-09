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
  assert.throws(() => run([box, round('fillet', 2, 40, [topEdge(base)])]), /OCCT round failed: The fillet reaches past the face it sits on/);
  assert.throws(() => run([box, round('chamfer', 2, 40, [topEdge(base)])]), /OCCT round failed: The distance is too large/);
  const cyl = run([cylinder]);
  assert.throws(() => run([cylinder, round('fillet', 6, 2, [rim(cyl, 10)])]), /reaches the axis|reaches past the face/);
});

test('an elliptical fillet is refused on an inside edge and on faces it cannot follow', () => {
  const notch = { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 4, v: -1, length: 12, width: 12, height: 5 };
  const base = run([box, notch]);
  // The floor of the notch meets its wall in an inside (concave) corner.
  const inside = base.edges.find((edge) => edge.convex === false);
  assert.ok(inside, 'the notch has an inside edge');
  assert.throws(() => run([box, notch, { id: 'f3', type: 'round', body: 'f1', edges: [reference(inside)], kind: 'fillet', size: 1, size2: 2 }]), /outside \(convex\) edge/);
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
