// Thin boundary lines for the faces a fillet or chamfer made.
//
// The viewport draws a dark line wherever neighbouring triangles turn by more than a crease angle, so a
// chamfer shows its edges but a fillet, which blends smoothly into both of its neighbours, shows none: the
// curved face and the flat face next to it run into each other and the flat face's extent is hard to see.
// This draws the boundary of every rounded face as well, taken from the triangles of the face itself
// (so the line lies exactly on the displayed surface), which outlines the blend and the face that is left.
// Pure maths over the kernel mesh; no three.js.
const QUANTUM = 1e5;

// -> Float32Array of line segments [x0, y0, z0, x1, y1, z1, ...] along the border of each face of a round.
export function roundOutlineSegments(mesh) {
  const output = [];
  if (!mesh?.faces?.length) return new Float32Array(0);
  const { vertices, triangles } = mesh;
  const at = (index) => [vertices[index * 3], vertices[index * 3 + 1], vertices[index * 3 + 2]];
  const place = (index) => `${Math.round(vertices[index * 3] * QUANTUM)},${Math.round(vertices[index * 3 + 1] * QUANTUM)},${Math.round(vertices[index * 3 + 2] * QUANTUM)}`;
  for (const face of mesh.faces) {
    if (!face.round) continue;
    // An edge used by one triangle of the face is on its border. Two border edges lying on the same line are the two
    // sides of a seam (a face wrapped round a cylinder meets itself there), which is not an edge of the model.
    const uses = new Map();
    for (let triangle = face.start; triangle < face.start + face.count; triangle++) {
      const corners = [triangles[triangle * 3], triangles[triangle * 3 + 1], triangles[triangle * 3 + 2]];
      for (let side = 0; side < 3; side++) {
        const from = corners[side];
        const to = corners[(side + 1) % 3];
        const key = from < to ? `${from}|${to}` : `${to}|${from}`;
        const entry = uses.get(key);
        if (entry) entry.count++;
        else uses.set(key, { from, to, count: 1 });
      }
    }
    const lines = new Map();
    for (const { from, to, count } of uses.values()) {
      if (count !== 1) continue;
      const a = place(from);
      const b = place(to);
      if (a === b) continue;
      const key = a < b ? `${a}>${b}` : `${b}>${a}`;
      const line = lines.get(key);
      if (line) line.seam = true;
      else lines.set(key, { from, to, seam: false });
    }
    for (const { from, to, seam } of lines.values()) {
      if (!seam) output.push(...at(from), ...at(to));
    }
  }
  return new Float32Array(output);
}
