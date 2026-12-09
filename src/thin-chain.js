// Exact offsets of an open chain of sketch lines and arcs, in sketch (u, v) coordinates, for Thin Extrude of open curves. Pure
// maths, no DOM or kernel. A line offsets to a parallel line and an arc to a concentric arc, so nothing is approximated; where two
// offset pieces no longer meet (a corner), both are extended or trimmed to their exact intersection, as Fusion's thin wall does.
//
//   segment  { kind: 'line', a: [u, v], b: [u, v] }                         in travel order
//            { kind: 'arc', c: [u, v], r, start, sweep }                     angles in radians; sweep > 0 turns counter-clockwise
// `amount` is signed: positive offsets to the left of the travel direction.

import { curveOf } from './sketch-model.js';

const EPS = 1e-9;
const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
const add = (p, q, s = 1) => [p[0] + q[0] * s, p[1] + q[1] * s];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1];
const len = (p) => Math.hypot(p[0], p[1]);
const at = (c, r, angle) => [c[0] + r * Math.cos(angle), c[1] + r * Math.sin(angle)];
const wrap = (angle) => { let a = angle % (2 * Math.PI); if (a <= -Math.PI) a += 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; return a; };

export const startOf = (s) => (s.kind === 'line' ? s.a : at(s.c, s.r, s.start));
export const endOf = (s) => (s.kind === 'line' ? s.b : at(s.c, s.r, s.start + s.sweep));
export const midOf = (s) => (s.kind === 'line' ? [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2] : at(s.c, s.r, s.start + s.sweep / 2));

function offsetOne(s, amount, fail) {
  if (s.kind === 'line') {
    const d = sub(s.b, s.a), l = len(d);
    if (!(l > EPS)) throw fail('A curve of the chain has no length.');
    const n = [-d[1] / l, d[0] / l];
    return { kind: 'line', a: add(s.a, n, amount), b: add(s.b, n, amount) };
  }
  // Travelling counter-clockwise the left side is the centre's side.
  const r = s.sweep > 0 ? s.r - amount : s.r + amount;
  if (!(r > EPS)) throw fail('The wall is thicker than an arc of the chain is round: reduce the wall thickness.');
  return { ...s, r };
}

// Intersections of the infinite supports of two pieces (a line's line, an arc's circle).
function meet(p, q) {
  if (p.kind === 'line' && q.kind === 'line') {
    const d1 = sub(p.b, p.a), d2 = sub(q.b, q.a), det = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(det) <= EPS * len(d1) * len(d2)) return [];
    const t = ((q.a[0] - p.a[0]) * d2[1] - (q.a[1] - p.a[1]) * d2[0]) / det;
    return [add(p.a, d1, t)];
  }
  if (p.kind !== 'line' && q.kind === 'line') return meet(q, p);
  if (p.kind === 'line') {
    const d = sub(p.b, p.a), l = len(d), u = [d[0] / l, d[1] / l];
    const foot = add(p.a, u, dot(sub(q.c, p.a), u)), h = len(sub(foot, q.c));
    if (h > q.r + EPS) return [];
    const half = Math.sqrt(Math.max(0, q.r * q.r - h * h));
    return [add(foot, u, -half), add(foot, u, half)];
  }
  const d = sub(q.c, p.c), dist = len(d);
  if (!(dist > EPS) || dist > p.r + q.r + EPS || dist < Math.abs(p.r - q.r) - EPS) return [];
  const along = (dist * dist + p.r * p.r - q.r * q.r) / (2 * dist), h = Math.sqrt(Math.max(0, p.r * p.r - along * along));
  const base = add(p.c, d, along / dist), n = [-d[1] / dist, d[0] / dist];
  return [add(base, n, h), add(base, n, -h)];
}

// Moves a piece's end (or start) to `point`, which lies on its support. Fails if that reverses or empties the piece.
function reach(s, point, which, fail) {
  if (s.kind === 'line') {
    const next = which === 'end' ? { ...s, b: point } : { ...s, a: point };
    if (!(dot(sub(next.b, next.a), sub(s.b, s.a)) > EPS)) throw fail('The wall is thicker than a curve of the chain is long: reduce the wall thickness.');
    return next;
  }
  const angle = Math.atan2(point[1] - s.c[1], point[0] - s.c[0]);
  if (which === 'end') {
    const sweep = s.sweep + wrap(angle - (s.start + s.sweep));
    if (!(sweep * s.sweep > 0) || Math.abs(sweep) >= 2 * Math.PI) throw fail('The wall is thicker than an arc of the chain is long: reduce the wall thickness.');
    return { ...s, sweep };
  }
  const delta = wrap(angle - s.start);
  const sweep = s.sweep - delta;
  if (!(sweep * s.sweep > 0) || Math.abs(sweep) >= 2 * Math.PI) throw fail('The wall is thicker than an arc of the chain is long: reduce the wall thickness.');
  return { ...s, start: s.start + delta, sweep };
}

// The chain offset by `amount`, joined at every corner. `fail(message)` returns the Error to throw.
export function offsetChain(segments, amount, fail = (message) => new Error(message)) {
  if (!amount) return segments.map((s) => ({ ...s }));
  const pieces = segments.map((s) => offsetOne(s, amount, fail));
  for (let i = 1; i < pieces.length; i++) {
    const end = endOf(pieces[i - 1]), start = startOf(pieces[i]);
    const scale = Math.max(1, len(end), Math.abs(amount));
    if (len(sub(end, start)) <= 1e-9 * scale) continue; // tangent: the offsets still meet
    const corner = endOf(segments[i - 1]);
    const options = meet(pieces[i - 1], pieces[i]);
    if (!options.length) throw fail('The offset curves of a corner of the chain do not meet: reduce the wall thickness.');
    const point = options.reduce((best, p) => (len(sub(p, corner)) < len(sub(best, corner)) ? p : best));
    pieces[i - 1] = reach(pieces[i - 1], point, 'end', fail);
    pieces[i] = reach(pieces[i], point, 'start', fail);
  }
  return pieces;
}

// The closed outline of the wall between offsets `a` and `b` (a < b), as segments: side a forward, a straight cap, side b
// backward, a cap back. Its area is exact for lines and arcs (see `outlineArea`).
export function wallOutline(segments, a, b, fail = (message) => new Error(message)) {
  const sideA = offsetChain(segments, a, fail), sideB = offsetChain(segments, b, fail);
  const reverse = (s) => (s.kind === 'line' ? { kind: 'line', a: s.b, b: s.a } : { ...s, start: s.start + s.sweep, sweep: -s.sweep });
  return [...sideA, { kind: 'line', a: endOf(sideA.at(-1)), b: endOf(sideB.at(-1)) }, ...sideB.map(reverse).reverse(), { kind: 'line', a: startOf(sideB[0]), b: startOf(sideA[0]) }];
}

// The signed area enclosed by a closed outline of lines and arcs (Green's theorem, exact for both).
export function outlineArea(outline) {
  let total = 0;
  for (const s of outline) {
    if (s.kind === 'line') total += (s.a[0] * s.b[1] - s.b[0] * s.a[1]) / 2;
    else {
      const { c, r, start, sweep } = s, end = start + sweep;
      total += (c[0] * r * (Math.sin(end) - Math.sin(start)) - c[1] * r * (Math.cos(end) - Math.cos(start)) + r * r * sweep) / 2;
    }
  }
  return total;
}

// The open chain of sketch lines and arcs `ids` in travel order, as thin-chain.js segments in sketch coordinates: the curves must
// join end to end (by their shared sketch points) into one path with two free ends. Lines and arcs only (their offsets are exact).
export function chainSegments(sketch, ids, fail = (message) => new Error(message)) {
  const entities = ids.map((id) => {
    const entity = sketch.entities.find((item) => item.id === id);
    if (!entity) throw fail(`The sketch curve ${id} no longer exists: select the curves again.`);
    if (!['line', 'arc'].includes(entity.kind)) throw fail(`Thin Extrude of open curves takes lines and arcs; ${id} is a ${entity.kind}.`);
    return entity;
  });
  const endsOf = (entity) => (entity.kind === 'line' ? [entity.a, entity.b] : [entity.s, entity.e]);
  const uses = new Map();
  for (const entity of entities) for (const point of endsOf(entity)) uses.set(point, (uses.get(point) ?? 0) + 1);
  if ([...uses.values()].some((count) => count > 2)) throw fail('The selected curves branch: Thin Extrude follows one open chain of curves.');
  const loose = [...uses].filter(([, count]) => count === 1).map(([point]) => point);
  if (!loose.length) throw fail('The selected curves close into a loop: select its profile (with Thin) instead.');
  if (loose.length !== 2) throw fail('The selected curves are not one connected chain: select curves that join end to end.');
  const segments = [];
  const left = new Set(entities);
  // Start from the free end that comes first in the selection, so the chain direction (and Side 1) follows how it was picked.
  let at = endsOf(entities[0]).find((point) => loose.includes(point)) ?? loose[0];
  while (left.size) {
    const next = [...left].find((entity) => endsOf(entity).includes(at));
    if (!next) throw fail('The selected curves are not one connected chain: select curves that join end to end.');
    left.delete(next);
    const curve = curveOf(sketch, next);
    const forward = endsOf(next)[0] === at;
    if (next.kind === 'line') segments.push(forward ? { kind: 'line', a: curve.a, b: curve.b } : { kind: 'line', a: curve.b, b: curve.a });
    else {
      const angle = (p) => Math.atan2(p[1] - curve.c[1], p[0] - curve.c[0]);
      const r = Math.hypot(curve.s[0] - curve.c[0], curve.s[1] - curve.c[1]);
      let sweep = angle(curve.e) - angle(curve.s);
      if (curve.ccw) { while (sweep <= 0) sweep += 2 * Math.PI; } else { while (sweep >= 0) sweep -= 2 * Math.PI; }
      segments.push(forward ? { kind: 'arc', c: curve.c, r, start: angle(curve.s), sweep } : { kind: 'arc', c: curve.c, r, start: angle(curve.e), sweep: -sweep });
    }
    at = endsOf(next)[forward ? 1 : 0];
  }
  return segments;
}

// The unit travel direction at a piece's start or end.
export function tangentAt(s, which) {
  if (s.kind === 'line') { const d = sub(s.b, s.a), l = len(d); return [d[0] / l, d[1] / l]; }
  const angle = which === 'start' ? s.start : s.start + s.sweep, turn = Math.sign(s.sweep);
  return [-Math.sin(angle) * turn, Math.cos(angle) * turn];
}
// The unit normal to the left of the travel direction at a piece's middle.
export function leftAt(s) {
  if (s.kind === 'line') { const d = sub(s.b, s.a), l = len(d); return [-d[1] / l, d[0] / l]; }
  const m = midOf(s), toCentre = sub(s.c, m), l = len(toCentre);
  return s.sweep > 0 ? [toCentre[0] / l, toCentre[1] / l] : [-toCentre[0] / l, -toCentre[1] / l];
}
// The chain with straight extensions of `length` along its end tangents (Rib and Web grow their curves to the body).
export function extendChain(segments, length) {
  const first = segments[0], last = segments.at(-1), s0 = startOf(first), e1 = endOf(last);
  const t0 = tangentAt(first, 'start'), t1 = tangentAt(last, 'end');
  return [{ kind: 'line', a: add(s0, t0, -length), b: s0 }, ...segments, { kind: 'line', a: e1, b: add(e1, t1, length) }];
}
