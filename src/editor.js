import { featureEqual, featureName, isFaceEdit, isMove, isReferenceFeature, nextFeatureId } from './document.js';
import { isRound, sameRoundStep } from './round.js';
import { dropOverriddenExpressions, evaluateParameters, modelNames, prepareParameters, settleNames } from './parameters.js';
import { isIdentityFaceEdit } from './face-edit.js';
import { isIdentityMove } from './move-math.js';
import { shareLabelToken } from './geometry-token.js';
import { assetNameRequired, isAssetFeature } from './asset-features.js';
import { deletionImpact, timelinePlan } from './timeline.js';
import { deepFreeze, jsonEqual, stateFreezing } from './immutable.js';
import { nameBodies } from './body-mention.js';
import { withTargets } from './extrude-targets.js';
import { reconcileComponentPatterns } from './component-pattern.js';
import { applyFaceRefresh } from './face-names.js';

// Undo/Redo visits document transactions. The timeline marker is an independent view
// cursor: moving it never truncates the document or creates an Undo step.
//
// Nothing is copied: `state` hands out the editor's own documents, features, metadata and step states, and the values
// passed in (a previewed or applied feature, an opened or replaced document) become the editor's own. They are immutable
// (immutable.js, deep-frozen while freezing is on): each history entry is an array of feature objects, and a change makes
// new objects only for what it changes, so an entry shares every other feature with the one before it.
// `onProgress(update)` hears how far the evaluation of a pending operation (not a preview) is (evaluation-progress.js); updates of
// an operation that was superseded or stopped are not passed on. A step's update carries its `label` as the timeline names it, from
// the document being built (while a project opens, the editor's own document is still the one before it).
//
// Document-state serials are unique across every editor of the page: each open document (document tab) has its own editor, and
// caches keyed by `documentId` (expression fields, Change Parameters, the status line) must never mistake one document's state
// for another's after a tab switch.
let entrySerial = 0;
export function createEditor(kernel, onChange = () => {}, { onProgress = null } = {}) {
  let history = [[]];
  let positions = [0];
  let cursor = 0;
  let metadataHistory = [{}];
  // One serial per document state (history entry). Undo/Redo revisit entries, so a project saved at an entry is clean again when
  // the cursor returns to it; timeline-marker moves create no entry, so they never make a project dirty.
  let entryIds = [++entrySerial];
  let timelinePosition = 0;
  let featureStates = [];
  let activeFeatures = [];
  let highWaterId = 0;
  let mesh = null;
  let draft = null; // { index: null for insertion, position, feature, resolved, session }
  // Editing an accepted step is one kernel edit session: its previews and its Apply ask the kernel to keep the exact input of
  // that step (kernel.js createDocumentEvaluator), and Apply or Cancel end it. A new step has no session: it is the last step.
  let sessionSerial = 0;
  const sessionOptions = (options, session = draft?.session, before = draft?.feature.id) => session ? { ...options, session: { id: session, before } } : options;
  // The kernel checks a Fillet / Chamfer being edited more strictly than one rebuilt from the document (kernel.js editedFeatures):
  // a round draft is edited when it is new or differs from the step it replaces. An unchanged re-edit, or one whose edges were only
  // found again where an earlier step moved them (round.js sameRoundStep), is rebuilt as the document has it. Other steps' options
  // are left as they are.
  const editedOptions = (options, feature) => {
    if (!draft || !isRound(feature)) return options;
    const step = draft.index !== null ? features()[draft.index] : null;
    return step && (featureEqual(step, feature) || sameRoundStep(step, feature)) ? options : { ...options, edited: [feature.id] };
  };
  const endSession = (session) => { if (session) kernel.endSession?.(session); };
  let pending = false;
  let exporting = null; // what File > Export is doing while it meshes the model (a status line text), else null
  // What the pending operation is ('undo', 'redo', 'marker', 'rename', 'suppress', 'unsuppress', 'delete', 'parameters', 'change',
  // 'apply', 'open'), for the status line and for what Stop reports.
  let operation = '';
  let error = '';
  let revision = 0;
  // `epoch` fences everything a preview may not outlive: an edit session that ended (Apply, Cancel, a new begin), a discarded
  // preview, an Undo/Redo or other change, Stop. `revision` also counts every preview request; `shownRevision` is the request
  // whose result is on screen (previewMesh) and `shownKey` its candidate (previewKey).
  let epoch = 0;
  let shownRevision = 0;
  let shownKey = null;
  // The draft a refused quiet request goes back to when no preview is on screen: the draft before the newest request (normal or
  // quiet), carried over the requests asked while it was unsettled (each of those is a size never shown).
  let quietBefore = null;
  let previewMesh = null;
  let previewFeature = null;
  let previewPending = false;
  // Step states of the shown preview's document (a joint drive must not quietly break a later step).
  let previewStates = null;
  let activePreview = null;
  let queuedPreview = null;
  const rawMessage = (cause) => cause instanceof Error ? cause.message : String(cause);
  const features = () => history[cursor];
  // A failure as the views show it: a body the kernel mentions (body-mention.js) gets the name the Browser shows for it now, the
  // position of that body in the accepted model's mesh, or else the step that made it. Step states keep the kernel's mention and
  // are named as they are handed out (state()), so that they follow the model on screen.
  const stepOf = (id) => {
    const document = features();
    const maker = document.filter((feature) => id === feature.id || id.startsWith(`${feature.id}.`)).sort((a, b) => b.id.length - a.id.length)[0];
    return maker ? maker.name || featureName(document, maker.id) : '';
  };
  const named = (text) => nameBodies(text, mesh?.bodies, stepOf);
  const message = (cause) => named(rawMessage(cause));
  const namedLists = new WeakMap();
  const namedStates = (states) => {
    if (!Array.isArray(states) || !states.some((item) => typeof item?.error === 'string' && item.error.includes('{body:'))) return states;
    const kept = namedLists.get(states);
    if (kept && kept.mesh === mesh && kept.features === features()) return kept.list;
    const list = states.map((item) => (typeof item?.error === 'string' && item.error.includes('{body:') ? { ...item, error: named(item.error) } : item));
    namedLists.set(states, { mesh, features: features(), list });
    return list;
  };
  const metadataCopy = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Document metadata must be an object.');
    const seen = new Set();
    const visit = item => {
      if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('Metadata numbers must be finite.');
      if (item === undefined || ['function','symbol','bigint'].includes(typeof item)) throw new Error('Metadata must contain JSON values.');
      if (item && typeof item === 'object') {
        if (seen.has(item)) throw new Error('Metadata cannot contain cycles.');
        if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) throw new Error('Metadata must contain plain data.');
        seen.add(item); Object.values(item).forEach(visit); seen.delete(item);
      }
    };
    visit(value);
    const text = JSON.stringify(value); if (text.length > 10000000) throw new Error('Document metadata exceeds its byte budget.');
    return JSON.parse(text);
  };
  // Only pairs created by renameFeature can share their accepted geometry. Keep the exact arrays as
  // witnesses, so a face refresh, an unrelated edit or a different marker falls back to evaluation.
  const labels = new WeakMap();
  const relabel = (document, index) => {
    const feature = document[index];
    const at = activeFeatures.findIndex((step) => step.id === feature.id);
    if (at < 0) return; // suppressed or after the marker
    const next = activeFeatures.with(at, feature);
    shareLabelToken(activeFeatures, next);
    activeFeatures = next;
  };
  const canRelabel = () => !featureStates.some((state) => state.status === 'error');
  const commitEntry = (document, metadata) => {
    positions[cursor] = timelinePosition;
    history = [...history.slice(0, cursor + 1), deepFreeze(document)];
    positions = [...positions.slice(0, cursor + 1), timelinePosition];
    metadataHistory = [...metadataHistory.slice(0, cursor + 1), metadata];
    entryIds = [...entryIds.slice(0, cursor + 1), ++entrySerial];
    cursor++;
    supersede(); error = ''; publish();
  };
  const commitMetadata = value => {
    const next = deepFreeze(metadataCopy(value));
    if (JSON.stringify(next) === JSON.stringify(metadataHistory[cursor])) return false;
    commitEntry(features(), next);
    return true;
  };
  const moveHistory = nextCursor => {
    const [before, after] = nextCursor < cursor ? [history[nextCursor], features()] : [features(), history[nextCursor]];
    const label = labels.get(after);
    if (label?.before === before && positions[nextCursor] === timelinePosition && canRelabel()) {
      relabel(history[nextCursor], label.index);
    } else if (positions[nextCursor] !== timelinePosition || !jsonEqual(history[nextCursor], history[cursor])) return evaluate(history[nextCursor], nextCursor, positions[nextCursor], null, metadataHistory[nextCursor], { operation: nextCursor < cursor ? 'undo' : 'redo' });
    positions[cursor]=timelinePosition;
    cursor=nextCursor; supersede(); error=''; publish(); return Promise.resolve(true);
  };

  // A document with its expressions evaluated (parameters.js): the features with their current values and the features whose
  // expressions cannot be applied, which every build treats as failed steps (shown on the timeline for repair).
  const prepared = (document, metadata = metadataHistory[cursor]) => {
    const result = prepareParameters(document, metadata);
    return { document: result.features, failures: result.failures };
  };
  // The metadata a new version of the document commits with: model parameter names kept where their inputs still exist (names
  // must be settled before expressions are evaluated, so `d7` still means what it meant). Undo/Redo entries carry their own.
  // The current entry's names are computed once per entry (a preview per keystroke reuses them).
  let namesOf = { id: null, names: null };
  const currentNames = () => {
    if (namesOf.id !== entryIds[cursor]) namesOf = { id: entryIds[cursor], names: modelNames(features(), metadataHistory[cursor]) };
    return namesOf.names;
  };
  const settled = (document, metadata) => settleNames(features(), metadataHistory[cursor], document, metadata, { before: currentNames() });
  // A preview only needs settled names when something refers to them (a document without parameters evaluates nothing).
  const usesParameters = (document, metadata) => (metadata?.parameters?.user?.length ?? 0) > 0 || document.some((feature) => feature?.expressions);
  const settledForPreview = (document, metadata) => (usesParameters(document, metadata) ? settled(document, metadata) : metadata);
  const draftPosition = () => draft.index ?? draft.position;
  // The document with the draft in its place: a new array of the accepted features (shared) and `feature`.
  const withDraft = (feature) => {
    const document = [...features()];
    if (draft.index === null) document.splice(draft.position, 0, feature);
    else document[draft.index] = feature;
    return document;
  };
  const draftLimit = () => draft.index === null ? draft.position + 1 : timelinePosition;
  // The same state object is handed out until one of its values changes, so reading `state` twice in a row returns the same
  // object with the same document, features and step states.
  let shown = null;
  const state = () => {
    const next = {
      // `historyId`: the first entry of this history, unique on the page: it changes only when a project is loaded in its place, so
      // caches of one document (drawing-ui.js view results) can tell a document from the one opened in its place.
      features: features(), metadata: metadataHistory[cursor], documentId: entryIds[cursor], historyId: entryIds[0], timelinePosition, activeFeatures, featureStates: namedStates(featureStates),
      mesh, draft: draft?.feature ?? null, draftIndex: draft ? draft.index : null,
      draftResolved: draft?.resolved ?? null, pending, exporting, operation: pending ? operation : '', error,
      previewMesh, previewFeature, previewPending, previewStates: namedStates(previewStates),
      previewActiveFeatures: shownKey?.active ?? null,
      canUndo: cursor > 0 && !pending && !draft,
      canRedo: cursor < history.length - 1 && !pending && !draft,
    };
    if (shown && Object.keys(next).every((key) => next[key] === shown[key])) return shown;
    for (const key of ['features', 'metadata', 'activeFeatures', 'featureStates', 'draft', 'draftResolved', 'previewFeature', 'previewStates', 'previewActiveFeatures']) deepFreeze(next[key]);
    shown = stateFreezing() ? Object.freeze(next) : next;
    return shown;
  };
  const publish = () => onChange(state());
  const idle = () => !pending && !draft;
  const clearQueuedPreview = () => { queuedPreview?.settle(queuedPreview.quiet ? { ok: false, stale: true, error: '' } : false); queuedPreview = null; };
  // Two preview requests ask for the same build: the same candidate, options and quietness.
  const sameRequest = (a, b) => Boolean(a && b) && a.quiet === b.quiet && jsonEqual(a.options ?? null, b.options ?? null) && jsonEqual(a.feature, b.feature);
  const clearPreview = () => {
    previewMesh = null; previewFeature = null; previewPending = false; previewStates = null;
    shownRevision = revision; shownKey = null;
    clearQueuedPreview();
  };
  // A refused quiet request (the newest): the draft goes back to the preview on screen, or with none, to what it was before the
  // requests that are still unsettled. Never to an earlier request that was not built or not shown (a size a drag asked for while
  // the kernel was busy): the draft, the preview and the command's panel would then disagree.
  const draftBackToScreen = (before) => {
    if (!draft) return;
    if (shownKey) { draft.feature = shownKey.request.feature; draft.resolved = shownKey.resolved; }
    else if (before) { draft.feature = before.feature; draft.resolved = before.resolved; }
  };
  // A change that no preview asked for before it may outlive: its results are dropped, even those newer than the screen.
  const supersede = () => { epoch++; return ++revision; };

  // Fast path: one cached kernel evaluation. Exact failures carry a feature id, so
  // only that recipe and its dependents are omitted on retry. Transport/fatal failures
  // have no feature id and leave the accepted document and model untouched.
  const stepLabel = (document, id) => { const feature = document.find((item) => item.id === id); return feature ? feature.name || featureName(document, id) : ''; };
  // `retry()`: whether a failed later step may be left out and the build run again (a superseded preview does not).
  async function rebuild(document, position, { requiredId = null, options, request = revision, current = () => request === revision, retry = () => true, failures: seed = null, shownDisplay = null } = {}) {
    const failures = new Map(seed ?? []);
    // `unused`: { why, suspect } when the project store had shapes for the document that were not used (geometry-share.js); said
    // once, by the first evaluation of an opening, so it is kept across the evaluations of this rebuild.
    let unused = null;
    for (;;) {
      if (!current()) return null;
      const plan = timelinePlan(document, position, failures);
      if (requiredId) {
        const index = document.findIndex((feature) => feature.id === requiredId);
        if (plan.states[index]?.status !== 'active') throw new Error(plan.states[index]?.error || 'The edited feature is not active.');
      }
      try {
        // Not copied here: posting the message to the kernel worker copies it (kernel-client.js copies one that has to wait).
        // `kept`: how many of the steps came from the shapes kept on this computer (geometry-cache.js), as the engine reports;
        // `keptFrom`: { machine, save } when they were fetched from the project store (geometry-share.js).
        let kept = 0, keptFrom = null;
        const progress = onProgress && pending && options?.preview !== true
          ? { onProgress: (update) => {
            if (!current()) return;
            if (update.phase === 'shared') { unused = { why: String(update.unused ?? ''), suspect: Boolean(update.suspect) }; return; }
            if (update.phase === 'kept') { kept = update.steps; keptFrom = update.from ?? null; }
            onProgress(update.featureId ? { ...update, label: stepLabel(document, update.featureId) } : update);
          } } : undefined;
        // A settled preview is only an offer to reuse display buffers. The kernel still validates the
        // final recipe, checks strict rounds, pins the accepted result and decides whether it matches.
        const delivery = shownDisplay ? { ...progress, shown: shownDisplay } : progress;
        const result = plan.active.length ? await kernel.evaluate(plan.resolved, options, delivery) : null;
        if (!current()) return null;
        return { ...plan, result, mesh: options?.inferProfileOperation ? result?.mesh ?? null : result, kept, keptFrom, unused };
      } catch (cause) {
        if (!current()) return null;
        const id = cause?.featureId;
        if (!id || id === requiredId || failures.has(id) || !plan.active.some((feature) => feature.id === id)) throw cause;
        if (!retry()) return null;
        failures.set(id, rawMessage(cause));
      }
    }
  }

  // One preview build at a time; while it runs, only the newest request waits (an older queued one is dropped unbuilt). A finished
  // build is shown when its request is newer than the preview on screen and its session (epoch) still stands, even when a newer
  // request is already waiting: a drag that has no instant preview then shows every exact result as it arrives (as Plasticity
  // does) instead of only the last one. Only the newest request settles the preview (previewPending) or reports a failure; an
  // older one that failed is forgotten. Its promise resolves as superseded (false, or { stale: true }) either way: callers act
  // only on the result of their newest request. OK (apply) always evaluates the current candidate itself.
  async function runPreview() {
    if (activePreview || !queuedPreview) return;
    const job = queuedPreview;
    queuedPreview = null;
    activePreview = job;
    let success = false;
    const live = () => job.epoch === epoch;
    const latest = () => job.revision === revision;
    try {
      const built = await rebuild(job.document, job.limit, { requiredId: job.shown.id, options: job.options, current: live, retry: latest, failures: job.failures });
      if (built && live() && job.revision > shownRevision) {
        previewMesh = built.mesh;
        previewStates = built.states;
        // An inferred preview shows the operation (and, asked for with `inferTargets`, the participating bodies) the kernel chose.
        previewFeature = !job.options?.inferProfileOperation ? job.shown
          : built.result.targets ? withTargets({ ...job.shown, operation: built.result.operation }, built.result.targets) : { ...job.shown, operation: built.result.operation };
        shownRevision = job.revision;
        shownKey = { request: job.request, resolved: job.shown, active: built.active };
        success = true;
      }
    } catch (cause) {
      // A quiet preview that fails says so to its caller only (a superseded one too: what the kernel refused is still worth
      // knowing); when it is the newest request, the draft goes back to what the screen still shows.
      if (live() && job.quiet) job.failure = message(cause) || 'The preview failed.';
      if (live() && latest()) {
        if (job.quiet) draftBackToScreen(job.before);
        else error = message(cause);
      }
    } finally {
      const current = live() && latest();
      if (current) previewPending = false;
      if (current || success) publish();
      if (activePreview === job) { activePreview = null; void runPreview(); }
      job.settle(job.quiet ? { ok: success, stale: !current, error: job.failure ?? '' } : success && current);
    }
  }

  // nextCursor: null commits; an integer visits Undo/Redo; 'view' only moves the marker. A commit writes the values of the
  // document's expressions into its features and keeps its model parameter names (parameters.js settleNames). `strict` (a
  // parameter change) refuses the whole change when any step that builds now would fail, naming it.
  async function evaluate(document, nextCursor, position, requiredId = null, nextMetadata = metadataHistory[cursor], { strict = false, options, operation: kind = nextCursor === 'view' ? 'marker' : 'change' } = {}) {
    const shownDisplay = kind === 'apply' && !previewPending && shownRevision === revision && !error ? previewMesh : null;
    const request = supersede();
    clearQueuedPreview();
    activePreview = null;
    previewPending = false;
    pending = true;
    operation = kind;
    error = '';
    publish();
    try {
      const commit = nextCursor === null;
      if (commit) nextMetadata = settled(document, nextMetadata);
      const ready = prepared(document, nextMetadata);
      if (commit) {
        document = ready.document;
        nextMetadata = reconcileComponentPatterns(nextMetadata, features(), document);
      }
      if (strict) refuseNewParameterErrors(nextMetadata, document);
      // The kernel pins the result of an accepted document (`accepted`) until the next one: Inspect and Export ask about it while
      // previews come and go (kernel.js createDocumentEvaluator).
      const built = await rebuild(document, position, { requiredId, request, failures: ready.failures, shownDisplay, options: { ...options, accepted: true } });
      if (!built || request !== revision) return false;
      if (strict) {
        const before = new Map(features().map((feature, index) => [feature.id, featureStates[index]?.status]));
        const broken = document.findIndex((feature, index) => before.get(feature.id) === 'active' && built.states[index]?.status === 'error');
        if (broken >= 0) throw Object.assign(new Error(`${document[broken].name ?? featureName(document, document[broken].id)}: ${built.states[broken].error} Nothing was changed.`), { named: true });
      }
      // Steps whose named face references the kernel brought up to date with their faces (face-names.js: an earlier step moved the
      // face) are stored brought up to date, so the recipe keeps saying what the model is: in the new entry of a commit, and in place
      // in a revisited one (the geometry is the same either way).
      const refresh = built.mesh?.faceRefresh;
      const refreshed = applyFaceRefresh(document, refresh);
      if (refreshed !== document) {
        built.active = applyFaceRefresh(built.active, refresh);
        if (nextCursor === null) document = refreshed;
        else history = history.map((entry, at) => (at === (nextCursor === 'view' ? cursor : nextCursor) ? deepFreeze(refreshed) : entry));
      }
      if (nextCursor === null) {
        positions[cursor] = timelinePosition;
        history = [...history.slice(0, cursor + 1), deepFreeze(document)];
        positions = [...positions.slice(0, cursor + 1), position];
        metadataHistory = [...metadataHistory.slice(0,cursor+1),nextMetadata === metadataHistory[cursor] ? nextMetadata : deepFreeze(metadataCopy(nextMetadata))];
        entryIds = [...entryIds.slice(0,cursor+1),++entrySerial];
        cursor++;
        highWaterId = Math.max(highWaterId, Number(nextFeatureId(document).slice(1)) - 1);
      } else if (nextCursor !== 'view') {
        positions[cursor] = timelinePosition;
        cursor = nextCursor;
      }
      timelinePosition = position;
      mesh = built.mesh;
      featureStates = built.states;
      activeFeatures = built.active;
      draft = null;
      clearPreview();
      return true;
    } catch (cause) {
      if (request !== revision) return false;
      error = message(cause);
      // A parameter change names the feature it would break.
      if (strict && requiredId && !cause?.named) {
        const failed = document.find((feature) => feature.id === requiredId);
        if (failed) error = `${failed.name ?? featureName(document, failed.id)}: ${error} Nothing was changed.`;
      }
      return false;
    } finally {
      if (request === revision) { pending = false; operation = ''; publish(); }
    }
  }

  // A parameter change may not introduce a parameter error (a circular reference, an unknown name, a unit mismatch).
  function refuseNewParameterErrors(nextMetadata, document) {
    const before = evaluateParameters(features(), metadataHistory[cursor]).errors;
    const after = evaluateParameters(document, nextMetadata).errors;
    for (const [name, problem] of after) if (before.get(name) !== problem) throw Object.assign(new Error(`${name}: ${problem} Nothing was changed.`), { named: true });
  }

  // Failed steps of a built plan, for reports ({ id, error } in document order).
  const failedSteps = (document, states) => document.flatMap((feature, index) => states[index]?.status === 'error' ? [{ id: feature.id, error: named(states[index].error) }] : []);

  return {
    get state() { return state(); },
    // Replace the whole document (Open Project / New Project) as one transaction: the new document is built first, and only a
    // successful build swaps it in and clears Undo history. Any failure leaves the current document, history and model untouched.
    // Steps the kernel cannot rebuild load as error steps (like any broken step); `failed` lists them.
    async load({ features: loaded, metadata: loadedMetadata = {}, timelinePosition: loadedPosition } = {}) {
      if (!idle()) return { ok: false, error: 'Finish the current command before opening a project.' };
      let document, nextMetadata;
      try {
        if (!Array.isArray(loaded)) throw new Error('A project needs a list of steps.');
        document = deepFreeze([...loaded]);
        nextMetadata = metadataCopy(loadedMetadata);
      } catch (cause) { return { ok: false, error: message(cause) }; }
      const position = Number.isInteger(loadedPosition) ? Math.max(0, Math.min(document.length, loadedPosition)) : document.length;
      let ready;
      try {
        nextMetadata = deepFreeze(metadataCopy(settleNames(document, nextMetadata, document, nextMetadata)));
        ready = prepared(document, nextMetadata);
        document = ready.document;
      } catch (cause) { return { ok: false, error: message(cause) }; }
      const request = supersede();
      clearQueuedPreview();
      activePreview = null;
      previewPending = false;
      pending = true;
      operation = 'open';
      error = '';
      publish();
      try {
        const built = await rebuild(document, position, { request, failures: ready.failures, options: { accepted: true } });
        if (!built || request !== revision) return { ok: false, error: 'Opening was stopped. Nothing was changed.', cancelled: true };
        // A file whose named face references an earlier step has since moved opens with them brought up to date (see evaluate).
        const refresh = built.mesh?.faceRefresh;
        document = applyFaceRefresh(document, refresh);
        built.active = applyFaceRefresh(built.active, refresh);
        history = [deepFreeze(document)];
        positions = [position];
        metadataHistory = [nextMetadata];
        entryIds = [++entrySerial];
        cursor = 0;
        timelinePosition = position;
        highWaterId = Number(nextFeatureId(document).slice(1)) - 1;
        mesh = built.mesh;
        featureStates = built.states;
        activeFeatures = built.active;
        draft = null;
        clearPreview();
        // `kept`/`of` (only when there were any): the steps whose shapes came from this computer's geometry cache, of those built.
        // `from`: they were fetched from the project store ({ machine, save }). `unused`: { why, suspect } when the store had shapes
        // for the document that were not used.
        return { ok: true, failed: failedSteps(document, built.states), ...(built.kept ? { kept: built.kept, of: built.resolved.length, ...(built.keptFrom ? { from: built.keptFrom } : {}) } : {}), ...(built.unused ? { unused: built.unused } : {}) };
      } catch (cause) {
        // Stopped (abort): nothing was opened, and that is not an error of the project.
        if (request !== revision) return { ok: false, error: 'Opening was stopped. Nothing was changed.', cancelled: true };
        return { ok: false, error: message(cause) };
      } finally {
        if (request === revision) { pending = false; operation = ''; publish(); }
      }
    },
    // The complete model for export: every step, ignoring the timeline marker, and never the display-filtered mesh (component
    // visibility and the marker only change what is drawn). Steps that cannot be rebuilt are left out and reported in `failed`;
    // suppressed steps are intentionally absent. With a `quality` ({ tolerance, angularTolerance, bodies? }, export-quality.js) the
    // kernel meshes the exact bodies again at that quality (kernel.js exportBodies) and the display mesh and caches stay as they
    // were; without one the display mesh is returned. With `step` (step-export.js stepRequest) the kernel writes the exact bodies
    // as a STEP file instead and `mesh` is its report ({ step: { bytes, ... }, bodies }). While it runs the editor is pending (no
    // command can start) and `exporting` says what is happening (`label`). Resolves { mesh | null, failed, suppressed }; rejects on
    // transport failure.
    // `list`: only the complete model's bodies (STEP export with the marker rolled back), from the engine's retained evaluation of
    // the complete document; `mesh` is null when it holds none, and the caller asks again without `list`.
    async exportModel({ quality = null, step = null, list = false, label = '' } = {}) {
      if (!idle()) throw new Error('Finish the current command before exporting.');
      const document = features();
      const suppressed = document.filter((feature) => feature.timelineSuppressed === true).length;
      if (!quality && !step && timelinePosition === document.length) return { mesh, failed: failedSteps(document, featureStates), suppressed };
      const token = revision;
      // Steps already known to fail (before the marker) fail in the complete document too: the export starts without them.
      const failures = prepared(document).failures;
      document.forEach((feature, index) => { if (featureStates[index]?.status === 'error' && !failures.has(feature.id)) failures.set(feature.id, featureStates[index].error); });
      const options = list ? { export: { format: 'step-bodies' } }
        : step ? { export: { ...step, format: 'step' } }
        : quality ? { export: { tolerance: quality.tolerance, angularTolerance: quality.angularTolerance, ...(Array.isArray(quality.bodies) ? { bodies: [...quality.bodies] } : {}) } } : undefined;
      pending = true;
      operation = 'export'; // Stop (abort) ends an export like any pending operation: the rebuild below then resolves null
      exporting = quality || step ? (label || 'Exporting…') : (label || null);
      publish();
      try {
        const built = await rebuild(document, document.length, { current: () => token === revision, failures, options });
        if (!built) throw new Error('Export was cancelled.');
        return { mesh: built.mesh, failed: failedSteps(document, built.states), suppressed };
      } finally {
        exporting = null;
        if (token === revision) { pending = false; operation = ''; publish(); }
        else publish();
      }
    },
    // Replace the steps and the metadata in one transaction (one Undo step), keeping the marker: Ground re-anchors the joints it
    // affects so nothing moves. The document must have the same steps in the same order.
    replaceDocument(document, value = metadataHistory[cursor]) {
      if (!idle() || !Array.isArray(document) || document.length !== features().length || document.some((feature, index) => feature?.id !== features()[index].id)) return Promise.resolve(false);
      let next;
      try { next = metadataCopy(value); } catch (cause) { error = message(cause); publish(); return Promise.resolve(false); }
      return evaluate(deepFreeze(document), null, timelinePosition, null, next);
    },
    // Several new steps, each placed right after a named step (`after`; null: at the marker), and the metadata they need, as ONE
    // transaction (one Undo step): Get Latest and Use Save update every insertion of a linked part at once (part-model.js).
    // `metadataFor(ids)` gives the metadata from the new steps' ids (in `entries` order). Later steps are rebuilt on what the new ones
    // make; any that now fail stay in the document as failed steps (shown on the timeline), as after any other change. Resolves
    // { ok, ids, error }: nothing changes unless the whole document builds, the new steps included. `replaceFor(ids)`: existing steps to
    // replace in the same transaction, [{ id, feature }] (same id, same place; Get Latest rewrites the instance steps that place a
    // linked part whose save adds or removes bodies, part-model.js planUpdate).
    async insertFeatures(entries, metadataFor = () => metadataHistory[cursor], replaceFor = () => []) {
      if (!idle()) return { ok: false, ids: [], error: 'Finish the current command first.' };
      if (!Array.isArray(entries) || !entries.length) return { ok: false, ids: [], error: 'Nothing to add.' };
      let number = Math.max(highWaterId + 1, Number(nextFeatureId(features()).slice(1)));
      const ids = entries.map(() => `f${number++}`);
      const document = [...features()];
      let position = timelinePosition;
      let nextMetadata;
      try {
        entries.forEach((entry, index) => {
          const at = entry.after ? document.findIndex((feature) => feature.id === entry.after) + 1 : position;
          if (entry.after && at === 0) throw new Error('A step the change was placed after no longer exists.');
          document.splice(at, 0, deepFreeze({ ...structuredClone(entry.feature), id: ids[index] }));
          if (at <= position) position++;
        });
        for (const { id, feature } of replaceFor(ids) ?? []) {
          const at = document.findIndex((item) => item.id === id);
          if (at < 0 || ids.includes(id)) throw new Error('A step the change rewrites no longer exists.');
          document[at] = deepFreeze({ ...structuredClone(feature), id });
        }
        nextMetadata = metadataCopy(metadataFor(ids));
      } catch (cause) { error = message(cause); publish(); return { ok: false, ids, error }; }
      const ok = await evaluate(deepFreeze(document), null, position, null, nextMetadata, { operation: 'apply' });
      return { ok, ids, error: ok ? '' : error };
    },
    setMetadata(value) {
      if (!idle()) return false;
      try { return commitMetadata(value); }
      catch(cause) { error=message(cause); publish(); return false; }
    },
    begin(initial = null, index = null) {
      if (!idle()) return false;
      let feature;
      if (index !== null) {
        if (!Number.isInteger(index) || index < 0 || index >= timelinePosition || features()[index]?.timelineSuppressed) return false;
        feature = features()[index];
        if (!feature) return false;
      } else {
        if (!initial) return false;
        const number = Math.max(highWaterId + 1, Number(nextFeatureId(features()).slice(1)));
        // A new step's seed is copied once: tools build it from their own session objects, which they go on changing.
        feature = deepFreeze({ ...structuredClone(initial), id: `f${number}` });
      }
      draft = { index, position: timelinePosition, feature, resolved: null, session: index === null ? null : `e${++sessionSerial}` };
      try {
        const plan = timelinePlan(withDraft(feature), draftLimit());
        draft.resolved = plan.resolved.find((item) => item.id === feature.id) ?? null;
      } catch { /* Invalid recipes remain editable. */ }
      supersede(); clearPreview(); error = ''; publish();
      return true;
    },
    // `options.quiet`: a failure sets no error (the last good preview stays on screen and the draft stays the feature it shows) and
    // the promise resolves to { ok, stale, error } instead of a boolean: `stale` when a newer request superseded this one. A
    // superseded request that was built still says how it went (`ok`, or the kernel's `error`); one dropped before it was built
    // has neither. The Fillet / Chamfer drag uses it to hold at the largest size that fits (round-limit.js).
    // A request identical to the newest one (waiting or being built) or to the one on screen asks the kernel for nothing: a drag
    // whose pointer events land on a size already asked for repeats no build. It answers when that request does (at once for
    // the one on screen).
    preview(feature, options) {
      const quiet = Boolean(options?.quiet);
      if (quiet) { options = { ...options }; delete options.quiet; if (!Object.keys(options).length) options = undefined; }
      const refuse = (stale = true, failure = '') => Promise.resolve(quiet ? { ok: false, stale, error: failure } : false);
      if (!draft || pending || (draft.index !== null && feature?.id !== draft.feature.id)) return refuse();
      const request = { quiet, options, feature };
      const asked = (job) => Boolean(job) && job.epoch === epoch && sameRequest(job.request, request);
      if (asked(queuedPreview)) { draft.feature = deepFreeze(feature); quietBefore = queuedPreview.before; return queuedPreview.wait(); }
      if (asked(activePreview) || (shownKey && sameRequest(shownKey.request, request))) {
        revision++;
        clearQueuedPreview();
        draft.feature = deepFreeze(feature);
        error = '';
        if (asked(activePreview)) {
          // The build in flight is the newest request again: its result settles the preview.
          activePreview.revision = revision;
          draft.resolved = activePreview.shown;
          quietBefore = activePreview.before;
          previewPending = true;
          publish(); return activePreview.wait();
        }
        // Back to the candidate on screen: an older build still running is not shown over it.
        shownRevision = revision;
        draft.resolved = shownKey.resolved;
        previewPending = false;
        publish(); return Promise.resolve(quiet ? { ok: true, stale: false, error: '' } : true);
      }
      // While the newest request is unsettled (previewPending), the draft is that request, not a settled one: keep what came before.
      // Recorded for every request, normal or quiet (it is read only when a quiet one is refused): a quiet request refused while a
      // normal one is still unsettled goes back to the draft before both, not to a size that was only asked for.
      const before = previewPending && quietBefore ? quietBefore : { feature: draft.feature, resolved: draft.resolved };
      quietBefore = before;
      revision++;
      clearQueuedPreview();
      draft.feature = deepFreeze(feature);
      error = '';
      let document, plan, failures;
      try {
        const drafted = withDraft(feature);
        ({ document, failures } = prepared(drafted, settledForPreview(drafted, metadataHistory[cursor])));
        plan = timelinePlan(document, draftLimit(), failures);
        const entry = plan.states[draftPosition()];
        if (entry?.status !== 'active') throw new Error(entry?.error || 'The edited feature is not active.');
        draft.resolved = plan.resolved.find((item) => item.id === feature.id);
      } catch (cause) {
        // Refused at once, the newest request is settled with the screen as it is: an older build still running is not shown over it
        // (as for a request back to the candidate on screen), so the draft and the screen keep agreeing.
        if (quiet) { draftBackToScreen(before); shownRevision = revision; previewPending = false; publish(); return refuse(false, message(cause)); }
        error = message(cause); previewPending = false; publish();
        return Promise.resolve(false);
      }
      previewPending = true;
      // A final reference plane changes no solid geometry.
      if (isReferenceFeature(feature) && draftPosition() === draftLimit() - 1 && (draft.index === null || featureStates[draft.index]?.status === 'active')) {
        previewMesh = mesh; previewFeature = draft.resolved; previewPending = false; shownRevision = revision; shownKey = { request, resolved: draft.resolved };
        publish(); return Promise.resolve(quiet ? { ok: true, stale: false, error: '' } : true);
      }
      const waiters = [];
      const job = { shown: draft.resolved, document, failures, limit: draftLimit(), revision, epoch, request, quiet, before, options: { ...editedOptions(sessionOptions(options), feature), preview: true },
        wait: () => new Promise((resolve) => waiters.push(resolve)), settle: (value) => { for (const resolve of waiters.splice(0)) resolve(value); } };
      queuedPreview = job;
      const result = job.wait();
      // The kernel gets the job before the interface redraws for it: the redraw (tens of milliseconds on a detailed part) then
      // overlaps the build instead of delaying it.
      void runPreview(); publish(); return result;
    },
    discardPreview() {
      if (!draft || pending) return;
      // Keep activePreview. The worker is still inside that build; clearing the
      // marker lets the next preview dispatch another one. The bumped epoch
      // fences a late result, and the job's finally starts only the newest candidate.
      supersede();
      clearPreview();
      error = '';
      publish();
    },
    async apply(feature, options = {}) {
      if (!draft || pending || (draft.index !== null && feature?.id !== draft.feature.id)) return false;
      // Tool panels reconstruct recipes. Keep timeline metadata on accepted edits.
      deepFreeze(feature);
      if (draft.index !== null && features()[draft.index].name !== undefined && feature.name === undefined) feature = { ...feature, name: features()[draft.index].name };
      // A number the panel set another way than through its expression (a handle drag) replaces that expression.
      feature = dropOverriddenExpressions(feature, features(), options.metadata ?? metadataHistory[cursor]);
      const document = withDraft(feature);
      const limit = draftLimit();
      let nextMetadata;
      try {
        nextMetadata=metadataCopy(options.metadata??metadataHistory[cursor]);
        const ready = prepared(document, settledForPreview(document, nextMetadata));
        const plan = timelinePlan(ready.document, limit, ready.failures);
        if (plan.states[draftPosition()]?.status !== 'active') throw new Error(plan.states[draftPosition()]?.error || 'The edited feature is not active.');
      } catch (cause) { error = message(cause); publish(); return false; }
      const unchanged = draft.index !== null ? featureEqual(features()[draft.index], feature)
        : (isMove(feature) && isIdentityMove(feature) && !feature.copy) || (isFaceEdit(feature) && isIdentityFaceEdit(feature));
      const session = draft.session;
      if (unchanged) {
        supersede(); activePreview = null; draft = null; clearPreview(); error = ''; endSession(session); if(!commitMetadata(nextMetadata))publish(); return true;
      }
      // A refused Apply keeps the command (and its session) open for another value.
      const applied = await evaluate(document, null, limit, feature.id, nextMetadata, { options: editedOptions(sessionOptions(undefined, session, feature.id), feature), operation: 'apply' });
      if (applied) endSession(session);
      return applied;
    },
    async inputMesh() {
      if (!draft) return null;
      const session = draft;
      const index = draftPosition();
      if (index === timelinePosition && draft.index === null) return mesh;
      try {
        const built = await rebuild(features(), index, { current: () => draft === session, failures: prepared(features()).failures });
        return draft === session ? built?.mesh ?? null : null;
      } catch { return null; }
    },
    cancel() {
      if (!draft) return;
      supersede();
      const wasPending = pending || Boolean(activePreview);
      const session = draft.session;
      draft = null; clearPreview(); activePreview = null; pending = false; operation = ''; error = '';
      // The kernel abandons the build in flight but keeps its worker and checkpoints unless that build is still running after a
      // grace period (kernel-client.js); the session's checkpoint is released behind it.
      if (wasPending) kernel.cancel();
      endSession(session);
      publish();
    },
    // Stop a long operation: an Undo, Redo, marker move, Suppress, Delete, Rename, parameter change, Open Project, an Apply or a
    // preview. Its result is abandoned, the kernel worker is replaced at once (its checkpoints go with it), and the accepted
    // document, the model on screen, Undo/Redo and the timeline marker stay exactly as they were before it started: every
    // operation changes them only after its build succeeds. An open command stays open with its values. Returns what was
    // stopped (the operation's name, or 'preview'), or '' when nothing was running.
    abort() {
      if (!pending && !activePreview && !previewPending) return '';
      const stopped = pending ? operation || 'operation' : 'preview';
      supersede();
      clearQueuedPreview(); activePreview = null; previewPending = false;
      pending = false; operation = ''; error = '';
      if (kernel.stop) kernel.stop(); else kernel.cancel?.();
      publish();
      return stopped;
    },
    // Clear a shown error that no longer applies (the geometry engine has restarted after the crash it reported).
    dismissError() {
      if (!error || pending) return;
      error = '';
      publish();
    },
    setTimelinePosition(position) {
      if (!idle() || !Number.isInteger(position) || position < 0 || position > features().length) return Promise.resolve(false);
      if (position === timelinePosition) return Promise.resolve(true);
      return evaluate(features(), 'view', position, null, metadataHistory[cursor], { operation: 'marker' });
    },
    // Rebuild from scratch: the accepted document built again as it is (no history change). The kernel client's rebuild() makes
    // the next accepted evaluation read no kept or shared shapes.
    rebuildModel() {
      if (!idle()) return Promise.resolve(false);
      return evaluate(features(), 'view', timelinePosition, null, metadataHistory[cursor], { operation: 'rebuild' });
    },
    stepTimeline(delta) {
      if (!Number.isInteger(delta)) return Promise.resolve(false);
      return this.setTimelinePosition(Math.max(0, Math.min(features().length, timelinePosition + delta)));
    },
    renameFeature(index, name) {
      if (!idle() || !Number.isInteger(index) || !features()[index] || typeof name !== 'string') return Promise.resolve(false);
      const normalized = name.trim().slice(0, 120);
      if ((features()[index].name ?? '') === normalized) return Promise.resolve(true);
      if (!normalized && assetNameRequired(features()[index])) { error = 'An imported or inserted asset needs a name.'; publish(); return Promise.resolve(false); }
      const renamed = { ...features()[index] };
      if (normalized) renamed.name = normalized; else delete renamed.name;
      const document = features().with(index, renamed);
      // Asset names can feed body names. Failed steps may include labels in diagnostics.
      if (!isAssetFeature(renamed) && canRelabel()) {
        labels.set(document, { before: features(), index });
        relabel(document, index);
        commitEntry(document, metadataHistory[cursor]);
        return Promise.resolve(true);
      }
      return evaluate(document, null, timelinePosition, null, metadataHistory[cursor], { operation: 'rename' });
    },
    setFeatureSuppressed(index, suppressed) { return this.setFeaturesSuppressed([index], suppressed); },
    // Suppress or unsuppress several steps (a timeline multi-selection) as ONE Undo step and one rebuild.
    setFeaturesSuppressed(indices, suppressed) {
      const list = [...new Set(Array.isArray(indices) ? indices : [])];
      if (!idle() || !list.length || !list.every((index) => Number.isInteger(index) && features()[index]) || typeof suppressed !== 'boolean') return Promise.resolve(false);
      const changing = list.filter((index) => Boolean(features()[index].timelineSuppressed) !== suppressed);
      if (!changing.length) return Promise.resolve(true);
      const document = features().map((feature, index) => {
        if (!changing.includes(index)) return feature;
        const changed = { ...feature };
        if (suppressed) changed.timelineSuppressed = true; else delete changed.timelineSuppressed;
        return changed;
      });
      return evaluate(document, null, timelinePosition, null, metadataHistory[cursor], { operation: suppressed ? 'suppress' : 'unsuppress' });
    },
    // `index` is one step or a list of steps deleted together (timeline-view.js deleteDialog asks about their dependents once).
    deleteImpact(index) { return deletionImpact(features(), index); },
    deleteFeature(index, options = {}) { return this.deleteFeatures([index], options); },
    // Delete several steps (a timeline multi-selection) as ONE Undo step and one rebuild. When any later step depends on them,
    // `options.dependents` must say whether those are deleted too ('delete') or kept as repairable errors ('keep').
    deleteFeatures(indices, options = {}) {
      const list = [...new Set(Array.isArray(indices) ? indices : [])];
      if (!idle() || !list.length || !list.every((index) => Number.isInteger(index) && features()[index])) return Promise.resolve(false);
      const impact = deletionImpact(features(), list);
      if (impact.dependents.length && !['keep', 'delete'].includes(options.dependents)) {
        error = 'Choose whether to keep or delete the dependent steps.'; publish(); return Promise.resolve(false);
      }
      const removed = new Set([...list, ...(options.dependents === 'delete' ? impact.dependents.map((item) => item.index) : [])]);
      const document = features().filter((_, i) => !removed.has(i));
      const position = timelinePosition - [...removed].filter((i) => i < timelinePosition).length;
      return evaluate(document, null, position, null, metadataHistory[cursor], { operation: 'delete' });
    },
    // Change Parameters: commit a new document and metadata (user parameters, a model parameter's value or expression) as one Undo
    // step. Every expression is re-evaluated in timeline order and the model rebuilt once; if any step that builds now would fail,
    // or a parameter gets an error, the whole change is refused with a message naming it and nothing changes. `requiredId` is a
    // feature whose input was edited (it must build). A change that alters no feature (a comment, a favourite, the order) is a
    // metadata-only step.
    changeParameters({ features: nextFeatures = null, metadata: nextMetadata = null } = {}, { requiredId = null } = {}) {
      if (!idle()) { error = 'Finish the current command before changing parameters.'; publish(); return Promise.resolve(false); }
      let document, metadata;
      try {
        document = deepFreeze(nextFeatures ?? features());
        metadata = metadataCopy(nextMetadata ?? metadataHistory[cursor]);
      } catch (cause) { error = message(cause); publish(); return Promise.resolve(false); }
      metadata = settled(document, metadata);
      const ready = prepared(document, metadata);
      if (jsonEqual(ready.document, features())) {
        try { refuseNewParameterErrors(metadata, ready.document); } catch (cause) { error = message(cause); publish(); return Promise.resolve(false); }
        // No feature changed, but a step that builds now may be unable to take its new values (an unsolvable sketch dimension).
        const active = new Set(features().filter((_, index) => featureStates[index]?.status === 'active').map(({ id }) => id));
        const newlyFailed = document.find((feature) => active.has(feature.id) && ready.failures.has(feature.id));
        if (newlyFailed) { error = `${newlyFailed.name ?? featureName(document, newlyFailed.id)}: ${ready.failures.get(newlyFailed.id)} Nothing was changed.`; publish(); return Promise.resolve(false); }
        try { if (!commitMetadata(metadata)) publish(); return Promise.resolve(true); }
        catch (cause) { error = message(cause); publish(); return Promise.resolve(false); }
      }
      // A round resized through a parameter (or any of its inputs changed here) is an edited round for the kernel's checks.
      const steps = new Map(features().map((feature) => [feature.id, feature]));
      const resized = ready.document.filter((feature) => isRound(feature) && steps.has(feature.id) && !featureEqual(steps.get(feature.id), feature)).map((feature) => feature.id);
      return evaluate(document, null, timelinePosition, requiredId, metadata, { strict: true, operation: 'parameters', ...(resized.length ? { options: { edited: resized } } : {}) });
    },
    undo() { return state().canUndo ? moveHistory(cursor - 1) : Promise.resolve(false); },
    redo() { return state().canRedo ? moveHistory(cursor + 1) : Promise.resolve(false); },
  };
}
