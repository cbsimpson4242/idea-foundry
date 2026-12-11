import { createIndexedLibraryStorage, createLocalLibrary } from './local-library.js';
import { createMiniPreview } from './mini-preview.js';
import { analysisProgressText } from './analysis-progress.js';
import { geometryFeatures, geometryToken } from './timeline-view.js';
import { assemblyOf, componentRows } from './component-model.js';
import { LOCAL_SEARCH_NOTE, STATUS_LABEL, STATUS_ORDER, captureTarget, commonChain, descriptorSummary, eligibleComponents, filterResults, moveFromRigid, moveToCenter, percent, projectsOf, verificationText } from './library-model.js';

const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LAST_PROJECT = 'idea-foundry.library.project';
const bytesOf = (entries) => entries.reduce((sum, entry) => sum + entry.geometry.reduce((n, s) => n + s.length, 0), 0);
const mb = (bytes) => (bytes / 1e6).toFixed(bytes < 1e5 ? 3 : 1) + ' MB';

// The local component library: management (capture, versions, import/export, open in a new tab, insert, update) and Find Similar
// Components. Geometry and descriptors come from the exact worker; this module owns only the browser-side lifecycle and panels.
export function createLibraryUI({ editor, kernel, container, resolveDocument, getMeshBodies, getSelection, getActiveComponent, assetUI, canStart, notify, changed, onNamed = () => {}, storage = () => createIndexedLibraryStorage() }) {
  const state = () => editor.state;
  let libraryPromise = null;
  let libraryError = '';
  // The worker analyses one request at a time and a new request supersedes the previous one, so library validation retries when
  // something else (a retained analysis recompute) got in its way instead of failing the whole library.
  const validateGeometry = async (geometry) => {
    for (let attempt = 0; ; attempt++) {
      try { return await kernel.analyze(resolveDocument(), { op: 'libraryValidate', geometry }); }
      catch (error) { if (attempt < 10 && /superseded/i.test(error.message)) { await sleep(120 * (attempt + 1)); continue; } throw error; }
    }
  };
  const ensure = () => {
    if (!libraryPromise) {
      libraryPromise = createLocalLibrary({ storage: storage(), validateGeometry }).then((lib) => { libraryError = ''; lastLib = lib; lastEntries = lib.list(); lib.subscribe(() => { lastEntries = lib.list(); renderDialog(); renderSimilar(); changed(); }); changed(); return lib; })
        .catch((error) => { libraryPromise = null; libraryError = error.message; renderDialog(); throw error; });
    }
    return libraryPromise;
  };

  // ---- shared helpers ------------------------------------------------------------------------------
  const openUrl = (id, version) => {
    const url = new URL(window.location.href);
    url.search = `?library=${encodeURIComponent(id)}&version=${version}`;
    url.hash = '';
    return url.toString();
  };
  function openInNewTab(id, version) {
    const popup = window.open(openUrl(id, version), '_blank');
    return Boolean(popup);
  }
  // A Browser component row selects the component and its bodies together: then the component itself is the target. Otherwise the
  // selected bodies name their owner.
  const captureContext = () => {
    const selected = getSelection();
    const active = getActiveComponent();
    const row = componentRows(assemblyOf(state().metadata), getMeshBodies().map((body) => body.id)).find((item) => item.id === active);
    if (row && selected.length && selected.length === row.bodies.length && selected.every((id) => row.bodies.includes(id))) return { component: active };
    return selected.length ? { bodies: [...selected] } : { component: active };
  };
  const linked = () => {
    const assembly = assemblyOf(state().metadata);
    const ids = getMeshBodies().map((body) => body.id);
    const rows = componentRows(assembly, ids);
    return rows.map((row) => {
      const bodies = row.directBodies.map((id) => getMeshBodies().find((body) => body.id === id)).filter((body) => body?.link && !body.link.kind); // linked parts (kind 'project') are parts-ui.js's
      return bodies.length ? { component: row.id, name: row.name, bodies, link: bodies[0].link } : null;
    }).filter(Boolean);
  };

  // ---- Library dialog ----------------------------------------------------------------------------------
  const dialog = document.createElement('dialog');
  dialog.id = 'library-dialog';
  dialog.setAttribute('aria-label', 'Component Library');
  dialog.innerHTML = `<header><h2>Component Library</h2><button type="button" id="library-close" aria-label="Close Component Library">×</button></header>
    <div class="library-scroll"><p id="library-note" class="analysis-note"></p>
    <section id="library-capture" aria-label="Add from document"></section>
    <section><h3>Components</h3><ul id="library-list" aria-label="Library components"></ul></section>
    <section><h3>In this document</h3><ul id="library-linked" aria-label="Linked components"></ul></section>
    <section class="library-io"><button type="button" id="library-export">Export…</button><button type="button" id="library-import">Import…</button><input id="library-import-file" type="file" accept=".json,application/json" hidden></section>
    <p id="library-message" role="status" aria-live="polite"></p></div>
    <footer><button type="button" id="library-done">Close</button></footer>`;
  container.append(dialog);
  const $ = (selector) => dialog.querySelector(selector);
  let message = '';
  let busy = false;
  let confirming = null;
  let lastEntries = [];
  const say = (text) => { message = text; $('#library-message').textContent = text; };

  function renderDialog() {
    if (!dialog.open) return;
    const unavailable = !libraryPromise;
    const entries = lastEntries;
    $('#library-note').textContent = libraryError ? `The local library could not be opened: ${libraryError}`
      : unavailable ? 'Opening the local library…' : `Stored in this browser (IndexedDB) · ${entries.length} of 100 components · ${mb(bytesOf(entries))} of 50 MB (latest versions). Nothing leaves this computer.`;
    const target = captureTarget(state().metadata, getMeshBodies(), captureContext());
    const lastProject = localStorage.getItem(LAST_PROJECT) ?? 'Local library';
    const capture = $('#library-capture');
    const keep = { name: capture.querySelector('#library-name')?.value, project: capture.querySelector('#library-project')?.value };
    capture.innerHTML = `<h3>Add from document</h3><p id="library-target" class="analysis-note" data-ok="${target.ok}">${target.ok ? `${esc(target.name)} · ${target.bodies.length} solid ${target.bodies.length === 1 ? 'body' : 'bodies'}` : esc(target.reason)}</p>
      <label>Name<input id="library-name" type="text" maxlength="160" value="${esc(keep.name ?? (target.ok ? target.name : ''))}" aria-label="Library component name"></label>
      <label>Project<input id="library-project" type="text" maxlength="160" value="${esc(keep.project ?? lastProject)}" aria-label="Library project"></label>
      <button type="button" id="library-add" ${target.ok && !busy && !libraryError ? '' : 'disabled'}>Add as New Component</button>`;
    $('#library-list').innerHTML = entries.length ? entries.map((entry) => {
      const versions = lib()?.versions(entry.id) ?? [{ version: entry.version }];
      return `<li data-entry="${esc(entry.id)}"><div class="library-entry-head"><strong>${esc(entry.name)}</strong> <span class="analysis-note">${esc(entry.project)}</span></div>
        <div class="analysis-note">${esc(descriptorSummary(entry.descriptor))}</div>
        <div class="library-entry-actions"><select data-version-for="${esc(entry.id)}" aria-label="Version of ${esc(entry.name)}">${versions.map((v) => `<option value="${v.version}" ${v.version === entry.version ? 'selected' : ''}>v${v.version}</option>`).join('')}</select>
        <button type="button" data-act="insert">Insert Reference…</button><button type="button" data-act="tab">Open in New Tab</button>
        <button type="button" data-act="version" ${target.ok && !busy ? '' : 'disabled'} title="Store the selected component as a new version of ${esc(entry.name)}">New Version from Selection</button>
        <button type="button" data-act="replace" ${target.ok && !busy ? '' : 'disabled'} title="Replace the selected component’s geometry with this library part, keeping the component">Replace Selected</button>
        <button type="button" data-act="delete" data-confirm="${confirming === entry.id}">${confirming === entry.id ? 'Confirm Delete' : 'Delete'}</button></div></li>`;
    }).join('') : '<li class="analysis-note">The library is empty. Select a leaf component and choose Add as New Component.</li>';
    const links = linked();
    $('#library-linked').innerHTML = links.length ? links.map((link) => {
      const entry = entries.find((item) => item.id === link.link.id);
      const latest = entry?.version ?? null;
      const status = !entry ? '<span class="library-missing">Missing source — the document keeps its geometry</span>' : latest > link.link.version ? `<span class="analysis-note">Uses v${link.link.version}; v${latest} is available</span>` : `<span class="analysis-note">Up to date (v${link.link.version})</span>`;
      return `<li data-linked="${esc(link.component)}"><strong>${esc(link.name)}</strong> ← ${esc(entry?.name ?? link.link.id)} ${status} ${entry && latest > link.link.version ? '<button type="button" data-act="update">Update to latest</button>' : ''}</li>`;
    }).join('') : '<li class="analysis-note">No component in this document references the library.</li>';
    $('#library-message').textContent = message;
  }
  const lib = () => lastLib;
  let lastLib = null;
  async function refresh() {
    try { lastLib = await ensure(); lastEntries = lastLib.list(); } catch { lastLib = null; lastEntries = []; }
    renderDialog();
  }
  async function open(invoker = document.activeElement) {
    if (similar || !canStart()) return false;
    dialog._invoker = invoker;
    if (!dialog.open) dialog.showModal();
    say('');
    renderDialog();
    await refresh();
    dialog.querySelector('#library-name')?.focus();
    return true;
  }
  const closeDialog = () => { if (dialog.open) dialog.close(); };
  dialog.addEventListener('close', () => { const focus = dialog._invoker; changed(); if (focus?.isConnected) focus.focus(); });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  $('#library-close').addEventListener('click', closeDialog);
  $('#library-done').addEventListener('click', closeDialog);

  async function addFromDocument(entryId = null) {
    const target = captureTarget(state().metadata, getMeshBodies(), captureContext());
    if (!target.ok) { say(target.reason); renderDialog(); return; }
    const name = $('#library-name').value.trim() || target.name, project = $('#library-project').value.trim() || 'Local library';
    busy = true; say('Reading the exact geometry…'); renderDialog();
    try {
      const library = await ensure();
      const captured = await kernel.analyze(resolveDocument(), { op: 'libraryCapture', bodies: target.bodies, name, project });
      const stored = entryId ? await library.update(entryId, { name, project, geometry: captured.geometry }) : await library.add({ name, project, geometry: captured.geometry });
      localStorage.setItem(LAST_PROJECT, project);
      say(entryId ? `Stored version ${stored.version} of ${stored.name}.` : `Added ${stored.name} (version ${stored.version}).`);
    } catch (error) { say(error.message); }
    busy = false;
    await refresh();
  }
  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-act], #library-add, #library-export, #library-import');
    if (!button) return;
    const item = button.closest('[data-entry]');
    const id = item?.dataset.entry;
    const version = id ? Number(item.querySelector('[data-version-for]').value) : null;
    if (button.id === 'library-add') await addFromDocument();
    else if (button.id === 'library-export') {
      try {
        const text = (await ensure()).export();
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: 'component-library.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        say('Exported the library as versioned JSON.');
      } catch (error) { say(error.message); }
      renderDialog();
    } else if (button.id === 'library-import') $('#library-import-file').click();
    else if (button.dataset.act === 'delete') {
      if (confirming !== id) { confirming = id; renderDialog(); return; }
      confirming = null;
      try { await (await ensure()).remove(id); say('Removed the library entry. Documents that used it keep their geometry.'); } catch (error) { say(error.message); }
      await refresh();
    } else if (button.dataset.act === 'tab') {
      say(openInNewTab(id, version) ? 'Opened a new document from the library entry.' : 'The browser blocked the new tab. Allow pop-ups for this site and try again.'); renderDialog();
    } else if (button.dataset.act === 'version') await addFromDocument(id);
    else if (button.dataset.act === 'insert') {
      const entry = (await ensure()).get(id, version);
      closeDialog();
      assetUI.startLibrary({ mode: 'insert', entry, invoker: dialog._invoker });
    } else if (button.dataset.act === 'replace') {
      const target = captureTarget(state().metadata, getMeshBodies(), captureContext());
      if (!target.ok) { say(target.reason); renderDialog(); return; }
      busy = true; say('Reading the component’s exact centre…'); renderDialog();
      try {
        const library = await ensure();
        const entry = library.get(id, version);
        const probe = await kernel.analyze(resolveDocument(), { op: 'libraryCapture', bodies: target.bodies, name: target.name, project: 'probe' });
        busy = false;
        closeDialog();
        assetUI.startLibrary({ mode: 'replace', entry, component: { id: target.component, name: target.name, bodies: target.bodies }, move: moveToCenter(probe.sourceCenter), verified: false, invoker: dialog._invoker });
      } catch (error) { busy = false; say(error.message); renderDialog(); }
    } else if (button.dataset.act === 'update') {
      const link = linked().find((item) => item.component === button.closest('[data-linked]').dataset.linked);
      try {
        const chain = commonChain(link.bodies);
        const latest = (await ensure()).get(chain.id);
        closeDialog();
        assetUI.startLibrary({ mode: 'update', entry: latest, chain, component: { id: link.component, name: link.name, bodies: link.bodies.map((body) => body.id) }, invoker: dialog._invoker });
      } catch (error) { say(error.message); renderDialog(); }
    }
  });
  dialog.addEventListener('change', (event) => { if (event.target.matches('[data-version-for]')) confirming = null; });
  $('#library-import-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    busy = true; say('Validating every component in the file…'); renderDialog();
    try { const count = await (await ensure()).import(await file.text()); say(`Imported ${count} ${count === 1 ? 'component' : 'components'}.`); }
    catch (error) { say(`Import refused; the library is unchanged. ${error.message}`); }
    busy = false;
    await refresh();
  });

  // ---- Open a library record as a new document (the page was opened with ?library=<id>&version=<n>) ----------------
  async function openFromUrl(params) {
    const id = params.get('library'), version = Number(params.get('version'));
    if (!id) return false;
    try {
      const library = await ensure();
      const entry = library.get(id, Number.isSafeInteger(version) && version > 0 ? version : undefined);
      const feature = { type: 'import', name: entry.name, geometry: [...entry.geometry], link: { id: entry.id, version: entry.version }, source: { format: 'Local library', id: entry.id, version: entry.version } };
      if (!editor.begin(feature)) throw new Error('The editor is busy.');
      const draftId = editor.state.draft.id;
      await editor.preview({ ...feature, id: draftId });
      const ids = editor.state.previewMesh?.bodies.map((body) => body.id) ?? [];
      if (editor.state.error || !ids.length) throw new Error(editor.state.error || 'The library geometry produced no body.');
      const { createWithBodies } = await import('./component-model.js');
      const metadata = createWithBodies(editor.state.metadata, { name: entry.name, bodies: ids }, ids).metadata;
      if (!(await editor.apply({ ...feature, id: draftId }, { metadata }))) throw new Error(editor.state.error || 'The library geometry could not be opened.');
      onNamed(`${entry.name} v${entry.version}`);
      notify(`Opened ${entry.name} v${entry.version} from the local library as a new document.`);
      return true;
    } catch (error) {
      editor.cancel();
      notify(`Could not open the library component: ${error.message}`, true);
      return false;
    }
  }

  // ---- Find Similar Components -----------------------------------------------------------------------------
  const panel = document.createElement('section');
  panel.id = 'similar-panel'; panel.hidden = true; panel.tabIndex = -1; panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', 'Find Similar Components');
  panel.innerHTML = `<header><h2>Find Similar Components</h2><button type="button" id="similar-close" aria-label="Close Find Similar Components">×</button></header>
    <div class="similar-scroll"><p class="analysis-note" id="similar-note"></p><div id="similar-query"></div><p id="similar-message" role="status" aria-live="polite"></p><div id="similar-filters"></div><ul id="similar-results" aria-label="Similar components"></ul><div id="similar-detail"></div></div>
    <footer><button type="button" id="similar-search">Search</button><button type="button" id="similar-cancel">Close</button></footer>`;
  container.append(panel);
  const p$ = (selector) => panel.querySelector(selector);
  let similar = null;
  let serial = 0;
  let preview = null;
  const previews = new Map();
  const queryState = () => geometryFeatures(state());
  const queryBodies = () => (similar.query.component ? (componentRows(assemblyOf(state().metadata), getMeshBodies().map((b) => b.id)).find((row) => row.id === similar.query.component)?.bodies ?? []) : similar.query.bodies);

  function renderSimilar() {
    if (!similar) { panel.hidden = true; return; }
    panel.hidden = false;
    p$('#similar-note').textContent = LOCAL_SEARCH_NOTE;
    const eligible = eligibleComponents(state().metadata, getMeshBodies());
    const bodies = getMeshBodies().filter((body) => !body.fastener && (!body.kind || body.kind === 'solid')).map((body) => body.id);
    p$('#similar-query').innerHTML = `<label>Search with<select id="similar-component" aria-label="Component to search with"><option value="">Selected bodies</option>${eligible.map((item) => `<option value="${esc(item.id)}" ${similar.query.component === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>` +
      (similar.query.component ? '' : `<fieldset><legend>Bodies</legend>${bodies.map((id) => `<label class="analysis-body-choice"><input type="checkbox" data-body="${esc(id)}" ${similar.query.bodies.includes(id) ? 'checked' : ''}> ${esc(similar.names(id))}</label>`).join('')}</fieldset>`);
    p$('#similar-message').textContent = similar.message ?? '';
    p$('#similar-message').dataset.state = similar.error ? 'error' : '';
    const search = p$('#similar-search');
    search.disabled = similar.busy || !queryBodies().length;
    search.textContent = similar.busy ? 'Searching…' : 'Search';
    p$('#similar-cancel').textContent = similar.busy ? 'Cancel' : 'Close';
    const results = similar.results;
    const filters = p$('#similar-filters');
    if (!results) { filters.innerHTML = ''; p$('#similar-results').innerHTML = ''; p$('#similar-detail').innerHTML = ''; container.dataset.similar = JSON.stringify({ busy: Boolean(similar.busy), results: null, error: similar.error ?? '' }); return; }
    const f = similar.filters;
    const projects = projectsOf(results.results);
    const keepFocus = document.activeElement?.id;
    filters.innerHTML = `<fieldset><legend>Filter</legend><label>Name<input id="similar-filter-name" type="text" value="${esc(f.name)}" aria-label="Filter by name"></label>
      <label>Project<select id="similar-filter-project" aria-label="Filter by project"><option value="">All projects</option>${projects.map((p) => `<option ${p === f.project ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label>Type<select id="similar-filter-type" aria-label="Filter by type"><option value="">All</option><option value="library" ${f.type === 'library' ? 'selected' : ''}>Current local library</option></select></label>
      <div class="similar-status">${STATUS_ORDER.map((s) => `<label><input type="checkbox" data-status="${s}" ${f.statuses.includes(s) ? 'checked' : ''}> ${STATUS_LABEL[s]}</label>`).join('')}</div></fieldset>`;
    if (keepFocus === 'similar-filter-name') { const input = p$('#similar-filter-name'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    const shown = filterResults(results.results, f);
    p$('#similar-results').innerHTML = shown.length ? shown.map((r) => `<li><button type="button" class="similar-row" data-result="${esc(r.id)}@${r.version}" data-status="${r.status}" aria-pressed="${similar.selected === r.id + '@' + r.version}"><strong>${esc(r.name)}</strong> v${r.version} · ${esc(r.project)}<br>${STATUS_LABEL[r.status]} · score ${percent(r.score)} (shape ${percent(r.shapeScore)}, size ${percent(r.sizeScore)})</button></li>`).join('')
      : `<li class="analysis-note">${results.results.length ? 'No result matches these filters.' : `No similar components were found among ${results.checked} checked.`}</li>`;
    const picked = results.results.find((r) => r.id + '@' + r.version === similar.selected);
    p$('#similar-detail').innerHTML = (results.errors.length ? `<p class="stack-issue">${results.errors.length} library ${results.errors.length === 1 ? 'entry' : 'entries'} could not be checked: ${results.errors.map((e) => esc(e.error)).join('; ')}</p>` : '') +
      `<p class="analysis-note" data-fact="method">${esc(results.method)} · ${results.checked} checked</p>` + (picked ? `<div class="similar-picked" data-picked="${esc(picked.id)}"><h3>${esc(picked.name)} v${picked.version}</h3><p data-fact="verification">${esc(verificationText(picked.verification))}</p><p class="analysis-note">${esc(descriptorSummary(picked.descriptor))}</p><div id="similar-preview"></div>
      <div class="library-entry-actions"><button type="button" data-similar-action="tab">Open in New Tab</button><button type="button" data-similar-action="insert">Insert Reference…</button><button type="button" data-similar-action="replace" ${similar.query.component ? '' : 'disabled'} title="${similar.query.component ? 'Replace this component’s geometry with the library revision' : 'Search with a component to replace it'}">Replace Selected Component</button></div></div>` : '');
    const holder = p$('#similar-preview');
    if (holder && preview?.canvas) { holder.append(preview.canvas); preview.redraw(); }
    container.dataset.similar = JSON.stringify({ busy: Boolean(similar.busy), error: similar.error ?? '', checked: results.checked, method: results.method, results: shown.map((r) => ({ id: r.id, version: r.version, name: r.name, status: r.status, score: r.score })), selected: similar.selected });
  }
  function startSimilar(invoker = document.activeElement) {
    if (similar || !canStart()) return false;
    const selection = getSelection();
    const target = captureTarget(state().metadata, getMeshBodies(), captureContext());
    const names = (id) => `Body${getMeshBodies().findIndex((body) => body.id === id) + 1}`;
    similar = { invoker, query: { component: target.ok ? target.component : null, bodies: selection.filter((id) => getMeshBodies().find((b) => b.id === id && !b.fastener && (!b.kind || b.kind === 'solid'))) }, results: null, selected: null, busy: false, message: '', error: false, names,
      filters: { name: '', project: '', type: '', statuses: [...STATUS_ORDER] }, documentKey: geometryToken(state()) };
    preview ??= createMiniPreview(document.createElement('div'));
    renderSimilar(); changed();
    panel.focus();
    void ensure().then(() => renderSimilar()).catch((error) => { if (similar) { similar.message = `The local library could not be opened: ${error.message}`; similar.error = true; renderSimilar(); } });
    return true;
  }
  function closeSimilar({ restoreFocus = true } = {}) {
    if (!similar) return false;
    const focus = similar.invoker;
    serial++;
    if (similar.busy) kernel.cancelAnalysis();
    similar = null;
    preview?.clear();
    panel.hidden = true;
    delete container.dataset.similar;
    changed();
    if (restoreFocus && focus?.isConnected) focus.focus();
    return true;
  }
  async function search() {
    if (!similar || similar.busy) return;
    const bodies = queryBodies();
    if (!bodies.length) { similar.message = 'Choose a component or bodies to search with.'; similar.error = true; renderSimilar(); return; }
    similar.busy = true; similar.error = false; similar.message = 'Opening the local library…'; similar.results = null; similar.selected = null; renderSimilar();
    const mine = ++serial;
    try {
      const library = await ensure();
      const entries = library.list();
      if (!entries.length) { similar.busy = false; similar.message = 'The local library is empty. Add a component from Insert > Component Library first.'; similar.error = true; renderSimilar(); return; }
      similar.message = `Comparing with ${entries.length} local ${entries.length === 1 ? 'component' : 'components'}…`; renderSimilar();
      const answer = await kernel.analyze(resolveDocument(), { op: 'librarySearch', bodies, entries }, { onProgress(update) { if (mine === serial && similar) { similar.message = update.phase === 'localSimilarity' && update.total ? `Checked ${update.current} of ${update.total} library components…` : analysisProgressText(update); p$('#similar-message').textContent = similar.message; } } });
      if (mine !== serial || !similar) return;
      similar.results = answer;
      similar.busy = false;
      similar.message = answer.results.length ? `${answer.results.length} ${answer.results.length === 1 ? 'result' : 'results'}` : '';
    } catch (error) {
      if (mine !== serial || !similar) return;
      similar.busy = false;
      similar.error = !/cancelled|superseded/i.test(error.message);
      similar.message = /cancelled|superseded/i.test(error.message) ? 'Search cancelled.' : error.message;
    }
    renderSimilar();
  }
  async function showPreview(key) {
    const [id, version] = key.split('@');
    const entry = (await ensure()).get(id, Number(version));
    let mesh = previews.get(key);
    if (!mesh) {
      const answer = await kernel.analyze(resolveDocument(), { op: 'libraryPreview', geometry: entry.geometry });
      mesh = answer.mesh; previews.set(key, mesh);
      if (previews.size > 12) previews.delete(previews.keys().next().value);
    }
    if (similar?.selected !== key) return;
    preview.show(mesh);
    renderSimilar();
  }
  panel.addEventListener('click', async (event) => {
    const row = event.target.closest('[data-result]');
    if (row && similar) {
      similar.selected = similar.selected === row.dataset.result ? null : row.dataset.result;
      renderSimilar();
      if (similar.selected) { try { await showPreview(similar.selected); } catch (error) { if (similar) { similar.message = error.message; similar.error = true; renderSimilar(); } } }
      return;
    }
    const act = event.target.closest('[data-similar-action]');
    if (!act || !similar) return;
    const result = similar.results.results.find((r) => r.id + '@' + r.version === similar.selected);
    if (!result) return;
    const library = await ensure();
    const entry = library.get(result.id, result.version);
    if (act.dataset.similarAction === 'tab') { similar.message = openInNewTab(result.id, result.version) ? 'Opened a new document from the library entry.' : 'The browser blocked the new tab. Allow pop-ups and try again.'; renderSimilar(); return; }
    const invoker = similar.invoker;
    const query = similar.results.query;
    const owner = similar.query.component;
    const component = owner ? { id: owner, name: componentRows(assemblyOf(state().metadata), getMeshBodies().map((b) => b.id)).find((r) => r.id === owner)?.name ?? owner, bodies: queryBodies() } : null;
    closeSimilar({ restoreFocus: false });
    if (act.dataset.similarAction === 'insert') assetUI.startLibrary({ mode: 'insert', entry, invoker });
    else if (component) {
      const v = result.verification;
      const move = v?.duplicate ? moveFromRigid({ rotation: v.rotation, from: v.from, to: v.to }) : moveToCenter(query.center);
      assetUI.startLibrary({ mode: 'replace', entry, component, move, verified: Boolean(v?.duplicate), invoker });
    }
  });
  panel.addEventListener('change', (event) => {
    if (!similar) return;
    const t = event.target;
    if (t.id === 'similar-component') { similar.query.component = t.value || null; similar.results = null; renderSimilar(); }
    else if (t.dataset.body) { similar.query.bodies = t.checked ? [...similar.query.bodies, t.dataset.body] : similar.query.bodies.filter((id) => id !== t.dataset.body); similar.results = null; renderSimilar(); }
    else if (t.dataset.status) { const set = new Set(similar.filters.statuses); t.checked ? set.add(t.dataset.status) : set.delete(t.dataset.status); similar.filters.statuses = STATUS_ORDER.filter((s) => set.has(s)); renderSimilar(); }
    else if (t.id === 'similar-filter-project') { similar.filters.project = t.value; renderSimilar(); }
    else if (t.id === 'similar-filter-type') { similar.filters.type = t.value; renderSimilar(); }
  });
  panel.addEventListener('input', (event) => { if (similar && event.target.id === 'similar-filter-name') { similar.filters.name = event.target.value; renderSimilar(); } });
  p$('#similar-search').addEventListener('click', () => { void search(); });
  p$('#similar-cancel').addEventListener('click', () => closeSimilar());
  p$('#similar-close').addEventListener('click', () => closeSimilar());

  return {
    open, closeDialog, openFromUrl, startSimilar, closeSimilar, openInNewTab, ensure, linked,
    // 'ok' | 'missing' | 'unknown' (the library has not been opened yet): whether a document link still has its source.
    linkStatus(link) { if (!lastLib) return 'unknown'; return lastEntries.some((entry) => entry.id === link.id) ? 'ok' : 'missing'; },
    get active() { return Boolean(similar) || dialog.open; },
    get dialogOpen() { return dialog.open; },
    // The document changed under a search: its results describe geometry that is gone.
    sync(st, { unavailable = false } = {}) {
      if (!similar) return;
      if (unavailable) { closeSimilar({ restoreFocus: false }); return; }
      const key = geometryToken(st);
      if (key !== similar.documentKey) { similar.documentKey = key; serial++; if (similar.busy) kernel.cancelAnalysis(); similar.busy = false; if (similar.results) { similar.results = null; similar.selected = null; similar.message = 'The document changed; search again.'; } renderSimilar(); }
    },
    key(event) {
      if (similar && event.key === 'Escape') { closeSimilar(); event.preventDefault(); return true; }
      return false;
    },
    selectedBodies: () => (similar ? queryBodies() : []),
    statusText: () => (similar ? 'Find Similar Components · local library search · Esc: Close' : 'Component Library · stored in this browser'),
  };
}
