// Pattern > Components (docs/INSTANCES.md, A2): a Solid Pattern whose objects are components and whose results are instances of them
// (instance.js), not independent copies. Each instance of the pattern's layout places every body of the picked components again,
// following the definition's later edits; each instance gets one component per picked component ("Bracket:2", "Bracket:3", …), so
// it has its own Browser row, eye, colour and grounding. Pure: no DOM, no kernel (the engine side is instance-kernel.js).
//
// The step: the pattern recipe of pattern.js with `objectType: 'components'`, `objects` (the picked component ids, for the panel and
// the Browser) and `bodies` (the bodies those components own at the step, what the engine places; it never reads components):
//   { id, type: 'pattern', kind, objectType: 'components', objects: ['component-2'], bodies: ['f1', 'f3'], ...layout }
// Instance bodies are `<pattern>:<key>:<body>` (pattern.js patternInstanceId) and their components `<pattern>:<key>:<component>`
// (componentPatternComponentId), so the bodies and components of instance <key> keep their ids whatever the quantity, the spacing or
// the suppression of the other instances: references, colours, visibility and joints made on one stay with it.
import { jsonEqual } from './immutable.js';
import { isComponentPattern, patternKeys, validatePattern } from './pattern.js';
import { compose, rotation, translation, IDENTITY } from './joint-math.js';
import { instanceName, MAX_INSTANCE_BODIES } from './instance.js';
import { assemblyOf, withAssembly } from './component-model.js';

// The project version that first stores a Components pattern (project.js): version 25 refuses the object type.
export const COMPONENT_PATTERN_VERSION = 26;
export const usesComponentPatterns = (features) => (features ?? []).some(isComponentPattern);

// A pattern instance's transform (pattern.js patternTransforms: rotate about rotation.point, then translate) as a rigid transform
// { R, t } (joint-math.js), the placement of an instance made by it.
export function patternPlacement(transform) {
  const { degrees, axis, point } = transform.rotation;
  const turn = Math.abs(degrees) < 1e-15 ? IDENTITY : compose(translation(point), compose(rotation(axis, degrees), translation(point.map((v) => -v))));
  return compose(translation(transform.translation), turn);
}

// The component that holds instance <key> of component `component` placed by pattern `patternId`.
export const componentPatternComponentId = (patternId, key, component) => `${patternId}:${key}:${component}`;

// Which bodies a Components pattern places, or { problem }. `components`: the picked component ids; `assembly`: the component tree
// (components.js); `rows`: componentRows of the model before the step (component-model.js) by id; `kinds`: body id -> kind; `index`:
// instanceIndex of that model; `patternId`: the step's own id (its own results cannot be picked).
export function componentPatternSources({ components, assembly, rows, kinds = new Map(), patternId = null }) {
  if (!components.length) return { problem: 'Select the components to pattern.' };
  const nameOf = (id) => assembly.components.find((item) => item.id === id)?.name ?? id;
  const sources = [];
  for (const id of components) {
    if (id === 'root') return { problem: 'The root component cannot be patterned as a component: pattern its bodies, or put them in a component.' };
    const component = assembly.components.find((item) => item.id === id);
    if (!component) return { problem: `Component ${id} no longer exists.` };
    if (assembly.components.some((item) => item.parent === id)) return { problem: `${component.name} contains other components: a pattern of a component with sub-components is not supported yet. Pattern its bodies for independent copies.` };
    const bodies = rows.get(id)?.directBodies ?? [];
    if (!bodies.length) return { problem: `${component.name} has no bodies at this point of the timeline: there is nothing to pattern.` };
    const mesh = bodies.find((body) => kinds.get(body) === 'mesh');
    if (mesh) return { problem: `${component.name} holds a mesh body (${mesh}): only exact bodies can be placed again. Convert it to a solid first, or pattern the bodies.` };
    if (patternId && bodies.some((body) => body.startsWith(`${patternId}:`))) return { problem: `${component.name} was made by this pattern: it cannot be one of its objects.` };
    sources.push({ component: id, name: nameOf(id), parent: component.parent ?? 'root', bodies: [...bodies] });
  }
  return { sources, bodies: sources.flatMap((source) => source.bodies) };
}

function copyKeys(feature) {
  const suppressed = new Set(feature.suppressed ?? []);
  return patternKeys(feature).slice(1).filter((key) => !suppressed.has(key));
}

// The components a Components pattern step makes: one per picked component per instance (not the seed, not a suppressed one),
// [{ id, key, source, bodies }] in layout order. `owners`: body id -> the picked component owning it (from componentPatternSources, or
// the metadata when the step was made).
export function plannedComponents(feature, owners) {
  const keys = copyKeys(feature);
  if (feature.bodies.length * keys.length > MAX_INSTANCE_BODIES) throw new Error(`A Components pattern places at most ${MAX_INSTANCE_BODIES} bodies.`);
  const sources = feature.objects.map((component) => ({ component, bodies: feature.bodies.filter((body) => owners.get(body) === component) })).filter((item) => item.bodies.length);
  return keys.flatMap((key) => sources.map(({ component, bodies }) => ({
    id: componentPatternComponentId(feature.id, key, component), key, source: component,
    bodies: bodies.map((body) => `${feature.id}:${key}:${body}`),
  })));
}

// The component tree after a Components pattern step is made or edited (one Undo step with it): each planned component (above) owns
// its instance bodies. A component the step made before and still makes keeps its name, colour, visibility, grounding and parent;
// one it no longer makes (a lower quantity, a suppressed instance) is removed with its ownership, unless it now holds other bodies or
// components of the user's (then only the pattern's bodies leave it). `previous`: the step as it was (null for a new step).
// `assembly` is validated (components.js) by the caller's withAssembly.
export function componentPatternAssembly({ assembly, feature, previous = null, owners }) {
  const next = structuredClone(assembly);
  const planned = feature ? plannedComponents(feature, owners) : [];
  const plannedIds = new Set(planned.map((item) => item.id));
  const plannedBodies = new Set(planned.flatMap((item) => item.bodies));
  // Use the old recipe, even when a source body has since moved to a different component.
  // A common id prefix alone is insufficient evidence that a row belongs to this step.
  const oldBodies = new Set(), stale = new Set();
  if (previous) {
    for (const key of copyKeys(previous)) {
      for (const body of previous.bodies) oldBodies.add(`${previous.id}:${key}:${body}`);
      for (const source of previous.objects) {
        const id = componentPatternComponentId(previous.id, key, source);
        if (!plannedIds.has(id)) stale.add(id);
      }
    }
  }
  next.owners = next.owners.filter(({ body }) => !oldBodies.has(body) && !plannedBodies.has(body));
  const used = new Set([...next.owners.map((owner) => owner.component), ...next.components.map((item) => item.parent)]);
  next.components = next.components.filter(({ id }) => !stale.has(id) || used.has(id));
  const names = next.components.map((component) => component.name);
  for (const item of planned) {
    if (!next.components.some((component) => component.id === item.id)) {
      const source = next.components.find((component) => component.id === item.source);
      const parent = source?.parent && next.components.some((component) => component.id === source.parent) ? source.parent : 'root';
      const name = instanceName(names, source?.name ?? 'Component');
      names.push(name);
      next.components.push({ id: item.id, name, parent, hidden: false, color: null });
    }
    next.owners.push(...item.bodies.map((body) => ({ body, component: item.id })));
  }
  return next;
}

// Reconcile on commit, after expressions resolve. This includes parameter edits, deletion of
// dependents and switching object type. Undo, Redo and marker moves use the saved tree as-is.
export function reconcileComponentPatterns(metadata, before, after) {
  if (!usesComponentPatterns(before) && !usesComponentPatterns(after)) return metadata;
  const prior = new Map(before.filter(isComponentPattern).map((step) => [step.id, step]));
  const patterns = after.filter(isComponentPattern);
  const current = new Set(patterns.map((step) => step.id));
  let assembly;
  function update(feature, previous) {
    if (previous) validatePattern(previous);
    if (feature) validatePattern(feature);
    if (previous && feature && jsonEqual(previous.objects, feature.objects) &&
        jsonEqual(previous.bodies, feature.bodies) && jsonEqual(copyKeys(previous), copyKeys(feature))) return;
    assembly ??= assemblyOf(metadata);
    const owners = new Map(assembly.owners.map(({ body, component }) => [body, component]));
    if (feature) {
      const oldKeys = previous ? copyKeys(previous) : [];
      for (const body of feature.bodies) {
        if (feature.objects.includes(owners.get(body))) continue;
        // A stored body can have moved after the pattern was created. Recover its source
        // from a surviving placement when several components were patterned together.
        const source = feature.objects.find((id) => oldKeys.some((key) =>
          owners.get(`${previous.id}:${key}:${body}`) === componentPatternComponentId(previous.id, key, id)));
        owners.set(body, source ?? (feature.objects.length === 1 ? feature.objects[0] : null));
        if (!owners.get(body)) throw new Error('Select the components to pattern again to update their bodies.');
      }
    }
    assembly = componentPatternAssembly({ assembly, feature, previous, owners });
  }
  for (const step of [...prior.values()].reverse()) {
    if (!current.has(step.id)) update(null, step);
  }
  for (const step of patterns) {
    const previous = prior.get(step.id);
    if (previous === step) continue;
    update(step, previous);
  }
  return assembly ? withAssembly(metadata, assembly) : metadata;
}

// The panel's summary of what a Components pattern makes: "Makes 4 instances of Bracket that follow its edits".
export function componentPatternSummary(feature, names) {
  const count = copyKeys(feature).length;
  const list = feature.objects.map((id) => names(id));
  const which = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  return `Makes ${count === 1 ? '1 instance' : `${count} instances`} of ${which} that follow${count === 1 ? 's' : ''} every edit of the definition`;
}
