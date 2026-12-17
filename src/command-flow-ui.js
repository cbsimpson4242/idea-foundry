// The command flow (command-flow.js has the rules): which commands own the canvas, whether one may start, and Fusion's way of
// moving between commands (starting one accepts or cancels the open one), Repeat, and why an unavailable command button is
// unavailable. main.js calls installCommandFlow() where these listeners used to be registered.
import { isViewCommand } from './analysis.js';
import { cannotApplyText, commandIdOf, commandName, createRepeat, sessionCommandId, startBlockReason, switchPlan } from './command-flow.js';
import { planeToolState } from './construction-ui.js';
import { STOPPED_TEXT } from './engine-status.js';
import { extrudeButton, extrudeEmpty } from './extrude-ui.js';
import { plainFailure } from './kernel-failure.js';
import { commandNote, flowNoteOf, setCommandNote } from './message-routing.js';
import { hasObjects } from './move-session.js';
import { moveButton } from './move-ui.js';
import { roundButton, roundSetsOf } from './round-ui.js';
import { assembleTools, canvasButton, measureButton, modifyAppearanceItem, pressPullButton, status, validateItem } from './app-elements.js';
import { closeMenu } from './app-hooks.js';
import { activeType, alignUI, appearanceUI, assembleUI, assetUI, combineSession, createUI, drawingUI, editor, extrudeSession, faceSession, formUI, insertUI, inspectUI, measureOverlay, kernelDetail, kernelState, libraryUI, materialUI, modifyUI, moveSession, patternUI, planeSession, roundSession, shellSession, sketchUI, solidAnalysisUI, splitUI, threadUI, viewportError } from './app-state.js';
import { selection } from './selection-state.js';
import { editable } from './keyboard-shortcuts.js';
import { current } from './primitive-ui.js';
import { cancelAll, confirmAndRefocus, focusAfterEnd, confirm } from './command-lifecycle.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
// Which commands currently own the canvas. Every "can this command start?" check asks this one list, so a new command is
// added here once; `skip` names commands a particular start check has always allowed to coexist.
export function runningCommands(skip = []) {
  const running = {
    sketch: sketchUI?.active, tool: current().state.phase !== 'idle', move: moveSession, face: faceSession, extrude: extrudeSession || extrudeEmpty, round: roundSession,
    insert: insertUI?.active, thread: threadUI?.active, combine: combineSession, shell: shellSession, split: splitUI?.active, modify: modifyUI?.active, form: formUI?.active, create: createUI?.active, plane: planeSession, pattern: patternUI?.active, measure: inspectUI?.active, analysis: solidAnalysisUI?.active, asset: assetUI?.active, library: libraryUI?.active,
    align: alignUI?.active, appearance: appearanceUI?.active, material: materialUI?.active, assemble: assembleUI?.active, jointDrag: assembleUI?.dragging,
  };
  return Object.keys(running).filter((name) => running[name] && !skip.includes(name));
}
// Unaccepted input in an open command, which neither a saved file nor the accepted document holds yet (project-ui.js): 'sketch'
// while a sketch is being drawn, 'command' while any other feature is being created or edited, else null.
export function openWork() {
  const draft = editor.state.draft;
  if (!draft) return null;
  return draft.type === 'sketch' && sketchUI?.active ? 'sketch' : 'command';
}
// The Drawing workspace (drawing-ui.js): sheets of views of the model; while it is shown no modeling command starts.
export function canStartCommand({ skip = [], bodies = 0 } = {}) {
  const state = editor.state;
  return kernelState === 'ready' && !state.pending && !state.draft && (state.mesh?.bodies.length ?? 0) >= bodies && !runningCommands(skip).length && !drawingUI?.active;
}
// ---- Command flow ---------------------------------------------------------------
// Fusion's way of moving between commands: starting a Solid command (ribbon, menu, key, palette, radial or Repeat) while another
// is open does what OK would do to the open one and then starts the new one, in one action (command-flow.js has the rules). A
// command with nothing to commit yet is cancelled quietly; one whose inputs fail stays open and the status line (and its panel's
// note) says why. A sketch, a joint being dragged and the Component Library are not ended this way; neither is anything while
// the geometry engine is busy (an Undo, a marker move, an Open, an Apply). The Insert menu (file pickers) and the view, file and
// selection commands never take part.
const solidRibbon = $('#solid-ribbon');
export const repeatButton = $('#repeat-command');
const commandOkButton = $('#command-ok');
const commandCancelButton = $('#command-cancel');
// Commands that are only read (Measure, an Inspect analysis) or edit metadata at once (Appearance, Physical Material): accepting
// them closes them.
const FLOW_CLOSES = new Set(['measure', 'analysis', 'appearance', 'material']);
const FLOW_HOLDS = new Set(['sketch', 'jointDrag', 'library']);
const FLOW_PANELS = { tool: 'box', edit: 'box', move: 'move', face: 'move', extrude: 'extrude', round: 'round', combine: 'combine', shell: 'shell', split: 'split', modify: 'modify', form: 'form', create: 'create', plane: 'plane', pattern: 'pattern', thread: 'thread', align: 'align', assemble: 'assemble', 'profile-extrude': 'extrude', analysis: 'solid-analysis' };
const FLOW_EXEMPT = new Set(['select-tool', 'select-through', 'select-auto-fillet', 'select-clear', 'modify-menu-parameters']);
// What a command needs from the model, said when that is all that stands in its way.
export const FLOW_NEEDS = {
  extrude: 'Needs a sketch or a body to extrude', revolve: 'Needs a sketch profile or a body face', sweep: 'Needs a sketch profile or a body face', loft: 'Needs sketch profiles or body faces',
  pipe: 'Needs a sketch curve or a body edge as the path', hole: 'Needs a body to drill', mirror: 'Needs a body to mirror', rib: 'Needs a sketch and a body', web: 'Needs a sketch and a body',
  'boundary-fill': 'Needs bodies or planes that enclose a space', thread: 'Needs a body with a cylindrical face', fillet: 'Needs a body with edges', chamfer: 'Needs a body with edges',
  'press-pull': 'Needs a solid body or a sketch', 'pattern-rect': 'Needs a body to pattern', 'pattern-circ': 'Needs a body to pattern', 'pattern-path': 'Needs a body to pattern',
  'pattern-speedup': 'Needs a Features pattern of Cut or Join steps that applies its instances one by one',
  combine: 'Needs two bodies', shell: 'Needs an exact solid body (not a mesh or surface)', split: 'Needs an exact solid body (not a mesh or surface)', move: 'Needs a body to move', align: 'Needs a body to align',
  draft: 'Needs an exact solid body', scale: 'Needs an exact solid body', 'offset-face': 'Needs an exact solid body', 'replace-face': 'Needs an exact solid body', 'split-face': 'Needs an exact solid body',
  'delete-face': 'Needs an exact solid body', remove: 'Needs a body to remove', appearance: 'Needs a body', material: 'Needs a body', joint: 'Needs bodies in components', 'as-built': 'Needs bodies in components',
  measure: 'Needs a body or a sketch to measure', 'analysis:interference': 'Needs two bodies', faces: 'Select one imported mesh body first', convert: 'Select one imported mesh body first',
  decal: 'Needs a body to place it on',
};
// Any command of the Solid ribbon (its tools and menu items), for the reason it shows; view toggles, Parameters, the menu buttons
// and the selection tools are not commands that start a session.
export function flowCommandButton(button) {
  if (!(button instanceof HTMLButtonElement) || !solidRibbon?.contains(button)) return false;
  if (FLOW_EXEMPT.has(button.id) || /-menu-button$/.test(button.id)) return false;
  if (!button.classList.contains('tool') && !String(button.getAttribute('role') ?? '').startsWith('menuitem')) return false;
  return !(button.dataset.analysis && isViewCommand(button.dataset.analysis));
}
// The commands that accept the open one first: all of them but Insert, whose file pickers need the click itself, and Measure, which
// Fusion runs inside the open command (here it waits until that command ends rather than ending it).
const flowStarter = (button) => flowCommandButton(button) && button !== canvasButton && !button.closest('#insert-menu') && flowIdOf(button) !== 'measure';
const flowIdOf = (button) => commandIdOf(button.id, { analysis: button.dataset.analysis ?? '' });
const flowLabel = (button) => commandName(flowIdOf(button), (button.getAttribute('aria-label') || button.textContent || '').replace(/\s+command$/i, '').replace(/^Create\s+/, '').replace(/…$/, '').trim());
// The open command: { kind, id, name, switchable, close, empty, error, panel }, or null with nothing open.
export function openCommand(state = editor.state) {
  const kinds = runningCommands();
  // Measure open over an edit (measure-overlay-ui.js) is the open command until it closes; no other start ends it or the edit.
  const overEdit = Boolean(measureOverlay?.active && kinds.includes('measure'));
  let kind = overEdit ? 'measure' : kinds.includes('jointDrag') ? 'jointDrag' : kinds[0] ?? (state.draft ? 'edit' : null);
  if (!kind) return null;
  if (kind === 'sketch' && sketchUI?.extrudeOptions) kind = 'profile-extrude';
  const detail = { tool: activeType, edit: state.draft?.type, round: roundSession?.kind, modify: modifyUI?.type, form: formUI?.kind, create: createUI?.kind, plane: planeToolState.state?.method, pattern: patternUI?.session?.kind, insert: insertUI?.kind, assemble: assembleUI?.command }[kind] ?? '';
  const id = sessionCommandId(kind, detail);
  const name = kind === 'sketch' ? 'the sketch' : kind === 'jointDrag' ? 'the joint drag' : commandName(id);
  const close = FLOW_CLOSES.has(kind);
  const panel = FLOW_PANELS[kind] ? $(`#${FLOW_PANELS[kind]}-panel`) : null;
  const shown = panel && !panel.hidden ? panel : null;
  const error = close ? '' : (state.draft && state.error && plainFailure(state.error, { command: state.draft.type })) || (shown?.querySelector('input[aria-invalid="true"]') ? 'a value is not valid' : '');
  return { kind, id, name, close, panel: shown, error, switchable: !FLOW_HOLDS.has(kind) && !overEdit, empty: !close && flowEmpty(kind, state) };
}
// Nothing to commit yet: no draft, or nothing picked for the command to work on. An unchanged edit or an identity Move needs no
// test here: accepting it changes nothing (editor.apply), which is what cancelling would do.
function flowEmpty(kind, state) {
  if (kind === 'sketch' || kind === 'jointDrag' || kind === 'library') return false;
  if (!state.draft) return true;
  if (kind === 'round') return roundSetsOf(roundSession).every((set) => !set.edges.length);
  if (kind === 'shell') return !shellSession.body && !shellSession.faces?.length;
  if (kind === 'combine') return !combineSession.target || !combineSession.tools.length;
  if (kind === 'pattern') return !patternUI.session?.objects?.length;
  if (kind === 'modify') return !modifyUI.session?.faces?.length && !modifyUI.session?.bodies?.length;
  if (kind === 'split') return !splitUI.session?.body;
  if (kind === 'move') return moveSession.phase !== 'edit' || !hasObjects(moveSession, selection);
  if (kind === 'thread') return !state.draft.faces?.length;
  // Commands whose sessions live in their own modules: OK unavailable with no note saying what is wrong means nothing is picked yet.
  if (['form', 'create', 'align', 'assemble'].includes(kind)) {
    const panel = $(`#${FLOW_PANELS[kind]}-panel`);
    const ok = panel?.querySelector('button[id$="-ok"]');
    return Boolean(ok?.disabled) && !state.pending && !panel.querySelector('[id$="-note"]:not([hidden])')?.textContent?.trim();
  }
  return false;
}
// The open command a new start may accept or cancel: everything but a sketch, a joint drag and the library, and nothing while the
// engine is busy or an error shows (then the tool buttons are unavailable and say why).
export function flowSwitchable(state = editor.state) {
  if (kernelState !== 'ready' || viewportError || state.pending) return false;
  const open = openCommand(state);
  return Boolean(open?.switchable) && !open.error;
}
const FLOW_BUSY = { apply: 'the command being applied', open: 'the project being opened', export: 'the export', change: 'the rebuild' };
export const flowBusyText = (state) => (state.pending ? FLOW_BUSY[state.operation] ?? STOPPED_TEXT[state.operation] ?? 'the current operation' : '');
export const flowEngine = () => (kernelState === 'ready' ? 'ready' : kernelState === 'loading' ? (kernelDetail.restarting ? 'restarting' : 'loading') : 'error');
// What stands in the way of every command now ('' when nothing does): the engine, a busy operation, a sketch, an open command that
// a start may not end or that cannot be applied.
export function flowBlock(state = editor.state, open = openCommand(state)) {
  const sketch = open?.kind === 'sketch';
  return startBlockReason({ engine: flowEngine(), viewportError, busy: flowBusyText(state), sketch, open: sketch ? null : open });
}
// The reason one command button gives when it is unavailable.
function flowReason(button, state = editor.state, open = openCommand(state), block = flowBlock(state, open)) {
  if (!button.disabled) return '';
  if (block) return block;
  if (open && !flowStarter(button)) return `Finish or cancel ${open.name} first`;
  if (button === validateItem) return validateItem.title || 'Select an imported solid or surface first';
  return FLOW_NEEDS[flowIdOf(button)] ?? 'Not available now';
}
// One-line note in the status line (and the open panel's note) after a blocked start; it lasts until the user does something.
export let flowNotice = null; // { text, open: id of the open command, engine }
export function setFlowNotice(value) { flowNotice = value; }
let flowNoteShown = null; // { node, text, hidden } of a panel note the notice took over
let flowReplay = false;   // the start a switch makes after accepting: the click handler lets it through
export function sayBlocked(text) {
  flowNotice = text ? { text, open: openCommand()?.id ?? null, engine: kernelState } : null;
  render(editor.state);
}
// Ends the notice; the status line catches up after the event (a render inside it would undo what the event's own handlers do next,
// such as the value just typed into a field).
export function clearFlowNotice() {
  if (commandNote) { setCommandNote(null); if (!flowNotice) setTimeout(() => render(editor.state), 0); }
  if (!flowNotice) return false;
  flowNotice = null;
  setTimeout(() => { if (!flowNotice) render(editor.state); }, 0);
  return true;
}
// Leave the open command for another: accept it (or close a read-only one), or cancel one with nothing to commit. { ok, reason }.
export async function leaveOpenCommand(open, action) {
  closeMenu();
  if (action === 'cancel') { cancelAll(); return { ok: true }; }
  if (open.close) { closeOpenCommand(open); return { ok: true }; }
  await confirm();
  const now = openCommand();
  if (now && now.kind === open.kind && now.id === open.id) {
    const note = open.panel?.querySelector('[id$="-error"]:not([hidden]), [id$="-note"]:not([hidden])')?.textContent?.trim();
    return { ok: false, reason: cannotApplyText(open.name, (editor.state.error && plainFailure(editor.state.error, { command: editor.state.draft?.type ?? '' })) || note || 'the result could not be built') };
  }
  render(editor.state);
  return { ok: true };
}
function closeOpenCommand(open) {
  if (open.kind === 'measure') inspectUI?.close();
  else if (open.kind === 'analysis') {
    // An analysis keeps its result when its OK is available (as pressing OK would), otherwise it simply closes.
    const ok = $('#solid-analysis-ok');
    if (ok && !ok.hidden && !ok.disabled) ok.click();
    if (solidAnalysisUI?.active) solidAnalysisUI.close();
  } else if (open.kind === 'appearance') appearanceUI?.close();
  else if (open.kind === 'material') materialUI?.close();
  render(editor.state);
}
async function switchCommand(button, plan, open) {
  if (plan.action === 'blocked') { closeMenu(); sayBlocked(plan.reason); return; }
  const result = await leaveOpenCommand(open, plan.action);
  if (!result.ok) { sayBlocked(result.reason); return; }
  clearFlowNotice();
  noteRepeat(button);
  startCommandButton(button);
}
function startCommandButton(button) {
  if (button.disabled) { sayBlocked(flowReason(button) || `${flowLabel(button)} is not available now`); return; }
  flowReplay = true;
  try { button.click(); } finally { flowReplay = false; }
}
// A key, Repeat or a custom key starts a command through its button, so it accepts the open one the same way, and a command that
// cannot start says why instead of doing nothing. Its own command's key while it is open does nothing new.
export function pressCommand(button) {
  if (button === repeatButton) {
    if (!repeatTarget?.isConnected) { closeMenu(); sayBlocked('Nothing to repeat yet: start a command first'); return true; }
    button = repeatTarget;
  }
  if (!button) return false;
  const open = openCommand();
  if (open && flowCommandButton(button) && open.id === flowIdOf(button)) return true;
  if (button.disabled) { closeMenu(); sayBlocked(flowReason(button) || `${flowLabel(button)} is not available now`); return true; }
  button.click();
  return true;
}
// The Solid command keys (Fusion's): F Fillet, M Move, E Extrude, Q Press Pull, A Appearance, I Measure, J Joint, Shift+J As-built.
function commandKeyButton(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || editable(event.target)) return null;
  const key = String(event.key).toLowerCase();
  if (event.shiftKey) return key === 'j' ? assembleTools['as-built'] : null;
  return { f: roundButton, m: moveButton, e: extrudeButton, q: pressPullButton, a: modifyAppearanceItem, i: measureButton, j: assembleTools.joint }[key] ?? null;
}
export function commandKey(event) {
  const button = commandKeyButton(event);
  if (!button) return false;
  event.preventDefault();
  return pressCommand(button);
}
// Repeat <command>: the last command started this session (command-flow.js createRepeat). It is in the palette (and so can be given a
// key there) and has the first slot of the radial menu.
const repeat = createRepeat();
let repeatTarget = null;
function noteRepeat(button) {
  if (!repeat.note({ id: flowIdOf(button), name: flowLabel(button) })) return;
  repeatTarget = button;
  syncRepeat();
}
function syncRepeat() {
  repeatButton.hidden = !repeat.last;
  repeatButton.textContent = repeat.label;
  repeatButton.disabled = !repeatTarget || (repeatTarget.disabled && !(openCommand()?.id === flowIdOf(repeatTarget)));
  repeatButton.title = repeat.last ? `Start ${repeat.last.name} again` : 'Nothing to repeat yet';
  if (repeatTarget?.disabled) repeatButton.dataset.reason = repeatTarget.dataset.reason ?? ''; else delete repeatButton.dataset.reason;
}
// The radial menu's fixed slots: Repeat first, then OK and Cancel while a command is open (not in a sketch).
export function radialFixedItems() {
  // A sketch keeps its own ring (its pinned sketch commands) as it was.
  if (sketchUI?.active) return [];
  const open = openCommand();
  const item = (button, key, label, extra = {}) => ({ key, label, button, icon: button.querySelector('svg'), fixed: true, disabled: button.disabled, reason: button.dataset.reason ?? '', ...extra });
  // Repeat shows the icon of the command it repeats.
  const items = [item(repeatButton, 'repeat-command', repeat.last ? repeat.label : 'Repeat', { icon: repeatTarget?.querySelector('svg') ?? null, disabled: repeatButton.disabled || !repeat.last, reason: repeat.last ? repeatButton.dataset.reason ?? '' : 'nothing started yet' })];
  if (open?.switchable) {
    items.push(item(commandOkButton, 'command-ok', `OK · ${open.name}`, { disabled: Boolean(editor.state.pending), reason: editor.state.pending ? flowBusyText(editor.state) : '' }));
    items.push(item(commandCancelButton, 'command-cancel', 'Cancel', { disabled: false }));
  }
  return items;
}
// After everything else rendered: every Solid command button says why it is unavailable (data-reason, its tooltip), the commands
// whose modules decide their own state (Create Sketch, Thread) follow the command flow too, and the notice is shown.
let flowButtons = [];
export function renderCommandFlow(state) {
  if (flowSwitchable(state)) {
    for (const id of ['#create-sketch', '#create-menu-sketch']) $(id).disabled = false;
    const threadable = !state.pending && Boolean(state.mesh?.faces.some((face) => face.cylinder));
    for (const id of ['#tool-thread', '#create-menu-thread']) $(id).disabled = !threadable;
  }
  if (flowButtons.length !== solidRibbon.querySelectorAll('button').length || !flowButtons[0]?.isConnected) flowButtons = [...solidRibbon.querySelectorAll('button')].filter(flowCommandButton);
  const open = openCommand(state);
  const block = flowBlock(state, open);
  for (const button of flowButtons) {
    const reason = flowReason(button, state, open, block);
    if ((button.dataset.reason ?? '') !== reason) { if (reason) button.dataset.reason = reason; else delete button.dataset.reason; }
    // The tooltip keeps the command's own title and adds the reason; a title another module changed is taken as the new own title.
    if (button.title !== (button.dataset.shownTitle ?? null)) button.dataset.baseTitle = button.title;
    const base = button.dataset.baseTitle ?? '';
    const title = reason ? `${base}${base ? '\n' : ''}Not available now: ${reason}` : base;
    if (button.title !== title) button.title = title;
    button.dataset.shownTitle = title;
  }
  syncRepeat();
  // The notice in the open panel's note line, if it has one; the note gets its own text back when the notice ends.
  const note = flowNotice && flowNoteOf(open);
  if (flowNoteShown && flowNoteShown.node !== note) {
    if (flowNoteShown.node.textContent === flowNoteShown.shown) { flowNoteShown.node.textContent = flowNoteShown.text; flowNoteShown.node.hidden = flowNoteShown.hidden; }
    flowNoteShown = null;
  }
  if (note) {
    if (!flowNoteShown) flowNoteShown = { node: note, text: note.textContent, hidden: note.hidden, shown: flowNotice.text };
    note.textContent = flowNotice.text;
    note.hidden = false;
    flowNoteShown.shown = flowNotice.text;
  }
  if (flowNotice) status.dataset.blocked = flowNotice.text; else delete status.dataset.blocked;
}
export function installCommandFlow() {
  // The click of a command button. With nothing open it starts as always; with a command open it accepts (or cancels) that one
  // first. The open command's own button keeps whatever meaning it had (Measure closes Measure, a joint tool toggles its command).
  document.addEventListener('click', (event) => {
    if (flowReplay) return;
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || button.disabled || !flowStarter(button)) return;
    const state = editor.state;
    const open = openCommand(state);
    const plan = switchPlan({ open, target: flowIdOf(button), busy: flowBusyText(state), sketch: open?.kind === 'sketch', engine: flowEngine() });
    if (plan.action === 'same') return;
    if (plan.action === 'start') { noteRepeat(button); clearFlowNotice(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    void switchCommand(button, plan, open);
  }, true);
  repeatButton.addEventListener('click', () => { if (repeatTarget?.isConnected) pressCommand(repeatTarget); });
  // OK and Cancel of the open command, for the radial menu: what the panel's own OK and Cancel (or Close) do.
  commandOkButton.addEventListener('click', () => {
    const open = openCommand();
    if (!open || !open.switchable) return;
    if (open.close) { closeOpenCommand(open); focusAfterEnd(); return; }
    void confirmAndRefocus();
  });
  commandCancelButton.addEventListener('click', () => {
    const open = openCommand();
    if (!open || !open.switchable) return;
    if (open.close) { closeOpenCommand(open); focusAfterEnd(); return; }
    cancelAll();
  });
  // Any typing, click or key after a blocked start ends its notice.
  for (const type of ['input', 'pointerdown']) document.addEventListener(type, clearFlowNotice, true);
  // A click on a blocked command button says why, as its key does. A disabled button gets the pointer events but never a click, so
  // the press says it (after the notice above has ended, so the new reason is what shows). Its attributes stay as they are:
  // `disabled`, `data-reason` and the tooltip.
  solidRibbon?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || !button.disabled || !flowCommandButton(button)) return;
    const reason = button.dataset.reason || flowReason(button) || `${flowLabel(button)} is not available now`;
    if (button.getAttribute('role')?.startsWith('menuitem')) closeMenu();
    sayBlocked(reason);
  });
}
