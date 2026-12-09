// STL transfer: batch import planning and binary export.
// Import scaling lives in parseSTL (unitless STL -> document millimetres). Export writes the kernel's export
// tessellation of the world model (moves and placements are already in the coordinates), welded and checked
// like 3MF (export-mesh.js). Normals follow the kernel.

import { STL_UNIT_TO_MM, parseSTL } from './mesh-import.js';
import { stlFeature } from './asset-model.js';
import { projectFileName } from './project.js';
import { BAD_COORDINATE, collectExportBodies, droppedTriangles, watertightWarnings } from './export-mesh.js';
import { describeQuality } from './export-quality.js';

export { STL_UNIT_TO_MM };
export const STL_UNIT_OPTIONS = Object.freeze([
  ['mm', 'Millimetres (mm)'],
  ['cm', 'Centimetres (cm)'],
  ['m', 'Metres (m)'],
  ['in', 'Inches (in)'],
  ['ft', 'Feet (ft)'],
]);
const UNIT_LABEL = Object.freeze({ mm: 'millimetres', cm: 'centimetres', m: 'metres', in: 'inches', ft: 'feet' });

export const STL_IMPORT_LIMITS = Object.freeze({
  maxFiles: 24,
  maxBytes: 100_000_000,
  maxTriangles: 250_000,
  maxTotalBytes: 100_000_000,
  maxTotalTriangles: 1_000_000,
});
// 84 + n * 50 bytes stays inside the same 100 MB file budget as import.
export const STL_EXPORT_LIMITS = Object.freeze({
  maxTriangles: 2_000_000,
  maxBytes: 100_000_000,
});

const STL_MIME = new Set(['model/stl', 'application/sla', 'application/vnd.ms-pki.stl']);

export function isStlFile(entry) {
  const name = String(entry?.name ?? '');
  if (/\.stl$/i.test(name)) return true;
  return STL_MIME.has(String(entry?.type ?? '').toLowerCase());
}

export function classifyStlFiles(entries, limits = STL_IMPORT_LIMITS) {
  if (!Array.isArray(entries)) throw new Error('Choose STL files to import.');
  const accepted = [];
  const rejected = [];
  let totalBytes = 0;
  const stl = [];
  for (const entry of entries) {
    const name = String(entry?.name || 'untitled');
    const size = Number(entry?.size);
    const bytes = Number.isFinite(size) && size >= 0 ? size : 0;
    if (!isStlFile(entry)) {
      rejected.push({ name, reason: 'Only STL files can be imported here.', source: entry });
      continue;
    }
    stl.push({ name, size: bytes, source: entry });
  }
  const room = stl.slice(0, limits.maxFiles);
  for (const file of stl.slice(limits.maxFiles)) {
    rejected.push({ name: file.name, reason: `Only ${limits.maxFiles} STL files can be imported at once.`, source: file.source });
  }
  for (const file of room) {
    if (!file.size) {
      rejected.push({ name: file.name, reason: 'The STL file is empty.', source: file.source });
      continue;
    }
    if (file.size > limits.maxBytes) {
      rejected.push({ name: file.name, reason: 'This STL is larger than the 100 MB limit.', source: file.source });
      continue;
    }
    if (totalBytes + file.size > limits.maxTotalBytes) {
      rejected.push({ name: file.name, reason: 'The import would pass the 100 MB total limit.', source: file.source });
      continue;
    }
    totalBytes += file.size;
    accepted.push(file);
  }
  return { accepted, rejected, totalBytes };
}

export function meshNameFromFile(name, used) {
  const base = String(name || 'Imported mesh').replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim() || 'Imported mesh';
  const root = base.slice(0, 160);
  const key = (value) => value.toLowerCase();
  if (!used.has(key(root))) {
    used.add(key(root));
    return root;
  }
  for (let n = 2; n < 10000; n++) {
    const suffix = ` ${n}`;
    const candidate = `${root.slice(0, Math.max(1, 160 - suffix.length))}${suffix}`.trim();
    if (!used.has(key(candidate))) {
      used.add(key(candidate));
      return candidate;
    }
  }
  throw new Error('Too many meshes share this name.');
}

export function featureFromStl(data, { name, units = 'mm', angle = 30, maxTriangles = STL_IMPORT_LIMITS.maxTriangles, maxBytes = STL_IMPORT_LIMITS.maxBytes } = {}) {
  const parsed = parseSTL(data, { units, maxTriangles, maxBytes });
  const feature = stlFeature(parsed, { name, angle });
  return { parsed, feature };
}

export function describeStlImport({ imported = [], failed = [], cancelled = false, units = 'mm' } = {}) {
  const unit = UNIT_LABEL[units] || units;
  const parts = [];
  if (imported.length) {
    const names = imported.map((item) => item.name).filter(Boolean);
    const listed = names.slice(0, 4).join(', ');
    parts.push(`Imported ${imported.length} STL ${imported.length === 1 ? 'mesh' : 'meshes'} in ${unit}${listed ? `: ${listed}${names.length > 4 ? '…' : ''}` : ''}`);
  }
  if (failed.length) {
    const shown = failed.slice(0, 3).map((item) => `${item.name}: ${item.reason}`);
    parts.push(`${failed.length} ${failed.length === 1 ? 'file was' : 'files were'} not imported (${shown.join('; ')}${failed.length > 3 ? '; …' : ''})`);
  }
  if (cancelled) parts.push('Import stopped. Files already added stay in the model; Undo removes them one at a time.');
  else if (imported.length > 1) parts.push('Undo removes one mesh at a time.');
  if (!parts.length) parts.push('No STL files were imported.');
  return parts.join(' · ');
}

export function selectionBodyIds(mesh, selection = {}) {
  const known = new Set((mesh?.bodies ?? []).map((body) => body.id));
  const chosen = new Set();
  for (const id of selection.bodies ?? []) if (known.has(id)) chosen.add(id);
  for (const key of selection.keys ?? []) {
    const id = String(key).split('|')[0];
    if (known.has(id)) chosen.add(id);
  }
  return (mesh?.bodies ?? []).map((body) => body.id).filter((id) => chosen.has(id));
}

// Selected bodies, or the whole model, as one binary STL. Each body is welded and checked exactly as for 3MF (export-mesh.js):
// triangles wound outward, degenerate ones dropped and counted, open and non-manifold edges reported. `prepared` is the mesh's
// collectExportBodies result when the caller has already checked it; `quality` is the tessellation used, for the message.
export function buildBinarySTL(mesh, { bodyIds = null, units = 'mm', names = null, prepared = null, quality = null } = {}) {
  const scale = STL_UNIT_TO_MM[units];
  if (!scale) throw new Error('Choose mm, cm, m, in or ft for the STL.');
  const summaries = mesh?.bodies ?? [];
  if (!mesh || !summaries.length) throw new Error('Nothing to export: the model has no solid or mesh bodies.');
  const chosen = bodyIds ? new Set(bodyIds) : null;
  if (chosen && !summaries.some((body) => chosen.has(body.id))) throw new Error('Nothing to export: the selection is not in the model.');
  const collected = prepared ?? collectExportBodies(mesh, { names, bodyIds });
  const objects = chosen ? collected.objects.filter((object) => chosen.has(object.id)) : collected.objects;
  const skipped = chosen ? collected.skipped.filter((item) => chosen.has(item.id)) : collected.skipped;
  if (!objects.length) {
    const detail = skipped.map((item) => `${item.name}: ${reasonText(item.reason)}`).join('; ');
    throw new Error(detail ? `Nothing to export. ${detail}.` : 'Nothing to export: the model has no solid or mesh bodies.');
  }
  const triangles = objects.reduce((sum, object) => sum + object.triangles.length / 3, 0);
  if (triangles > STL_EXPORT_LIMITS.maxTriangles) {
    throw new Error(`The STL would have ${triangles.toLocaleString('en-US')} triangles, above the ${STL_EXPORT_LIMITS.maxTriangles.toLocaleString('en-US')} triangle limit. Select fewer bodies${quality && quality.id !== 'draft' ? ' or choose a coarser quality' : ''}.`);
  }
  if (84 + triangles * 50 > STL_EXPORT_LIMITS.maxBytes) throw new Error('The STL would exceed the 100 MB export limit. Select fewer bodies.');
  const bytes = encodeWelded(objects, triangles, units, scale);
  return {
    bytes, triangles, units, scope: chosen ? 'selection' : 'model', skipped, quality,
    bodies: objects.map((object) => ({ id: object.id, name: object.name, triangles: object.triangles.length / 3 })),
    warnings: watertightWarnings(objects), dropped: droppedTriangles(objects, skipped),
  };
}

const reasonText = (reason) => String(reason).replace(/\.$/, '').replace(/^./, (first) => first.toLowerCase());

// Welded bodies straight into the file: one float32 normal and three float32 corners per triangle, in the chosen unit.
function encodeWelded(objects, count, units, scale) {
  const bytes = new Uint8Array(84 + count * 50);
  bytes.set(new TextEncoder().encode(`Idea Foundry binary STL; units=${units}`).subarray(0, 80));
  const view = new DataView(bytes.buffer);
  view.setUint32(80, count, true);
  let offset = 84;
  const put = (value) => {
    const stored = Math.fround(value);
    if (!Number.isFinite(stored)) throw new Error(BAD_COORDINATE);
    view.setFloat32(offset, stored, true);
    offset += 4;
  };
  for (const { positions, triangles } of objects) {
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const ax = positions[a] / scale, ay = positions[a + 1] / scale, az = positions[a + 2] / scale;
      const bx = positions[b] / scale, by = positions[b + 1] / scale, bz = positions[b + 2] / scale;
      const cx = positions[c] / scale, cy = positions[c + 1] / scale, cz = positions[c + 2] / scale;
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      put(nx / length); put(ny / length); put(nz / length);
      put(ax); put(ay); put(az); put(bx); put(by); put(bz); put(cx); put(cy); put(cz);
      view.setUint16(offset, 0, true);
      offset += 2;
    }
  }
  return bytes;
}

// Triangles given as { normal, a, b, c } (each [x, y, z]) as a binary STL.
export function encodeBinarySTL(triangles, units = 'mm') {
  const bytes = new Uint8Array(84 + triangles.length * 50);
  const header = `Idea Foundry binary STL; units=${units}`;
  bytes.set(new TextEncoder().encode(header).subarray(0, 80));
  const view = new DataView(bytes.buffer);
  view.setUint32(80, triangles.length, true);
  let offset = 84;
  for (const triangle of triangles) {
    for (const value of [...triangle.normal, ...triangle.a, ...triangle.b, ...triangle.c]) {
      view.setFloat32(offset, value, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return bytes;
}

export function stlDownloadName({ projectName, bodies = [], scope = 'model' } = {}) {
  const single = scope === 'selection' && bodies.length === 1 ? (bodies[0].name || bodies[0].id) : '';
  return projectFileName(single || projectName || 'Model', '.stl');
}

export function describeStlExport(result, fileName) {
  const unit = UNIT_LABEL[result.units] || result.units;
  const count = result.bodies?.length ?? result.objects ?? 0;
  const parts = [`Exported ${fileName}: ${count} ${count === 1 ? 'body' : 'bodies'}, ${Number(result.triangles).toLocaleString('en-US')} triangles, binary STL, ${unit}`];
  if (result.quality) parts.push(`${describeQuality(result.quality)} mesh`);
  if (result.scope === 'selection') parts.push('selected bodies');
  else if (result.visibleOnly) parts.push('visible bodies only');
  if (result.dropped) parts.push(`${result.dropped.toLocaleString('en-US')} degenerate ${result.dropped === 1 ? 'triangle' : 'triangles'} dropped`);
  if (result.skipped?.length) parts.push(`skipped ${result.skipped.map((item) => `${item.name} (${reasonText(item.reason)})`).join(', ')}`);
  if (result.failedSteps) parts.push(`${result.failedSteps} ${result.failedSteps === 1 ? 'step' : 'steps'} with errors left out`);
  if (result.warnings?.length) parts.push(result.warnings[0] + (result.warnings.length > 1 ? ` (+${result.warnings.length - 1} more)` : ''));
  return parts.join(' · ');
}
