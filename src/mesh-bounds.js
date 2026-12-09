// Bounds of a mesh's bodies, from its face records' bounds. A mesh never changes in place, so each mesh object's per-body bounds
// are worked out once (render asks for every body's bounds, and for the model's focus, on every call).
const perMesh = new WeakMap();
const boundsText = new WeakMap();

// body id -> { min, max } for `mesh`, in the order bodies first appear among its faces.
function boundsByBody(mesh) {
  let byBody = perMesh.get(mesh);
  if (byBody) return byBody;
  byBody = new Map();
  for (const face of mesh.faces ?? []) {
    let entry = byBody.get(face.body);
    if (!entry) byBody.set(face.body, entry = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    for (let axis = 0; axis < 3; axis++) {
      entry.min[axis] = Math.min(entry.min[axis], face.bounds.min[axis]);
      entry.max[axis] = Math.max(entry.max[axis], face.bounds.max[axis]);
    }
  }
  perMesh.set(mesh, byBody);
  return byBody;
}

// Union of the bounds of the named bodies' faces in a mesh (the whole mesh when none are named). Fresh arrays every call.
export function bodyBounds(mesh, ids = null) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  if (!mesh || typeof mesh !== 'object') return { min, max };
  for (const [body, entry] of boundsByBody(mesh)) {
    if (ids && !ids.includes(body)) continue;
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], entry.min[axis]);
      max[axis] = Math.max(max[axis], entry.max[axis]);
    }
  }
  return { min, max };
}

// Where construction geometry is centred and how large it is drawn for this model.
export function modelFocus(mesh) {
  if (!mesh?.bodies.length) return { focus: [0, 0, 0], size: 40 };
  const { min, max } = bodyBounds(mesh);
  return { focus: min.map((value, axis) => (value + max[axis]) / 2), size: Math.max(40, Math.hypot(...max.map((value, axis) => value - min[axis])) * 0.9) };
}

// JSON of { bodyId: bodyBounds(mesh, [bodyId]) } for every body of the mesh (the #status[data-body-bounds] hook), once per mesh.
export function bodyBoundsJson(mesh) {
  let text = boundsText.get(mesh);
  if (text === undefined) {
    text = JSON.stringify(Object.fromEntries(mesh.bodies.map(({ id }) => [id, bodyBounds(mesh, [id])])));
    boundsText.set(mesh, text);
  }
  return text;
}

// JSON of each body's exact volume as the kernel measured it ({ id: volume }; the #status[data-body-volumes] hook), once per mesh.
const volumesText = new WeakMap();
export function bodyVolumesJson(mesh) {
  let text = volumesText.get(mesh);
  if (text === undefined) {
    text = JSON.stringify(Object.fromEntries(mesh.bodies.map(({ id, volume }) => [id, volume ?? null])));
    volumesText.set(mesh, text);
  }
  return text;
}

// JSON of the exact axes of the cylindrical, conical and toroidal faces of the mesh, as the kernel reports them:
// [{ body, index, kind, point, dir, center }] (the #status[data-axial-faces] hook, read by the Align browser suite), once per mesh.
const axialText = new WeakMap();
export function axialFacesJson(mesh) {
  let text = axialText.get(mesh);
  if (text === undefined) {
    const faces = (mesh.faces ?? []).filter((face) => face.axis && ['cylinder', 'cone', 'torus'].includes(face.axis.kind) && Number.isInteger(face.index));
    text = JSON.stringify(faces.map((face) => ({ body: face.body, index: face.index, kind: face.axis.kind, point: face.axis.point, dir: face.axis.dir, center: face.center })));
    axialText.set(mesh, text);
  }
  return text;
}
