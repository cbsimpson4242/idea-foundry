// 3MF export: turns the evaluated model mesh into a valid 3MF package (a ZIP/OPC archive, 3D Manufacturing Format core spec 1.x).
//
// The input is a merged model mesh ({ vertices, normals, triangles, faces: [{ body, start, count }], bodies }): the kernel's export
// tessellation of the COMPLETE document at the chosen quality (see editor.exportModel), never the viewport's filtered copy. Welding
// and the watertight check are shared with STL (export-mesh.js). Each solid body becomes
// one <object> with its own welded, consistently wound triangle mesh and one <build> item. Bodies are already in world
// coordinates (moves, patterns and placements are baked into the geometry), so every item uses the identity transform and the
// arrangement is exactly the one on screen. Units are millimetres; Z is up, as in the modeller. Construction geometry (planes,
// sketches) never produces a body and so never reaches the mesh. Open surfaces are not solids and are skipped (and reported).
import { createZip } from './zip.js';
import { collectExportBodies, droppedTriangles, watertightWarnings, weldBody } from './export-mesh.js';
import { describeQuality } from './export-quality.js';

export { weldBody };

export const THREEMF_CONTENT_TYPE = 'model/3mf';
export const THREEMF_CORE_NAMESPACE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const MODEL_PATH = '3D/3dmodel.model';
const QUANTUM = 1e6; // coordinates are written to a millionth of a millimetre

export const xmlEscape = (value) => String(value)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const number = (value) => String(Math.round(value * QUANTUM) / QUANTUM);

// Collect the exportable objects of a mesh (export-mesh.js, shared with STL). Returns { objects, skipped, warnings }.
export function collectObjects(mesh, { names = new Map(), bodyIds = null } = {}) {
  const { objects, skipped } = collectExportBodies(mesh, { names, bodyIds });
  return { objects, skipped, warnings: watertightWarnings(objects) };
}

const colorHex = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? '') ? value.toUpperCase() : null);

const isoSeconds = (date) => date.toISOString().replace(/\.\d+Z$/, 'Z');

// The colour of a body with face colours but no colour of its own (the viewport's default body grey): 3MF needs an object default.
export const DEFAULT_BODY_COLOR = '#A4A9B0';
export function buildModelXml(objects, { title = 'Untitled', application = 'Idea Foundry 3.0', now = new Date(), description = '', colors = new Map(), faceColors = new Map() } = {}) {
  // Colours: one <basematerials> group (resource id 1); objects start at id 2. A face colour (an appearance on one face) is written
  // per triangle (p1); the object keeps its own colour as the default for the rest, as the core specification requires.
  const materials = [];
  const materialIndex = new Map();
  const materialOf = new Map();
  const indexOf = (entry) => {
    const color = colorHex(entry?.color);
    if (!color) return null;
    const name = entry.name || color;
    const key = `${name}|${color}`;
    if (!materialIndex.has(key)) { materialIndex.set(key, materials.length); materials.push({ name, color }); }
    return materialIndex.get(key);
  };
  const triangleMaterials = new Map();
  for (const object of objects) {
    const faces = (object.faceKeys ?? []).map((key) => (key && faceColors.has(key) ? indexOf(faceColors.get(key)) : null));
    const own = indexOf(colors.get(object.id));
    if (faces.some((index) => index !== null)) {
      materialOf.set(object.id, own ?? indexOf({ name: 'Default', color: DEFAULT_BODY_COLOR }));
      triangleMaterials.set(object.id, faces);
    } else if (own !== null) materialOf.set(object.id, own);
  }
  const firstObject = materials.length ? 2 : 1;
  const parts = [];
  parts.push('<?xml version="1.0" encoding="UTF-8"?>\n');
  parts.push(`<model unit="millimeter" xml:lang="en-US" xmlns="${THREEMF_CORE_NAMESPACE}">\n`);
  parts.push(` <metadata name="Title">${xmlEscape(title)}</metadata>\n`);
  if (description) parts.push(` <metadata name="Description">${xmlEscape(description)}</metadata>\n`);
  parts.push(` <metadata name="Application">${xmlEscape(application)}</metadata>\n`);
  parts.push(` <metadata name="CreationDate">${isoSeconds(now)}</metadata>\n`);
  parts.push(` <metadata name="ModificationDate">${isoSeconds(now)}</metadata>\n`);
  parts.push(' <resources>\n');
  if (materials.length) {
    parts.push('  <basematerials id="1">\n');
    for (const material of materials) parts.push(`   <base name="${xmlEscape(material.name)}" displaycolor="${material.color}"/>\n`);
    parts.push('  </basematerials>\n');
  }
  objects.forEach((object, n) => {
    const material = materialOf.has(object.id) ? ` pid="1" pindex="${materialOf.get(object.id)}"` : '';
    parts.push(`  <object id="${firstObject + n}" name="${xmlEscape(object.name)}" type="model"${material}>\n   <mesh>\n    <vertices>\n`);
    const lines = [];
    for (let v = 0; v < object.positions.length; v += 3) lines.push(`     <vertex x="${number(object.positions[v])}" y="${number(object.positions[v + 1])}" z="${number(object.positions[v + 2])}"/>\n`);
    parts.push(lines.join(''));
    parts.push('    </vertices>\n    <triangles>\n');
    const triangles = [];
    const perTriangle = triangleMaterials.get(object.id);
    for (let t = 0; t < object.triangles.length; t += 3) {
      const own = perTriangle?.[t / 3];
      const property = own === null || own === undefined ? '' : ` pid="1" p1="${own}"`;
      triangles.push(`     <triangle v1="${object.triangles[t]}" v2="${object.triangles[t + 1]}" v3="${object.triangles[t + 2]}"${property}/>\n`);
    }
    parts.push(triangles.join(''));
    parts.push('    </triangles>\n   </mesh>\n  </object>\n');
  });
  parts.push(' </resources>\n <build>\n');
  objects.forEach((object, n) => parts.push(`  <item objectid="${firstObject + n}" partnumber="${xmlEscape(object.id)}"/>\n`));
  parts.push(' </build>\n</model>\n');
  return parts.join('');
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
  + ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
  + ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n</Types>\n';
const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
  + ` <Relationship Target="/${MODEL_PATH}" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n`;

// Build the package. `mesh` is the evaluated model mesh (or null/empty). Rejects with a plain message when there is nothing to
// export. `prepared` is the mesh's collectExportBodies result when the caller has already checked it (it is not welded twice);
// `bodyIds` keeps only those bodies (visible bodies only); `quality` is the tessellation used, for the message.
// Resolves { bytes, objects, triangles, vertices, bounds, skipped, warnings, dropped, quality }.
export async function buildThreeMF(mesh, options = {}) {
  if (!mesh || (!mesh.faces?.length && !mesh.bodies?.length)) throw new Error('Nothing to export: the model has no solid bodies yet.');
  const chosen = options.bodyIds ? new Set(options.bodyIds) : null;
  const prepared = options.prepared ?? collectExportBodies(mesh, { names: options.names });
  const objects = chosen ? prepared.objects.filter((object) => chosen.has(object.id)) : prepared.objects;
  const skipped = chosen ? prepared.skipped.filter((item) => chosen.has(item.id)) : prepared.skipped;
  const warnings = watertightWarnings(objects);
  if (!objects.length) {
    throw new Error(skipped.length ? `Nothing to export: ${skipped.map((item) => `${item.name} (${item.reason.replace(/\.$/, '').toLowerCase()})`).join('; ')}.` : 'Nothing to export: the model has no solid bodies yet.');
  }
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let vertexCount = 0, triangleCount = 0;
  for (const object of objects) {
    vertexCount += object.positions.length / 3;
    triangleCount += object.triangles.length / 3;
    for (let v = 0; v < object.positions.length; v += 3) {
      for (let axis = 0; axis < 3; axis++) {
        bounds.min[axis] = Math.min(bounds.min[axis], object.positions[v + axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], object.positions[v + axis]);
      }
    }
  }
  const now = options.now ?? new Date();
  const model = buildModelXml(objects, {
    title: options.title || 'Untitled', application: options.application, now, colors: options.colors, faceColors: options.faceColors,
    description: `${objects.length} ${objects.length === 1 ? 'body' : 'bodies'} exported from Idea Foundry in millimetres`,
  });
  const bytes = await createZip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: MODEL_PATH, data: model },
  ], { date: now });
  return {
    bytes, objects: objects.length, triangles: triangleCount, vertices: vertexCount, bounds, skipped, warnings,
    names: objects.map((object) => object.name), dropped: droppedTriangles(objects, skipped), quality: options.quality ?? null,
  };
}

// "12 bodies · 40,000 triangles" plus anything skipped, for the status line.
export function describeExport(result, fileName) {
  const parts = [`Exported ${fileName}: ${result.objects} ${result.objects === 1 ? 'body' : 'bodies'}, ${result.triangles.toLocaleString('en-US')} triangles, millimetres`];
  if (result.quality) parts.push(`${describeQuality(result.quality)} mesh`);
  if (result.visibleOnly) parts.push('visible bodies only');
  if (result.dropped) parts.push(`${result.dropped.toLocaleString('en-US')} degenerate ${result.dropped === 1 ? 'triangle' : 'triangles'} dropped`);
  if (result.skipped.length) parts.push(`skipped ${result.skipped.map((item) => `${item.name} (${item.reason.replace(/\.$/, '').toLowerCase()})`).join(', ')}`);
  if (result.failedSteps) parts.push(`${result.failedSteps} ${result.failedSteps === 1 ? 'step' : 'steps'} with errors left out`);
  if (result.warnings.length) parts.push(result.warnings[0] + (result.warnings.length > 1 ? ` (+${result.warnings.length - 1} more)` : ''));
  return parts.join(' · ');
}
