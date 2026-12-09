// Pure rules for the local component library UI: what may be captured, how results are filtered, and how a library revision is
// placed in the document. No DOM, storage or kernel. Geometry and descriptors come from the exact worker (library-geometry.js).
import { applyAssemblyAction, componentForBody } from './components.js';
import { assemblyOf, componentRows, ROOT, withAssembly } from './component-model.js';
import { eulerFromMatrix, rotationMatrix, transformVector } from './move-math.js';

export const STATUS_LABEL = Object.freeze({ duplicate: 'Duplicate', highlySimilar: 'Highly similar', similar: 'Similar' });
export const STATUS_ORDER = Object.freeze(['duplicate', 'highlySimilar', 'similar']);
export const LOCAL_SEARCH_NOTE = 'Local search of this browser’s component library: geometric descriptors rank candidates and an exact rigid-motion check verifies duplicates. It is not a cloud service.';
const solidBody = (body) => !body.kind || body.kind === 'solid';
export const isCaptureBody = (body) => solidBody(body) && !body.fastener && !body.inspectOnly;

// A component can be captured when it is a leaf (no child components) whose bodies are all plain solids. The root counts as a leaf
// only while the document has no other component; a mesh, surface or hardware body disqualifies a component.
export function captureTarget(metadata, meshBodies, { component = null, bodies = [] } = {}) {
  const assembly = assemblyOf(metadata);
  const ids = meshBodies.map((body) => body.id);
  const rows = componentRows(assembly, ids);
  let id = component;
  if (!id && bodies.length) {
    const owners = new Set(bodies.map((body) => componentForBody(assembly, body).id));
    if (owners.size !== 1) return { ok: false, reason: 'Select bodies of one component, or select a component in the Browser.' };
    [id] = owners;
  }
  if (!id) return { ok: false, reason: 'Select a component in the Browser, or select its bodies.' };
  const row = rows.find((item) => item.id === id);
  if (!row) return { ok: false, reason: 'That component no longer exists.' };
  if (assembly.components.some((item) => item.parent === id)) return { ok: false, reason: `${row.name} contains other components. Choose a leaf component.` };
  const bad = row.bodies.map((body) => meshBodies.find((item) => item.id === body)).find((body) => !isCaptureBody(body));
  if (bad) return { ok: false, reason: `${row.name} contains a ${bad.fastener ? 'fastener' : bad.kind === 'mesh' ? 'mesh' : bad.kind === 'surface' ? 'surface' : 'non-solid'} body; only solid parts can be stored.` };
  if (!row.bodies.length) return { ok: false, reason: `${row.name} has no solid bodies.` };
  return { ok: true, component: id, name: row.name, bodies: row.bodies };
}
// Leaf components that can be searched with or captured, for pickers.
export function eligibleComponents(metadata, meshBodies) {
  const assembly = assemblyOf(metadata);
  return assembly.components.map((component) => ({ id: component.id, name: component.name, ...captureTarget(metadata, meshBodies, { component: component.id }) })).filter((item) => item.ok).map(({ id, name, bodies }) => ({ id, name, bodies }));
}

export function filterResults(results, { name = '', project = '', type = '', statuses = STATUS_ORDER } = {}) {
  const needle = name.trim().toLowerCase();
  return results.filter((result) => (!needle || result.name.toLowerCase().includes(needle)) && (!project || result.project === project) && (!type || result.type === type) && statuses.includes(result.status));
}
export const projectsOf = (results) => [...new Set(results.map((result) => result.project))].sort((a, b) => a.localeCompare(b));
export const percent = (score) => `${(score * 100).toFixed(1)}%`;
export function verificationText(verification) {
  if (!verification) return '';
  if (verification.duplicate) return `Exact rigid duplicate: verified after ${verification.testedFrames} candidate ${verification.testedFrames === 1 ? 'orientation' : 'orientations'} (symmetric difference ${Number(verification.symmetricDifferenceVolume).toExponential(2)} mm³).`;
  return `Not verified as a duplicate: ${verification.reason ?? 'no matching rigid alignment'}${verification.testedFrames ? ` (${verification.testedFrames} orientations tested)` : ''}.`;
}
export function descriptorSummary(descriptor) {
  if (!descriptor) return '';
  return `${descriptor.bodyCount} ${descriptor.bodyCount === 1 ? 'body' : 'bodies'} · ${descriptor.faces} faces · ${Number(descriptor.volume).toLocaleString('en-US', { maximumFractionDigits: 3 })} mm³`;
}

// ---- Placement -----------------------------------------------------------------------------------------
const rotationOf = (move) => rotationMatrix(move.r);
// A verified rigid duplicate: library point p lands at R (p - from) + to. As an import `transform` about the origin that is
// rotation R then translation to - R·from.
export function moveFromRigid({ rotation, from, to }) {
  const r = eulerFromMatrix(rotation);
  const turned = transformVector(rotationMatrix(r), from);
  return { t: to.map((value, axis) => Math.round((value - turned[axis]) * 1e9) / 1e9), r, pivot: [0, 0, 0] };
}
// A similar (not verified) part: its centre goes to the query centre, with the orientation it was stored with.
export const moveToCenter = (center) => ({ t: center.map((value) => Math.round(value * 1e9) / 1e9), r: [0, 0, 0], pivot: [0, 0, 0] });
export const isIdentity = (move) => move.t.every((value) => value === 0) && move.r.every((value) => value === 0);
export function placementMove(texts) {
  const numbers = [...texts.t, ...texts.r].map((text) => (String(text).trim() === '' ? NaN : Number(text)));
  if (numbers.some((value) => !Number.isFinite(value))) throw new Error('Enter the placement position and rotation as numbers.');
  return { t: numbers.slice(0, 3), r: numbers.slice(3), pivot: [0, 0, 0] };
}

// ---- Import features -------------------------------------------------------------------------------------
// `entry.link` (a linked part's { kind: 'project', ... }, part-model.js) replaces the library's { id, version }.
const linkOf = (entry) => (entry.link ? { ...entry.link } : { id: entry.id, version: entry.version });
export const referenceFeature = (entry, move = null) => ({
  type: 'import', name: entry.name, geometry: [...entry.geometry], link: linkOf(entry),
  ...(move && !isIdentity(move) ? { transform: move } : {}),
});
// The rigid placement chain every body of a linked component shares, or an error when they differ (then no revision is guessed).
// `kind`: 'library' (a local library link, which has no kind) or 'project' (a linked part from the project store).
export function commonChain(bodies, { kind = 'library' } = {}) {
  const source = kind === 'project' ? 'the linked part' : 'the local library';
  const ofKind = (link) => Boolean(link) && (kind === 'project' ? link.kind === 'project' : !link.kind);
  if (!bodies.length || bodies.some((body) => !ofKind(body.link))) throw new Error(kind === 'project' ? 'Its bodies were changed after it was inserted (a body no longer comes from the part), so it cannot be updated.' : `Every body of the component must come from ${source} to update it.`);
  const [first] = bodies;
  const text = JSON.stringify(first.link.transforms ?? []);
  if (bodies.some((body) => body.link.id !== first.link.id || JSON.stringify(body.link.transforms ?? []) !== text)) throw new Error(`The component’s bodies come from different ${kind === 'project' ? 'parts' : 'library entries'} or were placed differently, so there is no single placement to preserve.`);
  return { id: first.link.id, version: first.link.version, transforms: structuredClone(first.link.transforms ?? []) };
}
export const updateFeature = (entry, chain, targets, name) => ({
  type: 'import', name, geometry: [...entry.geometry], link: linkOf(entry), targets: [...targets], ...(chain.transforms.length ? { transforms: structuredClone(chain.transforms) } : {}),
});
export const replaceFeature = (entry, move, targets, name) => ({
  type: 'import', name, geometry: [...entry.geometry], link: linkOf(entry), targets: [...targets], ...(move && !isIdentity(move) ? { transform: move } : {}),
});

// ---- Ownership after an import that replaces bodies ----------------------------------------------------------
// The component keeps its id and name. Bodies the import created beyond the replaced ones join it; replaced bodies that no longer
// exist lose their ownership row (Undo restores them with the whole previous metadata).
export function ownershipAfterReplace(metadata, component, { targets, created, acceptedIds }) {
  const assembly = assemblyOf(metadata);
  const survivors = new Set(created);
  const stale = new Set(targets.filter((id) => !survivors.has(id)));
  const extra = created.filter((id) => !targets.includes(id));
  let next = { ...assembly, owners: assembly.owners.filter((owner) => !stale.has(owner.body)) };
  if (extra.length) next = applyAssemblyAction(next, { type: 'assign', component, bodies: extra }, { bodyIds: [...acceptedIds.filter((id) => !stale.has(id)), ...extra] });
  return withAssembly(metadata, next);
}
export { ROOT };
