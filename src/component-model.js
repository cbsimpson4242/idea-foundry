// Pure frontend rules for the component tree: what the Browser lists, which bodies are hidden or coloured, which components own a
// timeline feature. Persistence and ownership rules are src/components.js; this file only reads and phrases them. No DOM.
import { multiBodyIds } from './face-ops.js';
import { applyAssemblyAction, componentBodies, componentColor, componentForBody, emptyAssembly, validateAssembly, visibleBodyIds } from './components.js';

export const ROOT = 'root';
export function assemblyOf(metadata) {
  try { return validateAssembly(metadata?.assembly ?? emptyAssembly()); } catch { return emptyAssembly(); }
}
export const withAssembly = (metadata, assembly) => ({ ...(metadata ?? {}), assembly: validateAssembly(assembly) });
// One metadata value after one action; throws the same errors the action does.
export function applyComponentAction(metadata, action, bodyIds) {
  return withAssembly(metadata, applyAssemblyAction(assemblyOf(metadata), action, { bodyIds }));
}

// Depth-first rows of the tree. `directBodies` are owned by that component, `bodies` includes every descendant.
export function componentRows(assembly, bodyIds = []) {
  const children = new Map();
  for (const component of assembly.components) {
    const key = component.parent ?? null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(component);
  }
  const visible = new Set(visibleBodyIds(assembly, bodyIds));
  const rows = [];
  const visit = (component, depth, inheritedHidden) => {
    const hidden = inheritedHidden || component.hidden;
    const bodies = componentBodies(assembly, component.id, bodyIds, { nested: true });
    const directBodies = bodies.filter((body) => componentForBody(assembly, body).id === component.id);
    rows.push({
      id: component.id, name: component.name, depth, parent: component.parent, hidden: component.hidden, effectiveHidden: hidden,
      color: component.color, swatch: componentColor(assembly, component.id),
      directBodies, bodies, shown: bodies.filter((body) => visible.has(body)).length,
    });
    for (const child of children.get(component.id) ?? []) visit(child, depth + 1, hidden);
  };
  const [root] = children.get(null) ?? [];
  if (root) visit(root, 0, false);
  return rows;
}
export const descendants = (assembly, component) => {
  const found = new Set([component]);
  let changed = true;
  while (changed) { changed = false; for (const item of assembly.components) if (found.has(item.parent) && !found.has(item.id)) { found.add(item.id); changed = true; } }
  return found;
};
export const hiddenBodySet = (assembly, bodyIds) => {
  const visible = new Set(visibleBodyIds(assembly, bodyIds));
  return new Set(bodyIds.filter((body) => !visible.has(body)));
};
// Component colours for the canvas: every body takes its owner's colour (an explicit pick, else the stable palette colour).
export function bodyColorMap(assembly, bodyIds) {
  return new Map(bodyIds.map((body) => [body, componentColor(assembly, componentForBody(assembly, body).id)]));
}
export const ownerOf = (assembly, body) => componentForBody(assembly, body);

// Bodies a timeline feature made or edited. A body made by feature f is `f` or `f.N`; edits name their bodies.
export function featureBodyIds(feature, bodyIds = []) {
  const made = bodyIds.filter((id) => id === feature.id || id.startsWith(feature.id + '.'));
  const named = [feature.body, feature.target, ...(feature.bodies ?? []), ...(feature.tools ?? []), ...(feature.type==='thread'?feature.faces.map(f=>f.body):[]), ...(feature.type==='extrude'?(feature.extraFaces??[]).map(f=>f.body):[]), ...(multiBodyIds(feature)??[])].filter((id) => typeof id === 'string');
  return [...new Set([...made, ...named.filter((id) => bodyIds.includes(id))])];
}
// Distinct owner components of a feature, in tree order: one swatch each (a multi-owner feature shows several).
export function featureOwners(feature, assembly, bodyIds) {
  const seen = new Map();
  for (const body of featureBodyIds(feature, bodyIds)) {
    const component = componentForBody(assembly, body);
    if (!seen.has(component.id)) seen.set(component.id, { id: component.id, name: component.name, color: componentColor(assembly, component.id) });
  }
  return [...seen.values()];
}
export function defaultComponentName(assembly) {
  let next = assembly.components.length;
  const names = new Set(assembly.components.map((component) => component.name));
  while (names.has('Component ' + next)) next++;
  return 'Component ' + next;
}
// Create a component and move bodies into it as one metadata value (so the caller commits a single history step).
export function createWithBodies(metadata, { name, parent = ROOT, bodies = [] }, bodyIds, id) {
  const assembly = assemblyOf(metadata);
  const created = applyAssemblyAction(assembly, { type: 'create', parent, name: name || defaultComponentName(assembly), ...(id ? { id } : {}) }, { bodyIds });
  const added = created.components.find((component) => !assembly.components.some((old) => old.id === component.id));
  const next = bodies.length ? applyAssemblyAction(created, { type: 'assign', component: added.id, bodies }, { bodyIds }) : created;
  return { metadata: withAssembly(metadata, next), component: added.id };
}

// Mesh face groups need colours that stay distinct and stable: a group id always maps to the same colour.
const GROUP_PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#e6beff', '#9a6324'];
export function meshGroupColor(group) {
  if (group <= GROUP_PALETTE.length) return GROUP_PALETTE[group - 1];
  const hue = (group * 137.508) % 360;
  const channel = (n) => { const k = (n + hue / 30) % 12; return Math.round(255 * (0.55 - 0.35 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [0, 8, 4].map((n) => channel(n).toString(16).padStart(2, '0')).join('');
}
// 'body|group' -> colour for every group of every mesh body that has grouping data in this mesh.
export function meshGroupColors(mesh) {
  const colors = new Map();
  for (const face of mesh?.faces ?? []) if (face.kind === 'mesh' && face.meshGroup) colors.set(face.body + '|' + face.meshGroup, meshGroupColor(face.meshGroup));
  return colors;
}
