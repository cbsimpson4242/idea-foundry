// "This model" in the command palette (Ctrl+K): the pure index and ranking of what the open model contains (timeline steps,
// bodies, components), what revealing one shows, and whether it can be edited. No DOM: model-reveal-ui.js does the showing and
// command-palette.js draws the rows. Searching and revealing are view-only: nothing here touches the marker, visibility,
// history or the camera.
//
// A step is found by its custom name, its default name ("Box 2"), its feature type, its description, its step number ("12",
// "#12", "step 12") and its status words (failed / error, suppressed, future / after the marker / rolled back). A body by its
// Browser name ("Body3"), its own name (imported bodies) and its component; a component by its name.
import { matchScore } from './command-palette.js';

export const MODEL_RESULT_LIMIT = 12;

// Status words a query can use, per step status.
const STATUS_WORDS = {
  error: ['failed', 'error', 'broken'],
  suppressed: ['suppressed'],
  future: ['future', 'after', 'marker', 'rolled', 'back'],
  active: [],
};
export const STATUS_TEXT = { error: 'Failed', suppressed: 'Suppressed', future: 'After the marker', active: '' };

// "Box 2" -> "Box"; "Convert Mesh to Solid" stays whole.
export const typeLabelOf = (defaultName) => String(defaultName ?? '').replace(/\s+\d+$/, '').trim();

const stepStatus = (step) => (step.status === 'error' ? 'error' : step.suppressed ? 'suppressed' : step.status === 'future' ? 'future' : 'active');

// One entry per timeline step, body and component. `steps` is timelineModel(state).steps; `bodies` are
// { id, label ('Body3'), name?, hidden, component: { id, name }, step: index of the step that made it (-1: none) };
// `components` are { id, name, hidden, bodies: count }. `stepBodies(step)` lists the body ids on screen that
// the step made or edited (empty while it is not in the model on screen).
export function modelEntries({ steps = [], bodies = [], components = [], stepBodies = () => [] } = {}) {
  const entries = [];
  for (const step of steps) {
    const status = stepStatus(step);
    const label = step.name || step.defaultName;
    entries.push({
      key: `step:${step.id}`, kind: 'step', id: step.id, index: step.index, number: step.index + 1, feature: step.feature,
      label, customName: step.name, defaultName: step.defaultName, typeLabel: typeLabelOf(step.defaultName), type: step.feature?.type ?? '',
      description: step.description ?? '', status, statusText: STATUS_TEXT[status],
      bodies: status === 'active' ? [...stepBodies(step)] : [],
    });
  }
  for (const body of bodies) {
    entries.push({
      key: `body:${body.id}`, kind: 'body', id: body.id, label: body.label, name: body.name ?? '', hidden: Boolean(body.hidden),
      component: body.component ?? null, step: Number.isInteger(body.step) ? body.step : -1, status: body.hidden ? 'hidden' : 'active',
      statusText: body.hidden ? 'Hidden' : '', bodies: [body.id],
    });
  }
  for (const component of components) {
    entries.push({
      key: `component:${component.id}`, kind: 'component', id: component.id, label: component.name, hidden: Boolean(component.hidden),
      count: component.bodies ?? 0, status: component.hidden ? 'hidden' : 'active', statusText: component.hidden ? 'Hidden' : '',
    });
  }
  markDuplicates(entries);
  return entries;
}

// Two entries of one kind with the same label (two steps both named "Bracket") are told apart by their detail line, which always
// carries the step number or the component; `duplicate` says how many share the label so the row can say so.
function markDuplicates(entries) {
  const counts = new Map();
  const keyOf = (entry) => `${entry.kind}:${entry.label.toLowerCase()}`;
  for (const entry of entries) counts.set(keyOf(entry), (counts.get(keyOf(entry)) ?? 0) + 1);
  for (const entry of entries) entry.duplicate = counts.get(keyOf(entry)) > 1 ? counts.get(keyOf(entry)) : 0;
}

const KIND_TEXT = { step: 'Step', body: 'Body', component: 'Component' };

// The row's second line: what it is, where it is and its status ("Step 12 · Extrude · Failed").
export function entryDetail(entry) {
  if (entry.kind === 'step') {
    const parts = [`Step ${entry.number}`, entry.typeLabel];
    if (entry.customName && entry.customName !== entry.defaultName) parts.push(entry.defaultName);
    if (entry.statusText) parts.push(entry.statusText);
    return parts.join(' · ');
  }
  if (entry.kind === 'body') return ['Body', entry.name && entry.name !== entry.label ? entry.name : '', entry.component ? `in ${entry.component.name}` : '', entry.statusText].filter(Boolean).join(' · ');
  return ['Component', `${entry.count} ${entry.count === 1 ? 'body' : 'bodies'}`, entry.statusText].filter(Boolean).join(' · ');
}

const NUMBER = /^#?(\d+)$/;

// How well one typed word matches an entry; -1 means not at all. The name counts most.
function tokenScore(entry, token) {
  const number = NUMBER.exec(token);
  if (entry.kind === 'step') {
    if (number) return Number(number[1]) === entry.number ? 140 : -1;
    if (token === 'step' || token === 'steps') return 20;
    if (STATUS_WORDS[entry.status].some((word) => word.startsWith(token)) && token.length >= 3) return 70;
    const scaled = (score, factor) => (score >= 0 ? score * factor : -1);
    const name = matchScore(entry.label, token);
    const fallback = entry.customName ? scaled(matchScore(entry.defaultName, token), 0.8) : -1;
    const type = scaled(Math.max(matchScore(entry.typeLabel, token), matchScore(entry.type, token)), 0.6);
    const description = entry.description.toLowerCase().includes(token) ? 15 : -1;
    return Math.max(name, fallback, type, description);
  }
  if (number) return -1;
  if (entry.kind === 'body') {
    if (token === 'body' || token === 'bodies') return 20;
    if (entry.hidden && 'hidden'.startsWith(token) && token.length >= 3) return 60;
    const named = entry.name ? matchScore(entry.name, token) : -1;
    const owner = entry.component ? matchScore(entry.component.name, token) : -1;
    return Math.max(matchScore(entry.label, token), named >= 0 ? named * 0.95 : -1, owner >= 0 ? owner * 0.5 : -1);
  }
  if (token === 'component' || token === 'components') return 20;
  if (entry.hidden && 'hidden'.startsWith(token) && token.length >= 3) return 60;
  return matchScore(entry.label, token);
}

export function entryScore(entry, query) {
  const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return -1;
  let total = 0;
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at];
    // "step 12" / "#12": "step" adds nothing on its own when a number follows.
    if ((token === 'step' || token === 'steps') && NUMBER.test(tokens[at + 1] ?? '')) continue;
    const score = tokenScore(entry, token);
    if (score < 0) return -1;
    total += score;
  }
  return total;
}

const KIND_ORDER = { step: 0, body: 1, component: 2 };

// The best matches first; among equals, steps before bodies before components, then timeline / Browser order. Nothing typed
// finds nothing: the palette's empty view stays the recent and ribbon commands.
export function searchModel(entries, query, limit = MODEL_RESULT_LIMIT) {
  if (!String(query ?? '').trim()) return [];
  return entries
    .map((entry, order) => ({ entry, order, score: entryScore(entry, query) }))
    .filter((row) => row.score >= 0)
    .sort((a, b) => b.score - a.score || KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind] || a.order - b.order)
    .slice(0, limit)
    .map((row) => row.entry);
}

// What revealing an entry shows, and why anything is missing. `tile`: the step tile to scroll to and mark; `row`: the Browser row;
// `highlight`: body ids to tint on the canvas (empty when there is nothing on screen to tint). `note` explains what cannot be shown.
export function revealPlan(entry) {
  if (!entry) return null;
  const name = entry.label;
  if (entry.kind === 'step') {
    const plan = { tile: entry.id, row: null, highlight: entry.bodies, note: '' };
    if (entry.status === 'future') plan.note = `${name} is after the marker, so it has no geometry on screen. The marker was not moved.`;
    else if (entry.status === 'suppressed') plan.note = `${name} is suppressed, so it has no geometry on screen to highlight.`;
    else if (entry.status === 'error') plan.note = `${name} failed to rebuild, so it has no geometry to highlight. Edit it to repair it.`;
    else if (!entry.bodies.length) plan.note = `${name} has no body on screen to highlight; its timeline step is shown.`;
    return plan;
  }
  if (entry.kind === 'body') {
    if (entry.hidden) return { tile: null, row: { kind: 'body', id: entry.id }, highlight: [], note: `${name} is hidden, so it is not highlighted. Revealing never changes what is shown.` };
    return { tile: null, row: { kind: 'body', id: entry.id }, highlight: [entry.id], note: '' };
  }
  if (entry.hidden) return { tile: null, row: { kind: 'component', id: entry.id }, highlight: [], note: `${name} is hidden, so it is not highlighted. Revealing never changes what is shown.` };
  return { tile: null, row: { kind: 'component', id: entry.id }, highlight: null, component: entry.id, note: entry.count ? '' : `${name} has no bodies to highlight.` };
}

// Whether "Edit" is offered for an entry, and why not. A step opens itself; a body opens the step that made it; a component has
// no step of its own. `locked`: a command or rebuild is running. `stepAt(index)` resolves a body's step index to its entry.
export function editAvailability(entry, { locked = false, stepAt = () => null } = {}) {
  if (!entry) return { available: false, reason: '' };
  if (entry.kind === 'component') return { available: false, reason: 'A component has no timeline step to edit.' };
  const step = entry.kind === 'step' ? entry : stepAt(entry.step);
  if (!step) return { available: false, reason: 'No timeline step made this body.' };
  if (locked) return { available: false, reason: 'Finish the running command first.' };
  if (step.status === 'suppressed') return { available: false, reason: `Unsuppress ${step.label} to edit it.` };
  return { available: true, reason: '', step };
}

export const kindText = (entry) => KIND_TEXT[entry?.kind] ?? '';
