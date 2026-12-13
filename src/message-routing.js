// Messages (messages.js, docs/MESSAGES.md): where each message goes (the open panel, the canvas notice or the status line), the
// refusals that last until the user acts, and the last safety net for unexpected errors. main.js calls installMessageListeners()
// and installSafetyNet() where these listeners used to be registered; render() routes the messages.
import { isCombine } from './combine.js';
import { isConstruction } from './construction.js';
import { extrudeEmpty, extrudeOptions } from './extrude-ui.js';
import { createFileFailures } from './file-failures.js';
import { activeDoc } from './open-documents.js';
import { isShell } from './shell.js';
import { alignUI, appearanceUI, assembleUI, assetUI, combineSession, createUI, drawingUI, editor, extrudeSession, faceSession, formUI, insertUI, materialUI, modifyUI, moveSession, patternUI, planeSession, roundSession, setNotice, shellSession, sketchUI, splitUI, threadUI } from './app-state.js';
import { openCommand, runningCommands } from './command-flow-ui.js';
import { editExisting } from './command-lifecycle.js';
import { render } from './render.js';
// An error nothing else handled (the window's error and unhandledrejection listeners below).
export let unexpectedError = '';
export function setUnexpectedError(value) { unexpectedError = value; }
// An action outside any command that was refused or failed (a Fillet start on a selection it cannot round, a component change, a
// joint drag): the canvas notice says it (docs/MESSAGES.md), not the status line. It lasts until the user acts next (userActed: a
// press or a key, not navigation, the wheel, Tab or one inside the notice), the open commands change, another message replaces
// it, or Dismiss. { text, commands }: `commands` is lastingCommands() when it was raised.
export let refusal = null;
export function setRefusal(value) { refusal = value; }
// A transient note of the open command's own panel (a refused pick inside Fillet): { kind, text }, cleared by the next click or typing.
export let commandNote = null;
export function setCommandNote(value) { commandNote = value; }
// Failed file operations (Save, Open, Export, recovery, the store, linked parts), one entry per document (file-failures.js): the
// canvas notice shows the shown document's own; another document's is named over the shown tab only when it happened there, until
// the next tab switch. A tab switch or an edit does not clear them, the tab closing does. `shownFileFailure`: the key of the one the notice shows now (Dismiss removes that one).
export const fileFailures = createFileFailures();
export let shownFileFailure = null;
export function setShownFileFailure(value) { shownFileFailure = value; }
// ---- Messages (messages.js, docs/MESSAGES.md) ------------------------------------
// Every message has one place: the open command's panel (its own lines, drawn by the panels), the canvas notice (failures no
// panel owns, and steps that fail when the timeline is rebuilt) or the status line (information and progress only). render()
// routes them after the panels have drawn themselves; nothing else writes an error into the status line.
export let statusWritten = { text: '', state: '' }; // what render() last put in the status line
export function setStatusWritten(value) { statusWritten = value; }
// Keys of the notices the user dismissed, per document tab: a dismissal lasts while that failure lasts unchanged (routeMessages
// keys), through commands, edits and tab switches.
const dismissedNotices = new WeakMap();
export function noticeDismissed() {
  if (!dismissedNotices.has(activeDoc ?? dismissedNotices)) dismissedNotices.set(activeDoc ?? dismissedNotices, new Set());
  return dismissedNotices.get(activeDoc ?? dismissedNotices);
}
// What each open command's panel line shows for a state, computed from the state by the same functions the panels draw with (never
// read back from the page), so where a message goes does not depend on which panel happens to draw first.
export const roundLineText = (state) => (roundSession ? (commandNote?.kind === 'round' ? commandNote.text : '') || (state.draft?.type === 'round' ? state.error : '') : '');
export const shellLineText = (state) => (shellSession ? shellSession.notice || (state.draft?.type === 'shell' && isShell(state.draft) ? state.error : '') : '');
export const extrudeLineText = (state) => (extrudeEmpty ? extrudeEmpty.notice ?? '' : extrudeSession ? extrudeOptions.notice || extrudeSession.notice || (state.draft?.type === 'extrude' ? state.error : '') : '');
export const moveLineText = (state) => (faceSession ? faceSession.notice || (state.draft?.type === 'face' ? state.error : '') || ''
  : moveSession?.notice || (moveSession && state.draft?.type === 'move' && !alignUI?.owns(state.draft) ? state.error : '') || '');
export const combineLineText = (state) => (combineSession ? combineSession.notice || (state.draft?.type === 'combine' && isCombine(state.draft) ? state.error : '') : '');
export const planeLineText = (state) => (planeSession && isConstruction(state.draft) ? state.error : '');
const MODULE_LINES = { sketch: () => sketchUI, 'profile-extrude': () => sketchUI, split: () => splitUI, modify: () => modifyUI, form: () => formUI, create: () => createUI,
  align: () => alignUI, assemble: () => assembleUI, pattern: () => patternUI, thread: () => threadUI, insert: () => insertUI,
  asset: () => assetUI, appearance: () => appearanceUI, material: () => materialUI };
export function panelLineText(open, state, { editing = false } = {}) {
  switch (open?.kind) {
    case 'tool': case 'edit': return editing ? state.error : '';
    case 'round': return roundLineText(state);
    case 'shell': return shellLineText(state);
    case 'extrude': return extrudeLineText(state);
    case 'move': case 'face': return moveLineText(state);
    case 'combine': return combineLineText(state);
    case 'plane': return planeLineText(state);
    default: return MODULE_LINES[open?.kind]?.()?.panelMessage?.(state) ?? '';
  }
}
// The panel line a blocked start's reason takes over while it shows, for each open command that has one (the line its own messages
// use). Commands without one (Section Analysis, Measure, a sketch, Appearance) leave the reason to the status line.
const FLOW_LINES = { tool: 'box-error', edit: 'box-error', move: 'move-note', face: 'move-note', extrude: 'extrude-error', 'profile-extrude': 'extrude-error',
  round: 'round-error', combine: 'combine-note', shell: 'shell-note', split: 'split-note', modify: 'modify-note', form: 'form-note', create: 'create-note',
  plane: 'plane-error', pattern: 'pattern-note', thread: 'thread-note', align: 'align-note', assemble: 'assemble-note' };
export const flowNoteOf = (open) => (open?.panel && FLOW_LINES[open.kind] ? open.panel.querySelector(`#${FLOW_LINES[open.kind]}`) : null);
// The notice's repair: Edit Feature of the failed step it names.
export function repairStep(step) {
  const index = editor.state.features.findIndex((feature) => feature.id === step.id);
  if (index < 0 || editor.state.pending || openCommand() || drawingUI?.panelOpen) return;
  if (drawingUI?.active) drawingUI.leave(); // the step is edited in the Design workspace
  editExisting(index);
}
// Dismiss: a failure that belongs to something the user can clear goes; one that lasts (a failed step, the engine) hides until it
// changes.
export function dismissNotice(item) {
  if (item.kind === 'editor') editor.dismissError?.();
  else if (item.kind === 'project') fileFailures.dismiss(shownFileFailure);
  else if (item.kind === 'unexpected') unexpectedError = '';
  else if (item.kind === 'refused') refusal = null;
  else noticeDismissed().add(item.key);
  render(editor.state);
}
// The modules' notify(text, failed): information for the status line, or (failed) a refusal for the canvas notice.
export function moduleNotify(text, failed = false) {
  if (failed) { refuse(text); return; }
  setNotice(text); refusal = null;
  render(editor.state);
}
// A refusal (a command's start or an action refused outside any panel) stays until the user does something next: a pointer press
// or a key, or a change of the commands that are open. Looking is not acting: a navigation press (the middle button orbits and pans,
// the view cube, the navigation bar) and the wheel leave it. Neither do presses and keys in the notice itself (its Dismiss and Edit
// act on what they show), Tab and Shift+Tab (the way a keyboard user reaches Dismiss), or a modifier key alone. An interaction that
// ends by itself (a joint drag ends on release) is not a command for this: a refusal raised inside one outlives it, as the user has
// not done anything yet.
export function refuse(text) {
  refusal = text ? { text, commands: lastingCommands() } : null;
  if (text) setNotice('');
  render(editor.state);
}
const TRANSIENT_COMMANDS = ['jointDrag'];
export const lastingCommands = () => runningCommands(TRANSIENT_COMMANDS).join(',');
const LOOKING = '#canvas-notice, #view-cube, #nav-bar';
function userActed(event) {
  if (!refusal) return;
  if (event.type === 'keydown') {
    if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Tab'].includes(event.key)) return;
    if (document.activeElement instanceof Element && document.activeElement.closest('#canvas-notice')) return;
  }
  if (event.type === 'pointerdown') {
    if (event.button === 1) return;
    if (event.target instanceof Element && event.target.closest(LOOKING)) return;
  }
  refusal = null;
  render(editor.state);
}
export function noteInPanel(kind, text) {
  commandNote = text ? { kind, text } : null;
  render(editor.state);
}
// The command a preview is computed for, in the status line ("Fillet · Updating preview…").
export function previewName(state) {
  const open = openCommand(state);
  return open?.name && open.kind !== 'sketch' ? `${open.name} · ` : '';
}
// The last safety net: an error that nothing else handled shows one plain message (the app's own messages keep priority) and is
// logged with its details. Rejections of cancelled or superseded requests are expected and stay quiet; a repeat of the message
// shown is only logged, a few times, so a failure inside a loop cannot flood the page.
const unexpectedSeen = new Map();
const expectedRejection = (reason) => Boolean(reason?.cancelled || reason?.crashed) || /cancelled|superseded/i.test(reason?.message ?? '');
function showUnexpected(reason) {
  const text = (reason instanceof Error ? reason.message : String(reason ?? '')).trim() || 'an unknown error';
  const seen = (unexpectedSeen.get(text) ?? 0) + 1;
  unexpectedSeen.set(text, seen);
  if (seen <= 3) console.error('Idea Foundry: unexpected error', reason);
  const message = `Something went wrong: ${text.replace(/[.\s]+$/, '')}. Your work is unchanged; save it now to be safe.`;
  if (message === unexpectedError) return;
  unexpectedError = message;
  try { if (editor) render(editor.state); } catch (error) { console.error('Idea Foundry: the status line could not be redrawn', error); }
}
export function installMessageListeners() {
  // Capture phase: seen before the press or key does anything, so a refusal it raises is the next one, not cleared by it.
  window.addEventListener('pointerdown', userActed, true);
  window.addEventListener('keydown', userActed, true);
}
export function installSafetyNet() {
  window.addEventListener('error', (event) => {
    // Browser noise that is no failure of the app: a ResizeObserver loop notice, and opaque errors of cross-origin scripts.
    if (!event.error && /^(ResizeObserver loop|Script error\.?$)/.test(event.message ?? '')) return;
    showUnexpected(event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (expectedRejection(event.reason)) { event.preventDefault(); return; }
    showUnexpected(event.reason);
  });
}
// A project note the status line shows even while a command owns it (a Save that leaves an open sketch out, recovery copies off),
// and the source that said it; cleared by that source's next message or any change of the shown document.
export let projectNote = '';
export function setProjectNote(value) { projectNote = value; }
export let projectNoteOwner = '';
export function setProjectNoteOwner(value) { projectNoteOwner = value; }
// The source of the status line's file information while it is `notice`: { owner, text, doc }.
export let noticeFrom = null;
export function setNoticeFrom(value) { noticeFrom = value; }
