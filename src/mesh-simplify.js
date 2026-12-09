import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { generateMeshFaceGroups, validateTriangleMesh } from './mesh-import.js';
import { validateMeshSimplification } from './mesh-convert-settings.js';

let initialized = false;
export async function initializeMeshSimplifier() {
  if (!MeshoptSimplifier.supported) return;
  try { await MeshoptSimplifier.ready; initialized = true; }
  catch { initialized = false; } // Preserve conversion and native editing remain available.
}

// Weld only identical source positions; no tolerance-based repair or coordinate rounding.
function weld(mesh) {
  const map = new Map(), vertices = [], remap = [];
  for (let at = 0; at < mesh.vertices.length; at += 3) {
    const point = mesh.vertices.slice(at, at + 3), key = point.join('|');
    if (!map.has(key)) { map.set(key, vertices.length / 3); vertices.push(...point); }
    remap.push(map.get(key));
  }
  return { vertices, triangles: mesh.triangles.map(index => remap[index]) };
}

// Per-connected-boundary Euler characteristic and orientation protect shell count,
// cavities and through-hole topology. Exact geometric validity is checked after conversion.
function topology(mesh) {
  const count = mesh.vertices.length / 3, parent = Array.from({length:count}, (_,index) => index), edges = new Set(), used = new Set();
  const find = index => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
  const union = (a,b) => { a=find(a); b=find(b); if(a!==b) parent[b]=a; };
  for (let at=0;at<mesh.triangles.length;at+=3) {
    const tri=mesh.triangles.slice(at,at+3);
    for(let i=0;i<3;i++) { const a=tri[i],b=tri[(i+1)%3]; used.add(a); union(a,b); edges.add(Math.min(a,b)*count+Math.max(a,b)); }
  }
  const groups = new Map();
  for (const index of used) { const root=find(index); if(!groups.has(root)) groups.set(root,{v:0,e:0,f:0,volume:0,origin:mesh.vertices.slice(index*3,index*3+3)}); groups.get(root).v++; }
  for(const edge of edges) groups.get(find(Math.floor(edge/count))).e++;
  for(let at=0;at<mesh.triangles.length;at+=3) {
    const group=groups.get(find(mesh.triangles[at])); group.f++;
    const [a,b,c]=mesh.triangles.slice(at,at+3).map(index=>mesh.vertices.slice(index*3,index*3+3).map((value,axis)=>value-group.origin[axis]));
    group.volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
  }
  return [...groups.values()].map(group=>({euler:group.v-group.e+group.f,sign:Math.sign(group.volume),volume:group.volume}));
}
const signature = groups => groups.map(group=>`${group.euler}:${group.sign}`).sort().join('|');
const volume = groups => Math.abs(groups.reduce((sum,group)=>sum+group.volume,0));
function closed(mesh) {
  const report=generateMeshFaceGroups(mesh,{angle:0});
  if(report.boundaryEdges)throw new Error('The mesh has open boundary edges. Repair it to a closed mesh before conversion.');
  if(report.nonManifoldEdges)throw new Error('The mesh has non-manifold edges. Repair it before conversion.');
  if(report.inconsistentEdges)throw new Error('The mesh has inconsistent triangle orientation. Repair its normals before conversion.');
}

export function prepareConversionMesh(input, simplification) {
  validateMeshSimplification(simplification);
  const source=validateTriangleMesh(input);
  closed(source);
  const sourceWelded=weld(source), before=topology(sourceWelded), inputTriangles=source.triangles.length/3;
  const stats={inputTriangles,outputTriangles:inputTriangles,estimatedErrorMm:0,requestedErrorMm:simplification?.maxErrorMm??0,targetTriangles:simplification?.targetTriangles??inputTriangles,originalVolumeMm3:volume(before),meshVolumeMm3:volume(before),volumeChangePercent:0,simplified:false};
  if(!simplification || simplification.targetTriangles>=inputTriangles) return {mesh:source,stats};
  if(!initialized)throw new Error('The mesh simplifier is not available. Choose Preserve original detail.');
  // Local coordinates retain float precision on a small object placed far from zero.
  // Only the returned indices are used: retained source coordinates stay double precision.
  const origin=sourceWelded.vertices.slice(0,3),positions=new Float32Array(sourceWelded.vertices.map((value,index)=>value-origin[index%3]));
  const [indices,error]=MeshoptSimplifier.simplify(new Uint32Array(sourceWelded.triangles),positions,3,simplification.targetTriangles*3,simplification.maxErrorMm,['ErrorAbsolute','LockBorder']);
  if(!Number.isFinite(error)||error>simplification.maxErrorMm*(1+1e-5))throw new Error('Simplification exceeded its requested error estimate. Use a finer setting.');
  if(!indices.length)throw new Error('Simplification removed the body. Choose a finer detail setting.');
  const reduced=validateTriangleMesh({vertices:sourceWelded.vertices,triangles:indices});
  closed(reduced);
  const after=topology(reduced);
  if(signature(before)!==signature(after))throw new Error('Simplification would change an opening, cavity or connected shell. Choose a finer detail setting.');
  stats.outputTriangles=indices.length/3;
  stats.estimatedErrorMm=error;
  stats.meshVolumeMm3=volume(after);
  stats.volumeChangePercent=stats.originalVolumeMm3 ? (stats.meshVolumeMm3/stats.originalVolumeMm3-1)*100 : 0;
  stats.simplified=stats.outputTriangles<inputTriangles;
  return {mesh:reduced,stats};
}
