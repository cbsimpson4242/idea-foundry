// Shared by the 3MF tests: read a package back with a deliberately small, independent parser.
import { readZip } from '../src/zip.js';

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
const unescape = (value) => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export async function readPackage(bytes) {
  const files = await readZip(bytes);
  const text = (name) => new TextDecoder().decode(files.get(name));
  const xml = text('3D/3dmodel.model');
  const model = attrs(xml.match(/<model\b[^>]*>/)[0]);
  const metadata = Object.fromEntries([...xml.matchAll(/<metadata name="([^"]+)">([^<]*)<\/metadata>/g)].map((match) => [match[1], unescape(match[2])]));
  const materials = [...xml.matchAll(/<base\b([^>]*)\/>/g)].map((match) => attrs(match[1]));
  const objects = [...xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)].map((match) => {
    const own = attrs(match[1]);
    const vertices = [...match[2].matchAll(/<vertex\b([^>]*)\/>/g)].map((vertex) => { const a = attrs(vertex[1]); return [Number(a.x), Number(a.y), Number(a.z)]; });
    const triangles = [...match[2].matchAll(/<triangle\b([^>]*)\/>/g)].map((triangle) => { const a = attrs(triangle[1]); return [Number(a.v1), Number(a.v2), Number(a.v3)]; });
    return { ...own, name: unescape(own.name), vertices, triangles };
  });
  const items = [...xml.matchAll(/<item\b([^>]*)\/>/g)].map((match) => attrs(match[1]));
  return { files, names: [...files.keys()], xml, model, metadata, materials, objects, items, contentTypes: text('[Content_Types].xml'), rels: text('_rels/.rels') };
}

export function signedVolume(object) {
  let volume = 0;
  for (const [i, j, k] of object.triangles) {
    const [a, b, c] = [object.vertices[i], object.vertices[j], object.vertices[k]];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return volume;
}

export function boundsOf(objects) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const object of objects) for (const vertex of object.vertices) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], vertex[axis]); max[axis] = Math.max(max[axis], vertex[axis]); }
  return { min, max };
}

// Every undirected edge used exactly twice, once in each direction.
export function isClosedManifold(object) {
  const uses = new Map();
  for (const [a, b, c] of object.triangles) for (const [from, to] of [[a, b], [b, c], [c, a]]) uses.set(`${from}>${to}`, (uses.get(`${from}>${to}`) ?? 0) + 1);
  for (const [key, count] of uses) {
    const [from, to] = key.split('>');
    if (count !== 1 || uses.get(`${to}>${from}`) !== 1) return false;
  }
  return true;
}

// A display-style mesh (vertices duplicated per triangle, one face per triangle) from lists of triangles of points.
export function displayMesh(bodies) {
  const vertices = [], normals = [], triangles = [], faces = [], summary = [];
  for (const body of bodies) {
    body.triangles.forEach(([a, b, c], at) => {
      // `normalTriangles` lets a test store normals that disagree with the winding (as a mis-wound face would).
      const [na, nb, nc] = body.normalTriangles?.[at] ?? [a, b, c];
      const u = nb.map((n, i) => n - na[i]), v = nc.map((n, i) => n - na[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n) || 1;
      const base = vertices.length / 3;
      faces.push({ body: body.id, start: triangles.length / 3, count: 1, index: faces.length });
      for (const p of [a, b, c]) { vertices.push(...p); normals.push(...n.map((x) => x / length)); }
      triangles.push(base, base + 1, base + 2);
    });
    summary.push({ id: body.id, volume: 0, ...(body.kind ? { kind: body.kind } : {}), ...(body.name ? { name: body.name } : {}) });
  }
  return { vertices: new Float32Array(vertices), normals: new Float32Array(normals), triangles: new Uint32Array(triangles), faces, edges: [], bodies: summary, volume: 0 };
}

// A cube of edge `size` from `origin`: 12 triangles wound counter-clockwise seen from outside.
export function cube(size = 10, [x, y, z] = [0, 0, 0], { inside = false } = {}) {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map((p) => [x + p[0] * size, y + p[1] * size, z + p[2] * size]);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
  const out = quads.flatMap(([a, b, c, d]) => [[v[a], v[b], v[c]], [v[a], v[c], v[d]]]);
  return inside ? out.map(([a, b, c]) => [a, c, b]) : out;
}

// Volume of one body of a display mesh computed from its own triangles (what a slicer would see), not the exact B-rep volume.
export function meshBodyVolume(mesh, bodyId) {
  let volume = 0;
  for (const face of mesh.faces) {
    if (face.body !== bodyId) continue;
    for (let t = face.start; t < face.start + face.count; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => mesh.vertices[mesh.triangles[t * 3 + k] * 3 + axis]));
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return volume;
}
