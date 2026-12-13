// File > Export STEP: the pure side (no DOM, no OCCT). What the kernel is asked to write (step-export-kernel.js writes it with
// OCCT's XCAF STEP writer), the file name and the message afterwards. project-ui.js / step-export-ui.js own the dialog.
//
// The file is STEP AP242 in millimetres, written by OCCT from the exact solids (never from a mesh). Its product structure follows
// the Browser: the top product is the project, each component with exported bodies is an assembly with its name (nested as in
// the Browser), and each body is one part (one product) with its Browser name ("Body1", an asset's own name) and its colour. A
// body's colour is its Appearance (or its physical material's appearance), else the colour picked for its component, exactly the
// colour 3MF writes; face appearances are written as colours of those faces. A definition and its instances with the same appearance
// are one part placed several times (step-export-kernel.js; each instance body's `partName` is its definition's Browser name, read
// from the evaluated model's `mesh.instances`). Mesh bodies (an imported STL not converted to a
// solid) have no exact geometry and are left out, by name; surface bodies are written as the exact open surfaces they are.
import { assemblyOf, ownerOf, ROOT } from './component-model.js';
import { projectFileName } from './project.js';
import { instanceMap } from './export-placements.js';

export const STEP_SCHEMA = 'AP242';
export const STEP_EXTENSION = '.step';
export const STEP_MIME = 'model/step';
export const STEP_MAX_BODIES = 10000;
export const STEP_NAME_LIMIT = 200;
const HEX = /^#[0-9a-f]{6}$/i;

// The dialog's help: what the file keeps, and what it does not.
export const STEP_KEPT = 'Kept: the exact solids and surfaces in millimetres (OCCT writes the B-rep, not a mesh), one part per body with its name, '
  + 'components as assemblies with their names, instances of a component as one part placed several times, body colours from Appearance or the '
  + 'component colour, and face appearances as face colours.';
export const STEP_NOT_KEPT = 'Not kept: the timeline and its parameters, sketches, construction geometry, joints and their motion (each body is '
  + 'written where it is in the model), physical materials, and mesh bodies (an imported STL not converted to a solid has no exact geometry, so it is left out by name).';

const clean = (text, fallback) => {
  // Cut by characters, not UTF-16 units, so a character outside the BMP (an emoji) is never split.
  const value = [...[...String(text ?? '')].map((char) => (char.charCodeAt(0) < 32 || char === '\u007f' ? ' ' : char)).join('').replace(/\s+/g, ' ').trim()].slice(0, STEP_NAME_LIMIT).join('');
  return value || fallback;
};
const colorOf = (entry) => (entry && HEX.test(entry.color ?? '') ? entry.color.toUpperCase() : null);

// The Browser name of every body of `mesh` (the complete model): its own name, else "Body<n>" by its place in the model, as the
// Browser and the other exports name it.
export function stepBodyNames(mesh) {
  return new Map((mesh?.bodies ?? []).map((body, index) => [body.id, clean(body.name, `Body${index + 1}`)]));
}

// The request for the kernel. `mesh` is the complete model (editor.exportModel), `metadata` the document's, `bodyIds` the bodies to
// write (null: every body), `colors` / `faceColors` the export colours (main.js nameBodies: body id -> { color }, 'body|face' ->
// { color }). Returns { request: { format, title, components, bodies }, leftOut: [{ id, name, reason }] }: only solid and surface
// bodies are asked for; mesh bodies are left out with their reason. Components are listed parents first.
export function stepRequest(mesh, { metadata = null, bodyIds = null, title = '', colors = new Map(), faceColors = new Map() } = {}) {
  const assembly = assemblyOf(metadata);
  const names = stepBodyNames(mesh);
  const chosen = bodyIds ? new Set(bodyIds) : null;
  const instancesOf = instanceMap(mesh?.instances);
  const bodies = [];
  const leftOut = [];
  for (const body of mesh?.bodies ?? []) {
    if (chosen && !chosen.has(body.id)) continue;
    const name = names.get(body.id);
    if (body.kind === 'mesh') { leftOut.push({ id: body.id, name, reason: 'mesh' }); continue; }
    const owner = ownerOf(assembly, body.id);
    const faces = [];
    for (const [key, entry] of faceColors) {
      const cut = String(key).lastIndexOf('|');
      if (cut < 0 || String(key).slice(0, cut) !== body.id) continue;
      const index = Number(String(key).slice(cut + 1));
      const color = colorOf(entry);
      if (Number.isInteger(index) && index >= 0 && color) faces.push([index, color]);
    }
    faces.sort((a, b) => a[0] - b[0]);
    const of = instancesOf.get(body.id)?.of;
    bodies.push({ id: body.id, name, component: owner && owner.id !== ROOT ? owner.id : null, color: colorOf(colors.get(body.id)), ...(faces.length ? { faces } : {}), ...(of && names.has(of) ? { partName: names.get(of) } : {}) });
  }
  if (bodies.length > STEP_MAX_BODIES) throw new Error(`STEP export is limited to ${STEP_MAX_BODIES.toLocaleString('en-US')} bodies.`);
  // The components that hold a written body, with every ancestor up to (not including) the root: the root is the top product.
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  const needed = new Set();
  for (const body of bodies) for (let id = body.component; id && id !== ROOT && !needed.has(id); id = byId.get(id)?.parent ?? null) needed.add(id);
  const components = [];
  const placed = new Set();
  // Parents first (the tree order of the Browser, whatever order the components were made in).
  const visit = (parent) => {
    for (const component of assembly.components) {
      if (!needed.has(component.id) || placed.has(component.id)) continue;
      const own = component.parent && component.parent !== ROOT ? component.parent : null;
      if (own !== parent) continue;
      placed.add(component.id);
      components.push({ id: component.id, name: clean(component.name, 'Component'), parent: own });
      visit(component.id);
    }
  };
  visit(null);
  return { request: { format: 'step', title: clean(title, 'Model'), components, bodies }, leftOut };
}

// The file name: the project's, or the body's when one selected body is exported.
export function stepFileName({ projectName, bodies = [], scope = 'model' } = {}) {
  const single = scope === 'selection' && bodies.length === 1 ? (bodies[0].name || bodies[0].id) : '';
  return projectFileName(single || projectName || 'Model', STEP_EXTENSION);
}

const plural = (count, one, many) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const REASONS = { mesh: 'a mesh body, no exact geometry', missing: 'not in the model', empty: 'no geometry' };

// The status line after a STEP export. `result` is the kernel's report (step-export-kernel.js) with `scope`, `visibleOnly`,
// `failedSteps` and `leftOut` added by the caller.
export function describeStepExport(result, fileName) {
  const parts = [`Exported ${fileName}: ${plural(result.products, 'body', 'bodies')}${result.assemblies ? ` in ${plural(result.assemblies, 'component', 'components')}` : ''}, STEP ${result.schema}, millimetres, exact geometry`];
  if (result.shared) parts.push(`${plural(result.shared, 'body', 'bodies')} as ${plural(result.sharedParts, 'part', 'parts')} placed several times`);
  if (result.separate?.length) parts.push(`${plural(result.separate.length, 'instance', 'instances')} written as separate parts (placement not exact)`);
  if (result.surfaces) parts.push(`${plural(result.surfaces, 'surface body', 'surface bodies')} as open surfaces`);
  if (result.colored || result.faceColored) parts.push(`${[result.colored ? plural(result.colored, 'body colour', 'body colours') : '', result.faceColored ? plural(result.faceColored, 'face colour', 'face colours') : ''].filter(Boolean).join(' and ')}`);
  if (result.scope === 'selection') parts.push('selected bodies');
  else if (result.visibleOnly) parts.push('visible bodies only');
  const skipped = [...(result.leftOut ?? []), ...(result.skipped ?? [])];
  if (skipped.length) parts.push(`left out ${skipped.map((item) => `${item.name ?? item.id} (${REASONS[item.reason] ?? item.reason})`).join(', ')}`);
  if (result.failedSteps) parts.push(`${plural(result.failedSteps, 'step', 'steps')} with errors left out`);
  return parts.join(' · ');
}
