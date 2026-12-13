// Shared Analysis foundation (Inspect tools). Pure data and rules: no DOM, viewport or kernel.
//
// Two things live here and nothing else:
//   1. ANALYSIS_COMMANDS - the explicit registry of analysis commands this build really implements. A command that
//      is not implemented is simply not in the list: there is no "planned" entry, no disabled placeholder and no
//      menu item, shortcut or panel for it. Each command says whether its results are `transient` (shown while the
//      command is open, never saved) or `retained` (kept as an analysis item in the Browser > Analysis folder).
//   2. createAnalysisStore - state for retained analyses. It is separate from modeling features: it never enters
//      the editor history, never changes a body, and survives Undo/Redo by design. Items keep the references the
//      user originally picked and never overwrite them, so when an upstream change makes a reference stale and a
//      later Undo brings the geometry back, the analysis becomes current again without being re-created.
//
// Retained view analyses live separately from modeling history.

// `view` commands are real display toggles (Component Colors, Mesh Face Groups): they hold no result, are never retained as
// analysis items and never enter the editor history.
export const RETENTION = Object.freeze({ transient: 'transient', retained: 'retained', view: 'view' });

export const ANALYSIS_COMMANDS = Object.freeze([
  Object.freeze({
    id: 'measure', label: 'Measure', shortcut: 'i', menu: 'inspect', icon: 'i-measure',
    retention: RETENTION.transient,
    description: 'Lengths, radii, areas, angles and exact shortest distances of vertices, edges, faces, bodies and finished sketch geometry.',
  }),
  ...[
    ['section','Section Analysis','retained','Clip the displayed bodies with an exact cross-section, offset and two tilt angles.'],
    ['interference','Interference','transient','Compute exact overlapping volume and optional coincident face contacts between solid bodies.'],
    ['centerOfMass','Center of Mass','retained','Display the exact volume-weighted center for selected uniform-density solids.'],
    ['curvatureComb','Curvature Comb Analysis','retained','Display exact edge curvature teeth and envelopes.'],
    ['curvatureMap','Curvature Map Analysis','retained','Display sampled exact Gaussian or principal surface curvature.'],
    ['environmentMap','Environment Map Analysis','retained','Inspect continuity using reflected procedural studio environments.'],
    ['isocurve','Isocurve Analysis','retained','Display trimmed surface U and V curves with optional curvature combs.'],
    ['zebra','Zebra Analysis','retained','Inspect surface continuity using reflected black and white stripes.'],
    ['draft','Draft Analysis','retained','Inspect signed draft relative to a chosen pull direction.'],
    ['accessibility','Accessibility Analysis','retained','Inspect actual solid occlusion along one or both access directions.'],
    ['minimumRadius','Minimum Radius Analysis','retained','Inspect concave radii and identified sharp concave edges.'],
    ['designAdvice','Design Advice','transient','Review sampled wall thickness, undercut, draft and knife-gap checks against thresholds typed in its panel.'],
  ].map(([id,label,retention,description])=>Object.freeze({id,label,retention,description,menu:'inspect',icon:({section:'i-section',interference:'i-interference',centerOfMass:'i-center-of-mass',curvatureComb:'i-curvature-comb',curvatureMap:'i-curvature-map',environmentMap:'i-environment-map',isocurve:'i-isocurve',zebra:'i-zebra',draft:'i-draft',accessibility:'i-accessibility',minimumRadius:'i-minimum-radius',designAdvice:'i-design-advice'})[id]})),
  Object.freeze({ id: 'componentColors', label: 'Display Component Colors', shortcut: 'n', modifier: 'shift', menu: 'inspect', icon: 'i-component-colors', retention: RETENTION.view,
    description: 'Color every body by its owning component on the canvas, Browser and Timeline. A view setting; it is not saved in history.' }),
  Object.freeze({ id: 'meshFaceGroups', label: 'Display Mesh Face Groups', shortcut: 'f', modifier: 'shift', menu: 'inspect', icon: 'i-mesh-groups', retention: RETENTION.view,
    description: 'Color each generated face group of imported meshes. Group colors take precedence over component colors.' }),
  Object.freeze({ id: 'fastenerStack', label: 'Fastener Stack Analysis', menu: 'inspect', icon: 'i-fastener-stack', retention: RETENTION.retained,
    description: 'Check inserted bolts, nuts and washers: bearing contacts, thread engagement, protrusion and part interference.' }),
  Object.freeze({ id: 'findSimilar', label: 'Find Similar Components', menu: 'inspect', icon: 'i-find-similar', retention: RETENTION.transient,
    description: 'Search the local component library for exact duplicates and geometrically similar parts (local descriptors; no cloud service).' }),
  Object.freeze({ id: 'billOfMaterials', label: 'Bill of Materials', menu: 'inspect', icon: 'i-bom', retention: RETENTION.transient,
    description: 'List each component with its instances, each linked part and save, and each loose body: quantity, material and exact mass. Copy it as CSV.' }),
]);

export const analysisCommand = (id, commands = ANALYSIS_COMMANDS) => commands.find((command) => command.id === id) ?? null;
export const analysisMenuCommands = (menu, commands = ANALYSIS_COMMANDS) => commands.filter((command) => command.menu === menu);
export const commandForShortcut = (key, commands = ANALYSIS_COMMANDS) => commands.find((command) => !command.modifier && command.shortcut === String(key).toLowerCase()) ?? null;
export const commandForShiftShortcut = (key, commands = ANALYSIS_COMMANDS) => commands.find((command) => command.modifier === 'shift' && command.shortcut === String(key).toLowerCase()) ?? null;
export const isViewCommand = (id, commands = ANALYSIS_COMMANDS) => analysisCommand(id, commands)?.retention === RETENTION.view;
export const isRetained = (id, commands = ANALYSIS_COMMANDS) => analysisCommand(id, commands)?.retention === RETENTION.retained;

// What a retained item can be: `current` (every original reference resolves to exactly one thing), `stale`
// (a reference no longer resolves) or `ambiguous` (a reference now matches several things; nothing is guessed).
export const STATUS = Object.freeze({ current: 'current', stale: 'stale', ambiguous: 'ambiguous' });
export const STATUS_TEXT = Object.freeze({
  current: 'Up to date',
  stale: 'Out of date: a selected item no longer exists',
  ambiguous: 'Ambiguous: a selected item now matches more than one thing',
});

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freezeDeep = (value) => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeDeep); Object.freeze(value); }
  return value;
};

// `resolveReference(ref)` -> { status: 'ok', ref } | { status: 'missing', reason? } | { status: 'ambiguous', reason? }
export function createAnalysisStore({ commands = ANALYSIS_COMMANDS } = {}) {
  const items = new Map();
  const listeners = new Set();
  const serials = new Map(); // item id -> serial of the one request whose answer may still be applied
  let nextId = 1;
  let revision = 0; // bumps on every change; the Browser re-renders only when it moved
  let documentToken = null;
  let serial = 0;

  const emit = () => { revision++; listeners.forEach((listener) => listener()); };
  const need = (id) => {
    const item = items.get(id);
    if (!item) throw new Error(`There is no analysis ${id}.`);
    return item;
  };
  const cancel = (id) => { serials.set(id, ++serial); };
  const publicItem = (item) => ({ ...item, refs: clone(item.refs), resolved: clone(item.resolved), params: clone(item.params), result: clone(item.result) });

  return {
    get revision() { return revision; },
    get documentToken() { return documentToken; },
    get size() { return items.size; },
    commands: () => commands,

    // Creating needs a command that retains results; transient commands (Measure) are refused rather than faked.
    create({ command, refs = [], params = {}, name = '' }) {
      const spec = analysisCommand(command, commands);
      if (!spec) throw new Error(`Unknown analysis command ${command}.`);
      if (spec.retention !== RETENTION.retained) throw new Error(`${spec.label} results are transient and are not saved.`);
      const id = `analysis-${nextId++}`;
      const item = {
        id, command, name: name || `${spec.label} ${id.slice('analysis-'.length)}`, visible: true,
        refs: freezeDeep(clone(refs)), // the user's original picks: never rewritten after this point
        resolved: clone(refs), params: clone(params), status: STATUS.current, reason: '', result: null,
        revision: 1, createdAtDocument: documentToken,
      };
      items.set(id, item);
      cancel(id);
      emit();
      return publicItem(item);
    },
    get: (id) => (items.has(id) ? publicItem(items.get(id)) : null),
    list: () => [...items.values()].map(publicItem),
    visible: () => [...items.values()].filter((item) => item.visible && item.status === STATUS.current).map(publicItem),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },

    show(id) { const item = need(id); if (!item.visible) { item.visible = true; emit(); } },
    hide(id) { const item = need(id); if (item.visible) { item.visible = false; emit(); } },
    toggle(id) { const item = need(id); item.visible = !item.visible; emit(); return item.visible; },

    // Editing replaces what the user wants analysed (new original references) and/or its parameters. Whatever was
    // being computed for the old version can no longer be applied, and the old result is dropped.
    edit(id, { name, refs, params } = {}) {
      const item = need(id);
      if (name !== undefined) item.name = String(name);
      if (params !== undefined) item.params = clone(params);
      if (refs !== undefined) { item.refs = freezeDeep(clone(refs)); item.resolved = clone(refs); item.status = STATUS.current; item.reason = ''; }
      item.result = null;
      item.revision++;
      cancel(id);
      emit();
      return publicItem(item);
    },
    remove(id) {
      need(id);
      items.delete(id);
      serials.delete(id);
      emit();
    },

    // After any document change (edit, Undo, Redo): resolve every item's ORIGINAL references against the new
    // document. All resolve -> current, with the freshly resolved references. A missing one -> stale; an ambiguous
    // one -> ambiguous. The original references are untouched, so an Undo that brings the geometry back restores
    // the item without anyone re-picking. Anything in flight for an item whose state changed is cancelled.
    reconcile(token, resolveReference) {
      const documentChanged = documentToken !== token;
      documentToken = token;
      let changed = false;
      for (const item of items.values()) {
        const answers = item.refs.map((ref) => resolveReference(clone(ref)));
        const missing = answers.find((answer) => answer?.status === 'missing');
        const ambiguous = answers.find((answer) => answer?.status === 'ambiguous');
        const status = missing ? STATUS.stale : ambiguous ? STATUS.ambiguous : STATUS.current;
        const reason = (missing ?? ambiguous)?.reason ?? '';
        const resolved = status === STATUS.current ? answers.map((answer) => clone(answer.ref)) : item.resolved;
        const moved = status === STATUS.current && !same(resolved, item.resolved);
        if (status !== item.status || reason !== item.reason || moved || (documentChanged && item.result !== null)) {
          item.status = status;
          item.reason = reason;
          item.resolved = resolved;
          item.result = null; // a result belongs to the references it was computed from
          item.revision++;
          changed = true;
        }
        cancel(item.id);
      }
      if (changed) emit();
      return changed;
    },

    // Latest-only asynchronous results. `begin` hands out a token; `complete` applies the answer only if nothing has
    // happened to the item since (a newer begin, an edit, a document change, removal).
    begin(id) {
      const item = need(id);
      cancel(id);
      return { id, serial: serials.get(id), revision: item.revision };
    },
    cancelRequests(id) { if (items.has(id)) cancel(id); },
    cancelAll() { for (const id of items.keys()) cancel(id); },
    isCurrent(token) {
      const item = items.get(token?.id);
      return Boolean(item) && serials.get(token.id) === token.serial && item.revision === token.revision;
    },
    complete(token, result) {
      if (!this.isCurrent(token)) return false;
      const item = items.get(token.id);
      item.result = clone(result);
      emit();
      return true;
    },
  };
}

// The Browser > Analysis folder as plain data, so the DOM code only draws it. With no retained items the folder is
// empty (no caret, no rows, no text); it never invents a result or lists a tool that does not exist.
export function analysisFolderModel(items) {
  if (!items.length) return { empty: true, rows: [] };
  return {
    empty: false,
    rows: items.map((item) => ({
      id: item.id, name: item.name, visible: item.visible, status: item.status, statusText: STATUS_TEXT[item.status] ?? '',
      editable: true,
    })),
  };
}
