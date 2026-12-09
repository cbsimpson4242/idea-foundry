// The exact tool solid of a Rib or a Web (rib.js recipes), joined to the bodies by the caller. Built from exact pieces only:
// the chain's offsets in its plane are parallel lines and concentric arcs (thin-chain.js), its ends are extended straight along
// their tangents, the outline is one planar face (extrude-kernel.js outlineFace), the wall is that face swept straight
// (BRepPrimAPI_MakePrism), and the bodies cut it (BRepAlgoAPI_Cut); the piece that holds the curves is kept. A piece that still
// reaches the far end of its extension (the bodies never stop it) is refused, never trimmed to an arbitrary length.
import { Vector, basicFaceExtrusion, getOC, measureVolume } from 'replicad';
import { frameOf, planePoint } from './frames.js';
import { chainSegments, extendChain, leftAt, midOf, wallOutline } from './thin-chain.js';
import { outlineFace } from './extrude-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const scale = (a, s) => a.map((value) => value * s);
const EMPTY = 1e-7;

// Is the point strictly inside the solid?
function inside(shape, point) {
  const oc = getOC(), gp = new oc.gp_Pnt(...point), maker = new oc.BRepBuilderAPI_MakeVertex(gp), vertex = maker.Vertex(), tool = new oc.BRepExtrema_DistShapeShape();
  try {
    tool.LoadS1(shape.wrapped); tool.LoadS2(vertex);
    return Boolean(tool.Perform() && tool.NbSolution() > 0 && tool.InnerSolution());
  } finally { tool.delete(); vertex.delete(); maker.delete(); gp.delete(); }
}
// The union box of the solid bodies, and the length every extension runs: far beyond all of them.
function scene(bodies, sketch, extra) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const body of bodies) {
    if (!body.shape) continue;
    const [lo, hi] = boundsOf(body.shape);
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], lo[i]); max[i] = Math.max(max[i], hi[i]); }
  }
  if (!Number.isFinite(min[0])) return null;
  const { origin } = frameOf(sketch.plane);
  const span = Math.hypot(...max.map((value, axis) => value - min[axis])) + Math.hypot(...origin.map((value, axis) => value - (min[axis] + max[axis]) / 2));
  return { min, max, reach: 4 * (span + extra) + 20 };
}
// The pieces of `slab` outside every body that hold one of the seed points; owns `slab`.
function keptPieces(slab, bodies, seeds) {
  let rest = slab;
  try {
    for (const body of bodies) { if (!body.shape) continue; const next = rest.cut(body.shape); rest.delete(); rest = next; }
    const pieces = rest.solids.filter((piece) => measureVolume(piece) > EMPTY);
    const kept = pieces.filter((piece) => seeds.some((seed) => inside(piece, seed)));
    free(pieces.filter((piece) => !kept.includes(piece)));
    return kept;
  } finally { rest.delete(); }
}
// A kept piece must stay within the bodies' box (grown by `margin`): one that runs on to its extension's far end was never stopped.
function bounded(pieces, box, margin) {
  return pieces.every((piece) => { const [lo, hi] = boundsOf(piece); return lo.every((value, axis) => value >= box.min[axis] - margin) && hi.every((value, axis) => value <= box.max[axis] + margin); });
}
function fuseAll(pieces) {
  let merged = pieces[0];
  for (const piece of pieces.slice(1)) { const next = merged.fuse(piece); merged.delete(); piece.delete(); merged = next; }
  return merged;
}

export function ribTool(feature, sketch, bodies, fail) {
  const what = feature.type === 'web' ? 'web' : 'rib';
  const t = feature.thickness;
  const depth = feature.extent === 'depth' ? feature.depth : null;
  const box = scene(bodies, sketch, (depth ?? 0) + t);
  if (!box) throw fail(`A ${what} needs a body to grow to.`);
  const { normal } = frameOf(sketch.plane);
  const at = ([u, v], h = 0) => planePoint(sketch.plane, u, v, h);
  const owned = [];
  const kept = [];
  try {
    if (feature.type === 'rib') {
      const chain = chainSegments(sketch, feature.curves, fail);
      const side = feature.depthFlip ? -1 : 1;
      // To Next grows a long way; an arc on the growing side limits how far its concentric offset can go.
      const tight = Math.min(Infinity, ...chain.filter((piece) => piece.kind === 'arc' && Math.sign(piece.sweep) === side).map((piece) => piece.r));
      const reach = depth ?? Math.min(box.reach, 0.999 * tight);
      const face = outlineFace(wallOutline(extendChain(chain, box.reach), side > 0 ? 0 : -reach, side > 0 ? reach : 0, fail), sketch.plane, fail, `The ${what} outline overlaps itself: the curves turn too tightly for this depth.`);
      owned.push(face);
      const low = feature.thicknessSide === 'symmetric' ? -t / 2 : feature.flip ? -t : 0;
      const base = face.translate(...scale(normal, low));
      owned.push(base);
      const slab = basicFaceExtrusion(base, new Vector(scale(normal, t)));
      // Seeds just off the chain, on the growing side, at mid-thickness.
      const step = Math.min(1e-3 * Math.max(1, t), (depth ?? 1) / 4);
      const seeds = chain.map((piece) => { const m = midOf(piece), n = leftAt(piece); return at([m[0] + n[0] * side * step, m[1] + n[1] * side * step], low + t / 2); });
      kept.push(...keptPieces(slab, bodies, seeds));
      if (!kept.length) throw fail('The rib curve lies inside the body: draw it where the rib should be, beside the body.');
      if (!bounded(kept, box, t + (depth ?? 0))) throw fail('The rib does not reach the body: its curves (extended along their ends) and its depth direction must run into the body. Flip the depth or move the curves.');
    } else {
      const sign = feature.flip ? -1 : 1;
      const length = depth ?? box.reach;
      for (const id of feature.curves) {
        const curve = chainSegments(sketch, [id], fail);
        const face = outlineFace(wallOutline(extendChain(curve, box.reach), -t / 2, t / 2, fail), sketch.plane, fail, 'The web outline overlaps itself.');
        owned.push(face);
        const slab = basicFaceExtrusion(face, new Vector(scale(normal, sign * length)));
        const step = Math.min(1e-3 * Math.max(1, t), length / 4);
        const pieces = keptPieces(slab, bodies, curve.map((piece) => at(midOf(piece), sign * step)));
        if (!pieces.length) throw fail(`Web curve ${id} lies inside the body: draw the web curves where the walls should be.`);
        kept.push(...pieces);
      }
      if (!bounded(kept, box, t + (depth ?? 0))) throw fail('The web does not reach the body: every wall (its curve extended along its ends, and its depth along the sketch normal) must run into the body. Flip the direction or move the curves.');
    }
    const tool = fuseAll(kept.splice(0));
    return tool;
  } finally { free(owned); free(kept); }
}
