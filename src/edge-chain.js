// Tangent chains of exact edges: what a double-click on an edge selects. Pure maths over the kernel's selection edge records
// (selectionEdgeRecords in kernel.js): { key, body, a, b, points: [x, y, z, ...] sampled from the edge's start to its end,
// circle?: { center, axis, radius }, line? }. Nothing here reads the DOM, the viewport or the kernel.
//
// Two edges of one body continue each other where they share an end and leave it in opposite directions, within CHAIN_ANGLE_DEG:
// a straight edge running into a fillet's arc continues, a square corner stops the chain. The chain is everything reached that way
// from the picked edge, so a rounded rectangle gives its whole loop and a full circle is a chain of one. Edges of another body are
// never joined, even where they touch. (The kernel's own round chaining, Fillet's Tangent Chain, happens inside OpenCascade and
// is not available on the client, so this works from the records alone.)

export const CHAIN_ANGLE_DEG = 2;
// Ends this close (mm) are one vertex. The ends are the exact vertex points (`a`, `b`), so a shared vertex matches to rounding.
const JOIN = 1e-3;

const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const length = (p) => Math.hypot(p[0], p[1], p[2]);
const unit = (p) => { const l = length(p); return l > 1e-12 ? p.map((value) => value / l) : null; };
const sampleAt = (points, index) => [points[index * 3], points[index * 3 + 1], points[index * 3 + 2]];

// One end of an edge: where it is and the unit direction the edge leaves it in (into the edge). `which` 0 is the start (the first
// sample), 1 the end. -> { point, direction } (direction null for a degenerate edge)
export function edgeEnd(edge, which) {
  const points = edge.points ?? [];
  const count = Math.floor(points.length / 3);
  if (count < 2) return { point: edge.a ?? null, direction: null };
  const step = (k) => sampleAt(points, which === 0 ? k : count - 1 - k);
  const sample = step(0);
  // The exact vertex point (`a` or `b`, whichever this end is), falling back to the sample.
  const vertex = [edge.a, edge.b].filter(Array.isArray).sort((p, q) => length(sub(p, sample)) - length(sub(q, sample)))[0] ?? sample;
  const chord = sub(step(1), sample);
  let direction = null;
  if (edge.circle && !edge.line) {
    // A circle's tangent is exact: perpendicular to the axis and the radius, turned to run the way the samples do.
    const tangent = unit(cross(edge.circle.axis, sub(sample, edge.circle.center)));
    if (tangent) direction = dot(tangent, chord) < 0 ? tangent.map((value) => -value) : tangent;
  }
  if (!direction && count >= 3 && !edge.line) {
    // Any other curve: a second-order one-sided difference of the first three samples (equally spaced along the edge's parameter).
    const [p0, p1, p2] = [step(0), step(1), step(2)];
    direction = unit([0, 1, 2].map((axis) => -3 * p0[axis] + 4 * p1[axis] - p2[axis]));
  }
  return { point: vertex, direction: direction ?? unit(chord) };
}

// The keys of the tangent chain through the edge `key`, the picked edge first, in the order the chain is walked from it.
// `edges` is every selection edge record of the model; an unknown key gives [].
export function tangentChain(edges, key, { angle = CHAIN_ANGLE_DEG } = {}) {
  const seed = edges.find((edge) => edge.key === key);
  if (!seed) return [];
  const limit = -Math.cos(angle * Math.PI / 180);
  const ends = new Map(edges.filter((edge) => edge.body === seed.body).map((edge) => [edge, [edgeEnd(edge, 0), edgeEnd(edge, 1)]]));
  const all = [...ends].flatMap(([edge, pair]) => pair.map((end) => ({ edge, ...end })));
  const chain = [seed];
  const found = new Set(chain);
  for (let at = 0; at < chain.length; at++) {
    for (const here of ends.get(chain[at])) {
      if (!here.point || !here.direction) continue;
      for (const other of all) {
        if (found.has(other.edge) || !other.point || !other.direction || length(sub(other.point, here.point)) > JOIN) continue;
        // Leaving one shared vertex in opposite directions is running straight through it.
        if (dot(here.direction, other.direction) <= limit) { found.add(other.edge); chain.push(other.edge); }
      }
    }
  }
  return chain.map((edge) => edge.key);
}
