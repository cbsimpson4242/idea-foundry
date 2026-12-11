// The Projects panel: the project store's projects, the way Autodesk Fusion's data panel lists a project's designs. File ▸ Open
// Project and Ctrl+O open it while there is a store (store-ui.js); without one they open a file, as before.
//
// Three views: Projects (every project, newest save first or by name, filtered as you type), Unsaved work (drafts of projects that
// were never saved, from any computer) and Deleted (Deleted Projects, to restore from; nothing there is destroyed). The selected
// project shows its details, its earlier saves (open one as a copy, or make it the newest), its unsaved work from other sessions
// (each draft: whose, when, the save it was edited from; open it as a copy, or discard it after asking; one edited from an older
// save than the latest is never offered in place of the project, so this is where it is found) and its exports (download links).
// Import Files brings several .foundry.json files in at once. The foot of the panel says how the store is (reachable, the backup
// copy) and this computer's name, which can be changed there. The list refreshes itself from the change feed while the panel is
// open.
//
// `pick()` uses the same panel to choose a project for another command (a later linked-parts command inserts one store project into
// another): it resolves the chosen project's summary, or null when the panel is closed, and opens nothing.
//
// Keyboard: the search field has focus first; arrows, Page Up/Down, Home and End move the selection (from the field or the list),
// Enter opens the selected project, Escape closes the panel and focus returns where it was.
import { cleanProjectName } from './project.js';
import { SORTS, backupMark, draftLine, exactTime, heldProject, formatBytes, keptSelection, panelRows, problemLines, projectLine, projectSummary, relativeTime, stepSelection, storeStateLine, storeFailure } from './store-model.js';
import { pickFiles } from './file-io.js';
import { askInTurn } from './dialog-queue.js';

const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIEWS = [['projects', 'Projects'], ['unsaved', 'Unsaved work'], ['deleted', 'Deleted']];
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// `store`: store-ui.js. `now()`: the clock (for "5 minutes ago").
export function createStorePanel({ store, now = () => Date.now() }) {
  const client = store.client;
  const dialog = document.createElement('dialog');
  dialog.id = 'projects-panel';
  // The view tabs name the panel (Projects, Unsaved work, Deleted); the heading is shown only while the panel chooses a project for
  // another command (pick), where it says what for.
  dialog.setAttribute('aria-label', 'Projects');
  dialog.innerHTML = '<header><h2 hidden></h2><div class="projects-views" role="tablist" aria-label="What to show">'
    + VIEWS.map(([id, label]) => `<button type="button" role="tab" data-view="${id}" aria-selected="false">${label}</button>`).join('')
    + '</div><button type="button" class="projects-close" aria-label="Close" title="Close (Esc)">×</button></header>'
    + '<div class="projects-toolbar"><input id="projects-search" type="search" placeholder="Search by name or computer" aria-label="Search projects" autocomplete="off" spellcheck="false">'
    + `<label>Sort<select id="projects-sort" aria-label="Sort">${SORTS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>`
    + '<button type="button" id="projects-import" title="Bring .foundry.json project files from this computer into the store; each becomes a project">Import Files…</button></div>'
    + '<div class="projects-body"><ul id="projects-list" role="listbox" aria-label="Projects" tabindex="-1"></ul><section id="projects-detail" aria-live="polite"></section></div>'
    + '<footer><span><span id="projects-store-state"></span> <button type="button" id="projects-problems" hidden title="What the store reported">Show problems</button></span><span class="projects-machine">This computer: <b id="projects-machine"></b> <button type="button" id="projects-machine-edit">Change…</button></span></footer>';
  document.body.append(dialog);
  const search = dialog.querySelector('#projects-search');
  const sortField = dialog.querySelector('#projects-sort');
  const list = dialog.querySelector('#projects-list');
  const detail = dialog.querySelector('#projects-detail');
  const stateLine = dialog.querySelector('#projects-store-state');
  const machineLabel = dialog.querySelector('#projects-machine');

  // A small name prompt of the panel's own (Rename, Duplicate).
  const nameDialog = document.createElement('dialog');
  nameDialog.id = 'projects-name-dialog';
  nameDialog.className = 'store-dialog';
  nameDialog.innerHTML = '<form method="dialog"><h2></h2><label>Project name<input id="projects-name-field" type="text" maxlength="80" autocomplete="off" spellcheck="false"></label><p class="muted"></p>'
    + '<footer><button type="submit" value="ok" class="primary" id="projects-name-ok"></button><button type="button" id="projects-name-cancel">Cancel</button></footer></form>';
  document.body.append(nameDialog);
  nameDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  nameDialog.querySelector('#projects-name-cancel').addEventListener('click', () => nameDialog.close('cancel'));
  const askName = (options) => askInTurn(() => showName(options));
  const showName = ({ title, action, value, note = '' }) => new Promise((resolve) => {
    nameDialog.querySelector('h2').textContent = title;
    nameDialog.querySelector('#projects-name-ok').textContent = action;
    nameDialog.querySelector('p').textContent = note;
    const field = nameDialog.querySelector('#projects-name-field');
    field.value = value;
    const done = () => { nameDialog.removeEventListener('close', done); resolve(nameDialog.returnValue === 'ok' ? (cleanProjectName(field.value) || null) : null); };
    nameDialog.addEventListener('close', done);
    nameDialog.returnValue = '';
    nameDialog.showModal();
    field.focus();
    field.select();
  });

  let view = 'projects', sort = 'saved', query = '';
  let data = { projects: [], unsaved: [], deleted: [] };
  let loaded = { projects: false, unsaved: false, deleted: false };
  let loadError = null;
  let rows = [], selected = null, selectedIndex = 0;
  let saves = new Map(); // project id -> { saves, error } (the selected project's earlier saves, loaded when asked for)
  let exportsOf = new Map(); // project id -> { exports, error }
  let draftsOf = new Map(); // project id -> { drafts, error } (unsaved work from other sessions)
  let showSaves = false;
  let showProblems = false;
  let importResults = null;
  let refreshTimer = null, loading = null;
  let before = null; // the element focused before the panel opened
  let picking = null; // { resolve, title, exclude, note } while the panel chooses a project for a caller instead of opening it
  let parts = null; // parts-ui.js (linked parts): Uses / Used in, Insert into the open project, the delete warning
  let linksOf = new Map(); // project id -> { uses, usedIn } | { error }

  const rowsFor = () => {
    if (view === 'unsaved') return panelRows(data.unsaved, { query, sort, time: 'savedAt' });
    if (view === 'deleted') return panelRows(data.deleted, { query, sort, time: 'deletedAt' });
    // Choosing a part to insert: the open project itself is not offered.
    return panelRows(picking?.exclude?.length ? data.projects.filter((row) => !picking.exclude.includes(row.id)) : data.projects, { query, sort });
  };
  const selectedRow = () => rows.find((row) => row.id === selected) ?? null;

  async function load(which = view) {
    const run = (async () => {
      try {
        if (which === 'projects') data.projects = await client.list();
        else if (which === 'deleted') data.deleted = await client.listDeleted();
        else {
          const own = store.ownSessions();
          data.unsaved = (await client.drafts(null)).filter((draft) => !own.has(draft.session)).map((draft) => ({ ...draft, id: draft.session, name: draft.name || 'Untitled' }));
        }
        loaded[which] = true;
        loadError = null;
        store.noteSuccess();
      } catch (error) {
        loadError = error;
        store.noteFailure(error);
      }
    })();
    loading = run;
    await run;
    if (loading === run) loading = null;
    render();
  }
  function refresh() {
    if (!dialog.open) return;
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { refreshTimer = null; void load(view); }, 250);
  }

  // ---- Drawing ----------------------------------------------------------------------------------------------------------------
  function render() {
    if (!dialog.open) return;
    for (const tab of dialog.querySelectorAll('[data-view]')) { tab.setAttribute('aria-selected', String(tab.dataset.view === view)); tab.hidden = Boolean(picking) && tab.dataset.view !== 'projects'; }
    dialog.dataset.view = view;
    sortField.value = sort;
    machineLabel.textContent = store.machine || 'not named yet';
    drawState();
    rows = rowsFor();
    selected = keptSelection(rows, selected, selectedIndex);
    selectedIndex = Math.max(0, rows.findIndex((row) => row.id === selected));
    drawList();
    drawDetail();
  }
  // The store's line, and the button that lists what it reported (problems: damaged saves, files set aside, the backup copy...).
  const problemsButton = dialog.querySelector('#projects-problems');
  function drawState() {
    stateLine.textContent = storeStateLine(store.status, { reachable: store.reachable });
    stateLine.dataset.reachable = String(store.reachable);
    const count = store.reachable ? Number(store.status?.problemCount) || 0 : 0;
    problemsButton.hidden = !count;
    problemsButton.textContent = showProblems ? 'Hide problems' : 'Show problems';
    stateLine.dataset.problems = String(count);
  }
  problemsButton.addEventListener('click', () => { showProblems = !showProblems; importResults = null; drawState(); drawDetail(); });
  function drawList() {
    const fragment = document.createDocumentFragment();
    const mirror = store.status?.mirror?.state ?? 'off';
    const own = store.ownSessions();
    const openIds = store.boundIds();
    for (const row of rows) {
      const item = document.createElement('li');
      item.setAttribute('role', 'option');
      item.dataset.id = row.id;
      item.setAttribute('aria-selected', String(row.id === selected));
      const name = document.createElement('span');
      name.className = 'projects-name';
      name.textContent = row.name;
      const line = document.createElement('span');
      line.className = 'projects-line';
      line.textContent = view === 'projects' ? projectLine(row, { now: now() })
        : view === 'deleted' ? `Deleted ${relativeTime(row.deletedAt, now())} · ${plural(row.save, 'save', 'saves')} · ${formatBytes(row.bytes)}`
          : `Not saved yet · ${relativeTime(row.savedAt, now())}${row.machine ? ` on ${row.machine}` : ''} · ${formatBytes(row.bytes)}`;
      line.title = view === 'projects' ? `${projectSummary(row, { mirror, now: now() })} · last saved ${exactTime(row.savedAt)}` : view === 'deleted' ? `Deleted ${exactTime(row.deletedAt)}` : `Kept ${exactTime(row.savedAt)}`;
      if (view === 'projects') {
        // The backup copy as a mark at the end of the line; its words in the tooltip and the detail pane.
        const backup = backupMark(row, mirror);
        if (backup.mark) {
          const mark = document.createElement('span');
          mark.className = 'projects-backup';
          mark.dataset.backup = backup.state;
          mark.textContent = backup.mark;
          mark.title = backup.text;
          mark.setAttribute('aria-label', backup.text);
          line.append(' ', mark);
        }
        item.dataset.save = String(row.save);
        item.dataset.mirrored = String(Boolean(row.mirrored));
        if (openIds.has(row.id)) { item.dataset.open = 'true'; name.title = 'Open in a tab'; }
        if (row.draft && !own.has(row.draft.session)) item.dataset.draft = 'true';
        // The store reported a problem with this project: a warning on its row, with the store's words.
        if (row.problem) {
          item.dataset.problem = 'true';
          const warning = document.createElement('span');
          warning.className = 'projects-problem';
          warning.textContent = `⚠ ${row.problem}`;
          item.append(name, line, warning);
          fragment.append(item);
          continue;
        }
      }
      item.append(name, line);
      fragment.append(item);
    }
    const empty = document.createElement('li');
    empty.className = 'projects-empty';
    empty.textContent = loadError ? `The list could not be loaded: ${storeFailure(loadError)}.`
      : !loaded[view] ? 'Loading…'
        : query ? 'Nothing matches the search.'
          : view === 'projects' ? 'No projects in the store yet. Save a project (Ctrl+S) or import project files to begin.'
            : view === 'deleted' ? 'No deleted projects.' : 'No unsaved work from other sessions.';
    if (!rows.length) fragment.append(empty);
    list.replaceChildren(fragment);
    list.dataset.count = String(rows.length);
    list.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }
  const button = (action, label, { primary = false, title = '' } = {}) => `<button type="button" data-action="${action}"${primary ? ' class="primary"' : ''}${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</button>`;
  function drawDetail() {
    const row = selectedRow();
    if (showProblems) {
      const { lines, more } = problemLines(store.status);
      detail.innerHTML = `<h3>Problems the store reported</h3><p class="muted">The store keeps working; these are things a person should look at. Nothing in them was deleted.</p>`
        + `<ul class="projects-problems">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}${more ? `<li class="muted">…and ${more} more</li>` : ''}</ul>${button('problems-done', 'Done', { primary: true })}`;
      return;
    }
    if (importResults) {
      detail.innerHTML = `<h3>Import</h3><ul class="projects-import-results">${importResults.map((item) => `<li data-ok="${item.ok}">${escapeHtml(item.file)}: ${item.ok ? `imported as "${escapeHtml(item.name)}"` : `not imported (${escapeHtml(item.error)})`}</li>`).join('')}</ul>${button('import-done', 'Done', { primary: true })}`;
      return;
    }
    if (!row) { detail.innerHTML = view === 'deleted' ? '<p class="muted">Deleted projects are kept whole, with every save and export. Restore puts one back in Projects.</p>' : ''; return; }
    if (view === 'unsaved') {
      detail.innerHTML = `<h3>${escapeHtml(row.name)}</h3><p>Unsaved work of a project that was never saved, kept ${escapeHtml(relativeTime(row.savedAt, now()))} (${escapeHtml(exactTime(row.savedAt))})${row.machine ? ` on ${escapeHtml(row.machine)}` : ''} · ${escapeHtml(formatBytes(row.bytes))}.</p>`
        + `<div class="projects-actions">${button('open-draft', 'Open', { primary: true, title: 'Open this unsaved work in a tab; save it to keep it' })}${button('discard-draft', 'Discard…', { title: 'Remove this unsaved work from the store' })}</div>`;
      return;
    }
    if (view === 'deleted') {
      detail.innerHTML = `<h3>${escapeHtml(row.name)}</h3><p>Deleted ${escapeHtml(relativeTime(row.deletedAt, now()))} (${escapeHtml(exactTime(row.deletedAt))}). Its ${plural(row.save, 'save', 'saves')} and its exports are all kept.</p>`
        + `<div class="projects-actions">${button('restore', 'Restore', { primary: true, title: 'Put this project back in Projects' })}</div>`;
      return;
    }
    const mirror = store.status?.mirror?.state ?? 'off';
    const open = picking ? null : store.findBound(row.id);
    const draft = row.draft && !store.ownSessions().has(row.draft.session) ? row.draft : null;
    const earlier = saves.get(row.id);
    const exported = exportsOf.get(row.id);
    detail.innerHTML = `<h3>${escapeHtml(row.name)}</h3>`
      + `<dl><dt>Last saved</dt><dd>${escapeHtml(relativeTime(row.savedAt, now()))} (${escapeHtml(exactTime(row.savedAt))})${row.machine ? ` on ${escapeHtml(row.machine)}` : ''}</dd>`
      + `<dt>Saves</dt><dd>save ${escapeHtml(row.save)} is the newest · ${escapeHtml(formatBytes(row.bytes))}</dd>`
      + `<dt>Backup copy</dt><dd data-mirrored="${Boolean(row.mirrored)}">${escapeHtml(mirror === 'off' ? 'not set up' : row.mirrored ? 'current' : mirror === 'unreachable' ? 'waiting: the backup folder cannot be reached' : mirror === 'error' ? 'not working: the backup copy has stopped' : 'pending')}</dd>`
      + (row.problem ? `<dt>Problem</dt><dd class="projects-problem">⚠ ${escapeHtml(row.problem)}</dd>` : '')
      + (isHeld(row) ? '<dt>Held</dt><dd class="projects-problem" data-held="true">The store is holding this project until its service is restarted (an operation on it could not be finished). It cannot be opened or saved until then; its earlier saves can still be opened as copies.</dd>' : '')
      + (draft ? `<dt>Unsaved work</dt><dd>${escapeHtml(relativeTime(draft.savedAt, now()))}${draft.machine ? ` on ${escapeHtml(draft.machine)}` : ''} (listed below)</dd>` : '')
      + `${open ? '<dt>Open</dt><dd>in a tab here</dd>' : ''}</dl>`
      + `<div class="projects-actions">${button('open', picking ? 'Choose' : open ? 'Show its tab' : 'Open', { primary: true })}${button('rename', 'Rename…')}${button('duplicate', 'Duplicate…', { title: 'A new project whose first save is this project\'s newest save' })}`
      + `${button('delete', 'Delete…', { title: 'Move to Deleted Projects; nothing is destroyed' })}${button('saves', showSaves ? 'Hide earlier saves' : 'Earlier saves', { title: 'Every save of this project, newest first' })}</div>`
      + (picking?.note ? `<p class="muted" data-fact="pick-note">${escapeHtml(picking.note)}</p>` : '')
      + (parts ? linksHtml(row, linksOf.get(row.id)) : '')
      + (showSaves ? savesHtml(row, earlier) : '')
      + (picking ? '' : draftsHtml(row, draftsOf.get(row.id)))
      + exportsHtml(row, exported);
  }
  // Linked parts, as Fusion's data panel shows them: the parts this project uses (and whether it is behind) and the projects using it.
  function linksHtml(row, links) {
    const insert = !picking && parts?.canInsert(row) ? button('insert-part', 'Insert into the open project', { title: `Insert "${row.name}" into the project in the shown tab as a linked part (its solids, linked to save ${row.save})` }) : '';
    const head = insert ? `<div class="projects-actions" data-part-actions="true">${insert}</div>` : '';
    if (!links) return `${head}<h4>Uses</h4><p class="muted">Loading…</p>`;
    if (links.error) return `${head}<h4>Uses and used in</h4><p class="muted">Could not load them: ${escapeHtml(links.error)}.</p>`;
    const uses = links.unknown ? '<p class="muted" data-links="uses">Not known: its latest save was recovered by the store at start-up. Its next save says what it uses.</p>' : links.uses.length ? `<ul class="projects-links" data-links="uses">${links.uses.map((use) => `<li data-id="${escapeHtml(use.id)}" data-behind="${Boolean(use.latest && use.latest > use.pinned)}">${escapeHtml(use.name)} · save ${escapeHtml(use.pinned)}${use.latest && use.latest > use.pinned ? ` <span class="projects-behind">· save ${escapeHtml(use.latest)} is available</span>` : use.latest ? ' · up to date' : ''}</li>`).join('')}</ul>` : '<p class="muted" data-links="uses">No linked parts.</p>';
    const usedIn = links.usedIn.length ? `<ul class="projects-links" data-links="used-in">${links.usedIn.map((item) => `<li data-id="${escapeHtml(item.id)}" data-behind="${item.pinned < row.save}">${escapeHtml(item.name)} · uses save ${escapeHtml(item.pinned)}${item.pinned < row.save ? ` <span class="projects-behind">· behind (save ${escapeHtml(row.save)} is the newest)</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted" data-links="used-in">Not inserted in any project.</p>';
    return `${head}<h4>Uses</h4>${uses}<h4>Used in</h4>${usedIn}`;
  }
  // Unsaved work of this project from other sessions (this page's own tabs are not listed).
  function draftsHtml(row, kept) {
    if (!kept) return '';
    if (kept.error) return `<h4>Unsaved work</h4><p class="muted">Could not load it: ${escapeHtml(storeFailure(kept.error))}.</p>`;
    const own = store.ownSessions();
    const list = kept.drafts.filter((item) => !own.has(item.session));
    if (!list.length) return '';
    return `<h4>Unsaved work</h4><ul class="projects-drafts">${list.map((item) => `<li data-session="${escapeHtml(item.session)}"><span>${escapeHtml(draftLine(item, { latestSave: row.save, now: now() }))} · ${escapeHtml(formatBytes(item.bytes))}</span>`
      + `<span>${button('open-draft-copy', 'Open as a copy', { title: `Open this unsaved work in a new tab as a copy, not linked to "${row.name}"` })}${button('discard-project-draft', 'Discard…', { title: 'Remove this unsaved work from the store (you are asked first)' })}</span></li>`).join('')}</ul>`;
  }
  // Held until the store restarts: the store says so in its problems, or answered so when asked for the saves.
  const isHeld = (row) => heldProject(store.status, row.id) || Boolean(saves.get(row.id)?.held);
  function savesHtml(row, earlier) {
    if (!earlier) return '<h4>Earlier saves</h4><p class="muted">Loading…</p>';
    // A held project's list of saves cannot be read, but each numbered save can: they are listed by number.
    if (earlier.held) {
      return `<h4>Earlier saves</h4><p class="muted">While the project is held only the save numbers are known; each can be opened as a copy.</p><ul class="projects-saves">${earlier.saves.slice().reverse().map((entry) => `<li data-save="${escapeHtml(entry.save)}"><span><b>Save ${escapeHtml(entry.save)}</b></span>`
        + `<span>${button('open-save', 'Open as a copy', { title: `Open save ${entry.save} in a new tab as "${row.name} (save ${entry.save})", not linked to the project` })}</span></li>`).join('')}</ul>`;
    }
    if (earlier.error) return `<h4>Earlier saves</h4><p class="muted">Could not load them: ${escapeHtml(storeFailure(earlier.error))}.</p>`;
    const items = earlier.saves.slice().reverse().map((entry) => `<li data-save="${escapeHtml(entry.save)}"${entry.recovered ? ' data-recovered="true"' : ''}><span><b>Save ${escapeHtml(entry.save)}</b>${entry.recovered ? ' <span class="projects-recovered" title="The store found this save when it started and kept it; its note says why">recovered</span>' : ''} · ${escapeHtml(exactTime(entry.savedAt))}${entry.machine ? ` · ${escapeHtml(entry.machine)}` : ''} · ${escapeHtml(formatBytes(entry.bytes))}${entry.note ? `<br><span class="muted">${escapeHtml(entry.note)}</span>` : ''}</span>`
      + `<span>${button('open-save', 'Open as a copy', { title: `Open save ${entry.save} in a new tab as "${row.name} (save ${entry.save})", not linked to the project` })}${entry.save === row.save ? '' : button('make-newest', 'Make this the newest', { title: `Save this content again as save ${row.save + 1}; every save is kept` })}</span></li>`).join('');
    return `<h4>Earlier saves</h4><ul class="projects-saves">${items}</ul>`;
  }
  function exportsHtml(row, exported) {
    if (!exported) return '<h4>Exports</h4><p class="muted">Loading…</p>';
    if (exported.error) return `<h4>Exports</h4><p class="muted">Could not load them: ${escapeHtml(storeFailure(exported.error))}.</p>`;
    if (!exported.exports.length) return '<h4>Exports</h4><p class="muted">None yet. Export STL, 3MF or STEP from this project to keep the files with it.</p>';
    return `<h4>Exports</h4><ul class="projects-exports">${exported.exports.map((item) => `<li><a href="${escapeHtml(client.exportUrl(row.id, item.name))}" download="${escapeHtml(item.name)}">${escapeHtml(item.name)}</a> <span class="muted">${escapeHtml(formatBytes(item.bytes))} · ${escapeHtml(exactTime(item.savedAt))}</span></li>`).join('')}</ul>`;
  }
  async function loadDetail(row, { force = false } = {}) {
    if (!row || view !== 'projects') return;
    const id = row.id;
    if (force || !exportsOf.has(id)) {
      try { exportsOf.set(id, { exports: await client.exports(id) }); } catch (error) { exportsOf.set(id, { error }); }
    }
    if (parts && (force || !linksOf.has(id))) linksOf.set(id, await parts.details(row));
    if (!picking && (force || !draftsOf.has(id))) {
      try { draftsOf.set(id, { drafts: await client.drafts(id) }); } catch (error) { draftsOf.set(id, { error }); }
    }
    if (showSaves && (force || !saves.has(id))) {
      try { saves.set(id, await client.saves(id)); } catch (error) {
        const latest = Number(row.save) || 0;
        saves.set(id, error?.kind === 'held' && latest ? { held: true, saves: Array.from({ length: latest }, (_, index) => ({ save: index + 1 })) } : { error });
      }
    }
    if (selected === id) drawDetail();
  }
  function select(id) {
    if (id === null || id === selected) return;
    selected = id;
    selectedIndex = Math.max(0, rows.findIndex((row) => row.id === id));
    importResults = null;
    showProblems = false;
    for (const item of list.children) if (item.dataset.id) item.setAttribute('aria-selected', String(item.dataset.id === id));
    list.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    drawDetail();
    void loadDetail(selectedRow());
  }

  // ---- Actions ----------------------------------------------------------------------------------------------------------------
  async function act(action, target) {
    const row = selectedRow();
    if (action === 'import-done') { importResults = null; drawDetail(); return; }
    if (action === 'problems-done') { showProblems = false; drawState(); drawDetail(); return; }
    if (!row) return;
    if (action === 'open' && picking) { const done = picking; picking = null; close(); done.resolve(row); return; }
    if (action === 'insert-part' && parts) { close(); await parts.insert(row); return; }
    if (action === 'open') { close(); await store.openProject(row); return; }
    if (action === 'open-draft') { close(); await store.openUnsavedDraft(row); return; }
    if (action === 'discard-draft') {
      if (!await store.confirm(`Discard the unsaved work "${row.name}"?`, `The unsaved work "${row.name}" ${row.machine ? `from ${row.machine}` : 'from another browser'}, kept ${relativeTime(row.savedAt, now())} (${exactTime(row.savedAt)}), is removed from the store. It was never saved, so it cannot be brought back.`, 'Discard it', { destructive: true })) return;
      try { await client.deleteDraft(null, row.session); } catch (error) { store.noteFailure(error); detailMessage(`Could not discard it: ${storeFailure(error)}.`); }
      await load('unsaved');
      return;
    }
    if (action === 'restore') {
      try { const back = await client.restore(row.id); detailMessage(`"${back.name}" is back in Projects.`); } catch (error) { store.noteFailure(error); detailMessage(`Could not restore it: ${storeFailure(error)}.`); return; }
      await load('deleted');
      return;
    }
    if (action === 'rename') {
      const typed = await askName({ title: 'Rename project', action: 'Rename', value: row.name, note: 'Renamed for every computer. Earlier saves keep their names.' });
      if (!typed || typed === row.name) return;
      try { await client.rename(row.id, typed); } catch (error) { store.noteFailure(error); detailMessage(`Could not rename it: ${storeFailure(error)}.`); return; }
      await load('projects');
      return;
    }
    if (action === 'duplicate') {
      const typed = await askName({ title: 'Duplicate project', action: 'Duplicate', value: `${row.name} copy`, note: `A new project whose first save is save ${row.save} of "${row.name}".` });
      if (!typed) return;
      try { const made = await client.duplicate(row.id, typed, { machine: store.machine }); selected = made.id; } catch (error) { store.noteFailure(error); detailMessage(`Could not duplicate it: ${storeFailure(error)}.`); return; }
      await load('projects');
      return;
    }
    if (action === 'delete') {
      const open = store.findBound(row.id);
      // A project other projects use: how many, named, and what happens to their copies.
      const used = parts ? await parts.deleteNote(row) : '';
      if (!await store.confirm(`Delete "${row.name}"?`, `"${row.name}" moves to Deleted Projects with all ${plural(row.save, 'save', 'saves')} and its exports. Nothing is destroyed: you can restore it from Deleted at any time.${open ? ' Its open tab keeps the work as unsaved.' : ''}${used}`, 'Move to Deleted Projects')) return;
      try { await client.remove(row.id); } catch (error) { store.noteFailure(error); detailMessage(`Could not delete it: ${storeFailure(error)}.`); return; }
      await load('projects');
      return;
    }
    if (action === 'saves') { showSaves = !showSaves; drawDetail(); if (showSaves) await loadDetail(row, { force: true }); return; }
    const session = target?.closest('[data-session]')?.dataset.session;
    const kept = session ? draftsOf.get(row.id)?.drafts?.find((item) => item.session === session) : null;
    if (action === 'open-draft-copy' && kept) { close(); await store.openDraftCopy(row, kept); return; }
    if (action === 'discard-project-draft' && kept) {
      if (await store.discardDraft(row, kept)) { draftsOf.delete(row.id); await load('projects'); await loadDetail(selectedRow(), { force: true }); }
      return;
    }
    const save = Number(target?.closest('[data-save]')?.dataset.save);
    const entry = saves.get(row.id)?.saves?.find((item) => item.save === save);
    if (!entry) return;
    if (action === 'open-save') { close(); await store.openSaveCopy(row, entry); return; }
    if (action === 'make-newest') {
      if (await store.makeNewest(row, entry, row.save)) { await load('projects'); await loadDetail(selectedRow(), { force: true }); }
    }
  }
  function detailMessage(text) {
    const line = document.createElement('p');
    line.className = 'projects-message';
    line.textContent = text;
    detail.prepend(line);
  }

  // ---- Events -----------------------------------------------------------------------------------------------------------------
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') return;
    event.stopPropagation(); // the app's own shortcuts do not run under the panel
    if (event.target.closest?.('#projects-detail, .projects-toolbar select, .projects-toolbar button, footer, header')) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) {
      // Home and End stay with the search field's text while it has some.
      if ((event.key === 'Home' || event.key === 'End') && event.target === search && search.value) return;
      event.preventDefault();
      select(stepSelection(rows, selected, event.key));
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!selectedRow()) return;
      void act(view === 'unsaved' ? 'open-draft' : view === 'deleted' ? 'restore' : 'open');
    }
  });
  search.addEventListener('input', () => { query = search.value; selectedIndex = 0; render(); });
  sortField.addEventListener('change', () => { sort = sortField.value; render(); });
  list.addEventListener('click', (event) => { const item = event.target.closest('li[data-id]'); if (item) { select(item.dataset.id); list.focus(); } });
  list.addEventListener('dblclick', (event) => { const item = event.target.closest('li[data-id]'); if (item) { select(item.dataset.id); void act(view === 'unsaved' ? 'open-draft' : view === 'deleted' ? 'restore' : 'open'); } });
  detail.addEventListener('click', (event) => { const target = event.target.closest('button[data-action]'); if (target) void act(target.dataset.action, target); });
  for (const tab of dialog.querySelectorAll('[data-view]')) tab.addEventListener('click', () => setView(tab.dataset.view));
  dialog.querySelector('.projects-close').addEventListener('click', () => close());
  dialog.querySelector('#projects-machine-edit').addEventListener('click', async () => {
    const typed = await store.askMachine({ title: 'This computer\'s name', action: 'Save' });
    if (typed) store.setMachine(typed);
    render();
  });
  dialog.querySelector('#projects-import').addEventListener('click', () => { void importNow(); });
  async function importNow() {
    let picked;
    try { picked = await pickFiles({ description: 'Idea Foundry project', extensions: ['.json'], accept: '.json,.foundry.json,application/json' }); } catch (cause) { detailMessage(`Could not choose files: ${cause?.message || cause}`); return; }
    if (picked.cancelled || !picked.files.length) return;
    const results = await store.importFiles(picked.files);
    if (!results) return;
    importResults = results;
    view = 'projects';
    await load('projects');
  }
  dialog.addEventListener('close', () => {
    if (picking) { const done = picking; picking = null; done.resolve(null); }
    const heading = dialog.querySelector('h2');
    heading.textContent = ''; heading.hidden = true;
    store.panelClosed();
    if (refreshTimer !== null) { clearTimeout(refreshTimer); refreshTimer = null; }
    const target = before;
    before = null;
    if (target?.isConnected && !document.querySelector('dialog[open]')) target.focus?.();
  });

  function setView(next) {
    view = next;
    selected = null;
    selectedIndex = 0;
    importResults = null;
    render();
    void load(next);
  }
  function close() { if (dialog.open) dialog.close(); }
  // `select`: a project id to select (with `saves`, its earlier saves shown: a save that could not be opened offers them).
  function open({ show = 'projects', importing = false, select: wanted = null, saves: withSaves = false } = {}) {
    if (!dialog.open) {
      before = document.activeElement;
      saves = new Map();
      exportsOf = new Map();
      draftsOf = new Map();
      linksOf = new Map();
      showSaves = false;
      importResults = null;
      dialog.showModal();
    }
    view = show;
    if (wanted) { selected = wanted; showSaves = withSaves; search.value = ''; query = ''; }
    render();
    search.focus();
    search.select();
    store.panelOpened();
    void load(view).then(() => { if (wanted) selected = wanted; render(); return loadDetail(selectedRow(), { force: Boolean(wanted) }); });
    // File ▸ Import Files: the file chooser opens at once, while the key press or click that asked for it still counts.
    if (importing) void importNow();
  }

  // Choose a project (see the top of this file). Resolves its summary ({ id, name, save, savedAt, … }) or null.
  function pick({ title = 'Choose a project', exclude = [], note = '' } = {}) {
    if (picking) picking.resolve(null);
    return new Promise((resolve) => {
      picking = { resolve, title, exclude, note };
      open({ show: 'projects' });
      const heading = dialog.querySelector('h2');
      heading.textContent = title; heading.hidden = false;
      render();
    });
  }

  return {
    show: open, close, render, refresh, pick,
    attachParts(value) { parts = value; },
    get open() { return dialog.open; },
    changed(change) {
      if (!dialog.open) return;
      if (change.kind === 'export') exportsOf.delete(change.id);
      if (change.kind === 'saved') saves.delete(change.id);
      if (change.kind === 'draft' || change.kind === 'saved') draftsOf.delete(change.id);
      if (change.kind === 'saved' || change.kind === 'deleted' || change.kind === 'restored') linksOf.clear();
      if (change.id === selected) { exportsOf.delete(change.id); saves.delete(change.id); draftsOf.delete(change.id); void loadDetail(selectedRow()); }
      refresh();
    },
    statusChanged() { if (dialog.open) { drawState(); if (showProblems) drawDetail(); } },
  };
}
