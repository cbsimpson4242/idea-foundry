// File > Export STEP…: its dialog and its flow. project-ui.js owns the File menu, the busy state, the check before saving and where
// files go (a file on this computer, or the project's Exports in the store); this module asks what to export, has the engine write
// the file (step-export.js for the request, step-export-kernel.js in the worker) and says what was written.
//
// Like Export STL: the selected bodies or the whole model, the complete model whatever the timeline marker shows, hidden bodies
// and failed steps asked about once before anything is written. Unlike the mesh exports there is no quality and no unit to choose:
// the file is the exact geometry, in millimetres. The model is looked at first (the bodies, their names and colours, what to ask);
// then the engine writes the file from its exact bodies, with the status line's progress and Stop as for any export.
import { STEP_EXTENSION, STEP_KEPT, STEP_MIME, STEP_NOT_KEPT, describeStepExport, stepFileName, stepRequest } from './step-export.js';
import { selectionBodyIds } from './stl-transfer.js';
import { exportChecks } from './export-quality.js';
import { assemblyOf, hiddenBodySet } from './component-model.js';
import { displayName } from './timeline-view.js';
import { DEFAULT_PROJECT_NAME, cleanProjectName } from './project.js';
import { askInTurn } from './dialog-queue.js';

export const STEP_FILE_TYPE = Object.freeze({ mime: STEP_MIME, description: 'STEP model', extensions: [STEP_EXTENSION, '.stp'] });

// `whereFieldset(prefix)` / `whereFor(dialog, prefix, doc)`: the store destination choice (project-ui.js). `getSelection()`: the
// selected bodies and keys. `nameBodies(mesh, metadata)`: the export colours (main.js). `askChecks(checks, format)`: the check before
// saving. `deliver({ doc, fileName, bytes, where })`: saves the file and resolves { name, where } or null (cancelled or failed, and
// said). `projectName(doc)`: the tab's project name.
export function createStepExport({ whereFieldset, whereFor, getSelection, nameBodies, askChecks, deliver, projectName, notify, fail }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'step-export-dialog';
  dialog.className = 'export-dialog';
  dialog.innerHTML = '<form method="dialog"><h2>Export STEP</h2>'
    + '<fieldset><legend>What to export</legend>'
    + '<label><input id="step-export-selection" name="step-scope" type="radio" value="selection"> <span id="step-export-selection-label">Selected bodies</span></label>'
    + '<label><input id="step-export-model" name="step-scope" type="radio" value="model"> Whole model</label></fieldset>'
    + '<p>STEP AP242 in millimetres, for other CAD programs and for manufacturers. The exact geometry is written, not a mesh, so there is no quality to choose. Moves and joints are already in the geometry.</p>'
    + `<p id="step-export-kept">${STEP_KEPT}</p><p id="step-export-not-kept">${STEP_NOT_KEPT}</p>`
    + whereFieldset('step')
    + '<footer><button type="submit" value="ok" class="primary" id="step-export-ok">Export</button><button type="button" id="step-export-cancel">Cancel</button></footer></form>';
  document.body.append(dialog);
  const selection = dialog.querySelector('#step-export-selection');
  const model = dialog.querySelector('#step-export-model');
  const selectionLabel = dialog.querySelector('#step-export-selection-label');
  dialog.querySelector('#step-export-cancel').addEventListener('click', () => dialog.close('cancel'));
  dialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });

  const ask = (editor, doc) => askInTurn(() => show(editor, doc), { valid: () => !doc.closed });
  function show(editor, doc) {
    const where = whereFor(dialog, 'step', doc);
    const picked = selectionBodyIds(editor.state.mesh, getSelection());
    selectionLabel.textContent = `Selected bodies (${picked.length})`;
    selection.disabled = picked.length === 0;
    selection.checked = picked.length > 0;
    model.checked = picked.length === 0;
    return new Promise((resolve) => {
      const done = () => {
        dialog.removeEventListener('close', done);
        resolve(dialog.returnValue === 'ok' ? { scope: selection.checked && !selection.disabled ? 'selection' : 'model', where: where() } : null);
      };
      dialog.addEventListener('close', done);
      dialog.returnValue = '';
      dialog.showModal();
      (picked.length ? selection : model).focus();
    });
  }

  const nothing = (failed, what) => new Error(failed.length
    ? `Nothing to export: ${failed.length === 1 ? 'the only step' : 'every step'} failed to rebuild (${failed[0].error}).`
    : `Nothing to export: ${what}.`);

  // The whole command after File > Export STEP… (project-ui.js has checked the engine and the editor). Resolves true when a file
  // was written; throws with the reason when nothing could be.
  async function run(doc) {
    const { editor } = doc;
    const choice = await ask(editor, doc);
    if (!choice) { notify('STEP export cancelled.'); return false; }
    // The selection refers to bodies of the model on screen; the export keeps those bodies.
    const picked = choice.scope === 'selection' ? selectionBodyIds(editor.state.mesh, getSelection()) : null;
    if (picked && !picked.length) throw new Error('Nothing to export: the selection is not in the model.');
    const label = 'Exporting STEP · writing the exact model…';
    notify(label);
    // 1. The complete model (every step, whatever the marker shows): its bodies, names and colours, and what to ask. With the marker
    // rolled back, the engine lists them from its retained build of the complete model if it has one; otherwise the model is built
    // once, and step 2 then writes from that build.
    let complete = await editor.exportModel({ list: true, label });
    if (!complete.mesh) complete = await editor.exportModel({ label });
    if (!complete.mesh?.bodies?.length) throw nothing(complete.failed, 'the model has no solid bodies yet');
    const state = editor.state;
    const { colors, faceColors } = nameBodies(complete.mesh, state.metadata);
    const title = cleanProjectName(projectName(doc)) || DEFAULT_PROJECT_NAME;
    const scope = picked ? selectionBodyIds(complete.mesh, { bodies: picked }) : null;
    if (picked && !scope.length) throw new Error('Nothing to export: the selection is not in the model.');
    const plan = (bodyIds) => stepRequest(complete.mesh, { metadata: state.metadata, bodyIds, title, colors, faceColors });
    const first = plan(scope);
    const writable = first.request.bodies;
    if (!writable.length) {
      throw first.leftOut.length
        ? new Error('Nothing to export: STEP holds exact geometry, and the chosen bodies are mesh bodies without it. Convert them with Insert ▸ Convert Mesh to Solid first.')
        : nothing(complete.failed, 'the model has no solid or surface bodies');
    }
    const hidden = picked ? new Set() : hiddenBodySet(assemblyOf(state.metadata), complete.mesh.bodies.map((body) => body.id));
    const hiddenBodies = writable.filter((body) => hidden.has(body.id));
    const checks = exportChecks({
      failed: complete.failed.map((step) => ({ name: displayName(state.features, step.id), error: step.error })),
      hidden: hiddenBodies.map(({ id, name }) => ({ id, name })),
      visible: writable.length - hiddenBodies.length,
      scope: picked ? 'selection' : 'model',
      rolledBack: state.timelinePosition < state.features.length ? { position: state.timelinePosition, steps: state.features.length } : null,
      leftOut: first.leftOut,
    });
    let visibleOnly = false;
    if (checks) {
      const answer = await askChecks(checks, 'STEP');
      if (!answer) { notify('STEP export cancelled. Nothing was written.'); return false; }
      visibleOnly = answer.visibleOnly && hiddenBodies.length > 0;
    }
    const { request } = visibleOnly ? plan(writable.filter((body) => !hidden.has(body.id)).map((body) => body.id)) : first;
    // 2. The engine writes the file from its exact bodies.
    notify(label);
    const written = await editor.exportModel({ step: request, label });
    const report = written.mesh?.step;
    if (!report) throw nothing(written.failed, 'the model has no solid bodies');
    const result = { ...report, scope: picked ? 'selection' : 'model', visibleOnly, failedSteps: written.failed.length, leftOut: first.leftOut };
    const fileName = stepFileName({ projectName: projectName(doc), bodies: request.bodies.filter((body) => report.written.includes(body.id)), scope: result.scope });
    const saved = await deliver({ doc, fileName, bytes: report.bytes, where: choice.where, format: 'STEP', type: STEP_FILE_TYPE });
    if (!saved) return false;
    const text = `${describeStepExport(result, saved.name)}${saved.where ? ` · ${saved.where}` : ''}${saved.hint ?? ''}`;
    if (result.failedSteps || result.leftOut.length || result.skipped.length) fail(text); else notify(text);
    return true;
  }

  return { dialog, run };
}
