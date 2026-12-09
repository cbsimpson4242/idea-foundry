import { readFile } from 'node:fs/promises';
import { makeBox, makeCompound, makeCylinder } from 'replicad';
import { initializeKernel } from '../src/kernel.js';

// Real geometry files for the browser suites: STL meshes written by hand (ASCII and binary) and STEP files written by OpenCascade.
let kernel = null;
const ready = () => (kernel ??= readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))).then((wasmBinary) => initializeKernel({ wasmBinary })));

// A cube of edge `size` from (x, y, z), as 12 outward-facing triangles.
export function cubeTriangles(size = 10, [x, y, z] = [0, 0, 0]) {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map((p) => [x + p[0] * size, y + p[1] * size, z + p[2] * size]);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
  return quads.flatMap(([a, b, c, d]) => [[v[a], v[b], v[c]], [v[a], v[c], v[d]]]);
}
const normalOf = ([a, b, c]) => {
  const u = b.map((n, i) => n - a[i]), w = c.map((n, i) => n - a[i]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const length = Math.hypot(...n) || 1;
  return n.map((value) => value / length);
};
export function asciiStl(triangles, name = 'cube') {
  const lines = [`solid ${name}`];
  for (const tri of triangles) { lines.push(`facet normal ${normalOf(tri).join(' ')}`, 'outer loop', ...tri.map((p) => `vertex ${p.join(' ')}`), 'endloop', 'endfacet'); }
  lines.push(`endsolid ${name}`);
  return Buffer.from(lines.join('\n') + '\n');
}
// Binary STL; the 80-byte header deliberately starts with the word "solid" like many exporters do.
export function binaryStl(triangles, header = 'solid binary cube') {
  const buffer = Buffer.alloc(84 + triangles.length * 50);
  buffer.write(header, 0, 'latin1');
  buffer.writeUInt32LE(triangles.length, 80);
  triangles.forEach((tri, index) => {
    const at = 84 + index * 50;
    normalOf(tri).forEach((value, i) => buffer.writeFloatLE(value, at + i * 4));
    tri.forEach((point, p) => point.forEach((value, i) => buffer.writeFloatLE(value, at + 12 + p * 12 + i * 4)));
  });
  return buffer;
}
const bytes = async (shape) => Buffer.from(await shape.blobSTEP().arrayBuffer());
export async function stepFixtures() {
  await ready();
  const plate = makeBox([0, 0, 0], [40, 30, 6]);
  const hole = makeCylinder(2.6, 20, [20, 15, -5], [0, 0, 1]);
  const drilled = plate.cut(hole);
  const box = makeBox([0, 0, 0], [10, 10, 10]);
  const faces = box.faces;
  const quiltShape = makeCompound(faces.slice(0, 5));
  const surfaces = makeCompound(box.faces);
  const result = { drilled: await bytes(drilled), quilt: await bytes(quiltShape), surfaces: await bytes(surfaces), box: await bytes(box) };
  for (const shape of [plate, hole, drilled, box, quiltShape, surfaces]) shape.delete();
  return result;
}


export async function dividedTrayStl() {
  await ready();
  const outer=makeBox([0,0,0],[40,30,10]),left=makeBox([2,2,2],[19,28,12]),right=makeBox([21,2,2],[38,28,12]);
  let cut,shape;
  try {
    cut=outer.cut(left);shape=cut.cut(right);
    const mesh=shape.mesh();
    return binaryStl(Array.from({length:mesh.triangles.length/3},(_,at)=>[0,1,2].map(offset=>mesh.vertices.slice(mesh.triangles[at*3+offset]*3,mesh.triangles[at*3+offset]*3+3))));
  } finally {shape?.delete();cut?.delete();outer.delete();left.delete();right.delete();}
}
