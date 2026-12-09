// Kernel-side helpers for reference geometry (runs in the OCCT worker): the axis surface of a curved face, reported with every face
// record so construction axes and points can be made from any cylinder, cone, torus or sphere; and the check that a decal's face
// still exists on its body (a decal is display only, but a face that has gone is a repairable timeline error, never a decal
// silently painted somewhere else).
import { isDisplayFeature, isDecal } from './display-features.js';
import { frameOf } from './frames.js';

export { isDisplayFeature };

const tuple = (value) => { try { return [value.X(), value.Y(), value.Z()]; } finally { value.delete(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(...a);
const unit = (a) => a.map((value) => value / norm(a));

function frame(position) {
  const location = position.Location(), direction = position.Direction(), x = position.XDirection();
  try { return { point: tuple(location), dir: unit(tuple(direction)), xdir: unit(tuple(x)) }; } finally { position.delete(); }
}
// { kind: 'cylinder' | 'cone' | 'torus' | 'sphere', point, dir, xdir, radius? } for an analytic surface of revolution, else null.
// Cylinder: a point on the axis and the radius. Cone: the apex. Torus: the centre, radius the major radius. Sphere: the centre.
export function surfaceAxis(face) {
  const kind = { CYLINDRE: 'cylinder', CONE: 'cone', TORUS: 'torus', SPHERE: 'sphere' }[face.geomType];
  if (!kind) return null;
  let surface = null;
  try {
    surface = face.surface;
    const adaptor = surface.wrapped;
    if (kind === 'cylinder') { const g = adaptor.Cylinder(); try { return { kind, ...frame(g.Position()), radius: g.Radius() }; } finally { g.delete(); } }
    if (kind === 'cone') {
      const g = adaptor.Cone();
      try { const axis = frame(g.Position()); const apex = g.Apex(); try { return { kind, ...axis, point: tuple(apex) }; } catch { return { kind, ...axis }; } } finally { g.delete(); }
    }
    if (kind === 'torus') { const g = adaptor.Torus(); try { return { kind, ...frame(g.Position()), radius: g.MajorRadius() }; } finally { g.delete(); } }
    const g = adaptor.Sphere();
    try { const { point, dir, xdir } = frame(g.Position()); return { kind, point, dir, xdir, radius: g.Radius() }; } finally { g.delete(); }
  } catch {
    return null;
  } finally {
    try { surface?.delete(); } catch { /* already freed */ }
  }
}

// Throws (with the feature id, so the timeline marks the decal for repair) when a decal's face is no longer on its body.
export function checkDisplayFeature(feature, bodies) {
  if (!isDecal(feature)) return;
  const failure = (message) => Object.assign(new Error(message), { featureId: feature.id });
  const body = bodies.find((item) => item.id === feature.target.body);
  if (!body?.shape) throw failure(`The body this decal is on (${feature.target.body}) no longer exists.`);
  if (!findDecalFace(feature, body.shape)) throw failure('The face this decal is applied to no longer exists. Edit the decal and pick its face again.');
}
// Is there a face of the shape in the decal's resolved plane (flat) or on its resolved cylinder?
export function findDecalFace(feature, shape) {
  const faces = shape.faces;
  try {
    return faces.some((face) => {
      if (feature.plane) {
        if (face.geomType !== 'PLANE') return false;
        const { normal: n, origin } = planeFrame(feature.plane);
        const normal = face.normalAt(); const center = face.center;
        try { return dot(normal.toTuple(), n) >= 1 - 1e-7 && Math.abs(dot(sub(center.toTuple(), origin), n)) <= 1e-5; } catch { return false; } finally { normal.delete(); center.delete(); }
      }
      const axis = surfaceAxis(face);
      if (axis?.kind !== 'cylinder') return false;
      const { point, dir, radius } = feature.cylinder;
      return norm(cross(axis.dir, dir)) <= 1e-7 && norm(cross(sub(axis.point, point), dir)) <= 1e-5 && Math.abs(axis.radius - radius) <= 1e-6 * Math.max(1, radius);
    });
  } finally {
    faces.forEach((face) => { try { face.delete(); } catch { /* already freed */ } });
  }
}
const planeFrame = (plane) => frameOf(plane);
