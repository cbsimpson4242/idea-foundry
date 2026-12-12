import {ASSET_ANALYSES,runAssetAnalysis} from './asset-analysis.js';
import {runManufacturingAnalysis} from './manufacturing-kernel.js';
import {surfaceMesh,isocurves,edgeCombs} from './surface-kernel.js';
import { cast, getOC, makeBox, measureShapeSurfaceProperties, measureShapeVolumeProperties } from 'replicad';
import { boundsSide, boxReach, normalizedSectionPlanes } from './section-rules.js';
import { EDGE_SAMPLES, capMismatch, capTolerance, commonWithSection, sampleEdge, soundSolid } from './section-cap-check.js';
import { projectDrawingView } from './drawing-kernel.js';

const dot = (a, b) => a.reduce((total, value, index) => total + value * b[index], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const release = (items) => items.forEach((item) => item?.delete());
const solids = (shape) => { const found = shape.solids ?? []; const count = found.length; release(found); return count; };
const volumeOf = (shape) => {
  if (!solids(shape)) return 0;
  const properties = measureShapeVolumeProperties(shape);
  try { return Math.abs(properties.volume); } finally { properties.delete(); }
};
const signedVolume = (shape) => {
  const properties = measureShapeVolumeProperties(shape);
  try { return properties.volume; } finally { properties.delete(); }
};
const areaOf = (shape) => {
  const properties = measureShapeSurfaceProperties(shape);
  try { return properties.area; } finally { properties.delete(); }
};

function selectedBodies(bodies, ids, minimum = 1) {
  const chosen = ids === undefined ? bodies.map((body) => body.id) : ids;
  if (!Array.isArray(chosen) || chosen.length < minimum || new Set(chosen).size !== chosen.length) {
    throw new Error(`Select at least ${minimum} different solid ${minimum === 1 ? 'body' : 'bodies'}.`);
  }
  const byId = new Map(bodies.map((body) => [body.id, body]));
  return chosen.map((id) => {
    const body = byId.get(id);
    if (!body || body.inspectOnly) throw new Error(`Body ${id} no longer exists; select it again.`);
    return body;
  });
}

export function centerOfMass(bodies, ids, request={}) {
  const selected = selectedBodies(bodies, ids);
  const details = selected.map((body) => {
    const properties = measureShapeVolumeProperties(body.shape);
    try { return { body: body.id, volume: Math.abs(properties.volume), center: properties.centerOfMass, area: areaOf(body.shape) }; }
    finally { properties.delete(); }
  });
  const volume = details.reduce((total, detail) => total + detail.volume, 0);
  if (!(volume > 0) || !Number.isFinite(volume)) throw new Error('Center of Mass needs nonempty solid geometry.');
  const material=request.massMode==='material';
  if(request.massMode!==undefined&&!['uniform','material'].includes(request.massMode))throw new Error('Choose Uniform Density or Material Density.');
  if(material)for(const detail of details){
    const density=request.densities?.[detail.body];
    if(!Number.isFinite(density)||density<=0)throw new Error('Assign a positive material density to every selected solid or choose Uniform Density.');
    detail.density=density;detail.mass=detail.volume*density/1000;
  }
  const mass=material?details.reduce((n,d)=>n+d.mass,0):null;
  return {
    center: [0, 1, 2].map((axis) => details.reduce((total, detail) => total + detail.center[axis] * (material?detail.mass:detail.volume), 0) / (material?mass:volume)),
    volume, area: details.reduce((total, detail) => total + detail.area, 0),
    density: material?'material':'uniform', mass, ...(material?{massUnits:'g',densityUnits:'g/cm³'}:{}), bodies: details,
  };
}

function coincidentFaceArea(first, second) {
  const a = first.faces, b = second.faces;
  let total = 0;
  try {
    for (const left of a) for (const right of b) {
      const operation = new (getOC()).BRepAlgoAPI_Common(left.wrapped, right.wrapped);
      try {
        const shared = cast(operation.Shape());
        try { total += areaOf(shared); } finally { shared.delete(); }
      } finally { operation.delete(); }
    }
    return total;
  } finally { release(a); release(b); }
}

export function interference(bodies, request, progress = () => {}) {
  const selected = selectedBodies(bodies, request.bodies, 2);
  const checkedPairs = selected.length * (selected.length - 1) / 2;
  if (checkedPairs > 25000) throw new Error('This selection exceeds the 25,000-pair analysis budget; select fewer bodies.');
  const results = [];
  let checked = 0;
  progress({ phase: 'interference', current: 0, total: checkedPairs });
  for (let first = 0; first < selected.length; first++) {
    for (let second = first + 1; second < selected.length; second++) {
      const a = selected[first], b = selected[second];
      const common = a.shape.intersect(b.shape);
      try {
        const volume = volumeOf(common);
        if (volume > 1e-9) {
          const mesh = common.mesh({ tolerance: 0.05, angularTolerance: 0.1 });
          results.push({ a: a.id, b: b.id, kind: 'overlap', volume, area: areaOf(common),
            mesh: { vertices: new Float32Array(mesh.vertices), normals: new Float32Array(mesh.normals), triangles: new Uint32Array(mesh.triangles) } });
        } else if (request.includeCoincidentFaces) {
          const area = coincidentFaceArea(a.shape, b.shape);
          if (area > 1e-9) results.push({ a: a.id, b: b.id, kind: 'coincident', volume: 0, area, mesh: null });
        }
      } finally { common.delete(); progress({ phase: 'interference', current: ++checked, total: checkedPairs }); }
    }
  }
  return { pairs: results, checkedPairs };
}

export { normalizedSectionPlanes };

// What the section needs to know about one exact body, kept for as long as the analysis worker holds that body (kernel.js
// cloneBodies hands every request the same `display` object for a held body): its bounding box, the plane of each flat face, and
// points along each edge (to find the edges that lie in a section plane: section-cap-check.js).
const bodyFacts = new WeakMap();
function sectionFacts(body) {
  const slot = body.display && typeof body.display === 'object' ? body.display : null;
  const known = slot && bodyFacts.get(slot);
  if (known) return known;
  const box = body.shape.boundingBox;
  let bounds;
  try { bounds = box.bounds.map((corner) => [...corner]); } finally { box.delete(); }
  const flat = [];
  const faces = body.shape.faces;
  try {
    for (const face of faces) {
      const surface = face.surface;
      try {
        if (surface.surfaceType !== 'PLANE') continue;
        const center = face.center; const at = center.toTuple(); center.delete();
        const normal = face.normalAt(at); const n = normal.toTuple(); normal.delete();
        flat.push({ normal: n, offset: dot(at, n) });
      } finally { surface.delete(); }
    }
  } finally { release(faces); }
  const edges = body.shape.edges;
  let edgePoints;
  try { edgePoints = edges.map((edge) => sampleEdge(edge, EDGE_SAMPLES, false).map(({ point }) => point)); } finally { release(edges); }
  const facts = { bounds, flat, edgePoints };
  if (slot) bodyFacts.set(slot, facts);
  return facts;
}
// A square face on the plane, big enough to cover everything within `reach` of its origin.
function planeFace(plane, reach) {
  const oc = getOC();
  const at = new oc.gp_Pnt(...plane.origin), direction = new oc.gp_Dir(...plane.normal), surface = new oc.gp_Pln(at, direction);
  try {
    const size = reach * 2 + 1;
    const maker = new oc.BRepBuilderAPI_MakeFace(surface, -size, size, -size, size);
    try { return maker.Face(); } finally { maker.delete(); }
  } finally { surface.delete(); direction.delete(); at.delete(); }
}
function commonOf(first, second) {
  const operation = new (getOC()).BRepAlgoAPI_Common(first, second);
  try {
    if (!operation.IsDone()) throw new Error('The section could not be computed for one of the bodies.');
    return operation.Shape();
  } finally { operation.delete(); }
}
// The kept half-space of `plane` near `bounds`, as a box solid.
function keptBox(bounds, plane) {
  const size = boxReach(bounds, plane.origin) * 2 + 1;
  let tool = makeBox([-size, -size, -size], [size, size, 0]);
  const degrees = Math.acos(Math.max(-1, Math.min(1, plane.normal[2]))) * 180 / Math.PI;
  if (degrees > 1e-10) {
    const direction = cross([0, 0, 1], plane.normal);
    const rotated = tool.rotate(degrees, [0, 0, 0], Math.hypot(...direction) > 1e-12 ? direction : [1, 0, 0]);
    tool.delete(); tool = rotated;
  }
  const placed = tool.translate(...plane.origin);
  tool.delete();
  return placed;
}
// Is `at` inside (or on) the solid? A common with a lone vertex keeps the vertex exactly then.
function contains(solid, at) {
  const oc = getOC();
  const where = new oc.gp_Pnt(...at), maker = new oc.BRepBuilderAPI_MakeVertex(where);
  try {
    const vertex = maker.Vertex();
    const found = commonOf(solid, vertex);
    const explorer = new oc.TopExp_Explorer(found, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    try { return explorer.More(); } finally { explorer.delete(); found.delete(); vertex.delete(); }
  } finally { maker.delete(); where.delete(); }
}
// How far inside the kept side a flat cap piece is probed (mm): far beyond OCCT's tolerances, far thinner than any real wall.
const PROBE = 1e-3;
// The flat faces of a body that lie in the plane, to within this (mm), are the ones a cap piece may be a copy of.
const ON_FACE = 1e-5;
// The centroid of the largest triangle of a face's mesh group: a point well inside the piece (the first triangle can be a sliver
// along its edge, whose centroid single-precision vertices can put just outside the body).
function innerPoint(mesh, group) {
  let best = null, largest = -1;
  for (let at = group.start; at < group.start + group.count; at += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => mesh.vertices[mesh.triangles[at + k] * 3 + axis]));
    const area = Math.hypot(...cross(a.map((v, i) => b[i] - v), a.map((v, i) => c[i] - v)));
    if (area > largest) { largest = area; best = [0, 1, 2].map((axis) => (a[axis] + b[axis] + c[axis]) / 3); }
  }
  return best;
}

// The retained halfspace is dot(point - origin, normal) <= 0.
// Only the caps are returned; the viewport clips the ORIGINAL model with the same plane equations.
// Numeric geometry and model history are never replaced by the cut used for this display analysis.
// `request.bodies` (the bodies that are shown) limits what is cut; one that is not an exact solid here is simply not cut.
//
// Only the cut itself is computed: for each plane, the common of the solid with one flat face on that plane (the face's part
// inside the solid), trimmed to the other planes' kept sides, and only those faces are meshed. That is the same face the solid
// clipped by a half-space box has on the plane, without building and meshing the whole clipped solid. A body whose bounding box
// is wholly on one side of a plane is not cut there (boundsSide). Where the plane lies on one of the body's own flat faces, the
// common also returns that face; a piece is then kept only where the solid is on the kept side of it, as the clipped solid has it
// (or where the plane lies a hair inside the material beside that face: the thin slab kept is still cut by the plane).
//
// Every cap is checked against the body's section curves (section-cap-check.js) before it is returned. A cap that is not the
// whole cut (seen on bodies that are not sound solids) is not returned at all: the body is listed in `inexact` with the reason,
// and the viewport fills that body's cut from its display mesh instead (analysis-view.js), never a cap with material missing.
export function sectionAnalysis(bodies, request, progress = () => {}) {
  const planes = normalizedSectionPlanes(request.planes);
  if (request.bodies !== undefined && (!Array.isArray(request.bodies) || !request.bodies.every((id) => typeof id === 'string'))) throw new Error('Choose the bodies to section.');
  const wanted = request.bodies === undefined ? null : new Set(request.bodies);
  const selected = bodies.filter((body) => !body.inspectOnly && (!wanted || wanted.has(body.id)));
  const vertices = [], normals = [], triangles = [], faces = [], outlines = [], inexact = [];
  let completed = 0;
  progress({ phase: 'section', current: 0, total: selected.length });
  for (const body of selected) {
    try {
      const { bounds, flat, edgePoints } = sectionFacts(body);
      const sides = planes.map((plane) => boundsSide(bounds, plane));
      if (sides.includes('removed')) continue;
      const size = Math.hypot(...bounds[1].map((value, axis) => value - bounds[0][axis]));
      // This body's caps, as plain data, until every plane has been cut: a body whose cap is not exact on one plane gets none.
      const made = [], failed = [];
      sides.forEach((side, planeIndex) => {
        if (side !== 'crosses') return;
        const plane = planes[planeIndex];
        const tool = planeFace(plane, boxReach(bounds, plane.origin));
        let cut, curves;
        try { ({ shape: cut, edges: curves } = commonWithSection(body.shape.wrapped, tool)); } finally { tool.delete(); }
        // The section curves also include the body's own edges that lie in the plane (a seam, the outline of a face in the plane).
        const level = dot(plane.origin, plane.normal), tolerance = capTolerance(size);
        const lying = edgePoints.flatMap((points, index) => (points.every((point) => Math.abs(dot(point, plane.normal) - level) <= tolerance) ? [index] : []));
        if (lying.length) { const edges = body.shape.edges; lying.forEach((index) => curves.push(edges[index])); edges.forEach((edge, index) => { if (!lying.includes(index)) edge.delete(); }); }
        const others = [];
        for (let other = 0; other < planes.length; other++) {
          if (other === planeIndex || sides[other] !== 'crosses') continue;
          others.push(planes[other]);
          const box = keptBox(bounds, planes[other]);
          try { const next = commonOf(cut, box.wrapped); cut.delete(); cut = next; } finally { box.delete(); }
        }
        const shape = cast(cut);
        const pieces = shape.faces;
        const kept = [];
        try {
          const mesh = pieces.length ? shape.mesh({ tolerance: 0.05, angularTolerance: 0.1 }) : null;
          const groups = new Map((mesh?.faceGroups ?? []).map((group) => [group.faceId, group]));
          // How far each of the body's flat faces in this plane is from it, along the plane normal (+: the plane is on the face's
          // outer side, -: the plane is a hair inside the material behind the face).
          const coplanar = flat.flatMap((face) => { const along = dot(face.normal, plane.normal); return Math.abs(Math.abs(along) - 1) <= 1e-7 ? [level * Math.sign(along) - face.offset] : []; }).filter((gap) => Math.abs(gap) <= ON_FACE);
          // Probe depths below the plane: the usual one, and half the slab between the plane and a face it lies a hair inside of.
          const depths = [PROBE, ...coplanar.map((gap) => Math.abs(gap)).filter((gap) => gap > 2e-7).map((gap) => gap / 2)];
          for (const piece of pieces) {
            const group = groups.get(piece.hashCode);
            if (!group || !group.count) continue;
            if (coplanar.length) {
              const at = innerPoint(mesh, group);
              if (!depths.some((depth) => contains(body.shape.wrapped, at.map((value, axis) => value - plane.normal[axis] * depth)))) continue;
            }
            kept.push({ piece, group });
          }
          let problem;
          try { problem = capMismatch({ body: body.shape, plane, pieces: kept.map((k) => k.piece), curves, others, size }); }
          catch { problem = 'its cut could not be checked'; }
          if (problem) { failed.push({ planeIndex, reason: problem }); return; }
          if (!kept.length) return;
          const cap = { triangles: [], faces: [], outlines: [], vertices: mesh.vertices, normals: mesh.normals };
          for (const { piece, group } of kept) {
            const start = cap.triangles.length / 3;
            for (let at = group.start; at < group.start + group.count; at++) cap.triangles.push(mesh.triangles[at]);
            cap.faces.push({ body: body.id, planeIndex, area: areaOf(piece), start, count: group.count / 3 });
            const edges = piece.edges;
            try {
              for (const edge of edges) {
                const curve = edge.curve;
                try {
                  const points = []; const count = curve.curveType === 'LINE' ? 1 : 64;
                  for (let step = 0; step <= count; step++) { const sample = curve.pointAt(step/count); points.push(...sample.toTuple()); sample.delete(); }
                  cap.outlines.push({ body: body.id, planeIndex, points });
                } finally { curve.delete(); }
              }
            } finally { release(edges); }
          }
          made.push(cap);
        } finally { release(pieces); shape.delete(); release(curves); }
      });
      if (failed.length) {
        let sound = null;
        try { sound = soundSolid(body.shape, signedVolume); } catch { sound = false; }
        for (const { planeIndex, reason } of failed) inexact.push({ body: body.id, planeIndex, reason, sound });
        continue;
      }
      for (const cap of made) {
        const offset = vertices.length / 3, first = triangles.length / 3;
        for (const index of cap.triangles) triangles.push(index + offset);
        for (const face of cap.faces) faces.push({ ...face, start: face.start + first });
        outlines.push(...cap.outlines);
        for (const value of cap.vertices) vertices.push(value); for (const value of cap.normals) normals.push(value);
      }
    } finally { progress({ phase: 'section', current: ++completed, total: selected.length }); }
  }
  return { planes, caps: { vertices: new Float32Array(vertices), normals: new Float32Array(normals), triangles: new Uint32Array(triangles), faces }, outlines, inexact };
}

export function runSolidAnalysis(bodies, request, progress = () => {}) {
  if (request?.op === 'batch') {
    if (!Array.isArray(request.queries) || request.queries.length > 1000) throw new Error('Choose a valid analysis batch.');
    return { results: request.queries.map((query, index) => {
      try {
        if (query.op === 'batch') throw new Error('Nested analysis batches are not supported.');
        return { id: query.id, result: runSolidAnalysis(bodies, query, (update) => progress({ ...update, query: query.id, queryIndex: index, queryCount: request.queries.length })) };
      } catch (error) { return { id: query.id, error: error.message }; }
    }) };
  }
  if(ASSET_ANALYSES.includes(request?.op))return runAssetAnalysis(bodies,request,progress);
  if (request?.op === 'drawingView') return projectDrawingView(bodies, request, progress);
  const exact=bodies.filter(body=>body.shape);
  const solid=exact.filter(body=>body.kind!=='surface');
  if (['draft','minimumRadius','accessibility','designAdvice'].includes(request?.op)) return runManufacturingAnalysis(solid, request, progress);
  if (request?.op === 'surfaceMesh') return surfaceMesh(exact,request,progress);
  if (request?.op === 'isocurves') return isocurves(exact,request,progress);
  if (request?.op === 'edgeCombs') return edgeCombs(exact,request,progress);
  if (request?.op === 'centerOfMass') return centerOfMass(solid, request.bodies, request);
  if (request?.op === 'interference') return interference(solid, request, progress);
  if (request?.op === 'section') return sectionAnalysis(solid, request, progress);
  throw new Error('Unknown solid analysis.');
}
