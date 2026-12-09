import { getOC, iterTopo, makeCompound, makeVertex, measureShapeSurfaceProperties, measureShapeVolumeProperties } from 'replicad';
import { edgeMatches, orderedEnds } from './round.js';
import { validPoint } from './inspect.js';
import { circularMeasurements } from './inspect-circles.js';
import { smoothFaceAdjacency } from './face-adjacency-kernel.js';
import { walkAdjacency } from './face-chain.js';

// Exact Inspect > Measure queries against the bodies of one evaluated document. Everything here asks
// OCCT about the real B-rep: edge lengths and circle radii from the curve, face areas and cylinder radii
// from the surface, and minimum distances from BRepExtrema_DistShapeShape between the bounded shapes
// themselves (vertices, edges, faces, solids). Nothing is derived from bounding boxes, the display
// tessellation or infinite planes. A reference that no longer matches the geometry is refused.
const EDGE_SAMPLES = 48;
const MIN_EDGE = 1e-7; // shorter edges are degenerate (sphere poles) and cannot be picked
const POINT_MATCH = 1e-6;
const FACE_MATCH = 1e-5;

export class StaleReference extends Error {
  constructor(message) { super(message); this.stale = true; }
}

const free = (items) => items.forEach((item) => { try { item.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { const values = vector.toTuple(); vector.delete(); return values; };
const pointTuple = (point) => { const values = [point.X(), point.Y(), point.Z()]; point.delete(); return values; };
const directionTuple = (direction) => { const values = [direction.X(), direction.Y(), direction.Z()]; direction.delete(); return values; };
const near = (a, b, tolerance) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance);
const unit = (vector) => { const length = Math.hypot(...vector); return length > 0 ? vector.map((value) => value / length) : vector; };

// Minimum distance between two bounded shapes. `points` is one closest pair; `solutions` counts the pairs
// OCCT found at the minimum (several for parallel edges and faces: the value is exact, the pair is one of many).
export function distanceBetween(first, second) {
  const tool = new (getOC()).BRepExtrema_DistShapeShape();
  try {
    tool.LoadS1(first.wrapped);
    tool.LoadS2(second.wrapped);
    if (!tool.Perform() || tool.NbSolution() < 1) return { unsupported: 'OCCT found no minimum distance for this pair' };
    const inside = tool.InnerSolution();
    const near1 = tool.PointOnShape1(1);
    const near2 = tool.PointOnShape2(1);
    return { value: inside ? 0 : tool.Value(), points: [pointTuple(near1), pointTuple(near2)], solutions: tool.NbSolution(), inside };
  } catch {
    return { unsupported: 'OCCT could not compute the distance for this pair' };
  } finally {
    free([tool]);
  }
}

export function createInspector(bodies) {
  const oc = getOC();
  const owned = [];
  const keep = (items) => { owned.push(...items); return items; };
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const topologies = new Map();
  const bodyOf = (id) => {
    const body = byId.get(id);
    if (!body) throw new StaleReference(`Body ${id} no longer exists.`);
    return body;
  };

  // Faces, edges and vertices of one body in OCCT's own order. Seam edges (a closed surface's cut line) and
  // degenerate edges are not geometry anyone sees, so they are never selectable.
  function topology(body) {
    let top = topologies.get(body.id);
    if (top) return top;
    const faces = keep(body.shape.faces);
    const edges = keep(body.shape.edges);
    const seams = new Set();
    for (const face of faces) {
      const surface = face.surface;
      const type = surface.surfaceType;
      surface.delete();
      if (type === 'PLANE') continue;
      for (const own of keep(face.edges)) {
        const at = edges.findIndex((edge) => edge.isSame(own));
        if (at >= 0 && oc.BRep_Tool.IsClosed(own.wrapped, face.wrapped)) seams.add(at);
      }
    }
    const vertices = [];
    for (const vertex of iterTopo(body.shape.wrapped, 'vertex')) {
      vertices.push(pointTuple(oc.BRep_Tool.Pnt(vertex)));
      vertex.delete();
    }
    top = { body, faces, edges, seams, vertices, edgeData: new Map(), faceData: new Map() };
    topologies.set(body.id, top);
    return top;
  }

  // Exact description of one edge. `samples` adds the polyline the viewport draws and picks.
  function edgeInfo(top, index, samples = false) {
    const cached = top.edgeData.get(index);
    if (cached && (!samples || cached.points)) return cached;
    const edge = top.edges[index];
    const curve = edge.curve;
    try {
      const type = curve.curveType;
      const [a, b] = orderedEnds(tuple(curve.startPoint), tuple(curve.endPoint));
      const info = { kind: 'edge', curve: type, length: edge.length, a, b, m: tuple(curve.pointAt(0.5)), closed: near(a, b, POINT_MATCH) };
      if (type === 'LINE') info.direction = unit(b.map((value, axis) => value - a[axis]));
      if (type === 'CIRCLE') {
        const circle = curve.wrapped.Circle();
        info.radius = circle.Radius();
        info.center = pointTuple(circle.Location());
        const axis = circle.Axis();
        info.axis = directionTuple(axis.Direction());
        axis.delete();
        circle.delete();
      }
      if (samples) {
        const steps = type === 'LINE' ? 1 : EDGE_SAMPLES;
        info.points = [];
        for (let step = 0; step <= steps; step++) info.points.push(...tuple(curve.pointAt(step / steps)));
      }
      top.edgeData.set(index, info);
      return info;
    } finally {
      curve.delete();
    }
  }
  const selectableEdges = (top) => top.edges.map((_, index) => index).filter((index) => {
    if (top.seams.has(index)) return false;
    if (top.edgeData.has(index)) return top.edgeData.get(index).length >= MIN_EDGE;
    return top.edges[index].length >= MIN_EDGE;
  });

  function faceInfo(top, index) {
    const cached = top.faceData.get(index);
    if (cached) return cached;
    const face = top.faces[index];
    const surface = face.surface;
    try {
      const type = surface.surfaceType;
      const properties = measureShapeSurfaceProperties(face);
      const area = properties.area;
      properties.delete();
      let perimeter = 0;
      for (const own of keep(face.edges)) if (!oc.BRep_Tool.IsClosed(own.wrapped, face.wrapped)) perimeter += own.length;
      const centre = face.center;
      const info = { kind: 'face', surface: type, area, perimeter, center: centre.toTuple() };
      if (type === 'PLANE') {
        info.normal = unit(tuple(face.normalAt(centre)));
        const boundary = keep(face.edges);
        if (boundary.length === 1) {
          const at = top.edges.findIndex((edge) => edge.isSame(boundary[0]));
          if (at >= 0) {
            const edge = edgeInfo(top, at);
            if (edge.curve === 'CIRCLE' && edge.closed && Math.abs(area - Math.PI*edge.radius**2) <= 1e-7*Math.max(1,area)) {
              info.circle = { center: edge.center, radius: edge.radius, axis: edge.axis, closed: true };
            }
          }
        }
      }
      centre.delete();
      if (type === 'CYLINDRE') {
        const cylinder = surface.wrapped.Cylinder();
        info.radius = cylinder.Radius();
        const axis = cylinder.Axis();
        info.axis = directionTuple(axis.Direction());
        axis.delete();
        cylinder.delete();
      }
      if (type === 'SPHERE') {
        const sphere = surface.wrapped.Sphere();
        info.radius = sphere.Radius();
        info.sphereCenter = pointTuple(sphere.Location());
        sphere.delete();
      }
      top.faceData.set(index, info);
      return info;
    } finally {
      surface.delete();
    }
  }

  function bodyInfo(body) {
    const top = topology(body);
    const volume = body.kind==='surface'?null:measureShapeVolumeProperties(body.shape);
    const surface = measureShapeSurfaceProperties(body.shape);
    const info = { kind: 'body', id: body.id, volume: volume?.volume??null, centroid: volume?.centerOfMass??surface.centerOfMass, area: surface.area, faces: top.faces.length };
    volume?.delete();
    surface.delete();
    return info;
  }

  // ---- Resolving references to live geometry -----------------------------------------------
  function resolveFace(entity) {
    const top = topology(bodyOf(entity.body));
    if (!validPoint(entity.center)) throw new StaleReference('The selected face cannot be verified; select it again.');
    const matches = (index) => near(faceInfo(top, index).center, entity.center, FACE_MATCH);
    let index = entity.index;
    if (!(Number.isInteger(index) && top.faces[index] && matches(index))) {
      const found = top.faces.map((_, at) => at).filter(matches);
      if (found.length !== 1) throw new StaleReference('The selected face no longer exists.');
      [index] = found;
    }
    return { shape: top.faces[index], info: faceInfo(top, index) };
  }
  function resolveEdge(entity) {
    const top = topology(bodyOf(entity.body));
    if (![entity.a, entity.m, entity.b].every(validPoint)) throw new StaleReference('The selected edge cannot be verified; select it again.');
    const matches = (index) => edgeMatches(edgeInfo(top, index), entity);
    let index = entity.index;
    if (!(Number.isInteger(index) && top.edges[index] && !top.seams.has(index) && matches(index))) {
      const found = selectableEdges(top).filter(matches);
      if (found.length !== 1) throw new StaleReference('The selected edge no longer exists.');
      [index] = found;
    }
    return { shape: top.edges[index], info: edgeInfo(top, index) };
  }
  function resolveVertex(entity) {
    if (!validPoint(entity.point)) throw new StaleReference('The selected point is not valid.');
    if (!entity.origin && entity.body) {
      const top = topology(bodyOf(entity.body));
      let exists;
      if (!entity.snap) exists = top.vertices.some((point) => near(point, entity.point, POINT_MATCH));
      else if (entity.snap === 'face') exists = top.faces.some((face, at) => faceInfo(top, at).surface === 'PLANE' && near(faceInfo(top, at).center, entity.point, FACE_MATCH));
      else {
        const edges = selectableEdges(top).map((at) => edgeInfo(top, at));
        exists = entity.snap === 'mid' ? edges.some((edge) => near(edge.m, entity.point, FACE_MATCH))
          : edges.some((edge) => edge.center && near(edge.center, entity.point, FACE_MATCH));
      }
      if (!exists) throw new StaleReference('The selected point no longer exists.');
    }
    const shape = makeVertex(entity.point);
    keep([shape]);
    return { shape, info: { kind: 'vertex', point: [...entity.point] } };
  }
  function resolve(entity) {
    if (entity?.type === 'vertex') return resolveVertex(entity);
    if (entity?.type === 'edge') return resolveEdge(entity);
    if (entity?.type === 'face') return resolveFace(entity);
    if(entity?.type==='component'){
      if(typeof entity.component!=='string'||!Array.isArray(entity.bodies)||!entity.bodies.length||new Set(entity.bodies).size!==entity.bodies.length)throw new StaleReference('Choose a nonempty component.');
      const members=entity.bodies.map(bodyOf);
      if(members.some(body=>body.inspectOnly||body.kind==='surface'))throw new Error('Component Measure requires exact solid bodies.');
      const shape=makeCompound(members.map(body=>body.shape.clone()));keep([shape]);
      return {shape,info:{...bodyInfo({id:'component:'+entity.component,shape}),kind:'component',component:entity.component,bodies:[...entity.bodies]}};
    }
    if (entity?.type === 'body') { const body = bodyOf(entity.body); return { shape: body.shape, info: bodyInfo(body) }; }
    throw new Error('Select a vertex, edge, face or body to measure.');
  }

  return {
    // Every pickable edge (with the polyline to draw) and vertex of every body.
    topology() {
      const edges = [];
      const vertices = [];
      const profiles = [];
      const owners = [];
      for (const body of bodies) {
        const top = topology(body);
        if (body.inspect) owners.push({ body: body.id, ...body.inspect });
        if (body.inspect?.kind === 'profile') {
          const info = faceInfo(top, 0);
          profiles.push({ body: body.id, index: 0, center: info.center, ...body.inspect });
          continue;
        }
        for (const index of selectableEdges(top)) {
          const { kind, length, direction, axis, closed, curve, ...rest } = edgeInfo(top, index, true);
          edges.push({ body: body.id, index, type: curve, a: rest.a, m: rest.m, b: rest.b, points: rest.points, ...(rest.center ? { center: rest.center } : {}) });
        }
        top.vertices.forEach((point, index) => vertices.push({ body: body.id, index, point }));
      }
      return { bodies: bodies.filter(body => !body.inspectOnly).map((body) => body.id), edges, vertices, profiles, owners };
    },
    // One or two references -> their exact properties and, for two, the minimum distance between them.
    measure(entities) {
      if (!Array.isArray(entities) || entities.length < 1 || entities.length > 2) throw new Error('Measure takes one or two selected items.');
      const resolved = entities.map(resolve);
      const details = resolved.map(({ info }) => info);
      return { details, distance: resolved.length === 2 ? distanceBetween(resolved[0].shape, resolved[1].shape) : null,
        circular: resolved.length === 2 ? circularMeasurements(details[0], details[1]) : null };
    },
    // A double-clicked face -> the faces of its body joined to it through smooth edges, transitively, as indices in the body's exact
    // face list (the mesh face records' `index`), the face itself first. The face must be the one the page shows at that index (its
    // exact centre): an answer about another model's numbering would select the wrong faces, so a mismatch is refused as stale.
    faceChain(entity) {
      const body = bodyOf(entity?.body);
      if (!Number.isInteger(entity.index) || !validPoint(entity.center)) throw new StaleReference('The selected face cannot be verified; select it again.');
      const faces = keep(body.shape.faces);
      const face = faces[entity.index];
      if (!face || !near(tuple(face.center), entity.center, FACE_MATCH)) throw new StaleReference('The selected face no longer exists.');
      const adjacency = smoothFaceAdjacency(faces);
      try { return { body: body.id, faces: walkAdjacency([entity.index], adjacency.neighbours) }; }
      finally { adjacency.dispose(); }
    },
    dispose() { free(owned); owned.length = 0; topologies.clear(); },
  };
}

export function runInspect(bodies, request) {
  const inspector = createInspector(bodies);
  try {
    if (request?.op === 'topology') return inspector.topology();
    if (request?.op === 'measure') return inspector.measure(request.entities);
    if (request?.op === 'face-chain') return inspector.faceChain(request.face);
    throw new Error('Unknown inspect request.');
  } finally {
    inspector.dispose();
  }
}
