// Section Analysis never shows a cap with material missing: every exact cap is checked against the body's section curves
// (src/section-cap-check.js), a body whose cap fails is named and left to the viewport's fill from the display mesh, and sound
// bodies are capped completely, including the thin, coplanar and filleted cases that were reported drawn incompletely.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { cast, getOC, makeBox, makeCompound, makeCylinder, makePolygon, measureArea, revolution } from 'replicad';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { runSolidAnalysis } from '../src/solid-analysis.js';
import { capMismatch, commonWithSection } from '../src/section-cap-check.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const section = (bodies, planes) => runSolidAnalysis(bodies, { op: 'section', planes });
const area = (result, body = null) => result.caps.faces.filter((face) => !body || face.body === body).reduce((sum, face) => sum + face.area, 0);
const dispose = (bodies) => bodies.forEach((body) => body.shape.delete());
const ref = ({ a, m, b, d }) => ({ a, m, b, d });

// The cut of `bodies` the slow way: each solid clipped by a half-space box per plane, then its flat faces on a plane.
function referenceSection(bodies, planes) {
  let total = 0;
  for (const body of bodies) {
    let clipped = body.shape.clone();
    try {
      for (const plane of planes) {
        const n = Math.hypot(...plane.normal), normal = plane.normal.map((x) => x / n), size = 1000;
        let tool = makeBox([-size, -size, -size], [size, size, 0]);
        const degrees = Math.acos(Math.max(-1, Math.min(1, normal[2]))) * 180 / Math.PI;
        if (degrees > 1e-10) { const d = [-normal[1], normal[0], 0]; const r = tool.rotate(degrees, [0, 0, 0], Math.hypot(...d) > 1e-12 ? d : [1, 0, 0]); tool.delete(); tool = r; }
        const placed = tool.translate(...plane.origin); tool.delete();
        try { const next = clipped.intersect(placed); clipped.delete(); clipped = next; } finally { placed.delete(); }
      }
      for (const face of clipped.faces) {
        const surface = face.surface;
        try {
          if (surface.surfaceType !== 'PLANE') continue;
          const c = face.center, at = c.toTuple(); c.delete();
          const nv = face.normalAt(at), fn = nv.toTuple(); nv.delete();
          if (planes.some((plane) => { const n = Math.hypot(...plane.normal), u = plane.normal.map((x) => x / n); return Math.abs(at.reduce((s, x, i) => s + (x - plane.origin[i]) * u[i], 0)) <= 1e-9 && Math.abs(Math.abs(fn.reduce((s, x, i) => s + x * u[i], 0)) - 1) <= 1e-7; })) total += measureArea(face);
        } finally { surface.delete(); face.delete(); }
      }
    } finally { clipped.delete(); }
  }
  return total;
}

// The model's exact bodies, as the analysis worker receives them from the modeling engine.
function modelBodies(features) {
  const evaluator = createDocumentEvaluator(), resolved = resolveFeatures(features);
  try {
    const mesh = evaluator.evaluate(resolved);
    return { mesh, bodies: readExactBodies(evaluator.exactBodies(resolved).bodies) };
  } finally { evaluator.dispose(); }
}
const valid = (shape) => {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { return checker.IsValid(); } finally { checker.delete(); }
};

// The thin rod of the report: a cylinder (diameter 5, height 45) standing on XY, its lower end chamfered with two distances to a
// cone that nearly comes to a point (2.4 radially, 6 along the axis), and a fillet on the circular edge between cylinder and cone.
// The report's 3.2 is larger than the cylinder's radius of 2.5: its rolling ball would cross the axis, so the modeling engine refuses
// it (round-check.js ballPastAxis); 2.5, the largest the rod takes, puts the blend's ball on the axis.
function rod() {
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 5, height: 45 };
  const bottom = modelBodies([cylinder]); dispose(bottom.bodies);
  const chamfer = { id: 'f2', type: 'round', body: 'f1', edges: [ref(bottom.mesh.edges.find((edge) => Math.abs(edge.m[2]) < 1e-9))], kind: 'chamfer', size: 2.4, size2: 6 };
  const chamfered = modelBodies([cylinder, chamfer]); dispose(chamfered.bodies);
  const fillet = { id: 'f3', type: 'round', body: 'f1', edges: [ref(chamfered.mesh.edges.find((edge) => Math.abs(edge.m[2] - 6) < 1e-6))], kind: 'fillet', size: 2.5 };
  return modelBodies([cylinder, chamfer, fillet]).bodies;
}
// The fin of the report, near enough: a plate 7 thick (60 by 160 in XZ, centred on the XZ plane) with a two-distance chamfer on
// one corner, a chamfer on the knee that leaves, and a large two-size fillet on the knee edge between the two chamfer faces.
function fin() {
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: -3.5, length: 60, width: 7, height: 160 };
  const along = (mesh, x, z) => mesh.edges.find((edge) => Math.abs(edge.a[1] - edge.b[1]) > 1 && Math.abs(edge.m[0] - x) < 1e-6 && Math.abs(edge.m[2] - z) < 1e-6);
  const plain = modelBodies([plate]); dispose(plain.bodies);
  const first = { id: 'f2', type: 'round', body: 'f1', edges: [ref(along(plain.mesh, 60, 160))], kind: 'chamfer', size: 33, size2: 60 };
  const once = modelBodies([plate, first]); dispose(once.bodies);
  const knee = once.mesh.edges.find((edge) => Math.abs(edge.a[1] - edge.b[1]) > 1 && Math.abs(edge.m[0] - 60) < 1e-6 && edge.m[2] > 1 && edge.m[2] < 159);
  const second = { id: 'f3', type: 'round', body: 'f1', edges: [ref(knee)], kind: 'chamfer', size: 20 };
  const twice = modelBodies([plate, first, second]); dispose(twice.bodies);
  const between = twice.mesh.edges.find((edge) => Math.abs(edge.a[1] - edge.b[1]) > 1 && edge.u.every((u) => Math.abs(u[0]) > 1e-3 && Math.abs(u[2]) > 1e-3));
  const fillet = { id: 'f4', type: 'round', body: 'f1', edges: [ref(between)], kind: 'fillet', size: 80, size2: 30 };
  return modelBodies([plate, first, second, fillet]).bodies;
}

test('the reported rod and fin are sound solids and are capped completely at, and a hair either side of, the symmetric plane', () => {
  const bodies = [...rod().map((body) => ({ ...body, id: 'rod' })), ...fin().map((body) => ({ ...body, id: 'fin' }))];
  try {
    for (const body of bodies) {
      assert.ok(valid(body.shape), `${body.id} passes OCCT's checker`);
      assert.equal(body.shape.solids.length, 1);
    }
    for (const offset of [0, 1e-9, -1e-9, 1e-6, -1e-6, 1e-3, -1e-3]) {
      for (const sign of [1, -1]) {
        const planes = [{ origin: [0, offset, 0], normal: [0, sign, 0] }];
        const result = section(bodies, planes);
        assert.deepEqual(result.inexact, [], `nothing is left to the display mesh at ${offset}`);
        for (const body of bodies) near(area(result, body.id), referenceSection([body], planes), 1e-6);
      }
    }
    // The rod's cut through its axis: the 5 x 45 rectangle less the two chamfer triangles (2.4 x 6), less the sliver the fillet
    // takes off each knee.
    const result = section(bodies, [{ origin: [0, 0, 0], normal: [0, 1, 0] }]);
    assert.ok(area(result, 'rod') > 5 * 45 - 2.4 * 6 - 0.1 && area(result, 'rod') < 5 * 45 - 2.4 * 6, `rod cut ${area(result, 'rod')}`);
    // A plane through the rod's axis at other angles, through the fin's mid-plane tilted a little, and on the fin's faces.
    for (const planes of [
      [{ origin: [0, 0, 20], normal: [Math.cos(0.7), Math.sin(0.7), 0] }],
      [{ origin: [30, 0, 80], normal: [0, 1, 0.01] }],
      [{ origin: [0, 3.5, 0], normal: [0, 1, 0] }],
      [{ origin: [0, -3.5, 0], normal: [0, -1, 0] }],
    ]) {
      const cut = section(bodies, planes);
      assert.deepEqual(cut.inexact, []);
      near(area(cut), referenceSection(bodies, planes), 1e-6);
    }
  } finally { dispose(bodies); }
});

test('a plane a hair inside a face that lies in it still cuts the thin slab it keeps', () => {
  const bodies = [{ id: 'plate', shape: makeBox([0, 0, 0], [10, 20, 7]) }, { id: 'disc', shape: makeCylinder(10, 7, [40, 0, 0], [0, 0, 1]) }];
  const full = 200 + Math.PI * 100;
  try {
    for (const gap of [1e-6, 1e-5]) {
      // Keeping z <= gap leaves a slab gap thick above the bottom faces; keeping z >= 7 - gap a slab below the top faces.
      for (const planes of [[{ origin: [0, 0, gap], normal: [0, 0, 1] }], [{ origin: [0, 0, 7 - gap], normal: [0, 0, -1] }]]) {
        const result = section(bodies, planes);
        assert.deepEqual(result.inexact, []);
        near(area(result), full, 1e-6);
      }
      // A hair outside, nothing is kept.
      near(area(section(bodies, [{ origin: [0, 0, -gap], normal: [0, 0, 1] }])), 0);
      near(area(section(bodies, [{ origin: [0, 0, 7 + gap], normal: [0, 0, -1] }])), 0);
    }
    // Exactly on the faces, as before: a cap only where the body is on the kept side.
    near(area(section(bodies, [{ origin: [0, 0, 7], normal: [0, 0, 1] }])), full, 1e-6);
    near(area(section(bodies, [{ origin: [0, 0, 0], normal: [0, 0, 1] }])), 0);
  } finally { dispose(bodies); }
});

test('thin bodies, a cone cut through its apex and a body touching the plane are capped exactly', () => {
  const cone = revolution(makePolygon([[0, 0, 0], [5, 0, 10], [0, 0, 10]]), [0, 0, 0], [0, 0, 1]);
  const bodies = [
    { id: 'foil', shape: makeBox([0, 0, 0], [10, 20, 0.001]) },
    { id: 'cone', shape: cone },
    { id: 'rod', shape: makeCylinder(1, 30, [0, -40, 1], [1, 0, 0]) }, // lies along x, touching z = 0 along a line
  ];
  try {
    for (const planes of [
      [{ origin: [0, 0, 0.0005], normal: [0, 0, 1] }],
      [{ origin: [5, 10, 0], normal: [1, 0, 0] }],
      [{ origin: [0, 0, 0], normal: [0, 1, 0] }],
      [{ origin: [0, 1e-6, 0], normal: [0, 1, 0] }],
      [{ origin: [0, 1e-4, 0], normal: [0, 1, 0] }], // the cone's seam is a hair off the plane, beside its cap
      [{ origin: [0, -1e-4, 0], normal: [0, 1, 0] }],
      [{ origin: [0, 0, 0], normal: [Math.SQRT1_2, 0, Math.SQRT1_2] }],
      [{ origin: [0, 0, 0], normal: [0, 0, -1] }],
    ]) {
      const result = section(bodies, planes);
      assert.deepEqual(result.inexact, [], JSON.stringify(planes));
      near(area(result), referenceSection(bodies, planes), 1e-6);
    }
    near(area(section(bodies, [{ origin: [0, 0, 0], normal: [0, 1, 0] }]), 'cone'), 50, 1e-6);
  } finally { dispose(bodies); }
});

// Bodies that are not sound solids, where OCCT's common gives a cap with material missing (or none at all) and no error.
function unsound() {
  const reversed = makeBox([40, 0, 0], [50, 10, 10]);
  return [
    { id: 'overlapping', shape: makeCompound([makeBox([0, 0, 0], [10, 10, 10]), makeBox([5, 5, 0], [15, 15, 10])]) },
    { id: 'stray', shape: makeCompound([makeBox([20, 0, 0], [30, 10, 10]), makePolygon([[22, 2, -1], [28, 2, -1], [28, 2, 11], [22, 2, 11]])]) },
    { id: 'inside-out', shape: cast(reversed.wrapped.Reversed()), keep: reversed },
  ];
}

test('a body that is not a sound solid gets no partial cap: it is named, and a sound body beside it keeps its exact cap', () => {
  const bad = unsound(), bodies = [...bad, { id: 'sound', shape: makeBox([60, 0, 0], [70, 10, 10]) }];
  try {
    const result = section(bodies, [{ origin: [0, 0, 5], normal: [0, 0, 1] }]);
    assert.deepEqual(result.caps.faces.map((face) => face.body), ['sound']);
    near(area(result), 100);
    assert.deepEqual(result.inexact.map((item) => item.body), ['overlapping', 'stray', 'inside-out']);
    for (const item of result.inexact) {
      assert.equal(item.planeIndex, 0);
      assert.equal(item.sound, false, `${item.body} is reported as not a sound solid`);
      assert.match(item.reason, /missing|off the body/);
    }
    assert.ok(result.outlines.every((outline) => outline.body === 'sound'), 'no outline is drawn for a body left to the display mesh');
    // With two planes, a body whose cut fails on one gets no cap on the other either: its whole cut is filled from the display.
    // The overlapping body's cut by y = 2 crosses only one of its solids; its cut by z = 5 crosses both.
    const two = section(bodies, [{ origin: [0, 2, 0], normal: [0, -1, 0] }, { origin: [0, 0, 5], normal: [0, 0, 1] }]);
    assert.ok(two.caps.faces.every((face) => face.body === 'sound'));
    assert.deepEqual(two.inexact.filter((item) => item.body === 'overlapping').map((item) => item.planeIndex), [1]);
    near(area(two), 10 * 5 + 10 * 8, 1e-6);
  } finally { dispose(bodies); bad.forEach((body) => body.keep?.delete()); }
});

test('the check tells a whole cut from one with material missing or added', () => {
  const box = makeBox([0, 0, 0], [10, 20, 7]);
  const oc = getOC();
  const plane = { origin: [0, 0, 3.5], normal: [0, 0, 1] };
  const square = (lo, hi) => {
    const at = new oc.gp_Pnt(0, 0, 3.5), direction = new oc.gp_Dir(0, 0, 1), surface = new oc.gp_Pln(at, direction);
    const maker = new oc.BRepBuilderAPI_MakeFace(surface, lo[0], hi[0], lo[1], hi[1]);
    try { return maker.Face(); } finally { maker.delete(); surface.delete(); direction.delete(); at.delete(); }
  };
  const tool = square([-50, -50], [50, 50]);
  const { shape, edges } = commonWithSection(box.wrapped, tool);
  const whole = cast(shape), pieces = whole.faces;
  const half = cast(square([0, 0], [5, 20])), wide = cast(square([-5, -5], [15, 25]));
  try {
    assert.equal(capMismatch({ body: box, plane, pieces, curves: edges, size: 25 }), null, 'the common itself is the whole cut');
    assert.match(capMismatch({ body: box, plane, pieces: [half], curves: edges, size: 25 }), /off the body/, 'half of it ends inside the material');
    assert.match(capMismatch({ body: box, plane, pieces: [], curves: edges, size: 25 }), /missing/, 'no cap at all leaves the material uncapped');
    assert.match(capMismatch({ body: box, plane, pieces: [wide], curves: edges, size: 25 }), /off the body/, 'a cap reaching past the body');
    // A cap trimmed by a second plane is still whole: its edge on that plane is not a section curve, and is not asked to be.
    const trimmed = cast(square([0, 0], [6, 20]));
    try {
      assert.equal(capMismatch({ body: box, plane, pieces: [trimmed], curves: edges, others: [{ origin: [6, 0, 0], normal: [1, 0, 0] }], size: 25 }), null);
      assert.match(capMismatch({ body: box, plane, pieces: [trimmed], curves: edges, others: [{ origin: [8, 0, 0], normal: [1, 0, 0] }], size: 25 }), /off the body|missing/);
    } finally { trimmed.delete(); }
  } finally { pieces.forEach((piece) => piece.delete()); whole.delete(); half.delete(); wide.delete(); edges.forEach((edge) => edge.delete()); tool.delete(); box.delete(); }
});
