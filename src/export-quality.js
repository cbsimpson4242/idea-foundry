// Export quality, remembered export choices and the one check before an export file is written. Pure rules: project-ui.js owns
// the dialogs, kernel.js the export tessellation, export-mesh.js the watertight analysis.
import { STL_UNIT_TO_MM } from './mesh-import.js';

// Chord tolerance (largest gap between the true surface and its triangles, mm) and angular tolerance (largest turn between
// neighbouring triangles, radians). Draft is the screen's own tessellation (kernel.js MESH_OPTIONS). A body already meshed finer
// than the chosen quality (modeled threads) keeps its finer mesh; imported meshes are written as they are.
export const EXPORT_QUALITIES = Object.freeze([
  Object.freeze({ id: 'fine', label: 'Fine', tolerance: 0.01, angularTolerance: 0.1 }),
  Object.freeze({ id: 'standard', label: 'Standard', tolerance: 0.05, angularTolerance: 0.15 }),
  Object.freeze({ id: 'draft', label: 'Draft, same as screen', tolerance: 0.1, angularTolerance: 0.2 }),
]);
export const DEFAULT_EXPORT_QUALITY = 'fine';
export const exportQuality = (id) => EXPORT_QUALITIES.find((quality) => quality.id === id) ?? EXPORT_QUALITIES.find((quality) => quality.id === DEFAULT_EXPORT_QUALITY);
// "Fine (0.01 mm chord, 0.1 rad)": the numbers are always shown with the name.
export const describeQuality = (quality) => `${quality.label} (${quality.tolerance} mm chord, ${quality.angularTolerance} rad)`;

// ---- Remembered choices -----------------------------------------------------------------------------------------------
export const EXPORT_PREFERENCES_KEY = 'idea-foundry.export-preferences';
const DEFAULT_PREFERENCES = Object.freeze({ quality: DEFAULT_EXPORT_QUALITY, stlUnits: 'mm' });
// Blocked site data makes even reading `localStorage` throw; export then simply forgets its choices.
export const defaultStorage = () => { try { return globalThis.localStorage; } catch { return undefined; } };

export function readExportPreferences(storage = defaultStorage()) {
  try {
    const saved = JSON.parse(storage?.getItem(EXPORT_PREFERENCES_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object' || saved.version !== 1) return { ...DEFAULT_PREFERENCES };
    return {
      quality: EXPORT_QUALITIES.some((quality) => quality.id === saved.quality) ? saved.quality : DEFAULT_PREFERENCES.quality,
      stlUnits: Object.hasOwn(STL_UNIT_TO_MM, saved.stlUnits) ? saved.stlUnits : DEFAULT_PREFERENCES.stlUnits,
    };
  } catch { return { ...DEFAULT_PREFERENCES }; }
}

// Merges `changes` into what is stored. Returns false when the browser refuses to store it (nothing else changes).
export function writeExportPreferences(changes, storage = defaultStorage()) {
  try {
    const next = { ...readExportPreferences(storage), ...changes };
    storage.setItem(EXPORT_PREFERENCES_KEY, JSON.stringify({ version: 1, quality: exportQuality(next.quality).id, stlUnits: Object.hasOwn(STL_UNIT_TO_MM, next.stlUnits) ? next.stlUnits : 'mm' }));
    return true;
  } catch { return false; }
}

// ---- The check before saving ------------------------------------------------------------------------------------------
export const CHECK_LIST_LIMIT = 6;
const plural = (count, one, many) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const clip = (text, length = 160) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length > length ? `${value.slice(0, length - 1)}…` : value; };
const capped = (lines) => ({ lines: lines.slice(0, CHECK_LIST_LIMIT), more: Math.max(0, lines.length - CHECK_LIST_LIMIT) });

// What the user should know before an export file is written, or null when nothing applies (the export then goes straight through).
// - `failed`: steps that could not be rebuilt and are left out, [{ name, error }];
// - `hidden`: hidden bodies a whole-model export would include, [{ id, name }] (ignored for an export of selected bodies);
// - `visible`: how many exportable bodies are visible (Visible bodies only is offered only when there are some);
// - `rolledBack`: { position, steps } when the timeline marker is before the end;
// - `leaky`: bodies that are not watertight, [{ name, openEdges, nonManifoldEdges, hidden? }];
// - `leftOut`: bodies the format cannot hold and that are left out, [{ name, reason }] (STEP: mesh bodies have no exact geometry).
// Returns { items: [{ kind, title, text?, lines, more }], chooseBodies, visibleAvailable, defaultAction }. Leaving out failed steps
// is never the default: Enter then means Cancel.
export function exportChecks({ failed = [], hidden = [], visible = 0, scope = 'model', rolledBack = null, leaky = [], leftOut = [] } = {}) {
  const items = [];
  if (failed.length) {
    items.push({
      kind: 'failed', title: `${plural(failed.length, 'step failed and is', 'steps failed and are')} left out of the file`,
      ...capped(failed.map((step) => (step.error ? `${step.name}: ${clip(step.error)}` : step.name))),
    });
  }
  const chooseBodies = scope !== 'selection' && hidden.length > 0;
  if (chooseBodies) {
    items.push({
      kind: 'hidden', title: `${plural(hidden.length, 'hidden body', 'hidden bodies')} in the model`,
      text: visible > 0 ? 'Hidden bodies are part of the model. Choose whether the file includes them.' : 'Every body is hidden, so the file includes them all.',
      ...capped(hidden.map((body) => body.name)),
    });
  }
  if (rolledBack && rolledBack.position < rolledBack.steps) {
    items.push({
      kind: 'rolled-back', title: 'The timeline is rolled back',
      text: `The screen shows the model at step ${rolledBack.position} of ${rolledBack.steps}. The file will contain the complete model, all ${plural(rolledBack.steps, 'step', 'steps')}, not the rolled-back state on screen.`,
      lines: [], more: 0,
    });
  }
  if (leaky.length) {
    items.push({
      kind: 'leaky', title: `${plural(leaky.length, 'body is', 'bodies are')} not watertight`,
      text: 'Slicers may need to repair them, or may print them wrongly.',
      ...capped(leaky.map((body) => {
        const problems = [body.openEdges ? plural(body.openEdges, 'open edge', 'open edges') : '', body.nonManifoldEdges ? plural(body.nonManifoldEdges, 'non-manifold edge', 'non-manifold edges') : ''].filter(Boolean).join(', ');
        return `${body.name}${body.hidden ? ' (hidden)' : ''}: ${problems}`;
      })),
    });
  }
  if (leftOut.length) {
    items.push({
      kind: 'left-out', title: `${plural(leftOut.length, 'mesh body is', 'mesh bodies are')} left out of the file`,
      text: 'STEP holds exact geometry, and a mesh body (an imported STL) has none. Convert it with Insert ▸ Convert Mesh to Solid to include it.',
      ...capped(leftOut.map((body) => body.name)),
    });
  }
  if (!items.length) return null;
  return { items, chooseBodies, visibleAvailable: chooseBodies && visible > 0, defaultAction: failed.length ? 'cancel' : 'export' };
}
