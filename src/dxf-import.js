import { IDENTITY, cubic, ellipseArc, line, multiply, rotation, scaling, transformCurve, translation, TAU } from './drawing.js';

// Insert DXF: the 2D geometry of an ASCII DXF file as an exact drawing (drawing.js), in the file's units scaled to millimetres.
// Written for this app (no third-party parser).
//
// Read: LINE, CIRCLE, ARC, ELLIPSE (whole or partial), LWPOLYLINE and POLYLINE (2D, bulges as exact arcs, closed flags), SPLINE
// (non-rational, degree 1 to 3: each knot span is converted to its exact Bezier piece; degree 2 is elevated to cubic), POINT and
// INSERT of BLOCKs (base point, insertion point, X/Y scale, rotation, column / row arrays, nested to 16 levels). Entities in an
// object coordinate system whose extrusion is +Z or -Z (mirrored) are mapped exactly; anything tilted out of the XY plane is
// skipped and reported. Units come from $INSUNITS (the caller may override, and must choose for a unitless file); layers are
// reported so the caller can filter them.
// Not read, and reported: binary DXF (refused), rational or degree 4+ splines and splines given only by fit points, 3D polylines
// and meshes, text, dimensions, hatches, images and every other entity.

export const MAX_DXF_BYTES = 50 * 1024 * 1024;
// $INSUNITS code -> millimetres per unit (0 = unitless).
export const DXF_UNITS = {
  1: ['in', 25.4], 2: ['ft', 304.8], 3: ['mi', 1609344], 4: ['mm', 1], 5: ['cm', 10], 6: ['m', 1000], 7: ['km', 1e6], 8: ['µin', 25.4e-6],
  9: ['mil', 0.0254], 10: ['yd', 914.4], 11: ['Å', 1e-7], 12: ['nm', 1e-6], 13: ['µm', 1e-3], 14: ['dm', 100], 15: ['dam', 1e4], 16: ['hm', 1e5],
};

// Group code / value pairs of an ASCII DXF.
function pairsOf(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) throw new Error(`The DXF is malformed: line ${i + 1} should be a group code.`);
    pairs.push([code, lines[i + 1]]);
  }
  return pairs;
}

// Splits a section's pairs into entities: [{ type, codes: [[code, value], ...] }].
function entitiesOf(pairs) {
  const list = [];
  let current = null;
  for (const [code, value] of pairs) {
    if (code === 0) { current = { type: value.trim(), codes: [] }; list.push(current); continue; }
    current?.codes.push([code, value]);
  }
  return list;
}
const first = (entity, code, fallback = undefined) => { const hit = entity.codes.find(([c]) => c === code); return hit ? hit[1].trim() : fallback; };
const num = (entity, code, fallback = 0) => { const value = first(entity, code); const n = value === undefined ? fallback : Number(value); if (!Number.isFinite(n)) throw new Error(`The DXF ${entity.type} has an invalid number (group ${code}).`); return n; };
const all = (entity, code) => entity.codes.filter(([c]) => c === code).map(([, value]) => Number(value.trim()));

// The 2D map of an entity's object coordinate system (arbitrary axis algorithm) when its extrusion is +-Z, else null.
function ocsMatrix(entity) {
  const n = [num(entity, 210, 0), num(entity, 220, 0), num(entity, 230, 1)];
  const length = Math.hypot(...n);
  if (!(length > 0)) return IDENTITY;
  const z = n.map((value) => value / length);
  if (Math.hypot(z[0], z[1]) > 1e-9) return null;
  // Arbitrary axis algorithm with N = (0, 0, +-1): Ax = Wy x N = (+-1, 0, 0), Ay = N x Ax = (0, 1, 0).
  return z[2] > 0 ? IDENTITY : [-1, 0, 0, 1, 0, 0];
}
// A bulge segment from p to q: an exact circular arc (or the straight line when the bulge is zero).
function bulgeSegment(p, q, bulge) {
  if (!bulge || Math.abs(bulge) < 1e-12) return line(p, q);
  const chord = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (!(chord > 0)) return null;
  const theta = 4 * Math.atan(bulge); // included angle, signed: positive runs counter-clockwise
  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const toCentre = radius * Math.cos(Math.abs(theta) / 2);
  const dir = [(q[0] - p[0]) / chord, (q[1] - p[1]) / chord];
  const left = [-dir[1], dir[0]];
  const side = theta > 0 ? 1 : -1;
  const c = [mid[0] + left[0] * toCentre * side, mid[1] + left[1] * toCentre * side];
  const t0 = Math.atan2(p[1] - c[1], p[0] - c[0]);
  return { ...ellipseArc(c, radius, radius, 0, t0, theta), start: p, end: q };
}

// de Boor evaluation of the polynomial piece of knot span k (U[k] <= u <= U[k + 1]) of a B-spline of degree p: within its span the
// piece is evaluated at either end exactly, so a span's Bezier ends are exact.
function deBoor(p, U, P, k, u) {
  const d = Array.from({ length: p + 1 }, (_, j) => [...P[j + k - p]]);
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = j + k - p;
      const denominator = U[i + p - r + 1] - U[i];
      const alpha = denominator === 0 ? 0 : (u - U[i]) / denominator;
      d[j] = [(1 - alpha) * d[j - 1][0] + alpha * d[j][0], (1 - alpha) * d[j - 1][1] + alpha * d[j][1]];
    }
  }
  return d[p];
}
// The exact Bezier pieces of a non-rational B-spline: each knot span's polynomial piece, sampled at the degree + 1 Bernstein nodes
// and solved for its control points (an interpolation of a polynomial by as many points as its degree + 1 reproduces it).
export function bsplineToBeziers(degree, knots, points) {
  const p = degree, U = knots, P = points;
  if (U.length !== P.length + p + 1) throw new Error('The DXF spline has a knot vector of the wrong length.');
  const lo = U[p], hi = U[P.length];
  const out = [];
  for (let k = p; k < P.length; k++) {
    const a = U[k], b = U[k + 1];
    if (!(b > a + 1e-15 * Math.max(1, Math.abs(hi - lo))) || a < lo || b > hi) continue;
    const at = (s) => deBoor(p, U, P, k, a + (b - a) * s);
    const q0 = at(0), q3 = deBoor(p, U, P, k, b);
    if (p === 1) { out.push(line(q0, q3)); continue; }
    if (p === 2) {
      const m = at(0.5);
      // Quadratic Bezier through q0, m (s = 1/2), q3: control = 2 m - (q0 + q3) / 2.
      const c = [2 * m[0] - (q0[0] + q3[0]) / 2, 2 * m[1] - (q0[1] + q3[1]) / 2];
      out.push(cubic(q0, [q0[0] + (c[0] - q0[0]) * 2 / 3, q0[1] + (c[1] - q0[1]) * 2 / 3], [q3[0] + (c[0] - q3[0]) * 2 / 3, q3[1] + (c[1] - q3[1]) * 2 / 3], q3));
      continue;
    }
    const m1 = at(1 / 3), m2 = at(2 / 3);
    // B(1/3) = (8 q0 + 12 c1 + 6 c2 + q3) / 27,  B(2/3) = (q0 + 6 c1 + 12 c2 + 8 q3) / 27.
    const r1 = [27 * m1[0] - 8 * q0[0] - q3[0], 27 * m1[1] - 8 * q0[1] - q3[1]];
    const r2 = [27 * m2[0] - q0[0] - 8 * q3[0], 27 * m2[1] - q0[1] - 8 * q3[1]];
    // 12 c1 + 6 c2 = r1, 6 c1 + 12 c2 = r2.
    const c1 = [(2 * r1[0] - r2[0]) / 18, (2 * r1[1] - r2[1]) / 18];
    const c2 = [(2 * r2[0] - r1[0]) / 18, (2 * r2[1] - r1[1]) / 18];
    out.push(cubic(q0, c1, c2, q3));
  }
  // Consecutive pieces share their joints exactly.
  for (let i = 1; i < out.length; i++) {
    const end = out[i - 1].kind === 'line' ? out[i - 1].b : out[i - 1].p[3];
    if (out[i].kind === 'line') out[i].a = end; else out[i].p[0] = end;
  }
  return out;
}

// -> { curves, layers: [names], units: { code, name, mm } | null, skipped: { 'TEXT': 2, ... }, warnings }
export function parseDxf(text, { maxBytes = MAX_DXF_BYTES } = {}) {
  if (typeof text !== 'string') throw new Error('The DXF file could not be read as text.');
  if (text.length > maxBytes) throw new Error(`The DXF file is larger than ${Math.round(maxBytes / 1048576)} MB.`);
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it from your CAD program as an ASCII DXF and insert that.');
  const pairs = pairsOf(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  // Sections.
  const sections = {};
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 0 && pairs[i][1].trim() === 'SECTION' && pairs[i + 1]?.[0] === 2) {
      const name = pairs[i + 1][1].trim();
      const start = i + 2;
      let end = start;
      while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1].trim() === 'ENDSEC')) end++;
      sections[name] = pairs.slice(start, end);
      i = end;
    }
  }
  if (!sections.ENTITIES) throw new Error('The DXF has no ENTITIES section.');
  // Units.
  let units = null;
  const header = sections.HEADER ?? [];
  for (let i = 0; i < header.length; i++) {
    if (header[i][0] === 9 && header[i][1].trim() === '$INSUNITS') {
      const code = Number(header[i + 1]?.[1]);
      units = { code, name: DXF_UNITS[code]?.[0] ?? (code === 0 ? 'unitless' : `code ${code}`), mm: DXF_UNITS[code]?.[1] ?? null };
    }
  }
  // Blocks.
  const blocks = new Map();
  if (sections.BLOCKS) {
    let block = null;
    for (const entity of entitiesOf(sections.BLOCKS)) {
      if (entity.type === 'BLOCK') { block = { name: first(entity, 2, ''), base: [num(entity, 10), num(entity, 20)], entities: [] }; blocks.set(block.name, block); continue; }
      if (entity.type === 'ENDBLK') { block = null; continue; }
      block?.entities.push(entity);
    }
  }
  const skipped = {};
  const warnings = [];
  const layers = new Set();
  const skip = (what) => { skipped[what] = (skipped[what] ?? 0) + 1; };
  const curves = [];
  const emit = (curve, m, layer) => { curves.push({ ...transformCurve(curve, m), layer }); layers.add(layer); };
  const walk = (list, m, depth, inheritedLayer) => {
    if (depth > 16) throw new Error('The DXF nests block inserts more than 16 deep.');
    for (let index = 0; index < list.length; index++) {
      const entity = list[index];
      let layer = first(entity, 8, '0');
      if (layer === '0' && inheritedLayer) layer = inheritedLayer;
      const ocs = ['LINE', 'POINT', 'SPLINE', 'ELLIPSE'].includes(entity.type) ? (entity.type === 'ELLIPSE' ? ocsMatrix(entity) : IDENTITY) : ocsMatrix(entity);
      if (ocs === null) { skip(`${entity.type} entities not in the XY plane`); continue; }
      const local = multiply(m, ocs);
      switch (entity.type) {
        case 'LINE': {
          const a = [num(entity, 10), num(entity, 20)], b = [num(entity, 11), num(entity, 21)];
          if (a[0] !== b[0] || a[1] !== b[1]) emit(line(a, b), local, layer);
          break;
        }
        case 'POINT': emit({ kind: 'point', p: [num(entity, 10), num(entity, 20)] }, local, layer); break;
        case 'CIRCLE': {
          const r = num(entity, 40);
          if (r > 0) emit(ellipseArc([num(entity, 10), num(entity, 20)], r, r, 0, 0, TAU), local, layer);
          break;
        }
        case 'ARC': {
          const r = num(entity, 40), c = [num(entity, 10), num(entity, 20)];
          const a0 = num(entity, 50) * Math.PI / 180, a1 = num(entity, 51) * Math.PI / 180;
          let sweep = a1 - a0;
          while (sweep <= 0) sweep += TAU;
          if (r > 0) emit(ellipseArc(c, r, r, 0, a0, Math.min(sweep, TAU)), local, layer);
          break;
        }
        case 'ELLIPSE': {
          const c = [num(entity, 10), num(entity, 20)];
          const major = [num(entity, 11), num(entity, 21)];
          const ratio = num(entity, 40, 1);
          const t0 = num(entity, 41, 0), t1 = num(entity, 42, TAU);
          const a = Math.hypot(...major);
          if (!(a > 0) || !(ratio > 0)) { skip('degenerate ELLIPSE entities'); break; }
          let sweep = t1 - t0;
          while (sweep <= 0) sweep += TAU;
          if (Math.abs(sweep - TAU) < 1e-12 || sweep > TAU) sweep = TAU;
          emit(ellipseArc(c, a, a * ratio, Math.atan2(major[1], major[0]), t0, sweep), local, layer);
          break;
        }
        case 'LWPOLYLINE': {
          const closed = (num(entity, 70, 0) & 1) === 1;
          const vertices = [];
          for (const [code, value] of entity.codes) {
            if (code === 10) vertices.push({ p: [Number(value), 0], bulge: 0 });
            else if (code === 20 && vertices.length) vertices.at(-1).p[1] = Number(value);
            else if (code === 42 && vertices.length) vertices.at(-1).bulge = Number(value);
          }
          polyline(vertices, closed, local, layer);
          break;
        }
        case 'POLYLINE': {
          const flags = num(entity, 70, 0);
          const vertices = [];
          let j = index + 1;
          for (; j < list.length && list[j].type !== 'SEQEND'; j++) if (list[j].type === 'VERTEX') vertices.push({ p: [num(list[j], 10), num(list[j], 20)], bulge: num(list[j], 42, 0) });
          index = j;
          if (flags & (8 | 16 | 64)) { skip('3D polylines and polygon meshes'); break; }
          polyline(vertices, (flags & 1) === 1, local, layer);
          break;
        }
        case 'SPLINE': {
          const flags = num(entity, 70, 0), degree = num(entity, 71, 3);
          const knots = all(entity, 40), weights = all(entity, 41);
          const xs = all(entity, 10), ys = all(entity, 20);
          const control = xs.map((x, k) => [x, ys[k] ?? 0]);
          const rational = (flags & 4) && weights.some((w) => Math.abs(w - weights[0]) > 1e-12);
          if (!control.length) { skip('splines given only by fit points'); break; }
          if (rational) { skip('rational splines (not exact as Bezier spans)'); break; }
          if (degree < 1 || degree > 3) { skip(`degree-${degree} splines`); break; }
          const zs = all(entity, 30);
          if (zs.some((z) => Math.abs(z - zs[0]) > 1e-9)) { skip('splines not in the XY plane'); break; }
          for (const piece of bsplineToBeziers(degree, knots, control)) emit(piece, local, layer);
          break;
        }
        case 'INSERT': {
          const block = blocks.get(first(entity, 2, ''));
          if (!block) { skip('inserts of missing blocks'); break; }
          const at = [num(entity, 10), num(entity, 20)];
          const sx = num(entity, 41, 1), sy = num(entity, 42, 1), angle = num(entity, 50, 0);
          const columns = Math.max(1, num(entity, 70, 1)), rows = Math.max(1, num(entity, 71, 1));
          const dx = num(entity, 44, 0), dy = num(entity, 45, 0);
          if (columns * rows > 10000) throw new Error('A DXF block array has more than 10,000 copies.');
          for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
              // Array offsets run along the insert's rotated axes.
              const placed = multiply(local, multiply(translation(...at), multiply(rotation(angle), multiply(translation(column * dx, row * dy), multiply(scaling(sx, sy), translation(-block.base[0], -block.base[1]))))));
              walk(block.entities, placed, depth + 1, layer);
            }
          }
          break;
        }
        case 'VERTEX': case 'SEQEND': case 'ATTRIB': case 'ATTDEF': break;
        default: skip(entity.type);
      }
    }
  };
  function polyline(vertices, closed, m, layer) {
    const count = vertices.length;
    for (let k = 0; k < (closed ? count : count - 1); k++) {
      const p = vertices[k], q = vertices[(k + 1) % count];
      if (p.p[0] === q.p[0] && p.p[1] === q.p[1]) continue;
      const segment = bulgeSegment(p.p, q.p, p.bulge);
      if (segment) emit(segment, m, layer);
    }
  }
  walk(entitiesOf(sections.ENTITIES), IDENTITY, 0, null);
  if (units?.code === 0 || !units) warnings.push('The DXF does not say its units: choose them before inserting (millimetres by default).');
  return { curves, layers: [...layers].sort(), units, skipped, warnings };
}

export function describeDxfSkipped(skipped) {
  const parts = Object.entries(skipped).map(([what, count]) => `${count} ${what}`);
  return parts.length ? `Not imported: ${parts.join(', ')}.` : '';
}
