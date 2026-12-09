// Appearance (Fusion: Modify > Appearance, A): how a body, a component or a single face looks in the viewport. An appearance is
// display data only: it never changes geometry and makes no timeline step (as in Fusion). It is stored in the document metadata,
// so assigning, replacing or removing one is one Undo step and is saved with the project (file version 9):
//
//   metadata.appearance = { version: 1, custom: [Appearance], bodies: { bodyId: id }, components: { componentId: id },
//                           faces: [{ body, index, center, n, appearance: id }] }
//   Appearance = { id, name, category, color: '#rrggbb', roughness: 0..1, metalness: 0..1, opacity: 0.05..1 }
//
// Library appearances are built in (APPEARANCES, ids never stored as data); custom ones live in the project. A face is named by the
// guarded exact reference used elsewhere: its index in the body's face list, its centre and the body's face count when it was
// picked; it keeps its appearance while it is still at that centre or the body's topology is unchanged, and is skipped otherwise.
// Precedence, most specific first: face > body > the body's physical material > component (nearest ancestor first) > the
// component's physical material > default. A body derived from another (a Split piece `f1.2`, a Create Copy, Mirror or Pattern
// instance `feature:key:source`) inherits its source's appearance unless it has its own; a copy also keeps the source's faces.
// Pure data, no DOM.
export const APPEARANCE_CATEGORIES = ['Plastic', 'Metal', 'Anodized', 'Paint', 'Rubber', 'Glass', 'Wood'];
const make = (category, id, name, color, roughness, metalness = 0, opacity = 1) => Object.freeze({ id, name, category, color, roughness, metalness, opacity });
const PLASTIC_COLOURS = [['white', 'White', '#f2f2f0'], ['black', 'Black', '#1d1f22'], ['grey', 'Grey', '#8a8f96'], ['red', 'Red', '#c8302c'], ['orange', 'Orange', '#e87722'],
  ['yellow', 'Yellow', '#f2c230'], ['green', 'Green', '#3c9a4a'], ['blue', 'Blue', '#2862b8'], ['purple', 'Purple', '#7442a8'], ['pink', 'Pink', '#e57aa8']];
export const APPEARANCES = Object.freeze([
  ...PLASTIC_COLOURS.map(([key, name, color]) => make('Plastic', `plastic-glossy-${key}`, `Plastic - Glossy (${name})`, color, 0.18)),
  ...PLASTIC_COLOURS.map(([key, name, color]) => make('Plastic', `plastic-matte-${key}`, `Plastic - Matte (${name})`, color, 0.72)),
  make('Metal', 'aluminum-polished', 'Aluminum - Polished', '#d6d9dc', 0.12, 1),
  make('Metal', 'aluminum-satin', 'Aluminum - Satin', '#c4c8cc', 0.38, 1),
  make('Metal', 'steel-satin', 'Steel - Satin', '#9ea3a8', 0.36, 1),
  make('Metal', 'steel-cast', 'Steel - Cast', '#6e7276', 0.62, 1),
  make('Metal', 'stainless-brushed', 'Stainless Steel - Brushed', '#b9bcbf', 0.3, 1),
  make('Metal', 'stainless-polished', 'Stainless Steel - Polished', '#d3d5d7', 0.1, 1),
  make('Metal', 'chrome', 'Chrome', '#e8eaec', 0.04, 1),
  make('Metal', 'brass-polished', 'Brass - Polished', '#d4b35a', 0.15, 1),
  make('Metal', 'brass-satin', 'Brass - Satin', '#bf9f52', 0.4, 1),
  make('Metal', 'copper-polished', 'Copper - Polished', '#c97a4b', 0.15, 1),
  make('Metal', 'copper-satin', 'Copper - Satin', '#b46d45', 0.42, 1),
  make('Metal', 'gold-polished', 'Gold - Polished', '#e6c35c', 0.12, 1),
  make('Metal', 'titanium-satin', 'Titanium - Satin', '#8f8a84', 0.4, 1),
  ...[['black', 'Black', '#26272b'], ['red', 'Red', '#a8242b'], ['blue', 'Blue', '#2a4f9e'], ['gold', 'Gold', '#c8a24a'], ['silver', 'Silver', '#b3b7bb'],
    ['green', 'Green', '#2f7d4f'], ['purple', 'Purple', '#5d3a8f']].map(([key, name, color]) => make('Anodized', `anodized-${key}`, `Aluminum - Anodized (${name})`, color, 0.35, 0.85)),
  ...[['white', 'White', '#f4f4f1'], ['black', 'Black', '#18191b'], ['red', 'Red', '#b6262a'], ['blue', 'Blue', '#1f4c9a'], ['yellow', 'Yellow', '#efc21c'], ['green', 'Green', '#2d7a3b']]
    .flatMap(([key, name, color]) => [make('Paint', `paint-gloss-${key}`, `Paint - Gloss (${name})`, color, 0.1, 0.05), make('Paint', `paint-matte-${key}`, `Paint - Matte (${name})`, color, 0.8, 0)]),
  make('Rubber', 'rubber-black', 'Rubber - Black', '#202124', 0.92),
  make('Rubber', 'rubber-grey', 'Rubber - Grey', '#5f6368', 0.9),
  make('Rubber', 'rubber-red', 'Rubber - Red', '#9c2b27', 0.9),
  make('Glass', 'glass-clear', 'Glass - Clear', '#e8f1f5', 0.04, 0, 0.25),
  make('Glass', 'glass-smoke', 'Glass - Smoke', '#4a4f55', 0.06, 0, 0.45),
  make('Glass', 'glass-blue', 'Glass - Blue Tint', '#7fb2d9', 0.05, 0, 0.35),
  make('Glass', 'glass-frosted', 'Glass - Frosted', '#dfe8ec', 0.55, 0, 0.6),
  make('Glass', 'plastic-clear', 'Plastic - Transparent', '#f0f4f6', 0.12, 0, 0.35),
  make('Wood', 'wood-oak', 'Wood - Oak', '#b98a55', 0.7),
  make('Wood', 'wood-walnut', 'Wood - Walnut', '#5e3f2a', 0.66),
  make('Wood', 'wood-maple', 'Wood - Maple', '#dcbf8f', 0.7),
  make('Wood', 'wood-pine', 'Wood - Pine', '#d9b27a', 0.72),
  make('Wood', 'wood-cherry', 'Wood - Cherry', '#9a5638', 0.66),
]);
const LIBRARY = new Map(APPEARANCES.map((item) => [item.id, item]));
export const MAX_CUSTOM_APPEARANCES = 256;
export const MAX_FACE_APPEARANCES = 20000;
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const fail = (message) => { throw new Error(message); };
const unitRange = (value, what, low = 0) => { if (!Number.isFinite(value) || value < low || value > 1) fail(`${what} must be between ${low} and 1.`); return value; };

export const emptyAppearance = () => ({ version: 1, custom: [], bodies: {}, components: {}, faces: [] });

// A custom appearance, normalised; throws a message naming the first problem.
export function customAppearance(input, id = input?.id) {
  if (!isId(id)) fail('The appearance needs an identifier.');
  if (LIBRARY.has(id)) fail('A custom appearance cannot reuse a library identifier.');
  const name = String(input?.name ?? '').trim();
  if (!name || name.length > 80) fail('Name the appearance (at most 80 characters).');
  if (!isColor(input.color)) fail('Choose a six-digit colour.');
  return {
    id, name, category: 'Custom', color: input.color.toLowerCase(),
    roughness: unitRange(input.roughness, 'Roughness'), metalness: unitRange(input.metalness, 'Metalness'), opacity: unitRange(input.opacity, 'Opacity', 0.05),
  };
}

export function validateAppearanceData(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.version !== 1) fail('The appearance data must be a version 1 object.');
  const custom = Array.isArray(input.custom) ? input.custom : fail('The custom appearances must be a list.');
  if (custom.length > MAX_CUSTOM_APPEARANCES) fail(`At most ${MAX_CUSTOM_APPEARANCES} custom appearances.`);
  const customs = custom.map((item) => customAppearance(item));
  const known = new Set([...LIBRARY.keys(), ...customs.map((item) => item.id)]);
  if (known.size !== LIBRARY.size + customs.length) fail('Custom appearance identifiers must be unique.');
  const map = (value, what) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`The ${what} appearances must be an object.`);
    for (const [key, id] of Object.entries(value)) if (!isId(key) || !known.has(id)) fail(`An assigned ${what} appearance is missing.`);
    return { ...value };
  };
  const faces = Array.isArray(input.faces) ? input.faces : fail('The face appearances must be a list.');
  if (faces.length > MAX_FACE_APPEARANCES) fail(`At most ${MAX_FACE_APPEARANCES} face appearances.`);
  const seen = new Set();
  for (const face of faces) {
    if (!isId(face?.body) || !Number.isInteger(face.index) || face.index < 0 || !isVector(face.center) || !Number.isInteger(face.n) || face.n <= face.index) fail('A face appearance reference is invalid.');
    if (!known.has(face.appearance)) fail('An assigned face appearance is missing.');
    const key = `${face.body}|${face.index}`;
    if (seen.has(key)) fail('A face has two appearances.');
    seen.add(key);
  }
  return { version: 1, custom: customs, bodies: map(input.bodies, 'body'), components: map(input.components, 'component'),
    faces: faces.map(({ body, index, center, n, appearance }) => ({ body, index, center: [...center], n, appearance })) };
}
export function appearanceOf(metadata) {
  try { return metadata?.appearance ? validateAppearanceData(metadata.appearance) : emptyAppearance(); } catch { return emptyAppearance(); }
}
export const withAppearance = (metadata, data) => {
  const next = { ...(metadata ?? {}) };
  const clean = validateAppearanceData(data);
  if (!clean.custom.length && !Object.keys(clean.bodies).length && !Object.keys(clean.components).length && !clean.faces.length) delete next.appearance;
  else next.appearance = clean;
  return next;
};
export const usesAppearance = (metadata) => Boolean(metadata?.appearance);

// Library or custom appearance by id, or null.
export function findAppearance(data, id) {
  return LIBRARY.get(id) ?? data?.custom?.find((item) => item.id === id) ?? null;
}
export const libraryAppearances = (category = null) => (category ? APPEARANCES.filter((item) => item.category === category) : [...APPEARANCES]);

// The source a derived body id names: `f1.2` (a Split piece) -> `f1`; `feature:key:source` (Copy, Mirror, Pattern) -> `source`.
export function sourceBodyId(id) {
  if (typeof id !== 'string') return null;
  if (id.includes(':')) { const parts = id.split(':'); return parts.length >= 3 ? parts.slice(2).join(':') : null; }
  const match = /^(.*)\.\d+$/.exec(id);
  return match ? match[1] : null;
}
// The body itself, then every body it was derived from, nearest first.
export function bodyLineage(id) {
  const chain = [id];
  for (let next = sourceBodyId(id); next && !chain.includes(next) && chain.length < 64; next = sourceBodyId(next)) chain.push(next);
  return chain;
}

// Assignment edits: each returns the next appearance data (never mutates).
const copyData = (data) => validateAppearanceData(data ?? emptyAppearance());
export function assignAppearance(data, target, appearanceId) {
  const next = copyData(data);
  if (!findAppearance(next, appearanceId)) fail('That appearance is missing.');
  if (target.kind === 'body') { if (!isId(target.id)) fail('Choose a body.'); next.bodies[target.id] = appearanceId; return next; }
  if (target.kind === 'component') { if (!isId(target.id)) fail('Choose a component.'); next.components[target.id] = appearanceId; return next; }
  if (target.kind === 'face') {
    const { body, index, center, n } = target;
    if (!isId(body) || !Number.isInteger(index) || !isVector(center) || !Number.isInteger(n)) fail('Choose a face of a body.');
    next.faces = [...next.faces.filter((face) => !(face.body === body && face.index === index)), { body, index, center: [...center], n, appearance: appearanceId }];
    return next;
  }
  fail('Choose a body, a component or a face.');
}
export function clearAppearance(data, target) {
  const next = copyData(data);
  if (target.kind === 'body') delete next.bodies[target.id];
  else if (target.kind === 'component') delete next.components[target.id];
  else if (target.kind === 'face') next.faces = next.faces.filter((face) => !(face.body === target.body && face.index === target.index));
  return next;
}
// "In This Design": every appearance some body, component or face uses, with its use count (custom ones even when unused).
export function appearancesInDesign(data) {
  const counts = new Map();
  const bump = (id) => counts.set(id, (counts.get(id) ?? 0) + 1);
  Object.values(data.bodies).forEach(bump);
  Object.values(data.components).forEach(bump);
  data.faces.forEach((face) => bump(face.appearance));
  for (const custom of data.custom) if (!counts.has(custom.id)) counts.set(custom.id, 0);
  return [...counts].map(([id, uses]) => ({ appearance: findAppearance(data, id), uses })).filter((item) => item.appearance);
}
// Replace every use of one appearance by another (Fusion's "replace all" from In This Design).
export function replaceAppearance(data, fromId, toId) {
  const next = copyData(data);
  if (!findAppearance(next, toId)) fail('That appearance is missing.');
  const swap = (value) => (value === fromId ? toId : value);
  next.bodies = Object.fromEntries(Object.entries(next.bodies).map(([key, value]) => [key, swap(value)]));
  next.components = Object.fromEntries(Object.entries(next.components).map(([key, value]) => [key, swap(value)]));
  next.faces = next.faces.map((face) => ({ ...face, appearance: swap(face.appearance) }));
  return next;
}
// Remove an appearance from the design: every use goes back to what it overrode, and a custom one is deleted.
export function removeAppearance(data, id) {
  const next = copyData(data);
  next.bodies = Object.fromEntries(Object.entries(next.bodies).filter(([, value]) => value !== id));
  next.components = Object.fromEntries(Object.entries(next.components).filter(([, value]) => value !== id));
  next.faces = next.faces.filter((face) => face.appearance !== id);
  next.custom = next.custom.filter((item) => item.id !== id);
  return next;
}
export function addCustomAppearance(data, input) {
  const next = copyData(data);
  let number = next.custom.length + 1;
  while (next.custom.some((item) => item.id === `custom-${number}`)) number++;
  const made = customAppearance(input, `custom-${number}`);
  next.custom.push(made);
  return { data: next, appearance: made };
}
export function editCustomAppearance(data, id, input) {
  const next = copyData(data);
  const at = next.custom.findIndex((item) => item.id === id);
  if (at < 0) fail('Only custom appearances can be edited; duplicate a library one first.');
  next.custom[at] = customAppearance(input, id);
  return next;
}

// ---- Resolution ---------------------------------------------------------------------------------------------
const close = (a, b, tolerance = 1e-6) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance * Math.max(1, Math.abs(value), Math.abs(b[axis])));
// The appearance id a body shows (null: the default look). `assembly` is the component tree (components.js); `materialAppearance`
// (from materials.js) gives the appearance of the physical material a body or component has itself, or null.
export function bodyAppearanceId(data, bodyId, { ownerChain = () => [], bodyMaterialAppearance = () => null, componentMaterialAppearance = () => null } = {}) {
  for (const id of bodyLineage(bodyId)) if (data.bodies[id] && findAppearance(data, data.bodies[id])) return data.bodies[id];
  const fromMaterial = bodyMaterialAppearance(bodyId);
  if (fromMaterial) return fromMaterial;
  for (const component of ownerChain(bodyId)) {
    if (data.components[component] && findAppearance(data, data.components[component])) return data.components[component];
    const material = componentMaterialAppearance(component);
    if (material) return material;
  }
  return null;
}
// Which face references still name a face of the mesh: { key 'body|index' -> appearance id }. Copies keep their source's faces.
export function faceAppearanceMap(data, faces) {
  const byKey = new Map(faces.map((face) => [`${face.body}|${face.index}`, face]));
  const counts = new Map();
  for (const face of faces) counts.set(face.body, Math.max(counts.get(face.body) ?? 0, face.faceCount ?? (face.index + 1)));
  const result = new Map();
  const bodies = [...new Set(faces.map((face) => face.body))];
  for (const ref of data.faces) {
    if (!findAppearance(data, ref.appearance)) continue;
    const owners = bodies.filter((body) => body === ref.body || (body.includes(':copy:') && bodyLineage(body).includes(ref.body)));
    for (const body of owners) {
      const face = byKey.get(`${body}|${ref.index}`);
      if (!face) continue;
      const same = body === ref.body && Array.isArray(face.center) && close(face.center, ref.center);
      if (!same && counts.get(body) !== ref.n) continue;
      if (body !== ref.body && result.has(`${body}|${ref.index}`)) continue;
      result.set(`${body}|${ref.index}`, ref.appearance);
    }
  }
  return result;
}
// Everything the viewport needs: { bodies: Map(bodyId -> appearance), faces: Map('body|index' -> appearance) } with the resolved
// appearance objects (only bodies and faces that differ from the default look are listed).
export function resolveAppearances(data, mesh, options = {}) {
  const bodies = new Map();
  const faces = new Map();
  for (const body of mesh?.bodies ?? []) {
    const id = bodyAppearanceId(data, body.id, options);
    if (id) bodies.set(body.id, findAppearance(data, id) ?? options.findMaterialAppearance?.(id) ?? null);
    if (!bodies.get(body.id)) bodies.delete(body.id);
  }
  for (const [key, id] of faceAppearanceMap(data, mesh?.faces ?? [])) {
    const appearance = findAppearance(data, id);
    if (appearance) faces.set(key, appearance);
  }
  return { bodies, faces };
}
// The display key of an appearance: equal looks share one material.
export const appearanceKey = (appearance) => `${appearance.color}|${appearance.roughness}|${appearance.metalness}|${appearance.opacity}`;
// The colour a 3MF export writes for a body (and per face): { name, color }.
export const exportColor = (appearance) => ({ name: appearance.name, color: appearance.color.toUpperCase() });
