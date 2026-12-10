// Finished sketches drawn by the GPU (viewport.setSketchLines, sketch-drawing-view.js): the buffers of their profile fills, curves
// and point marks, built once per sketch content, selection and layer mode (sketch-ui.js), never per camera frame.
//
// One mesh holds everything, in the order the SVG layer stacks it (sketch by sketch: its profiles, then its curves and point marks
// in entity order), so a later sketch's translucent profile tints an earlier sketch's curves exactly as before. Each vertex says
// what it belongs to (`shape.x`): 0 a fill triangle (drawn where it is), 1 a corner of a curve segment's quad (moved sideways on
// screen by half the stroke width), 2 a corner of a point mark's square (a ring drawn by the fragment shader). Widths, radii and
// dashes are CSS pixels, as the SVG strokes were; colours are the CSS colours (sRGB bytes) and opacities.
//
// Vertex attributes (all flat arrays):
//   position  vec3  the point (fill vertex, segment end, mark centre), world coordinates
//   other     vec3  a segment's other end; a mark's radius in x
//   shape     vec4  kind, side (-1 / +1) or corner x, segment end (0 start, 1 end) or corner y, stroke width
//   dash      vec3  distance along the curve (world units), dash length, gap length (CSS pixels; 0: solid)
//   color     u8x4  red, green, blue, alpha

// A parsed CSS colour: `rgb(r, g, b)` / `rgba(r, g, b, a)` / `#rrggbb` -> [r, g, b, a] (bytes, alpha 0..1). Null for none.
export function parseColor(text) {
  const value = String(text ?? '').trim();
  if (!value || value === 'none' || value === 'transparent') return null;
  let match = /^#([0-9a-f]{6})$/i.exec(value);
  if (match) { const n = parseInt(match[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, 1]; }
  match = /^rgba?\(([^)]*)\)$/i.exec(value);
  if (!match) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  return [parts[0], parts[1], parts[2], Number.isFinite(parts[3]) ? parts[3] : 1];
}

// The style of one SVG class combination as the GPU draws it, from its computed style (`fill`, `fillOpacity`, `stroke`,
// `strokeOpacity`, `strokeWidth`, `strokeDasharray`, `opacity`): { fill, stroke: [r, g, b, a] | null, width, dash: [on, off] | null }.
export function drawingStyle(computed) {
  const opacity = Number.isFinite(parseFloat(computed.opacity)) ? parseFloat(computed.opacity) : 1;
  const paint = (color, alpha) => {
    const rgba = parseColor(color);
    if (!rgba) return null;
    const a = rgba[3] * (Number.isFinite(parseFloat(alpha)) ? parseFloat(alpha) : 1) * opacity;
    return a > 0 ? [rgba[0], rgba[1], rgba[2], a] : null;
  };
  const dashes = String(computed.strokeDasharray ?? 'none').split(/[\s,]+/).map(parseFloat).filter((n) => Number.isFinite(n));
  // An odd list repeats (SVG); only the first dash and gap are drawn.
  const dash = dashes.length && dashes.some((n) => n > 0) ? [dashes[0], dashes.length > 1 ? dashes[1] : dashes[0]] : null;
  return { fill: paint(computed.fill, computed.fillOpacity), stroke: paint(computed.stroke, computed.strokeOpacity), width: parseFloat(computed.strokeWidth) || 0, dash };
}

// Triangles of one profile: `loops` its outer loop and holes as plane polygons ([[u, v], ...]); `triangulate(contour, holes)` ->
// [[i, j, k], ...] indices into the loops' points in order (three.js ShapeUtils.triangulateShape on Vector2s, as extrude-proxy.js).
// -> { points: [[u, v], ...] in that order, triangles }.
export function profileTriangles(loops, triangulate) {
  const rings = loops.map((loop) => {
    const ring = loop.slice();
    while (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop();
    return ring;
  }).filter((ring) => ring.length >= 3);
  if (!rings.length) return { points: [], triangles: [] };
  return { points: rings.flat(), triangles: triangulate(rings[0], rings.slice(1)) };
}

const FLOATS = { position: 3, other: 3, shape: 4, dash: 3 };

// A growable set of vertex arrays.
function builder() {
  const out = { position: [], other: [], shape: [], dash: [], color: [], index: [], vertices: 0 };
  out.vertex = (p, o, shape, dash, rgba) => {
    out.position.push(p[0], p[1], p[2]); out.other.push(o[0], o[1], o[2]); out.shape.push(...shape); out.dash.push(...dash);
    out.color.push(rgba[0], rgba[1], rgba[2], Math.round(Math.max(0, Math.min(1, rgba[3])) * 255));
    return out.vertices++;
  };
  return out;
}

// The buffers of one sketch: `items` in drawing order, each
//   { kind: 'fill', points: [x, y, z, ...] world, triangles: [[i, j, k], ...], color: [r, g, b, a] }
//   { kind: 'line', points: [x, y, z, ...] world (a polyline), close, color, width, dash: [on, off] | null }
//   { kind: 'mark', point: [x, y, z], radius, color, width }
// Items without a colour or width draw nothing. -> a chunk (typed arrays) for mergeChunks.
export function sketchChunk(items) {
  const out = builder();
  const at = (points, i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
  for (const item of items) {
    if (!item?.color) continue;
    if (item.kind === 'fill') {
      const base = out.vertices, count = item.points.length / 3;
      for (let i = 0; i < count; i++) out.vertex(at(item.points, i), [0, 0, 0], [0, 0, 0, 0], [0, 0, 0], item.color);
      for (const [a, b, c] of item.triangles) out.index.push(base + a, base + b, base + c);
    } else if (item.kind === 'line') {
      if (!(item.width > 0)) continue;
      const count = item.points.length / 3;
      const ends = [];
      for (let i = 0; i < count; i++) ends.push(at(item.points, i));
      if (item.close && count > 2) ends.push(ends[0]);
      const [on, off] = item.dash ?? [0, 0];
      let along = 0;
      for (let i = 0; i + 1 < ends.length; i++) {
        const a = ends[i], b = ends[i + 1], length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (!(length > 0)) continue;
        const v = [
          out.vertex(a, b, [1, -1, 0, item.width], [along, on, off], item.color),
          out.vertex(a, b, [1, 1, 0, item.width], [along, on, off], item.color),
          out.vertex(b, a, [1, -1, 1, item.width], [along + length, on, off], item.color),
          out.vertex(b, a, [1, 1, 1, item.width], [along + length, on, off], item.color),
        ];
        out.index.push(v[0], v[1], v[2], v[2], v[1], v[3]);
        along += length;
      }
    } else if (item.kind === 'mark') {
      if (!(item.width > 0) || !(item.radius > 0)) continue;
      const v = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => out.vertex(item.point, [item.radius, 0, 0], [2, x, y, item.width], [0, 0, 0], item.color));
      out.index.push(v[0], v[1], v[2], v[2], v[1], v[3]);
    }
  }
  return { position: Float32Array.from(out.position), other: Float32Array.from(out.other), shape: Float32Array.from(out.shape), dash: Float32Array.from(out.dash),
    color: Uint8Array.from(out.color), index: Uint32Array.from(out.index), vertices: out.vertices };
}

// One set of typed arrays of several chunks, drawn in the order given (the index buffer keeps it). Null when nothing is drawn.
export function mergeChunks(chunks) {
  let vertices = 0, indices = 0;
  for (const chunk of chunks) { vertices += chunk.vertices; indices += chunk.index.length; }
  if (!indices) return null;
  const merged = { vertices, index: vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), color: new Uint8Array(vertices * 4) };
  for (const [name, size] of Object.entries(FLOATS)) merged[name] = new Float32Array(vertices * size);
  let base = 0, at = 0;
  for (const chunk of chunks) {
    for (const [name, size] of Object.entries(FLOATS)) merged[name].set(chunk[name], base * size);
    merged.color.set(chunk.color, base * 4);
    for (const i of chunk.index) merged.index[at++] = i + base;
    base += chunk.vertices;
  }
  return merged;
}
