// Split Body in the exact kernel (OCCT BRepAlgoAPI_Splitter). Nothing is changed unless the whole split succeeds:
// the original body, the tool bodies and every other body are returned untouched on any refusal.
import { PRIMITIVES } from './primitives.js';
import { frameOf, planeFromNormal, samePlane } from './frames.js';
import { cast, getOC, measureVolume } from 'replicad';
import { validateSplit } from './split.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const failure = (feature, message) => Object.assign(new Error(`OCCT split failed: ${message}`), { featureId: feature.id });
const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 1e-5 * Math.max(1, Math.abs(x), Math.abs(b[i])));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const centreOf = (face) => { const point = face.center; try { return point.toTuple(); } finally { point.delete(); } };
const normalOf = (face) => { const normal = face.normalAt(); try { return normal.toTuple(); } finally { normal.delete(); } };
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const VOLUME_TOLERANCE = 1e-5;

function valid(shape) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { return checker.IsValid(); } finally { checker.delete(); }
}
// A solid that kept a dangling piece of the tool inside it (a face that only cut part of the way) holds INTERNAL faces.
function internalFaceCount(solid) {
  const oc = getOC();
  const faces = solid.faces;
  try { return faces.filter((face) => face.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_INTERNAL).length; } finally { free(faces); }
}

// An infinite plane is a square face of side 2R centred on the point of the plane nearest the body, with R larger than
// the body's own diagonal: it reaches every part of the body whatever the plane's tilt.
function planeFace(point, normal, shape) {
  const oc = getOC();
  const [min, max] = boundsOf(shape);
  const reach = Math.hypot(...max.map((value, axis) => value - min[axis])) + 1;
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const length = Math.hypot(...normal);
  const n = normal.map((component) => component / length);
  const offset = dot(n, point.map((value, axis) => value - centre[axis]));
  const foot = centre.map((value, axis) => value + n[axis] * offset);
  const origin = new oc.gp_Pnt(...foot);
  const direction = new oc.gp_Dir(...n);
  const plane = new oc.gp_Pln(origin, direction);
  const builder = new oc.BRepBuilderAPI_MakeFace(plane, -reach, reach, -reach, reach);
  try {
    if (!builder.IsDone()) throw new Error('the splitting plane could not be built');
    return cast(builder.Shape());
  } finally { builder.delete(); plane.delete(); direction.delete(); origin.delete(); }
}

// The exact face of a tool body this feature points at. Primitive-owned flat faces follow upstream dimensions and placement;
// everything else uses the guarded exact index and centre, never a nearest-face guess.
function toolFace(feature, toolBody, history) {
  const reference = feature.tool;
  const faces = toolBody.shape.faces;
  let index = -1;
  if (reference.source && !toolBody.moved) {
    const owner = history.find((item) => item.id === reference.source.feature);
    const plane = owner && PRIMITIVES[owner.type]?.faces(owner).find((item) => item.normal === reference.source.normal)?.plane;
    if (plane) {
      const matches = faces.flatMap((face, at) => {
        if (face.geomType !== 'PLANE') return [];
        return samePlane(planeFromNormal(normalOf(face), centreOf(face)), plane, 1e-5) ? [at] : [];
      });
      if (matches.length === 1) index = matches[0];
    }
  }
  if (index < 0) {
    const face = faces[reference.index];
    if (!face || !close(centreOf(face), reference.center)) { free(faces); throw new Error('The splitting face no longer exists. Select the face again.'); }
    index = reference.index;
  }
  const face = faces[index];
  free(faces.filter((_, at) => at !== index));
  return face;
}

// Builds the splitting shape: { shape, owned, side } where `side` ({ origin, normal }) orders the pieces when the tool is flat.
function buildTool(feature, target, bodies, history) {
  const { tool } = feature;
  if (tool.kind === 'plane' || tool.kind === 'axis') {
    if (!feature.plane) throw new Error('The splitting plane could not be resolved.');
    const { origin, normal } = frameOf(feature.plane);
    return { shape: planeFace(origin, normal, target.shape), owned: true, side: { origin, normal } };
  }
  const toolBody = bodies.find((body) => body.id === tool.body);
  if (!toolBody) throw new Error(`Body ${tool.body} no longer exists.`);
  if (toolBody.kind === 'mesh' || !toolBody.shape) throw new Error('A mesh body cannot be a splitting tool: use a solid or surface body.');
  if (tool.kind === 'body') {
    if (toolBody.id === target.id) throw new Error('A body cannot split itself: choose another body as the splitting tool.');
    return { shape: toolBody.shape, owned: false, side: null };
  }
  const face = toolFace(feature, toolBody, history);
  if (face.geomType === 'PLANE') {
    const origin = centreOf(face);
    const normal = normalOf(face);
    if (feature.extend) { const shape = planeFace(origin, normal, target.shape); face.delete(); return { shape, owned: true, side: { origin, normal } }; }
    return { shape: face, owned: true, side: { origin, normal } };
  }
  if (feature.extend) { face.delete(); throw new Error('Extend Splitting Tool needs a flat face: a curved face is always used exactly as picked. Turn Extend off.'); }
  return { shape: face, owned: true, side: null };
}

// Splitter pieces, as exact solids. Throws, freeing every piece, unless the tool divided the body completely.
function splitShape(feature, target, tool) {
  const oc = getOC();
  const splitter = new oc.BRepAlgoAPI_Splitter();
  const parts = new oc.NCollection_List_TopoDS_Shape();
  const cutters = new oc.NCollection_List_TopoDS_Shape();
  const range = new oc.Message_ProgressRange();
  let result;
  let pieces = [];
  try {
    parts.Append(target.shape.wrapped);
    cutters.Append(tool.wrapped);
    splitter.SetArguments(parts);
    splitter.SetTools(cutters);
    splitter.SetNonDestructive(true);
    splitter.Build(range);
    if (!splitter.IsDone() || splitter.HasErrors()) throw new Error('the kernel could not compute this split.');
    result = cast(splitter.Shape());
    pieces = result.solids;
  } finally { result?.delete(); range.delete(); cutters.delete(); parts.delete(); splitter.delete(); }
  try {
    const before = measureVolume(target.shape);
    const sliver = Math.max(1e-6, Math.abs(before) * 1e-9);
    if (pieces.length < 2) {
      const partial = pieces.some((piece) => internalFaceCount(piece) > 0);
      throw new Error(partial
        ? 'The splitting tool only cuts part of the way through the body. Turn on Extend Splitting Tool, or choose a tool that crosses the whole body.'
        : 'The splitting tool does not divide the body: it misses it, or only touches its surface.');
    }
    if (pieces.some((piece) => internalFaceCount(piece) > 0)) throw new Error('The splitting tool only partly divides the body. Choose a tool that crosses the whole body, or turn on Extend Splitting Tool.');
    const volumes = pieces.map((piece) => Math.abs(measureVolume(piece)));
    if (volumes.some((volume) => !(volume > sliver))) throw new Error('The split would leave a sliver thinner than the kernel tolerance. Move the splitting tool.');
    if (Math.abs(volumes.reduce((sum, volume) => sum + volume, 0) - Math.abs(before)) > VOLUME_TOLERANCE * Math.max(1, Math.abs(before))) throw new Error('the pieces do not add up to the original body.');
    if (!pieces.every(valid)) throw new Error('the kernel produced an invalid solid.');
    return pieces;
  } catch (error) { free(pieces); throw error; }
}

// Back to front of a flat tool (opposite its normal first); otherwise by bounds, then larger volume first. Deterministic either way.
function order(pieces, side) {
  const keyed = pieces.map((solid) => {
    const [min, max] = boundsOf(solid);
    const centre = min.map((value, axis) => (value + max[axis]) / 2);
    return { solid, min: min.map((value) => Math.round(value * 1e6) / 1e6), depth: side ? dot(side.normal, centre.map((value, axis) => value - side.origin[axis])) : 0, volume: Math.abs(measureVolume(solid)) };
  });
  keyed.sort((a, b) => (Math.abs(a.depth - b.depth) > 1e-9 ? a.depth - b.depth : a.min[0] - b.min[0] || a.min[1] - b.min[1] || a.min[2] - b.min[2] || b.volume - a.volume));
  return keyed.map(({ solid }) => solid);
}

export function splitBodies(feature, bodies, history = []) {
  validateSplit(feature);
  const target = bodies.find((body) => body.id === feature.body);
  if (!target) throw failure(feature, `Body ${feature.body} no longer exists.`);
  if (target.kind === 'mesh' || target.kind === 'surface' || !target.shape) throw failure(feature, 'Split Body needs an exact solid body; a mesh or open surface cannot be split.');
  let tool;
  let pieces = [];
  try {
    tool = buildTool(feature, target, bodies, history);
    pieces = order(splitShape(feature, target, tool.shape), tool.side);
  } catch (cause) {
    free(pieces);
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { if (tool?.owned) free([tool.shape]); }
  const used = new Set(bodies.map((body) => body.id));
  const nextId = () => { for (let n = 2; ; n++) { const id = `${target.id}.${n}`; if (!used.has(id)) { used.add(id); return id; } } };
  const lineage = [...new Set([...(target.lineage ?? []), target.id])];
  // Pieces are no longer where any primitive built them: like Combine and Shell they are `moved`, so later references to their faces are exact, not symbolic.
  const made = pieces.map((solid, index) => ({ id: index ? nextId() : target.id, shape: solid.simplify?.() ?? solid, moved: true, marks: target.marks, lineage }));
  made.forEach((body, index) => { if (body.shape !== pieces[index]) pieces[index].delete(); });
  const next = [];
  for (const body of bodies) { if (body === target) next.push(...made); else next.push(body); }
  target.shape.delete();
  return next;
}
