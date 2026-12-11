// Is an exact section cap the whole cut of its body? (Section Analysis, solid-analysis.js.)
//
// The cap of a body on a plane is the common of the body with a face on that plane: the plane face is split by the curves in
// which the body's faces meet the plane, and each split piece is kept when OCCT classifies it inside the body. On a sound solid
// that is the exact cut. When a body is not a sound solid (overlapping solids in one body, a stray face beside a solid, an
// inside-out solid, a face folded through the inside), a piece can be classified the wrong way and part of the cut is left out,
// or added, without any error. This check compares the cap with what does not depend on that classification: the section curves
// themselves, which are the curves the common found where the body's faces meet the plane (its section edges) and the edges of the
// body that lie in the plane.
//
//   1. Every edge of the cap lies on a section curve (or, with several planes, on another plane, which trims the cap): a cap
//      that ends at a line through the material, or reaches past the body, is not the cut.
//   2. Every section curve is an edge of the cap, unless there is no material beside it on the plane (a face touching the plane,
//      a face lying in the plane on the side that is cut away): material beside an uncovered curve is material left uncapped.
//
// Only distances and point-in-solid queries are used (BRepExtrema), never the display mesh. Pure kernel code: no DOM.
import { cast, getOC, makeCompound } from 'replicad';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return l > 1e-300 ? a.map((v) => v / l) : null; };
const release = (items) => items.forEach((item) => item?.delete());
// Where along each section curve its coverage is checked (fractions of the curve): a cap that lacks part of a long curve
// (a wedge cut off a profile) is found wherever along it the gap is, not only at the middle.
const SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9];
const PROBE_AWAY = 2.5e-3;
// Where along each edge of a body it is asked whether the edge lies in a plane.
export const EDGE_SAMPLES = [0, 0.25, 0.5, 0.75, 1];

// The common of `solid` with the plane face `tool` (TopoDS_Shapes) and the section edges it found on the way (replicad edges, the
// caller owns them): the curves in which the solid's faces cross the face. Throws when OCCT cannot compute the common.
export function commonWithSection(solid, tool) {
  const operation = new (getOC()).BRepAlgoAPI_Common(solid, tool);
  try {
    if (!operation.IsDone()) throw new Error('The section could not be computed for one of the bodies.');
    const shape = operation.Shape(), edges = [];
    const list = operation.SectionEdges();
    try {
      while (!list.IsEmpty()) {
        const raw = list.First();
        try { edges.push(cast(raw)); } finally { raw.delete(); }
        list.RemoveFirst();
      }
    } finally { list.delete(); }
    return { shape, edges };
  } finally { operation.delete(); }
}

// Distances from points to one fixed shape, with one query tool reused for every point.
function nearness(shape) {
  const oc = getOC();
  const tool = new oc.BRepExtrema_DistShapeShape();
  tool.LoadS1(shape);
  return {
    // -> { value, inner }: the distance (0 for a point inside a solid), and whether the point lies inside (a solid).
    at(point) {
      const at = new oc.gp_Pnt(...point), maker = new oc.BRepBuilderAPI_MakeVertex(at), vertex = maker.Vertex();
      try {
        tool.LoadS2(vertex);
        if (!tool.Perform() || tool.NbSolution() < 1) return { value: Infinity, inner: false };
        return { value: tool.Value(), inner: tool.InnerSolution() };
      } finally { vertex.delete(); maker.delete(); at.delete(); }
    },
    delete() { tool.delete(); },
  };
}

// Points (and tangents) along a replicad edge at the given fractions of its length.
export function sampleEdge(edge, fractions, tangents = true) {
  const curve = edge.curve;
  try {
    return fractions.map((t) => {
      const point = curve.pointAt(t), tangent = tangents ? curve.tangentAt(t) : null;
      try { return { point: point.toTuple(), tangent: tangent?.toTuple() }; } finally { point.delete(); tangent?.delete(); }
    });
  } finally { curve.delete(); }
}

// The tolerance (mm) to which a cap and its section curves must agree, for a body of bounding-box diagonal `size`: they come from
// the same intersection, so they agree to OCCT's tolerances; anything left out of a cap is far beyond this.
export const capTolerance = (size) => Math.max(1e-4, 1e-6 * size);

// -> null when the cap (`pieces`: the replicad faces kept for this body on `plane`) is the whole cut of `body` (a replicad
// shape), else a short reason. `curves` are the section curves on that plane (replicad edges: commonWithSection's edges and the
// body's edges lying in the plane; the caller owns them). `others` are the other planes that trim the cap (the kept side of each
// is dot(point - origin, normal) <= 0). `size` is the body's bounding box diagonal (mm).
export function capMismatch({ body, plane, pieces, curves, others = [], size = 1 }) {
  const tolerance = capTolerance(size);
  // How far beside a section curve material is looked for. BRepExtrema answers inside only for a point more than 0.001 mm from
  // the solid's boundary (its classifier works to that tolerance), so the probe goes a little further than that.
  const away = Math.max(4 * tolerance, PROBE_AWAY);
  const removedBy = (point) => others.some((other) => dot(sub(point, other.origin), other.normal) > tolerance);
  const onOther = (point) => others.some((other) => Math.abs(dot(sub(point, other.origin), other.normal)) <= tolerance);
  // The cap's edges, each once (two pieces of one cap may share an edge).
  const capEdges = [];
  let capShape = null, curveShape = null;
  try {
    for (const piece of pieces) {
      for (const edge of piece.edges) {
        if (capEdges.some((known) => known.wrapped.IsSame(edge.wrapped))) { edge.delete(); continue; }
        capEdges.push(edge);
      }
    }
    if (capEdges.length) capShape = makeCompound(capEdges.map((edge) => edge.clone()));
    if (curves.length) curveShape = makeCompound(curves.map((edge) => edge.clone()));
    // 1. Every cap edge lies on the body's boundary (a section curve) or on another plane.
    if (capEdges.length) {
      if (!curveShape) return 'its cut has edges off the body\'s surface';
      const near = nearness(curveShape.wrapped);
      try {
        for (const edge of capEdges) {
          for (const { point } of sampleEdge(edge, [0.5], false)) {
            if (onOther(point)) continue;
            if (near.at(point).value > tolerance) return 'its cut has edges off the body\'s surface';
          }
        }
      } finally { near.delete(); }
    }
    // 2. Every section curve with material beside it on the kept side is an edge of the cap.
    if (curves.length) {
      const capNear = capShape ? nearness(capShape.wrapped) : null;
      // The cap itself: a probe on it is covered, whichever curve it is beside (an edge of the body a hair off the plane, such as
      // a cone's seam next to a plane a hair off its axis, counts as lying in the plane without being an edge of the cap).
      const coverShape = pieces.length ? makeCompound(pieces.map((piece) => piece.clone())) : null;
      const covered = coverShape ? nearness(coverShape.wrapped) : null;
      const normal = unit(plane.normal);
      // Inside is asked of each solid of the body on its own (a body that is not one sound solid may hold several, or stray faces
      // beside one, and OCCT answers inside only for a single solid). A point counts as material only when it is inside a solid
      // and further than the tolerance from that solid's boundary. Made only when a curve is not on the cap.
      let inside = null, solids = [], skins = [];
      const within = (point) => {
        if (!inside) {
          solids = body.solids ?? [];
          skins = solids.map((solid) => { const faces = solid.faces; try { return makeCompound(faces.map((face) => face.clone())); } finally { release(faces); } });
          inside = solids.map((solid, index) => ({ solid: nearness(solid.wrapped), skin: nearness(skins[index].wrapped) }));
        }
        return inside.some((near) => near.solid.at(point).inner && near.skin.at(point).value > tolerance);
      };
      try {
        for (const edge of curves) {
          for (const { point, tangent } of sampleEdge(edge, SAMPLES)) {
            if (removedBy(point)) continue;
            if (capNear && capNear.at(point).value <= tolerance) continue;
            const across = unit(cross(plane.normal, tangent));
            if (!across) continue;
            // Beside the curve, on the plane, a little further than the tolerance: inside the body and off the cap there means
            // material is left uncapped.
            const level = dot(sub(point, plane.origin), normal);
            for (const side of [1, -1]) {
              const probe = point.map((value, axis) => value - level * normal[axis] + side * away * across[axis]);
              if (removedBy(probe) || (covered && covered.at(probe).value <= tolerance)) continue;
              if (within(probe)) return 'part of its cut is missing';
            }
          }
        }
      } finally {
        capNear?.delete(); covered?.delete(); coverShape?.delete();
        inside?.forEach((near) => { near.solid.delete(); near.skin.delete(); });
        release(skins); release(solids);
      }
    }
    return null;
  } finally { release(capEdges); capShape?.delete(); curveShape?.delete(); }
}

// Is `shape` (a replicad shape) a sound solid: OCCT's checker finds nothing wrong, it is exactly one solid with no stray faces
// beside it, and its volume is positive (an inside-out solid has a negative one)? Only asked once a cap has failed capMismatch,
// to say why. `signedVolume(shape)` measures the volume without taking its absolute value.
export function soundSolid(shape, signedVolume) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { if (!checker.IsValid()) return false; } finally { checker.delete(); }
  const solids = shape.solids ?? [], faces = shape.faces;
  try {
    if (solids.length !== 1) return false;
    const own = solids[0].faces;
    try { if (own.length !== faces.length) return false; } finally { release(own); }
  } finally { release(solids); release(faces); }
  return signedVolume(shape) > 0;
}
