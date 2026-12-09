// A mesh as the viewport should show it when whole bodies are temporarily or component-hidden. Everything the viewport derives from the
// mesh (triangles drawn, hit-tested, depth-tested, snapped to, edge lines, face records) comes from the filtered mesh, so a hidden body
// cannot be drawn, picked, measured through or snapped to. The accepted document is never changed.
const cache = new WeakMap();
export function filterMeshBodies(mesh, hidden) {
  if (!mesh || !hidden?.size) return mesh;
  const key = [...hidden].sort().join('\u0001');
  let byKey = cache.get(mesh);
  if (!byKey) cache.set(mesh, byKey = new Map());
  if (byKey.has(key)) return byKey.get(key);
  const faces = [];
  const kept = [];
  let count = 0;
  for (const face of mesh.faces) {
    if (hidden.has(face.body)) continue;
    kept.push(mesh.triangles.subarray(face.start * 3, (face.start + face.count) * 3));
    faces.push({ ...face, start: count });
    count += face.count;
  }
  if (!faces.length) { byKey.set(key, null); return null; }
  const triangles = new Uint32Array(count * 3);
  let offset = 0;
  for (const part of kept) { triangles.set(part, offset); offset += part.length; }
  const filtered = {
    ...mesh, triangles, faces, edges: mesh.edges.filter((edge) => !hidden.has(edge.body)),
    ...(mesh.selectionEdges ? { selectionEdges: mesh.selectionEdges.filter(edge => !hidden.has(edge.body)) } : {}),
    cosmeticThreads: mesh.cosmeticThreads?.filter(t=>!hidden.has(t.body)),
    bodies: mesh.bodies.filter((body) => !hidden.has(body.id)),
  };
  filtered.volume = filtered.bodies.reduce((sum, body) => sum + (body.volume ?? 0), 0);
  byKey.set(key, filtered);
  return filtered;
}
