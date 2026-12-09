// What STL and 3MF export share: each body's triangles welded into one indexed mesh, wound outward, with the same watertight
// findings (open and non-manifold edges, degenerate triangles dropped) whichever format is written, so the check before saving and
// the two exporters can never disagree about a body.
//
// The input is a merged model mesh ({ vertices, normals, triangles, faces: [{ body, start, count, index }], bodies }): the kernel's
// export tessellation (kernel.js exportBodies) or a display mesh. Everything here works on typed arrays in a fixed number of passes
// over the triangles, so a body of several hundred thousand triangles is checked in well under a second, without an object per
// vertex, edge or triangle.

const QUANTUM = 1e6; // positions are welded to a millionth of a millimetre
const MIN_AREA = 1e-18; // |cross|^2 in mm^4; below this a triangle is a numerical sliver, not geometry
const BAD_COORDINATE = 'The model has a coordinate that cannot be exported.';

// Group the mesh's triangle ranges by body: [start, count, faceKey] with faceKey `${body}|${index}` (face colours in 3MF).
export function triangleRanges(mesh) {
  const ranges = new Map();
  for (const face of mesh?.faces ?? []) {
    if (!ranges.has(face.body)) ranges.set(face.body, []);
    ranges.get(face.body).push([face.start, face.count, `${face.body}|${face.index}`]);
  }
  return ranges;
}

const nextPowerOfTwo = (value) => { let size = 16; while (size < value) size *= 2; return size; };
// Positions are integers after quantization; fold their high and low 32 bits so large coordinates still spread.
const fold = (value) => (value | 0) ^ ((value / 4294967296) | 0);
const hashOf = (x, y, z) => {
  let h = Math.imul(fold(x), 0x9e3779b1) ^ Math.imul(fold(y), 0x85ebca77) ^ Math.imul(fold(z), 0xc2b2ae3d);
  h ^= h >>> 15;
  return h;
};

// One body's triangles as an indexed mesh: vertices welded by position (a tessellation repeats them per face), triangles wound
// counter-clockwise seen from outside (the kernel's stored normals say which way is out), collapsed or zero-area triangles dropped
// and counted. Then the watertight check: in a closed, consistently oriented surface every edge is used exactly once in each
// direction. An inside-out closed shell (negative volume) is flipped so slicers treat its inside as material.
// `ranges` are [start, count, faceKey?] triangle ranges of `mesh`. Returns { positions: Float64Array, triangles: Uint32Array,
// faceKeys (one per kept triangle, or null without keys), collapsed, reoriented, openEdges, nonManifoldEdges, watertight, volume,
// flipped }.
export function weldBody(mesh, ranges) {
  const { vertices, normals, triangles } = mesh;
  let total = 0;
  let low = Infinity;
  let high = -1;
  for (const [start, count] of ranges) {
    total += count;
    for (let i = start * 3; i < (start + count) * 3; i++) {
      const source = triangles[i];
      if (source < low) low = source;
      if (source > high) high = source;
    }
  }
  if (!total) {
    return { positions: new Float64Array(0), triangles: new Uint32Array(0), faceKeys: null, collapsed: 0, reoriented: 0, openEdges: 0, nonManifoldEdges: 0, watertight: false, volume: null, flipped: false };
  }
  // Welding: each source vertex is looked up once (memo), each distinct position once in an open-addressing table.
  const span = high - low + 1;
  const memo = new Int32Array(span).fill(-1);
  const capacity = nextPowerOfTwo(span * 2);
  const mask = capacity - 1;
  const table = new Int32Array(capacity).fill(-1);
  const grid = new Float64Array(span * 3); // quantized (integer) coordinates of each welded vertex
  let welded = 0;
  const vertexOf = (source) => {
    const local = source - low;
    const known = memo[local];
    if (known >= 0) return known;
    const x = Math.round(vertices[source * 3] * QUANTUM);
    const y = Math.round(vertices[source * 3 + 1] * QUANTUM);
    const z = Math.round(vertices[source * 3 + 2] * QUANTUM);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(BAD_COORDINATE);
    let slot = hashOf(x, y, z) & mask;
    for (;;) {
      const id = table[slot];
      if (id < 0) {
        table[slot] = welded;
        grid[welded * 3] = x; grid[welded * 3 + 1] = y; grid[welded * 3 + 2] = z;
        memo[local] = welded;
        return welded++;
      }
      if (grid[id * 3] === x && grid[id * 3 + 1] === y && grid[id * 3 + 2] === z) { memo[local] = id; return id; }
      slot = (slot + 1) & mask;
    }
  };
  const keyed = ranges.some((range) => range[2] !== undefined && range[2] !== null);
  const faceKeys = keyed ? [] : null;
  const out = new Uint32Array(total * 3);
  let kept = 0;
  let collapsed = 0;
  let reoriented = 0;
  let volume = 0;
  for (const [start, count, faceKey] of ranges) {
    for (let t = start; t < start + count; t++) {
      const sa = triangles[t * 3], sb = triangles[t * 3 + 1], sc = triangles[t * 3 + 2];
      const a = vertexOf(sa);
      let b = vertexOf(sb), c = vertexOf(sc);
      if (a === b || b === c || a === c) { collapsed++; continue; }
      const ax = grid[a * 3] / QUANTUM, ay = grid[a * 3 + 1] / QUANTUM, az = grid[a * 3 + 2] / QUANTUM;
      let bx = grid[b * 3] / QUANTUM, by = grid[b * 3 + 1] / QUANTUM, bz = grid[b * 3 + 2] / QUANTUM;
      let cx = grid[c * 3] / QUANTUM, cy = grid[c * 3 + 1] / QUANTUM, cz = grid[c * 3 + 2] / QUANTUM;
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz < MIN_AREA) { collapsed++; continue; }
      // The kernel's stored normal says which way is out; make the winding agree with it.
      if (normals && nx * normals[sa * 3] + ny * normals[sa * 3 + 1] + nz * normals[sa * 3 + 2] < 0) {
        let swap = b; b = c; c = swap;
        swap = bx; bx = cx; cx = swap;
        swap = by; by = cy; cy = swap;
        swap = bz; bz = cz; cz = swap;
        reoriented++;
      }
      out[kept * 3] = a; out[kept * 3 + 1] = b; out[kept * 3 + 2] = c;
      kept++;
      if (faceKeys) faceKeys.push(faceKey ?? null);
      volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
  }
  const result = kept === total ? out : out.slice(0, kept * 3);
  const { openEdges, nonManifoldEdges } = edgeUse(result, welded);
  const watertight = kept > 0 && !openEdges && !nonManifoldEdges;
  let flipped = false;
  if (watertight && volume < 0) {
    for (let t = 0; t < result.length; t += 3) { const swap = result[t + 1]; result[t + 1] = result[t + 2]; result[t + 2] = swap; }
    volume = -volume;
    flipped = true;
  }
  const positions = new Float64Array(welded * 3);
  for (let i = 0; i < positions.length; i++) positions[i] = grid[i] / QUANTUM;
  return { positions, triangles: result, faceKeys, collapsed, reoriented, openEdges, nonManifoldEdges, watertight, volume: watertight ? volume : null, flipped };
}

// Counts the open edges (used by one triangle) and non-manifold edges (used other than once in each direction) of an indexed mesh.
// Each edge is filed under its lower vertex (a compressed list per vertex), so the whole count is three passes over the triangles
// plus a sort of each vertex's few edges.
function edgeUse(triangles, vertexCount) {
  const halfEdges = triangles.length;
  const first = new Uint32Array(vertexCount + 1);
  for (let t = 0; t < halfEdges; t += 3) {
    for (let k = 0; k < 3; k++) {
      const from = triangles[t + k], to = triangles[t + (k + 1) % 3];
      first[(from < to ? from : to) + 1]++;
    }
  }
  for (let v = 1; v <= vertexCount; v++) first[v] += first[v - 1];
  const cursor = first.slice(0, vertexCount);
  // The other vertex, doubled, plus 1 for an edge running from the higher vertex to the lower.
  const other = new Uint32Array(halfEdges);
  for (let t = 0; t < halfEdges; t += 3) {
    for (let k = 0; k < 3; k++) {
      const from = triangles[t + k], to = triangles[t + (k + 1) % 3];
      if (from < to) other[cursor[from]++] = to * 2;
      else other[cursor[to]++] = from * 2 + 1;
    }
  }
  let openEdges = 0, nonManifoldEdges = 0;
  for (let v = 0; v < vertexCount; v++) {
    const start = first[v], end = first[v + 1];
    if (end - start > 24) other.subarray(start, end).sort();
    else {
      for (let i = start + 1; i < end; i++) {
        const value = other[i];
        let j = i - 1;
        while (j >= start && other[j] > value) { other[j + 1] = other[j]; j--; }
        other[j + 1] = value;
      }
    }
    for (let i = start; i < end;) {
      const edge = other[i] >>> 1;
      let forward = 0, backward = 0;
      while (i < end && other[i] >>> 1 === edge) { if (other[i] & 1) backward++; else forward++; i++; }
      if (forward + backward === 1) openEdges++;
      else if (forward !== 1 || backward !== 1) nonManifoldEdges++;
    }
  }
  return { openEdges, nonManifoldEdges };
}

// Every body of the mesh ready to write: { objects, skipped }. An object is { id, name, kind, ...weldBody }. Open surfaces, bodies
// without triangles and (with `bodyIds`) bodies not asked for are not objects; the first two are reported in `skipped`.
export function collectExportBodies(mesh, { names = new Map(), bodyIds = null } = {}) {
  const ranges = triangleRanges(mesh);
  const chosen = bodyIds ? new Set(bodyIds) : null;
  const objects = [];
  const skipped = [];
  const summaries = mesh?.bodies?.length ? mesh.bodies : [...ranges.keys()].map((id) => ({ id }));
  for (const body of summaries) {
    if (chosen && !chosen.has(body.id)) continue;
    const label = names?.get?.(body.id) || body.name || `Body ${body.id}`;
    if (body.kind === 'surface') { skipped.push({ id: body.id, name: label, reason: 'It is an open surface, not a solid.' }); continue; }
    const bodyRanges = ranges.get(body.id);
    if (!bodyRanges?.length) { skipped.push({ id: body.id, name: label, reason: 'It has no geometry.' }); continue; }
    const welded = weldBody(mesh, bodyRanges);
    if (!welded.triangles.length) { skipped.push({ id: body.id, name: label, reason: 'It has no usable triangles.', collapsed: welded.collapsed }); continue; }
    objects.push({ id: body.id, name: label, ...(body.kind ? { kind: body.kind } : {}), ...welded });
  }
  return { objects, skipped };
}

// The bodies a slicer may need to repair, for the check before saving: [{ id, name, openEdges, nonManifoldEdges }].
export const leakyBodies = (objects) => objects.filter((object) => object.openEdges || object.nonManifoldEdges)
  .map(({ id, name, openEdges, nonManifoldEdges }) => ({ id, name, openEdges, nonManifoldEdges }));

// One sentence per body that is not watertight, for the result message.
export function watertightWarnings(objects) {
  const warnings = [];
  for (const object of objects) {
    if (object.nonManifoldEdges) warnings.push(`${object.name} has ${object.nonManifoldEdges} non-manifold ${object.nonManifoldEdges === 1 ? 'edge' : 'edges'}; slicers may need to repair it.`);
    else if (object.openEdges) warnings.push(`${object.name} is not watertight (${object.openEdges} open ${object.openEdges === 1 ? 'edge' : 'edges'}); slicers may need to repair it.`);
  }
  return warnings;
}

// Degenerate (collapsed or zero-area) triangles left out of the file.
export const droppedTriangles = (objects, skipped = []) => objects.reduce((sum, object) => sum + (object.collapsed ?? 0), 0)
  + skipped.reduce((sum, item) => sum + (item.collapsed ?? 0), 0);

export { BAD_COORDINATE };
