// Modify > Change Parameters: Fusion's Parameters dialog. A docked, non-modal table of Favorites, User Parameters and Model
// Parameters (grouped by timeline feature) with the columns Parameter, Name, Unit, Expression, Value and Comments. Every cell edit
// is validated live (the value or what is wrong appears as you type) and committed on Enter or when the cell loses focus, through
// editor.changeParameters: one Undo step, the model rebuilt once, and a change that would break any step is refused with a message
// naming it and nothing changed. User parameters can be added, renamed (every expression that uses one follows), deleted (refused
// while used, listing the users), reordered, favourited and commented; user parameters import from and export to CSV in Fusion's
// column order. Selecting a model parameter selects its feature on the timeline.
import { PARAMETER_UNITS, formatInUnit } from './expressions.js';
import { editUserParameters, evaluateParameters, importUserParametersCsv, nameProblem, parametersOf, setModelInput, userParametersCsv, withModelNote } from './parameters.js';
import { featureName } from './document.js';
import { stepErrorText } from './messages.js';

const UNIT_LABELS = { '': 'No Units', mm: 'mm', cm: 'cm', m: 'm', in: 'in', ft: 'ft', deg: 'deg', rad: 'rad' };

export function createParametersUI({ editor, changed, canStart = () => true, selectFeature = () => {}, download = null }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    panel: $('parameters-panel'), body: $('parameters-body'), filter: $('parameters-filter'), add: $('parameters-add'), note: $('parameters-note'),
    close: $('parameters-close'), collapse: $('parameters-collapse'), exportCsv: $('parameters-export'), importCsv: $('parameters-import'), file: $('parameters-file'),
    form: $('parameters-new'), newName: $('parameters-new-name'), newUnit: $('parameters-new-unit'), newExpression: $('parameters-new-expression'),
    newComment: $('parameters-new-comment'), newValue: $('parameters-new-value'), newOk: $('parameters-new-ok'), newCancel: $('parameters-new-cancel'),
  };
  let open = false;
  let committing = false; // a change of this panel is being built: its refusal is the panel's (panelMessage)
  let collapsed = false;
  let note = '';
  let noteKind = '';
  let signature = '';
  let adding = false;
  let selected = null; // the name of the selected row
  let evaluation = null;
  let evaluationKey = null;
  const state = () => editor.state;
  const say = (text, kind = '') => { note = text; noteKind = kind; changed(); };

  function evaluated(current) {
    if (evaluationKey === current.documentId && evaluation) return evaluation;
    evaluation = evaluateParameters(current.features, current.metadata);
    evaluationKey = current.documentId;
    return evaluation;
  }
  const labelOf = (features, feature) => feature.name ?? featureName(features, feature.id);

  // ---- Commits ----------------------------------------------------------------------------------------------------------------
  async function commit(change, success, options = {}) {
    if (state().pending || state().draft) { say('Finish the current command before changing parameters.', 'error'); return false; }
    committing = true;
    let ok;
    try { ok = await editor.changeParameters(change, options); } finally { committing = false; }
    if (ok) { if (open) say(success, 'ok'); return ok; }
    // One place for the refusal (docs/MESSAGES.md). While the panel is open its note says it, and the editor's copy is dropped so
    // the canvas notice does not say it as well (now or after the panel closes). A result that arrives after the panel was closed
    // (Esc or Close while the change was computing) keeps the editor's copy: the canvas notice then says it, as for any refusal
    // outside a panel.
    if (!open) return ok;
    const why = state().error;
    editor.dismissError?.();
    say(why || 'The change was refused.', 'error');
    return ok;
  }
  async function editUser(action, success) {
    const current = state();
    let result;
    try { result = editUserParameters(current.features, current.metadata, action); } catch (cause) { say(cause.message, 'error'); return false; }
    return commit({ features: result.features, metadata: result.metadata }, success);
  }
  async function editModel(row, text) {
    const current = state();
    let feature;
    try { feature = setModelInput(current.features, current.metadata, row.id, row.path, text); } catch (cause) { say(cause.message, 'error'); return false; }
    const features = current.features.map((item) => (item.id === row.id ? feature : item));
    return commit({ features }, `${row.name} (${labelOf(current.features, row.feature)} · ${row.label}) changed.`, { requiredId: row.id });
  }
  const noteModel = (name, change, success) => commit({ metadata: withModelNote(state().metadata, name, change) }, success);

  // ---- Live validation ----------------------------------------------------------------------------------------------------------
  // What an expression typed into a row would give: { value, error }.
  function preview(name, text) {
    const current = state();
    const result = evaluateParameters(current.features, current.metadata, { overrides: { [name]: text.trim() || null } });
    return { value: result.values.get(name)?.v ?? null, error: text.trim() ? result.errors.get(name) ?? null : 'Type a value or an expression.' };
  }
  function showLive(row, name, unit, text) {
    const cell = row.querySelector('[data-cell="value"]');
    const input = row.querySelector('[data-cell="expression"] input');
    const { value, error } = preview(name, text);
    input?.setAttribute('aria-invalid', String(Boolean(error)));
    if (cell) { cell.textContent = error ? error : formatInUnit(value, unit, 6); cell.dataset.error = String(Boolean(error)); cell.title = error ?? ''; }
  }

  // ---- Rendering ----------------------------------------------------------------------------------------------------------------
  const make = (tag, attrs = {}, text = '') => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
    if (text) node.textContent = text;
    return node;
  };
  const matches = (filter, ...texts) => !filter || texts.some((text) => String(text ?? '').toLowerCase().includes(filter));
  function star(on, label, action) {
    const button = make('button', { type: 'button', class: 'param-star', 'aria-pressed': String(on), 'aria-label': label, title: on ? 'Remove from Favorites' : 'Add to Favorites' }, on ? '★' : '☆');
    button.addEventListener('click', action);
    return button;
  }
  function textInput(value, label, onCommit, { live = null, cls = '' } = {}) {
    const input = make('input', { type: 'text', value, 'aria-label': label, class: cls, spellcheck: 'false', autocomplete: 'off', 'data-plain-number': '' });
    input.value = value;
    let committed = value;
    const done = () => { if (input.value !== committed) { committed = input.value; void onCommit(input.value); } };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); done(); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); input.value = committed; live?.(committed); input.blur(); }
      else event.stopPropagation();
    });
    input.addEventListener('change', done);
    if (live) input.addEventListener('input', () => live(input.value));
    return input;
  }
  function header(text, count) {
    const row = make('tr', { class: 'param-group' });
    row.append(make('th', { colspan: '6', scope: 'colgroup' }, `${text}${count === undefined ? '' : ` (${count})`}`));
    return row;
  }
  function userRow(param, index, total, disabled) {
    const row = make('tr', { 'data-param': param.name, 'data-kind': 'user', 'aria-selected': String(selected === param.name), tabindex: '-1' });
    const first = make('td', { class: 'param-label' });
    first.append(star(Boolean(param.favorite), `Favorite ${param.name}`, () => editUser({ type: 'update', name: param.name, changes: { favorite: !param.favorite } }, `${param.name} ${param.favorite ? 'removed from' : 'added to'} Favorites.`)));
    const actions = make('span', { class: 'param-actions' });
    const up = make('button', { type: 'button', 'aria-label': `Move ${param.name} up`, title: 'Move up', disabled: disabled || index === 0 }, '▲');
    up.addEventListener('click', () => editUser({ type: 'move', name: param.name, by: -1 }, `${param.name} moved up.`));
    const down = make('button', { type: 'button', 'aria-label': `Move ${param.name} down`, title: 'Move down', disabled: disabled || index === total - 1 }, '▼');
    down.addEventListener('click', () => editUser({ type: 'move', name: param.name, by: 1 }, `${param.name} moved down.`));
    const remove = make('button', { type: 'button', 'aria-label': `Delete ${param.name}`, title: 'Delete this user parameter', disabled }, '×');
    remove.addEventListener('click', () => editUser({ type: 'delete', name: param.name }, `${param.name} deleted.`));
    actions.append(up, down, remove);
    first.append(make('span', {}, 'User Parameter'), actions);
    const name = make('td', { 'data-cell': 'name' });
    const nameInput = textInput(param.name, `Name of ${param.name}`, (text) => editUser({ type: 'update', name: param.name, changes: { name: text.trim() } }, `${param.name} renamed to ${text.trim()}.`), {
      live: (text) => { const others = new Set(state().metadata?.parameters?.user?.filter((item) => item.name !== param.name).map((item) => item.name) ?? []); const problem = text.trim() === param.name ? null : nameProblem(text.trim(), others); nameInput.setAttribute('aria-invalid', String(Boolean(problem))); nameInput.title = problem ?? ''; },
    });
    nameInput.disabled = disabled;
    name.append(nameInput);
    const unit = make('td', { 'data-cell': 'unit' });
    const select = make('select', { 'aria-label': `Unit of ${param.name}` });
    for (const value of PARAMETER_UNITS) select.append(new Option(UNIT_LABELS[value], value, false, value === param.unit));
    select.value = param.unit;
    select.disabled = disabled;
    select.addEventListener('change', () => editUser({ type: 'update', name: param.name, changes: { unit: select.value } }, `${param.name} is now in ${UNIT_LABELS[select.value]}.`));
    unit.append(select);
    const expression = make('td', { 'data-cell': 'expression' });
    const expressionInput = textInput(param.expression, `Expression of ${param.name}`, (text) => editUser({ type: 'update', name: param.name, changes: { expression: text } }, `${param.name} = ${text.trim()}.`), {
      live: (text) => showLive(row, param.name, param.unit, text),
    });
    expressionInput.disabled = disabled;
    expression.append(expressionInput);
    const value = make('td', { 'data-cell': 'value', 'data-error': String(Boolean(param.error)), title: param.error ?? '' }, param.error ?? formatInUnit(param.value, param.unit, 6));
    const comment = make('td', { 'data-cell': 'comment' });
    const commentInput = textInput(param.comment ?? '', `Comment of ${param.name}`, (text) => editUser({ type: 'update', name: param.name, changes: { comment: text } }, `Comment of ${param.name} saved.`));
    commentInput.disabled = disabled;
    comment.append(commentInput);
    row.append(first, name, unit, expression, value, comment);
    row.addEventListener('focusin', () => { selected = param.name; markSelection(); });
    return row;
  }
  function modelRow(item, features, favorites, comments, disabled) {
    const row = make('tr', { 'data-param': item.name, 'data-kind': 'model', 'data-feature': item.id, 'aria-selected': String(selected === item.name), tabindex: '-1' });
    const first = make('td', { class: 'param-label' });
    const favorite = favorites.has(item.name);
    first.append(star(favorite, `Favorite ${item.name}`, () => noteModel(item.name, { favorite: !favorite }, `${item.name} ${favorite ? 'removed from' : 'added to'} Favorites.`)), make('span', {}, item.label));
    const name = make('td', { 'data-cell': 'name' }, item.name);
    const unit = make('td', { 'data-cell': 'unit' }, UNIT_LABELS[item.unit]);
    const expression = make('td', { 'data-cell': 'expression' });
    const shown = item.expression ?? formatInUnit(item.stored, '', 6);
    const input = textInput(shown, `Expression of ${item.name}`, (text) => editModel(item, text), { live: (text) => showLive(row, item.name, item.unit, text) });
    input.disabled = disabled;
    if (item.expression) input.classList.add('has-expression');
    expression.append(input);
    const value = make('td', { 'data-cell': 'value', 'data-error': String(Boolean(item.error)), title: item.error ?? '' }, item.error ?? formatInUnit(item.value ?? item.stored, item.unit, 6));
    const comment = make('td', { 'data-cell': 'comment' });
    const commentInput = textInput(comments[item.name] ?? '', `Comment of ${item.name}`, (text) => noteModel(item.name, { comment: text }, `Comment of ${item.name} saved.`));
    commentInput.disabled = disabled;
    comment.append(commentInput);
    row.append(first, name, unit, expression, value, comment);
    row.addEventListener('focusin', () => { selected = item.name; markSelection(); selectFeature(item.id); });
    row.addEventListener('click', (event) => { if (event.target === row || event.target.tagName === 'TD') { selected = item.name; markSelection(); selectFeature(item.id); } });
    void features;
    return row;
  }
  function markSelection() { for (const row of el.body.querySelectorAll('tr[data-param]')) row.setAttribute('aria-selected', String(row.dataset.param === selected)); }

  function build(current, disabled) {
    const result = evaluated(current);
    const filter = el.filter.value.trim().toLowerCase();
    const params = parametersOf(current.metadata);
    const favorites = new Set(params.favorites ?? []);
    const comments = params.comments ?? {};
    const features = current.features;
    const rows = [];
    const users = result.user;
    const visibleUsers = users.filter((param) => matches(filter, param.name, param.expression, param.comment, 'user parameter'));
    const visibleModel = result.model.filter((item) => matches(filter, item.name, item.label, item.expression, comments[item.name], labelOf(features, item.feature)));
    const favoriteRows = [...visibleUsers.filter((param) => param.favorite).map((param) => ['user', param]), ...visibleModel.filter((item) => favorites.has(item.name)).map((item) => ['model', item])];
    if (favoriteRows.length) {
      rows.push(header('Favorites', favoriteRows.length));
      for (const [kind, item] of favoriteRows) rows.push(kind === 'user' ? userRow(item, users.indexOf(users.find((p) => p.name === item.name)), users.length, disabled) : modelRow(item, features, favorites, comments, disabled));
      for (const row of rows.slice(1)) row.dataset.group = 'favorites';
    }
    rows.push(header('User Parameters', users.length));
    if (!visibleUsers.length) rows.push(make('tr', { class: 'param-empty' }, ''));
    if (!visibleUsers.length) rows.at(-1).append(make('td', { colspan: '6' }, users.length ? 'No user parameter matches the filter.' : 'No user parameters yet: add one with +.'));
    visibleUsers.forEach((param) => rows.push(userRow(param, users.indexOf(param), users.length, disabled)));
    rows.push(header('Model Parameters', result.model.length));
    let lastFeature = null;
    for (const item of visibleModel) {
      if (item.id !== lastFeature) {
        lastFeature = item.id;
        const index = features.findIndex((feature) => feature.id === item.id);
        const status = current.featureStates?.[index];
        const group = make('tr', { class: 'param-feature', 'data-feature': item.id });
        const cell = make('th', { colspan: '6', scope: 'rowgroup' }, labelOf(features, item.feature));
        if (status?.status === 'error') { cell.append(make('span', { class: 'param-feature-error', title: status.error }, ` · ${stepErrorText(status.error, item.feature?.type)}`)); group.dataset.error = 'true'; }
        group.append(cell);
        group.addEventListener('click', () => selectFeature(item.id));
        rows.push(group);
      }
      rows.push(modelRow(item, features, favorites, comments, disabled));
    }
    if (!result.model.length) { const row = make('tr', { class: 'param-empty' }); row.append(make('td', { colspan: '6' }, 'No feature has numeric inputs yet.')); rows.push(row); }
    el.body.replaceChildren(...rows);
  }

  function renderNew() {
    el.form.hidden = !adding;
    if (!adding) return;
    const name = el.newName.value.trim();
    const others = new Set(parametersOf(state().metadata).user?.map((param) => param.name) ?? []);
    const models = new Set(evaluated(state()).model.map((item) => item.name));
    const nameError = !name ? '' : models.has(name) ? `"${name}" is the name of a model parameter.` : nameProblem(name, others);
    el.newName.setAttribute('aria-invalid', String(Boolean(nameError)));
    let text = nameError ?? '';
    if (!text && el.newExpression.value.trim()) {
      const current = state();
      const probe = name && !nameError ? name : '__new__';
      const metadata = { ...current.metadata, parameters: { ...parametersOf(current.metadata), user: [...(parametersOf(current.metadata).user ?? []), { name: probe, unit: el.newUnit.value, expression: el.newExpression.value.trim() }] } };
      const result = evaluateParameters(current.features, metadata);
      const error = result.errors.get(probe);
      el.newExpression.setAttribute('aria-invalid', String(Boolean(error)));
      text = error ? error.replaceAll('__new__', 'this parameter') : `= ${formatInUnit(result.values.get(probe)?.v, el.newUnit.value, 6)}`;
    } else el.newExpression.setAttribute('aria-invalid', 'false');
    el.newValue.textContent = text;
    el.newValue.dataset.error = String(Boolean(nameError) || text.startsWith('=') === false && Boolean(text));
    el.newOk.disabled = !name || Boolean(nameError) || !el.newExpression.value.trim() || state().pending;
  }

  function render(current, { unavailable = false } = {}) {
    el.panel.hidden = !open;
    if (!open) return;
    el.panel.toggleAttribute('data-collapsed', collapsed);
    el.collapse.setAttribute('aria-expanded', String(!collapsed));
    el.collapse.textContent = collapsed ? '+' : '−';
    const disabled = current.pending || Boolean(current.draft) || unavailable;
    el.note.hidden = !note;
    el.note.textContent = note;
    el.note.dataset.kind = noteKind;
    el.add.disabled = disabled;
    el.importCsv.disabled = disabled;
    el.panel.toggleAttribute('data-busy', disabled);
    const key = JSON.stringify([current.documentId, el.filter.value, disabled, current.featureStates?.map((item) => item.status)]);
    // Rebuilt when the document, the filter or the busy state changes, but never under the user's typing unless the document
    // itself changed; the field that had the focus gets it back.
    const focused = el.body.contains(document.activeElement) ? document.activeElement : null;
    const documentChanged = !signature || JSON.parse(signature)[0] !== current.documentId;
    if (key !== signature && (documentChanged || !focused)) {
      signature = key;
      const label = focused?.getAttribute('aria-label');
      build(current, disabled);
      const again = label ? [...el.body.querySelectorAll('input, select')].find((item) => item.getAttribute('aria-label') === label) : null;
      if (again && !again.disabled) again.focus();
    }
    renderNew();
  }

  function openDialog() {
    if (open) { collapsed = false; changed(); el.filter.focus(); return true; }
    if (!canStart()) return false;
    open = true; note = ''; signature = ''; adding = false;
    changed();
    return true;
  }
  function close() { if (!open) return false; open = false; adding = false; note = ''; changed(); return true; }
  async function addParameter() {
    const param = { name: el.newName.value.trim(), unit: el.newUnit.value, expression: el.newExpression.value, comment: el.newComment.value };
    const ok = await editUser({ type: 'add', param }, `${param.name} added.`);
    if (ok) { adding = false; el.newName.value = ''; el.newExpression.value = ''; el.newComment.value = ''; selected = param.name; changed(); }
  }
  function attachListeners() {
    el.close.addEventListener('click', () => close());
    // Collapsed to its title bar, the dialog stays open (and keeps its state) without covering the model.
    el.collapse.addEventListener('click', () => { collapsed = !collapsed; changed(); });
    el.filter.addEventListener('input', () => changed());
    el.filter.addEventListener('keydown', (event) => event.stopPropagation());
    el.add.addEventListener('click', () => { adding = !adding; changed(); if (adding) el.newName.focus(); });
    for (const input of [el.newName, el.newExpression, el.newComment]) {
      input.addEventListener('input', () => renderNew());
      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !el.newOk.disabled) { event.preventDefault(); void addParameter(); }
        if (event.key === 'Escape') { event.preventDefault(); adding = false; changed(); }
      });
    }
    el.newUnit.addEventListener('change', () => renderNew());
    el.newOk.addEventListener('click', () => void addParameter());
    el.newCancel.addEventListener('click', () => { adding = false; changed(); });
    el.exportCsv.addEventListener('click', () => {
      const text = userParametersCsv(evaluated(state()));
      if (download) download(text, 'parameters.csv', 'text/csv'); else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
        link.download = 'parameters.csv';
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      }
      say(`Exported ${evaluated(state()).user.length} user parameters.`, 'ok');
    });
    el.importCsv.addEventListener('click', () => el.file.click());
    el.file.addEventListener('change', async () => {
      const file = el.file.files?.[0];
      el.file.value = '';
      if (!file) return;
      let metadata;
      try { metadata = importUserParametersCsv(state().features, state().metadata, await file.text()); } catch (cause) { say(`Import refused: ${cause.message}`, 'error'); return; }
      await commit({ metadata }, `Imported user parameters from ${file.name}.`);
    });
  }
  return {
    get active() { return open; },
    // The note line, and the editor's error of a change this panel is still committing (its note says it next): render.js routes
    // messages by it (docs/MESSAGES.md), so the refusal never reaches the canvas notice while the panel is open.
    panelMessage(st = state()) { return open ? (committing ? st.error : noteKind === 'error' ? note : '') : ''; },
    open: openDialog, close, render, attachListeners,
    // Esc closes the dialog when the focus is on it (its fields use Esc to undo the typing); elsewhere Esc belongs to the command.
    key(event) { if (open && event.key === 'Escape' && el.panel.contains(document.activeElement)) { close(); event.preventDefault(); return true; } return false; },
    // Test hook: the table as data.
    dataset: () => (open ? { note, rows: [...el.body.querySelectorAll('tr[data-param]')].map((row) => row.dataset.param) } : null),
  };
}
