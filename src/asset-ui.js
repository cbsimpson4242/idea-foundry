import { MESH_DETAIL_PRESETS, meshDetailOf, validateMeshSimplification } from './mesh-convert-settings.js';
import { MESH_CONVERT_FIELDS, MESH_CONVERT_RESULTS } from './mesh-convert-presentation.js';
import { parseSTL } from './mesh-import.js';
import { STL_IMPORT_LIMITS, classifyStlFiles, describeStlImport, featureFromStl, meshNameFromFile } from './stl-transfer.js';
import { FASTENER_FIELDS, FASTENER_KINDS, STL_UNITS, edgeAxis, fastenerDefaults, fastenerName, fastenerProblem, fastenerSpec, meshBounds, round6, stlFeature, summaryRows, toNumber, validateTarget } from './asset-model.js';
import { createWithBodies } from './component-model.js';
import { descriptorSummary, moveToCenter, ownershipAfterReplace, placementMove, referenceFeature, replaceFeature, updateFeature } from './library-model.js';
import { frameOf } from './frames.js';

const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const number = (value) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Insert-menu asset commands over one shared panel: Import STL, Import STEP, Mesh Face Groups, Validate and custom Fasteners.
// Every command is an editor draft (begin + preview) whose OK is one global history step and whose Cancel leaves the document
// untouched. A new component for the new bodies is committed in the SAME apply transaction (see editor.apply metadata).
export function createAssetUI({ editor, container, kernel, viewport, resolveDocument, getSelection, canStart, notify, changed, selectBodies = () => {} }) {
  const panel = document.createElement('section');
  panel.id = 'asset-panel'; panel.hidden = true; panel.tabIndex = -1; panel.setAttribute('role', 'group');
  panel.innerHTML = '<header><h2 id="asset-title"></h2><button type="button" id="asset-close" aria-label="Close">×</button></header><div class="asset-scroll"><div id="asset-fields"></div><p id="asset-message" role="status" aria-live="polite"></p><div id="asset-results"></div></div><footer><button type="button" id="asset-secondary" hidden></button><button type="button" id="asset-repair" hidden>Preview Repair</button><button type="button" id="asset-ok">OK</button><button type="button" id="asset-cancel">Cancel</button></footer>';
  container.append(panel);
  const fileStl = Object.assign(document.createElement('input'), { type: 'file', id: 'asset-file-stl', accept: '.stl,.STL,model/stl,application/sla', hidden: true, multiple: true });
  const fileStep = Object.assign(document.createElement('input'), { type: 'file', id: 'asset-file-step', accept: '.step,.stp,.STEP,.STP,model/step', hidden: true });
  container.append(fileStl, fileStep);
  const overlay = document.createElement('div');
  overlay.id = 'stl-drop-overlay'; overlay.hidden = true; overlay.setAttribute('role', 'status');
  container.append(overlay);
  const $ = (selector) => panel.querySelector(selector);
  const fieldsHost = $('#asset-fields'), message = $('#asset-message'), results = $('#asset-results'), okButton = $('#asset-ok'), secondary = $('#asset-secondary'), repairButton = $('#asset-repair');
  let session = null, serial = 0;

  const state = () => editor.state;
  const acceptedIds = () => state().mesh?.bodies.map(({ id }) => id) ?? [];
  const previewIds = () => (state().previewFeature ? state().previewMesh?.bodies.map(({ id }) => id).filter((id) => !acceptedIds().includes(id)) ?? [] : []);
  const titleOf = { library: 'Local Library Component', stl: 'Import Mesh (STL)', 'stl-batch': 'Import Mesh (STL)', 'stl-drop': 'Import Mesh (STL)', step: 'Import STEP', faces: 'Generate Mesh Face Groups', 'mesh-convert': 'Convert Mesh to Solid', validate: 'Validate', fastener: 'Insert Custom Fastener', overlap: 'Create Components from Overlaps' };

  // ---- session plumbing -------------------------------------------------------------------------
  function open(kind, init = {}) {
    session = { kind, invoker: init.invoker ?? document.activeElement, error: '', began: false, phase: 'ready', component: { create: true, name: '' }, ...init };
    panel.hidden = false;
    panel.setAttribute('aria-label', titleOf[kind]);
    $('#asset-title').textContent = titleOf[kind];
    renderFields();
    renderStatus();
    changed();
    (fieldsHost.querySelector('input:not([readonly]), select') ?? panel).focus?.();
  }
  function close({ restoreFocus = true } = {}) {
    if (!session) return;
    const focus = session.invoker;
    hideOverlay();
    serial++;
    if (session.phase === 'reading') kernel.cancelAnalysis();
    session = null;
    panel.hidden = true;
    fieldsHost.replaceChildren(); results.replaceChildren(); message.textContent = '';
    delete container.dataset.asset;
    changed();
    if (restoreFocus && focus?.isConnected) focus.focus();
  }
  // The session stops owning its draft BEFORE the editor publishes, so the render that follows does not read it as "closed elsewhere".
  function dropDraft() {
    if (!session?.began) return;
    session.began = false;
    if (state().draft) editor.cancel();
  }
  function cancel() {
    if (!session) return false;
    // A batch or drop that is already reading or committing must finish the current file, then stop.
    // Closing here would drop the cancelled flag before the loop can see it.
    if ((session.kind === 'stl-drop' || session.kind === 'stl-batch') && (session.committing || session.busy)) {
      session.cancelled = true;
      session.progress = 'Stopping import…';
      showOverlay(session.progress);
      renderStatus();
      changed();
      return true;
    }
    dropDraft();
    close();
    return true;
  }
  function begin(feature) {
    if (session.began) return Boolean(editor.preview(feature));
    if (!editor.begin(feature)) { session.error = 'Finish the current operation first.'; return false; }
    session.began = true;
    session.feature = { ...feature, id: state().draft.id };
    void editor.preview(session.feature);
    return true;
  }
  function update(feature) {
    if (!session.began) return begin(feature);
    session.feature = { ...feature, id: session.feature.id };
    void editor.preview(session.feature);
    return true;
  }
  async function settle() {
    for (let waited = 0; (state().previewPending || state().pending) && waited < 60000; waited += 25) await sleep(25);
  }
  async function confirm() {
    if (session?.kind === 'stl-batch') return commitBatch();
    if (session?.kind === 'mesh-convert' && (!session.began || session.previewDirty)) return previewMeshConversion();
    if (!session?.began || !state().draft) return false;
    await settle();
    if (state().error || state().pending) { renderStatus(); return false; }
    const kind = session.kind;
    const metadataOptions = {};
    if (kind === 'library' && session.mode !== 'insert') {
      // The component keeps its id and name; pieces beyond the replaced bodies join it, vanished bodies leave its ownership list.
      const accepted = acceptedIds();
      const result = state().previewMesh?.bodies.map(({ id }) => id).filter((id) => session.target.bodies.includes(id) || !accepted.includes(id)) ?? [];
      if (!result.length) { session.error = 'The library geometry produced no body.'; renderStatus(); return false; }
      metadataOptions.metadata = ownershipAfterReplace(state().metadata, session.target.id, { targets: session.target.bodies, created: result, acceptedIds: accepted });
    } else if (kind === 'overlap') {
      // One component per selected overlap: each owns exactly the solids made from that pair.
      const ids = previewIds();
      const expected = session.groups.reduce((sum, group) => sum + group.count, 0);
      if (ids.length !== expected) { session.error = `The kernel made ${ids.length} bodies for ${expected} overlap solids.`; renderStatus(); return false; }
      let metadata = state().metadata, offset = 0;
      for (const group of session.groups) {
        metadata = createWithBodies(metadata, { name: group.name, bodies: ids.slice(offset, offset + group.count) }, [...acceptedIds(), ...ids]).metadata;
        offset += group.count;
      }
      metadataOptions.metadata = metadata;
    } else if (session.component?.create && (['stl', 'step', 'fastener'].includes(kind) || (kind === 'library' && session.mode === 'insert')) && session.feature.id && state().draftIndex === null) {
      const ids = previewIds();
      if (ids.length) {
        const name = session.component.name?.trim() || (kind === 'fastener' ? fastenerName(session.feature.spec) : session.feature.name);
        metadataOptions.metadata = createWithBodies(state().metadata, { name, bodies: ids }, [...acceptedIds(), ...ids]).metadata;
      }
    }
    session.committing = true;
    const ok = await editor.apply(session.feature, metadataOptions);
    if (session) session.committing = false;
    if (ok) close(); else renderStatus();
    return ok;
  }

  // ---- Import STL ---------------------------------------------------------------------------------
  function chooseStl(invoker = document.activeElement) {
    if (session || !canStart()) return false;
    session = { kind: 'chooser', invoker };
    fileStl.value = '';
    // A cancelled chooser must not leave the command half open.
    const reset = () => { if (session?.kind === 'chooser') session = null; };
    window.addEventListener('focus', () => setTimeout(reset, 400), { once: true });
    fileStl.addEventListener('cancel', reset, { once: true });
    fileStl.click();
    return true;
  }
  fileStl.addEventListener('change', async () => {
    const files = [...(fileStl.files ?? [])];
    const invoker = session?.invoker ?? document.activeElement;
    session = null;
    if (!files.length || !canStart()) return;
    if (files.length === 1) {
      const file = files[0];
      const classified = classifyStlFiles(files);
      if (!classified.accepted.length) { notify(describeStlImport({ failed: classified.rejected }), true); return; }
      let buffer;
      try { buffer = await file.arrayBuffer(); }
      catch (error) { notify(`Could not read ${file.name}: ${error.message}`, true); return; }
      if (session || !canStart()) { notify('Finish the current command before importing STL files.', true); return; }
      open('stl', { invoker, file: { name: file.name, buffer, size: file.size }, units: 'mm', angle: '30', name: file.name.replace(/\.[^.]+$/, ''), parsed: null });
      parseAndPreviewStl();
      return;
    }
    await openBatch(files, invoker);
  });
  function parseAndPreviewStl() {
    const angle = toNumber(session.angle);
    try {
      session.parsed = parseSTL(session.file.buffer, { units: session.units });
      session.error = '';
      update_stl(angle);
    } catch (error) {
      session.parsed = null;
      session.error = error.message;
      if (session.began) editor.discardPreview();
    }
    renderStatus();
  }
  function update_stl(angle = toNumber(session.angle)) {
    if (!session.parsed) return;
    try { update(stlFeature(session.parsed, { name: session.name, angle })); session.error = ''; }
    catch (error) { session.error = error.message; if (session.began) editor.discardPreview(); }
  }

  function showOverlay(text) {
    overlay.hidden = false;
    overlay.textContent = text;
  }
  function hideOverlay() {
    overlay.hidden = true;
    overlay.textContent = '';
    delete container.dataset.stlDrop;
  }
  function angleProblem(value) {
    const angle = toNumber(value);
    return Number.isFinite(angle) && angle >= 0 && angle <= 180 ? '' : 'Choose a face-group angle from 0 to 180 degrees.';
  }
  function usedMeshNames() {
    const used = new Set();
    for (const body of state().mesh?.bodies ?? []) if (body.name) used.add(String(body.name).toLowerCase());
    for (const feature of state().features) if (feature?.type === 'mesh' && feature.name) used.add(String(feature.name).toLowerCase());
    return used;
  }
  function isFileDrag(event) {
    return [...(event.dataTransfer?.types ?? [])].includes('Files');
  }
  async function commitFiles(items, { units, angle, component, rejected = [] }) {
    const imported = [];
    const failed = rejected.map((item) => ({ name: item.name, reason: item.reason }));
    const newIds = [];
    let triangles = 0;
    const cancelledAtStart = () => !session || session.cancelled;
    try {
      session.committing = true;
      session.busy = true;
      const used = usedMeshNames();
      for (let index = 0; index < items.length; index += 1) {
        if (cancelledAtStart()) break;
        const item = items[index];
        const label = item.fileName || item.name;
        session.progress = `Importing ${label} (${index + 1} of ${items.length})…`;
        showOverlay(session.progress);
        renderStatus();
        changed();
        let feature;
        try {
          const name = item.featureName || meshNameFromFile(label, used);
          if (item.parsed) feature = stlFeature(item.parsed, { name, angle: toNumber(angle) });
          else {
            const buffer = item.buffer ?? await item.file.arrayBuffer();
            if (cancelledAtStart()) break;
            const remaining = STL_IMPORT_LIMITS.maxTotalTriangles - triangles;
            if (remaining < 1) throw new Error('The import would pass the triangle limit.');
            const built = featureFromStl(buffer, { name, units, angle: toNumber(angle), maxTriangles: Math.min(STL_IMPORT_LIMITS.maxTriangles, remaining) });
            feature = built.feature;
            triangles += built.parsed.triangles.length / 3;
          }
        } catch (error) {
          failed.push({ name: label, reason: error.message });
          continue;
        }
        if (cancelledAtStart()) break;
        if (!editor.begin(feature)) {
          failed.push({ name: feature.name, reason: 'Finish the current operation first.' });
          break;
        }
        const id = state().draft.id;
        const committed = { ...feature, id };
        const metadataOptions = component
          ? { metadata: createWithBodies(state().metadata, { name: feature.name.slice(0, 128), bodies: [id] }, [...acceptedIds(), id]).metadata }
          : {};
        const ok = await editor.apply(committed, metadataOptions);
        if (!ok) {
          const reason = state().error || 'The mesh could not be added.';
          if (state().draft) editor.cancel();
          failed.push({ name: feature.name, reason });
          break;
        }
        imported.push({ name: feature.name, id });
        newIds.push(id);
      }
    } finally {
      const cancelled = Boolean(session?.cancelled);
      const message = describeStlImport({ imported, failed, cancelled, units });
      const restoreFocus = session ? session.kind !== 'stl-drop' : false;
      if (session) close({ restoreFocus });
      if (newIds.length) selectBodies(newIds);
      notify(message, failed.length > 0); // a file that was not imported is a failure (canvas notice)
    }
    return true;
  }
  async function readBatch(classified) {
    const used = usedMeshNames();
    const rows = [];
    let triangles = 0;
    for (const item of classified.accepted) {
      if (!session || session.cancelled) break;
      session.progress = `Reading ${item.name}…`;
      showOverlay(session.progress);
      renderStatus();
      let buffer;
      try { buffer = await item.source.arrayBuffer(); }
      catch (error) {
        rows.push({ name: item.name, fileName: item.name, size: item.size, buffer: null, parsed: null, error: error.message });
        continue;
      }
      if (!session || session.cancelled) break;
      try {
        const remaining = STL_IMPORT_LIMITS.maxTotalTriangles - triangles;
        if (remaining < 1) throw new Error('The import would pass the triangle limit.');
        const name = meshNameFromFile(item.name, used);
        const { parsed } = featureFromStl(buffer, { name, units: session.units, angle: 30, maxTriangles: Math.min(STL_IMPORT_LIMITS.maxTriangles, remaining) });
        triangles += parsed.triangles.length / 3;
        rows.push({ name, fileName: item.name, size: item.size, buffer, parsed, error: '' });
      } catch (error) {
        rows.push({ name: item.name, fileName: item.name, size: item.size, buffer, parsed: null, error: error.message });
      }
    }
    if (!session || session.kind !== 'stl-batch') return;
    session.files = rows;
    session.rejected = classified.rejected;
    session.busy = false;
    session.progress = '';
    hideOverlay();
    if (session.cancelled) { close(); notify('Import cancelled.'); return; }
    renderFields();
    renderStatus();
    changed();
    (fieldsHost.querySelector('select, input:not([readonly])') ?? panel).focus?.();
  }
  async function openBatch(fileList, invoker) {
    const classified = classifyStlFiles([...fileList]);
    session = {
      kind: 'stl-batch', invoker, error: '', began: false, phase: 'ready', busy: true, committing: false, cancelled: false,
      units: 'mm', angle: '30', component: { create: true }, files: [], rejected: classified.rejected, progress: 'Reading STL files…',
    };
    panel.hidden = false;
    panel.setAttribute('aria-label', titleOf['stl-batch']);
    $('#asset-title').textContent = titleOf['stl-batch'];
    showOverlay(session.progress);
    renderFields();
    renderStatus();
    changed();
    await readBatch(classified);
  }
  async function reparseBatch() {
    if (!session || session.kind !== 'stl-batch' || session.busy) return;
    session.busy = true;
    session.progress = 'Updating units…';
    const units = session.units;
    renderStatus();
    showOverlay(session.progress);
    let triangles = 0;
    for (const row of session.files ?? []) {
      if (!session || session.cancelled) break;
      if (!row.buffer) continue;
      try {
        const remaining = STL_IMPORT_LIMITS.maxTotalTriangles - triangles;
        if (remaining < 1) throw new Error('The import would pass the triangle limit.');
        const { parsed } = featureFromStl(row.buffer, { name: row.name, units, angle: 30, maxTriangles: Math.min(STL_IMPORT_LIMITS.maxTriangles, remaining) });
        triangles += parsed.triangles.length / 3;
        row.parsed = parsed;
        row.error = '';
      } catch (error) {
        row.parsed = null;
        row.error = error.message;
      }
    }
    if (!session || session.kind !== 'stl-batch') return;
    session.busy = false;
    session.progress = '';
    hideOverlay();
    if (session.cancelled) { close(); notify('Import cancelled.'); return; }
    renderFields();
    renderStatus();
    changed();
  }
  async function commitBatch() {
    if (!session || session.kind !== 'stl-batch' || session.busy || session.committing) return false;
    const problem = angleProblem(session.angle);
    if (problem) { session.error = problem; renderStatus(); return false; }
    session.error = '';
    const items = (session.files ?? []).filter((row) => row.parsed).map((row) => ({
      name: row.fileName, fileName: row.fileName, featureName: row.name, buffer: row.buffer, parsed: row.parsed,
    }));
    const rejected = [
      ...(session.rejected ?? []),
      ...(session.files ?? []).filter((row) => row.error).map((row) => ({ name: row.fileName, reason: row.error })),
    ];
    if (!items.length) { session.error = 'No STL file could be read.'; renderStatus(); return false; }
    return commitFiles(items, { units: session.units, angle: toNumber(session.angle), component: Boolean(session.component?.create), rejected });
  }
  async function importDropped(fileList) {
    if (session || !canStart()) {
      hideOverlay();
      notify('Finish the current command before importing STL files.', true);
      return;
    }
    let classified;
    try { classified = classifyStlFiles([...fileList]); }
    catch (error) { hideOverlay(); notify(error.message, true); return; }
    session = {
      kind: 'stl-drop', invoker: document.activeElement, error: '', began: false, phase: 'ready', busy: true, committing: true, cancelled: false,
      units: 'mm', progress: 'Importing STL files…', files: [], rejected: [],
    };
    container.dataset.stlDrop = 'active';
    showOverlay('Importing STL files in millimetres…');
    changed();
    if (!classified.accepted.length) {
      const message = describeStlImport({ failed: classified.rejected, units: 'mm' });
      close({ restoreFocus: false });
      notify(message, true);
      return;
    }
    await commitFiles(classified.accepted.map((item) => ({ file: item.source, name: item.name, fileName: item.name })), {
      units: 'mm', angle: 30, component: true, rejected: classified.rejected,
    });
  }
  function installStlDrop() {
    container.addEventListener('dragenter', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (session || !canStart()) return;
      container.dataset.stlDrop = 'hover';
      showOverlay('Drop to import STL in millimetres. No unit dialog.');
    });
    container.addEventListener('dragover', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = session || !canStart() ? 'none' : 'copy';
    });
    container.addEventListener('dragleave', (event) => {
      if (event.relatedTarget && container.contains(event.relatedTarget)) return;
      if (session?.kind === 'stl-drop' || session?.committing) return;
      if (container.dataset.stlDrop === 'hover') hideOverlay();
    });
    container.addEventListener('drop', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      void importDropped(event.dataTransfer?.files ?? []);
    });
    document.addEventListener('dragover', (event) => { if (isFileDrag(event)) event.preventDefault(); });
    document.addEventListener('drop', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (container.contains(event.target)) return;
      notify('Drop STL files on the canvas to import them.');
    });
  }


  // ---- Import STEP --------------------------------------------------------------------------------
  function chooseStep(invoker = document.activeElement) {
    if (session || !canStart()) return false;
    session = { kind: 'chooser', invoker };
    fileStep.value = '';
    const reset = () => { if (session?.kind === 'chooser') session = null; };
    window.addEventListener('focus', () => setTimeout(reset, 400), { once: true });
    fileStep.addEventListener('cancel', reset, { once: true });
    fileStep.click();
    return true;
  }
  fileStep.addEventListener('change', async () => {
    const file = fileStep.files?.[0];
    const invoker = session?.invoker ?? document.activeElement;
    session = null;
    if (!file || !canStart()) return;
    open('step', { invoker, file: { name: file.name }, name: file.name.replace(/\.[^.]+$/, ''), phase: 'reading', summary: null, geometry: null });
    const mine = ++serial;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const answer = await kernel.analyze(resolveDocument(), { op: 'importSTEP', data }, { onProgress: () => {} });
      if (mine !== serial || !session) return;
      session.summary = answer.summary;
      session.geometry = answer.serialized;
      session.phase = 'ready';
      begin({ type: 'import', name: session.name, geometry: [answer.serialized], source: { format: 'STEP', file: file.name } });
    } catch (error) {
      if (mine !== serial || !session) return;
      session.phase = 'error';
      session.error = /cancelled|superseded/i.test(error.message) ? 'STEP import cancelled.' : error.message;
    }
    renderStatus();
  });

  // ---- Local library: insert a reference, replace a component, update to a new revision ----------------------------
  // All three are one `import` feature carrying the serialized BRep and its {id, version} link; ownership changes ride in the same
  // apply, so each is one global Undo step. Replace and Update reuse the component's id and keep its name.
  function libraryFeature() {
    const s = session;
    if (s.mode === 'update') return updateFeature(s.entry, s.chain, s.target.bodies, s.target.name);
    const move = placementMove(s.placement);
    return s.mode === 'replace' ? replaceFeature(s.entry, move, s.target.bodies, s.target.name) : { ...referenceFeature(s.entry, move), name: s.name.trim() || s.entry.name };
  }
  function updateLibrary() {
    try { session.error = ''; update(libraryFeature()); } catch (error) { session.error = error.message; if (session.began) editor.discardPreview(); }
  }
  function startLibrary({ mode, entry, component = null, chain = null, move = null, verified = false, invoker = document.activeElement }) {
    if (session || !canStart()) return false;
    const placement = move ?? moveToCenter([0, 0, 0]);
    open('library', { invoker, mode, entry, target: component, chain, verified, name: entry.name, placement: { t: placement.t.map(String), r: placement.r.map(String) } });
    updateLibrary();
    renderStatus();
    return true;
  }

  // ---- Interference > Create Components ------------------------------------------------------------------
  // The overlap solids come from the exact kernel; they are inserted as ONE imported-geometry step together with one component per
  // selected overlap. The bodies they overlap are not edited.
  function startOverlaps({ geometry, groups, invoker = document.activeElement }) {
    if (session || !canStart() || !geometry.length) return false;
    open('overlap', { invoker, groups, geometry, component: { create: true, name: '' } });
    if (!begin({ type: 'import', name: 'Interference overlaps', geometry, source: { format: 'Interference', pairs: groups.map((group) => group.pair) } })) { session.error = 'Finish the current operation first.'; }
    renderStatus();
    return true;
  }

  // ---- Mesh face groups ----------------------------------------------------------------------------
  function startFaces(invoker = document.activeElement, index = null) {
    if (session || !canStart()) return false;
    const bodies = state().mesh?.bodies ?? [];
    let feature;
    if (index !== null) feature = state().features[index];
    else {
      const [id, ...others] = getSelection();
      const body = bodies.find((item) => item.id === id);
      if (!body || others.length || body.kind !== 'mesh') { notify('Select one imported mesh body, then choose Generate Mesh Face Groups.', true); return false; }
      feature = { type: 'mesh-groups', body: id, angle: body.grouping?.angle ?? 30, connectivityTolerance: 0 };
    }
    open('faces', { invoker, angle: String(feature.angle), tolerance: String(feature.connectivityTolerance ?? 0), body: feature.body });
    if (index !== null) { editor.begin(null, index); session.began = true; session.feature = { ...feature }; void editor.preview(session.feature); } else begin({ ...feature });
    renderStatus();
    return true;
  }
  // Conversion edits the existing body; component ownership stays on that id.
  function startMeshConvert(invoker = document.activeElement, index = null) {
    if (session || !canStart()) return false;
    const feature = index === null ? null : state().features[index];
    const selected = getSelection();
    const body = state().mesh?.bodies.find(item => item.id === (feature?.body ?? selected[0]));
    if (index === null && (selected.length !== 1 || body?.kind !== 'mesh')) {
      notify('Select one imported mesh body, then choose Convert Mesh to Solid.', true); return false;
    }
    if (index !== null && feature?.type !== 'mesh-convert') return false;
    const simplification = feature?.simplification ?? (index === null ? MESH_DETAIL_PRESETS.balanced : undefined);
    open('mesh-convert', { invoker, body: feature?.body ?? body.id, bodyName: body?.name ?? 'Imported mesh',
      feature: feature ? structuredClone(feature) : null, editingIndex: index, detail: meshDetailOf(simplification),
      maxErrorMm: String(simplification?.maxErrorMm ?? 0.05), targetTriangles: String(simplification?.targetTriangles ?? 1500), previewDirty: true });
    renderStatus();
    return true;
  }
  function meshConversionFeature() {
    const s = session;
    const feature = { ...s.feature, type: 'mesh-convert', body: s.body, tolerance: s.feature?.tolerance ?? 1e-6 };
    if (s.detail === 'preserve') delete feature.simplification;
    else {
      feature.simplification = s.detail === 'custom'
        ? { maxErrorMm: toNumber(s.maxErrorMm), targetTriangles: toNumber(s.targetTriangles) }
        : { ...MESH_DETAIL_PRESETS[s.detail] };
      validateMeshSimplification(feature.simplification);
    }
    return feature;
  }
  function previewMeshConversion() {
    if (session?.kind !== 'mesh-convert' || state().pending || state().previewPending) return false;
    try {
      const feature = meshConversionFeature();
      session.error = ''; session.previewDirty = false;
      if (!session.began && session.editingIndex !== null) {
        if (!editor.begin(null,session.editingIndex)) { session.previewDirty = true; return false; }
        session.began = true; session.feature = feature; void editor.preview(feature);
      } else if (!update(feature)) { session.previewDirty = true; renderStatus(); return false; }
      renderStatus(); return true;
    } catch (error) {
      session.error = error.message; session.previewDirty = true;
      if (session.began) editor.discardPreview();
      renderStatus(); return false;
    }
  }
  function dirtyMeshConversion() {
    session.previewDirty = true; session.error = '';
    if (session.began) editor.discardPreview();
  }
  function facesFeature() {
    const angle = toNumber(session.angle), tolerance = toNumber(session.tolerance);
    if (!Number.isFinite(angle) || angle < 0 || angle > 180) throw new Error('Choose a face-group angle from 0 to 180 degrees.');
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('Choose a connectivity tolerance of 0 mm or more.');
    return { type: 'mesh-groups', body: session.body, angle, connectivityTolerance: tolerance };
  }

  // ---- Validate (contextual: one imported BRep body) --------------------------------------------------
  function startValidate(invoker = document.activeElement) {
    if (session || !canStart()) return false;
    const target = validateTarget(getSelection(), state().mesh?.bodies ?? []);
    if (!target.ok) { notify(target.reason, true); return false; }
    open('validate', { invoker, body: target.body, level: 'basic', tolerance: '0.000001', check: null, repair: null, busy: false });
    return true;
  }
  async function runValidate(repair) {
    const tolerance = toNumber(session.tolerance);
    if (!Number.isFinite(tolerance) || tolerance < 1e-7 || tolerance > 1000) { session.error = 'Choose a tolerance between 0.0000001 and 1000 mm.'; renderStatus(); return; }
    dropDraft();
    session.error = ''; session.busy = true; session.repair = repair ? null : session.repair; renderStatus();
    const mine = ++serial;
    try {
      const answer = await kernel.analyze(resolveDocument(), { op: 'validateImported', body: session.body, level: session.level, tolerance, repair });
      if (mine !== serial || !session) return;
      session.busy = false;
      if (repair) {
        session.repair = answer;
        if (answer.changed) begin({ type: 'validate', body: session.body, level: session.level, tolerance });
      } else { session.check = answer; session.repair = null; }
    } catch (error) {
      if (mine !== serial || !session) return;
      session.busy = false;
      session.error = /cancelled|superseded/i.test(error.message) ? 'Validation cancelled.' : error.message;
    }
    renderStatus();
  }

  // ---- Custom fasteners -------------------------------------------------------------------------------
  function startFastener(kind = 'bolt', invoker = document.activeElement, index = null) {
    if (session || !canStart()) return false;
    let texts = fastenerDefaults(kind), name = '';
    if (index !== null) {
      const feature = state().features[index];
      kind = feature.spec.kind;
      texts = { ...fastenerDefaults(kind), ...Object.fromEntries(Object.entries(feature.spec).filter(([key]) => !['origin', 'axis', 'kind', 'hand'].includes(key)).map(([key, value]) => [key, String(value)])),
        origin: (feature.spec.origin ?? [0, 0, 0]).map(String), axis: (feature.spec.axis ?? [0, 0, 1]).map(String), hand: feature.spec.hand ?? 'right' };
      name = feature.name;
    }
    open('fastener', { invoker, fastenerKind: kind, texts, picking: false, name, editing: index });
    if (index !== null) { editor.begin(null, index); session.began = true; session.feature = { ...state().features[index] }; void editor.preview(session.feature); }
    else updateFastener();
    renderStatus();
    return true;
  }
  function updateFastener() {
    const problem = fastenerProblem(session.fastenerKind, session.texts);
    if (problem) { session.error = problem; if (session.began) editor.discardPreview(); return; }
    const { spec } = fastenerSpec(session.fastenerKind, session.texts);
    session.error = '';
    update({ type: 'fastener', name: session.name?.trim() || fastenerName(spec), spec });
  }
  function pickPlacement(event) {
    const edge = viewport.pickEdge(event.clientX, event.clientY, 9);
    let placed = edge ? edgeAxis(edge.points) : null;
    if (!placed) {
      const face = viewport.pickFace(event.clientX, event.clientY);
      if (face?.plane && face.center) placed = { kind: 'face', origin: face.center, axis: frameOf(face.plane).normal };
    }
    if (!placed) { session.error = 'Click a straight edge, a circular hole edge or a flat face.'; renderStatus(); return; }
    session.texts.origin = round6(placed.origin).map(String);
    session.texts.axis = round6(placed.axis).map(String);
    session.placed = placed.kind;
    session.picking = false;
    renderFields(); updateFastener(); renderStatus(); changed();
  }

  // ---- panel rendering ---------------------------------------------------------------------------------
  const row = (label, control) => `<label>${esc(label)}${control}</label>`;
  function componentRow(defaultName) {
    return `<label class="asset-check"><input id="asset-component" type="checkbox" ${session.component.create ? 'checked' : ''}> New component</label>` +
      (session.component.create ? row('Component name', `<input id="asset-component-name" type="text" maxlength="128" value="${esc(session.component.name)}" placeholder="${esc(defaultName)}" aria-label="Component name">`) : '');
  }
  function renderFields() {
    if (!session) return;
    const s = session;
    if (s.kind === 'stl') {
      fieldsHost.innerHTML = row('File', `<input type="text" readonly value="${esc(s.file.name)}" aria-label="File">`) +
        row('Units in file', `<select id="asset-units" aria-label="Units in file">${STL_UNITS.map(([id, text]) => `<option value="${id}" ${id === s.units ? 'selected' : ''}>${text}</option>`).join('')}</select>`) +
        row('Face-group angle (°)', `<input id="asset-angle" type="text" inputmode="decimal" value="${esc(s.angle)}" aria-label="Face-group angle in degrees">`) +
        row('Name', `<input id="asset-name" type="text" maxlength="160" value="${esc(s.name)}" aria-label="Name">`) + componentRow(s.name);
    } else if (s.kind === 'mesh-convert') {
      fieldsHost.innerHTML = MESH_CONVERT_FIELDS;
      $('#asset-convert-body').value = s.bodyName;
      $('#asset-convert-detail').value = s.detail;
      $('#asset-convert-error').value = s.maxErrorMm;
      $('#asset-convert-target').value = s.targetTriangles;
      $('#asset-convert-settings').hidden = s.detail === 'preserve';
      for (const input of [$('#asset-convert-error'),$('#asset-convert-target')]) input.readOnly = s.detail !== 'custom';
    } else if (s.kind === 'stl-batch') {
      const fileRow = (label, detail, bad) => `<li data-state="${bad ? 'error' : 'ok'}"><span>${esc(label)}</span>${detail ? ` <span class="${bad ? 'stl-file-error' : ''}">${esc(detail)}</span>` : ''}</li>`;
      const ready = (s.files ?? []).map((file) => {
        if (file.error || !file.parsed) return fileRow(file.fileName, file.error || 'Could not read this file.', true);
        const size = meshBounds(file.parsed.vertices).size;
        return fileRow(file.name, `${file.parsed.triangles.length / 3} triangles · ${size.map(number).join(' × ')} mm · ${file.parsed.sourceFormat}`, false);
      }).join('');
      const rejected = (s.rejected ?? []).map((file) => fileRow(file.name, file.reason, true)).join('');
      fieldsHost.innerHTML = `<ul id="asset-stl-files" class="asset-list">${ready}${rejected}</ul>` +
        row('Units in file', `<select id="asset-units" aria-label="Units in file">${STL_UNITS.map(([id, text]) => `<option value="${id}" ${id === s.units ? 'selected' : ''}>${text}</option>`).join('')}</select>`) +
        row('Face-group angle (°)', `<input id="asset-angle" type="text" inputmode="decimal" value="${esc(s.angle)}" aria-label="Face-group angle in degrees">`) +
        `<label class="asset-check"><input id="asset-component" type="checkbox" ${s.component.create ? 'checked' : ''}> New component for each file</label>` +
        '<p class="analysis-note">STL files are unitless. Coordinates are scaled into millimetres. Each file is one Undo step.</p>';
    } else if (s.kind === 'step') {
      fieldsHost.innerHTML = row('File', `<input type="text" readonly value="${esc(s.file.name)}" aria-label="File">`) + row('Name', `<input id="asset-name" type="text" maxlength="160" value="${esc(s.name)}" aria-label="Name">`) + componentRow(s.name);
    } else if (s.kind === 'library') {
      const place = ['X', 'Y', 'Z'].map((axis, i) => row('Position ' + axis + ' (mm)', `<input data-place-t="${i}" type="text" inputmode="decimal" value="${esc(s.placement.t[i])}" aria-label="Position ${axis}">`)).join('') +
        ['X', 'Y', 'Z'].map((axis, i) => row('Rotation ' + axis + ' (°)', `<input data-place-r="${i}" type="text" inputmode="decimal" value="${esc(s.placement.r[i])}" aria-label="Rotation ${axis}">`)).join('');
      fieldsHost.innerHTML = `<p><strong>${esc(s.entry.name)}</strong> · version ${s.entry.version} · local library</p><p class="analysis-note">${esc(descriptorSummary(s.entry.descriptor))}</p>` +
        (s.mode === 'insert' ? `<fieldset><legend>Placement of the library origin</legend>${place}</fieldset>` + row('Name', `<input id="asset-name" type="text" maxlength="160" value="${esc(s.name)}" aria-label="Name">`) + componentRow(s.entry.name)
          : s.mode === 'replace' ? `<p>Replace <strong>${esc(s.target.name)}</strong> (${s.target.bodies.length} ${s.target.bodies.length === 1 ? 'body' : 'bodies'}), keeping its name and component.</p><p class="analysis-note" data-fact="placement">${s.verified ? 'Placed by the exact rigid match found in the search.' : 'Not a verified match: the part is centred on the component with the orientation it was stored with. Adjust the placement if needed.'}</p><fieldset><legend>Placement</legend>${place}</fieldset>`
            : `<p>Update <strong>${esc(s.target.name)}</strong> from version ${s.chain.version} to version ${s.entry.version}.</p><p class="analysis-note" data-fact="placement">The recorded placement (${s.chain.transforms.length} rigid ${s.chain.transforms.length === 1 ? 'step' : 'steps'}) is preserved.</p>`);
    } else if (s.kind === 'overlap') {
      fieldsHost.innerHTML = `<p>${s.groups.length} ${s.groups.length === 1 ? 'component' : 'components'} will be created from exact overlap solids:</p><ul class="asset-list">${s.groups.map((group) => `<li>${esc(group.name)} · ${number(group.volume)} mm³</li>`).join('')}</ul><p class="analysis-note">The original bodies are unchanged.</p>`;
    } else if (s.kind === 'faces') {
      fieldsHost.innerHTML = row('Angle (°)', `<input id="asset-angle" type="text" inputmode="decimal" value="${esc(s.angle)}" aria-label="Face-group angle in degrees">`) +
        row('Connectivity tolerance (mm)', `<input id="asset-tolerance" type="text" inputmode="decimal" value="${esc(s.tolerance)}" aria-label="Connectivity tolerance in millimetres">`) +
        '<p class="analysis-note">Triangles whose neighbouring normals differ by less than the angle share a face group. Press Shift+F to show group colors.</p>';
    } else if (s.kind === 'validate') {
      fieldsHost.innerHTML = row('Check level', `<select id="asset-level" aria-label="Check level"><option value="basic" ${s.level === 'basic' ? 'selected' : ''}>Basic (BRepCheck)</option><option value="standard" ${s.level === 'standard' ? 'selected' : ''}>Standard (adds face overlaps and section curves)</option></select>`) +
        row('Tolerance (mm)', `<input id="asset-tolerance" type="text" inputmode="decimal" value="${esc(s.tolerance)}" aria-label="Tolerance in millimetres">`);
    } else if (s.kind === 'fastener') {
      const spec = FASTENER_FIELDS[s.fastenerKind];
      fieldsHost.innerHTML = row('Type', `<select id="asset-kind" aria-label="Fastener type" ${s.editing !== null ? 'disabled' : ''}>${FASTENER_KINDS.map(([id, text]) => `<option value="${id}" ${id === s.fastenerKind ? 'selected' : ''}>${text}</option>`).join('')}</select>`) +
        spec.map((field) => row(field.label + ' (' + field.unit + ')' + (field.optional ? ' · optional' : ''), `<input data-field="${field.key}" type="text" inputmode="decimal" value="${esc(s.texts[field.key] ?? '')}" aria-label="${esc(field.label)}"${field.hint ? ` title="${esc(field.hint)}"` : ''}>`)).join('') +
        row('Thread hand', `<select id="asset-hand" aria-label="Thread hand"><option value="right" ${s.texts.hand === 'right' ? 'selected' : ''}>Right</option><option value="left" ${s.texts.hand === 'left' ? 'selected' : ''}>Left</option></select>`) +
        '<fieldset><legend>Placement</legend>' +
        ['X', 'Y', 'Z'].map((axis, i) => row('Origin ' + axis + ' (mm)', `<input data-origin="${i}" type="text" inputmode="decimal" value="${esc(s.texts.origin[i])}" aria-label="Origin ${axis}">`)).join('') +
        ['X', 'Y', 'Z'].map((axis, i) => row('Axis ' + axis, `<input data-axis="${i}" type="text" inputmode="decimal" value="${esc(s.texts.axis[i])}" aria-label="Axis ${axis}">`)).join('') +
        `<button type="button" id="asset-pick" aria-pressed="${s.picking}">${s.picking ? 'Click an edge or face…' : 'Pick hole, edge or face'}</button>` +
        (s.placed ? `<p class="analysis-note">Placed from a picked ${esc(s.placed === 'circle' ? 'circular edge (hole centre and normal)' : s.placed === 'line' ? 'straight edge' : 'flat face')}.</p>` : '') +
        '</fieldset>' + (s.editing === null ? row('Name', `<input id="asset-name" type="text" maxlength="160" value="${esc(s.name)}" placeholder="Custom ${esc(s.fastenerKind)}" aria-label="Name">`) + componentRow(s.name || 'Custom ' + s.fastenerKind) : '');
    }
  }
  function renderStatus() {
    if (!session) return;
    const s = session, st = state();
    const problem = s.error || (s.began ? st.error : '');
    const busy = s.phase === 'reading' || s.busy || (s.kind === 'mesh-convert' && (st.previewPending || st.pending));
    let text = problem;
    let html = '';
    let ready = s.began && !problem && !busy;
    secondary.hidden = true;
    repairButton.hidden = s.kind !== 'validate';
    if (s.kind === 'validate') repairButton.disabled = Boolean(busy);
    if (s.kind === 'stl-batch' || s.kind === 'stl-drop') {
      const okFiles = (s.files ?? []).filter((row) => row.parsed);
      const skipped = (s.files ?? []).filter((row) => row.error).length + (s.rejected ?? []).length;
      if (busy) text = s.progress || (s.kind === 'stl-drop' ? 'Importing STL files…' : 'Reading STL files…');
      else if (problem) text = problem;
      else if (s.kind === 'stl-batch' && !okFiles.length) text = 'No STL file could be read.';
      else if (s.kind === 'stl-batch') text = `${okFiles.length} ${okFiles.length === 1 ? 'file' : 'files'} ready${skipped ? ` · ${skipped} skipped` : ''}. Each file is one Undo step.`;
      ready = s.kind === 'stl-batch' && !busy && !problem && okFiles.length > 0;
    } else if (busy) text = s.phase === 'reading' ? 'Reading STEP geometry in the exact kernel…' : 'Checking…';
    else if (!problem && s.began && st.previewPending) text = 'Updating preview…';
    if (s.kind === 'stl' && s.parsed) {
      const size = meshBounds(s.parsed.vertices).size;
      const body = st.previewFeature ? st.previewMesh?.bodies.find((item) => item.id === s.feature?.id) : null;
      html = `<dl class="asset-facts"><dt>Format</dt><dd>${esc(s.parsed.sourceFormat)} STL</dd><dt>Triangles</dt><dd data-fact="triangles">${s.parsed.triangles.length / 3}</dd><dt>Size</dt><dd>${size.map(number).join(' × ')} mm</dd>` +
        (body?.grouping ? `<dt>Face groups</dt><dd data-fact="groups">${body.grouping.groupCount}</dd><dt>Boundary edges</dt><dd>${body.grouping.boundaryEdges}</dd><dt>Non-manifold edges</dt><dd>${body.grouping.nonManifoldEdges}</dd><dt>Inconsistent edges</dt><dd>${body.grouping.inconsistentEdges}</dd>` : '') + '</dl>';
    } else if (s.kind === 'step' && s.summary) {
      html = '<dl class="asset-facts">' + summaryRows(s.summary).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('') + '</dl><p class="analysis-note">Units converted by OpenCascade to millimetres.</p>';
      html += previewIds().length ? `<p>${previewIds().length} ${previewIds().length === 1 ? 'body' : 'bodies'} will be inserted.</p>` : '';
    } else if (s.kind === 'mesh-convert') {
      const converted = st.previewFeature ? st.previewMesh?.bodies.find(item => item.id === s.body) : null;
      ready = ready && !s.previewDirty && !st.previewPending && !st.pending && converted?.kind === 'solid';
      if (busy && !problem) text = 'Building solid preview…';
      else if (s.previewDirty && !problem) text = 'Choose detail, then Preview before converting.';
      $('#asset-convert-preview').disabled = Boolean(busy);
      for (const input of fieldsHost.querySelectorAll('input:not([readonly]),select')) input.disabled = Boolean(busy);
      if (ready) {
        text = 'Solid preview ready. Confirm to enable the solid editing tools.';
        html = MESH_CONVERT_RESULTS;
      }
    } else if (s.kind === 'faces') {
      const body = st.previewFeature ? st.previewMesh?.bodies.find((item) => item.id === s.body) : null;
      if (body?.grouping) html = `<dl class="asset-facts"><dt>Face groups</dt><dd data-fact="groups">${body.grouping.groupCount}</dd><dt>Boundary edges</dt><dd>${body.grouping.boundaryEdges}</dd><dt>Non-manifold edges</dt><dd>${body.grouping.nonManifoldEdges}</dd><dt>Inconsistent edges</dt><dd>${body.grouping.inconsistentEdges}</dd></dl>`;
    } else if (s.kind === 'validate') {
      const table = (title, summary) => summary ? `<h3>${title}</h3><dl class="asset-facts">${summaryRows(summary).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>` : '';
      if (s.check) html += table('Check result', s.check.before);
      if (s.repair) html += table('Before repair', s.repair.before) + table('After repair', s.repair.after) + (s.repair.changed ? '' : '<p>No repair was needed; the geometry is unchanged.</p>') +
        (s.repair.diagnostics?.length ? `<p class="analysis-note">${s.repair.diagnostics.map((item) => esc(item.reason)).join('<br>')}</p>` : '');
      secondary.hidden = false; secondary.textContent = 'Check'; secondary.disabled = Boolean(busy);
      ready = Boolean(s.began) && !busy && !problem && Boolean(s.repair?.changed);
      okButton.textContent = 'Apply Repair';
    } else if (s.kind === 'fastener') {
      if (s.picking) text = 'Click a straight edge, a circular hole edge or a flat face.';
      if (!s.began && !problem) ready = false;
    }
    if (s.kind !== 'validate') okButton.textContent = s.kind === 'mesh-convert' ? 'Convert' : s.kind === 'fastener' ? 'Insert' : s.kind === 'faces' ? 'Generate' : s.kind === 'overlap' ? 'Create Components' : s.kind === 'library' ? (s.mode === 'insert' ? 'Insert Reference' : s.mode === 'replace' ? 'Replace Component' : 'Update Component') : 'Import';
    message.textContent = text;
    message.dataset.state = problem ? 'error' : busy ? 'busy' : 'ok';
    results.innerHTML = html;
    if (s.kind === 'mesh-convert' && ready) {
      const body = st.previewMesh.bodies.find(item => item.id === s.body), stats = body.conversion;
      const facts = {
        'input-triangles': number(stats.inputTriangles), 'output-triangles': number(stats.outputTriangles),
        'converted-faces': number(stats.solidFaces), 'converted-volume': number(body.volume) + ' mm³',
        'estimated-error': number(stats.estimatedErrorMm) + ' mm', 'volume-change': number(stats.volumeChangePercent) + '%',
        'conversion-time': number(stats.elapsedMs / 1000) + ' s',
      };
      for (const [key,value] of Object.entries(facts)) results.querySelector(`[data-fact="${key}"]`).textContent = value;
    }
    okButton.disabled = !ready;
    $('#asset-cancel').textContent = busy ? 'Cancel' : 'Cancel';
    container.dataset.asset = JSON.stringify({ kind: s.kind, error: problem, ready, busy: Boolean(busy), began: s.began, ids: previewIds(), draft: st.draft?.id ?? null });
    if (secondary.hidden) delete secondary.dataset.mode;
  }

  // ---- events -----------------------------------------------------------------------------------------------
  fieldsHost.addEventListener('input', (event) => {
    if (!session) return;
    if ((session.kind === 'stl-batch' || session.kind === 'stl-drop') && (session.busy || session.committing)) return;
    const t = event.target, s = session;
    if (s.kind === 'mesh-convert' && ['asset-convert-error','asset-convert-target'].includes(t.id)) {
      s[t.id === 'asset-convert-error' ? 'maxErrorMm' : 'targetTriangles'] = t.value;
      dirtyMeshConversion(); renderStatus(); return;
    }
    if (t.id === 'asset-angle') { s.angle = t.value; if (s.kind === 'stl') update_stl(); else if (s.kind === 'stl-batch') s.error = angleProblem(s.angle); else if (s.kind === 'faces') { try { update(facesFeature()); s.error = ''; } catch (e) { s.error = e.message; editor.discardPreview(); } } }
    else if (t.id === 'asset-tolerance') { s.tolerance = t.value; if (s.kind === 'faces') { try { update(facesFeature()); s.error = ''; } catch (e) { s.error = e.message; editor.discardPreview(); } } }
    else if (t.id === 'asset-name') { s.name = t.value; if (s.kind === 'library') updateLibrary(); else if (s.kind === 'stl') update_stl(); else if (s.kind === 'step' && s.began) update({ ...s.feature, name: t.value.trim() || s.file.name }); else if (s.kind === 'fastener' && s.editing === null) updateFastener(); }
    else if (t.id === 'asset-component-name') s.component.name = t.value;
    else if (t.dataset.placeT !== undefined) { s.placement.t[Number(t.dataset.placeT)] = t.value; updateLibrary(); }
    else if (t.dataset.placeR !== undefined) { s.placement.r[Number(t.dataset.placeR)] = t.value; updateLibrary(); }
    else if (t.dataset.field) { s.texts[t.dataset.field] = t.value; updateFastener(); }
    else if (t.dataset.origin) { s.texts.origin[Number(t.dataset.origin)] = t.value; s.placed = null; updateFastener(); }
    else if (t.dataset.axis) { s.texts.axis[Number(t.dataset.axis)] = t.value; s.placed = null; updateFastener(); }
    renderStatus();
  });
  fieldsHost.addEventListener('change', (event) => {
    if (!session) return;
    if ((session.kind === 'stl-batch' || session.kind === 'stl-drop') && (session.busy || session.committing)) return;
    const t = event.target, s = session;
    if (s.kind === 'mesh-convert' && t.id === 'asset-convert-detail') {
      s.detail = t.value;
      const preset = MESH_DETAIL_PRESETS[s.detail];
      if (preset) { s.maxErrorMm = String(preset.maxErrorMm); s.targetTriangles = String(preset.targetTriangles); }
      dirtyMeshConversion(); renderFields(); renderStatus(); return;
    }
    if (t.id === 'asset-units') { s.units = t.value; if (s.kind === 'stl-batch') void reparseBatch(); else parseAndPreviewStl(); }
    else if (t.id === 'asset-component') { s.component.create = t.checked; renderFields(); }
    else if (t.id === 'asset-level') { s.level = t.value; s.check = null; s.repair = null; dropDraft(); renderStatus(); }
    else if (t.id === 'asset-kind') { s.fastenerKind = t.value; s.texts = { ...fastenerDefaults(t.value), origin: s.texts.origin, axis: s.texts.axis }; renderFields(); updateFastener(); renderStatus(); }
    else if (t.id === 'asset-hand') { s.texts.hand = t.value; updateFastener(); renderStatus(); }
  });
  fieldsHost.addEventListener('click', (event) => {
    if (session?.kind === 'mesh-convert' && event.target.id === 'asset-convert-preview') { previewMeshConversion(); return; }
    if (event.target.id === 'asset-pick') { session.picking = !session.picking; renderFields(); renderStatus(); changed(); }
  });
  secondary.addEventListener('click', () => { if (session?.kind === 'validate') void runValidate(false); });
  okButton.addEventListener('click', () => { void confirm(); });
  $('#asset-cancel').addEventListener('click', () => { cancel(); });
  $('#asset-close').addEventListener('click', () => { cancel(); });
  // Validate has a second explicit step: Preview Repair runs the repair and shows the repaired model for Apply / Cancel.
  repairButton.addEventListener('click', () => { if (session?.kind === 'validate') void runValidate(true); });

  installStlDrop();

  return {
    get active() { return Boolean(session); },
    get picking() { return Boolean(session?.picking); },
    owns: (draft) => Boolean(session?.began && draft && ['mesh', 'import', 'mesh-groups', 'mesh-convert', 'fastener', 'validate'].includes(draft.type)),
    get kind() { return session?.kind ?? null; },
    confirm, cancel, close,
    chooseStl, chooseStep, startFaces, startMeshConvert, startValidate, startFastener, startOverlaps, startLibrary,
    editFeature(index, invoker) {
      const feature = state().features[index];
      if (feature?.type === 'mesh-convert') return startMeshConvert(invoker, index);
      if (feature?.type === 'mesh-groups') return startFaces(invoker, index);
      if (feature?.type === 'fastener') return startFastener(feature.spec.kind, invoker, index);
      notify(feature?.type === 'validate' ? 'A repair is a recorded history step; Undo removes it.' : 'Imported geometry is a recorded history step; Undo removes it.');
      return false;
    },
    pointerDown(event) { if (session?.picking) pickPlacement(event); },
    sync(st, { unavailable = false } = {}) {
      if (!session) return;
      if (unavailable || (session.began && !session.committing && !st.draft && !st.pending)) { close({ restoreFocus: false }); return; }
      renderStatus();
    },
    render: renderStatus,
    // The text its status line shows for this state, the editor's error included (render.js routes messages by it: docs/MESSAGES.md).
    panelMessage(st = state()) { return session && !panel.hidden ? session.error || (session.began ? st.error : '') : ''; },
    // What the status line says: what the panel expects, never a problem. With the panel shown its line says the problem; the
    // sessions without a panel (the file chooser, a canvas drop) report theirs through notify(text, true), the canvas notice
    // (docs/MESSAGES.md).
    statusText() {
      if (!session) return '';
      const s = session;
      if (s.kind === 'mesh-convert' && s.previewDirty) return 'Convert Mesh to Solid · choose detail, then Preview';
      if (s.kind === 'stl-drop' || (s.kind === 'stl-batch' && (s.busy || s.committing))) return s.progress || 'Importing STL…';
      if (s.kind === 'stl-batch') {
        const readyCount = (s.files ?? []).filter((row) => row.parsed).length;
        return `Import Mesh (STL) · ${readyCount} ${readyCount === 1 ? 'file' : 'files'} · Enter: Import · Esc: Cancel`;
      }
      return `${titleOf[s.kind]} · ${(s.phase === 'reading' ? 'reading…' : s.began ? 'preview · Enter: OK · Esc: Cancel' : 'choose options')}`;
    },
    isValidateCandidate: () => validateTarget(getSelection(), state().mesh?.bodies ?? []),
  };
}
