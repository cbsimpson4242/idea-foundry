// Tangent chains of faces: what a double-click on a face selects. The kernel says which faces of a body meet smoothly
// (face-adjacency-kernel.js) and answers with face indices; this file walks that adjacency and turns the indices back into the keys
// the page selects faces by. Pure: nothing here reads the DOM, the viewport or the kernel.
import { faceKey } from './face-selection.js';

// Every index reached from `starts` through `neighbours(index) -> [index]`, the starts first, then breadth first. `max` caps the
// result (Shell's Tangent Chain refuses an opening of too many faces): passing it throws `tooMany`.
export function walkAdjacency(starts, neighbours, { max = Infinity, tooMany = 'Too many faces are joined.' } = {}) {
  const found = new Set(starts);
  const queue = [...found];
  for (let at = 0; at < queue.length; at++) for (const next of neighbours(queue[at])) if (!found.has(next)) {
    found.add(next); queue.push(next);
    if (found.size > max) throw new Error(tooMany);
  }
  return queue;
}

// The keys a click would give for faces `indices` (positions in the body's exact face list, as the mesh face records' `index`) of
// `body`, among the mesh face records `faces`: in the order of `indices`, each key once (pieces of one face share it). A face with no
// record (or one without an exact index) is left out. -> [key]
export function faceChainKeys(faces, body, indices) {
  const byIndex = new Map();
  for (const face of faces ?? []) {
    if (face.body !== body || !Number.isInteger(face.index)) continue;
    const key = faceKey(face);
    if (key) byIndex.set(face.index, [...(byIndex.get(face.index) ?? []), key]);
  }
  return [...new Set((indices ?? []).flatMap((index) => byIndex.get(index) ?? []))];
}
