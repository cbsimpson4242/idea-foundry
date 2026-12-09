// Turns what is under the pointer (or inside a dragged rectangle) into selection candidates and box items.
// The viewport does the projecting and occlusion testing; selection.js decides what to choose. `viewport` is any
// object with the methods used below, so the whole thing is exercised with a stub in node.
import { faceKey } from './face-selection.js';
import { componentRows, ownerOf, ROOT } from './component-model.js';
import { boxKind, boxPartKinds, kindEnabled, vertexRecords, selectableEdges } from './selection.js';

export const VERTEX_PICK_PX = 7;
export const EDGE_PICK_PX = 7;
export const ROUND_FACE_EDGE_PICK_PX = 3;
export const SKETCH_PICK_PX = 6;
const SAMPLES = 12;
const EDGE_SAMPLES = 5; // points along an edge or sketch curve that a box tests for being hidden

// The nearest point of a world polyline to the pointer: { distance (px), world }. `at` is { x, y } in container pixels.
export function nearestOnPolyline(viewport, points, at) {
  let best = null;
  let previous = viewport.project(points[0]);
  for (let index = 1; index < points.length; index++) {
    const current = viewport.project(points[index]);
    if (previous.visible && current.visible) {
      const dx = current.x - previous.x;
      const dy = current.y - previous.y;
      const squared = dx * dx + dy * dy;
      const t = squared < 1e-9 ? 0 : Math.max(0, Math.min(1, ((at.x - previous.x) * dx + (at.y - previous.y) * dy) / squared));
      const distance = Math.hypot(at.x - (previous.x + dx * t), at.y - (previous.y + dy * t));
      if (!best || distance < best.distance) best = { distance, world: points[index - 1].map((value, axis) => value + (points[index][axis] - value) * t) };
    }
    previous = current;
  }
  return best;
}

// Every candidate under the pointer for the enabled kinds. `stack` also lists the surfaces behind the front one.
// `at` = { clientX, clientY, x, y } (client pixels for rays, container pixels for projected geometry).
export function gatherCandidates({ viewport, mesh, assembly, sketch = [], options, at, stack = false }) {
  const out = [];
  const through = options.through || stack;
  const hits = viewport.pickFaceStack(at.clientX, at.clientY);
  const front = hits[0]?.face ?? null;
  for (const { face, distance } of stack ? hits : hits.slice(0, 1)) {
    out.push({ kind: 'face', key: faceKey(face), depth: distance, face });
    out.push({ kind: 'body', key: face.body, depth: distance });
    const owner = assembly ? ownerOf(assembly, face.body) : null;
    if (owner && owner.id !== ROOT) out.push({ kind: 'component', key: owner.id, depth: distance });
  }
  // Both lists belong to the mesh (vertexRecords is kept per mesh), so the viewport keeps their projections for the view (`stable`).
  const edges = selectableEdges(mesh);
  if (kindEnabled(options, 'vertex') && edges.length) {
    for (const found of viewport.pickPoints(vertexRecords(mesh), at.clientX, at.clientY, VERTEX_PICK_PX, { through, stable: true })) {
      out.push({ kind: 'vertex', key: found.key, depth: found.depth, distance: found.distance, point: found.point, body: found.body });
    }
  }
  if (kindEnabled(options, 'edge') && edges.length) {
    const radius = !stack && front?.round ? ROUND_FACE_EDGE_PICK_PX : EDGE_PICK_PX;
    for (const { record, depth, distance } of viewport.pickEdges(edges, at.clientX, at.clientY, radius, { through, stable: true })) {
      out.push({ kind: 'edge', key: record.key, depth, distance, record });
    }
  }
  if (kindEnabled(options, 'sketch')) {
    for (const curve of sketch) {
      const near = nearestOnPolyline(viewport, curve.points, at);
      if (!near || near.distance > SKETCH_PICK_PX) continue;
      if (!through && viewport.pointHidden(near.world)) continue;
      out.push({ kind: 'sketch', key: curve.key, depth: viewport.cameraDistance(near.world), distance: near.distance, sketch: curve.sketch });
    }
  }
  return out;
}

// Face records of the given bodies, for tinting a whole body (hover) or a component's bodies.
export const facesOfBodies = (mesh, bodies) => {
  const wanted = new Set(bodies);
  return (mesh?.faces ?? []).filter((face) => wanted.has(face.body));
};

const boundsOf = (parts) => {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { pts } of parts) {
    for (const p of pts) {
      if (!p) { bounds.unprojectable = true; continue; }
      if (p.x < bounds.minX) bounds.minX = p.x;
      if (p.x > bounds.maxX) bounds.maxX = p.x;
      if (p.y < bounds.minY) bounds.minY = p.y;
      if (p.y > bounds.maxY) bounds.maxY = p.y;
    }
  }
  return bounds;
};
// A bounding box with an unprojectable point cannot prove a window contains the item, so that item has no shortcut.
const withBounds = (item) => {
  const bounds = boundsOf(item.parts);
  if (!bounds.unprojectable && Number.isFinite(bounds.minX)) item.bounds = bounds;
  else if (!Number.isFinite(bounds.minX)) item.bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  return item;
};
const evenly = (list, count) => {
  if (list.length <= count) return list;
  const step = list.length / count;
  return Array.from({ length: count }, (_, at) => list[Math.floor(at * step)]);
};

// Points spread along a world polyline ([[x, y, z], ...]) at the middles of `count` equal lengths, never at its ends: an edge's
// end is a corner it shares with edges that may be in plain view, so an end says nothing about whether this edge is hidden.
export function polylineSamples(points, count = EDGE_SAMPLES) {
  if (points.length < 2) return points.slice();
  const lengths = [0];
  for (let at = 1; at < points.length; at++) lengths.push(lengths[at - 1] + Math.hypot(...points[at].map((value, axis) => value - points[at - 1][axis])));
  const total = lengths.at(-1);
  if (!(total > 0)) return [points[0]];
  const out = [];
  let at = 1;
  for (let step = 0; step < count; step++) {
    const want = total * (step + 0.5) / count;
    while (at < points.length - 1 && lengths[at] < want) at++;
    const span = lengths[at] - lengths[at - 1];
    const t = span > 0 ? (want - lengths[at - 1]) / span : 0;
    out.push(points[at - 1].map((value, axis) => value + (points[at][axis] - value) * t));
  }
  return out;
}
const triples = (flat) => Array.from({ length: Math.floor(flat.length / 3) }, (_, at) => [flat[at * 3], flat[at * 3 + 1], flat[at * 3 + 2]]);

// Prepared items for a rectangle selection (see boxSelect in selection.js). While a box takes whole bodies (boxKind): one item
// per body, plus one per component when it is to take components, and nothing else. With Bodies and Components both off: one item
// per face, edge, vertex and sketch curve of the enabled kinds only (boxPartKinds), keyed exactly as a click picks them.
export function gatherBoxItems({ viewport, mesh, assembly, sketch = [], options }) {
  const items = [];
  const kind = boxKind(options);
  const partKinds = kind ? [] : boxPartKinds(options);
  if (!kind && !partKinds.length) return items;
  const projected = (point) => { const screen = viewport.project(point); return screen.visible ? { x: screen.x, y: screen.y } : null; };
  if (kind && !mesh?.faces?.length) return items;
  const vertices = mesh?.vertices;
  const cache = new Map();
  const screenOf = (vertex) => {
    if (!cache.has(vertex)) cache.set(vertex, projected([vertices[vertex * 3], vertices[vertex * 3 + 1], vertices[vertex * 3 + 2]]));
    return cache.get(vertex);
  };
  const triangle = (index) => [0, 1, 2].map((corner) => mesh.triangles[index * 3 + corner]);
  const partOf = (index) => ({ type: 'tri', pts: triangle(index).map(screenOf) });
  const centroid = (index) => {
    const ids = triangle(index);
    return [0, 1, 2].map((axis) => (vertices[ids[0] * 3 + axis] + vertices[ids[1] * 3 + axis] + vertices[ids[2] * 3 + axis]) / 3);
  };
  const hiddenOver = (triangles) => () => evenly(triangles, SAMPLES).every((index) => viewport.pointHidden(centroid(index)));
  // Sub-objects: a sketch-only document has curves (and perhaps edges) to box but no faces.
  if (!kind) return [...partItems({ viewport, mesh, partKinds, projected, partOf, centroid }), ...(partKinds.includes('sketch') ? sketchItems(viewport, sketch, projected) : [])];
  const groups = new Map();
  // A hidden body is not in the viewport (hidden-pick.js): a box never takes it.
  const pickable = (body) => viewport.bodyPickable?.(body) !== false;
  for (const face of mesh.faces) {
    if (!pickable(face.body)) continue;
    if (!groups.has(face.body)) groups.set(face.body, []);
    const list = groups.get(face.body);
    for (let index = face.start; index < face.start + face.count; index++) list.push(index);
  }
  for (const [key, triangles] of groups) {
    items.push(withBounds({ kind: 'body', key, parts: triangles.map(partOf), hidden: hiddenOver(triangles) }));
  }
  if (kind === 'component' && assembly) {
    for (const row of componentRows(assembly, [...groups.keys()])) {
      if (row.id !== ROOT && row.bodies.length) items.push({ kind: 'component', key: row.id, parts: [], members: row.bodies });
    }
  }
  return items;
}
// Faces, edges and vertices of the mesh, for the enabled kinds only. Hidden means what it means to a click: behind the model from
// this view (pointHidden, as for bodies; a back-facing face is behind its own body), or cut away by a section analysis, which also
// takes whole bodies out of picking (the viewport's pickFaceStack, pickEdges and pickPoints skip both). A hidden body's parts are
// never items (bodyVisible is false for it, hidden-pick.js).
function partItems({ viewport, mesh, partKinds, projected, partOf, centroid }) {
  const items = [];
  const cut = (point) => viewport.pointVisible?.(point) === false;
  const hiddenAt = (point) => cut(point) || viewport.pointHidden(point);
  const shown = (body) => viewport.bodyVisible?.(body) !== false;
  if (partKinds.includes('face')) {
    // Coplanar pieces of one face share its key and are one entity, as in pickFaceStack.
    const groups = new Map();
    for (const face of mesh?.faces ?? []) {
      if (!shown(face.body)) continue;
      const key = faceKey(face);
      if (!groups.has(key)) groups.set(key, []);
      const list = groups.get(key);
      for (let index = face.start; index < face.start + face.count; index++) list.push(index);
    }
    for (const [key, triangles] of groups) {
      items.push(withBounds({ kind: 'face', key, parts: triangles.map(partOf), hidden: () => evenly(triangles, SAMPLES).every((index) => hiddenAt(centroid(index))) }));
    }
  }
  if (partKinds.includes('edge')) {
    for (const record of selectableEdges(mesh)) {
      if (!shown(record.body) || !(record.points?.length >= 6)) continue;
      const points = triples(record.points);
      items.push(withBounds({ kind: 'edge', key: record.key, parts: [{ type: 'line', pts: points.map(projected) }], hidden: () => polylineSamples(points).every(hiddenAt) }));
    }
  }
  if (partKinds.includes('vertex')) {
    for (const vertex of vertexRecords(mesh)) {
      if (shown(vertex.body)) items.push(withBounds({ kind: 'vertex', key: vertex.key, parts: [{ type: 'point', pts: [projected(vertex.point)] }], hidden: () => hiddenAt(vertex.point) }));
    }
  }
  return items;
}
// Sketch curves ({ key, points: [[x, y, z], ...] }, as gatherCandidates takes them), hidden as for a click: behind the model.
function sketchItems(viewport, sketch, projected) {
  return sketch.filter((curve) => curve.points?.length).map((curve) => withBounds({
    kind: 'sketch', key: curve.key, parts: [{ type: 'line', pts: curve.points.map(projected) }],
    hidden: () => polylineSamples(curve.points).every((point) => viewport.pointHidden(point)),
  }));
}
