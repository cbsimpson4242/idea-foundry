// The viewport's crease lines: the segments three.js r186 `new EdgesGeometry(geometry, thresholdAngle)` produces, in the same
// order and with the same float32 values, without its per-triangle string keys and per-edge objects.
//
// It follows EdgesGeometry step for step:
// - corners are welded by `Math.round(coordinate * 1e4)` (so -0 and 0 are one corner, NaN matches NaN);
// - a triangle with two welded corners is skipped, after its normal is computed exactly as Triangle.getNormal does;
// - each directed edge u→v first looks for an open reverse edge v→u: a match closes it and draws the current triangle's
//   segment when the normals' dot product is <= cos(threshold); otherwise u→v opens unless that directed key was ever seen
//   (a closed key stays known, so non-manifold edges pair up in the same order EdgesGeometry pairs them);
// - edges still open at the end are drawn from their opening triangle's corners, in the order they opened.
// `positions` must be the float32 position array and `index` the triangle index array the viewport geometry uses.
// It returns null (the caller then uses EdgesGeometry itself) for inputs whose reference behaviour it does not reproduce:
// an index count that is not a whole number of triangles or an index outside the position array.
const DEG2RAD = Math.PI / 180;
const EMPTY = -1;

// eslint-disable-next-line no-self-compare -- x !== x is the NaN test: two NaN coordinates count as the same quantum.
const sameQuantum = (a, b) => a === b || (a !== a && b !== b);
const mix = (a, b, c) => {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h;
};
const tableSize = (count) => { let size = 16; while (size < count * 2) size *= 2; return size; };

export function creaseSegments(positions, index, thresholdAngle = 1) {
  const vertexCount = Math.floor(positions.length / 3);
  const indexCount = index ? index.length : vertexCount;
  if (indexCount % 3 !== 0) return null;
  const precision = Math.pow(10, 4);
  const thresholdDot = Math.cos(DEG2RAD * thresholdAngle);

  // Corner welding: each referenced vertex gets the id of its quantized position, computed once per vertex.
  const cornerId = new Int32Array(vertexCount).fill(EMPTY);
  const weldSize = tableSize(Math.min(vertexCount, indexCount));
  const weldMask = weldSize - 1;
  const weldSlot = new Int32Array(weldSize).fill(EMPTY);
  const quanta = new Float64Array(Math.min(vertexCount, indexCount) * 3);
  let welded = 0;
  const weld = (vertex) => {
    const x = Math.round(positions[vertex * 3] * precision);
    const y = Math.round(positions[vertex * 3 + 1] * precision);
    const z = Math.round(positions[vertex * 3 + 2] * precision);
    for (let slot = mix(x, y, z) & weldMask; ; slot = (slot + 1) & weldMask) {
      const id = weldSlot[slot];
      if (id === EMPTY) {
        weldSlot[slot] = welded;
        quanta[welded * 3] = x; quanta[welded * 3 + 1] = y; quanta[welded * 3 + 2] = z;
        return welded++;
      }
      if (sameQuantum(quanta[id * 3], x) && sameQuantum(quanta[id * 3 + 1], y) && sameQuantum(quanta[id * 3 + 2], z)) return id;
    }
  };

  // Directed edges by welded corner pair, in the order they were first seen.
  const edgeSize = tableSize(indexCount);
  const edgeMask = edgeSize - 1;
  const edgeSlot = new Int32Array(edgeSize).fill(EMPTY);
  const edgeFrom = new Int32Array(indexCount);
  const edgeTo = new Int32Array(indexCount);
  const edgeCorner0 = new Int32Array(indexCount);
  const edgeCorner1 = new Int32Array(indexCount);
  const edgeNormal = new Float64Array(indexCount * 3);
  const edgeOpen = new Uint8Array(indexCount);
  let edgeCount = 0;
  const findEdge = (from, to) => {
    for (let slot = mix(from, to, 0x5bd1e995) & edgeMask; ; slot = (slot + 1) & edgeMask) {
      const edge = edgeSlot[slot];
      if (edge === EMPTY) return -1 - slot;
      if (edgeFrom[edge] === from && edgeTo[edge] === to) return edge;
    }
  };

  let out = new Float32Array(Math.max(36, indexCount * 2));
  let written = 0;
  const push = (vertex) => {
    if (written + 3 > out.length) { const grown = new Float32Array(out.length * 2); grown.set(out); out = grown; }
    out[written++] = positions[vertex * 3]; out[written++] = positions[vertex * 3 + 1]; out[written++] = positions[vertex * 3 + 2];
  };

  const corners = [0, 0, 0];
  const ids = [0, 0, 0];
  for (let i = 0; i < indexCount; i += 3) {
    for (let k = 0; k < 3; k++) {
      const vertex = index ? index[i + k] : i + k;
      if (!(vertex < vertexCount)) return null;
      corners[k] = vertex;
      ids[k] = cornerId[vertex] === EMPTY ? (cornerId[vertex] = weld(vertex)) : cornerId[vertex];
    }
    // Triangle.getNormal(a, b, c): (c - b) × (a - b), normalised; zero when its length is zero.
    const a = corners[0] * 3, b = corners[1] * 3, c = corners[2] * 3;
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cbx = positions[c] - bx, cby = positions[c + 1] - by, cbz = positions[c + 2] - bz;
    const abx = positions[a] - bx, aby = positions[a + 1] - by, abz = positions[a + 2] - bz;
    let nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
    const lengthSq = nx * nx + ny * ny + nz * nz;
    if (lengthSq > 0) { const scale = 1 / Math.sqrt(lengthSq); nx *= scale; ny *= scale; nz *= scale; }
    else { nx = 0; ny = 0; nz = 0; }
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[2] === ids[0]) continue;
    for (let j = 0; j < 3; j++) {
      const next = (j + 1) % 3;
      const from = ids[j], to = ids[next];
      const reverse = findEdge(to, from);
      if (reverse >= 0 && edgeOpen[reverse]) {
        if (nx * edgeNormal[reverse * 3] + ny * edgeNormal[reverse * 3 + 1] + nz * edgeNormal[reverse * 3 + 2] <= thresholdDot) {
          push(corners[j]); push(corners[next]);
        }
        edgeOpen[reverse] = 0;
        continue;
      }
      const found = findEdge(from, to);
      if (found >= 0) continue;
      const edge = edgeCount++;
      edgeSlot[-1 - found] = edge;
      edgeFrom[edge] = from; edgeTo[edge] = to;
      edgeCorner0[edge] = corners[j]; edgeCorner1[edge] = corners[next];
      edgeNormal[edge * 3] = nx; edgeNormal[edge * 3 + 1] = ny; edgeNormal[edge * 3 + 2] = nz;
      edgeOpen[edge] = 1;
    }
  }
  for (let edge = 0; edge < edgeCount; edge++) {
    if (edgeOpen[edge]) { push(edgeCorner0[edge]); push(edgeCorner1[edge]); }
  }
  return out.slice(0, written);
}
