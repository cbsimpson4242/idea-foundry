// The File menu, the document tabs (document-tabs.js), each document's name and unsaved-changes marker, and the keyboard shortcuts
// (Ctrl/Cmd+S, Ctrl/Cmd+Shift+S, Ctrl/Cmd+O, Ctrl+Tab / Ctrl+Shift+Tab) for local projects, and Export 3MF / STL / STEP (the last in
// step-export-ui.js). Pure file formats
// live in project.js / threemf.js / stl-transfer.js, the export quality and the check before saving in export-quality.js; browser
// pickers and downloads in file-io.js; the tab order and its rules in documents.js; this module only wires them to the open
// documents and the page.
//
// Several projects can be open at once, one per tab, as in Fusion. Every open document (open-documents.js) has its own editor and geometry
// engine; what this module keeps per document is its project record (`doc.project`: name, whether it is named, the file it was
// opened from or saved to, and the document state last saved). New opens a new Untitled tab; Open opens the file in a new tab, or in
// the active one while that is an untouched empty Untitled document, and a file that is already open switches to its tab. Save, Save
// As, Rename and Export act on the active tab. Closing a tab with unsaved changes asks Save / Don't Save / Cancel.
//
// An export asks its options (STL: what, units, quality; 3MF: quality), meshes the complete model again at that quality in the
// kernel, and then, only when something needs saying (failed steps left out, hidden bodies, a rolled-back timeline, bodies that are
// not watertight), asks once more before anything is written.
//
// "Dirty" means the accepted document is not the one last saved or opened: the editor numbers every document state, so Undo back to
// the saved state is clean again and moving the timeline marker never dirties a project. An open command (a sketch being drawn, a
// feature being created or edited) is not part of the accepted document: Save says so, and leaving the page asks first.
//
// With a project store (store-ui.js, attached with useStore at the start; it is on once its detection finds a store, or a store
// that should answer and does not yet: store-expected mode), the store is the projects' home: Save, Save As,
// Open (the Projects panel) and Rename go to the store, a tab's record also names its store project and save (`store`), and the
// files become import and export (Open from File, Save a Copy to File). Without a store every command works with files as before
// and the store's menu items stay hidden.
import { DEFAULT_PROJECT_NAME, MAX_PROJECT_BYTES, PROJECT_EXTENSION, cleanProjectName, documentTitle, parseProject, prepareProject, projectFileName, projectNameFromFile } from './project.js';
import { pickFile, readFileText, saveFile, supportsFilePickers } from './file-io.js';
import { buildThreeMF, describeExport } from './threemf.js';
import { STL_UNIT_OPTIONS, buildBinarySTL, describeStlExport, selectionBodyIds, stlDownloadName } from './stl-transfer.js';
import { EXPORT_QUALITIES, defaultStorage, describeQuality, exportChecks, exportQuality, readExportPreferences, writeExportPreferences } from './export-quality.js';
import { collectExportBodies, leakyBodies } from './export-mesh.js';
import { assemblyOf, hiddenBodySet } from './component-model.js';
import { displayName } from './timeline-view.js';
import { placePopup } from './ribbon.js';
import { asksBeforeLeaving } from './reload.js';
import { keptWords } from './evaluation-progress.js';
import { findOpenFile, isUntouched } from './documents.js';
import { createDocumentTabs } from './document-tabs.js';
import { storeFailure as storeFailureText } from './store-model.js';
import { askInTurn } from './dialog-queue.js';
import { createStepExport } from './step-export-ui.js';

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qualityOptions = () => EXPORT_QUALITIES.map((quality) => `<option value="${quality.id}">${escapeHtml(describeQuality(quality))}</option>`).join('');
// Where an export goes while there is a project store: into the project's Exports there (the default for a project in the store),
// or to a file on this computer as always. Hidden without a store.
const whereFieldset = (prefix) => `<fieldset id="${prefix}-export-where" class="export-where" hidden><legend>Where to save it</legend>`
  + `<label><input id="${prefix}-export-to-store" name="${prefix}-where" type="radio" value="store"> Into the project's Exports in the store</label>`
  + `<label><input id="${prefix}-export-to-file" name="${prefix}-where" type="radio" value="file"> To a file on this computer</label>`
  + `<p id="${prefix}-export-where-note"></p></fieldset>`;
const QUALITY_NOTE = 'The exact model is meshed again for the file. The chord is the largest gap between the true surface and its triangles: '
  + 'Fine keeps holes and curves true to size; Draft is the mesh drawn on screen. Bodies with modeled threads keep their finer mesh; imported meshes are written as they are.';

// A new document's project record: unnamed, no file, clean at the editor's current state.
// `store` is the store project this document is bound to ({ id, save, savedAt, name }, store-ui.js) and `session` its draft session.
const projectRecord = (editor) => ({ name: DEFAULT_PROJECT_NAME, named: false, handle: null, savedId: editor.state.documentId, savedName: DEFAULT_PROJECT_NAME, incoming: null, store: null, session: null, saving: false });

// `documents` (document-switching.js): the open documents and what can be done with them —
//   list, active, activate(doc) -> { ok, reason }, open({ reuse }) -> { doc, created, reason } (leaves the open command first, then
//   reuses the untouched active tab or adds a new one), close(doc), step(delta), move(doc, index), whenReady(doc) -> boolean.
// Each document is { id, editor, kernelState, restoring, closed, project }.
// `kernelReady(doc)`, `canRun(doc)`: that document's engine is ready / it can take an operation now.
// `fit(doc)`: frame that document's model (at once when it is shown, else when its tab is next shown). `reset()`: drop the session
// state of the shown document (selection, analyses), after it was replaced.
// `openWork()` names unaccepted input in the active document's open command: 'sketch', 'command' or null.
export function createProjectUI({ documents, kernelReady, canRun, nameBodies, reset, notify, fit = () => {}, getStlSelection = () => ({ bodies: [], keys: [] }), openWork = () => null, storage = defaultStorage() }) {
  const button = $('#file-menu-button');
  const menu = $('#file-menu');
  const items = {
    new: $('#file-new'), open: $('#file-open'), save: $('#file-save'), saveAs: $('#file-save-as'), rename: $('#file-rename'), export3mf: $('#file-export-3mf'), exportStl: $('#file-export-stl'), exportStep: $('#file-export-step'),
    next: $('#file-next-document'), previous: $('#file-previous-document'), close: $('#file-close-document'),
    openFile: $('#file-open-file'), importFiles: $('#file-import'), saveCopy: $('#file-save-copy'),
  };
  // The project store (store-ui.js, useStore): files only, exactly as without a store, until it says a store is here. A Save or
  // Open pressed before its detection has answered waits for that answer.
  let storeSide = null;
  const withStore = () => Boolean(storeSide?.available);
  const saveState = $('#doc-save-state');
  const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
  // Ctrl+Tab is Ctrl on a Mac too.
  for (const hint of menu.querySelectorAll('kbd:not([data-ctrl])')) hint.textContent = hint.textContent.replace('Ctrl', mac ? '⌘' : 'Ctrl');

  let busy = false;
  let keyReload = false; // Ctrl+R / F5 put everything unsaved into a recovery copy (recovery-ui.js): leaving needs no question
  const closing = new Set(); // documents whose close is being asked about
  const pickers = () => supportsFilePickers();
  const active = () => documents.active;
  const record = (doc) => (doc.project ??= projectRecord(doc.editor));
  const dirtyFor = (doc, documentId) => { const p = record(doc); return documentId !== p.savedId || p.name !== p.savedName; };
  const isDirty = (doc, state = doc.editor.state) => dirtyFor(doc, state.documentId);
  // Busy documents: a project on its way in (Open, a recovery copy), or anything the editor is running.
  const loading = (doc) => Boolean(record(doc).incoming || doc.restoring);
  const untouched = (doc) => {
    const state = doc.editor.state;
    return isUntouched({ named: record(doc).named, handle: record(doc).handle, dirty: isDirty(doc, state), steps: state.features.length, canUndo: state.canUndo, canRedo: state.canRedo,
      busy: loading(doc) || state.pending || Boolean(state.draft) || (doc === active() && Boolean(openWork())) });
  };

  // ---- Name dialog (rename, and Save As where there is no file picker) --------------------------------------------------
  const dialog = document.createElement('dialog');
  dialog.id = 'project-dialog';
  dialog.innerHTML = '<form method="dialog"><h2 id="project-dialog-title"></h2><label>Project name<input id="project-dialog-name" type="text" maxlength="80" autocomplete="off" spellcheck="false"></label>'
    + '<p id="project-dialog-note"></p><footer><button type="submit" value="ok" class="primary" id="project-dialog-ok"></button><button type="button" id="project-dialog-cancel">Cancel</button></footer></form>';
  document.body.append(dialog);

  const stlDialog = document.createElement('dialog');
  stlDialog.id = 'stl-export-dialog';
  stlDialog.innerHTML = '<form method="dialog"><h2>Export STL</h2>'
    + '<fieldset><legend>What to export</legend>'
    + '<label><input id="stl-export-selection" name="stl-scope" type="radio" value="selection"> <span id="stl-export-selection-label">Selected bodies</span></label>'
    + '<label><input id="stl-export-model" name="stl-scope" type="radio" value="model"> Whole model</label></fieldset>'
    + `<label>Units in the file<select id="stl-export-units" aria-label="Units in the file">${STL_UNIT_OPTIONS.map(([id, text]) => `<option value="${id}">${text}</option>`).join('')}</select></label>`
    + '<p>Binary STL does not store a unit. The document is in millimetres; coordinates are scaled into the unit you choose. Moves and placements are already baked into the geometry.</p>'
    + `<label>Mesh quality<select id="stl-export-quality" aria-label="Mesh quality">${qualityOptions()}</select></label>`
    + `<p>${QUALITY_NOTE}</p>`
    + whereFieldset('stl')
    + '<footer><button type="submit" value="ok" class="primary" id="stl-export-ok">Export</button><button type="button" id="stl-export-cancel">Cancel</button></footer></form>';
  document.body.append(stlDialog);
  const stlUnits = stlDialog.querySelector('#stl-export-units');
  const stlSelection = stlDialog.querySelector('#stl-export-selection');
  const stlModel = stlDialog.querySelector('#stl-export-model');
  const stlSelectionLabel = stlDialog.querySelector('#stl-export-selection-label');
  const stlQuality = stlDialog.querySelector('#stl-export-quality');
  // The destination choice of an export dialog, set up for `doc` before it opens; `read()` gives 'store' or 'file'.
  function whereFor(dialogElement, prefix, doc) {
    const box = dialogElement.querySelector(`#${prefix}-export-where`);
    const toStore = dialogElement.querySelector(`#${prefix}-export-to-store`);
    const toFile = dialogElement.querySelector(`#${prefix}-export-to-file`);
    const note = dialogElement.querySelector(`#${prefix}-export-where-note`);
    const bound = withStore() ? record(doc).store : null;
    box.hidden = !withStore();
    toStore.disabled = !bound;
    toStore.checked = Boolean(bound);
    toFile.checked = !bound;
    note.textContent = !withStore() ? '' : bound ? `Saved next to "${bound.name}" in the store, where every computer finds it; a file of the same name there is replaced.`
      : 'Save the project to the store first (Ctrl+S) to keep its exports with it.';
    return () => (withStore() && bound && toStore.checked ? 'store' : 'file');
  }
  stlDialog.querySelector('#stl-export-cancel').addEventListener('click', () => stlDialog.close('cancel'));
  stlDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  // Every dialog here is asked in turn (dialog-queue.js): one question at a time, each with its own answer.
  const askStlExport = (editor, doc = active()) => askInTurn(() => showStlExport(editor, doc), { valid: () => !doc.closed });
  function showStlExport(editor, doc) {
    const where = whereFor(stlDialog, 'stl', doc);
    const picked = selectionBodyIds(editor.state.mesh, getStlSelection());
    stlSelectionLabel.textContent = `Selected bodies (${picked.length})`;
    stlSelection.disabled = picked.length === 0;
    stlSelection.checked = picked.length > 0;
    stlModel.checked = picked.length === 0;
    const remembered = readExportPreferences(storage);
    stlUnits.value = remembered.stlUnits;
    stlQuality.value = remembered.quality;
    return new Promise((resolve) => {
      const done = () => {
        stlDialog.removeEventListener('close', done);
        if (stlDialog.returnValue !== 'ok') { resolve(null); return; }
        const choice = { scope: stlSelection.checked && !stlSelection.disabled ? 'selection' : 'model', units: stlUnits.value || 'mm', quality: exportQuality(stlQuality.value).id, where: where() };
        writeExportPreferences({ quality: choice.quality, stlUnits: choice.units }, storage);
        resolve(choice);
      };
      stlDialog.addEventListener('close', done);
      stlDialog.returnValue = '';
      stlDialog.showModal();
      (picked.length ? stlSelection : stlModel).focus();
    });
  }
  // 3MF has no unit choice (it is always millimetres): its dialog asks only the mesh quality.
  const threeMFDialog = document.createElement('dialog');
  threeMFDialog.id = 'threemf-export-dialog';
  threeMFDialog.className = 'export-dialog';
  threeMFDialog.innerHTML = '<form method="dialog"><h2>Export 3MF</h2>'
    + '<p>Every body of the complete model, in millimetres, with its name and colour. Moves and placements are already baked into the geometry.</p>'
    + `<label>Mesh quality<select id="threemf-export-quality" aria-label="Mesh quality">${qualityOptions()}</select></label>`
    + `<p>${QUALITY_NOTE}</p>`
    + whereFieldset('threemf')
    + '<footer><button type="submit" value="ok" class="primary" id="threemf-export-ok">Export</button><button type="button" id="threemf-export-cancel">Cancel</button></footer></form>';
  document.body.append(threeMFDialog);
  const threeMFQuality = threeMFDialog.querySelector('#threemf-export-quality');
  threeMFDialog.querySelector('#threemf-export-cancel').addEventListener('click', () => threeMFDialog.close('cancel'));
  threeMFDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  const askThreeMFExport = (doc = active()) => askInTurn(() => showThreeMFExport(doc), { valid: () => !doc.closed });
  function showThreeMFExport(doc) {
    const where = whereFor(threeMFDialog, 'threemf', doc);
    threeMFQuality.value = readExportPreferences(storage).quality;
    return new Promise((resolve) => {
      const done = () => {
        threeMFDialog.removeEventListener('close', done);
        if (threeMFDialog.returnValue !== 'ok') { resolve(null); return; }
        const choice = { quality: exportQuality(threeMFQuality.value).id, where: where() };
        writeExportPreferences({ quality: choice.quality }, storage);
        resolve(choice);
      };
      threeMFDialog.addEventListener('close', done);
      threeMFDialog.returnValue = '';
      threeMFDialog.showModal();
      threeMFQuality.focus();
    });
  }

  // The one check before an export file is written (export-quality.js exportChecks): only what applies is listed, nothing is
  // written unless the user confirms, and when failed steps would be left out Cancel is the default (Enter cancels).
  const checkDialog = document.createElement('dialog');
  checkDialog.id = 'export-check-dialog';
  checkDialog.className = 'export-dialog';
  document.body.append(checkDialog);
  checkDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  const askChecks = (checks, format) => askInTurn(() => showChecks(checks, format));
  function showChecks(checks, format) {
    const cancelFirst = checks.defaultAction === 'cancel';
    const sections = checks.items.map((item) => {
      const list = item.lines.length ? `<ul>${item.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}${item.more ? `<li class="export-check-more">…and ${item.more} more</li>` : ''}</ul>` : '';
      const choice = item.kind === 'hidden' && checks.visibleAvailable
        ? '<fieldset><legend>Bodies in the file</legend>'
          + '<label><input id="export-check-all" name="export-bodies" type="radio" value="all" checked> All bodies, hidden ones included</label>'
          + '<label><input id="export-check-visible" name="export-bodies" type="radio" value="visible"> Visible bodies only</label></fieldset>'
        : '';
      return `<section data-check="${item.kind}"><h3>${escapeHtml(item.title)}</h3>${item.text ? `<p>${escapeHtml(item.text)}</p>` : ''}${list}${choice}</section>`;
    }).join('');
    const footer = cancelFirst
      ? '<footer><button type="submit" value="cancel" class="primary" id="export-check-cancel">Cancel</button><button type="submit" value="ok" id="export-check-ok">Export anyway</button></footer>'
      : '<footer><button type="submit" value="ok" class="primary" id="export-check-ok">Export</button><button type="submit" value="cancel" id="export-check-cancel">Cancel</button></footer>';
    checkDialog.innerHTML = `<form method="dialog"><h2>Before exporting ${escapeHtml(format)}</h2>${sections}${footer}</form>`;
    checkDialog.dataset.default = checks.defaultAction;
    return new Promise((resolve) => {
      const done = () => {
        checkDialog.removeEventListener('close', done);
        const visibleOnly = Boolean(checkDialog.querySelector('#export-check-visible')?.checked);
        resolve(checkDialog.returnValue === 'ok' ? { visibleOnly } : null);
      };
      checkDialog.addEventListener('close', done);
      checkDialog.returnValue = '';
      checkDialog.showModal();
      checkDialog.querySelector(cancelFirst ? '#export-check-cancel' : '#export-check-ok').focus();
    });
  }
  // Export STEP (step-export-ui.js): its own dialog, the same check before saving and the same destinations.
  const stepExport = createStepExport({
    whereFieldset, whereFor, getSelection: () => getStlSelection(), nameBodies, askChecks, projectName: (doc) => record(doc).name,
    deliver: (request) => deliverExport(request), notify: (text) => notify(text), fail: (text) => fail(text),
  });
  const exportDialogs = [stlDialog, threeMFDialog, stepExport.dialog, checkDialog];
  const openExportDialog = () => exportDialogs.find((item) => item.open) ?? null;

  const field = dialog.querySelector('#project-dialog-name');
  const dialogTitle = dialog.querySelector('#project-dialog-title');
  const dialogOk = dialog.querySelector('#project-dialog-ok');
  const dialogNote = dialog.querySelector('#project-dialog-note');
  dialog.querySelector('#project-dialog-cancel').addEventListener('click', () => dialog.close('cancel'));
  dialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  const askName = ({ title, action, note = '', doc = active(), value = null }) => askInTurn(() => showName({ title, action, note, doc, value }), { valid: () => !doc.closed });
  function showName({ title, action, note, doc, value }) {
    const { name, named } = record(doc);
    return new Promise((resolve) => {
      dialogTitle.textContent = title;
      dialogOk.textContent = action;
      dialogNote.textContent = note;
      field.value = value ?? (name === DEFAULT_PROJECT_NAME && !named ? '' : name);
      field.placeholder = DEFAULT_PROJECT_NAME;
      const done = () => {
        dialog.removeEventListener('close', done);
        const value = dialog.returnValue === 'ok' ? (cleanProjectName(field.value) || DEFAULT_PROJECT_NAME) : null;
        resolve(value);
      };
      dialog.addEventListener('close', done);
      dialog.returnValue = '';
      dialog.showModal();
      field.focus();
      field.select();
    });
  }

  // ---- Close Document: Save / Don't Save / Cancel ------------------------------------------------------------------------
  const closeDialog = document.createElement('dialog');
  closeDialog.id = 'close-document-dialog';
  closeDialog.innerHTML = '<form method="dialog"><h2>Close document</h2><p id="close-document-text"></p><p id="close-document-note" class="muted"></p>'
    + '<footer><button type="submit" value="save" class="primary" id="close-document-save">Save</button><button type="submit" value="discard" id="close-document-discard">Don’t Save</button>'
    + '<button type="submit" value="cancel" id="close-document-cancel">Cancel</button></footer></form>';
  document.body.append(closeDialog);
  closeDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  // Resolves 'save', 'discard' or 'cancel' (Esc).
  const askClose = (doc, options = {}) => askInTurn(() => showClose(doc, options), { valid: () => !doc.closed, cancelled: 'cancel' });
  function showClose(doc, { canSave = true, note = '' } = {}) {
    closeDialog.querySelector('#close-document-text').textContent = `"${documentTitle(record(doc).name, false)}" has unsaved changes. Save them before closing?`;
    const noteLine = closeDialog.querySelector('#close-document-note');
    noteLine.textContent = note;
    noteLine.hidden = !note;
    const saveButton = closeDialog.querySelector('#close-document-save');
    saveButton.disabled = !canSave;
    return new Promise((resolve) => {
      const done = () => { closeDialog.removeEventListener('close', done); resolve(['save', 'discard'].includes(closeDialog.returnValue) ? closeDialog.returnValue : 'cancel'); };
      closeDialog.addEventListener('close', done);
      closeDialog.returnValue = '';
      closeDialog.showModal();
      (canSave ? saveButton : closeDialog.querySelector('#close-document-discard')).focus();
    });
  }
  const dialogsOpen = () => dialog.open || closeDialog.open || Boolean(openExportDialog()) || Boolean(document.querySelector('#projects-panel[open], .store-dialog[open]'));

  // ---- Presentation -----------------------------------------------------------------------------------------------------
  // What a tab says: the name (or the name of the project on its way in) with `*` while unsaved, and why it is busy.
  function describe(doc) {
    const p = record(doc);
    const state = doc.editor.state;
    const dirty = !p.incoming && !doc.restoring && isDirty(doc, state);
    const name = cleanProjectName(p.incoming ?? p.name) || DEFAULT_PROJECT_NAME;
    const engine = doc.kernelState === 'error' ? 'error' : doc.kernelState === 'ready' ? 'ready' : 'loading';
    const busyNote = p.incoming || doc.restoring ? ' · opening…' : state.pending ? ' · working…' : '';
    const engineNote = engine === 'error' ? ' · the geometry engine has stopped' : engine === 'loading' && doc !== active() ? ' · the geometry engine is starting' : '';
    // With a store, the one status line of this document (store-model.js documentStatus) replaces the saved / unsaved words.
    const line = storeSide?.describe(doc) ?? null;
    const saved = line ? ` · ${line.text.toLowerCase()}${p.store ? ` · save ${p.store.save} in the store` : ''}` : dirty ? ' · unsaved changes' : ' · all changes saved';
    return {
      name, dirty, title: documentTitle(name, dirty), engine, steps: state.features.length, busy: Boolean(p.incoming || doc.restoring || state.pending || p.saving),
      store: line?.state ?? null, line: line?.text ?? '',
      tooltip: `${p.named ? 'Project' : 'Untitled project'} "${name}"${saved}${p.handle?.name ? ` · ${p.handle.name}` : ''}${busyNote}${engineNote}${doc === active() ? ' · double-click to rename' : ''}`,
    };
  }
  const tabs = createDocumentTabs({
    host: $('#doc-tabs'), newButton: $('#doc-new'), describe,
    onSelect: (doc) => { void documents.activate(doc); },
    onClose: (doc) => { void closeDocument(doc); },
    onNew: () => { void newProject(); },
    onRename: (doc) => { if (doc === active()) void rename(); },
    onMove: (doc, index) => { documents.move(doc, index); paint(); },
  });
  let lastSignature = '';
  function paint() {
    const list = documents.list;
    const shown = active();
    const parts = list.map((doc) => { const info = describe(doc); return [doc.id, info.title, info.tooltip, info.busy, info.engine, info.steps, info.store].join('|'); });
    const signature = `${shown?.id}\n${parts.join('\n')}`;
    if (signature === lastSignature) return;
    lastSignature = signature;
    tabs.render(list, shown);
    if (!shown) return;
    const info = describe(shown);
    document.title = `${info.title} — Idea Foundry 3.0`;
    if (saveState) {
      saveState.hidden = !info.store;
      saveState.textContent = info.line;
      if (info.store) saveState.dataset.state = info.store; else delete saveState.dataset.state;
      saveState.title = info.store ? info.tooltip : '';
    }
  }
  function sync(state, { unavailable = false } = {}) {
    paint();
    const hasSteps = state.features.length > 0;
    const shownLoading = loading(active());
    const set = (item, enabled, reason = '') => { if (!item) return; item.disabled = !enabled || busy; item.title = enabled ? item.dataset.title : (reason || item.dataset.title); };
    set(items.new, true);
    set(items.open, true);
    // The store's commands exist only while there is a store; Open then opens the Projects panel.
    const store = withStore();
    for (const item of [items.openFile, items.importFiles, items.saveCopy]) if (item && item.hidden === store) item.hidden = !store;
    retitle(items.open, store ? 'Open a project from the project store (the Projects panel)' : null);
    retitle(items.save, store ? 'Save the project to the project store; every save is kept' : null);
    retitle(items.saveAs, store ? 'Save the project as a new project in the store' : null);
    retitle(items.rename, store ? 'Rename the project (in the store, for a project that is in it)' : null);
    set(items.openFile, store);
    set(items.importFiles, store);
    set(items.saveCopy, store && !shownLoading, 'Wait for the project to open first.');
    set(items.save, !shownLoading, 'Wait for the project to open first.');
    set(items.saveAs, !shownLoading, 'Wait for the project to open first.');
    set(items.rename, !shownLoading, 'Wait for the project to open first.');
    set(items.export3mf, !unavailable && hasSteps && !state.pending && !state.draft, unavailable ? 'Waiting for the geometry engine.' : state.pending || state.draft ? 'Finish the current command first.' : 'Create a body first; there is nothing to export yet.');
    set(items.exportStl, !unavailable && hasSteps && !state.pending && !state.draft, unavailable ? 'Waiting for the geometry engine.' : state.pending || state.draft ? 'Finish the current command first.' : 'Create a body first; there is nothing to export yet.');
    set(items.exportStep, !unavailable && hasSteps && !state.pending && !state.draft, unavailable ? 'Waiting for the geometry engine.' : state.pending || state.draft ? 'Finish the current command first.' : 'Create a body first; there is nothing to export yet.');
    const several = documents.list.length > 1;
    set(items.next, several, 'Only one document is open.');
    set(items.previous, several, 'Only one document is open.');
    set(items.close, true);
  }
  for (const item of Object.values(items)) if (item) item.dataset.title = item.dataset.fileTitle = item.title;
  // A menu item's tooltip with a store, or (null) the one it has without.
  function retitle(item, title) {
    if (!item) return;
    const next = title ?? item.dataset.fileTitle;
    if (item.dataset.title === next) return;
    if (item.title === item.dataset.title) item.title = next;
    item.dataset.title = next;
  }

  // ---- Commands ---------------------------------------------------------------------------------------------------------
  // A failure about `doc` (null: about no document, as an open that failed): it stays with that document (document-switching.js fileNotify), also
  // when another tab is shown by the time it is said. `flags.save`: a failed save, kept until a save of `doc` works.
  const fail = (text, doc, flags) => notify(text, true, doc, flags);
  // Every command reads the document it acts on once, at its start, and finishes on that document even if another tab is shown by
  // the time a picker, a dialog or a load returns.
  async function save({ as = false, doc = active() } = {}) {
    if (busy) return false;
    if (loading(doc)) { fail('Wait for the project to open before saving it.'); return false; }
    // Pressed before the store's detection has answered: it waits for the answer (a few seconds at most), so a store deployment
    // never saves to a file by accident.
    if (storeSide && storeSide.mode === 'detecting') { await storeSide.whenDetected(); if (busy || doc.closed) return false; }
    // With a store, Save and Save As go there. A long upload does not hold the File menu: store-ui.js keeps one save per document
    // at a time, and its dialogs are modal.
    if (withStore()) return storeSide.save(doc, { as });
    busy = true;
    let file = record(doc).handle?.name || projectFileName(record(doc).name); // the file the save is about, for a failure said after its tab closed
    try {
      const p = record(doc);
      const state = doc.editor.state;
      const open = doc === active() ? openWork() : null; // what the file will not contain
      let prepared;
      try { prepared = prepareProject({ features: state.features, metadata: state.metadata, timelinePosition: state.timelinePosition }); }
      catch (cause) { fail(`Could not save the project: ${cause.message}`, doc, { save: true }); return false; }
      let chosen = p.name;
      // Where the browser has no Save picker, ask for the name here so the download is not called "Untitled" by accident.
      if (!pickers() && (as || !p.named)) {
        const typed = await askName({ title: as ? 'Save project as' : 'Save project', action: 'Save', note: 'The project downloads as a .foundry.json file you can reopen with File ▸ Open Project.', doc });
        if (typed === null) { notify('Save cancelled.'); return false; }
        chosen = typed;
      }
      const fileName = projectFileName(chosen);
      file = p.handle?.name || fileName;
      const result = await saveFile({
        data: (picked) => { chosen = pickers() && (as || !p.handle) ? projectNameFromFile(picked) : chosen; file = picked || file; return prepared.write(chosen); },
        fileName, mime: 'application/json', description: 'Idea Foundry project', extensions: ['.json'], handle: p.handle, saveAs: as,
      });
      if (result.cancelled) { notify('Save cancelled.'); return false; }
      p.name = chosen; p.named = true; p.handle = result.handle; p.savedId = state.documentId; p.savedName = chosen;
      paint();
      const saved = result.via === 'download' ? `Saved "${result.name}" to your downloads · reopen it with File ▸ Open Project` : `Saved ${result.name} · ${prepared.steps} ${prepared.steps === 1 ? 'step' : 'steps'}`;
      // The status line shows a note even while a command owns it; the open input is still only in this page (and its recovery copy).
      if (open) notify(`${saved} · the open ${open === 'sketch' ? 'sketch is' : 'command is'} not in the file until you finish it`, 'note', doc, { saved: true });
      else notify(saved, false, doc, { saved: true });
      return true;
    } catch (cause) {
      // Its tab closed while the file was written: a failure about no document (no tab would release it), said once, naming the file.
      if (doc.closed) fail(`Could not save "${file}": ${cause?.message || cause} · its tab is closed`, null);
      else fail(`Could not save the project: ${cause?.message || cause}`, doc, { save: true });
      return false;
    } finally { busy = false; }
  }

  // File ▸ Save a Copy to File (with a store): the project as a file on this computer, through the same pickers as Save had. The
  // document itself is not changed: it stays bound to its store project, saved or unsaved as it was.
  async function saveCopy({ doc = active() } = {}) {
    if (busy) return false;
    if (loading(doc)) { fail('Wait for the project to open before saving a copy.'); return false; }
    busy = true;
    try {
      const p = record(doc);
      const state = doc.editor.state;
      let prepared;
      try { prepared = prepareProject({ features: state.features, metadata: state.metadata, timelinePosition: state.timelinePosition }); }
      catch (cause) { fail(`Could not save a copy: ${cause.message}`, doc); return false; }
      let chosen = p.name;
      if (!pickers()) {
        const typed = await askName({ title: 'Save a copy to a file', action: 'Save', note: 'A copy downloads as a .foundry.json file. The project itself is not changed.', doc, value: p.name });
        if (typed === null) { notify('Save a Copy cancelled.', false, doc); return false; }
        chosen = typed;
      }
      const result = await saveFile({ data: () => prepared.write(p.name), fileName: projectFileName(chosen), mime: 'application/json', description: 'Idea Foundry project', extensions: ['.json'], handle: null, saveAs: true });
      if (result.cancelled) { notify('Save a Copy cancelled.', false, doc); return false; }
      const where = result.via === 'download' ? `"${result.name}" to your downloads` : result.name;
      notify(`Saved a copy of "${p.name}" to ${where} · ${prepared.steps} ${prepared.steps === 1 ? 'step' : 'steps'} · the project itself is not changed${isDirty(doc) ? ' and still has unsaved changes' : ''}`, false, doc);
      return true;
    } catch (cause) {
      fail(`Could not save a copy: ${cause?.message || cause}`, doc);
      return false;
    } finally { busy = false; }
  }

  async function rename() {
    const doc = active();
    if (loading(doc)) { fail('Wait for the project to open before renaming it.'); return false; }
    // A save on its way would put its name back.
    if (record(doc).saving) { fail(`"${record(doc).name}" is being saved: rename it once the save is done`); return false; }
    if (withStore() && record(doc).store) {
      if (busy) return false;
      busy = true;
      try { return await storeSide.rename(doc); } finally { busy = false; }
    }
    const typed = await askName({ title: 'Rename project', action: 'Rename', doc });
    if (typed === null || doc.closed || record(doc).saving) return false;
    const p = record(doc);
    if (typed !== p.name) { p.name = typed; p.handle = null; }
    p.named = true;
    paint();
    notify(`Project named "${p.name}"`);
    return true;
  }

  // Loads `project` into `doc` through the editor's validated load, once that document's engine is ready. Resolves the load result
  // ({ ok, failed } or { ok: false, error }); the project record changes only when it succeeds. `apply(p, doc)` fills the record.
  // `guard()` is asked immediately before the editor loads (after every wait): false leaves the document exactly as it is
  // ({ ok: false, refused: true }), because something was accepted in it, or it changed otherwise, while the project was on its way.
  async function loadInto(doc, project, apply, { guard = null } = {}) {
    const p = record(doc);
    p.incoming = project.name;
    paint();
    try {
      if (!await documents.whenReady(doc)) return { ok: false, error: 'the geometry engine could not start' };
      if (doc.closed) return { ok: false, error: 'its tab was closed', closed: true };
      if (guard && !guard()) return { ok: false, refused: true, error: 'the tab was changed while the project was on its way' };
      const result = await doc.editor.load(project);
      if (doc.closed) return { ok: false, error: 'its tab was closed', closed: true };
      if (!result.ok) return result;
      apply(p, doc);
      if (doc === active()) reset();
      fit(doc);
      return result;
    } finally { p.incoming = null; paint(); }
  }

  // Opens `project` (already validated) in `doc`, or leaves that document as it was.
  async function adopt(doc, project, fromHandle, label) {
    const result = await loadInto(doc, project, (p) => { p.name = project.name; p.named = true; p.handle = fromHandle; p.savedId = doc.editor.state.documentId; p.savedName = p.name; });
    if (result.closed) return false;
    if (!result.ok) { fail(`Could not open ${label}: ${result.error}`, null); return false; } // about the file, not a tab
    const steps = project.features.length;
    // The tab now holds the file as it is on disk: a failed save of what it held before (a reused, untouched tab) is no longer true.
    // A document opened in a tab that is not shown (the user moved on while it loaded) says nothing over the shown one: its tab
    // shows it is open.
    if (doc !== active()) { notify('', false, doc, { saved: true }); return true; }
    // Steps that could not be rebuilt are named by the canvas notice and marked in the timeline (messages.js), not here.
    notify(`Opened "${record(doc).name}" · ${steps} ${steps === 1 ? 'step' : 'steps'}${keptWords(result)}`, false, doc, { saved: true });
    return true;
  }

  // A recovery copy (recovery.js, already validated like a file) loads into `doc` through the same load as Open. It is not on disk,
  // so the project stays unsaved. `saved`: the copy is of a document that was saved in a file (a Ctrl+R / F5 reload of it): it comes
  // back without the unsaved mark. The link to its file does not survive a reload, so the next Save asks which file to save to.
  // `session`: the project store draft session the copy was kept under: the recovered work keeps its draft (store-ui.js).
  // `guard`: as for loadInto (the tab must still be the one the recovery was started in).
  function recover(project, { doc = active(), named: wasNamed = true, saved = false, session = null, guard = null } = {}) {
    return loadInto(doc, project, (p) => { p.name = project.name; p.named = wasNamed; p.handle = null; p.savedId = saved ? doc.editor.state.documentId : null; p.savedName = p.name; if (session) p.session = session; }, { guard });
  }

  // The tab a project comes into (Open, Recover): the active one while it is untouched, else a new one. { doc, created } or null
  // when the open command could not be accepted (the status line says why).
  async function targetTab() {
    const target = await documents.open({ reuse: untouched });
    return target.doc ? target : null;
  }
  // A tab made for a project that then failed to arrive is closed again, back to where the user was.
  async function dropTarget(target) {
    if (target.created && !target.doc.closed && untouched(target.doc)) await documents.close(target.doc);
  }

  // File ▸ Open Project / Ctrl+O: the Projects panel with a store, a project file without one.
  async function open() {
    if (storeSide && storeSide.mode === 'detecting') await storeSide.whenDetected();
    if (withStore()) { if (!busy) await storeSide.showProjects(); return true; }
    return openFile();
  }
  async function openFile() {
    if (busy) return false;
    busy = true;
    let picked, project, target;
    try {
      picked = await pickFile({ description: 'Idea Foundry project', extensions: ['.json'], accept: '.json,.foundry.json,application/json' });
      if (picked.cancelled) return false;
      // The file is already open: its tab is shown instead of a second copy.
      const same = await findOpenFile(documents.list.map((doc) => ({ doc, handle: record(doc).handle })), picked.handle);
      if (same) {
        const switched = await documents.activate(same);
        if (switched.ok) notify(`"${record(same).name}" is already open · showing its tab`);
        return switched.ok;
      }
      try { project = parseProject(await readFileText(picked.file, MAX_PROJECT_BYTES)); }
      catch (cause) { fail(`Could not open ${picked.file.name}: ${cause.message}`, null); return false; }
      target = await targetTab();
      if (!target) return false;
    } catch (cause) {
      fail(`Could not open the project: ${cause?.message || cause}`, null);
      return false;
    } finally { busy = false; }
    // The load runs outside `busy`: a long rebuild in this tab never holds up Save or Open in another one.
    const opened = await adopt(target.doc, project, picked.handle, `"${picked.file.name}"`);
    if (!opened) await dropTarget(target);
    return opened;
  }

  async function newProject() {
    if (busy) return false;
    const target = await documents.open({ reuse: () => false });
    if (!target.doc) return false;
    notify('New empty project');
    return true;
  }

  // Close a tab: with unsaved changes (or an open command's input, or a recovery copy still on its way in) it asks Save / Don't
  // Save / Cancel first. Closing the last tab leaves a fresh Untitled one (document-switching.js).
  async function closeDocument(doc = active()) {
    if (!doc || doc.closed || closing.has(doc) || dialogsOpen()) return false;
    closing.add(doc);
    try {
      const p = record(doc);
      const work = doc === active() ? openWork() : null;
      if (isDirty(doc) || work || doc.restoring) {
        const arriving = Boolean(p.incoming || doc.restoring);
        // A save of it is on its way: another one cannot start until it is done.
        const note = arriving ? 'The project is still being opened: it cannot be saved yet.' : p.saving ? 'It is being saved right now: wait for that save to finish, or close it without saving what changed since.'
          : work ? `The open ${work === 'sketch' ? 'sketch' : 'command'} is not saved; it is cancelled when the tab closes.` : '';
        const answer = await askClose(doc, { canSave: !arriving && !p.saving, note });
        if (answer === 'cancel' || doc.closed) return false;
        if (answer === 'save' && !await save({ doc })) return false;
      }
      await documents.close(doc);
      if (withStore()) await storeSide.closed(doc);
      return true;
    } finally { closing.delete(doc); }
  }
  const step = (delta) => documents.step(delta);

  // ---- Export ----------------------------------------------------------------------------------------------------------
  const nothingBuilt = (exported, what) => new Error(exported.failed.length
    ? `Nothing to export: ${exported.failed.length === 1 ? 'the only step' : 'every step'} failed to rebuild (${exported.failed[0].error}).`
    : `Nothing to export: the model has no ${what}.`);

  // Meshes the complete model at `quality` (the editor is pending meanwhile, so no command can start), then decides with the user
  // what goes into the file. Resolves { exported, names, colors, faceColors, prepared, bodyIds, visibleOnly } or null when the user
  // cancels the check.
  async function prepareExport({ editor, format, quality, bodies = null, what }) {
    const label = `Exporting ${format} · meshing the model at ${describeQuality(quality)}…`;
    notify(label);
    const exported = await editor.exportModel({ quality: { ...quality, ...(bodies ? { bodies } : {}) }, label });
    if (!exported.mesh?.bodies?.length) throw nothingBuilt(exported, what);
    const state = editor.state;
    const { names, colors, faceColors } = nameBodies(exported.mesh, state.metadata);
    const bodyIds = bodies ? selectionBodyIds(exported.mesh, { bodies }) : null;
    const prepared = collectExportBodies(exported.mesh, { names, bodyIds });
    const hidden = bodies ? new Set() : hiddenBodySet(assemblyOf(state.metadata), exported.mesh.bodies.map((body) => body.id));
    const hiddenObjects = prepared.objects.filter((object) => hidden.has(object.id));
    const checks = exportChecks({
      failed: exported.failed.map((step) => ({ name: displayName(state.features, step.id), error: step.error })),
      hidden: hiddenObjects.map(({ id, name }) => ({ id, name })),
      visible: prepared.objects.length - hiddenObjects.length,
      scope: bodies ? 'selection' : 'model',
      rolledBack: state.timelinePosition < state.features.length ? { position: state.timelinePosition, steps: state.features.length } : null,
      leaky: leakyBodies(prepared.objects).map((body) => ({ ...body, hidden: hidden.has(body.id) })),
    });
    let visibleOnly = false;
    // With nothing writable (only open surfaces, say) the file builder explains why; there is nothing to confirm.
    if (checks && prepared.objects.length) {
      const answer = await askChecks(checks, format);
      if (!answer) return null;
      visibleOnly = answer.visibleOnly && hiddenObjects.length > 0;
    }
    const kept = visibleOnly ? prepared.objects.filter((object) => !hidden.has(object.id)).map((object) => object.id) : bodyIds;
    return { exported, names, colors, faceColors, prepared, bodyIds: kept, visibleOnly };
  }

  // An export file kept with the project in the store. Resolves { name, where }, or null after saying why it failed; the file is
  // then saved to this computer instead (a download where the browser has no picker), so the export is not lost. Cancel (the
  // activity's button) stops it, and nothing is saved anywhere.
  async function keepExport(doc, fileName, bytes, format, type = null) {
    try {
      const answer = await storeSide.saveExport(doc, fileName, bytes);
      return { name: answer.name, where: `saved into the Exports of "${record(doc).store?.name ?? record(doc).name}" in the store${answer.created ? '' : ', replacing the file of that name'}` };
    } catch (cause) {
      // Cancel cancels: nothing is written anywhere.
      if (cause?.kind === 'aborted') { notify(`${format} export cancelled · nothing was saved into the store or to a file`); return null; }
      const reason = storeFailureText(cause);
      let saved = null;
      const file = type ?? (format === 'STL' ? { mime: 'model/stl', description: 'STL mesh', extensions: ['.stl'] } : { mime: 'model/3mf', description: '3MF model', extensions: ['.3mf'] });
      try { saved = await saveFile({ data: bytes, fileName, ...file }); } catch { saved = null; }
      fail(saved && !saved.cancelled ? `Could not save ${fileName} into the store: ${reason}. It was saved to this computer instead (${saved.via === 'download' ? 'your downloads' : saved.name}).`
        : `Could not save ${fileName} into the store: ${reason}. Export ${format} again to save it to a file on this computer.`);
      return null;
    }
  }
  const unboundHint = (doc) => (withStore() && !record(doc).store ? ' · save the project to the store first to keep its exports with it' : '');
  // An export file into the store or to this computer (step-export-ui.js). Resolves { name, where?, hint? }, or null when it was
  // cancelled or failed (and said so).
  async function deliverExport({ doc, fileName, bytes, where, format, type }) {
    if (where === 'store') return keepExport(doc, fileName, bytes, format, type);
    const saved = await saveFile({ data: bytes, fileName, mime: type.mime, description: type.description, extensions: type.extensions });
    if (saved.cancelled) { notify(`${format} export cancelled.`); return null; }
    return { name: saved.name, hint: unboundHint(doc) };
  }

  async function exportThreeMF() {
    if (busy) return false;
    const doc = active();
    const { editor } = doc;
    if (!kernelReady(doc)) { fail('The geometry engine is still loading; try again in a moment.'); return false; }
    const now = editor.state;
    if (now.pending || now.draft) { fail('Finish the current command before exporting.'); return false; }
    busy = true;
    sync(now);
    try {
      const choice = await askThreeMFExport(doc);
      if (!choice) { notify('3MF export cancelled.'); return false; }
      const quality = exportQuality(choice.quality);
      const ready = await prepareExport({ editor, format: '3MF', quality, what: 'solid bodies yet' });
      if (!ready) { notify('3MF export cancelled. Nothing was written.'); return false; }
      const { exported, names, colors, faceColors, prepared, bodyIds, visibleOnly } = ready;
      const { name } = record(doc);
      const fileName = projectFileName(name, '.3mf');
      const built = await buildThreeMF(exported.mesh, { title: cleanProjectName(name) || DEFAULT_PROJECT_NAME, names, colors, faceColors, prepared, bodyIds, quality });
      built.failedSteps = exported.failed.length;
      built.visibleOnly = visibleOnly;
      if (choice.where === 'store') {
        const kept = await keepExport(doc, fileName, built.bytes, '3MF');
        if (!kept) return false;
        const text = `${describeExport(built, kept.name)} · ${kept.where}`;
        if (exported.failed.length || built.warnings.length || built.skipped.length) fail(text); else notify(text);
        return true;
      }
      const saved = await saveFile({ data: built.bytes, fileName, mime: 'model/3mf', description: '3MF model', extensions: ['.3mf'] });
      if (saved.cancelled) { notify('3MF export cancelled.'); return false; }
      const text = describeExport(built, saved.name) + unboundHint(doc);
      if (exported.failed.length || built.warnings.length || built.skipped.length) fail(text); else notify(text);
      return true;
    } catch (cause) {
      fail(cause?.message || String(cause));
      return false;
    } finally { busy = false; if (doc === active()) sync(editor.state); }
  }


  async function exportSTL() {
    if (busy) return false;
    const doc = active();
    const { editor } = doc;
    if (!kernelReady(doc)) { fail('The geometry engine is still loading; try again in a moment.'); return false; }
    if (!canRun(doc)) { fail('Finish the current command before exporting.'); return false; }
    busy = true;
    sync(editor.state);
    try {
      const choice = await askStlExport(editor, doc);
      if (!choice) { notify('STL export cancelled.'); return false; }
      const quality = exportQuality(choice.quality);
      // The selection refers to bodies of the model on screen; the export keeps those bodies.
      const picked = choice.scope === 'selection' ? selectionBodyIds(editor.state.mesh, getStlSelection()) : null;
      if (picked && !picked.length) throw new Error('Nothing to export: the selection is not in the model.');
      const ready = await prepareExport({ editor, format: 'STL', quality, bodies: picked, what: 'solid or mesh bodies' });
      if (!ready) { notify('STL export cancelled. Nothing was written.'); return false; }
      const { exported, names, prepared, bodyIds, visibleOnly } = ready;
      const built = buildBinarySTL(exported.mesh, { bodyIds, units: choice.units, names, prepared, quality });
      built.scope = picked ? 'selection' : 'model'; // visible bodies only is still the model, not a selection
      built.failedSteps = exported.failed.length;
      built.visibleOnly = visibleOnly;
      const fileName = stlDownloadName({ projectName: record(doc).name, bodies: built.bodies, scope: built.scope });
      if (choice.where === 'store') {
        const kept = await keepExport(doc, fileName, built.bytes, 'STL');
        if (!kept) return false;
        const text = `${describeStlExport(built, kept.name)} · ${kept.where}`;
        if (exported.failed.length || built.skipped.length || built.warnings.length) fail(text); else notify(text);
        return true;
      }
      const saved = await saveFile({ data: built.bytes, fileName, mime: 'model/stl', description: 'STL mesh', extensions: ['.stl'] });
      if (saved.cancelled) { notify('STL export cancelled.'); return false; }
      const text = describeStlExport(built, saved.name) + unboundHint(doc);
      if (exported.failed.length || built.skipped.length || built.warnings.length) fail(text); else notify(text);
      return true;
    } catch (cause) {
      fail(cause?.message || String(cause));
      return false;
    } finally { busy = false; if (doc === active()) sync(editor.state); }
  }

  async function exportSTEP() {
    if (busy) return false;
    const doc = active();
    const { editor } = doc;
    if (!kernelReady(doc)) { fail('The geometry engine is still loading; try again in a moment.'); return false; }
    if (!canRun(doc)) { fail('Finish the current command before exporting.'); return false; }
    busy = true;
    sync(editor.state);
    try { return await stepExport.run(doc); }
    catch (cause) { fail(cause?.message || String(cause)); return false; }
    finally { busy = false; if (doc === active()) sync(editor.state); }
  }

  // ---- Menu -------------------------------------------------------------------------------------------------------------
  const enabledItems = () => [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')];
  function closeMenu({ focus = false } = {}) {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }
  function openMenu() {
    sync(active().editor.state);
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const rect = button.getBoundingClientRect();
    const place = placePopup(rect, { width: menu.offsetWidth, height: menu.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    Object.assign(menu.style, { left: `${place.left}px`, top: `${place.top}px`, maxHeight: `${place.maxHeight}px` });
  }
  button.addEventListener('click', (event) => { if (menu.hidden) { openMenu(); if (event.detail === 0) enabledItems()[0]?.focus(); } else closeMenu(); });
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (menu.hidden) openMenu();
    const list = enabledItems();
    (event.key === 'ArrowDown' ? list[0] : list.at(-1))?.focus();
  });
  menu.addEventListener('keydown', (event) => {
    const list = enabledItems();
    const at = list.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') list[(at + 1) % list.length]?.focus();
    else if (event.key === 'ArrowUp') list[(at <= 0 ? list.length : at) - 1]?.focus();
    else if (event.key === 'Home') list[0]?.focus();
    else if (event.key === 'End') list.at(-1)?.focus();
    else if (event.key === 'Escape') { closeMenu({ focus: true }); event.stopPropagation(); }
    else if (event.key === 'Tab') { closeMenu(); return; }
    else return;
    event.preventDefault();
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) closeMenu(); });
  const commands = {
    new: newProject, open, save: () => save(), saveAs: () => save({ as: true }), rename, export3mf: exportThreeMF, exportStl: exportSTL, exportStep: exportSTEP,
    next: () => step(1), previous: () => step(-1), close: () => closeDocument(),
    openFile, saveCopy: () => saveCopy(), importFiles: () => { if (withStore()) storeSide.showProjects({ importing: true }); },
  };
  for (const [key, item] of Object.entries(items)) item?.addEventListener('click', () => { closeMenu(); void commands[key](); });

  // ---- Keyboard and page lifetime ---------------------------------------------------------------------------------------
  // Registered before the app's own shortcut handler (keyboard-shortcuts.js), which returns early on Ctrl combinations it does not own.
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openExportDialog()) { event.preventDefault(); event.stopImmediatePropagation(); openExportDialog().close('cancel'); return; }
    if (event.key === 'Escape' && !menu.hidden && !dialog.open && !openExportDialog()) {
      closeMenu({ focus: true });
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || dialogsOpen()) return;
    // Ctrl+Tab / Ctrl+Shift+Tab: the next / previous document, wherever the browser lets the page have them (Chromium usually keeps
    // them for its own tabs; File ▸ Next Document and the palette always work, and either can be given a key of its own).
    if (event.key === 'Tab' && event.ctrlKey && !event.metaKey) {
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) void step(event.shiftKey ? -1 : 1);
      return;
    }
    const key = event.key.toLowerCase();
    if (key !== 's' && key !== 'o') return;
    event.preventDefault(); // the browser's own Save Page / Open File must not fire
    event.stopImmediatePropagation();
    if (event.repeat) return;
    // Any other open dialog (the timeline's, Cancel Sketch's...) owns the keyboard: Ctrl+S and Ctrl+O wait for it to close.
    if (document.querySelector('dialog[open]')) return;
    if (key === 'o') void open();
    else void save({ as: event.shiftKey });
  }, { capture: true });
  // Leaving with unsaved work (or an open command with unaccepted input) asks first, unless Ctrl+R / F5 have just kept it all in a
  // recovery copy that the next start restores. Automated browsers are exempt so test sessions never hang on the prompt.
  window.addEventListener('beforeunload', (event) => {
    const dirty = documents.list.some((doc) => isDirty(doc) || doc.restoring);
    if (!asksBeforeLeaving({ dirty, openWork: openWork(), keyReload, webdriver: Boolean(globalThis.navigator?.webdriver) })) return;
    event.preventDefault();
    event.returnValue = '';
  });

  for (const doc of documents.list) record(doc);
  sync(active().editor.state);
  // What store-ui.js works with: the records, the validated load into a tab, the name prompt and the status line.
  const host = {
    documents, record, isDirty, dirtyFor, loadInto, targetTab, dropTarget, askName, notify, openWork, paint: () => { lastSignature = ''; paint(); },
    saveCopy: (doc) => saveCopy({ doc }), openFile: () => openFile(),
    // The store was found, or found to be absent: the File menu follows at once.
    storeChanged: () => { lastSignature = ''; sync(active().editor.state); },
  };
  return {
    host,
    // The store was found (store-ui.js): Save, Open and Rename use it from now on, and its menu items appear.
    useStore(side) { storeSide = side; lastSignature = ''; sync(active().editor.state); },
    sync, save, open, openFile, saveCopy, newProject, rename, exportThreeMF, exportSTL, exportSTEP, recover, dirtyFor, isDirty, closeDocument, step, targetTab, dropTarget,
    // A document was added (its project record), or one that is not shown changed (its tab).
    attach(doc) { record(doc); paint(); },
    // A document whose project did not arrive (a restore that failed) is a plain Untitled one again.
    forget(doc) { doc.project = projectRecord(doc.editor); paint(); },
    documentChanged() { paint(); },
    nameOf: (doc) => record(doc).name,
    namedOf: (doc) => record(doc).named,
    untouched,
    // The page is about to reload with its unsaved work in a recovery copy (Ctrl+R / F5): the browser's question is skipped.
    leaveWithoutAsking() { keyReload = true; },
    get name() { return record(active()).name; },
    get named() { return record(active()).named; },
    get dirty() { return isDirty(active()); },
    // A document that arrived another way (a library component opened as a new document) names the project.
    setName(next) { const p = record(active()); p.name = cleanProjectName(next) || DEFAULT_PROJECT_NAME; p.named = true; p.handle = null; paint(); },
    get busy() { return busy; },
  };
}
