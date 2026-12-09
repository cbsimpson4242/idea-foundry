// Hidden bodies and picking: the one rule every pick in the main viewport follows. A body hidden by its Browser eye, V, the body
// menu or a hidden component (component-model.js hiddenBodySet) is as if it were not in the viewport: no click, hover, box,
// double-click, context menu, Measure, Section Analysis or command pick can meet it, its faces, edges or vertices, and it occludes
// nothing (a ray, the hidden-from-view test and every snap pass through it). The viewport applies it to everything it picks on:
// the displayed mesh, the body pick mesh a command picks its input on, and every list of edge or point records it is handed.
// The accepted document is never changed. Pure, no DOM.
import { hiddenBodySet } from './component-model.js';
import { filterMeshBodies } from './display-mesh.js';

const NONE = new Set();

// The hidden ids among every body of `meshes` (any of them may be null): the accepted model, the one shown and a command's input
// model may each hold bodies the others do not.
export function hiddenPickBodies(assembly, ...meshes) {
  const ids = new Set();
  for (const mesh of meshes) for (const body of mesh?.bodies ?? []) ids.add(body.id);
  return ids.size && assembly ? hiddenBodySet(assembly, [...ids]) : NONE;
}
// Whether a pick may meet `body`. Records without a body (the origin, construction geometry, joint origins) are never hidden.
export const bodyPickable = (hidden, body) => body == null || !hidden?.has(body);
const holds = (mesh, hidden) => mesh.bodies?.some((body) => hidden.has(body.id)) || mesh.faces?.some((face) => hidden.has(face.body)) ||
  mesh.edges?.some((edge) => hidden.has(edge.body)) || mesh.selectionEdges?.some((edge) => hidden.has(edge.body));
// `mesh` without the hidden bodies; the same object when it holds none (so a pick index or projection kept for it stays valid), null
// when every body is hidden.
export function pickableMesh(mesh, hidden) {
  if (!mesh || !hidden?.size || !holds(mesh, hidden)) return mesh;
  return filterMeshBodies(mesh, hidden);
}
// Records ({ body, ... }: edges, vertices, snap candidates) a pick may meet; the same list when none is hidden.
export function pickableRecords(records, hidden) {
  if (!records?.length || !hidden?.size) return records;
  return records.some((record) => !bodyPickable(hidden, record.body)) ? records.filter((record) => bodyPickable(hidden, record.body)) : records;
}
// The body a face, edge or vertex selection key belongs to: every such key starts with `body|` (face-selection.js faceKey,
// round.js edgeKey, selection.js vertexKey).
export const keyBody = (key) => (typeof key === 'string' && key.includes('|') ? key.slice(0, key.indexOf('|')) : null);
// A selection ({ bodies, faces, edges, vertices }: body ids and face, edge, vertex keys; any may be missing) without anything of a
// hidden body. Lists that lose nothing are returned as they were.
export function pickableSelection(selection, hidden) {
  if (!hidden?.size) return selection;
  const keep = (list, bodyOf) => (list && list.some((item) => !bodyPickable(hidden, bodyOf(item))) ? list.filter((item) => bodyPickable(hidden, bodyOf(item))) : list);
  const out = { ...selection };
  if (selection.bodies) out.bodies = keep(selection.bodies, (id) => id);
  for (const kind of ['faces', 'edges', 'vertices']) if (selection[kind]) out[kind] = keep(selection[kind], keyBody);
  return out;
}
