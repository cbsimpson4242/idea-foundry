// Instances (Fusion: occurrences), stage A1 of docs/INSTANCES.md: one component placed again, where every placement follows the
// definition's later edits. The recipe and the rules of the steps that make and change instances, and what a command may do with an
// instance body. Pure: no DOM, no kernel (the engine side is instance-kernel.js).
//
// Steps:
//   { id, type: 'instance', of, bodies, transform }  places the bodies `bodies` (the definition: the bodies of component `of` when it
//       was placed) again, moved by `transform` ({ t, r, pivot }, move-math.js) from where they are at this step. Each definition body
//       gives one instance body, `<step>:<definition body>` (instanceBodyId). `of` is the definition's component, for the Browser.
//   { id, type: 'make-independent', bodies }  the named instance bodies stop following their definition from here on: each becomes
//       an ordinary body, exactly what Move with Create Copy makes (its id and face names kept).
//   { id, type: 'instance-definition', bodies }  each named instance body becomes the definition its definition body was: it stops
//       being an instance, and every other instance of that body follows it instead (where they are does not change). The former
//       definition is then an ordinary body (it may be deleted).
// The component metadata of an instance (`Bracket:2`, its own colour, visibility, grounding) is an ordinary component that owns the
// instance bodies (components.js); nothing in the metadata says it is an instance: the evaluated model does (mesh.instances).
import { validateMove } from './move-math.js';

export const INSTANCE_TYPES = ['instance', 'make-independent', 'instance-definition'];
export const isInstanceFeature = (feature) => INSTANCE_TYPES.includes(feature?.type);
// The project version that first stores instance steps (project.js).
export const INSTANCE_VERSION = 25;
export const usesInstances = (features) => (features ?? []).some(isInstanceFeature);
export const MAX_INSTANCE_BODIES = 1000;

const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 160;
export const instanceBodyId = (step, body) => `${typeof step === 'string' ? step : step.id}:${body}`;

export function validateInstanceFeature(feature) {
  if (!feature || typeof feature !== 'object' || !isInstanceFeature(feature)) throw new Error('Unknown instance step.');
  const what = feature.type === 'instance' ? 'An instance' : feature.type === 'make-independent' ? 'Make Independent' : 'Make Definition';
  if (!Array.isArray(feature.bodies) || !feature.bodies.length || feature.bodies.length > MAX_INSTANCE_BODIES || !feature.bodies.every(isId) || new Set(feature.bodies).size !== feature.bodies.length) {
    throw new Error(`${what} needs a list of different bodies (at most ${MAX_INSTANCE_BODIES}).`);
  }
  if (feature.type !== 'instance') return;
  if (!isId(feature.of)) throw new Error('An instance needs the component it places.');
  try { validateMove(feature.transform); } catch { throw new Error('An instance needs a placement: finite X/Y/Z distances, X/Y/Z angles and a pivot.'); }
}

// Timeline names: "Instance 2", "Make Independent 1", "Make Definition 1".
export function instanceFeatureName(features, index) {
  const { type } = features[index];
  const label = { instance: 'Instance', 'make-independent': 'Make Independent', 'instance-definition': 'Make Definition' }[type];
  return `${label} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
}

// The timeline's one-line description of an instance step.
export function describeInstanceFeature(feature) {
  const count = feature.bodies.length === 1 ? '1 body' : `${feature.bodies.length} bodies`;
  if (feature.type === 'make-independent') return `Make Independent · ${count}`;
  if (feature.type === 'instance-definition') return `Make Definition · ${count}`;
  const { t, r } = feature.transform;
  const moved = t.some(Boolean) || r.some(Boolean) ? ` · moved ${t.map((v) => Math.round(v * 1000) / 1000).join(', ')} mm${r.some(Boolean) ? `, turned ${r.map((v) => Math.round(v * 1000) / 1000).join(', ')}°` : ''}` : '';
  return `Instance · ${count} placed again${moved}`;
}

// ---- What the evaluated model says (kernel: mesh.instances) -----------------------------------------------------------------------
// `report`: mesh.instances, [{ body, of, step, place }] (place: the instance relative to its definition body, a move). Absent: none.
export function instanceIndex(report) {
  const byBody = new Map((report ?? []).map((item) => [item.body, item]));
  const byDefinition = new Map();
  for (const item of report ?? []) (byDefinition.get(item.of) ?? byDefinition.set(item.of, []).get(item.of)).push(item);
  return {
    isInstance: (body) => byBody.has(body),
    of: (body) => byBody.get(body)?.of ?? null,
    entry: (body) => byBody.get(body) ?? null,
    isDefinition: (body) => byDefinition.has(body),
    instancesOf: (body) => byDefinition.get(body) ?? [],
    get size() { return byBody.size; },
  };
}

// ---- Components ----------------------------------------------------------------------------------------------------------------------
// `assembly` (components.js), `owned(component)`: the bodies the component owns itself; `children(component)`: its child components.
// The name of a new instance of a component named `name`: "Bracket:2", "Bracket:3", … the first free one ("Bracket:2" placed again is
// "Bracket:3", as in Fusion).
export function instanceName(names, name) {
  const base = String(name).replace(/:\d+$/, '').trim() || 'Component';
  const taken = new Set(names);
  let n = 2;
  while (taken.has(`${base}:${n}`)) n++;
  return `${base}:${n}`;
}

// How a component is placed again (Copy then Paste): the instance step's `of` and `bodies` and the placement it starts from, or
// { problem } when the component cannot be.
// `component`: { id, name }; `bodies`: the bodies it owns (only itself: sub-components are refused); `children`: how many child
// components it has; `kinds`: body id -> kind ('mesh', 'surface', 'solid' or undefined); `index`: instanceIndex of the model.
export function pastePlan({ component, bodies, children = 0, kinds = new Map(), index = instanceIndex(null) }) {
  if (!component || component.id === 'root') return { problem: 'Copy a component (not the root) to paste an instance of it.' };
  if (children) return { problem: `${component.name} contains other components: an instance of a component with sub-components is not supported yet. Use Paste New for an independent copy.` };
  if (!bodies.length) return { problem: `${component.name} has no bodies at this point of the timeline: there is nothing to place again.` };
  const meshes = bodies.filter((body) => kinds.get(body) === 'mesh');
  if (meshes.length) return { problem: `${component.name} holds a mesh body (${meshes[0]}): only exact bodies can be placed again. Convert it to a solid first, or use Paste New.` };
  const instances = bodies.filter((body) => index.isInstance(body));
  if (instances.length && instances.length !== bodies.length) return { problem: `${component.name} mixes instance bodies and other bodies: an instance cannot be made of it.` };
  if (instances.length) {
    // An instance of an instance places the same definition again, from where the copied instance is.
    const definitions = instances.map((body) => index.of(body));
    const places = instances.map((body) => index.entry(body).place);
    if (!places.every((place) => JSON.stringify(place) === JSON.stringify(places[0]))) return { problem: `The bodies of ${component.name} are placed differently from each other: an instance cannot be made of it.` };
    return { definitionBodies: definitions, transform: structuredClone(places[0]), fromInstance: true };
  }
  return { definitionBodies: [...bodies], transform: { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, fromInstance: false };
}

// The instance step and the component that owns its bodies, for `plan` (pastePlan) of a component placed again.
export function instanceStep({ id, of, plan }) {
  return { id, type: 'instance', of, bodies: [...plan.definitionBodies], transform: structuredClone(plan.transform) };
}
export const instanceStepBodies = (feature) => feature.bodies.map((body) => instanceBodyId(feature, body));

// The instance bodies a component owns (all of them must be instances), or { problem }.
export function componentInstances({ component, bodies, index }) {
  if (!bodies.length) return { problem: `${component.name} has no bodies here.` };
  const outside = bodies.filter((body) => !index.isInstance(body));
  if (outside.length) return { problem: `${component.name} is not an instance${outside.length < bodies.length ? ' (some of its bodies are ordinary bodies)' : ''}.` };
  return { bodies: [...bodies] };
}

// ---- What a command may do with an instance (A1) ---------------------------------------------------------------------------------
// The kinds of steps that may name an instance body: moving it (Move, Align, joints, rigid groups, joint origins), referring to it
// (sketches, construction geometry, canvases and decals), removing it, and the instance steps themselves. Any other step that names
// one is refused by the engine (instance-kernel.js), and never reaches one through its Booleans.
export const INSTANCE_SAFE_TYPES = new Set(['move', 'joint', 'joint-origin', 'rigid-group', 'motion-link', 'sketch', 'plane', 'axis', 'point', 'canvas', 'decal', 'remove', ...INSTANCE_TYPES]);

// The message a command shows instead of working on instance bodies (`bodies`: the instance bodies it would change; `names(body)`:
// the component name to show). A1 edits a definition only through the definition's own bodies.
export function refusalText(command, bodies, names = (body) => body) {
  const list = [...new Set(bodies.map(names))];
  const which = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  return `${command} cannot change ${which}: ${list.length === 1 ? 'it is an instance' : 'they are instances'}. Edit the definition (every instance follows), or use Make Independent first (Browser, right-click the component).`;
}

// ---- The Browser -------------------------------------------------------------------------------------------------------------------
// What a component row says about instances: { kind: 'instance' | 'definition', text } or null. `bodies`: the bodies it owns itself;
// `ownerName(body)`: the name of the component that owns a body.
export function instanceMark({ bodies, index, ownerName }) {
  if (!bodies.length || !index.size) return null;
  if (bodies.every((body) => index.isInstance(body))) {
    const definitions = [...new Set(bodies.map((body) => ownerName(index.of(body))))];
    return { kind: 'instance', text: `Instance of ${definitions.join(', ')}: follows every edit of its definition` };
  }
  const placed = new Set(bodies.flatMap((body) => index.instancesOf(body).map((item) => ownerName(item.body))));
  if (!placed.size) return null;
  return { kind: 'definition', count: placed.size, text: `Definition of ${placed.size === 1 ? '1 instance' : `${placed.size} instances`} (${[...placed].join(', ')}): its edits reach every one` };
}
// The instance components a definition component's bodies are placed by, for Delete Component (decision 6). [{ component, bodies }]
// in the order of the model; `ownerOf(body)`: the component id owning a body.
export function instanceComponentsOf({ bodies, index, ownerOf }) {
  const found = new Map();
  for (const body of bodies) for (const item of index.instancesOf(body)) {
    const component = ownerOf(item.body);
    (found.get(component) ?? found.set(component, []).get(component)).push(item.body);
  }
  return [...found].map(([component, list]) => ({ component, bodies: list }));
}
