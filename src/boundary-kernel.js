// The cells of a Boundary Fill (boundary-fill.js): a box around the tool bodies is divided by every tool (the bodies' own faces,
// and each plane as a face reaching past the box) with BRepAlgoAPI_Splitter, and the pieces that do not touch the box's sides are
// the closed cells. Each cell is reported with a point strictly inside it, its exact volume and its bounds; the chosen cells are
// those holding the stored points. Everything is exact OCCT geometry; nothing is meshed or approximated.
import { cast, getOC, makeBox, measureVolume } from 'replicad';
import { bigPlaneFace, pointDistance } from './face-ops-kernel.js';
import { frameOf } from './frames.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const boundsOf = (shape) => { const box = shape.boundingBox; try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); } };
const inside = (shape, point) => pointDistance(shape, point).inner;
const EMPTY = 1e-7;

function interiorPoint(cell) {
  const oc = getOC(), props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.VolumeProperties(cell.wrapped, props, false, false, false);
    const c = props.CentreOfMass(), p = [c.X(), c.Y(), c.Z()];
    c.delete?.();
    if (inside(cell, p)) return p;
  } finally { props.delete(); }
  // A cell that is not convex: a point just inside one of its faces.
  const [min, max] = boundsOf(cell);
  const eps = 1e-4 * Math.max(1, Math.hypot(...max.map((value, axis) => value - min[axis])));
  const faces = cell.faces;
  try {
    for (const face of faces) {
      for (const [u, v] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75], [0.25, 0.75], [0.75, 0.25]]) {
        const point = face.pointOnSurface(u, v), p = point.toTuple();
        point.delete();
        const normal = face.normalAt(p), n = normal.toTuple();
        normal.delete();
        const q = p.map((value, axis) => value - n[axis] * eps);
        if (inside(cell, q)) return q;
      }
    }
  } finally { free(faces); }
  return null;
}

// { cells: [{ solid, point, volume, bounds }] } in a stable order (by their inside point). The solids are owned by the caller.
export function boundaryCells(feature, bodies, fail) {
  const tools = [];
  const owned = [];
  const solids = feature.tools.filter((tool) => tool.kind === 'body').map((tool) => {
    const body = bodies.find((item) => item.id === tool.body);
    if (!body?.shape) throw fail(`Body ${tool.body} is not an exact solid at this step: choose the tools again.`);
    return body.shape;
  });
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const shape of solids) { const [lo, hi] = boundsOf(shape); for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], lo[i]); max[i] = Math.max(max[i], hi[i]); } }
  const diagonal = Math.hypot(...max.map((value, axis) => value - min[axis]));
  const margin = Math.max(diagonal * 0.5, 10);
  try {
    const world = makeBox(min.map((value) => value - margin), max.map((value) => value + margin));
    owned.push(world);
    tools.push(...solids);
    for (const tool of feature.tools.filter((item) => item.kind === 'plane')) {
      if (!tool.plane) throw fail('A tool plane could not be resolved.');
      const { origin, normal } = frameOf(tool.plane);
      const face = bigPlaneFace(origin, normal, world);
      owned.push(face);
      tools.push(face);
    }
    const oc = getOC();
    const splitter = new oc.BRepAlgoAPI_Splitter(), parts = new oc.NCollection_List_TopoDS_Shape(), cutters = new oc.NCollection_List_TopoDS_Shape(), range = new oc.Message_ProgressRange();
    let divided;
    try {
      parts.Append(world.wrapped);
      for (const tool of tools) cutters.Append(tool.wrapped);
      splitter.SetArguments(parts); splitter.SetTools(cutters); splitter.SetNonDestructive(true); splitter.Build(range);
      if (!splitter.IsDone() || splitter.HasErrors()) throw fail('OCCT could not divide the space between the tools.');
      divided = cast(splitter.Shape());
    } finally { range.delete(); cutters.delete(); parts.delete(); splitter.delete(); }
    owned.push(divided);
    const [wMin, wMax] = boundsOf(world);
    const tight = 1e-6 * Math.max(1, diagonal);
    const cells = [];
    for (const solid of divided.solids) {
      const [lo, hi] = boundsOf(solid);
      const bounded = lo.every((value, axis) => value > wMin[axis] + tight) && hi.every((value, axis) => value < wMax[axis] - tight);
      const volume = measureVolume(solid);
      const point = bounded && volume > EMPTY ? interiorPoint(solid) : null;
      if (!point) { solid.delete(); continue; }
      cells.push({ solid, point: point.map((value) => Math.round(value * 1e6) / 1e6), volume, bounds: [lo, hi] });
    }
    cells.sort((a, b) => a.point[0] - b.point[0] || a.point[1] - b.point[1] || a.point[2] - b.point[2]);
    return { cells };
  } finally { free(owned); }
}

// What the panel lists: each cell's inside point, exact volume, bounds and whether one of the feature's points lies in it.
export const reportCells = (feature, cells) => cells.map(({ solid, point, volume, bounds }) => ({ point, volume, bounds, chosen: feature.cells.some((p) => inside(solid, p)) }));

// The chosen cells (those holding the feature's points), or a refusal naming a point that no longer lies in any cell.
export function chosenCells(feature, cells, fail) {
  const chosen = new Set();
  feature.cells.forEach((point, index) => {
    const cell = cells.find((item) => inside(item.solid, point));
    if (!cell) throw fail(`Chosen cell ${index + 1} no longer exists between the tools: choose the cells again.`);
    chosen.add(cell);
  });
  return [...chosen];
}
