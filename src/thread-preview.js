// Display-only physical thread surface for one simple full-length external cylinder.
// Positions use the same axial profile as the exact kernel (axialThreadRadius) and the
// same minimal Z-to-axis rotation as thread-kernel place(). Nothing here is accepted
// geometry: callers must not write it into history, export, or the frozen pick mesh.
import { axialThreadRadius } from './thread-profile.js';
import { compatibleThread } from './thread.js';
import { frameOf } from './frames.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const hypot = Math.hypot;

function unitAxis(axis) {
  const length = hypot(axis[0], axis[1], axis[2]);
  if (!(length > 0)) return null;
  if (Math.abs(length - 1) < 1e-8) return [axis[0], axis[1], axis[2]];
  return [axis[0] / length, axis[1] / length, axis[2] / length];
}

// Minimal rotation taking local +Z to `axis`, matching replicad/OCCT right-hand
// rotation about Z×axis (180° about +X when the axis is -Z).
export function threadFrame(axis) {
  const [a, b, c] = axis;
  if (Math.abs(c + 1) < 1e-9) return { right: [1, 0, 0], up: [0, -1, 0] };
  const den = 1 + c;
  return {
    right: [1 - a * a / den, -a * b / den, -a],
    up: [-a * b / den, 1 - b * b / den, -b],
  };
}

// Local frame of the swept tool after place(): reversed full-length threads start
// at the far cap and run back along the negated axis, same as thread-kernel.
export function threadPlacement(cylinder, feature, params) {
  const axis = unitAxis(cylinder.axis);
  if (!axis) return null;
  const shift = feature.reversed ? cylinder.length - params.offset : params.offset;
  const origin = [
    cylinder.origin[0] + axis[0] * shift,
    cylinder.origin[1] + axis[1] * shift,
    cylinder.origin[2] + axis[2] * shift,
  ];
  const placed = feature.reversed ? [-axis[0], -axis[1], -axis[2]] : axis;
  const { right, up } = threadFrame(placed);
  return { origin, axis: placed, right, up, length: params.length };
}

// External profile radius plus analytical derivatives. Radius is checked against
// axialThreadRadius by tests; derivatives feed the outward normal.
function externalProfile(d, z, theta, hand) {
  const sign = hand === 'left' ? -1 : 1;
  const pitch = d.pitch;
  let q = z - sign * pitch * theta / (2 * Math.PI);
  q -= Math.floor(q / pitch + 0.5) * pitch;
  const a = Math.abs(q);
  const root = d.rootRadius;
  const zT = root * Math.sqrt(3) / 2;
  const rp = d.pitchDiameter / 2;
  const major = d.major / 2;
  let drda;
  if (a < zT) {
    const s = Math.sqrt(Math.max(0, root * root - a * a));
    drda = s > 1e-12 ? a / s : 0;
  } else {
    const flank = rp + (a - pitch / 4) * Math.sqrt(3);
    drda = flank >= major ? 0 : Math.sqrt(3);
  }
  const dadq = q > 0 ? 1 : q < 0 ? -1 : 0;
  const slope = drda * dadq;
  // Position uses the shared profile function so the preview cannot drift from the exact thread.
  return { r: axialThreadRadius(d, z, theta, hand), drdz: slope, drdtheta: slope * (-sign * pitch / (2 * Math.PI)) };
}

// 96 angles and 48 axial samples per turn, increased only until the chord error
// is about pitch/64, then clamped so a long thread cannot allocate without bound.
export function previewResolution(dimensions, length) {
  const pitch = dimensions.pitch;
  const tol = pitch / 64;
  const majorR = dimensions.major / 2;
  const rootR = Math.max(dimensions.rootRadius, tol);
  let angular = 96;
  while (majorR * (2 * Math.PI / angular) ** 2 / 8 > tol && angular < 160) angular += 16;
  let perTurn = 48;
  while ((pitch / perTurn) ** 2 / (8 * rootR) > tol && perTurn < 96) perTurn += 8;
  const turns = Math.max(length / pitch, 1e-9);
  let axial = Math.max(2, Math.ceil(turns * perTurn));
  const cap = 80000;
  if (axial * angular > cap) throw new Error('Interactive thread exceeds the preview sample budget.');

  return { angular, axial, tol };
}

function write3(out, index, x, y, z) {
  const o = index * 3;
  out[o] = x;
  out[o + 1] = y;
  out[o + 2] = z;
}

export function externalThreadSurface(placement, dimensions, hand) {
  const { origin, axis, right, up, length } = placement;
  const { angular, axial } = previewResolution(dimensions, length);
  const rings = axial + 1;
  const sideCount = rings * angular;
  const cap0 = sideCount;
  const cap1 = sideCount + angular;
  const center0 = sideCount + angular * 2;
  const center1 = center0 + 1;
  const vCount = center1 + 1;
  const vertices = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const radii = new Float32Array(sideCount);
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const ax = axis[0], ay = axis[1], az = axis[2];
  const rx = right[0], ry = right[1], rz = right[2];
  const ux = up[0], uy = up[1], uz = up[2];
  let minR = Infinity, maxR = 0;
  const bmin = [Infinity, Infinity, Infinity];
  const bmax = [-Infinity, -Infinity, -Infinity];
  const consider = (x, y, z) => {
    if (x < bmin[0]) bmin[0] = x; if (x > bmax[0]) bmax[0] = x;
    if (y < bmin[1]) bmin[1] = y; if (y > bmax[1]) bmax[1] = y;
    if (z < bmin[2]) bmin[2] = z; if (z > bmax[2]) bmax[2] = z;
  };
  for (let i = 0; i <= axial; i++) {
    const z = length * (i / axial);
    for (let j = 0; j < angular; j++) {
      const theta = j * 2 * Math.PI / angular;
      const { r, drdz, drdtheta } = externalProfile(dimensions, z, theta, hand);
      const ct = Math.cos(theta), st = Math.sin(theta);
      const erx = rx * ct + ux * st, ery = ry * ct + uy * st, erz = rz * ct + uz * st;
      const x = ox + ax * z + erx * r;
      const y = oy + ay * z + ery * r;
      const zc = oz + az * z + erz * r;
      const index = i * angular + j;
      write3(vertices, index, x, y, zc);
      radii[index] = r;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      consider(x, y, zc);
      // n = dp/dθ × dp/dz in the local frame, then the same basis. Outward for an external solid.
      const nx = r * ct + drdtheta * st;
      const ny = r * st - drdtheta * ct;
      const nz = -r * drdz;
      let wx = rx * nx + ux * ny + ax * nz;
      let wy = ry * nx + uy * ny + ay * nz;
      let wz = rz * nx + uz * ny + az * nz;
      let mag = hypot(wx, wy, wz);
      if (!(mag > 1e-12)) { wx = erx; wy = ery; wz = erz; mag = hypot(wx, wy, wz) || 1; }
      write3(normals, index, wx / mag, wy / mag, wz / mag);
      if (i === 0) {
        write3(vertices, cap0 + j, x, y, zc);
        write3(normals, cap0 + j, -ax, -ay, -az);
      } else if (i === axial) {
        write3(vertices, cap1 + j, x, y, zc);
        write3(normals, cap1 + j, ax, ay, az);
      }
    }
  }
  write3(vertices, center0, ox, oy, oz);
  write3(normals, center0, -ax, -ay, -az);
  const ex = ox + ax * length, ey = oy + ay * length, ez = oz + az * length;
  write3(vertices, center1, ex, ey, ez);
  write3(normals, center1, ax, ay, az);
  consider(ox, oy, oz);
  consider(ex, ey, ez);
  const triCount = axial * angular * 2 + angular * 2;
  const triangles = new Uint32Array(triCount * 3);
  let t = 0;
  for (let i = 0; i < axial; i++) {
    for (let j = 0; j < angular; j++) {
      const j1 = j + 1 === angular ? 0 : j + 1;
      const a = i * angular + j;
      const b = i * angular + j1;
      const c = (i + 1) * angular + j;
      const d = (i + 1) * angular + j1;
      triangles[t++] = a; triangles[t++] = b; triangles[t++] = c;
      triangles[t++] = b; triangles[t++] = d; triangles[t++] = c;
    }
  }
  for (let j = 0; j < angular; j++) {
    const j1 = j + 1 === angular ? 0 : j + 1;
    triangles[t++] = center0; triangles[t++] = cap0 + j1; triangles[t++] = cap0 + j;
    triangles[t++] = center1; triangles[t++] = cap1 + j; triangles[t++] = cap1 + j1;
  }
  return {
    vertices, normals, triangles, radii, angular, axial, length,
    radiusSpan: maxR - minR, bounds: { min: bmin, max: bmax },
    probeIndex: Math.floor(axial / 2) * angular + Math.floor(angular / 4),
  };
}

function capFrame(face) {
  try {
    const frame = frameOf(face.plane);
    return { normal: frame.normal, center: face.center };
  } catch { return null; }
}

// A frozen input body is a plain capped cylinder only when it is one full external
// cylindrical wall, two end planes, and the solid volume of that cylinder. Cosmetic
// or existing thread marks mean the blank is no longer provably the original solid.
export function simpleExternalCylinder(mesh, bodyId) {
  if (!mesh || typeof bodyId !== 'string' || !bodyId) return null;
  if (mesh.cosmeticThreads?.some(thread => thread.body === bodyId)) return null;
  const faces = [];
  for (const face of mesh.faces ?? []) if (face.body === bodyId) faces.push(face);
  if (faces.length !== 3) return null;
  let wall = null;
  const caps = [];
  for (const face of faces) {
    if (face.surface === 'CYLINDRE' && face.cylinder && face.cylinder.internal === false) {
      if (wall) return null;
      wall = face;
    } else if (face.surface === 'PLANE' && face.plane) caps.push(face);
    else return null;
  }
  if (!wall || caps.length !== 2) return null;
  const cylinder = wall.cylinder;
  const axis = unitAxis(cylinder.axis);
  if (!axis || !(cylinder.radius > 0) || !(cylinder.length > 0) || !cylinder.origin || cylinder.origin.length !== 3) return null;
  if (!cylinder.origin.every(Number.isFinite) || !axis.every(Number.isFinite)) return null;
  const body = mesh.bodies?.find(item => item.id === bodyId);
  const expected = Math.PI * cylinder.radius * cylinder.radius * cylinder.length;
  if (!body || !Number.isFinite(body.volume) || Math.abs(body.volume - expected) > Math.max(1e-3, 1e-6 * expected)) return null;
  const used = [false, false];
  for (const cap of caps) {
    const framed = capFrame(cap);
    if (!framed?.center || framed.center.length !== 3) return null;
    if (Math.abs(dot(framed.normal, axis)) < 1 - 1e-5) return null;
    const wx = framed.center[0] - cylinder.origin[0];
    const wy = framed.center[1] - cylinder.origin[1];
    const wz = framed.center[2] - cylinder.origin[2];
    const axial = wx * axis[0] + wy * axis[1] + wz * axis[2];
    const rx = wx - axis[0] * axial, ry = wy - axis[1] * axial, rz = wz - axis[2] * axial;
    if (hypot(rx, ry, rz) > Math.max(1e-3, 1e-4 * cylinder.radius)) return null;
    let matched = false;
    for (let end = 0; end < 2; end++) {
      if (used[end]) continue;
      const at = end === 0 ? 0 : cylinder.length;
      if (Math.abs(axial - at) <= Math.max(1e-3, 1e-5 * cylinder.length)) { used[end] = true; matched = true; break; }
    }
    if (!matched) return null;
  }
  if (!used[0] || !used[1]) return null;
  return { bodyId, face: wall, cylinder: { ...cylinder, axis, origin: [cylinder.origin[0], cylinder.origin[1], cylinder.origin[2]] } };
}

function samePoint(a, b) {
  if (!a || !b || a.length !== 3 || b.length !== 3) return false;
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz < 1e-8;
}

function bodyRanges(mesh) {
  const order = [];
  const byId = new Map();
  for (const body of mesh.bodies ?? []) {
    const entry = { body, faces: [], min: Infinity, max: -1, tris: 0 };
    byId.set(body.id, entry);
    order.push(entry);
  }
  for (const face of mesh.faces ?? []) {
    const entry = byId.get(face.body);
    if (!entry) continue;
    entry.faces.push(face);
    entry.tris += face.count;
  }
  const tris = mesh.triangles;
  for (const entry of order) {
    for (const face of entry.faces) {
      for (let i = face.start * 3, end = (face.start + face.count) * 3; i < end; i++) {
        const index = tris[i];
        if (index < entry.min) entry.min = index;
        if (index > entry.max) entry.max = index;
      }
    }
  }
  return order;
}

function assemble(mesh, bodyId, surface) {
  const order = bodyRanges(mesh);
  let vCount = 0;
  let tCount = 0;
  for (const entry of order) {
    if (entry.body.id === bodyId) { vCount += surface.vertices.length / 3; tCount += surface.triangles.length / 3; }
    else if (entry.max >= entry.min) { vCount += entry.max - entry.min + 1; tCount += entry.tris; }
  }
  const vertices = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const triangles = new Uint32Array(tCount * 3);
  const faces = [];
  let vBase = 0;
  let tBase = 0;
  let probeIndex = 0;
  for (const entry of order) {
    if (entry.body.id === bodyId) {
      vertices.set(surface.vertices, vBase * 3);
      normals.set(surface.normals, vBase * 3);
      for (let i = 0; i < surface.triangles.length; i++) triangles[tBase * 3 + i] = surface.triangles[i] + vBase;
      const old = entry.faces[0] ?? {};
      faces.push({
        body: bodyId, start: tBase, count: surface.triangles.length / 3, index: null,
        surface: null, cylinder: null, plane: null, normal: null, center: null,
        bounds: surface.bounds, provisional: true,
        ...(old.kind ? { kind: old.kind } : {}),
        ...(old.moved ? { moved: true } : {}),
      });
      probeIndex = vBase + surface.probeIndex;
      surface.sideBase = vBase;
      tBase += surface.triangles.length / 3;
      vBase += surface.vertices.length / 3;
      continue;
    }
    if (!(entry.max >= entry.min)) continue;
    const span = entry.max - entry.min + 1;
    vertices.set(mesh.vertices.subarray(entry.min * 3, (entry.max + 1) * 3), vBase * 3);
    normals.set(mesh.normals.subarray(entry.min * 3, (entry.max + 1) * 3), vBase * 3);
    const src = mesh.triangles;
    let cursor = tBase * 3;
    for (const face of entry.faces) {
      const count = face.count;
      for (let i = face.start * 3, end = (face.start + count) * 3; i < end; i++) triangles[cursor++] = src[i] - entry.min + vBase;
      faces.push({ ...face, start: tBase });
      tBase += count;
    }
    vBase += span;
  }
  const keep = edge => edge.body !== bodyId;
  return {
    vertices, normals, triangles, faces,
    edges: (mesh.edges ?? []).filter(keep),
    selectionEdges: (mesh.selectionEdges ?? mesh.edges ?? []).filter(keep),
    bodies: (mesh.bodies ?? []).map(body => ({ ...body })),
    volume: mesh.volume,
    cosmeticThreads: (mesh.cosmeticThreads ?? []).filter(thread => thread.body !== bodyId),
    ...(mesh.roundFrames ? { roundFrames: mesh.roundFrames } : {}),
    ...(mesh.roundNotes ? { roundNotes: mesh.roundNotes } : {}),
    ...(mesh.patterns ? { patterns: mesh.patterns } : {}),
    interactive: true,
    provisional: true,
    radiusSpan: surface.radiusSpan,
    probeIndex,
    sideBase: surface.sideBase ?? 0,
    grid: {
      angular: surface.angular, axial: surface.axial, length: surface.length, radii: surface.radii,
    },
  };
}

const cache = new WeakMap();

function featureKey(feature) {
  const face = feature.faces?.[0];
  return [feature.threadType, feature.size, feature.designation, feature.class, feature.direction, feature.modeled, feature.fullLength, feature.reversed, face?.body, face?.center?.join(',')].join('|');
}

// Null unless the candidate is one full-length external thread on a provably original
// capped cylinder. Other bodies are copied through with their groups intact.
export function provisionalThreadMesh(mesh, feature) {
  if (!mesh || !feature?.modeled || feature.fullLength !== true || feature.faces?.length !== 1) return null;
  if (feature.direction !== 'right' && feature.direction !== 'left') return null;
  const key = featureKey(feature);
  let bucket = cache.get(mesh);
  if (!bucket) cache.set(mesh, bucket = new Map());
  if (bucket.has(key)) {
    const hit = bucket.get(key);
    bucket.delete(key);
    bucket.set(key, hit);
    return hit;
  }
  const started = performance.now();
  let built = null;
  try {
    const found = simpleExternalCylinder(mesh, feature.faces[0].body);
    if (found && samePoint(found.face.center, feature.faces[0].center)) {
      const params = compatibleThread(found.cylinder, feature);
      if (feature.fullLength && params.length === found.cylinder.length && params.offset === 0 && !found.cylinder.internal) {
        const placement = threadPlacement(found.cylinder, feature, params);
        if (placement) {
          const surface = externalThreadSurface(placement, params.dimensions, feature.direction);
          built = assemble(mesh, found.bodyId, surface);
          built.previewBuildMs = performance.now() - started;
          built.grid.origin = placement.origin;
          built.grid.axis = placement.axis;
          built.grid.right = placement.right;
          built.grid.up = placement.up;
          built.grid.dimensions = params.dimensions;
          built.grid.hand = feature.direction;
        }
      }
    }
  } catch { built = null; }
  bucket.set(key, built);
  while (bucket.size > 3) bucket.delete(bucket.keys().next().value);
  return built;
}

export function interpolatedRadius(grid, z, theta) {
  const { angular, axial, length, radii } = grid;
  if (!(length > 0) || z < -1e-6 || z > length + 1e-6) return null;
  const fz = Math.min(axial, Math.max(0, z / length * axial));
  const i = Math.min(axial - 1, Math.floor(fz));
  const tz = fz - i;
  let turn = theta % (2 * Math.PI);
  if (turn < 0) turn += 2 * Math.PI;
  const fj = turn / (2 * Math.PI) * angular;
  const j = Math.floor(fj) % angular;
  const j1 = (j + 1) % angular;
  const tt = fj - Math.floor(fj);
  const r00 = radii[i * angular + j], r01 = radii[i * angular + j1];
  const r10 = radii[(i + 1) * angular + j], r11 = radii[(i + 1) * angular + j1];
  return (r00 * (1 - tt) + r01 * tt) * (1 - tz) + (r10 * (1 - tt) + r11 * tt) * tz;
}
