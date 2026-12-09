// Shared by the instant-preview proxy tests: volumes of triangle meshes and of a proxy's drawn surface.

// Signed volume of a closed indexed triangle mesh (outward winding): the divergence theorem over its triangles.
export function meshVolume(mesh) {
  const v = mesh.vertices, t = mesh.triangles;
  let sum = 0;
  for (let at = 0; at < t.length; at += 3) sum += tripleAt(v, t[at] * 3, t[at + 1] * 3, t[at + 2] * 3);
  return sum / 6;
}
// The same over a proxy surface's flat triangle list (`positions`, three points per triangle).
export function surfaceVolume(positions) {
  let sum = 0;
  for (let at = 0; at < positions.length; at += 9) sum += tripleAt(positions, at, at + 3, at + 6);
  return sum / 6;
}
const tripleAt = (v, a, b, c) => v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);

export const extent = (vertices) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < vertices.length; at += 3) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], vertices[at + axis]); max[axis] = Math.max(max[axis], vertices[at + axis]); }
  return { min, max };
};
