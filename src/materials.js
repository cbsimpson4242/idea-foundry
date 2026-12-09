// Physical Material (Fusion: Modify > Physical Material) and Manage Materials: what a body is made of, so its mass is known. A
// material has a density and a default appearance (appearance.js). Assignments are document metadata (one Undo step each, saved
// with the project, file version 9) and make no timeline step:
//
//   metadata.materials = { version: 1, custom: [Material], bodies: { bodyId: id }, components: { componentId: id } }
//   Material = { id, name, category, density (g/cm³), appearance (appearance id) }
//
// One source of truth for a body's density (`bodyDensity`): the physical material of the body itself (or of the body it was split,
// copied, mirrored or patterned from), else of its component or the nearest ancestor component that has one; only when no physical
// material applies anywhere does the density of the body's Plastic Rule (Document Settings > Plastic Rules, which predates
// physical materials) count, and the result says so. Mass is the exact OCCT volume times that density. Pure data, no DOM.
import { bodyLineage, findAppearance } from './appearance.js';

export const MATERIAL_CATEGORIES = ['Plastic', 'Metal'];
const make = (category, id, name, density, appearance) => Object.freeze({ id, name, category, density, appearance });
// Densities are typical published values for the material (g/cm³).
export const MATERIALS = Object.freeze([
  make('Plastic', 'pla', 'PLA', 1.24, 'plastic-matte-white'),
  make('Plastic', 'petg', 'PETG', 1.27, 'plastic-glossy-blue'),
  make('Plastic', 'abs', 'ABS Plastic', 1.04, 'plastic-matte-grey'),
  make('Plastic', 'asa', 'ASA', 1.07, 'plastic-matte-black'),
  make('Plastic', 'nylon-pa12', 'Nylon (PA12)', 1.01, 'plastic-matte-white'),
  make('Plastic', 'nylon-pa6', 'Nylon 6 (PA6)', 1.14, 'plastic-matte-white'),
  make('Plastic', 'tpu', 'TPU (Shore 95A)', 1.21, 'rubber-black'),
  make('Plastic', 'pc', 'Polycarbonate', 1.2, 'plastic-clear'),
  make('Metal', 'aluminum-6061', 'Aluminum 6061', 2.7, 'aluminum-satin'),
  make('Metal', 'steel', 'Steel (mild, 1018)', 7.87, 'steel-satin'),
  make('Metal', 'stainless-304', 'Stainless Steel 304', 8.0, 'stainless-brushed'),
  make('Metal', 'brass', 'Brass (C360)', 8.5, 'brass-satin'),
  make('Metal', 'copper', 'Copper', 8.96, 'copper-satin'),
  make('Metal', 'titanium', 'Titanium Ti-6Al-4V', 4.43, 'titanium-satin'),
]);
const LIBRARY = new Map(MATERIALS.map((item) => [item.id, item]));
export const MAX_CUSTOM_MATERIALS = 256;
export const MAX_DENSITY = 30; // g/cm³; osmium is 22.6
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
const fail = (message) => { throw new Error(message); };

export const emptyMaterials = () => ({ version: 1, custom: [], bodies: {}, components: {} });

export function customMaterial(input, id = input?.id, appearanceData = null) {
  if (!isId(id)) fail('The material needs an identifier.');
  if (LIBRARY.has(id)) fail('A custom material cannot reuse a library identifier.');
  const name = String(input?.name ?? '').trim();
  if (!name || name.length > 80) fail('Name the material (at most 80 characters).');
  const density = Number(input.density);
  if (!Number.isFinite(density) || density <= 0 || density > MAX_DENSITY) fail(`The density must be greater than 0 and at most ${MAX_DENSITY} g/cm³.`);
  if (!isId(input.appearance) || (appearanceData && !findAppearance(appearanceData, input.appearance))) fail('Choose the material\'s appearance.');
  return { id, name, category: 'Custom', density, appearance: input.appearance };
}

// `appearanceData` (appearance.js) checks that each custom material's appearance exists.
export function validateMaterialData(input, appearanceData = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.version !== 1) fail('The material data must be a version 1 object.');
  const custom = Array.isArray(input.custom) ? input.custom : fail('The custom materials must be a list.');
  if (custom.length > MAX_CUSTOM_MATERIALS) fail(`At most ${MAX_CUSTOM_MATERIALS} custom materials.`);
  const customs = custom.map((item) => customMaterial(item, item?.id, appearanceData));
  const known = new Set([...LIBRARY.keys(), ...customs.map((item) => item.id)]);
  if (known.size !== LIBRARY.size + customs.length) fail('Custom material identifiers must be unique.');
  const map = (value, what) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`The ${what} materials must be an object.`);
    for (const [key, id] of Object.entries(value)) if (!isId(key) || !known.has(id)) fail(`An assigned ${what} material is missing.`);
    return { ...value };
  };
  return { version: 1, custom: customs, bodies: map(input.bodies, 'body'), components: map(input.components, 'component') };
}
export function materialsOf(metadata) {
  try { return metadata?.materials ? validateMaterialData(metadata.materials) : emptyMaterials(); } catch { return emptyMaterials(); }
}
export function withMaterials(metadata, data) {
  const next = { ...(metadata ?? {}) };
  const clean = validateMaterialData(data);
  if (!clean.custom.length && !Object.keys(clean.bodies).length && !Object.keys(clean.components).length) delete next.materials;
  else next.materials = clean;
  return next;
}
export const findMaterial = (data, id) => LIBRARY.get(id) ?? data?.custom?.find((item) => item.id === id) ?? null;
export const libraryMaterials = () => [...MATERIALS];

const copyData = (data) => validateMaterialData(data ?? emptyMaterials());
export function assignMaterial(data, target, materialId) {
  const next = copyData(data);
  if (materialId !== null && !findMaterial(next, materialId)) fail('That material is missing.');
  const bucket = target.kind === 'component' ? next.components : target.kind === 'body' ? next.bodies : fail('Choose a body or a component.');
  if (!isId(target.id)) fail('Choose a body or a component.');
  if (materialId === null) delete bucket[target.id]; else bucket[target.id] = materialId;
  return next;
}
export function addCustomMaterial(data, input, appearanceData = null) {
  const next = copyData(data);
  let number = next.custom.length + 1;
  while (next.custom.some((item) => item.id === `material-${number}`)) number++;
  const made = customMaterial(input, `material-${number}`, appearanceData);
  next.custom.push(made);
  return { data: next, material: made };
}
export function editCustomMaterial(data, id, input, appearanceData = null) {
  const next = copyData(data);
  const at = next.custom.findIndex((item) => item.id === id);
  if (at < 0) fail('Only custom materials can be edited; duplicate a library material first.');
  next.custom[at] = customMaterial(input, id, appearanceData);
  return next;
}
export function removeCustomMaterial(data, id) {
  const next = copyData(data);
  if (!next.custom.some((item) => item.id === id)) fail('Only custom materials can be removed.');
  next.custom = next.custom.filter((item) => item.id !== id);
  next.bodies = Object.fromEntries(Object.entries(next.bodies).filter(([, value]) => value !== id));
  next.components = Object.fromEntries(Object.entries(next.components).filter(([, value]) => value !== id));
  return next;
}

// The material a body has itself (or inherits from the body it was derived from): { material, via: bodyId } | null.
export function ownBodyMaterial(data, bodyId) {
  for (const id of bodyLineage(bodyId)) {
    const material = data.bodies[id] && findMaterial(data, data.bodies[id]);
    if (material) return { material, via: id };
  }
  return null;
}
// The body's physical material, with where it comes from. `ownerChain(bodyId)` lists its component then its ancestors (ids).
// -> { material, source: 'body' | 'component', component? } | null
export function bodyMaterial(data, bodyId, ownerChain = () => []) {
  const own = ownBodyMaterial(data, bodyId);
  if (own) return { material: own.material, source: 'body' };
  for (const component of ownerChain(bodyId)) {
    const material = data.components[component] && findMaterial(data, data.components[component]);
    if (material) return { material, source: 'component', component };
  }
  return null;
}
// The one density of a body (see the header). `plasticRuleDensity(bodyId)` -> { density, rule } | null for the legacy fallback.
// -> { density, source: 'material' | 'plastic-rule', material?, rule?, from? } | { density: null, problem }
export function bodyDensity(data, bodyId, { ownerChain = () => [], plasticRuleDensity = () => null } = {}) {
  const assigned = bodyMaterial(data, bodyId, ownerChain);
  if (assigned) return { density: assigned.material.density, source: 'material', material: assigned.material, from: assigned.source };
  let legacy = null;
  try { legacy = plasticRuleDensity(bodyId); } catch { legacy = null; }
  if (legacy && Number.isFinite(legacy.density) && legacy.density > 0) return { density: legacy.density, source: 'plastic-rule', rule: legacy.rule };
  return { density: null, problem: 'No physical material is assigned. Choose Modify > Physical Material.' };
}
// Mass in grams of `volume` mm³ at `density` g/cm³ (1 cm³ = 1000 mm³).
export const massGrams = (volume, density) => (Number.isFinite(volume) && Number.isFinite(density) ? volume * density / 1000 : null);
// "12.3 g" below a kilogram, "1.234 kg" above.
export function formatMass(grams, digits = 3) {
  if (!Number.isFinite(grams)) return '—';
  return grams >= 1000 ? `${(grams / 1000).toFixed(digits)} kg` : `${grams.toFixed(digits)} g`;
}
// The appearance a body or component gets from a physical material assigned to it directly (not inherited), or null.
export function materialAppearanceOfBody(data, bodyId) { return ownBodyMaterial(data, bodyId)?.material.appearance ?? null; }
export function materialAppearanceOfComponent(data, componentId) { const id = data.components[componentId]; return id ? findMaterial(data, id)?.appearance ?? null : null; }
export const usesMaterials = (metadata) => Boolean(metadata?.materials);
