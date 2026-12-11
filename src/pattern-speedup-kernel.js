// Speed Up Pattern, the exact half (pattern-speedup.js has the pure half): the signature of a build, measured on its exact OCCT
// bodies, never on a display mesh, and the check of a candidate document against the document as it is. kernel.js
// (createDocumentEvaluator().patternSpeedup) supplies the builds; this module only measures and compares them.
import { getOC } from 'replicad';
import { isValidShape } from './face-ops-kernel.js';
import { speedupVerdict } from './pattern-speedup.js';

const free = (items) => { for (const item of items) { try { item?.delete?.(); } catch { /* already freed */ } } };
// Mass (volume or area) and centre of mass of a shape: VolumeProperties for a solid, SurfaceProperties for a face or a surface body.
function properties(shape, surface) {
  const oc = getOC(), props = new oc.GProp_GProps();
  try {
    if (surface) oc.BRepGProp.SurfaceProperties(shape.wrapped, props, false, false);
    else oc.BRepGProp.VolumeProperties(shape.wrapped, props, false, false, false);
    const c = props.CentreOfMass();
    try { return { mass: props.Mass(), center: [c.X(), c.Y(), c.Z()] }; } finally { c.delete(); }
  } finally { props.delete(); }
}
function bounds(shape) {
  const box = shape.boundingBox; // replicad: BRepBndLib::AddOptimal on the exact geometry, without triangulation or tolerances
  try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); }
}
// One body's signature (pattern-speedup.js describes it).
function bodySignature(body) {
  if (!body.shape) return { id: body.id, kind: 'mesh', vertices: body.meshData?.vertices?.length ?? 0, triangles: body.meshData?.triangles?.length ?? 0 };
  const surface = body.kind === 'surface';
  const whole = properties(body.shape, surface);
  const faces = body.shape.faces;
  let edges = [];
  try {
    edges = body.shape.edges;
    const surfaceArea = surface ? whole.mass : faces.reduce((sum, face) => sum + properties(face, true).mass, 0);
    return {
      id: body.id, kind: body.kind ?? 'solid', valid: isValidShape(body.shape),
      volume: surface ? 0 : whole.mass, area: surfaceArea, center: whole.center, bounds: bounds(body.shape),
      faces: faces.map((face) => { const { mass, center } = properties(face, true); return { type: face.geomType, center, area: mass }; }),
      edges: edges.length,
    };
  } finally { free(faces); free(edges); }
}
// The signature of a build's bodies, in document order. `reuse(body)` may give a body of the other build whose shape is the very same
// exact shape (a shared checkpoint): its signature is then copied rather than measured again.
export function exactSignature(bodies, reuse = null) {
  return bodies.map((body) => reuse?.(body) ?? bodySignature(body));
}
// A build's reports as plain data: sketch projections (re-projected sketch geometry), joint and Boundary Fill reports.
const plain = (map) => Object.fromEntries([...(map ?? new Map())].map(([id, value]) => [id, structuredClone(value)]));
export const buildReports = ({ projected, joints, boundary }) => ({
  projections: Object.fromEntries([...(projected ?? new Map())].map(([id, sketch]) => [id, structuredClone({ points: sketch.points, entities: sketch.entities, constraints: sketch.constraints, projections: sketch.projections })])),
  joints: plain(joints),
  boundary: plain(boundary),
});

// The check itself. `build(features, { from })` returns { bodies, projected, joints, boundary, combined } (owning the bodies) or
// throws a step failure (an Error with `featureId`); `keep(built)` may retain a candidate that passed (it then owns its bodies).
// `request`: { patterns: [ids converted in the candidate], appearances: [face appearance references] }.
// -> { ok, problems: [{ id?, text }], combined, failed: null | { side: 'baseline'|'candidate', featureId, error }, ms }
export function checkPatternSpeedup({ baseline, candidate, request = {}, build, keep = null }) {
  const started = performance.now();
  const patterns = Array.isArray(request.patterns) ? request.patterns : [];
  const from = candidate.findIndex((feature) => patterns.includes(feature.id));
  if (from < 0) return { ok: false, problems: [{ text: 'The pattern is not in the document.' }], combined: {}, failed: null, ms: 0 };
  const failed = (side, error) => ({ ok: false, problems: [], combined: {}, failed: { side, featureId: error?.featureId ?? null, error: error instanceof Error ? error.message : String(error) }, ms: performance.now() - started });
  let base = null, next = null;
  try {
    try { base = build(baseline, { side: 'baseline' }); } catch (error) { return failed('baseline', error); }
    try { next = build(candidate, { side: 'candidate', from }); } catch (error) { return failed('candidate', error); }
    const signature = exactSignature(base.bodies);
    // A body the candidate kept from a shared checkpoint (before the pattern) is the same exact shape: nothing to measure twice.
    const known = new Map(base.bodies.map((body, index) => [body, signature[index]]));
    const reuse = (body) => { for (const [other, sign] of known) { try { if (other.id === body.id && other.shape && body.shape && other.shape.wrapped.IsSame(body.shape.wrapped)) return sign; } catch { /* measure it */ } } return null; };
    const verdict = speedupVerdict({
      base: { bodies: signature, reports: buildReports(base) },
      next: { bodies: exactSignature(next.bodies, reuse), reports: buildReports(next) },
      combined: next.combined ?? {}, patterns, appearances: request.appearances ?? [],
    });
    const combined = next.combined ?? {};
    if (verdict.ok && keep) { keep(next); next = null; }
    return { ...verdict, combined, failed: null, ms: performance.now() - started };
  } finally {
    if (base) free(base.bodies.map((body) => body.shape));
    if (next) free(next.bodies.map((body) => body.shape));
  }
}
