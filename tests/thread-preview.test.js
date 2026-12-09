import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {makeCylinder, makePln, getOC, cast, measureVolume} from 'replicad';
import {initializeKernel} from '../src/kernel.js';
import {threadBodies, threadCylinder} from '../src/thread-kernel.js';
import {threadDimensions, axialThreadRadius} from '../src/thread-profile.js';
import {compatibleThread, defaultThread} from '../src/thread.js';
import {planeFromNormal} from '../src/frames.js';
import {externalThreadSurface, interpolatedRadius, previewResolution, provisionalThreadMesh, simpleExternalCylinder, threadFrame, threadPlacement} from '../src/thread-preview.js';

const shapes = [];
before(async () => { await initializeKernel(); });
after(() => { for (const shape of shapes) { try { shape.delete(); } catch { /* already freed */ } } });

const unit = v => { const n = Math.hypot(...v); return v.map(x => x / n); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const near = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, (label ? label + ': ' : '') + a + ' vs ' + b);

function rodrigues(axis) {
  const [a, b, c] = unit(axis);
  if (Math.abs(c + 1) < 1e-9) return { right: [1, 0, 0], up: [0, -1, 0], axis: [a, b, c] };
  const theta = Math.acos(Math.max(-1, Math.min(1, c)));
  const s = Math.hypot(a, b);
  if (s < 1e-12) return { right: [1, 0, 0], up: [0, 1, 0], axis: [a, b, c] };
  const k = [-b / s, a / s, 0];
  const rot = v => {
    const ct = Math.cos(theta), st = Math.sin(theta), kd = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    const cx = k[1] * v[2] - k[2] * v[1], cy = k[2] * v[0] - k[0] * v[2], cz = k[0] * v[1] - k[1] * v[0];
    return [v[0] * ct + cx * st + k[0] * kd * (1 - ct), v[1] * ct + cy * st + k[1] * kd * (1 - ct), v[2] * ct + cz * st + k[2] * kd * (1 - ct)];
  };
  return { right: rot([1, 0, 0]), up: rot([0, 1, 0]), axis: [a, b, c] };
}

function synthetic({ origin = [0, 0, 0], axis = [0, 0, 1], radius = 5, length = 12, body = 'cyl', volume, internal = false, extraFace = null, cosmetic = false } = {}) {
  const n = unit(axis);
  const expected = volume ?? Math.PI * radius * radius * length;
  const end = origin.map((value, i) => value + n[i] * length);
  const mid = origin.map((value, i) => value + n[i] * length / 2);
  const cap = (center, normal, index) => ({ body, surface: 'PLANE', plane: planeFromNormal(normal, center), center, cylinder: null, start: index, count: 1, index });
  const faces = [
    { body, surface: 'CYLINDRE', cylinder: { origin: [...origin], axis: n, radius, length, internal }, center: mid, plane: null, start: 0, count: 1, index: 0 },
    cap(origin, n.map(value => -value), 1),
    cap(end, n, 2),
  ];
  if (extraFace) faces.push(extraFace);
  return {
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    triangles: new Uint32Array(Math.max(9, faces.length * 3)),
    faces, edges: [], selectionEdges: [],
    bodies: [{ id: body, volume: expected }],
    volume: expected,
    cosmeticThreads: cosmetic ? [{ body, id: 'old', segments: [0, 0, 0, 1, 0, 0] }] : [],
  };
}

function featureFor(mesh, extra = {}) {
  const wall = mesh.faces.find(face => face.cylinder && !face.cylinder.internal);
  const base = defaultThread(wall.cylinder);
  return { ...base, id: 't', modeled: true, fullLength: true, reversed: false, direction: 'right', faces: [{ body: wall.body, center: [...wall.center] }], ...extra };
}

function localOf(mesh, index) {
  const grid = mesh.grid;
  const o = index * 3;
  const w = [mesh.vertices[o] - grid.origin[0], mesh.vertices[o + 1] - grid.origin[1], mesh.vertices[o + 2] - grid.origin[2]];
  const z = dot(w, grid.axis);
  const x = dot(w, grid.right);
  const y = dot(w, grid.up);
  return { z, x, y, r: Math.hypot(x, y), theta: Math.atan2(y, x) };
}

test('thread frame matches the kernel minimal rotation, including -Z', () => {
  for (const axis of [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, 1, 0], [0, -1, 0], unit([1, 2, 2]), unit([-0.2, 0.5, -0.8])]) {
    const got = threadFrame(unit(axis));
    const expect = rodrigues(axis);
    for (let i = 0; i < 3; i++) {
      near(got.right[i], expect.right[i], 1e-9, 'right');
      near(got.up[i], expect.up[i], 1e-9, 'up');
    }
    near(dot(got.right, got.up), 0, 1e-9);
    const axisOut = [
      got.right[1] * got.up[2] - got.right[2] * got.up[1],
      got.right[2] * got.up[0] - got.right[0] * got.up[2],
      got.right[0] * got.up[1] - got.right[1] * got.up[0],
    ];
    for (let i = 0; i < 3; i++) near(axisOut[i], expect.axis[i], 1e-9, 'axis');
  }
});

test('simple external cylinder detection rejects partial, internal, cosmetic and non-cylindrical blanks', () => {
  const mesh = synthetic();
  assert.ok(simpleExternalCylinder(mesh, 'cyl'));
  assert.equal(simpleExternalCylinder(mesh, 'missing'), null);
  assert.equal(simpleExternalCylinder(synthetic({ internal: true }), 'cyl'), null);
  assert.equal(simpleExternalCylinder(synthetic({ volume: 10 }), 'cyl'), null);
  assert.equal(simpleExternalCylinder(synthetic({ cosmetic: true }), 'cyl'), null);
  const extra = { body: 'cyl', surface: 'PLANE', plane: { axis: 'x', sign: 1, offset: 0 }, center: [1, 0, 0], start: 3, count: 1, index: 3 };
  assert.equal(simpleExternalCylinder(synthetic({ extraFace: extra }), 'cyl'), null);
  const shifted = synthetic();
  shifted.faces[2].center = [0, 0, 3];
  assert.equal(simpleExternalCylinder(shifted, 'cyl'), null);
  const feature = featureFor(mesh);
  assert.equal(provisionalThreadMesh(mesh, { ...feature, modeled: false }), null);
  assert.equal(provisionalThreadMesh(mesh, { ...feature, fullLength: false, offset: 1, length: 4 }), null);
  assert.equal(provisionalThreadMesh(mesh, { ...feature, faces: [feature.faces[0], { body: 'cyl', center: [0, 0, 1] }] }), null);
  assert.equal(provisionalThreadMesh(synthetic({ internal: true }), feature), null);
});

test('preview vertices sit on the exact profile, caps close, normals point outward, and other bodies stay put', () => {
  const cyl = synthetic({ origin: [2, -4, 5], axis: unit([1, 2, 2]), radius: 6, length: 8, body: 'cyl' });
  const boxVerts = new Float32Array([9, 8, 7, 9, 8, 9, 11, 8, 7]);
  const box = {
    vertices: boxVerts,
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    triangles: new Uint32Array([0, 1, 2]),
    faces: [{ body: 'box', surface: 'PLANE', plane: { axis: 'z', sign: 1, offset: 7 }, center: [9, 8, 7], meshGroup: 'paint', start: 0, count: 1, index: 0 }],
    bodies: [{ id: 'box', volume: 4, name: 'keep' }],
    edges: [{ body: 'box', points: [9, 8, 7, 11, 8, 7] }, { body: 'cyl', points: [0, 0, 0, 1, 0, 0] }],
    selectionEdges: [{ body: 'box', points: [9, 8, 7, 11, 8, 7] }, { body: 'cyl', points: [0, 0, 0, 1, 0, 0] }],
    volume: 4,
    cosmeticThreads: [{ body: 'box', id: 'line', segments: [1, 2, 3, 4, 5, 6] }],
  };
  // Concatenate the untouched box in front of the cylinder the way the kernel packs bodies.
  const vertices = new Float32Array(box.vertices.length + cyl.vertices.length);
  vertices.set(box.vertices, 0); vertices.set(cyl.vertices, box.vertices.length);
  const normals = new Float32Array(vertices.length);
  normals.set(box.normals, 0); normals.set(cyl.normals, box.normals.length);
  const triangles = new Uint32Array(box.triangles.length + cyl.triangles.length);
  triangles.set(box.triangles, 0);
  for (let i = 0; i < cyl.triangles.length; i++) triangles[box.triangles.length + i] = cyl.triangles[i] + box.vertices.length / 3;
  const faces = [
    box.faces[0],
    ...cyl.faces.map(face => ({ ...face, start: face.start + box.triangles.length / 3 })),
  ];
  const mesh = {
    vertices, normals, triangles, faces,
    edges: [...box.edges, ...cyl.edges],
    selectionEdges: [...box.selectionEdges, ...cyl.selectionEdges],
    bodies: [...box.bodies, ...cyl.bodies],
    volume: box.volume + cyl.volume,
    cosmeticThreads: box.cosmeticThreads,
  };
  const feature = featureFor(mesh, { direction: 'left', reversed: true });
  const params = compatibleThread(mesh.faces.find(face => face.body === 'cyl').cylinder, feature);
  const placement = threadPlacement(mesh.faces.find(face => face.body === 'cyl').cylinder, feature, params);
  assert.ok(feature.reversed);
  const far = mesh.faces.find(face => face.body === 'cyl').cylinder;
  for (let i = 0; i < 3; i++) near(placement.origin[i], far.origin[i] + far.axis[i] * far.length, 1e-9, 'reversed origin');
  for (let i = 0; i < 3; i++) near(placement.axis[i], -far.axis[i], 1e-9, 'reversed axis');
  const preview = provisionalThreadMesh(mesh, feature);
  // CPU budget: the first build is a warm-up; the fastest of five more uncached builds (a shallow copy of the mesh is a new cache
  // key) must stay under 100 ms. A loaded machine only adds time, so one slow sample says nothing about the code.
  const cpuMs = Math.min(...Array.from({ length: 5 }, () => { const copy = { ...mesh }, started = performance.now(); provisionalThreadMesh(copy, feature); return performance.now() - started; }));
  assert.ok(preview?.interactive && preview.provisional);
  assert.equal(provisionalThreadMesh(mesh, feature), preview, 'identical inputs reuse the preview mesh');
  assert.notEqual(preview.vertices, mesh.vertices);
  assert.deepEqual([...mesh.vertices], [...vertices], 'frozen input vertices are not rewritten');
  const boxFace = preview.faces.find(face => face.body === 'box');
  assert.equal(boxFace.meshGroup, 'paint');
  assert.deepEqual([...preview.vertices.subarray(0, 9)], [...boxVerts]);
  assert.deepEqual(preview.bodies.map(body => body.id), ['box', 'cyl']);
  assert.equal(preview.bodies[1].volume, cyl.volume, 'preview does not publish a replacement solid volume');
  assert.equal(preview.edges.length, 1);
  assert.equal(preview.edges[0].body, 'box');
  assert.equal(preview.cosmeticThreads.length, 1);
  assert.equal(preview.faces.filter(face => face.provisional).length, 1);
  assert.equal(preview.faces.find(face => face.body === 'cyl').cylinder, null, 'provisional faces are not pick topology');
  const d = preview.grid.dimensions;
  const side = preview.grid.axial + 1;
  let worst = 0;
  for (let i = 0; i < side; i++) {
    for (let j = 0; j < preview.grid.angular; j++) {
      const index = preview.sideBase + i * preview.grid.angular + j;
      const local = localOf(preview, index);
      const theta = j * 2 * Math.PI / preview.grid.angular;
      const z = preview.grid.length * (i / preview.grid.axial);
      near(local.z, z, 2e-4, 'z');
      const expectR = axialThreadRadius(d, z, theta, 'left');
      worst = Math.max(worst, Math.abs(local.r - expectR));
      near(local.r, expectR, 2e-4, 'profile radius');
      near(Math.atan2(Math.sin(local.theta - theta), Math.cos(local.theta - theta)), 0, 2e-4, 'theta');
    }
  }
  assert.ok(preview.radiusSpan > 0.4, 'ridge depth ' + preview.radiusSpan);
  // Caps are geometrically welded to the side rings: every edge of the provisional
  // surface belongs to two triangles. The untouched box is a single open triangle.
  const face = preview.faces.find(item => item.provisional);
  const triBegin = face.start * 3;
  const triEnd = (face.start + face.count) * 3;
  const keyOf = new Map();
  const weld = index => {
    const x = preview.vertices[index * 3], y = preview.vertices[index * 3 + 1], z = preview.vertices[index * 3 + 2];
    const key = x.toFixed(5) + ',' + y.toFixed(5) + ',' + z.toFixed(5);
    if (!keyOf.has(key)) keyOf.set(key, keyOf.size);
    return keyOf.get(key);
  };
  const uses = new Map();
  const bump = (a, b) => { const k = a < b ? a + ' ' + b : b + ' ' + a; uses.set(k, (uses.get(k) ?? 0) + 1); };
  for (let t = triBegin; t < triEnd; t += 3) {
    const a = weld(preview.triangles[t]), b = weld(preview.triangles[t + 1]), c = weld(preview.triangles[t + 2]);
    bump(a, b); bump(b, c); bump(c, a);
  }
  const boundary = [...uses.values()].filter(count => count !== 2).length;
  assert.equal(boundary, 0, 'closed capped surface');
  const v = preview.vertices, nrm = preview.normals, tri = preview.triangles;
  let inward = 0, checked = 0;
  for (let t = triBegin; t < triEnd; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    const ab = [v[b * 3] - v[a * 3], v[b * 3 + 1] - v[a * 3 + 1], v[b * 3 + 2] - v[a * 3 + 2]];
    const ac = [v[c * 3] - v[a * 3], v[c * 3 + 1] - v[a * 3 + 1], v[c * 3 + 2] - v[a * 3 + 2]];
    const gn = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const mag = Math.hypot(...gn);
    if (!(mag > 1e-8)) continue;
    const vn = [nrm[a * 3], nrm[a * 3 + 1], nrm[a * 3 + 2]];
    if (gn[0] * vn[0] + gn[1] * vn[1] + gn[2] * vn[2] <= 0) inward++;
    checked++;
  }
  assert.equal(inward, 0, 'triangle winding follows outward normals (' + checked + ')');
  assert.ok(face.count > 100);
  const probe = localOf(preview, preview.probeIndex);
  const eps = 1e-4;
  const baseR = axialThreadRadius(d, probe.z, probe.theta, 'left');
  const drdz = (axialThreadRadius(d, probe.z + eps, probe.theta, 'left') - baseR) / eps;
  const drdt = (axialThreadRadius(d, probe.z, probe.theta + eps, 'left') - baseR) / eps;
  const ct = Math.cos(probe.theta), st = Math.sin(probe.theta);
  const lx = baseR * ct + drdt * st, ly = baseR * st - drdt * ct, lz = -baseR * drdz;
  const expectN = [
    preview.grid.right[0] * lx + preview.grid.up[0] * ly + preview.grid.axis[0] * lz,
    preview.grid.right[1] * lx + preview.grid.up[1] * ly + preview.grid.axis[1] * lz,
    preview.grid.right[2] * lx + preview.grid.up[2] * ly + preview.grid.axis[2] * lz,
  ];
  const en = Math.hypot(...expectN);
  const pn = [nrm[preview.probeIndex * 3], nrm[preview.probeIndex * 3 + 1], nrm[preview.probeIndex * 3 + 2]];
  near(dot(pn, expectN) / en, 1, 0.02, 'analytical normal');
  assert.ok(cpuMs < 100, 'cpu generation (best of 5 uncached builds) ' + cpuMs + ' ms');
  assert.ok(worst < 2e-4);
  console.log('PREVIEW_CPU ' + JSON.stringify({ cpuMs, vertices: preview.vertices.length / 3, triangles: preview.triangles.length / 3, angular: preview.grid.angular, axial: preview.grid.axial, radiusSpan: preview.radiusSpan, worstMm: worst }));
  // The long M12 shaft the user is waiting on must stay bounded and cheap.
  const dims = threadDimensions({ diameter: 12, pitch: 1.75, standard: 'ISO Metric profile' }, false);
  assert.throws(()=>previewResolution(dims, 100000), /budget/);
  assert.throws(()=>previewResolution(dims, 100000), /budget/);
  const resolution = previewResolution(dims, 25);
  assert.ok(resolution.angular <= 160 && resolution.axial < 4000, JSON.stringify(resolution));
  const placed = threadPlacement({ origin: [0, 0, 0], axis: [0, 0, 1], radius: 6, length: 25 }, { reversed: false }, { offset: 0, length: 25 });
  const t0 = performance.now();
  const heavy = externalThreadSurface(placed, dims, 'right');
  const heavyMs = performance.now() - t0;
  assert.ok(heavy.vertices.length / 3 < 120000, 'vertices ' + heavy.vertices.length / 3);
  assert.ok(heavyMs < 100, 'M12 25 mm cpu ' + heavyMs);
  let chord = 0;
  for (let i = 0; i < heavy.axial; i++) {
    for (let j = 0; j < heavy.angular; j++) {
      const z = 25 * ((i + 0.5) / heavy.axial);
      const theta = (j + 0.5) * 2 * Math.PI / heavy.angular;
      const got = interpolatedRadius({ ...heavy, length: 25 }, z, theta);
      chord = Math.max(chord, Math.abs(got - axialThreadRadius(dims, z, theta, 'right')));
    }
  }
  assert.ok(chord <= dims.pitch / 64 * 1.25, 'chord ' + chord + ' vs ' + dims.pitch / 64);
  console.log('PREVIEW_M12 ' + JSON.stringify({ heavyMs, vertices: heavy.vertices.length / 3, triangles: heavy.triangles.length / 3, angular: heavy.angular, axial: heavy.axial, chordMm: chord, toleranceMm: dims.pitch / 64 }));
});

function blankMesh(direction, origin = [0, 0, 0], radius = 3, length = 4) {
  const shape = makeCylinder(radius, length, origin, direction);
  const faces = shape.faces;
  try {
    const wall = faces.find(face => face.geomType === 'CYLINDRE');
    assert.ok(wall);
    const cylinder = threadCylinder(wall);
    const center = wall.center.toTuple();
    const caps = [];
    for (const face of faces) {
      if (face.geomType !== 'PLANE') continue;
      const point = face.pointOnSurface(0.5, 0.5);
      let normal;
      try { const raw = face.normalAt(point); normal = raw.toTuple(); raw.delete(); }
      finally { point.delete(); }
      const capCenter = face.center.toTuple();
      caps.push({ body: 'b', surface: 'PLANE', plane: planeFromNormal(normal, capCenter), center: capCenter, cylinder: null, start: caps.length + 1, count: 1, index: caps.length + 1 });
    }
    assert.equal(caps.length, 2);
    const volume = measureVolume(shape);
    const mesh = {
      vertices: new Float32Array(9), normals: new Float32Array(9), triangles: new Uint32Array(9),
      faces: [{ body: 'b', surface: 'CYLINDRE', cylinder, center, plane: null, start: 0, count: 1, index: 0 }, ...caps],
      bodies: [{ id: 'b', volume }], edges: [], selectionEdges: [], volume, cosmeticThreads: [],
    };
    return { shape, mesh, cylinder, center, volume };
  } finally { faces.forEach(face => face.delete()); }
}

function sectionPoints(shape, grid, angle) {
  const oc = getOC();
  const normal = [0, 1, 2].map(i => -Math.sin(angle) * grid.right[i] + Math.cos(angle) * grid.up[i]);
  const plane = makePln(grid.origin, normal);
  const operation = new oc.BRepAlgoAPI_Section(shape.wrapped, plane, true);
  const section = cast(operation.Shape());
  const edges = section.edges;
  section.delete(); operation.delete(); plane.delete();
  const points = [];
  try {
    for (const edge of edges) {
      for (const t of [0.08, 0.24, 0.4, 0.56, 0.72, 0.9]) {
        const point = edge.pointAt(t);
        try { points.push(point.toTuple()); } finally { point.delete(); }
      }
    }
  } finally { edges.forEach(edge => edge.delete()); }
  return points;
}

test('preview matches native BREP sections for handedness, reversal and arbitrary axes', { timeout: 180000 }, () => {
  const cases = [
    { direction: [0, 0, 1], hand: 'right', reversed: false, origin: [0, 0, 0] },
    { direction: [0, 0, 1], hand: 'left', reversed: false, origin: [0, 0, 0] },
    { direction: [0, 0, 1], hand: 'right', reversed: true, origin: [0, 0, 0] },
    { direction: [0, 0, -1], hand: 'right', reversed: false, origin: [0, 0, 4] },
    { direction: [1, 0, 0], hand: 'right', reversed: false, origin: [1, 2, 3] },
    { direction: unit([1, 2, 2]), hand: 'left', reversed: true, origin: [-2, 4, 1] },
  ];
  const rows = [];
  for (const item of cases) {
    const blank = blankMesh(item.direction, item.origin);
    shapes.push(blank.shape);
    const found = simpleExternalCylinder(blank.mesh, 'b');
    assert.ok(found, 'native blank is a simple external cylinder ' + item.direction);
    near(blank.volume, Math.PI * 9 * 4, 1e-4, 'native volume');
    const feature = { ...defaultThread(blank.cylinder), id: 't', modeled: true, fullLength: true, reversed: item.reversed, direction: item.hand, faces: [{ body: 'b', center: blank.center }] };
    assert.equal(feature.designation, 'M6 × 1');
    const preview = provisionalThreadMesh(blank.mesh, feature);
    assert.ok(preview, 'preview for ' + JSON.stringify(item));
    const threaded = threadBodies(feature, [{ id: 'b', shape: blank.shape }])[0];
    shapes.push(threaded.shape);
    const d = preview.grid.dimensions;
    let count = 0, profileGap = 0, meshGap = 0;
    for (const angle of [0.37, 1.1]) {
      for (const point of sectionPoints(threaded.shape, preview.grid, angle)) {
        const w = [point[0] - preview.grid.origin[0], point[1] - preview.grid.origin[1], point[2] - preview.grid.origin[2]];
        const z = dot(w, preview.grid.axis);
        const x = dot(w, preview.grid.right);
        const y = dot(w, preview.grid.up);
        const r = Math.hypot(x, y);
        if (z <= 0.08 || z >= preview.grid.length - 0.08 || r < d.minor / 2 - 0.05 || r > d.major / 2 + 0.05) continue;
        const theta = Math.atan2(y, x);
        const expectR = axialThreadRadius(d, z, theta, item.hand);
        profileGap = Math.max(profileGap, Math.abs(r - expectR));
        const interp = interpolatedRadius(preview.grid, z, theta);
        meshGap = Math.max(meshGap, Math.abs(r - interp));
        count++;
      }
    }
    assert.ok(count > 25, 'section samples ' + count + ' for ' + JSON.stringify(item));
    assert.ok(profileGap < 0.002, 'BREP vs profile ' + profileGap + ' ' + JSON.stringify(item));
    assert.ok(meshGap < d.pitch / 64 + 0.004, 'BREP vs preview mesh ' + meshGap + ' ' + JSON.stringify(item));
    rows.push({ ...item, direction: item.direction, count, profileGap, meshGap, buildMs: preview.previewBuildMs });
  }
  console.log('PREVIEW_BREP ' + JSON.stringify(rows));
});
