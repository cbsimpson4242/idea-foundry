// The kernel's lookup of a named Move, Align or construction reference (reference-names-kernel.js namedItem), on a body made here with
// face names of its own: an error inside the lookup takes the strict rule of a named reference (taken only where the item at its
// stored index is still exactly as stored, else the repairable error), never today's guard; the part of the edge table a lookup reads
// finds what the whole table finds; and whether a body has names in the view a stored face name is read against counts the views
// faceCandidates reads, so a marked name does not count the earlier view's names.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { makeBox, makeCylinder } from 'replicad';
import { initializeKernel } from '../src/kernel.js';
import { computeEdgeTable } from '../src/edge-table-kernel.js';
import { namedItem } from '../src/reference-names-kernel.js';
import { faceNamesInView, refreshStep } from '../src/face-names-kernel.js';
import { faceCandidates, faceNameIndex, namedReferences } from '../src/face-names.js';
import { EARLIER_ONLY, edgeNamesWithPrior } from '../src/topology-names.js';
import { failOnLookupErrors, takeLookupErrors } from './lookup-error-helpers.js';

failOnLookupErrors();
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// A 20 x 10 x 10 block whose faces are named `b1:f<i>` by their index, and its whole edge table.
function namedBlock() {
  const shape = makeBox([0, 0, 0], [20, 10, 10]);
  const table = computeEdgeTable(shape);
  const sets = Array.from({ length: table.faceCount }, (_, index) => [`b1:f${index}`]);
  const body = { id: 'b1', shape, names: { hash: shape.hashCode, faces: sets } };
  const { names } = edgeNamesWithPrior(table.roundable.map((item) => ({ m: item.m, faces: item.faceIndices })), sets);
  // Rotate's axis on each straight edge, as a pick stores it: the edge index, the edge count, its line, its name.
  const axes = table.roundable.map((item, at) => {
    const row = table.edges[item.edge];
    const [start, end] = row.sa ? [row.a, row.b] : [row.b, row.a];
    const length = Math.hypot(...end.map((value, axis) => value - start[axis]));
    return { kind: 'edge', body: 'b1', edge: item.edge, n: table.edgeCount, at: { point: [...row.m], dir: end.map((value, axis) => (value - start[axis]) / length) }, name: names[at], straight: true };
  });
  return { shape, table, body, axes };
}
const moveOf = (axis) => ({ id: 'f9', type: 'move', bodies: ['mb'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis, angle: 30 });
const itemOf = (axis) => namedReferences(moveOf(axis)).find((ref) => ref.kind === 'item');
const tableOf = (body, only) => computeEdgeTable(body.shape, { only });
// An edge table that throws the first time it is asked (the lookup), then serves the stored edge's row.
const failingOnce = () => { let failed = false; return (body, only) => { if (!failed) { failed = true; throw new Error('lookup failed'); } return tableOf(body, only); }; };
const GONE = /^The edge on b1 that this step references no longer exists\. Edit the step and select it again\.$/;
// The injected error was reported, once per lookup that threw (`count`), and nothing else was.
const reported = (count, error) => {
  const { count: taken, messages } = takeLookupErrors();
  assert.equal(taken, count, messages.join('\n'));
  for (const message of messages) assert.match(message, new RegExp(`^Named reference lookup \\(.*\\): ${error}$`));
};

test('found where it was stored: the reference stays; stored on another index, the name moves it onto its edge', () => {
  const { body, axes } = namedBlock();
  assert.deepEqual(namedItem([body], itemOf(axes[0]), tableOf), { fields: { edge: axes[0].edge, n: axes[0].n, at: axes[0].at }, still: true });
  const elsewhere = { ...axes[0], edge: axes[1].edge, at: axes[1].at };
  const found = namedItem([body], itemOf(elsewhere), tableOf);
  assert.equal(found.still, false);
  assert.equal(found.fields.edge, axes[0].edge, 'on the named edge');
});

test('an error inside the lookup: taken only where the stored index still holds the item exactly as stored, else the repairable error', () => {
  const { body, axes } = namedBlock();
  // Still exactly as stored: taken as it is.
  assert.deepEqual(namedItem([body], itemOf(axes[0]), failingOnce()), { fields: {}, still: true });
  reported(1, 'lookup failed');
  // The stored index holds another edge (the name would have moved it): refused, never that edge, never moved.
  const elsewhere = { ...axes[0], edge: axes[1].edge, at: axes[0].at };
  assert.match(namedItem([body], itemOf(elsewhere), failingOnce()).refused, GONE);
  reported(1, 'lookup failed');
  // The stored index's edge is not where it was stored (today's guard would take it, the count being unchanged): refused.
  const moved = { ...axes[0], at: { point: axes[0].at.point.map((value) => value + 1), dir: axes[0].at.dir } };
  assert.match(namedItem([body], itemOf(moved), failingOnce()).refused, GONE);
  reported(1, 'lookup failed');
  // The table cannot be had at all (a body not read before): refused.
  const fresh = namedBlock();
  assert.match(namedItem([fresh.body], itemOf(fresh.axes[0]), () => { throw new Error('no table'); }).refused, GONE);
  reported(2, 'no table'); // the lookup and the strict rule's reading of the stored edge
  // A construction snapshot: not taken at all (its strict rule).
  const snapshot = { id: 'f9', type: 'axis', method: 'axisEdge', edge: { segment: { a: [0, 0, 0], b: [20, 0, 0] } }, refNames: { edge: { body: 'b1', name: axes[0].name } } };
  const item = namedReferences(snapshot).find((ref) => ref.kind === 'item');
  assert.match(namedItem([body], item, () => { throw new Error('no table'); }).refused, /^The straight edge on b1 that this step references no longer exists\./);
  reported(1, 'no table');
});

test('refreshStep: a named item whose finder throws refuses the step; it is never left to today\'s guard', () => {
  const { body, axes } = namedBlock();
  const result = refreshStep(moveOf(axes[0]), [body], [], { namedItem: () => { throw new Error('lookup failed'); } });
  assert.match(result?.refused ?? '', GONE);
  reported(1, 'lookup failed');
});

test('the part of the edge table a lookup reads finds the same edge as the whole table, for every edge\'s name', () => {
  const { body, table, axes } = namedBlock();
  const whole = (wholeBody) => () => computeEdgeTable(wholeBody.shape);
  for (const axis of axes) {
    // A fresh body record each time (the lookups are kept per shape).
    const part = namedItem([{ ...body, shape: body.shape.clone() }], itemOf(axis), tableOf);
    const all = namedItem([{ ...body, shape: body.shape.clone() }], itemOf(axis), whole(body));
    assert.deepEqual(part, all);
    assert.equal(part.fields.n, table.edgeCount, 'the body\'s edge count, not the part\'s');
  }
});

test('faceNamesInView reads the views faceCandidates reads: the earlier view counts for an unmarked name only', () => {
  // A body whose faces carry names of the earlier view alone.
  const sets = [[`b1:+n${EARLIER_ONLY}`], [`b1:-n${EARLIER_ONLY}`], null];
  const shape = { hashCode: 7 };
  const body = { id: 'b1', shape, names: { hash: 7, faces: sets } };
  const index = faceNameIndex(sets);
  for (const name of [{ faces: ['b1:+n'] }, { faces: ['b1:+n'], full: true }, { faces: ['b1:+n'], full: 23 }]) {
    const candidates = faceCandidates(name, index, () => [0, 0, 0]);
    assert.equal(faceNamesInView(body, name), Boolean(candidates), JSON.stringify(name));
  }
  assert.equal(faceNamesInView(body, { faces: ['b1:+n'] }), true, 'unmarked: the earlier view\'s names');
  assert.equal(faceNamesInView(body, { faces: ['b1:+n'], full: true }), false, 'marked: none in its view, so today\'s guard decides');
});

test('a part of the edge table holds the whole table\'s records of its edges, in its order, and the rows asked for', () => {
  const plate = (() => {
    let shape = makeBox([0, 0, 0], [40, 30, 6]);
    for (const [x, y] of [[8, 8], [20, 15], [32, 22]]) shape = shape.cut(makeCylinder(2, 20, [x, y, -5]));
    return shape;
  })();
  const shapes = {
    block: makeBox([0, 0, 0], [20, 10, 10]),
    plate,
    cylinder: makeCylinder(5, 10),
    filleted: makeBox([0, 0, 0], [20, 10, 10]).fillet(1, (edge) => edge.inDirection('Z')),
    fused: makeBox([0, 0, 0], [10, 10, 10]).fuse(makeBox([5, 5, 5], [15, 15, 15])),
  };
  const strip = ({ points: _points, ...row }) => row;
  let compared = 0;
  for (const [label, shape] of Object.entries(shapes)) {
    const whole = computeEdgeTable(shape);
    const faces = Array.from({ length: whole.faceCount }, (_, index) => index);
    const subsets = [new Set(), new Set([0]), new Set([faces.length - 1]), new Set(faces.filter((index) => index % 2)), new Set(faces)];
    const asks = [
      ...subsets.map((set) => ({ faces: set })),
      ...faces.slice(0, 6).flatMap((first) => faces.slice(0, 6).map((second) => ({ pairs: [[new Set([first]), new Set([second])]] }))),
      { pairs: [[new Set(faces.filter((index) => index % 2)), new Set(faces.filter((index) => !(index % 2)))]] },
    ];
    for (const only of asks) {
      const rows = new Set([0, whole.edgeCount - 1, Math.floor(whole.edgeCount / 2)]);
      const part = computeEdgeTable(shape, { only: { ...only, edges: rows } });
      const takes = (indices) => (only.faces ? indices.some((index) => only.faces.has(index))
        : only.pairs.some(([first, second]) => (first.has(indices[0]) && second.has(indices[1])) || (second.has(indices[0]) && first.has(indices[1]))));
      const want = whole.roundable.filter((item) => takes(item.faceIndices));
      assert.deepEqual(part.roundable, want, `${label}: ${JSON.stringify(only, (key, value) => (value instanceof Set ? [...value] : value))}`);
      assert.equal(part.partial, true);
      assert.deepEqual([part.faceCount, part.edgeCount, part.edges.length], [whole.faceCount, whole.edgeCount, whole.edgeCount]);
      const read = new Set([...want.map((item) => item.edge), ...rows]);
      part.edges.forEach((row, index) => assert.ok(row === undefined || read.has(index), `${label}: only the rows asked for`));
      for (const index of read) assert.deepEqual(part.edges[index], strip(whole.edges[index]), `${label}: the row of edge ${index}`);
      compared++;
    }
  }
  assert.ok(compared > 150);
});
