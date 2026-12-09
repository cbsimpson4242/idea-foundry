import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_ANGLE_DEG, edgeEnd, tangentChain } from '../src/edge-chain.js';

// Selection edge records as the kernel makes them (selectionEdgeRecords): exact ends a and b, samples from the edge's start to its
// end (two for a line, 48 steps for a circle), and a circle's centre, axis (following the direction of travel) and radius.
const line = (body, name, p, q) => ({ key: `${body}|${name}`, body, a: p, b: q, points: [...p, ...q], line: true });
function arc(body, name, centre, radius, start, sweep, { z = centre[2], exact = true, steps = 48 } = {}) {
  const at = (angle) => [centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle), z];
  const points = Array.from({ length: steps + 1 }, (_, step) => at(start + sweep * step / steps)).flat();
  const record = { key: `${body}|${name}`, body, a: at(start), b: at(start + sweep), points };
  if (exact) record.circle = { center: [centre[0], centre[1], z], axis: [0, 0, Math.sign(sweep)], radius };
  return record;
}
const reverse = (edge) => {
  const triples = Array.from({ length: edge.points.length / 3 }, (_, at) => edge.points.slice(at * 3, at * 3 + 3)).reverse();
  return { ...edge, a: edge.b, b: edge.a, points: triples.flat(), ...(edge.circle ? { circle: { ...edge.circle, axis: edge.circle.axis.map((value) => -value) } } : {}) };
};
const sorted = (keys) => [...keys].sort();

// A 20 x 10 x 5 block with square corners.
function block(body = 'b', [x0, y0, z0] = [0, 0, 0]) {
  const [x1, y1, z1] = [x0 + 20, y0 + 10, z0 + 5];
  const c = (x, y, z) => [[x0, x1][x], [y0, y1][y], [z0, z1][z]];
  const edges = [];
  for (const [y, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) edges.push(line(body, `x${y}${z}`, c(0, y, z), c(1, y, z)));
  for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) edges.push(line(body, `y${x}${z}`, c(x, 0, z), c(x, 1, z)));
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) edges.push(line(body, `z${x}${y}`, c(x, y, 0), c(x, y, 1)));
  return edges;
}

// The block with its four vertical edges filleted (radius 2): top and bottom loops of four lines and four quarter arcs, and the
// straight tangent seams where each fillet meets the side walls. `exact: false` drops the circle data so only samples are used.
function roundedBlock(body = 'r', { exact = true } = {}) {
  const r = 2;
  const edges = [];
  for (const [z, level] of [[0, 'bottom'], [5, 'top']]) {
    edges.push(line(body, `${level}-front`, [r, 0, z], [20 - r, 0, z]));
    edges.push(line(body, `${level}-right`, [20, r, z], [20, 10 - r, z]));
    edges.push(reverse(line(body, `${level}-back`, [r, 10, z], [20 - r, 10, z])));
    edges.push(line(body, `${level}-left`, [0, 10 - r, z], [0, r, z]));
    edges.push(arc(body, `${level}-arc-fr`, [20 - r, r, z], r, -Math.PI / 2, Math.PI / 2, { exact }));
    edges.push(reverse(arc(body, `${level}-arc-br`, [20 - r, 10 - r, z], r, 0, Math.PI / 2, { exact })));
    edges.push(arc(body, `${level}-arc-bl`, [r, 10 - r, z], r, Math.PI / 2, Math.PI / 2, { exact }));
    edges.push(arc(body, `${level}-arc-fl`, [r, r, z], r, Math.PI, Math.PI / 2, { exact }));
  }
  for (const [x, y, name] of [[r, 0, 'fl-a'], [0, r, 'fl-b'], [20 - r, 0, 'fr-a'], [20, r, 'fr-b'], [20, 10 - r, 'br-a'], [20 - r, 10, 'br-b'], [r, 10, 'bl-a'], [0, 10 - r, 'bl-b']]) {
    edges.push(line(body, `seam-${name}`, [x, y, 0], [x, y, 5]));
  }
  return edges;
}
const topLoop = ['front', 'right', 'back', 'left', 'arc-fr', 'arc-br', 'arc-bl', 'arc-fl'].map((name) => `r|top-${name}`);

test('a straight edge between square corners is a chain of one', () => {
  const edges = block();
  for (const edge of edges) assert.deepEqual(tangentChain(edges, edge.key), [edge.key], edge.key);
  assert.deepEqual(tangentChain(edges, 'nope'), [], 'an unknown edge has no chain');
});

test('a rounded rectangle outline is one chain: the whole loop, not the seams or the other loop', () => {
  const edges = roundedBlock();
  for (const key of topLoop) {
    const chain = tangentChain(edges, key);
    assert.equal(chain[0], key, 'the picked edge comes first');
    assert.deepEqual(sorted(chain), sorted(topLoop), `from ${key}`);
  }
  assert.deepEqual(sorted(tangentChain(edges, 'r|bottom-front')), sorted(topLoop.map((key) => key.replace('top-', 'bottom-'))));
  // A seam (vertical, square to both loops) stays on its own.
  assert.deepEqual(tangentChain(edges, 'r|seam-fl-a'), ['r|seam-fl-a']);
  // Samples alone (no circle data) give the same answer, whichever way each edge runs.
  assert.deepEqual(sorted(tangentChain(roundedBlock('r', { exact: false }), 'r|top-left')), sorted(topLoop));
  assert.deepEqual(sorted(tangentChain(roundedBlock('r', { exact: false }).map(reverse), 'r|top-arc-bl')), sorted(topLoop));
});

test('a tangent line, arc, line run ends at the sharp corners on either side', () => {
  // An L outline: 10 mm along x, a quarter arc of radius 5 turning up, 10 mm along y, then square corners back to the start.
  const edges = [
    line('p', 'in', [0, 0, 0], [10, 0, 0]),
    arc('p', 'bend', [10, 5, 0], 5, -Math.PI / 2, Math.PI / 2),
    line('p', 'out', [15, 5, 0], [15, 15, 0]),
    line('p', 'top', [15, 15, 0], [0, 15, 0]),
    line('p', 'side', [0, 15, 0], [0, 0, 0]),
  ];
  assert.deepEqual(sorted(tangentChain(edges, 'p|bend')), ['p|bend', 'p|in', 'p|out']);
  assert.deepEqual(sorted(tangentChain(edges, 'p|in')), ['p|bend', 'p|in', 'p|out']);
  assert.deepEqual(tangentChain(edges, 'p|top'), ['p|top']);
  // An S bend: an arc turning one way runs on tangentially into one turning the other way.
  const s = [line('s', 'in', [-10, 0, 0], [0, 0, 0]), arc('s', 'left', [0, 5, 0], 5, -Math.PI / 2, Math.PI / 2), arc('s', 'right', [10, 5, 0], 5, Math.PI, -Math.PI / 2)];
  assert.deepEqual(sorted(tangentChain(s, 's|in')), ['s|in', 's|left', 's|right']);
});

test('a full circle is a chain of one, even with a seam at its vertex', () => {
  // A cylinder's rim: a closed circle starting and ending at one vertex, where the straight side seam meets it at a right angle.
  const rim = arc('c', 'rim', [0, 0, 10], 4, 0, 2 * Math.PI);
  const edges = [rim, arc('c', 'base', [0, 0, 0], 4, 0, 2 * Math.PI), line('c', 'seam', [4, 0, 0], [4, 0, 10])];
  assert.deepEqual(tangentChain(edges, 'c|rim'), ['c|rim']);
  assert.deepEqual(tangentChain(edges, 'c|seam'), ['c|seam']);
  assert.deepEqual(tangentChain([{ ...rim, circle: undefined }], 'c|rim'), ['c|rim'], 'samples alone');
});

test('a chain never crosses to another body, even where the edges touch and run straight on', () => {
  const edges = [line('one', 'e', [0, 0, 0], [10, 0, 0]), line('two', 'e', [10, 0, 0], [20, 0, 0]), line('one', 'f', [-10, 0, 0], [0, 0, 0])];
  assert.deepEqual(sorted(tangentChain(edges, 'one|e')), ['one|e', 'one|f'], 'its own body continues');
  assert.deepEqual(tangentChain(edges, 'two|e'), ['two|e']);
  // Two touching blocks: nothing of the other block joins.
  const both = [...roundedBlock('r'), ...block('b', [20, 0, 0])];
  assert.deepEqual(sorted(tangentChain(both, 'r|top-right')), sorted(topLoop));
  assert.deepEqual(tangentChain(both, 'b|y00'), ['b|y00']);
});

test('the angle tolerance is small: a slight kink continues, a few degrees stops the chain', () => {
  const kinked = (degrees) => {
    const turn = degrees * Math.PI / 180;
    return [line('k', 'a', [0, 0, 0], [10, 0, 0]), line('k', 'b', [10, 0, 0], [10 + 10 * Math.cos(turn), 10 * Math.sin(turn), 0])];
  };
  assert.equal(CHAIN_ANGLE_DEG <= 2, true);
  assert.deepEqual(tangentChain(kinked(0.5), 'k|a'), ['k|a', 'k|b']);
  assert.deepEqual(tangentChain(kinked(5), 'k|a'), ['k|a']);
  assert.deepEqual(tangentChain(kinked(90), 'k|a'), ['k|a']);
  // The end directions themselves: a line along +x leaves its start along +x and its end along -x; a circle along its tangent.
  const along = line('k', 'x', [0, 0, 0], [10, 0, 0]);
  assert.deepEqual(edgeEnd(along, 0).direction, [1, 0, 0]);
  assert.deepEqual(edgeEnd(along, 1).direction, [-1, 0, 0]);
  const quarter = arc('k', 'q', [0, 0, 0], 5, 0, Math.PI / 2, { exact: false });
  const leaving = edgeEnd(quarter, 0).direction;
  assert.ok(Math.abs(leaving[0]) < 1e-3 && Math.abs(leaving[1] - 1) < 1e-3, `a sampled arc leaves its start along its tangent: ${leaving}`);
});
