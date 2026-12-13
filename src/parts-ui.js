// Linked parts in the app (part-model.js has the rules, part-geometry.js the exact worker side, deploy/store.py keeps each save's
// geometry): Insert Part, the Linked Parts list (status, Get Latest, Get All Latest, Use Save…, Open Part, Break Link), the Browser's
// chain marks, a quiet notice when a used part has a newer save, Save Component as Part, and the geometry of a save, built on demand
// in a hidden document with its own engine (or taken from a tab that has exactly that save open) and uploaded so the next request is
// instant, or eagerly after a save of a project other projects use.
//
// Every change to the document is one editor transaction (one Undo step): the insert (then Move, a step of its own), one Get Latest
// or Use Save of every insertion of a part, one Break Link, one replacement by a link. Geometry is derived data: failing to keep it in
// the store only costs time later; what the host downloads is always checked (format, project, save, budget, built whole from exactly
// the save's listed content) before it is used, and geometry built while steps of the part failed is never kept.
//
// Every command works on the document it started in: its own editor and engine (`doc.editor`, `doc.kernel`), never the shown tab's,
// so switching tabs while a part is on its way changes nothing; after every wait the document is checked again.
import { geometryFeatures } from './timeline-view.js';
import { nextFeatureId, resolveFeatures } from './document.js';
import { assemblyOf, componentRows, ROOT } from './component-model.js';
import { prepareProject } from './project.js';
import {
  breakLink, createdIds, geometryDocument, geometryPlan, geometrySummary, geometryText, hasProjectLinks, insertFeature, insertionCycle, insertionMetadata, insertionName,
  keepable, linkedParts, matchReport, ownershipAfterReplace, parseGeometry, partDocument, partStatus, planUpdate, replaceWithLink, selfContained, solidPartDocument,
  statusMark, storedGeometryProblem, usesOf, validateGeometry,
} from './part-model.js';
import { ownCopyText, reuseMetadata, reusePlan, reuseStep } from './part-reuse.js';
import { instanceBodyId } from './instance.js';
import { storeFailure } from './store-model.js';
import { askInTurn } from './dialog-queue.js';
import { createProjectOffload, sha256Hex } from './project-offload.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stopped = () => Object.assign(new Error('Stopped.'), { kind: 'aborted' });
const listNames = (names, limit = 5) => (names.length > limit ? `${names.slice(0, limit).join(', ')} and ${names.length - limit} more` : names.join(', '));
const count = (name) => { const root = document.documentElement; root.dataset[name] = String((Number(root.dataset[name]) || 0) + 1); };

// `host` (main.js): documents (documents.js list), activeDoc(), store (store-ui.js), componentUI(), createHidden() -> { editor,
// kernel, ready(), dispose() }, startMove(), canStart(), notify(text, kind, doc), changed(), featureName(id, features), isDirty(doc),
// container.
export function createPartsUI(host) {
  const { store } = host;
  const client = store.client;
  const per = new WeakMap(); // doc -> { notice: { part, save } | null, dismissed: Map(part -> save) }
  const stateOf = (doc) => { let entry = per.get(doc); if (!entry) { entry = { notice: null, dismissed: new Map() }; per.set(doc, entry); } return entry; };
  let projects = null; // the store's list (live projects), null until read
  let deleted = null;
  let listedAt = 0;
  let listing = null;
  let busy = false;
  let offload = null; // reading a downloaded save off the page's thread (project-offload.js), started on first use
  const parse = async (text, signal) => { offload ??= createProjectOffload(); return (await offload.parse(text, { signal })).project; };

  // ---- The store's list (status, cycles, uses) -----------------------------------------------------------------------------------
  const storeView = () => ({ available: store.available, reachable: store.reachable && projects !== null, projects, deleted });
  async function refreshList({ force = false } = {}) {
    if (!store.available) return null;
    if (!force && projects && Date.now() - listedAt < 1500) return projects;
    listing ??= (async () => {
      try {
        const [live, gone] = await Promise.all([client.list(), client.listDeleted()]);
        projects = live; deleted = gone; listedAt = Date.now();
        store.noteSuccess();
      } catch (error) { store.noteFailure(error); } finally { listing = null; host.changed(); renderDialog(); }
      return projects;
    })();
    return listing;
  }
  const linksOf = (state) => (hasProjectLinks(state.features) ? usesOf(state.features) : []);
  const anyLinks = () => host.documents.list.some((doc) => !doc.closed && linksOf(doc.editor.state).length);
  store.followAlso(anyLinks);
  store.listen((event) => {
    if (event.kind === 'mode' || event.kind === 'reachable') { if (store.available && (event.kind === 'mode' || event.reachable)) void refreshList({ force: true }); host.changed(); return; }
    if (event.kind === 'saved') { void refreshList({ force: true }); void eager(event); }
    if (event.kind === 'change') {
      const change = event.change;
      if (['saved', 'deleted', 'restored', 'renamed', 'created'].includes(change.kind)) void refreshList({ force: true });
      if (change.kind === 'saved') noticeNewer(change.id, change.save, change.name);
    }
  });
  // A part used by an open document got a newer save (here or elsewhere): a quiet notice in that document's tab.
  function noticeNewer(id, save, name) {
    for (const doc of host.documents.list) {
      if (doc.closed) continue;
      const uses = linksOf(doc.editor.state).filter((use) => use.id === id);
      if (!uses.length || uses.every((use) => use.save >= save)) continue;
      const entry = stateOf(doc);
      if ((entry.dismissed.get(id) ?? 0) >= save) continue;
      entry.notice = { part: id, save, name: name || uses[0].id };
    }
    showNotice();
  }
  const notice = document.createElement('div');
  notice.id = 'parts-notice';
  notice.hidden = true;
  notice.setAttribute('role', 'status');
  host.container.append(notice);
  // A result to act on (Save as Part's "Open Part", Get Latest's failed steps) in the shown document's tab: { text, kind, actions }.
  // An action with `undoes` (a document state id) is offered only while the document is still in that state: once its history moves
  // on (another edit, an Undo), Undo there would undo something else.
  function setResult(doc, result) { if (doc) { stateOf(doc).result = result; notice.dataset.part = ''; showNotice(); } }
  const button = (label, run, primary = false, action = '') => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; if (primary) b.className = 'primary';
    if (action) b.dataset.action = action;
    b.addEventListener('mousedown', (event) => event.preventDefault());
    b.addEventListener('click', () => { void run(); });
    return b;
  };
  function showNotice() {
    const doc = host.activeDoc();
    const result = doc ? stateOf(doc).result : null;
    if (result && store.available !== undefined) {
      const actions = result.actions.filter((action) => !action.undoes || action.undoes === doc.editor.state.documentId);
      const key = `${doc.id}:result:${result.text}:${actions.map((action) => action.id).join()}`;
      if (notice.dataset.part !== key) {
        notice.dataset.part = key;
        notice.dataset.kind = result.kind;
        const text = document.createElement('span');
        text.className = 'parts-notice-text';
        text.textContent = result.text;
        text.title = result.text;
        notice.replaceChildren(text, ...actions.map((action) => button(action.label, action.run, action.primary, action.id)), button('Dismiss', () => setResult(doc, null), false, 'dismiss'));
      }
      notice.hidden = false;
      return;
    }
    const item = doc ? stateOf(doc).notice : null;
    // Still behind? A Get Latest (or another tab) may have answered it.
    const still = item && linksOf(doc.editor.state).some((use) => use.id === item.part && use.save < item.save);
    if (!item || !still || !store.available) { if (item && !still) stateOf(doc).notice = null; notice.hidden = true; notice.replaceChildren(); delete notice.dataset.part; delete notice.dataset.kind; return; }
    if (notice.dataset.part === `${doc.id}:${item.part}:${item.save}`) { notice.hidden = false; return; }
    notice.dataset.part = `${doc.id}:${item.part}:${item.save}`;
    notice.dataset.kind = 'newer';
    const name = partName(item.part) ?? item.name;
    const text = document.createElement('span');
    text.className = 'parts-notice-text';
    text.textContent = `"${name}" has a newer save (save ${item.save}) · this project uses ${versionsText(doc, item.part)}`;
    notice.replaceChildren(text,
      button('Get Latest', () => getLatest(item.part), true, 'latest'),
      button('Linked Parts…', () => openDialog(), false, 'list'),
      button('Dismiss', () => { stateOf(doc).dismissed.set(item.part, item.save); stateOf(doc).notice = null; showNotice(); }, false, 'dismiss'));
    notice.hidden = false;
  }
  const versionsText = (doc, id) => { const saves = [...new Set(linksOf(doc.editor.state).filter((use) => use.id === id).map((use) => use.save))]; return saves.length === 1 ? `save ${saves[0]}` : `saves ${saves.join(', ')}`; };
  const partName = (id) => projects?.find((item) => item.id === id)?.name ?? deleted?.find((item) => item.id === id)?.name ?? null;

  // ---- The current document's linked parts --------------------------------------------------------------------------------------
  // The shown document's state (menus, the Browser, the list); commands keep their own document's editor once started.
  const state = () => host.activeDoc().editor.state;
  const namer = (st) => (id) => host.featureName(id, st.features);
  // Browser rows ask for the same links many times per render. The editor replaces
  // these immutable values when the active model or the component tree changes.
  const partsByMesh = new WeakMap();
  function parts(st = state()) {
    const { features, mesh, metadata, timelinePosition } = st;
    const cached = partsByMesh.get(mesh);
    if (cached && cached.features === features && cached.metadata === metadata && cached.timelinePosition === timelinePosition) return cached.list;
    const list = hasProjectLinks(features)
      ? linkedParts(features, { bodies: mesh?.bodies ?? [], metadata, position: timelinePosition, featureNames: namer(st), instances: mesh?.instances ?? null })
      : [];
    if (mesh) partsByMesh.set(mesh, { features, metadata, timelinePosition, list });
    return list;
  }
  const statusOf = (part, version) => partStatus({ kind: 'project', id: part.id, version, name: part.name }, storeView());
  // The worst status among a part's versions in this document.
  function partState(part) {
    const order = ['behind', 'deleted', 'missing', 'unreachable', 'nostore', 'current'];
    return part.versions.map((version) => statusOf(part, version)).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))[0];
  }
  // For the Browser: the chain mark of a component row that is (the last component of) an insertion.
  function partOf(row) {
    if (!row || row.id === ROOT) return null;
    for (const part of parts()) {
      const own = part.insertions.find((item) => item.state.component === row.id);
      const insertion = own ?? part.insertions.find((item) => item.placements.some((placement) => placement.state.components.includes(row.id)));
      if (!insertion) continue;
      const status = statusOf(part, insertion.version);
      const name = partName(part.id) ?? part.name;
      const placement = own ? null : insertion.placements.find((item) => item.state.components.includes(row.id));
      if (placement && !placement.state.following.length) continue; // made independent: no longer a placement of the part
      const shared = own ? placementsText(insertion) : ` · placement of ${insertion.state.componentName} (shares its solids and follows its updates)`;
      return { state: status.state, mark: statusMark(status.state), text: `Linked part "${name}" · ${status.text}${shared}${insertion.state.ok ? '' : ` · cannot be updated: ${insertion.state.reason}`}` };
    }
    return null;
  }
  // " · placed 2 more times (Bracket (2), Bracket (3))": the placements that follow an insertion, or ''.
  const followers = (insertion) => insertion.placements.filter((placement) => placement.state.following.length).flatMap((placement) => placement.state.names);
  function placementsText(insertion) {
    const names = followers(insertion);
    return names.length ? ` · placed ${plural(names.length, 'more time', 'more times')} (${listNames(names)})` : '';
  }
  // The insertion a component row is or places again (a placement that still follows it). -> { part, insertion, placement } or null.
  function insertionAt(all, id) {
    for (const part of all) {
      const insertion = part.insertions.find((item) => item.state.component === id);
      if (insertion) return { part, insertion, placement: null };
    }
    for (const part of all) for (const insertion of part.insertions) {
      const placement = insertion.placements.find((item) => item.state.components.includes(id) && item.state.following.length);
      if (placement) return { part, insertion, placement };
    }
    return null;
  }
  // The Browser's component menu: Save as Part… on a component; Get Latest, Open Part, Break Link… on a linked part; Linked Parts… on
  // the root. [key, label, enabled, run]
  function partMenu(id) {
    const items = [];
    const all = parts();
    const idle = host.canStart() && !busy;
    if (id === ROOT) {
      if (all.length || store.available) items.push(['linked', 'Linked Parts…', true, () => openDialog()]);
      return items;
    }
    const found = insertionAt(all, id);
    const part = found?.part;
    if (part) {
      const { insertion } = found;
      const status = statusOf(part, insertion.version);
      if (store.available) {
        items.push(['latest', status.state === 'behind' ? `Get Latest (save ${status.latest})` : 'Get Latest', idle && status.state === 'behind' && insertion.state.ok, () => getLatest(part.id)]);
        items.push(['open', 'Open Part', ['current', 'behind'].includes(status.state), () => openPart(part.id)]);
      }
      items.push(['break', 'Break Link…', idle && host.isEditable(), () => confirmBreak(part.id, insertion.first)]);
    }
    if (store.available) items.push(['save', 'Save as Part…', idle && !part, () => saveAsPart(id)]);
    return items;
  }

  // ---- Progress (one long job at a time, cancellable) ------------------------------------------------------------------------------
  function job(text) {
    const controller = new AbortController();
    const activity = store.startActivity('parts', text, () => controller.abort());
    return { signal: controller.signal, update: (next, fraction = null) => activity.update(next, fraction), done: () => activity.done(), abort: () => controller.abort() };
  }
  const check = (signal) => { if (signal?.aborted) throw stopped(); };
  // A wait that Cancel ends at once (a geometry engine that is still loading, a rebuild).
  const orStop = (promise, signal) => (signal ? Promise.race([promise, new Promise((_, reject) => { if (signal.aborted) reject(stopped()); signal.addEventListener('abort', () => reject(stopped()), { once: true }); })]) : promise);

  // ---- The geometry of a save -------------------------------------------------------------------------------------------------------
  let hiddenQueue = Promise.resolve();
  // Steps of a built document that failed (left out of its model).
  const failedIn = (st) => (st.featureStates ?? []).filter((item) => item?.status === 'error').length;
  // A tab's analysis worker started for a part's geometry is let go again unless that tab is shown (the shown tab's is kept warm; a
  // tab shown later starts its own again, as after any tab switch).
  // An analysis the engine dropped without the user asking (a newer request took the worker; the tab was switched away, which lets
  // its analysis worker go): asked again, on a fresh worker, unless this command was stopped or its document closed.
  const askAgain = (error, attempt, signal, doc) => attempt < 10 && !signal?.aborted && !doc?.closed && /superseded|cancelled/i.test(error?.message ?? '');
  const releaseUnlessShown = (doc) => { if (doc !== host.activeDoc()) { try { doc.kernel.releaseAnalysis?.(); count('partAnalysisReleased'); } catch { /* already gone */ } } };
  // A document's solids as the geometry document of { id, save, name }, from its own engine. `doc`: { editor, kernel }. `only`: these
  // bodies (Save as Part: the component's), in this order. `sha256`: the content it was built from; `failed`: steps that failed.
  async function produce(doc, project, { signal, only = null, sha256 = null, failed = 0 } = {}) {
    const st = doc.editor.state;
    if (!st.mesh) throw new Error('The project has no model.');
    const plan = geometryPlan(st.metadata, only ? only.map((id) => st.mesh.bodies.find((body) => body.id === id)).filter(Boolean) : st.mesh.bodies);
    if (!plan.bodies.length) throw new Error(`"${project.name}" has no solid bodies to insert${plan.skipped.meshes + plan.skipped.surfaces ? ' (only meshes or surfaces)' : ''}.`);
    const features = resolveFeatures(geometryFeatures(st));
    for (let attempt = 0; ; attempt++) {
      check(signal);
      try {
        const answer = await doc.kernel.analyze(features, { op: 'partGeometry', bodies: plan.bodies.map(({ id, name, component, appearance, material }) => ({ id, name, component, ...(appearance ? { appearance } : {}), ...(material ? { material } : {}) })), project, skipped: plan.skipped, source: { sha256 }, failed });
        return validateGeometry(answer, project);
      } catch (error) {
        if (askAgain(error, attempt, signal, doc)) { await sleep(120 * (attempt + 1)); continue; }
        throw error;
      }
    }
  }
  // The tab that has exactly save N of project X open, unchanged and built: its model is the part's model.
  function tabWith(id, save) {
    return host.documents.list.find((doc) => {
      const p = doc.project;
      const st = doc.editor.state;
      // A part is its model at the end of its timeline: a tab rolled back shows something else.
      return !doc.closed && p?.store?.id === id && p.store.save === save && !host.isDirty(doc) && doc.kernelState === 'ready' && !st.pending && !st.draft && st.mesh && st.timelinePosition === st.features.length;
    }) ?? null;
  }
  // Save N of project X in a hidden document with its own engine (never a tab): fetched, opened, built, its geometry produced, disposed.
  // `sha256`: the content the store lists for that save (what was fetched must be it).
  function buildHidden(project, { signal, update, sha256 }) {
    const run = hiddenQueue.then(async () => {
      check(signal);
      update(`Building "${project.name}" save ${project.save} to insert it · downloading…`);
      const got = await client.open(project.id, { save: project.save, signal });
      check(signal);
      if (got.sha256 !== sha256) throw new Error(`the content of save ${project.save} is not what the store lists for it`);
      const hidden = host.createHidden();
      const stop = () => hidden.stop();
      signal?.addEventListener('abort', stop, { once: true });
      try {
        update(`Building "${project.name}" save ${project.save} to insert it · reading…`);
        const parsed = await parse(got.text, signal);
        check(signal);
        update(`Building "${project.name}" save ${project.save} to insert it · starting a geometry engine…`);
        if (!await orStop(hidden.ready(), signal)) throw new Error('A geometry engine for the part could not be started.');
        check(signal);
        update(`Building "${project.name}" save ${project.save} to insert it · rebuilding ${plural(parsed.features.length, 'step', 'steps')}…`);
        // The part is its model at the end of its timeline, wherever its marker was left when it was saved.
        const loaded = await orStop(hidden.editor.load({ ...parsed, timelinePosition: parsed.features.length }), signal);
        check(signal);
        if (!loaded.ok) throw new Error(loaded.error || 'The part could not be rebuilt.');
        update(`Building "${project.name}" save ${project.save} to insert it · reading its solids…`);
        const doc = await produce(hidden, { ...project, name: got.name || project.name }, { signal, sha256, failed: loaded.failed?.length ?? 0 });
        count('partBuilds');
        return doc;
      } finally {
        signal?.removeEventListener('abort', stop);
        hidden.dispose();
      }
    });
    hiddenQueue = run.then(() => {}, () => {});
    return run;
  }
  // The store's entry of save N in its saves list ({ save, sha256, uses (null: not known), geometry }), or throws in plain words.
  async function saveEntry(project, signal) {
    let listed;
    try { listed = await client.saves(project.id, { signal }); store.noteSuccess(); } catch (error) {
      if (error?.kind === 'aborted') throw stopped();
      store.noteFailure(error);
      if (error?.kind === 'gone') throw new Error(`"${project.name}" is not in the store`);
      throw new Error(`the project store cannot be reached (${storeFailure(error)})`);
    }
    const entry = listed.saves.find((item) => item.save === project.save);
    if (!entry) throw new Error(`save ${project.save} of "${project.name}" is not in the store`);
    return entry;
  }
  // The checked geometry of save N of project X: from the store when it keeps a copy that can be trusted (whole, built from exactly
  // the content the store lists for that save), else from an open tab at that save, else built in a hidden document. What was built
  // is uploaded when every step of the part was built (best effort; a kept copy that proved bad is replaced); geometry with failed
  // steps is used only for the one command the user confirms, and never kept. `entry`: the save's entry in its saves list, when the
  // caller has it. -> { doc, from: 'store' | 'tab' | 'built' }
  async function obtain(project, { signal, update, entry = null }) {
    update(`Getting "${project.name}" save ${project.save}…`);
    const listed = entry ?? await saveEntry(project, signal);
    check(signal);
    let got = null;
    try { got = await client.geometry(project.id, project.save, { signal }); store.noteSuccess(); } catch (error) {
      if (error?.kind === 'aborted') throw stopped();
      store.noteFailure(error);
      if (['unreachable', 'timeout', 'improper'].includes(error?.kind)) throw new Error(`the project store cannot be reached (${storeFailure(error)})`);
      if (error?.kind === 'gone') throw new Error(`save ${project.save} of "${project.name}" is not in the store`);
      got = null;
    }
    check(signal);
    // A kept copy that cannot be read (an older format), is not whole, or is of other content is proved bad: built again, replaced.
    let replace = false;
    if (got) {
      try {
        const doc = parseGeometry(got.text, project);
        if (!storedGeometryProblem(doc, { sha256: listed.sha256 })) { count('partServed'); return { doc, from: 'store' }; }
      } catch { /* proved bad below */ }
      replace = true;
      count('partDistrusted');
    }
    let doc, from;
    const tab = tabWith(project.id, project.save);
    if (tab) {
      update(`Reading "${project.name}" save ${project.save} from its open tab…`);
      try { doc = await produce(tab, project, { signal, sha256: listed.sha256, failed: failedIn(tab.editor.state) }); } finally { releaseUnlessShown(tab); }
      from = 'tab'; count('partFromTab');
    } else {
      doc = await buildHidden(project, { signal, update, sha256: listed.sha256 });
      from = 'built';
    }
    // Kept for next time only when whole; a failure only costs time later.
    if (keepable(doc)) {
      try {
        const kept = await client.putGeometry(project.id, project.save, geometryText(doc), { signal, replace });
        count(kept?.conflict ? 'partConflicts' : 'partUploads');
      } catch (error) { if (error?.kind !== 'aborted') store.noteFailure(error); }
    } else count('partNotKept');
    return { doc, from };
  }
  // Geometry built while steps of the part failed: used only when the user says so (Cancel is the default). -> true to go on.
  function acceptIncomplete(doc, action) {
    if (!doc.failed) return Promise.resolve(true);
    const steps = plural(doc.failed, 'step', 'steps');
    return store.confirm(`"${doc.project.name}" save ${doc.project.save} is incomplete`,
      `${steps} of the part could not be rebuilt here, so its solids lack what ${doc.failed === 1 ? 'that step makes' : 'those steps make'}. ${action === 'insert' ? 'Insert the incomplete part' : 'Update to the incomplete part'} or cancel? An incomplete part is never kept in the store; open the part's own project to repair it.`,
      action === 'insert' ? 'Insert Incomplete Part' : 'Update to Incomplete Part', { destructive: true });
  }
  // After a save: a project other projects use gets geometry for the new save in the background once its tab's model is built and
  // idle, never delaying anything; skipped silently when the tab has changed since, or when steps of its model failed.
  async function eager(event) {
    const doc = event.doc;
    try {
      await refreshList({ force: true });
      const entry = projects?.find((item) => item.id === event.id);
      if (!(entry?.usedInCount > 0)) return;
      for (let waited = 0; waited < 120000; waited += 250) {
        if (doc.closed || doc.editor.state.documentId !== event.documentId) return;
        if (doc.kernelState === 'ready' && !doc.editor.state.pending && !doc.editor.state.draft && doc.editor.state.mesh) break;
        if (doc.editor.state.timelinePosition !== doc.editor.state.features.length) return;
        await sleep(250);
      }
      if (doc.closed || doc.editor.state.documentId !== event.documentId) return;
      await new Promise((resolve) => (globalThis.requestIdleCallback ? requestIdleCallback(resolve, { timeout: 2000 }) : setTimeout(resolve, 200)));
      const st = doc.editor.state;
      if (doc.closed || st.documentId !== event.documentId || st.timelinePosition !== st.features.length || failedIn(st)) return;
      const listed = await saveEntry({ id: event.id, save: event.save, name: event.name ?? entry.name }, null);
      let made;
      try { made = await produce(doc, { id: event.id, save: event.save, name: event.name ?? entry?.name ?? 'Part' }, { sha256: listed.sha256, failed: 0 }); } finally { releaseUnlessShown(doc); }
      if (doc.editor.state.documentId !== event.documentId || !keepable(made)) return;
      await client.putGeometry(event.id, event.save, geometryText(made));
      count('partEager');
    } catch { /* derived data: the next request builds it */ }
  }

  // ---- Insert Part -------------------------------------------------------------------------------------------------------------
  const hostIdOf = (doc) => doc?.project?.store?.id ?? null;
  const hostId = () => hostIdOf(host.activeDoc());
  // Other open tabs' links now, saved or not (a cycle may run through work not saved yet): project id -> [{ id, save }].
  function openUses(doc) {
    const map = new Map();
    for (const other of host.documents.list) {
      const id = hostIdOf(other);
      if (other.closed || other === doc || !id) continue;
      map.set(id, [...(map.get(id) ?? []), ...linksOf(other.editor.state)]);
    }
    return map;
  }
  // A loop the insert or update would make, said in words; null when there is none.
  function loopText(loop, item, save = null) {
    if (!loop) return null;
    if (loop.unknown) return loop.length === 2 && save !== null
      ? `save ${save} of "${item.name}" was recovered by the store at start-up, so what it uses is not known (it may use this project); use another save, or save it again in its own project`
      : `what "${loop.unknown}" uses is not known (its latest save was recovered by the store at start-up), so it may use this project: ${loop.join(' → ')}. Save "${loop.unknown}" again in its own project, then try again`;
    return loop.length === 2 ? `"${item.name}" is the project open here: a project cannot be inserted into itself` : `it would make a loop: ${loop.join(' → ')}. A part cannot contain, through its parts, the project it is inserted into`;
  }
  // Insert Part…: choose a store project (the open one is not offered), get its latest save's geometry, add it, then place it.
  async function insertPart({ project = null } = {}) {
    if (!store.available) return false;
    if (busy || !host.canStart() || !host.isEditable()) { host.notify('Finish or cancel the current command before inserting a part.'); return false; }
    const doc = host.activeDoc();
    const own = hostId();
    const chosen = project ?? await store.pickProject({ title: 'Insert Part: choose the project to insert', exclude: own ? [own] : [], note: 'Every project in the store can be inserted. It comes in as one linked part: its solids, not its history.' });
    if (!chosen) return false;
    if (host.activeDoc() !== doc) { host.notify('The tab changed: Insert Part was not done.', true); return false; }
    return runInsert(doc, chosen);
  }
  async function runInsert(doc, chosen) {
    busy = true;
    let work = job(`Inserting "${chosen.name}"…`);
    try {
      const list = await refreshList({ force: true });
      if (!list) throw new Error('the project store cannot be reached');
      const item = list.find((entry) => entry.id === chosen.id);
      if (!item) throw new Error(`"${chosen.name}" is no longer in the store`);
      const loop = loopText(insertionCycle({ host: hostIdOf(doc), part: item.id, projects: list, ownUses: usesOf(doc.editor.state.features), openUses: openUses(doc) }), item);
      if (loop) throw Object.assign(new Error(loop), { plain: true });
      const { doc: geometry, from } = await obtain({ id: item.id, save: item.save, name: item.name }, work);
      if (host.activeDoc() !== doc || doc.closed) throw new Error('the tab changed while the part was on its way');
      if (geometry.failed) {
        work.done();
        if (!await acceptIncomplete(geometry, 'insert')) { busy = false; host.notify(`Insert Part cancelled · "${item.name}" save ${item.save} is incomplete; nothing was inserted`); return false; }
        if (host.activeDoc() !== doc || doc.closed) throw new Error('the tab changed while the dialog was open');
        work = job(`Inserting "${item.name}"…`);
      }
      if (!host.canStart()) throw new Error('another command was started meanwhile');
      work.update(`Inserting "${item.name}" save ${item.save}…`);
      // The same save already in this document (A3): placed again as an instance of that insertion, checked exactly first; otherwise
      // (or when the check says no) its own copy, as before.
      const found = geometry.failed ? { plan: null, reason: null } : reusePlan(doc.editor.state, geometry, { featureNames: namer(doc.editor.state) });
      let placed = null;
      let own = ownCopyText(found);
      if (found.plan) {
        work.update(`Placing "${item.name}" save ${item.save} again…`);
        placed = await addPlacement(doc, geometry, found.plan, work.signal);
        if (placed.reason) { own = ownCopyText({ reason: `${found.plan.componentName}: ${placed.reason}` }); placed = null; }
        if (host.activeDoc() !== doc || doc.closed) throw new Error('the tab changed while the part was being placed');
      }
      const component = placed ?? await addInsertion(doc, geometry);
      work.done();
      busy = false;
      const incomplete = geometry.failed ? ` · incomplete: ${plural(geometry.failed, 'step', 'steps')} of the part could not be rebuilt and ${geometry.failed === 1 ? 'is' : 'are'} left out (not kept in the store)` : '';
      const how = placed ? ` · another placement of ${placed.of}: it shares its solids and follows its updates (no second copy is kept)` : own ? ` · ${own}` : '';
      host.notify(`Inserted "${item.name}" (save ${item.save}) as ${component.name} · ${geometrySummary(geometry)}${how}${from === 'built' && !geometry.failed ? ' · its solids were built now and kept in the store' : ''}${incomplete} · place it with Move, or press Esc to leave it at the origin`, false, doc);
      if (placed) count('partPlacements');
      // Fusion's Initial Position step: Move on the new component. Accepting or cancelling it leaves the part inserted.
      host.componentUI()?.select(component.id);
      host.startMove();
      return true;
    } catch (error) {
      host.notify(error?.kind === 'aborted' ? `Insert Part stopped · nothing was inserted` : `Could not insert "${chosen.name}": ${error.plain ? error.message : String(error.message).replace(/\.$/, '')}. Nothing was inserted.`, error?.kind === 'aborted' ? false : true, doc);
      return false;
    } finally { if (busy) { busy = false; work.done(); } host.changed(); }
  }
  // One import feature and one new component, as one Undo step, in `doc`. The import must make exactly one body per solid of the
  // part (a string of several solids would make bodies the insertion does not track): checked before it is kept.
  async function addInsertion(doc, geometry) {
    const ed = doc.editor;
    const name = insertionName(ed.state.metadata, geometry.project.name);
    const feature = { ...insertFeature(geometry, { metadata: ed.state.metadata }), name };
    if (!ed.begin(feature)) throw new Error('the editor is busy');
    const id = ed.state.draft.id;
    try {
      await ed.preview({ ...feature, id });
      const accepted = new Set(ed.state.mesh?.bodies.map((body) => body.id) ?? []);
      const made = ed.state.previewMesh?.bodies.map((body) => body.id).filter((body) => !accepted.has(body)) ?? [];
      const ids = createdIds({ ...feature, id }).filter((body) => made.includes(body));
      if (ed.state.error) throw new Error(ed.state.error);
      if (made.length !== geometry.bodies.length || ids.length !== geometry.bodies.length) throw new Error(`the part's ${plural(geometry.bodies.length, 'solid', 'solids')} made ${plural(made.length, 'body', 'bodies')} here`);
      const { metadata, component } = insertionMetadata(ed.state.metadata, geometry, { name, ids, allIds: [...accepted, ...ids] });
      if (!await ed.apply({ ...feature, id }, { metadata })) throw new Error(ed.state.error || 'the part could not be added');
      return { id: component, name };
    } catch (error) { if (ed.state.draft) ed.cancel(); throw error; }
  }

  // Another placement of an insertion already in `doc` (part-reuse.js): one instance step at the marker and one new component, as one
  // Undo step. Before anything changes, the analysis engine builds the document with the step and compares every placed body exactly
  // with the part's solid where a new insertion would put it (part-geometry.js partCompare); after the commit the step must have made
  // exactly those instance bodies, else it is undone. -> { id, name, of } or { reason } (nothing changed).
  async function addPlacement(doc, geometry, plan, signal) {
    const ed = doc.editor;
    const st = ed.state;
    const mark = st.documentId;
    const step = reuseStep(plan);
    const probe = nextFeatureId(st.features);
    const features = resolveFeatures([...geometryFeatures(st), { ...step, id: probe }]);
    const checkCurrent = () => {
      check(signal);
      if (host.activeDoc() !== doc || doc.closed) throw new Error('the tab changed while the part was being checked');
      if (ed.state.documentId !== mark || ed.state.timelinePosition !== st.timelinePosition) throw new Error('the document changed while the part was being checked');
      if (!host.canStart()) throw new Error('another command was started meanwhile');
    };
    let answer;
    for (let attempt = 0; ; attempt++) {
      checkCurrent();
      try { answer = await doc.kernel.analyze(features, { op: 'partCompare', bodies: plan.bodies.map((body) => instanceBodyId(probe, body)), geometry: geometry.bodies.map((body) => body.brep) }); break; }
      catch (error) {
        checkCurrent();
        if (askAgain(error, attempt, signal, doc)) { await sleep(120 * (attempt + 1)); continue; }
        return { reason: `it could not be checked (${String(error.message).replace(/\.$/, '')})` };
      }
    }
    checkCurrent();
    if (!answer?.match) return { reason: `placed again it would not be exactly this save of the part (${answer?.reason ?? 'no answer'})` };
    if (answer.order.some((at, index) => at !== index)) return { reason: "placed again its bodies would not keep the part's order" };
    const name = insertionName(st.metadata, geometry.project.name);
    const allIds = st.mesh?.bodies.map((body) => body.id) ?? [];
    let component = null;
    const result = await ed.insertFeatures([{ feature: step }], ([id]) => { const made = reuseMetadata(ed.state.metadata, geometry, { id, plan, name, allIds }); component = made.component; return made.metadata; });
    if (!result.ok) return { reason: result.error || 'the placement could not be built' };
    const [id] = result.ids;
    const after = ed.state;
    const index = after.features.findIndex((feature) => feature.id === id);
    const expected = plan.bodies.map((body) => instanceBodyId(id, body));
    const reported = new Set((after.mesh?.instances ?? []).filter((item) => item.step === id).map((item) => item.body));
    if (after.featureStates[index]?.status !== 'active' || expected.some((body) => !reported.has(body)) || reported.size !== expected.length) {
      const why = after.featureStates[index]?.error;
      await ed.undo();
      return { reason: why || 'the placement did not make exactly the part\'s bodies' };
    }
    return { id: component, name, of: plan.componentName };
  }

  // The bodies an import step `fid` made in a built model: its targets and `<fid>`, `<fid>.2` … (asset-kernel.js), still from that
  // step (copies a later pattern made carry its source too, under other ids, and are not counted).
  const madeByImport = (st, feature, fid) => (st.mesh?.bodies ?? []).filter((body) => body.source?.feature === fid && ((feature.targets ?? []).includes(body.id) || body.id === fid || body.id.startsWith(`${fid}.`))).length;

  // ---- Get Latest, Use Save, Break Link, Open Part ------------------------------------------------------------------------------
  // The timeline marker must be at the end: an update rebuilds every later step on the new solids and says which now fail; with the
  // marker rolled back, steps after it would be rebuilt later without being checked.
  function markerAtEnd(doc, what) {
    const st = doc.editor.state;
    if (st.timelinePosition === st.features.length) return true;
    const text = `Move the timeline marker to the end before ${what}: every step after the part is rebuilt on its new solids and checked, and steps after the marker would not be.`;
    host.notify('', false, doc); // the result bar below is its one place (docs/MESSAGES.md); only this source's older message goes
    setResult(doc, { kind: 'marker', text, actions: [{ id: 'marker-end', label: 'Move Marker to End', primary: true, run: () => { setResult(doc, null); doc.editor.setTimelinePosition(doc.editor.state.features.length); } }] });
    return false;
  }
  // Every insertion of one part to save `save` (the latest when null), as one Undo step. Says which insertions could not be updated
  // and why, how bodies were matched when that is worth checking, and which later steps of this document now fail (Undo restores the
  // previous version).
  async function getLatest(id, { save = null, quiet = false } = {}) {
    if (busy || !host.canStart() || !host.isEditable()) { host.notify('Finish or cancel the current command first.'); return false; }
    const doc = host.activeDoc();
    const part = parts(doc.editor.state).find((item) => item.id === id);
    if (!part) return false;
    if (!markerAtEnd(doc, save === null ? 'Get Latest' : 'Use Save')) return false;
    busy = true;
    const name = partName(id) ?? part.name;
    let work = job(`Updating "${name}"…`);
    try {
      const list = await refreshList({ force: true });
      if (!list) throw new Error('the project store cannot be reached');
      const item = list.find((entry) => entry.id === id);
      if (!item) throw new Error(deleted?.some((entry) => entry.id === id) ? 'it was deleted in the store; restore it to update' : 'it is not in this project store');
      const target = save ?? item.save;
      const entry = await saveEntry({ id, save: target, name: item.name }, work.signal);
      // The save being used may itself use this project (its own uses when it is not the latest; open tabs' work too): refused.
      const loop = loopText(insertionCycle({ host: hostIdOf(doc), part: id, projects: list, ownUses: usesOf(doc.editor.state.features), openUses: openUses(doc), ...(target !== item.save ? { partUses: entry.uses === undefined ? [] : entry.uses } : {}) }), item, target !== item.save ? target : null);
      if (loop) throw new Error(loop);
      const { doc: geometry } = await obtain({ id, save: target, name: item.name }, { ...work, entry });
      if (doc.closed) throw new Error('its tab was closed');
      if (geometry.failed) {
        work.done();
        if (!await acceptIncomplete(geometry, 'update')) { busy = false; if (!quiet) host.notify(`Update of "${name}" cancelled · save ${target} is incomplete; nothing was changed`); return false; }
        work = job(`Updating "${name}"…`);
      }
      if (host.activeDoc() !== doc) throw new Error('the tab changed while the part was on its way');
      if (!host.canStart()) throw new Error('another command was started meanwhile');
      const result = await applyUpdate(doc, id, geometry);
      work.done(); busy = false;
      const note = geometry.failed ? ` · incomplete: ${plural(geometry.failed, 'step', 'steps')} of the part could not be rebuilt and ${geometry.failed === 1 ? 'is' : 'are'} left out (not kept in the store)` : '';
      if (!quiet) {
        host.notify(result.problem ? '' : result.text + note, false, doc); // a problem is said once, in the result bar with its Undo
        // Steps that now fail, bodies matched by position, or insertions left as they were, stay in view with the way back (Undo, while
        // this update is still the latest step of the document's history).
        const mark = doc.editor.state.documentId;
        if (result.problem) setResult(doc, { kind: result.failed?.length ? 'failed' : 'refused', text: result.text + note, documentId: mark, actions: result.ok ? [{ id: 'undo', label: 'Undo', undoes: mark, run: async () => { if (doc.editor.state.documentId !== mark) return; setResult(doc, null); await doc.editor.undo(); } }] : [] });
        else setResult(doc, null);
      }
      return result.ok;
    } catch (error) {
      if (!quiet) host.notify(error?.kind === 'aborted' ? `Update of "${name}" stopped · nothing was changed` : `Could not update "${name}": ${String(error.message).replace(/\.$/, '')}. Nothing was changed.`, error?.kind !== 'aborted', doc);
      return false;
    } finally { if (busy) { busy = false; work.done(); } host.changed(); renderDialog(); }
  }
  async function applyUpdate(doc, id, geometry) {
    const ed = doc.editor;
    const before = ed.state;
    const fail = (text) => ({ ok: false, problem: true, text });
    // Resolved again now: the insertion may have been undone, or the marker moved, while the part was on its way.
    const part = parts(before).find((item) => item.id === id);
    if (!part) return fail(`Could not update "${geometry.project.name}": that part is no longer in this project. Nothing was changed.`);
    if (before.timelinePosition !== before.features.length) return fail(`Could not update "${geometry.project.name}": the timeline marker was moved; move it to the end and try again. Nothing was changed.`);
    const featureName = namer(before);
    const statusBefore = new Map(before.features.map((feature, index) => [feature.id, before.featureStates[index]?.status]));
    const plan = planUpdate(part, geometry, { features: before.features, metadata: before.metadata, allIds: before.mesh?.bodies.map((body) => body.id) ?? [], featureNames: featureName });
    const refusedText = plan.refused.map(({ insertion, reason }) => `${insertion.state.componentName} was not updated: ${reason}`);
    if (!plan.entries.length) return fail(`"${geometry.project.name}" was not updated. ${refusedText.join(' ')}`);
    const result = await ed.insertFeatures(plan.entries.map(({ after, feature }) => ({ after, feature })), plan.metadataFor, plan.replaceFor);
    if (!result.ok) return fail(`Could not update "${geometry.project.name}": ${result.error || 'the model could not be rebuilt'}. Nothing was changed.`);
    const after = ed.state;
    const statusAfter = new Map(after.features.map((feature, index) => [feature.id, after.featureStates[index]]));
    // An update step that did not build itself, or did not make exactly one body per solid of the part, is not kept.
    const madeBy = (fid) => madeByImport(after, plan.entries[result.ids.indexOf(fid)].feature, fid);
    const wrongCount = result.ids.findIndex((fid, index) => statusAfter.get(fid)?.status === 'active' && madeBy(fid) !== plan.entries[index].bodies.length);
    // Its placements (A3) must follow: each instance step that placed it and was built before is built again, and places every body
    // of the new save.
    const brokenPlacement = plan.entries.flatMap((entry) => entry.placements).find((placement) => statusBefore.get(placement.step) === 'active' && statusAfter.get(placement.step)?.status !== 'active');
    if (result.ids.some((fid) => statusAfter.get(fid)?.status !== 'active') || wrongCount >= 0 || brokenPlacement) {
      const why = wrongCount >= 0 ? `the part's ${plural(plan.entries[wrongCount].bodies.length, 'solid', 'solids')} made ${plural(madeBy(result.ids[wrongCount]), 'body', 'bodies')} here`
        : brokenPlacement && result.ids.every((fid) => statusAfter.get(fid)?.status === 'active') ? `its placement ${featureName(brokenPlacement.step)} could not follow it (${statusAfter.get(brokenPlacement.step)?.error ?? 'it no longer builds'})`
        : result.ids.map((fid) => statusAfter.get(fid)?.error).find(Boolean) ?? 'the new solids could not be placed';
      await ed.undo();
      return fail(`Could not update "${geometry.project.name}": ${why}. Nothing was changed.`);
    }
    const failed = after.features.filter((feature) => statusBefore.get(feature.id) === 'active' && statusAfter.get(feature.id)?.status === 'error').map((feature) => featureName(feature.id));
    const updated = plan.entries.map((entry) => { const names = followers(entry.insertion); return `${entry.insertion.state.componentName}${names.length ? ` (with ${plural(names.length, 'placement', 'placements')} that ${names.length === 1 ? 'follows' : 'follow'} it: ${listNames(names)})` : ''}`; });
    const matched = matchReport(plan.entries);
    // The steps that now fail are named once, by the canvas notice and the timeline (docs/MESSAGES.md); this message keeps the way back.
    const failText = failed.length ? ` ${plural(failed.length, 'step', 'steps')} of this project now ${failed.length === 1 ? 'fails' : 'fail'}: Undo restores the previous version.` : '';
    return {
      ok: true, problem: Boolean(failed.length || plan.refused.length || matched), failed,
      text: `Updated "${geometry.project.name}" to save ${geometry.project.save} in ${listNames(updated)}.${matched ? ` ${matched}` : ''}${refusedText.length ? ` ${refusedText.join(' ')}` : ''}${failText}`,
    };
  }
  async function getAllLatest() {
    const doc = host.activeDoc();
    const behind = parts(doc.editor.state).filter((part) => part.versions.some((version) => statusOf(part, version).state === 'behind'));
    if (!behind.length) { host.notify('Every linked part is up to date.'); return; }
    if (!markerAtEnd(doc, 'Get All Latest')) return;
    for (const part of behind) { if (host.activeDoc() !== doc) return; await getLatest(part.id); }
  }
  async function useSave(id, save) { return getLatest(id, { save }); }
  async function confirmBreak(id, first) {
    const doc = host.activeDoc();
    const part = parts(doc.editor.state).find((item) => item.id === id);
    const insertion = part?.insertions.find((item) => item.first === first);
    if (!insertion) return false;
    const name = partName(id) ?? part.name;
    const names = followers(insertion);
    const also = names.length ? ` Its ${names.length === 1 ? 'placement' : `${names.length} placements`} (${listNames(names)}) ${names.length === 1 ? 'shares' : 'share'} its solid and ${names.length === 1 ? 'follows' : 'follow'} it: ${names.length === 1 ? 'it is' : 'they are'} unlinked with it and stay${names.length === 1 ? 's' : ''} where ${names.length === 1 ? 'it is' : 'they are'}.` : '';
    const ok = await store.confirm(`Break the link of ${insertion.state.componentName}?`,
      `${insertion.state.componentName} becomes an ordinary component with an imported solid: it keeps the solid of save ${insertion.version} of "${name}" exactly where it is, but not the part's history, and it is no longer updated from "${name}".${also} Undo puts the link back.`, 'Break Link');
    if (!ok) return false;
    const st = doc.editor.state;
    // Resolved again: the insertion may have changed while the dialog was open.
    const still = parts(st).find((item) => item.id === id)?.insertions.find((item) => item.first === first);
    if (!still || doc.closed) { host.notify('That part is no longer in this project: nothing was changed.', true); return false; }
    const next = breakLink(st.features, still);
    const done = await doc.editor.replaceDocument(next, st.metadata);
    // One message: "Could not break the link: …" carries the editor's error, whose own copy is then dropped (docs/MESSAGES.md).
    const why = done ? '' : doc.editor.state.error;
    if (why) doc.editor.dismissError?.();
    host.notify(done ? `${insertion.state.componentName} is no longer linked to "${name}" · it keeps its solid` : `Could not break the link: ${why || 'the editor is busy'}`, !done, doc);
    renderDialog();
    return done;
  }
  async function openPart(id) {
    const summary = (await refreshList({ force: true }))?.find((item) => item.id === id) ?? projects?.find((item) => item.id === id);
    if (!summary) { host.notify('That part is not in the store (it may have been deleted).', true); return false; }
    closeDialog();
    return store.openProject(summary, { skipOffer: false });
  }

  // ---- The Linked Parts list ------------------------------------------------------------------------------------------------------
  const dialog = document.createElement('dialog');
  dialog.id = 'linked-parts-dialog';
  dialog.className = 'store-dialog parts-dialog';
  dialog.setAttribute('aria-label', 'Linked Parts');
  document.body.append(dialog);
  dialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  const savesOf = new Map(); // part id -> saves list (Use Save…)
  function renderDialog() {
    if (!dialog.open) return;
    const all = parts();
    const anyBehind = all.some((part) => part.versions.some((version) => statusOf(part, version).state === 'behind'));
    const editable = host.isEditable() && host.canStart() && !busy;
    dialog.innerHTML = `<header><h2>Linked Parts</h2><button type="button" class="parts-close" aria-label="Close" title="Close (Esc)">×</button></header>`
      + `<div class="parts-scroll"><p class="muted">${store.available ? 'Parts are store projects inserted here: each insertion keeps a copy of the part\'s solids and the save it came from; inserting the same save again places that insertion again (it shares its solids and follows its updates).' : 'The project store is not available: the sources of these parts cannot be checked. Their solids are kept in this project.'}</p>`
      + (all.length ? `<ul class="parts-list">${all.map((part) => {
        const name = partName(part.id) ?? part.name;
        const worst = partState(part);
        const saves = savesOf.get(part.id);
        return `<li data-part="${esc(part.id)}" data-state="${esc(worst.state)}"><div class="parts-head"><span class="parts-mark" data-state="${esc(worst.state)}"><svg class="icon" aria-hidden="true"><use href="#i-part-link" /></svg>${esc(statusMark(worst.state))}</span> <strong>${esc(name)}</strong> <span class="muted">${esc(plural(part.insertions.length, 'insertion', 'insertions'))}</span></div>`
          + `<ul class="parts-insertions">${part.insertions.map((insertion) => { const status = statusOf(part, insertion.version); return `<li data-first="${esc(insertion.first)}" data-state="${esc(status.state)}"><span>${esc(insertion.state.componentName)} · <span class="parts-status">${esc(status.text)}</span>${followers(insertion).length ? ` · <span class="parts-placements" data-count="${followers(insertion).length}">placed again as ${esc(listNames(followers(insertion)))}</span>` : ''}${insertion.state.ok ? '' : ` · <span class="parts-problem">cannot be updated: ${esc(insertion.state.reason)}</span>`}</span><button type="button" data-act="break" ${editable ? '' : 'disabled'} title="Keep the solid, drop the link">Break Link…</button></li>`; }).join('')}</ul>`
          + (store.available ? `<div class="parts-actions"><button type="button" data-act="latest" class="${worst.state === 'behind' ? 'primary' : ''}" ${editable && worst.state === 'behind' ? '' : 'disabled'}>${worst.state === 'behind' ? `Get Latest (save ${esc(worst.latest)})` : 'Get Latest'}</button>`
            + `<button type="button" data-act="saves" ${['current', 'behind', 'deleted'].includes(worst.state) ? '' : 'disabled'}>Use Save…</button><button type="button" data-act="open" ${['current', 'behind'].includes(worst.state) ? '' : 'disabled'}>Open Part</button></div>` : '')
          + (saves ? `<div class="parts-saves">${saves.error ? `<p class="muted">Could not list its saves: ${esc(saves.error)}</p>` : `<label>Use save <select data-act="pick-save" aria-label="Save of ${esc(name)} to use">${saves.list.slice().reverse().map((entry) => `<option value="${esc(entry.save)}">Save ${esc(entry.save)}${entry.recovered ? ' · recovered' : ''}${entry.machine ? ` · ${esc(entry.machine)}` : ''}${part.versions.includes(entry.save) ? ' (in use)' : ''}</option>`).join('')}</select></label><button type="button" data-act="use" ${editable ? '' : 'disabled'}>Use This Save</button>`}</div>` : '')
          + '</li>';
      }).join('')}</ul>` : '<p class="muted">This project has no linked parts. Insert ▸ Insert Part… adds one from the store.</p>')
      + '</div><footer>'
      + (store.available ? `<button type="button" data-act="all" ${editable && anyBehind ? '' : 'disabled'}>Get All Latest</button><button type="button" data-act="insert" ${editable ? '' : 'disabled'}>Insert Part…</button>` : '')
      + '<button type="button" data-act="close" class="primary">Close</button></footer>';
  }
  function openDialog() {
    if (!dialog.open) { dialog._invoker = document.activeElement; dialog.showModal(); }
    renderDialog();
    void refreshList({ force: true });
    dialog.querySelector('[data-act="close"]')?.focus();
  }
  function closeDialog() { if (dialog.open) dialog.close(); }
  dialog.addEventListener('close', () => { savesOf.clear(); host.changed(); if (dialog._invoker?.isConnected) dialog._invoker.focus(); });
  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    const act = button.dataset.act;
    const id = button.closest('[data-part]')?.dataset.part;
    if (act === 'close' || (event.target.closest('.parts-close'))) { closeDialog(); return; }
    if (act === 'all') { await getAllLatest(); renderDialog(); return; }
    if (act === 'insert') { closeDialog(); await insertPart(); return; }
    if (act === 'latest' && id) { await getLatest(id); renderDialog(); return; }
    if (act === 'open' && id) { await openPart(id); return; }
    if (act === 'break' && id) { await confirmBreak(id, button.closest('[data-first]').dataset.first); return; }
    if (act === 'saves' && id) {
      if (savesOf.has(id)) { savesOf.delete(id); renderDialog(); return; }
      try { savesOf.set(id, { list: (await client.saves(id)).saves }); } catch (error) { savesOf.set(id, { error: storeFailure(error) }); }
      renderDialog();
      return;
    }
    if (act === 'use' && id) {
      const save = Number(button.closest('[data-part]').querySelector('[data-act="pick-save"]').value);
      if (Number.isInteger(save) && save > 0) { savesOf.delete(id); await useSave(id, save); renderDialog(); }
    }
  });
  dialog.addEventListener('click', (event) => { if (event.target.closest('.parts-close')) closeDialog(); });

  // ---- Save Component as Part ----------------------------------------------------------------------------------------------------
  const saveDialog = document.createElement('dialog');
  saveDialog.id = 'save-part-dialog';
  saveDialog.className = 'store-dialog parts-dialog';
  document.body.append(saveDialog);
  saveDialog.addEventListener('keydown', (event) => { if (event.key !== 'Tab') event.stopPropagation(); });
  // The dialog: the name, whether the part keeps its history (and, when it cannot, why, before anything is saved), and the link.
  const askSave = (options) => askInTurn(() => new Promise((resolve) => {
    const { title, name, withHistory, reasons, verification, steps } = options;
    saveDialog.dataset.history = String(withHistory);
    saveDialog.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>`
      + `<label>Part name<input id="save-part-name" type="text" maxlength="80" value="${esc(name)}" autocomplete="off" spellcheck="false"></label>`
      + (withHistory
        ? `<p class="parts-history" data-fact="history">The part keeps its history: ${plural(steps, 'step', 'steps')} of this project that make and edit it go into the new project, in their order and where they are now. It is rebuilt and checked against the component before it is saved.</p>`
        : `<div class="parts-warning" data-fact="solid"><p><strong>The part will be a plain solid without editable history.</strong> ${esc(verification ?? 'It depends on things outside the component:')}</p>${reasons?.length ? `<ul>${reasons.map((reason) => `<li>${esc(reason.text)}${reason.names?.length && !reason.names.every((name) => reason.text.includes(name)) ? ` <span class="muted">(${esc(listNames(reason.names))}${reason.more ? ` and ${reason.more} more` : ''})</span>` : ''}</li>`).join('')}</ul>` : ''}<p>Its exact solids are saved as they are now; edit the part's own project to change it later.</p></div>`)
      + '<label class="parts-check"><input id="save-part-link" type="checkbox" checked> Replace this component with a link to the new part</label>'
      + '<p class="muted">The new project is saved in the store (save 1). The component\'s own steps stay in this timeline; from the link on, its bodies come from the part.</p>'
      + `<footer><button type="submit" value="ok" class="primary" id="save-part-ok">${withHistory ? 'Save as Part' : 'Continue'}</button><button type="button" id="save-part-cancel">Cancel</button></footer></form>`;
    const form = saveDialog.querySelector('form');
    const field = saveDialog.querySelector('#save-part-name');
    let answer = null;
    form.addEventListener('submit', () => { answer = { name: field.value.trim() || name, link: saveDialog.querySelector('#save-part-link').checked }; });
    saveDialog.querySelector('#save-part-cancel').addEventListener('click', () => saveDialog.close('cancel'));
    const done = () => { saveDialog.removeEventListener('close', done); resolve(saveDialog.returnValue === 'ok' ? answer : null); };
    saveDialog.addEventListener('close', done);
    saveDialog.returnValue = '';
    saveDialog.showModal();
    field.focus(); field.select();
  }));
  async function saveAsPart(componentId) {
    if (!store.available) return false;
    if (busy || !host.canStart() || !host.isEditable()) { host.notify('Finish or cancel the current command before saving a part.'); return false; }
    const doc = host.activeDoc();
    const ed = doc.editor;
    const st = ed.state;
    // The document as it was when Save as Part started; every step after a wait checks it still is (whichever tab is shown).
    const unchanged = () => !doc.closed && ed.state.documentId === st.documentId && ed.state.timelinePosition === st.timelinePosition && !ed.state.draft && !ed.state.pending;
    if (st.timelinePosition !== st.features.length) { host.notify('Move the timeline marker to the end before saving a component as a part.', true); return false; }
    const bodies = st.mesh?.bodies ?? [];
    const assembly = assemblyOf(st.metadata);
    const row = componentRows(assembly, bodies.map((body) => body.id)).find((item) => item.id === componentId);
    if (!row || componentId === ROOT) { host.notify('Choose a component (not the root) to save as a part.', true); return false; }
    if (!row.directBodies.length) { host.notify(`${row.name} has no bodies to save as a part.`, true); return false; }
    if (parts(st).some((part) => part.insertions.some((insertion) => insertion.state.component === componentId))) { host.notify(`${row.name} is a linked part already: Open Part edits its own project.`, true); return false; }
    const plan = selfContained({ features: st.features, metadata: st.metadata, bodies, component: componentId, featureName: namer(st) });
    let answer = await askSave({ title: `Save "${row.name}" as a part`, name: row.name, withHistory: plan.ok, reasons: plan.reasons, steps: plan.features.length });
    if (!answer) { host.notify('Save as Part cancelled · nothing was saved.'); return false; }
    if (host.activeDoc() !== doc || !unchanged()) { host.notify('The project changed while the dialog was open: Save as Part was not done.', true); return false; }
    busy = true;
    let work = job(`Saving "${answer.name}" as a part…`);
    const placeholder = { id: 'pendingpart00000000', save: 1, name: answer.name };
    let made = null;
    try {
      // The component's exact solids now, in its body order (the solid-only part, and the check of a rebuilt one).
      work.update(`Saving "${answer.name}" as a part · reading the component's solids…`);
      const ownPlan = geometryPlan(st.metadata, row.directBodies.map((id) => bodies.find((body) => body.id === id)).filter(Boolean));
      if (ownPlan.bodies.length !== row.directBodies.length) throw Object.assign(new Error(`${row.name} has bodies that are not plain solids (${listNames(Object.entries(ownPlan.skipped).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`))}); only solids can be saved as a part.`), { plain: true });
      const solids = await produce(doc, placeholder, { signal: work.signal, only: ownPlan.bodies.map((body) => body.id) });
      let documentForPart = null;
      let geometry = solids;
      let withHistory = false;
      let targets = ownPlan.bodies.map((body) => body.id);
      if (plan.ok) {
        work.update(`Saving "${answer.name}" as a part · rebuilding its history on its own to check it…`);
        const candidate = partDocument({ features: st.features, metadata: st.metadata, bodies, component: componentId, plan });
        const verified = await verifyHistory(doc, candidate, placeholder, targets, work);
        if (verified.match) {
          documentForPart = candidate; geometry = verified.doc; withHistory = true;
          // Body i of the part is the component's body verified.order.indexOf(i): the link replaces them in the part's order.
          targets = geometry.bodies.map((_, index) => targets[verified.order.indexOf(index)]);
        } else {
          work.done();
          count('partVerifyFailed');
          answer = await askSave({ title: `Save "${row.name}" as a part`, name: answer.name, withHistory: false, reasons: [], verification: `Rebuilding its history on its own did not give the same solid (${verified.reason}), so its history cannot go with it.` });
          if (!answer) { busy = false; host.notify('Save as Part cancelled · nothing was saved.'); return false; }
          if (!unchanged()) throw Object.assign(new Error('the project changed while the dialog was open'), { plain: true });
          work = job(`Saving "${answer.name}" as a part…`);
        }
      }
      documentForPart ??= solidPartDocument({ name: answer.name, geometry: solids.bodies.map((body) => body.brep), looks: solids.bodies });
      const text = prepareProject(documentForPart).write(answer.name);
      const sha256 = await sha256Hex(new Blob([text]));
      // Immediately before the project is made: still the document that was read and checked.
      check(work.signal);
      if (!unchanged()) throw Object.assign(new Error('the project changed while the part was being checked'), { plain: true });
      work.update(`Saving "${answer.name}" as a part · saving the new project to the store…`);
      // Once the body is on its way it is not stopped: the store may keep it whatever becomes of this request.
      try {
        made = await client.create({ body: text, name: answer.name, machine: store.machine, note: `Saved as a part from "${doc.project?.name ?? 'a project'}"${withHistory ? ', with its history' : ', as a solid'}`, uses: usesOf(documentForPart.features) });
        store.noteSuccess();
      } catch (error) {
        // Sent, but no answer: whether the store kept it is asked of the store before anything is said.
        const found = error?.sent ? await createdWith(answer.name, sha256) : null;
        if (!found) throw Object.assign(error, { maybeSaved: found === undefined });
        made = found;
      }
      geometry = validateGeometry(geometryDocument(geometry, { project: { id: made.id, save: made.save, name: made.name }, sha256, failed: 0 }), { id: made.id, save: made.save });
      try { await client.putGeometry(made.id, made.save, geometryText(geometry)); } catch (error) { store.noteFailure(error); }
      void refreshList({ force: true });
      let linked = false;
      let notLinked = '';
      if (answer.link) {
        if (work.signal.aborted) notLinked = 'it was stopped before the link';
        else if (!unchanged()) notLinked = 'this project changed meanwhile';
        else {
          work.update(`Linking ${row.name} to "${made.name}"…`);
          const feature = replaceWithLink({ doc: geometry, component: { bodies: targets }, name: row.name, metadata: st.metadata });
          const result = await ed.insertFeatures([{ after: null, feature }], (ids) => ownershipAfterReplace(st.metadata, componentId, { targets, created: createdIds({ ...feature, id: ids[0] }), acceptedIds: bodies.map((body) => body.id) }));
          if (!result.ok) notLinked = String(result.error || 'the model could not be rebuilt').replace(/\.$/, '');
          else {
            // The link step must build, and make exactly the part's bodies; else it is undone.
            const after = ed.state;
            const status = after.featureStates[after.features.findIndex((item) => item.id === result.ids[0])];
            const bodiesMade = madeByImport(after, feature, result.ids[0]);
            if (status?.status !== 'active' || bodiesMade !== geometry.bodies.length) {
              notLinked = String(status?.status !== 'active' ? status?.error || 'the link step failed' : `the part's ${plural(geometry.bodies.length, 'solid', 'solids')} made ${plural(bodiesMade, 'body', 'bodies')} here`).replace(/\.$/, '');
              if (ed.state.documentId === after.documentId) await ed.undo();
            } else linked = true;
          }
        }
      }
      work.done(); busy = false;
      lastSaved = made;
      const said = `Saved "${made.name}" as a part in the store (save 1, ${withHistory ? `with its history: ${plural(documentForPart.features.length, 'step', 'steps')}` : 'as a solid without history'})${linked ? ` · ${row.name} is now linked to it; Undo removes the link and keeps the new project in the store` : notLinked ? ` · ${row.name} was not replaced by a link: ${notLinked}` : ''}`;
      host.notify('', false, doc); // said once, in the result bar with Open Part; only this source's older message goes
      setResult(doc, { kind: notLinked ? 'saved-part-unlinked' : 'saved-part', text: said, actions: [{ id: 'open-part', label: 'Open Part', primary: true, run: () => { setResult(doc, null); return openPart(made.id); } }] });
      return true;
    } catch (error) {
      const why = String(error?.message ?? error).replace(/\.$/, '');
      host.notify(made ? `"${made.name}" was saved in the store (save 1), but ${row.name} was not replaced by a link: ${why}.`
        : error?.maybeSaved ? `The store did not confirm the new part "${answer.name}": it may have been saved (${why}). Look for it in the Projects panel before saving it again.`
          : error?.kind === 'aborted' ? 'Save as Part stopped · nothing was saved'
            : error.plain ? `${error.message}. Nothing was saved.` : `Could not save the part: ${why}. Nothing was saved.`, error?.kind !== 'aborted' || Boolean(made), doc);
      return false;
    } finally { if (busy) { busy = false; work.done(); } host.changed(); }
  }
  // A new project the store may have kept although its answer was lost: a project of that name whose save 1 is exactly the body that
  // was sent (by its sha256). -> { id, name, save }, null when the store says it has none, undefined when it cannot be asked.
  async function createdWith(name, sha256) {
    try {
      const list = await client.list();
      for (const item of list.filter((entry) => entry.name === name && entry.save === 1)) {
        const { saves } = await client.saves(item.id);
        if (saves[0]?.sha256 === sha256) return { id: item.id, name: item.name, save: 1 };
      }
      return null;
    } catch { return undefined; }
  }
  let lastSaved = null;
  // The candidate part document rebuilt in a hidden document, and compared exactly with the component's bodies where they are in
  // `doc` (its own engine and model, whichever tab is shown).
  async function verifyHistory(doc, candidate, project, targets, work) {
    const hidden = host.createHidden();
    try {
      if (!await orStop(hidden.ready(), work.signal)) return { match: false, reason: 'no geometry engine could be started to check it' };
      const loaded = await orStop(hidden.editor.load(candidate), work.signal);
      if (!loaded.ok) return { match: false, reason: loaded.error || 'it could not be rebuilt' };
      if (loaded.failed?.length) return { match: false, reason: `${plural(loaded.failed.length, 'step', 'steps')} failed on their own` };
      const rebuilt = await produce(hidden, project, { signal: work.signal });
      for (let attempt = 0; ; attempt++) {
        check(work.signal);
        try {
          const answer = await doc.kernel.analyze(resolveFeatures(geometryFeatures(doc.editor.state)), { op: 'partCompare', bodies: targets, geometry: rebuilt.bodies.map((body) => body.brep) });
          return answer.match ? { match: true, doc: rebuilt, order: answer.order } : { match: false, reason: answer.reason };
        } catch (error) { if (askAgain(error, attempt, work.signal, doc)) { await sleep(120 * (attempt + 1)); continue; } throw error; }
      }
    } catch (error) {
      if (error?.kind === 'aborted') throw error;
      return { match: false, reason: String(error.message).replace(/\.$/, '') };
    } finally { hidden.dispose(); releaseUnlessShown(doc); }
  }

  // ---- The Projects panel (store-panel.js asks) --------------------------------------------------------------------------------
  const panelParts = {
    // Uses and Used in of a project in its detail pane, as Fusion's data panel shows them.
    // A latest save the store recovered at start-up does not say what it uses (`uses: null`): said as not known.
    async details(row) {
      const uses = row.uses ?? [];
      let usedIn = [];
      try { usedIn = await client.usedIn(row.id); } catch (error) { store.noteFailure(error); return { error: storeFailure(error) }; }
      const list = projects ?? [];
      const name = (id) => list.find((item) => item.id === id)?.name ?? deleted?.find((item) => item.id === id)?.name ?? 'a project not in the list';
      const latest = (id) => list.find((item) => item.id === id)?.save ?? null;
      return {
        unknown: row.uses === null,
        uses: uses.map((use) => ({ id: use.id, name: name(use.id), pinned: use.save, latest: latest(use.id) })),
        usedIn: usedIn.map((item) => ({ ...item, latest: row.save })),
      };
    },
    canInsert: (row) => store.available && host.isEditable() && host.canStart() && !busy && row.id !== hostId(),
    insert: (row) => runInsert(host.activeDoc(), row),
    // Before a delete: how many projects use it, named (up to five), and what that means for them; projects whose latest save does not
    // say what it uses (recovered by the store) may use it too.
    async deleteNote(row) {
      const unknown = (projects ?? []).filter((item) => item.id !== row.id && item.uses === null).map((item) => `"${item.name}"`);
      const maybe = unknown.length ? ` What ${listNames(unknown)} ${unknown.length === 1 ? 'uses' : 'use'} is not known (recovered by the store at start-up), so ${unknown.length === 1 ? 'it' : 'they'} may use it too.` : '';
      if (!row.usedInCount) return maybe;
      let usedIn = [];
      try { usedIn = await client.usedIn(row.id); } catch { usedIn = []; }
      const names = [...new Set(usedIn.map((item) => item.name))];
      return ` ${plural(row.usedInCount, 'project uses', 'projects use')} it as a linked part${names.length ? ` (${listNames(names.map((n) => `"${n}"`))})` : ''}: their inserted copies keep working, but cannot be updated unless it is restored.${maybe}`;
    },
    // The picker for Insert Part: the open project is not offered.
  };

  return {
    insertPart, getLatest, getAllLatest, useSave, openPart, saveAsPart, openDialog, closeDialog, partOf, partMenu, panelParts,
    confirmBreak, refreshList,
    get active() { return busy || dialog.open || saveDialog.open; },
    get lastSaved() { return lastSaved; },
    hasLinks: () => parts().length > 0,
    // Called on every render: the notice of the shown document, the dialog's list, the test hook.
    sync() {
      showNotice();
      renderDialog();
      if (store.available && projects === null && !listing && hasProjectLinks(state().features)) void refreshList();
      const all = parts();
      const hook = all.map((part) => ({ id: part.id, name: partName(part.id) ?? part.name, versions: part.versions, status: partState(part).state, insertions: part.insertions.map((item) => ({ first: item.first, last: item.last, component: item.state.componentName, ok: item.state.ok, version: item.version, ...(item.state.ok ? {} : { reason: item.state.reason }), placements: item.placements.map((placement) => ({ step: placement.step, kind: placement.kind, components: placement.state.names, following: placement.state.following.length })) })) }));
      const text = hook.length ? JSON.stringify(hook) : null;
      const root = document.documentElement;
      if (text) root.dataset.linkedParts = text; else delete root.dataset.linkedParts;
    },
  };
}
