// Shell modifies one exact solid. Face references belong to the input body, before this
// feature: index plus exact centre and bounds guard against a stale/reordered face list.
// A face picked on a named face also stores the face's persistent name (face-names.js, docs/TOPOLOGY_NAMING.md):
// `{ index, center, plane?, source?, name? }`. The kernel finds the face by that name first and brings the stored index and
// centre up to date with it, so the Shell follows upstream edits; without a name it is found exactly as before.
import { checkFaceName, storedFaceName } from './face-names.js';
export const isShell = feature => feature?.type === 'shell';
export const SHELL_DIRECTIONS = ['inside', 'outside', 'both'];
export const SHELL_KINDS = ['sharp', 'rounded'];
export const MIN_SHELL_THICKNESS = 0.01;
export const MAX_SHELL_FACES = 128;
const SOURCE_NORMALS = new Set(['+x', '-x', '+y', '-y', '+z', '-z', '+r', '-r', '+u', '-u', '+n', '-n', 'free']);
const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
export function shellFaceReference(face) {
  if (!face || !Number.isInteger(face.index) || !vector(face.center)) throw new Error('Select an exact solid face.');
  return { index: face.index, center: [...face.center], ...(face.plane ? { plane: structuredClone(face.plane) } : {}), ...(face.ref ? { source: structuredClone(face.ref) } : {}), ...(face.name ? { name: storedFaceName(face.name) } : {}) };
}
export function validateShell(feature) {
  if (!feature || typeof feature.body !== 'string' || !feature.body) throw new Error('Select a solid body or faces to shell.');
  if (!Array.isArray(feature.faces) || feature.faces.length > MAX_SHELL_FACES) throw new Error(`Select at most ${MAX_SHELL_FACES} faces to remove.`);
  const indices = new Set();
  for (const face of feature.faces) {
    if (!Number.isInteger(face?.index) || face.index < 0 || !vector(face.center) || indices.has(face.index)) throw new Error('A Shell face reference is invalid or duplicated.');
    // Axis faces use ±x/±y/±z. A primitive on a tilted plane uses ±r/±u/±n
    // (sketch right, sketch up, extrusion normal). `free` is an unmatched planar normal.
    if (face.source && (typeof face.source.feature !== 'string' || !SOURCE_NORMALS.has(face.source.normal))) throw new Error('A Shell source face is invalid.');
    checkFaceName(face.name, 'Shell face', { body: false });
    indices.add(face.index);
  }
  if (!SHELL_DIRECTIONS.includes(feature.direction)) throw new Error('Choose Inside, Outside, or Both.');
  if (!SHELL_KINDS.includes(feature.kind)) throw new Error('Choose Sharp Offset or Rounded Offset.');
  if (feature.tangentChain !== undefined && typeof feature.tangentChain !== 'boolean') throw new Error('Tangent Chain must be on or off.');
  for (const side of ['inside', 'outside']) {
    const value = feature[`${side}Thickness`];
    if (feature.direction === side || feature.direction === 'both') {
      if (!Number.isFinite(value) || value < MIN_SHELL_THICKNESS) throw new Error(`${side === 'inside' ? 'Inside' : 'Outside'} Thickness must be at least ${MIN_SHELL_THICKNESS} mm.`);
    } else if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error('Wall thickness must be a finite, nonnegative number.');
  }
}
export const shellEqual = (a, b) => a.body === b.body && a.direction === b.direction && a.kind === b.kind &&
  a.insideThickness === b.insideThickness && a.outsideThickness === b.outsideThickness && Boolean(a.tangentChain) === Boolean(b.tangentChain) &&
  JSON.stringify(a.faces) === JSON.stringify(b.faces);
export function describeShell(feature, format = String) {
  const values = feature.direction === 'both' ? `${format(feature.insideThickness)} inside / ${format(feature.outsideThickness)} outside` : `${format(feature[`${feature.direction}Thickness`])} ${feature.direction}`;
  return `Shell · ${values} mm · ${feature.faces.length ? `${feature.faces.length} face${feature.faces.length === 1 ? '' : 's'} removed` : 'closed body'}`;
}
