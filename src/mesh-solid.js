import { prepareConversionMesh } from './mesh-simplify.js';
// Explicit, nondestructive conversion of a closed STL to a faceted exact solid.
// Preserve detail by default; optional saved simplification reduces the faceted boundary.
// Never fill missing triangles or fit analytic curves.
import { cast, getOC, makeCompound, makePolygon, measureVolume } from 'replicad';
import { validateTriangleMesh } from './mesh-import.js';
import { importedSummary, promoteSewnSurfaces } from './imported-brep.js';

export const MESH_SOLID_MAX_TRIANGLES = 20000;
const free = (items) => items.forEach(item => item?.delete());

export function meshToSolid(input, { tolerance = 1e-6, simplification, report = () => {} } = {}) {
  const started = performance.now();
  if (!Number.isFinite(tolerance) || tolerance < 1e-7 || tolerance > 1e-4) throw new Error('Conversion tolerance must be between 0.0000001 and 0.0001 mm.');
  const source = validateTriangleMesh(input);
  if (!simplification && source.triangles.length / 3 > MESH_SOLID_MAX_TRIANGLES) throw new Error('Convert Mesh to Solid supports up to 20,000 triangles. Choose simplified detail or reduce the source mesh.');
  const {mesh,stats} = prepareConversionMesh(source,simplification);
  if (mesh.triangles.length / 3 > MESH_SOLID_MAX_TRIANGLES) throw new Error('The chosen error estimate keeps more than 20,000 triangles. Increase the simplification error or reduce the source mesh.');
  const faces = [];
  let compound, sewer, sewn, promoted, result;
  let expectedVolume = 0;
  // Use a local origin to avoid cancellation on a small part far from world zero.
  const origin = mesh.vertices.slice(0, 3);
  try {
    for (let at = 0; at < mesh.triangles.length; at += 3) {
      const points = mesh.triangles.slice(at, at + 3).map(index => mesh.vertices.slice(index * 3, index * 3 + 3));
      const [a, b, c] = points.map(point => point.map((value, axis) => value - origin[axis]));
      expectedVolume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      faces.push(makePolygon(points));
    }
    compound = makeCompound(faces.splice(0));
    sewer = new (getOC()).BRepBuilderAPI_Sewing(tolerance, true, true, true, false);
    sewer.Add(compound.wrapped);
    sewer.Perform();
    if (sewer.NbFreeEdges() || sewer.NbMultipleEdges()) throw new Error('The mesh could not be sewn into a closed manifold boundary. Repair the STL before conversion.');
    sewn = cast(sewer.SewedShape());
    const assembly = promoteSewnSurfaces(sewn, tolerance);
    promoted = assembly.shape;
    if (assembly.diagnostics.length) throw new Error('The mesh could not form a valid solid. Repair the STL before conversion.');
    // OCCT unifies adjacent coplanar triangles, including planar faces with holes.
    result = promoted.simplify();
    const summary = importedSummary(result, { tolerance, level: 'standard', intersectionOptions: { planarSeparation: true, maxPairs: 20000 } });
    if (!summary.valid || summary.freeEdges || summary.multipleEdges || summary.solids !== 1) throw new Error(summary.solids > 1
      ? 'This mesh contains separate solid parts. Import each connected part separately before conversion.'
      : 'The mesh does not form one valid solid without self-intersections. Repair the STL before conversion.');
    const volume = Math.abs(measureVolume(result));
    if (!(volume > tolerance ** 3) || Math.abs(volume - Math.abs(expectedVolume)) > Math.max(tolerance ** 3, volume * 1e-5)) throw new Error('Conversion would change the enclosed material volume. Check the mesh orientation and internal shells.');
    report({...stats,convertedVolumeMm3:volume,solidFaces:summary.faces,elapsedMs:performance.now()-started});
    const solid = result;
    result = null;
    return solid;
  } finally {
    free(faces);
    result?.delete();
    promoted?.delete();
    sewn?.delete();
    sewer?.delete();
    compound?.delete();
  }
}
