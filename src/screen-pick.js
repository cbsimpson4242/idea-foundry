// Screen-space helpers for the viewport's picking (viewport.js). Pure: typed arrays and matrix elements in, typed arrays out, so
// node tests exercise them directly.
//
// - `projectPoints` projects world points to container pixels with exactly the arithmetic of `THREE.Vector3.project` followed by the
//   viewport's `project` (view matrix, then projection matrix, each with its own perspective divide), into reused typed arrays.
// - `buildScreenIndex` / `screenTriangles` bucket the model's triangles by the canvas pixels they cover, once per camera pose, canvas
//   size and geometry. Any ray through a pixel can only meet triangles whose projection contains that pixel, so a ray through a
//   pixel (the pointer, or a vertex, edge or sketch point near it) is tested against the handful of triangles in its cells instead
//   of the whole merged geometry. The index is conservative (a margin around every triangle, and triangles it cannot place, such as
//   those reaching behind a perspective camera, are in every query): it only ever adds triangles to test, never drops one.

// Writes point k of `flat` at `offset + k` of out = { x: Float64Array, y: Float64Array, visible: Uint8Array } (allocated, or grown,
// when it has no room). `view` and `projection` are the 16 column-major elements of camera.matrixWorldInverse and
// camera.projectionMatrix; width and height the container's size in pixels. -> out
export function projectPoints(flat, view, projection, width, height, out = {}, offset = 0) {
  const count = Math.floor(flat.length / 3);
  if (!(out.x?.length >= offset + count)) {
    const x = new Float64Array(offset + count), y = new Float64Array(offset + count), visible = new Uint8Array(offset + count);
    if (out.x) { x.set(out.x.subarray(0, offset)); y.set(out.y.subarray(0, offset)); visible.set(out.visible.subarray(0, offset)); }
    Object.assign(out, { x, y, visible });
  }
  const v = view;
  const p = projection;
  for (let k = 0; k < count; k++) {
    const at = offset + k;
    const x0 = flat[k * 3], y0 = flat[k * 3 + 1], z0 = flat[k * 3 + 2];
    const w0 = 1 / (v[3] * x0 + v[7] * y0 + v[11] * z0 + v[15]);
    const x1 = (v[0] * x0 + v[4] * y0 + v[8] * z0 + v[12]) * w0;
    const y1 = (v[1] * x0 + v[5] * y0 + v[9] * z0 + v[13]) * w0;
    const z1 = (v[2] * x0 + v[6] * y0 + v[10] * z0 + v[14]) * w0;
    const w1 = 1 / (p[3] * x1 + p[7] * y1 + p[11] * z1 + p[15]);
    const x = (p[0] * x1 + p[4] * y1 + p[8] * z1 + p[12]) * w1;
    const y = (p[1] * x1 + p[5] * y1 + p[9] * z1 + p[13]) * w1;
    const z = (p[2] * x1 + p[6] * y1 + p[10] * z1 + p[14]) * w1;
    out.x[at] = (x + 1) * width / 2;
    out.y[at] = (1 - y) * height / 2;
    out.visible[at] = z > -1 && z < 1 ? 1 : 0;
  }
  return out;
}

const CELL = 24; // pixels per grid cell
const MARGIN = 2; // pixels added around every triangle's bounds
const SPREAD = 256; // a triangle covering more cells than this is kept in the list every query tests
const PAD = 16; // the grid covers the canvas and this many pixels around it; queries outside it are refused (null)

// positions: Float32Array of x, y, z; index: the triangle index (3 per triangle) or null for unindexed triangles; view and
// projection as for projectPoints; width and height: the canvas size in pixels (the rectangle rays are cast through).
// `reuse` is a previous index whose buffers may be recycled. -> index for screenTriangles.
export function buildScreenIndex(positions, index, view, projection, width, height, reuse = null) {
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor((index ? index.length : vertexCount) / 3);
  const orthographic = projection[11] === 0 && projection[15] === 1;
  const sx = reuse?.sx?.length >= vertexCount ? reuse.sx : new Float32Array(vertexCount);
  const sy = reuse?.sy?.length >= vertexCount ? reuse.sy : new Float32Array(vertexCount);
  // 1 where the vertex cannot be projected meaningfully (at or behind a perspective camera's plane, or not finite).
  const wild = reuse?.wild?.length >= vertexCount ? reuse.wild : new Uint8Array(vertexCount);
  const v = view;
  const p = projection;
  for (let at = 0; at < vertexCount; at++) {
    const x0 = positions[at * 3], y0 = positions[at * 3 + 1], z0 = positions[at * 3 + 2];
    const x1 = v[0] * x0 + v[4] * y0 + v[8] * z0 + v[12];
    const y1 = v[1] * x0 + v[5] * y0 + v[9] * z0 + v[13];
    const z1 = v[2] * x0 + v[6] * y0 + v[10] * z0 + v[14];
    const w = p[3] * x1 + p[7] * y1 + p[11] * z1 + p[15];
    const x = (p[0] * x1 + p[4] * y1 + p[8] * z1 + p[12]) / w;
    const y = (p[1] * x1 + p[5] * y1 + p[9] * z1 + p[13]) / w;
    sx[at] = (x + 1) * width / 2;
    sy[at] = (1 - y) * height / 2;
    wild[at] = (!orthographic && !(z1 < 0)) || !Number.isFinite(sx[at]) || !Number.isFinite(sy[at]) ? 1 : 0;
  }
  const columns = Math.max(1, Math.ceil((width + 2 * PAD) / CELL));
  const rows = Math.max(1, Math.ceil((height + 2 * PAD) / CELL));
  const cells = columns * rows;
  const counts = new Int32Array(cells + 1);
  const always = [];
  const corner = (triangle, k) => (index ? index[triangle * 3 + k] : triangle * 3 + k);
  // Cell ranges per triangle: -1 marks one in the always list, -2 one entirely off the grid.
  const ranges = reuse?.ranges?.length >= triangleCount * 4 ? reuse.ranges : new Int32Array(triangleCount * 4);
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const a = corner(triangle, 0), b = corner(triangle, 1), c = corner(triangle, 2);
    if (wild[a] || wild[b] || wild[c]) { ranges[triangle * 4] = -1; always.push(triangle); continue; }
    const minX = Math.min(sx[a], sx[b], sx[c]) - MARGIN + PAD, maxX = Math.max(sx[a], sx[b], sx[c]) + MARGIN + PAD;
    const minY = Math.min(sy[a], sy[b], sy[c]) - MARGIN + PAD, maxY = Math.max(sy[a], sy[b], sy[c]) + MARGIN + PAD;
    if (maxX < 0 || maxY < 0 || minX >= columns * CELL || minY >= rows * CELL) { ranges[triangle * 4] = -2; continue; }
    const c0 = Math.max(0, Math.floor(minX / CELL)), c1 = Math.min(columns - 1, Math.floor(maxX / CELL));
    const r0 = Math.max(0, Math.floor(minY / CELL)), r1 = Math.min(rows - 1, Math.floor(maxY / CELL));
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > SPREAD) { ranges[triangle * 4] = -1; always.push(triangle); continue; }
    ranges[triangle * 4] = c0; ranges[triangle * 4 + 1] = c1; ranges[triangle * 4 + 2] = r0; ranges[triangle * 4 + 3] = r1;
    for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) counts[row * columns + column + 1]++;
  }
  for (let cell = 0; cell < cells; cell++) counts[cell + 1] += counts[cell];
  const entries = new Int32Array(counts[cells]);
  const fill = counts.slice(0, cells);
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const c0 = ranges[triangle * 4];
    if (c0 < 0) continue;
    const c1 = ranges[triangle * 4 + 1], r0 = ranges[triangle * 4 + 2], r1 = ranges[triangle * 4 + 3];
    for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) entries[fill[row * columns + column]++] = triangle;
  }
  const stamps = reuse?.stamps?.length >= triangleCount ? reuse.stamps : new Uint32Array(triangleCount);
  if (stamps === reuse?.stamps) stamps.fill(0);
  return { sx, sy, wild, ranges, columns, rows, offsets: counts, entries, always: Int32Array.from(always), stamps, stamp: 0, triangleCount, width, height };
}

// Every triangle a ray through any pixel of the rectangle [x0, x1] x [y0, y1] (canvas pixels) can meet, ascending (the order a
// raycast over the whole geometry meets them in), or null when the rectangle reaches outside the indexed area.
export function screenTriangles(grid, x0, y0, x1, y1) {
  const left = x0 + PAD, right = x1 + PAD, top = y0 + PAD, bottom = y1 + PAD;
  if (!(left >= 0 && top >= 0 && right < grid.columns * CELL && bottom < grid.rows * CELL)) return null;
  const c0 = Math.floor(left / CELL), c1 = Math.floor(right / CELL), r0 = Math.floor(top / CELL), r1 = Math.floor(bottom / CELL);
  grid.stamp = (grid.stamp + 1) >>> 0;
  if (grid.stamp === 0) { grid.stamps.fill(0); grid.stamp = 1; }
  const { stamps, stamp, offsets, entries } = grid;
  const found = [];
  for (const triangle of grid.always) if (stamps[triangle] !== stamp) { stamps[triangle] = stamp; found.push(triangle); }
  for (let row = r0; row <= r1; row++) {
    for (let column = c0; column <= c1; column++) {
      const cell = row * grid.columns + column;
      for (let at = offsets[cell]; at < offsets[cell + 1]; at++) {
        const triangle = entries[at];
        if (stamps[triangle] !== stamp) { stamps[triangle] = stamp; found.push(triangle); }
      }
    }
  }
  return Int32Array.from(found).sort();
}
