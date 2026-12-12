import { cast, getOC } from 'replicad';
import { shapeFaces } from './edge-table-kernel.js';
import { namesOf } from './topology-names-kernel.js';

// Exact bodies handed from one OCCT engine to another (the modeling worker to the analysis worker, kernel.js exactBodies /
// analyze): each body's shape as OCCT's binary B-rep (BinTools: every coordinate and parameter bit for bit, sub-shapes in their
// exploration order, so face and edge indices mean the same thing on both sides), with the body's plain record beside it. The
// display record (tessellation) stays behind; analyses mesh what they need themselves.
let serial = 0;
const scratch = (oc) => {
  const path = `/brep-transfer-${++serial}.bin`;
  return { path, drop() { try { oc.FS.unlink(path); } catch { /* never written */ } } };
};

// -> [{ body: <record without shape or display>, brep: Uint8Array | null }]. Throws if a record cannot be copied or a shape cannot be
// written; the caller then rebuilds instead.
export function writeExactBodies(bodies) {
  const oc = getOC();
  return bodies.map((body) => {
    const { shape, display, ...record } = body;
    const copy = structuredClone(record);
    // Names made for another shape (a pattern's copy carries its source's record; a step that made a new shape without naming its
    // faces left them behind: namesOf gives it none) are not handed over: re-keyed to the shape read back, they would name a body the
    // engine that made it leaves unnamed (the mesh, and so every picker).
    if (copy.names && !namesOf(body)) delete copy.names;
    if (!shape) return { body: copy, brep: null };
    const file = scratch(oc), range = new oc.Message_ProgressRange();
    try {
      if (!oc.BinTools.Write(shape.wrapped, file.path, range)) throw new Error(`Body ${body.id} could not be written.`);
      return { body: copy, brep: oc.FS.readFile(file.path) };
    } finally { range.delete(); file.drop(); }
  });
}

// The inverse: bodies the caller owns (free their shapes). Throws (having freed what it made) if a shape cannot be read.
export function readExactBodies(written) {
  const oc = getOC(), bodies = [];
  try {
    for (const { body, brep } of written) {
      if (!brep) { bodies.push({ ...body }); continue; }
      const file = scratch(oc), range = new oc.Message_ProgressRange(), raw = new oc.TopoDS_Shape();
      try {
        oc.FS.writeFile(file.path, brep);
        if (!oc.BinTools.Read(raw, file.path, range) || raw.IsNull()) throw new Error(`Body ${body.id} could not be read.`);
        const shape = cast(raw);
        bodies.push({ ...body, shape, ...(body.names ? { names: rekeyed(body.names, shape) } : {}) });
      } finally { range.delete(); raw.delete(); file.drop(); }
    }
    return bodies;
  } catch (error) {
    bodies.forEach((body) => body.shape?.delete());
    throw error;
  }
}

// A body's face names (topology-names-kernel.js) belong to the hash of the shape they were made for; the shape read back is the same
// faces in the same order under a new hash, so the names are kept for it (and dropped should the face count differ).
function rekeyed(names, shape) {
  const faces = shapeFaces(shape);
  try { return faces.length === names.faces?.length ? { ...names, hash: shape.hashCode } : undefined; }
  finally { faces.forEach((face) => face.delete()); }
}

// The transferable buffers of a written list (postMessage).
export const transferList = (written) => written.flatMap((item) => (item.brep ? [item.brep.buffer] : []));
