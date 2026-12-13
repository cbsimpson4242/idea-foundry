// Linked parts (Fusion's Insert into Current Design and Save Copy As, with the project store as the place parts live): the pure rules.
// No DOM, no kernel, no store requests; parts-ui.js drives them and the exact worker (part-geometry.js) produces the solids.
//
// - A part is any store project. Inserting it adds ONE `import` feature carrying the part's built solids (the geometry document of
//   one save, below) and the link { kind: 'project', id, version: <save>, name }, plus one new component holding its bodies. The part's
//   own history is never merged into the host; the link is informational and the geometry is embedded (50 MB per feature).
// - An insertion is the chain of such features: the first one, then every update ("Get Latest", "Use Save") that replaced its bodies
//   (`targets`). An update is placed right after the last feature of its chain, so every later step of the host (its placement Move,
//   joints, cuts, sketches on its faces) is rebuilt on the new solids, as Fusion recomputes after Get Latest; the update itself repeats
//   the rigid placement its chain was inserted with (library-model.js commonChain / updateFeature / ownershipAfterReplace).
// - Each insertion is its own feature and its own component with its own copy of the bodies. Inserting a save that an insertion in the
//   document already holds places that insertion again instead (part-reuse.js, docs/INSTANCES.md A3): an instance step, a placement
//   that shares its solids and follows its updates (`placements` below).
import { assemblyOf, componentRows, createWithBodies, featureBodyIds, ROOT, withAssembly } from './component-model.js';
import { componentForBody } from './components.js';
import { commonChain, isCaptureBody, ownershipAfterReplace, updateFeature } from './library-model.js';
import { dependencyGraph } from './timeline.js';
import { isComponentPattern } from './pattern.js';
import { isAssemblyFeature } from './joint-math.js';
import { APPEARANCES, addCustomAppearance, appearanceOf, assignAppearance, bodyAppearanceId, clearAppearance, findAppearance, withAppearance } from './appearance.js';
import { MATERIALS, addCustomMaterial, assignMaterial, bodyMaterial, findMaterial, materialsOf, withMaterials } from './materials.js';
import { modelNames, userParametersOf } from './parameters.js';
import { referencedNames } from './expressions.js';

export const GEOMETRY_FORMAT = 'idea-foundry-part-geometry';
export const GEOMETRY_VERSION = 2;
export const IMPORT_BUDGET = 50000000; // characters of BRep text per import feature (asset-features.js)
export const PROJECT_ID = /^[a-z0-9]{16,32}$/; // the store's project ids (deploy/store.py ID_RE)
export const MAX_PART_NAME = 160;
export const MAX_SAVE = 999999999;
export const LINK_KIND = 'project';

const fail = (message) => { throw new Error(message); };
const isText = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(finite);

// ---- Links --------------------------------------------------------------------------------------------------------------------
export const isProjectLink = (link) => link?.kind === LINK_KIND;
export const isProjectImport = (feature) => feature?.type === 'import' && isProjectLink(feature.link);
// The link of an import feature that names a store project: exactly { kind, id, version, name }.
export function validateProjectLink(link) {
  if (!link || typeof link !== 'object' || Array.isArray(link) || link.kind !== LINK_KIND) fail('Choose a store project link.');
  const extra = Object.keys(link).filter((key) => !['kind', 'id', 'version', 'name'].includes(key));
  if (extra.length) fail(`A linked part's link has unknown fields (${extra.join(', ')}).`);
  if (typeof link.id !== 'string' || !PROJECT_ID.test(link.id)) fail('A linked part names a store project id (16 to 32 lowercase letters and digits).');
  if (!Number.isSafeInteger(link.version) || link.version < 1 || link.version > MAX_SAVE) fail('A linked part names a save number of its project (1 or more).');
  if (!isText(link.name, MAX_PART_NAME)) fail(`A linked part keeps the part's name (1 to ${MAX_PART_NAME} characters).`);
  return link;
}
// The per-body names an import may carry (display, and how Get Latest matches a part's bodies; an older app ignores them).
export function validateBodyNames(names, count) {
  if (names === undefined) return;
  if (!Array.isArray(names) || names.length > count || names.some((name) => !isText(name, MAX_PART_NAME))) fail('Choose one name of at most 160 characters per imported body.');
}
// The looks a linked part gave its bodies in the host (an older app ignores them): per body, the host's appearance and material ids
// the part assigned, so Get Latest replaces only those and keeps what the host user assigned since.
export function validatePartLooks(looks, count) {
  if (looks === undefined) return;
  const id = (value) => value === undefined || isText(value, 200);
  if (!Array.isArray(looks) || looks.length > count || looks.some((item) => !item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some((key) => !['appearance', 'material'].includes(key)) || !id(item.appearance) || !id(item.material))) fail('Choose the looks a linked part gave each of its bodies.');
}
// The store projects a document's features link to, as a save sends them (X-Foundry-Uses): distinct { id, save }, sorted. An insertion
// uses the save of its newest feature (an update replaces what the earlier ones brought in).
export function usesOf(features) {
  const seen = new Map();
  for (const insertion of insertionsOf(features ?? [])) seen.set(`${insertion.id}@${insertion.version}`, { id: insertion.id, save: insertion.version });
  return [...seen.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.save - b.save));
}
export const hasProjectLinks = (features) => (features ?? []).some(isProjectImport);

// ---- The geometry document (one save's built solids) ------------------------------------------------------------------------------
//   { format: 'idea-foundry-part-geometry', project: { id, save, name }, version: 2, source: { sha256 }, failed, units: 'mm',
//     bodies: [{ name, component: { name, path: [names from the root] }, brep, volume, faces, appearance?, material? }],
//     summary: { bodies, faces, volume, bounds: { min, max } }, skipped: { meshes, surfaces, fasteners, inspectOnly } }
// Its members are written in this order (geometryText): `format` first, then `project` with `id` and `save` first, so the store
// checks cheaply that a document is of the save it is put at (deploy/store.py GEOMETRY_HEAD); version 1 put `version` second and is
// what the store and this app treat as absent. Coordinates are the project's own (a part's origin is its project's origin). `source`:
// the sha256 of the project body the solids were built from (the store's sha256 of that save; null only while Save as Part has not
// created the project yet). `failed`: how many steps of the part failed when it was built (a document kept in the store always says
// 0). Each `brep` holds exactly one solid. `appearance` is the full appearance a body shows ({ id, name, category, color, roughness,
// metalness, opacity }), `material` its physical material ({ id, name, category, density, appearance }, with `appearanceData` for a
// custom material's custom appearance).
const SHA = /^[0-9a-f]{64}$/;
const SKIPPED = ['meshes', 'surfaces', 'fasteners', 'inspectOnly'];
function checkAppearance(look) {
  if (look === undefined) return;
  if (!look || typeof look !== 'object' || !isText(look.id, 200) || !isText(look.name, 160) || !/^#[0-9a-f]{6}$/i.test(look.color ?? '')
    || ![look.roughness, look.metalness, look.opacity].every(finite)) fail('A body\'s appearance in the part is not complete.');
}
function checkMaterial(material) {
  if (material === undefined) return;
  if (!material || typeof material !== 'object' || !isText(material.id, 200) || !isText(material.name, 80) || !finite(material.density) || material.density <= 0 || !isText(material.appearance, 200)) fail('A body\'s physical material in the part is not complete.');
  checkAppearance(material.appearanceData);
}
// Validates a geometry document against what was asked for ({ id, save }); returns it. Throws a plain message naming the problem.
export function validateGeometry(doc, expected = null) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.format !== GEOMETRY_FORMAT) fail('This is not a part\'s geometry.');
  if (doc.version !== GEOMETRY_VERSION) fail(`The part's geometry has format version ${doc.version}; this app reads version ${GEOMETRY_VERSION}.`);
  const project = doc.project;
  if (!project || !PROJECT_ID.test(project.id ?? '') || !Number.isSafeInteger(project.save) || project.save < 1 || !isText(project.name, 400)) fail('The part\'s geometry does not say which project and save it is.');
  if (expected && (project.id !== expected.id || project.save !== expected.save)) fail(`The geometry is of ${project.id === expected.id ? `save ${project.save}` : 'another project'}, not of save ${expected.save} of this part.`);
  if (!doc.source || typeof doc.source !== 'object' || !(doc.source.sha256 === null || SHA.test(doc.source.sha256 ?? ''))) fail('The part\'s geometry does not say what it was built from.');
  if (!Number.isSafeInteger(doc.failed) || doc.failed < 0) fail('The part\'s geometry does not say whether all of its steps were built.');
  if (doc.units !== 'mm') fail('The part\'s geometry is not in millimetres.');
  if (!Array.isArray(doc.bodies) || !doc.bodies.length) fail('The part has no solid bodies.');
  if (doc.bodies.length > 1000) fail('The part has more than 1000 bodies.');
  let size = 0;
  for (const body of doc.bodies) {
    if (!body || typeof body !== 'object' || !isText(body.brep, IMPORT_BUDGET)) fail('A body of the part has no exact geometry.');
    size += body.brep.length;
    if (!isText(body.name, MAX_PART_NAME)) fail('A body of the part has no name.');
    if (!body.component || typeof body.component.name !== 'string' || !Array.isArray(body.component.path) || body.component.path.some((name) => typeof name !== 'string')) fail('A body of the part does not say its component.');
    if (!finite(body.volume) || !Number.isInteger(body.faces) || body.faces < 0) fail('A body of the part has no volume or face count.');
    checkAppearance(body.appearance);
    checkMaterial(body.material);
  }
  if (size > IMPORT_BUDGET) fail(`The part's solids are ${(size / 1e6).toFixed(1)} MB of exact geometry, over the 50 MB an inserted part may carry.`);
  const summary = doc.summary;
  if (!summary || summary.bodies !== doc.bodies.length || !Number.isInteger(summary.faces) || !finite(summary.volume) || !vector(summary.bounds?.min) || !vector(summary.bounds?.max)) fail('The part\'s geometry has no summary.');
  if (!doc.skipped || SKIPPED.some((key) => !Number.isInteger(doc.skipped[key]) || doc.skipped[key] < 0)) fail('The part\'s geometry does not say what was left out.');
  return doc;
}
// The text the store kept, checked: JSON, the format, the project and save asked for, the import budget.
export function parseGeometry(text, expected) {
  if (typeof text !== 'string' || text.length > 64 * 1024 * 1024) fail('The part\'s geometry is too large.');
  let doc;
  try { doc = JSON.parse(text); } catch { fail('The part\'s geometry is not valid JSON.'); }
  return validateGeometry(doc, expected);
}
export const geometryBytes = (doc) => doc.bodies.reduce((sum, body) => sum + body.brep.length, 0);
// The document with its members in the order the store checks (above), and changes: `project` (Save as Part: the project it was
// saved as), `sha256` of the body it was built from, `failed` steps.
export function geometryDocument(doc, { project = doc.project, sha256 = doc.source?.sha256 ?? null, failed = doc.failed ?? 0 } = {}) {
  const { format: _format, project: _project, version: _version, source: _source, failed: _failed, ...rest } = doc;
  void _format; void _project; void _version; void _source; void _failed;
  return { format: GEOMETRY_FORMAT, project: { id: project.id, save: project.save, name: project.name }, version: GEOMETRY_VERSION, source: { sha256 }, failed, ...rest };
}
export const geometryText = (doc) => JSON.stringify(geometryDocument(doc));
// Whether a document the store keeps may be trusted as save N's solids: built with every step (failed 0), from exactly the body the
// store lists for that save (`sha256`). -> null, or the reason it is not (the app then builds it again and replaces the kept copy).
export function storedGeometryProblem(doc, { sha256 }) {
  if (doc.failed !== 0) return `it was built while ${plural(doc.failed, 'step', 'steps')} of the part failed`;
  if (!SHA.test(String(sha256)) || doc.source?.sha256 !== sha256) return 'it was built from other content than that save';
  return null;
}
// May geometry built now be kept in the store as the save's solids? Only when every step of the part was built, from the save's
// listed content.
export const keepable = (doc) => doc.failed === 0 && SHA.test(String(doc.source?.sha256));
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
// "2 solid bodies · 46 faces · 12,345 mm³", and what was left out.
export function geometrySummary(doc) {
  const { bodies, faces, volume } = doc.summary;
  const left = SKIPPED.filter((key) => doc.skipped[key]).map((key) => `${doc.skipped[key]} ${{ meshes: 'mesh', surfaces: 'surface', fasteners: 'fastener', inspectOnly: 'inspection' }[key]}${doc.skipped[key] === 1 ? '' : key === 'meshes' ? 'es' : 's'}`);
  return `${bodies} solid ${bodies === 1 ? 'body' : 'bodies'} · ${faces} faces · ${Number(volume).toLocaleString('en-US', { maximumFractionDigits: 1 })} mm³${left.length ? ` · left out: ${left.join(', ')}` : ''}`;
}

// What a document holds for its geometry: its plain solids (the library's capture rule), each with its name, component, look and
// material; meshes, surfaces, fasteners and inspect-only bodies are counted as left out. `bodies`: the mesh bodies of a fully built
// document. -> { bodies: [{ id, name, component, appearance?, material? }], skipped }
export function geometryPlan(metadata, bodies) {
  const assembly = assemblyOf(metadata);
  const looks = appearanceOf(metadata);
  const materials = materialsOf(metadata);
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  const chain = (body) => { const out = []; for (let c = componentForBody(assembly, body); c; c = byId.get(c.parent)) out.push(c.id); return out; };
  const skipped = { meshes: 0, surfaces: 0, fasteners: 0, inspectOnly: 0 };
  const kept = [];
  bodies.forEach((body, index) => {
    if (body.inspectOnly) { skipped.inspectOnly++; return; }
    if (body.fastener) { skipped.fasteners++; return; }
    if (body.kind === 'mesh') { skipped.meshes++; return; }
    if (!isCaptureBody(body)) { skipped.surfaces++; return; }
    const owner = componentForBody(assembly, body.id);
    const path = [];
    for (let c = owner; c && c.id !== ROOT; c = byId.get(c.parent)) path.unshift(c.name);
    const lookId = bodyAppearanceId(looks, body.id, {
      ownerChain: chain,
      bodyMaterialAppearance: (id) => bodyMaterial(materials, id)?.source === 'body' ? bodyMaterial(materials, id).material.appearance : null,
      componentMaterialAppearance: (id) => { const m = materials.components[id] && findMaterial(materials, materials.components[id]); return m?.appearance ?? null; },
    });
    const material = bodyMaterial(materials, body.id, chain)?.material ?? null;
    // A look that only comes from the physical material travels with the material.
    const look = lookId && lookId !== material?.appearance ? findAppearance(looks, lookId) : null;
    const materialLook = material && !APPEARANCES.some((item) => item.id === material.appearance) ? findAppearance(looks, material.appearance) : null;
    kept.push({
      id: body.id, name: (typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, MAX_PART_NAME) : `Body${index + 1}`),
      component: { name: owner.id === ROOT ? '' : owner.name, path },
      ...(look ? { appearance: { ...look } } : {}),
      ...(material ? { material: { id: material.id, name: material.name, category: material.category, density: material.density, appearance: material.appearance, ...(materialLook ? { appearanceData: { ...materialLook } } : {}) } } : {}),
    });
  });
  return { bodies: kept, skipped };
}

// ---- Inserting --------------------------------------------------------------------------------------------------------------------
// "Bracket", then "Bracket (2)", "Bracket (3)" ... among the document's component names.
export function insertionName(metadata, name) {
  const taken = new Set(assemblyOf(metadata).components.map((component) => component.name));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}
export const projectLink = (doc, name = doc.project.name) => ({ kind: LINK_KIND, id: doc.project.id, version: doc.project.save, name: String(name).slice(0, MAX_PART_NAME) });
// The one feature an insertion adds. `metadata`: the host's, to record the looks the part gives its bodies there (partLooks).
export function insertFeature(doc, { name = doc.project.name, transform = null, metadata = null } = {}) {
  const part = String(doc.project.name).slice(0, MAX_PART_NAME);
  const looks = metadata ? partLooksIn(metadata, doc.bodies).ids : null;
  return {
    type: 'import', name: String(name).slice(0, MAX_PART_NAME), geometry: doc.bodies.map((body) => body.brep), link: projectLink(doc, part),
    bodyNames: doc.bodies.map((body) => body.name), source: { format: 'Linked part' },
    ...(looks ? { partLooks: looks } : {}),
    ...(transform ? { transform } : {}),
  };
}
// An appearance of the part in the host: a library one by its id, a custom one reused when the host has the same, else added.
function hostAppearance(data, look) {
  if (APPEARANCES.some((item) => item.id === look.id)) return { data, id: look.id };
  const same = data.custom.find((item) => item.name === look.name && item.color.toLowerCase() === look.color.toLowerCase() && item.roughness === look.roughness && item.metalness === look.metalness && item.opacity === look.opacity);
  if (same) return { data, id: same.id };
  const added = addCustomAppearance(data, { name: look.name, category: look.category ?? 'Custom', color: look.color, roughness: look.roughness, metalness: look.metalness, opacity: look.opacity });
  return { data: added.data, id: added.appearance.id };
}
function hostMaterial(materials, looks, material) {
  if (MATERIALS.some((item) => item.id === material.id)) return { materials, looks, id: material.id };
  let appearance = material.appearance;
  if (!findAppearance(looks, appearance)) {
    if (!material.appearanceData) return null;
    const placed = hostAppearance(looks, material.appearanceData);
    looks = placed.data; appearance = placed.id;
  }
  const same = materials.custom.find((item) => item.name === material.name && item.density === material.density && item.appearance === appearance);
  if (same) return { materials, looks, id: same.id };
  const added = addCustomMaterial(materials, { name: material.name, density: material.density, appearance }, looks);
  return { materials: added.data, looks, id: added.material.id };
}
// The host's ids of the appearance and material the part gives each of `bodies`, with the host's looks and materials data once the
// custom ones the part brings are added (deterministic: the same metadata gives the same ids). -> { looks, materials, ids:
// [{ appearance?, material? }] }
export function partLooksIn(metadata, bodies) {
  let looks = appearanceOf(metadata);
  let materials = materialsOf(metadata);
  const ids = bodies.map((body) => {
    const item = {};
    if (body.appearance) { const placed = hostAppearance(looks, body.appearance); looks = placed.data; item.appearance = placed.id; }
    if (body.material) { const placed = hostMaterial(materials, looks, body.material); if (placed) { looks = placed.looks; materials = placed.materials; item.material = placed.id; } }
    return item;
  });
  return { looks, materials, ids };
}
// The appearance and material the part assigns to each body, given to the host's bodies (`ids[i]` is the host body of `bodies[i]`).
// Bodies the part assigns nothing keep what the host has. `previous` (Get Latest): host body id -> { appearance?, material? } the
// part gave that body before (its last feature's partLooks); an assignment the host user changed since is the host's and is kept,
// one still as the part left it is replaced by the new save's (or removed when the new save assigns none). Without `previous`
// (a document from before partLooks were recorded) every body gets the part's looks.
export function withPartLooks(metadata, bodies, ids, { previous = null } = {}) {
  const placed = partLooksIn(metadata, bodies);
  let looks = placed.looks;
  let materials = placed.materials;
  const before = appearanceOf(metadata);
  const beforeMaterials = materialsOf(metadata);
  let changed = JSON.stringify(looks.custom) !== JSON.stringify(before.custom) || JSON.stringify(materials.custom) !== JSON.stringify(beforeMaterials.custom);
  bodies.forEach((body, index) => {
    const id = ids[index];
    if (!id) return;
    const own = placed.ids[index];
    const prior = previous?.get(id) ?? null;
    const hostLook = before.bodies[id];
    const hostMaterial = beforeMaterials.bodies[id];
    // The host user's own choice since the part gave this body its look: kept.
    const keepLook = prior && hostLook !== prior.appearance;
    const keepMaterial = prior && hostMaterial !== prior.material;
    if (!keepLook) {
      if (own.appearance) { looks = assignAppearance(looks, { kind: 'body', id }, own.appearance); changed = true; }
      else if (prior?.appearance && hostLook === prior.appearance) { looks = clearAppearance(looks, { kind: 'body', id }); changed = true; }
    }
    if (!keepMaterial) {
      if (own.material) { materials = assignMaterial(materials, { kind: 'body', id }, own.material); changed = true; }
      else if (prior?.material && hostMaterial === prior.material) { materials = assignMaterial(materials, { kind: 'body', id }, null); changed = true; }
    }
  });
  if (!changed) return metadata;
  return withMaterials(withAppearance(metadata, looks), materials);
}
// The metadata of a new insertion: one component named after the part with the inserted bodies, with their looks.
export function insertionMetadata(metadata, doc, { name, ids, allIds }) {
  const made = createWithBodies(metadata, { name, bodies: ids }, allIds);
  return { metadata: withPartLooks(made.metadata, doc.bodies, ids), component: made.component };
}

// ---- Insertions of a document ---------------------------------------------------------------------------------------------------
// The body ids an import feature makes: its targets in order, then `<id>`, `<id>.2` ... (asset-kernel.js applyAssetFeature). Each
// geometry string of a linked part holds one solid.
export function createdIds(feature, count = feature.geometry?.length ?? 0) {
  const targets = feature.targets ?? [];
  return Array.from({ length: count }, (_, i) => targets[i] ?? (i === 0 ? feature.id : `${feature.id}.${i + 1}`));
}
const placementOf = (feature) => [...(feature.transforms ?? []), ...(feature.transform ? [feature.transform] : [])];
// Every insertion of every linked part in `features`: [{ id (part), name, version, first, last, chain: [feature ids], index (of last),
// bodies: ids the last feature makes, placements }]. A project import whose targets are bodies another one of the same part made is an
// update of it. `placements` (A3, docs/INSTANCES.md): the steps that place the insertion's bodies again and follow it, [{ step, kind:
// 'instance' | 'pattern', bodies (the definition bodies it names), feature, redefined }]: an instance step (Insert Part of the same
// save, Paste) or a Components pattern naming only bodies of this insertion. `redefined`: a later Make Definition made one of its
// instance bodies the definition, so the insertion's bodies no longer lead it.
export function insertionsOf(features) {
  const made = new Map(); // body id -> insertion
  const insertions = [];
  const placed = new Map(); // instance step id -> placement
  const placedBodies = new Map(); // a Components pattern may pick an existing placement
  features.forEach((feature, index) => {
    if (feature?.type === 'instance' || isComponentPattern(feature)) {
      const owners = (feature.bodies ?? []).map((body) => made.get(body) ?? (isComponentPattern(feature) ? placedBodies.get(body) : null));
      if (owners.length && owners[0] && owners.every((owner) => owner === owners[0])) {
        const placement = { step: feature.id, kind: feature.type === 'instance' ? 'instance' : 'pattern', bodies: [...feature.bodies], feature, redefined: false };
        owners[0].placements.push(placement);
        placed.set(feature.id, placement);
        if (placement.kind === 'instance') {
          for (const body of placement.bodies) placedBodies.set(`${feature.id}:${body}`, owners[0]);
        }
      } else {
        // A step placing several sources cannot be rewritten as a placement of one part.
        for (const owner of new Set(owners)) if (owner) owner.mixedPlacement ??= feature.id;
      }
      return;
    }
    if (feature?.type === 'instance-definition') {
      for (const body of feature.bodies ?? []) for (const [step, placement] of placed) if (String(body).startsWith(`${step}:`)) placement.redefined = true;
      return;
    }
    if (!isProjectImport(feature)) return;
    const owner = (feature.targets ?? []).map((body) => made.get(body)).find((item) => item && item.id === feature.link.id) ?? null;
    const insertion = owner ?? { id: feature.link.id, first: feature.id, chain: [], placements: [] };
    if (!owner) insertions.push(insertion);
    for (const body of insertion.bodies ?? []) made.delete(body);
    insertion.chain.push(feature.id);
    insertion.last = feature.id;
    insertion.index = index;
    insertion.version = feature.link.version;
    insertion.name = feature.link.name;
    insertion.feature = feature;
    insertion.bodies = createdIds(feature);
    for (const body of insertion.bodies) made.set(body, insertion);
  });
  return insertions;
}
// What can be done with one insertion now. `bodies`: the built document's mesh bodies; `metadata`: its component tree; `position`: the
// timeline marker. -> { ok, reason?, component, componentName, bodies: [ids present], targets, placement } in plain words.
export function insertionState(insertion, { bodies, metadata, position = Infinity, featureNames = (id) => id }) {
  const assembly = assemblyOf(metadata);
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const present = insertion.bodies.filter((id) => byId.has(id));
  const owner = present.length ? componentForBody(assembly, present[0]) : null;
  const base = { component: owner?.id ?? null, componentName: owner?.name ?? insertion.name, bodies: present, targets: [...insertion.bodies], placement: placementOf(insertion.feature) };
  if (insertion.index >= position) return { ...base, ok: false, reason: `${featureNames(insertion.last)} is after the timeline marker; move the marker to the end first.` };
  if (insertion.feature.timelineSuppressed) return { ...base, ok: false, reason: `${featureNames(insertion.last)} is suppressed.` };
  if (present.length < insertion.bodies.length) return { ...base, ok: false, reason: `its bodies were changed after it was inserted (${insertion.bodies.length - present.length} of ${insertion.bodies.length} no longer exist as inserted), so there is no single placement to keep.` };
  const linked = present.map((id) => byId.get(id));
  try { commonChain(linked, { kind: LINK_KIND }); } catch (error) { return { ...base, ok: false, reason: error.message.replace(/^The component’s/, 'its').replace(/^Its/, 'its') }; }
  if (linked.some((body) => body.link.id !== insertion.id || body.source?.feature !== insertion.last)) return { ...base, ok: false, reason: 'its bodies were changed after it was inserted, so there is no single placement to keep.' };
  return { ...base, ok: true };
}
// Where one placement of an insertion is in a built model: the components holding its bodies (one for an instance step, one per
// instance of a Components pattern), and which of its bodies still follow the insertion (`following`; a placement made independent
// keeps its bodies but no longer follows). `instances`: mesh.instances.
export function placementState(placement, { bodies = [], metadata = {}, instances = null } = {}) {
  const assembly = assemblyOf(metadata);
  const present = new Set(bodies.map((body) => body.id));
  const ids = placement.kind === 'instance'
    ? placement.bodies.map((body) => `${placement.step}:${body}`).filter((id) => present.has(id))
    : bodies.map((body) => body.id).filter((id) => id.startsWith(`${placement.step}:`) && placement.bodies.some((body) => id.endsWith(`:${body}`)));
  const following = new Set((instances ?? []).filter((item) => item.step === placement.step).map((item) => item.body));
  const components = [...new Set(ids.map((id) => componentForBody(assembly, id)?.id).filter(Boolean))];
  const names = components.map((id) => assembly.components.find((item) => item.id === id)?.name ?? id);
  return { bodies: ids, components, names, following: ids.filter((id) => following.has(id)) };
}
// The linked parts of a document for the Linked Parts list and the Browser: [{ id, name, versions: [n...], insertions: [...] }]. Each
// insertion carries `placements` (insertionsOf) with their `state` (placementState).
export function linkedParts(features, { bodies = [], metadata = {}, position = Infinity, featureNames = (id) => id, instances = null } = {}) {
  const parts = new Map();
  for (const insertion of insertionsOf(features)) {
    const part = parts.get(insertion.id) ?? { id: insertion.id, name: insertion.name, insertions: [] };
    part.name = insertion.name;
    let state = insertionState(insertion, { bodies, metadata, position, featureNames });
    const redefined = insertion.placements.find((placement) => placement.redefined);
    if (state.ok && redefined) state = { ...state, ok: false, reason: `a placement of it (${featureNames(redefined.step)}) was made the definition (Make Definition), so its placements no longer follow its bodies; undo Make Definition to update it, or Break Link to keep it as it is.` };
    const placements = insertion.placements.map((placement) => ({ ...placement, state: placementState(placement, { bodies, metadata, instances }) }));
    part.insertions.push({ ...insertion, placements, state });
    parts.set(insertion.id, part);
  }
  return [...parts.values()].map((part) => ({ ...part, versions: [...new Set(part.insertions.map((item) => item.version))].sort((a, b) => a - b) }));
}

// ---- Updating (Get Latest, Use Save) ----------------------------------------------------------------------------------------------
// Which body of a part's new save takes the place of which body of the insertion (Get Latest). `before`: the names the insertion's
// bodies were inserted with (its last feature's bodyNames; null or incomplete for a document from before they were kept), `after`:
// the new save's body names. When the names are unique on both sides, bodies are matched by name; the ones left over on both
// sides (a renamed body) are then paired by position; otherwise every body is matched by position. -> { pairs: [[before index,
// after index]] in `before` order, added: [after indexes], gone: [before indexes], byName, positional: [[before, after]] matched by
// position where that is worth checking (names known on both sides but differing, or not recorded) }
export function matchBodies(before, after) {
  const count = before.count ?? before.names?.length ?? 0;
  const names = Array.isArray(before.names) && before.names.length === count && before.names.every((name) => typeof name === 'string') ? before.names : null;
  const unique = (list) => new Set(list).size === list.length;
  const pairs = [];
  const positional = [];
  let added = [];
  let gone = [];
  if (names && unique(names) && unique(after)) {
    const at = new Map(after.map((name, index) => [name, index]));
    const leftBefore = [];
    const usedAfter = new Set();
    names.forEach((name, index) => { if (at.has(name)) { pairs.push([index, at.get(name)]); usedAfter.add(at.get(name)); } else leftBefore.push(index); });
    const leftAfter = after.map((_, index) => index).filter((index) => !usedAfter.has(index));
    const n = Math.min(leftBefore.length, leftAfter.length);
    for (let i = 0; i < n; i++) { pairs.push([leftBefore[i], leftAfter[i]]); positional.push([leftBefore[i], leftAfter[i]]); }
    gone = leftBefore.slice(n);
    added = leftAfter.slice(n);
    pairs.sort((a, b) => a[0] - b[0]);
    return { pairs, added, gone, byName: true, positional };
  }
  const n = Math.min(count, after.length);
  for (let i = 0; i < n; i++) {
    pairs.push([i, i]);
    if (!names || names[i] !== after[i]) positional.push([i, i]);
  }
  for (let i = n; i < count; i++) gone.push(i);
  for (let i = n; i < after.length; i++) added.push(i);
  return { pairs, added, gone, byName: false, positional };
}
// The features an update adds and the metadata it commits, for every insertion of one part. `doc`: the new save's geometry. Each
// insertion that can be updated gets an import feature whose bodies are the new save's in matched order (matchBodies): the bodies
// that take an existing body's place first, with `targets` = those bodies (so every later step on them finds them), then the new
// ones; a body that is gone is a target beyond them (removed). It keeps the same placement and is placed right after the
// insertion's last feature. -> { entries: [{ after (feature id), feature, insertion, match }], refused: [{ insertion, reason }],
// metadataFor(ids), replaceFor(ids), counts }. `metadataFor(ids)` (ids: the new features' ids, in `entries` order) gives the metadata:
// ownership after the replacement and the part's looks on its bodies (keeping looks the host user gave them since: withPartLooks
// `previous`).
//
// Placements (A3): an insertion placed again by instance steps is updated once; its placements follow it. Bodies that keep their place
// keep their ids, so nothing else changes. When the new save adds or removes bodies, each instance step that places the whole
// insertion is rewritten in the same transaction to place the new set (`replaceFor(ids)`: [{ id, feature }] of the steps to replace),
// and its component gains or loses those instance bodies. An insertion with a placement that cannot follow that way (a Components
// pattern, an instance step placing only some of its bodies), or with a placement made independent, is refused as a whole, with the
// reason: never one placement left behind or a copy changed that should not be.
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
export function planUpdate(part, doc, { metadata, allIds, features = [], featureNames = (id) => id }) {
  const entries = [];
  const refused = [];
  const names = doc.bodies.map((body) => body.name);
  for (const insertion of part.insertions) {
    if (!insertion.state.ok) { refused.push({ insertion, reason: insertion.state.reason }); continue; }
    const targets = insertion.state.targets;
    const match = matchBodies({ names: insertion.feature.bodyNames ?? null, count: targets.length }, names);
    const placements = insertion.placements ?? [];
    const reshaped = match.added.length > 0 || match.gone.length > 0;
    // A placement made independent (Make Independent after its instance step) is a copy that no longer follows: the update, placed
    // before it in the timeline, would still change it, so the insertion is not updated.
    const independent = placements.find((placement) => placement.state && placement.state.following.length < placement.state.bodies.length);
    if (independent) {
      refused.push({ insertion, reason: `${listOf(independent.state.names) || featureNames(independent.step)}, placed from it, was made independent: updating it would change that copy too, so nothing of it was changed. Delete that copy first, or Break Link to keep the part as it is.` });
      continue;
    }
    if (reshaped) {
      if (insertion.mixedPlacement) {
        refused.push({ insertion, reason: `${featureNames(insertion.mixedPlacement)} also places other bodies. It cannot follow a change in body count. Remove that placement first or keep the current save.` });
        continue;
      }
      const whole = new Set(targets);
      const stuck = placements.find((placement) => placement.kind !== 'instance' || placement.bodies.length !== whole.size || !placement.bodies.every((body) => whole.has(body)));
      if (stuck) {
        const what = stuck.kind === 'pattern' ? `${featureNames(stuck.step)} (a Components pattern)` : `${featureNames(stuck.step)}, which places only some of its bodies,`;
        refused.push({ insertion, reason: `save ${doc.project.save} ${match.added.length ? 'adds' : 'removes'} bodies and ${what} cannot follow that, so none of its placements was changed. Delete that placement first, or Break Link to keep the part as it is.` });
        continue;
      }
    }
    const order = [...match.pairs.map(([, index]) => index), ...match.added];
    const bodies = order.map((index) => doc.bodies[index]);
    const replaced = [...match.pairs.map(([index]) => targets[index]), ...match.gone.map((index) => targets[index])];
    const feature = {
      ...updateFeature({ geometry: bodies.map((body) => body.brep), link: projectLink(doc, insertion.feature.link.name) }, { transforms: insertion.state.placement }, replaced, insertion.feature.name ?? insertion.name),
      bodyNames: bodies.map((body) => body.name), source: { format: 'Linked part' }, partLooks: partLooksIn(metadata, bodies).ids,
    };
    const old = insertion.feature.partLooks;
    const previous = Array.isArray(old) ? new Map(targets.map((id, index) => [id, old[index] ?? {}])) : null;
    entries.push({ after: insertion.last, feature, insertion, match, bodies, previous, oldNames: insertion.feature.bodyNames ?? [], placements: placements.filter((placement) => placement.kind === 'instance'), reshaped });
  }
  const assembly = assemblyOf(metadata);
  const metadataFor = (ids) => {
    let next = metadata;
    entries.forEach((entry, index) => {
      const created = createdIds({ ...entry.feature, id: ids[index] });
      const component = entry.insertion.state.component;
      if (component) next = ownershipAfterReplace(next, component, { targets: entry.insertion.state.targets, created, acceptedIds: allIds });
      next = withPartLooks(next, entry.bodies, created, { previous: entry.previous });
      for (const placement of entry.placements) {
        const own = (body) => `${placement.step}:${body}`;
        const before = placement.bodies.map(own);
        const holder = before.map((id) => componentForBody(assembly, id)).find((item) => item && item.id !== ROOT)?.id ?? null;
        if (entry.reshaped && holder) next = ownershipAfterReplace(next, holder, { targets: before, created: created.map(own), acceptedIds: allIds });
        const placed = new Set(entry.reshaped ? created : placement.bodies);
        const previous = entry.previous ? new Map(entry.insertion.state.targets.map((id) => [own(id), entry.previous.get(id) ?? {}])) : null;
        next = withPartLooks(next, entry.bodies, created.map((id) => (placed.has(id) ? own(id) : null)), { previous });
      }
    });
    return next;
  };
  // A Move of a component stores the body list from the day it was made. Keep that
  // list in sync with the definition and its whole placements. A move of specific
  // bodies still targets those bodies, even if the new save has removed one.
  const replaceFor = (ids) => {
    const replacements = new Map();
    const moves = features.filter((step) => step.type === 'move' && step.components?.length && !step.copy);
    function updateMoves(component, before, after) {
      if (!component || component === ROOT) return;
      const removed = new Set(before.filter((id) => !after.includes(id)));
      const added = after.filter((id) => !before.includes(id));
      for (const move of moves) {
        if (!move.components.includes(component) || !before.every((id) => move.bodies.includes(id))) continue;
        const current = replacements.get(move.id) ?? move;
        const bodies = current.bodies.filter((id) => !removed.has(id));
        replacements.set(move.id, { ...current, bodies: [...bodies, ...added] });
      }
    }
    entries.forEach((entry, index) => {
      if (!entry.reshaped) return;
      const created = createdIds({ ...entry.feature, id: ids[index] });
      updateMoves(entry.insertion.state.component, entry.insertion.state.targets, created);
      for (const placement of entry.placements) {
        replacements.set(placement.step, { ...placement.feature, bodies: created });
        const own = (id) => `${placement.step}:${id}`;
        const before = placement.bodies.map(own);
        const component = componentForBody(assembly, before[0])?.id;
        updateMoves(component, before, created.map(own));
      }
    });
    return [...replacements].map(([id, feature]) => ({ id, feature }));
  };
  const before = part.insertions[0]?.bodies.length ?? 0;
  return { entries, refused, metadataFor, replaceFor, counts: { before, after: doc.bodies.length } };
}
// What an update's matching means for the user, once per distinct outcome (insertions of the same save match alike): bodies matched
// by position, new bodies, bodies gone. -> a sentence, or '' when every body was matched by its name (or names never existed and the
// count is the same).
export function matchReport(entries) {
  const lines = new Set();
  for (const { match, oldNames, bodies } of entries) {
    const newName = (k) => bodies[k]?.name ?? `body ${k + 1}`;
    const oldName = (index) => oldNames[index] ?? `body ${index + 1}`;
    // positions in `bodies`: the pairs come first, in match.pairs order
    const atPair = new Map(match.pairs.map(([index], k) => [index, k]));
    const parts = [];
    if (match.positional.length) {
      const said = match.positional.map(([index]) => { const k = atPair.get(index); const a = oldName(index); const b = newName(k); return a === b ? `${a} (by position)` : `${a} → ${b}`; });
      parts.push(`matched by position, not by name: ${said.join(', ')}; check the features on ${match.positional.length === 1 ? 'that body' : 'those bodies'}`);
    }
    if (match.added.length) parts.push(`new in this save: ${match.added.map((_, i) => newName(match.pairs.length + i)).join(', ')} (added to the component)`);
    if (match.gone.length) parts.push(`no longer in the part: ${match.gone.map(oldName).join(', ')} (removed)`);
    if (parts.length) lines.add(`Bodies ${parts.join('; ')}.`);
  }
  return [...lines].join(' ');
}
// Break Link: the insertion's features without their link (they become plain imported solids). -> a new feature list.
export function breakLink(features, insertion) {
  const chain = new Set(insertion.chain);
  return features.map((feature) => {
    if (!chain.has(feature.id) || !isProjectImport(feature)) return feature;
    const { link: _link, partLooks: _looks, source, ...rest } = feature;
    void _link; void _looks;
    return { ...rest, ...(source && source.format !== 'Linked part' ? { source } : {}) };
  });
}

// ---- Status of a linked part from the store's list ------------------------------------------------------------------------------
// `store`: { available, reachable, projects: [{ id, name, save }], deleted: [{ id, name, save }] | null }.
// -> { state: 'current' | 'behind' | 'deleted' | 'unreachable' | 'missing' | 'nostore', latest, text }
export function partStatus(link, store) {
  const uses = `Uses save ${link.version}`;
  if (!store?.available) return { state: 'nostore', latest: null, text: `${uses} · the project store is not available, so its source cannot be checked` };
  if (!store.reachable || !store.projects) return { state: 'unreachable', latest: null, text: `${uses} · the project store cannot be reached right now, so whether it is up to date is unknown` };
  const live = store.projects.find((item) => item.id === link.id);
  if (live) {
    if (live.save > link.version) return { state: 'behind', latest: live.save, text: `${uses}; save ${live.save} is available` };
    return { state: 'current', latest: live.save, text: `${uses} · up to date` };
  }
  const gone = store.deleted?.find((item) => item.id === link.id);
  if (gone) return { state: 'deleted', latest: gone.save, text: `${uses} · "${gone.name}" was deleted in the store; this copy keeps working but cannot be updated unless it is restored` };
  return { state: 'missing', latest: null, text: `${uses} · the part is not in this project store; this copy keeps working` };
}
// The status of several versions of one part at once: the worst first (behind, then the rest), for a Browser mark.
// The text beside the chain icon (parts-ui.js draws the icon): nothing when up to date, ! behind, x deleted, ? cannot be checked.
export const statusMark = (state) => ({ current: '', behind: '!', deleted: 'x', missing: '?', unreachable: '', nostore: '?' })[state] ?? '';

// ---- Cycles --------------------------------------------------------------------------------------------------------------------
// Inserting `part` into `host` (null: a document not in the store) must not make a loop through `uses`. `projects`: the store's list
// ({ id, name, uses }; `uses: null`: not known, a save the store recovered at start-up, which may use anything); `ownUses`: the host
// document's own links now (they replace what its latest save says); `partUses`: the uses of the save being inserted when it is not
// the latest (Use Save…: that save's own, from the saves list; null when not known); `openUses`: Map project id -> links of that
// project's open tabs now, not saved yet (added to what its latest save says). -> null, or the chain of names that would loop
// ("Frame → Bracket → Frame"); when the chain reaches a project whose uses are not known, the chain up to it, with `unknown` set to
// that project's name.
export function insertionCycle({ host, part, projects, ownUses = [], partUses, openUses = new Map(), names = {} }) {
  const nameOf = (id) => names[id] ?? projects.find((item) => item.id === id)?.name ?? id;
  if (!host) return null;
  if (part === host) return [nameOf(host), nameOf(host)];
  const usesOfProject = (id) => {
    if (id === host) return ownUses;
    if (id === part && partUses !== undefined) return partUses;
    const listed = projects.find((item) => item.id === id);
    const saved = !listed ? [] : listed.uses === null ? null : listed.uses ?? [];
    if (saved === null) return null;
    return [...saved, ...(openUses.get(id) ?? [])];
  };
  // A path from the part back to the host closes the loop host → part → … → host.
  const seen = new Set();
  let unknown = null;
  const visit = (id, path) => {
    if (id === host) return path;
    if (seen.has(id)) return null;
    seen.add(id);
    const uses = usesOfProject(id);
    if (uses === null) { unknown ??= path; return null; }
    for (const next of uses.map((use) => use.id)) { const found = visit(next, [...path, next]); if (found) return found; }
    return null;
  };
  const loop = visit(part, [part]);
  if (loop) return [host, ...loop].map(nameOf);
  if (unknown) return Object.assign([host, ...unknown].map(nameOf), { unknown: nameOf(unknown.at(-1)) });
  return null;
}

// ---- Save Component as Part: how much history can go with it -------------------------------------------------------------------
const sourceOf = (id) => (typeof id === 'string' ? id.split(/[:.]/)[0] : null);
// Whether a component can become a part WITH its history. `features`: the accepted document (all built, marker at the end);
// `bodies`: its mesh bodies; `component`: the component id. -> { ok, features: [ids in order], userParameters: [names], reasons:
// [{ text, names: [feature or body names] }] }. The closure is every feature that makes or edits the component's bodies, and every
// feature those depend on (timeline.js dependencyGraph); it must touch no body of another component or the root, and every parameter
// its expressions use must come with it.
export function selfContained({ features, metadata, bodies, component, featureName = (id) => id }) {
  const assembly = assemblyOf(metadata);
  const allIds = bodies.map((body) => body.id);
  const rows = componentRows(assembly, allIds);
  const row = rows.find((item) => item.id === component);
  const reasons = [];
  const say = (text, names = []) => reasons.push({ text, names: [...new Set(names)].slice(0, 5), more: Math.max(0, new Set(names).size - 5) });
  if (!row) return { ok: false, features: [], userParameters: [], reasons: [{ text: 'That component no longer exists.', names: [], more: 0 }] };
  if (assembly.components.some((item) => item.parent === component)) say(`${row.name} contains other components; only a component without sub-components keeps its history in this version.`, assembly.components.filter((item) => item.parent === component).map((item) => item.name));
  const own = new Set(row.directBodies);
  if (!own.size) say(`${row.name} has no bodies.`);
  const odd = row.directBodies.map((id) => bodies.find((body) => body.id === id)).filter((body) => body && !isCaptureBody(body));
  if (odd.length) say('Some of its bodies are not plain solids (meshes, surfaces or fasteners).', odd.map((body) => body.name ?? body.id));
  const graph = dependencyGraph(features);
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  // Seeds: the features that made or edited the component's bodies.
  const seeds = features.filter((feature) => featureBodyIds(feature, allIds).some((id) => own.has(id)) || [...own].some((id) => sourceOf(id) === feature.id));
  const closure = new Set();
  const stack = seeds.map((feature) => feature.id);
  while (stack.length) {
    const id = stack.pop();
    if (closure.has(id) || !byId.has(id)) continue;
    closure.add(id);
    for (const ref of graph.get(id) ?? []) stack.push(ref);
  }
  const ordered = features.filter((feature) => closure.has(feature.id));
  const ownerOf = (id) => {
    if (allIds.includes(id)) return componentForBody(assembly, id).id;
    const row = assembly.owners.find((item) => item.body === id);
    return row ? row.component : null; // a body that no longer exists and was never assigned: joined into another one, not counted
  };
  const outside = [];
  const joints = [];
  for (const feature of ordered) {
    if (isAssemblyFeature(feature)) { joints.push(featureName(feature.id)); continue; }
    const touched = new Set([...featureBodyIds(feature, allIds), ...allIds.filter((id) => sourceOf(id) === feature.id)]);
    for (const body of [feature.body, feature.target, ...(feature.bodies ?? []), ...(feature.tools ?? []), ...(feature.targets ?? [])]) if (typeof body === 'string') touched.add(body);
    for (const body of touched) {
      const owner = ownerOf(body);
      if (owner !== null && owner !== component) outside.push({ feature: featureName(feature.id), body: rows.find((item) => item.id === owner)?.name ?? 'the root component' });
    }
  }
  if (joints.length) say('Joints and other assembly steps act on it.', joints);
  if (outside.length) say(`It depends on geometry outside ${row.name}: ${[...new Set(outside.map((item) => `${item.feature} (uses ${item.body})`))].slice(0, 5).join(', ')}${outside.length > 5 ? ' …' : ''}.`, outside.map((item) => item.feature));
  // Parameters: the user parameters its expressions use come along (with what they use in turn); a model parameter of a feature outside
  // the closure cannot.
  const users = new Map(userParametersOf(metadata).map((param) => [param.name, param]));
  let names = {};
  try { names = modelNames(features, metadata); } catch { names = {}; }
  const modelOwner = new Map(Object.entries(names).flatMap(([id, paths]) => Object.values(paths).map((name) => [name, id])));
  const wanted = new Set();
  const outsideParameters = [];
  const visitName = (name) => {
    if (users.has(name)) {
      if (wanted.has(name)) return;
      wanted.add(name);
      for (const next of referencedNames(users.get(name).expression ?? '')) visitName(next);
    } else if (modelOwner.has(name) && !closure.has(modelOwner.get(name))) outsideParameters.push(`${name} (${featureName(modelOwner.get(name))})`);
  };
  for (const feature of ordered) for (const text of Object.values(feature.expressions ?? {})) for (const name of referencedNames(String(text))) visitName(name);
  if (outsideParameters.length) say('Its dimensions use parameters of features outside it.', outsideParameters);
  return { ok: !reasons.length, features: ordered.map((feature) => feature.id), userParameters: [...wanted], reasons };
}
// The new project's document for a self-contained component: exactly those features in their order (ids kept, coordinates kept),
// the user parameters they use and the model parameter names of their inputs, and the looks and materials of its bodies.
export function partDocument({ features, metadata, bodies, component, plan }) {
  const keep = new Set(plan.features);
  const kept = features.filter((feature) => keep.has(feature.id));
  const names = modelNames(features, metadata);
  const parameters = {};
  const user = userParametersOf(metadata).filter((param) => plan.userParameters.includes(param.name));
  if (user.length) parameters.user = structuredClone(user);
  const subset = Object.fromEntries(Object.entries(names).filter(([id]) => keep.has(id)));
  if (Object.keys(subset).length) parameters.names = subset;
  const own = componentRows(assemblyOf(metadata), bodies.map((body) => body.id)).find((row) => row.id === component)?.directBodies ?? [];
  const looks = geometryPlan(metadata, bodies.filter((body) => own.includes(body.id))).bodies;
  let next = Object.keys(parameters).length ? { parameters } : {};
  next = withPartLooks(next, looks, looks.map((body) => body.id));
  return { features: structuredClone(kept), metadata: next, timelinePosition: kept.length };
}
// The new project's document for a component that is not self-contained: one import feature of its exact solids (no link).
export function solidPartDocument({ name, geometry, looks = [] }) {
  const feature = { id: 'f1', type: 'import', name: String(name).slice(0, MAX_PART_NAME), geometry: [...geometry], bodyNames: looks.map((body) => body.name), source: { format: 'Saved as part' } };
  const ids = createdIds(feature);
  return { features: [feature], metadata: withPartLooks({}, looks, ids), timelinePosition: 1 };
}
// Replace the component by a link to the new part: one import with `targets` = its bodies, identity placement, the link to save 1.
// The looks its bodies have now are the part's (partLooks), so a later Get Latest replaces them and keeps what is assigned after.
export function replaceWithLink({ doc, component, name, metadata = {} }) {
  const looks = appearanceOf(metadata);
  const materials = materialsOf(metadata);
  const partLooks = component.bodies.slice(0, doc.bodies.length).map((id) => ({ ...(looks.bodies[id] ? { appearance: looks.bodies[id] } : {}), ...(materials.bodies[id] ? { material: materials.bodies[id] } : {}) }));
  return { ...updateFeature({ geometry: doc.bodies.map((body) => body.brep), link: projectLink(doc, doc.project.name) }, { transforms: [] }, component.bodies, name), bodyNames: doc.bodies.map((body) => body.name), source: { format: 'Linked part' }, partLooks };
}
export { ownershipAfterReplace, withAssembly };
