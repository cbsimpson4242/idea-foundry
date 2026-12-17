// Search ▸ This model: the command palette's second result group (command-palette.js `model`). It lists the steps, bodies and
// components of the open model that match what is typed (model-search.js ranks them) and shows one when it is chosen:
//
//   Enter          reveal: the timeline tile is scrolled to, marked and focused (a step), the Browser row is scrolled to and
//                  marked (a body or component), and the geometry on screen is tinted as when its row is pointed at
//   Alt+Enter      edit: the step (or the step that made the body) opens for editing as its timeline tile's Edit Feature does
//
// Revealing is view only. It never moves the timeline marker, never shows or hides anything, never adds to history and never
// moves the camera; what it cannot show (a step after the marker, suppressed or failed; a hidden body; a collapsed folder; the
// Browser hidden; a running command that owns the canvas) is said in the reveal note (#model-reveal-note) instead.
import { editor, timelineUI } from './app-state.js';
import { hoverEntity, pickingAllowed, preselectOther } from './canvas-selection.js';
import { creatingStep } from './command-starters.js';
import { assemblyOf, componentRows, featureBodyIds, hiddenBodySet, ownerOf } from './component-model.js';
import { editAvailability, entryDetail, kindText, modelEntries, revealPlan, searchModel } from './model-search.js';
import { timelineIcon } from './timeline-icons.js';
import { timelineModel } from './timeline-view.js';

const REVEAL_MS = 2600;
const NOTE_MS = 6000;
const ROOT = 'root';

// The entries of a state: steps from the timeline model, bodies in Browser order (named as the Browser names them), components
// below the root.
export function entriesOf(state) {
  const model = timelineModel(state);
  const assembly = assemblyOf(state.metadata);
  const bodyIds = (state.mesh?.bodies ?? []).map(({ id }) => id);
  const hidden = hiddenBodySet(assembly, bodyIds);
  const shown = bodyIds.filter((id) => !hidden.has(id));
  const bodies = (state.mesh?.bodies ?? []).map((body, index) => {
    const owner = ownerOf(assembly, body.id);
    return {
      id: body.id, label: `Body${index + 1}`, name: typeof body.name === 'string' ? body.name : '', hidden: hidden.has(body.id),
      component: owner && owner.id !== ROOT ? { id: owner.id, name: owner.name } : null, step: creatingStep(state, body.id),
    };
  });
  const components = componentRows(assembly, bodyIds).filter((row) => row.id !== ROOT)
    .map((row) => ({ id: row.id, name: row.name, hidden: Boolean(row.effectiveHidden), bodies: row.bodies.length }));
  return modelEntries({ steps: model.steps, bodies, components, stepBodies: (step) => featureBodyIds(step.feature, shown) });
}

export function createModelReveal({ doc = document, note, browser }) {
  // Searching must not keep a closed document or its display buffers alive.
  const byState = new WeakMap();
  let ours = null;
  let marked = [];
  let revealTimer = 0;
  let noteTimer = 0;

  const fresh = () => {
    const state = editor.state;
    if (!byState.has(state)) byState.set(state, entriesOf(state));
    return byState.get(state);
  };
  const stepAt = (index) => fresh().find((entry) => entry.kind === 'step' && entry.index === index) ?? null;
  const locked = () => !timelineUI || timelineUI.locked;

  function say(text) {
    clearTimeout(noteTimer);
    note.textContent = text;
    note.hidden = !text;
    if (text) noteTimer = setTimeout(() => { note.hidden = true; note.textContent = ''; }, NOTE_MS);
  }
  function unmark() {
    clearTimeout(revealTimer);
    for (const node of marked) delete node.dataset.revealed;
    marked = [];
    // The tint goes only if it is still the reveal's: the pointer may have moved on to something else since.
    if (ours && preselectOther === ours) hoverEntity(null);
    ours = null;
  }
  // The Browser scrolls itself (style.css #browser), never the page: only its scrollTop changes.
  function scrollRow(row) {
    const box = row.getBoundingClientRect(), view = browser.getBoundingClientRect();
    const header = browser.querySelector('.panel-header')?.offsetHeight ?? 0;
    if (box.top < view.top + header) browser.scrollTop -= view.top + header - box.top + 4;
    else if (box.bottom > view.bottom) browser.scrollTop += box.bottom - view.bottom + 4;
  }
  const browserShown = () => !browser.hidden && browser.getClientRects().length > 0;
  const rowOf = ({ kind, id }) => doc.querySelector(kind === 'body' ? `.body-row[data-body="${CSS.escape(id)}"]` : `.component-row[data-component="${CSS.escape(id)}"]`);

  function reveal(entry) {
    unmark();
    const plan = revealPlan(entry);
    if (!plan) return;
    const notes = plan.note ? [plan.note] : [];
    if (plan.tile && !timelineUI?.reveal(plan.tile, { duration: REVEAL_MS })) notes.push('Its timeline step is not shown.');
    if (plan.row) {
      const row = rowOf(plan.row);
      if (!browserShown()) notes.push('The Browser is hidden: show it to see the row.');
      else if (!row || row.hidden || !row.getClientRects().length) notes.push('Its Browser folder is collapsed.');
      else { row.dataset.revealed = 'true'; marked.push(row); scrollRow(row); }
    }
    const tint = plan.component ? { kind: 'component', key: plan.component } : plan.highlight?.length ? { kind: 'bodies', key: plan.highlight.join(','), keys: [...plan.highlight] } : null;
    if (tint && (!plan.component || entry.count)) {
      tint.source = 'search';
      if (pickingAllowed(editor.state)) { hoverEntity(tint); ours = preselectOther === tint ? tint : null; }
      else notes.push('Finish the running command to see it highlighted.');
    }
    say([entry.kind === 'body' ? `Revealed ${entry.label}` : `Revealed ${kindText(entry).toLowerCase()} ${entry.label}`, ...notes].join(' — '));
    revealTimer = setTimeout(unmark, REVEAL_MS);
  }

  async function edit(entry) {
    unmark();
    const state = editAvailability(entry, { locked: locked(), stepAt });
    if (!state.available) { say(state.reason); return false; }
    say('');
    const done = await timelineUI.edit(state.step.id);
    if (!done) say(`${state.step.label} cannot be opened for editing now.`);
    return done;
  }

  return {
    search: (query) => searchModel(fresh(), query),
    detail: (entry) => entryDetail(entry),
    editState: (entry) => editAvailability(entry, { locked: locked(), stepAt }),
    icon(entry) {
      if (entry.kind === 'step' && entry.feature) return timelineIcon(entry.feature);
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'icon');
      svg.setAttribute('aria-hidden', 'true');
      const use = doc.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', entry.kind === 'body' ? '#i-box' : '#i-new-component');
      svg.append(use);
      return svg;
    },
    reveal,
    edit: (entry) => { void edit(entry); },
  };
}
