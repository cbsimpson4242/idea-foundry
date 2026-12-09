// Project files for the project store browser suite (tests/project-store-browser.js), written as src/project.js writes them.
import { serializeProject } from '../src/project.js';

export const box = (id, u, { length = 10, width = 10, height = 10 } = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length, width, height });
// A project of `count` boxes side by side.
export const boxesProject = (name, count = 1) => serializeProject({ name, features: Array.from({ length: count }, (_, i) => box(`f${i + 1}`, i * 20)) });

// A large project: `copies` imported meshes (each a wavy grid of `side` × `side` vertices with full-precision coordinates, side by
// side) and a box. About 100 bytes of JSON per vertex: three copies of side 260 are about 20 MB.
export function largeProject(name, { side = 260, copies = 3 } = {}) {
  const mesh = (index) => {
    const vertices = new Float64Array(side * side * 3);
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const at = (j * side + i) * 3;
        vertices[at] = index * side * 0.3 + i * 0.25 + 1e-7 * Math.sin(i * 7.1 + j);
        vertices[at + 1] = j * 0.25 + 1e-7 * Math.cos(j * 3.3 + i);
        vertices[at + 2] = 2 + Math.sin(i / 9) * Math.cos(j / 11);
      }
    }
    const triangles = new Uint32Array((side - 1) * (side - 1) * 6);
    let t = 0;
    for (let j = 0; j < side - 1; j++) {
      for (let i = 0; i < side - 1; i++) {
        const a = j * side + i, b = a + 1, c = a + side, d = c + 1;
        triangles[t++] = a; triangles[t++] = b; triangles[t++] = d;
        triangles[t++] = a; triangles[t++] = d; triangles[t++] = c;
      }
    }
    return { id: `f${index + 1}`, type: 'mesh', name: `Scan ${index + 1}`, vertices, triangles, groupAngle: 20 };
  };
  return serializeProject({ name, features: [...Array.from({ length: copies }, (_, index) => mesh(index)), box(`f${copies + 1}`, -30)] });
}
