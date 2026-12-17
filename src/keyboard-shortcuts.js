// The keyboard: the app's key handler (history, commands, selection, views, the palette and the radial menu) and the tests it
// shares. main.js calls installKeyboard() with the menus and parts it creates, where the handler used to be registered.
import { commandForShiftShortcut, commandForShortcut } from './analysis.js';
import { clearAllSelection, currentSelection, pickingAllowed, selectUI } from './canvas-selection.js';
import { clearFlowNotice, commandKey, flowCommandButton, pressCommand, repeatButton } from './command-flow-ui.js';
import { collectCommands, isPaletteKey, isPaletteSpace } from './command-palette.js';
import { isXrayKey, toggleXray } from './display-style.js';
import { stopOperation } from './engine-status.js';
import { extrudeEmpty } from './extrude-ui.js';
import { comboOf } from './keymap.js';
import { isRadialKey } from './radial-menu.js';
import { isRibbonToggleKey } from './ribbon-toggle.js';
import { armedEdges, dismissArmedFillet, roundKey } from './round-ui.js';
import { selectModeForKey, selectionSize } from './selection.js';
import { container, labelInputs } from './app-elements.js';
import { alignUI, appearanceUI, assembleBrowser, assembleUI, assetUI, combineSession, componentUI, displayStyleBeforeXray, drawingUI, editor, insertUI, inspectUI, isolationUI, kernelState, lastPointer, libraryUI, materialUI, moveSession, notice, parametersUI, patternSpeedupUI, patternUI, planeSession, roundSession, setPropertiesBody, sketchUI, solidAnalysisUI, timelineUI, viewport } from './app-state.js';
import { selectedPlaneId, selection } from './selection-state.js';
import { render } from './render.js';
export const editable = (target) => target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]');
export function installKeyboard({ createMenu, selectMenuButton, selectMenu, assembleMenu, propertiesPanel, modifyMenu, inspectMenu, insertMenu, constructMenu, current, closeMenu, startAnalysis, commandOpen, ribbonToggle, keymap, radialMenu, commandPalette, radialGestureAllowed, VIEW_KEYS, viewFaceButtons, setSelectMode, reachedByKeyboard, deleteTargetsViewport, deleteSelection, hideSelectedBodies, enterEdit, focusAfterEnd, confirmAndRefocus, cancelAll, confirm, setDisplayStyle, instancesUI = null }) {
  // An open modal dialog (any <dialog> shown with showModal: the project name, export, timeline, Cancel Sketch and any added later)
  // owns the keyboard: no shortcut and no command underneath may act on its keys.
  const modalDialogOpen = () => [...document.querySelectorAll('dialog[open]')].some((dialog) => { try { return dialog.matches(':modal'); } catch { return true; } });
  // Enter on a button of a command panel (or the sketch ribbon) that was reached with the keyboard presses that button, as on any
  // page: Cancel cancels, an option button toggles. The panel's OK button, and a button that only kept the focus after a mouse
  // click, still let Enter mean OK.
  const pressesFocusedButton = (event) => {
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    const button = event.target instanceof HTMLElement ? event.target.closest('button') : null;
    if (!button || button.disabled || button.id.endsWith('-ok') || !button.closest('section[id$="-panel"], #sketch-ribbon')) return false;
    return reachedByKeyboard(button);
  };
  // The keys that only change the picture: they work during a sketch and during Pattern too, where every other key is the command's.
  function displayKey(event) {
    if (editable(event.target)) return false;
    // Numpad views: 1 front, 3 right, 7 top, with Ctrl the opposite side; 0 home.
    if (!event.repeat && VIEW_KEYS[comboOf(event)] && viewport) { event.preventDefault(); viewFaceButtons.get(VIEW_KEYS[comboOf(event)]).click(); return true; }
    // ` opens the radial menu at the pointer (hold, move, release; or tap and click).
    if (isRadialKey(event) && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      if (!event.repeat) {
        const box = container.getBoundingClientRect();
        radialMenu.openAt(lastPointer.inside ? lastPointer.x : box.left + box.width / 2, lastPointer.inside ? lastPointer.y : box.top + box.height / 2, { hold: radialGestureAllowed() ? 'key' : null });
      }
      return true;
    }
    return false;
  }
  window.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (modalDialogOpen()) return;
    // A key after a blocked start ends its notice (the key may give a new one).
    if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) clearFlowNotice();
    // The open command palette or radial menu owns the keyboard: its own handler takes every key.
    if (commandPalette.open || radialMenu.open) return;
    if (isRibbonToggleKey(event)) { event.preventDefault(); if (!event.repeat) ribbonToggle.toggle(); return; }
    // A timeline dialog or menu owns the keyboard (Esc, Enter, arrows) until it closes.
    if (timelineUI?.modalOpen()) return;
    if (isPaletteKey(event)) { event.preventDefault(); if (!event.repeat) commandPalette.show(); return; }
    // Alt+Z flips X-Ray on and off, in any state: it changes the picture only.
    if (isXrayKey(event) && !editable(event.target)) { event.preventDefault(); if (!event.repeat) setDisplayStyle(toggleXray(viewport?.displayStyle, displayStyleBeforeXray)); return; }
    // Space opens it too, in a sketch as well, unless a field or a keyboard-focused control wants the key or a dialog is open.
    if (isPaletteSpace(event, reachedByKeyboard) && !document.querySelector('dialog[open]')) { event.preventDefault(); if (!event.repeat) commandPalette.show(); return; }
    // Shift+Space lists only what can run right now, given what is selected.
    if (event.key === ' ' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !editable(event.target) && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      if (!event.repeat) commandPalette.show({ available: true });
      return;
    }
    // Esc abandons a box being dragged and leaves the selection as it was.
    if (event.key === 'Escape' && selectUI?.cancelBox()) { event.preventDefault(); return; }
    if (pressesFocusedButton(event)) return;
    // Pattern and a sketch take their own keys; of the rest only the display keys get through (no Solid shortcut starts a second command).
    if (patternUI?.active) {
      if (patternUI.key(event)) { if (event.key === 'Escape' && !patternUI.active) focusAfterEnd(); }
      else if (!commandKey(event)) displayKey(event);
      return;
    }
    if (insertUI?.key(event)) return;
    if (roundKey(event)) return;
    const { phase } = current().state;
    // A key the user assigned in the palette runs its command ahead of any built-in key of the same name. A field keeps its
    // typing, a size being typed keeps its digits, and a key whose command is not offered here falls through to the built-ins.
    if (keymap.size && !editable(event.target) && !document.querySelector('dialog[open]') && !((phase === 'size' || sketchUI?.typingSize) && /^[-0-9.]$/.test(event.key))) {
      const assigned = keymap.commandFor(comboOf(event));
      const command = assigned ? collectCommands(document).find((item) => item.key === assigned) : null;
      if (command) {
        event.preventDefault();
        event.stopPropagation();
        // A Solid command that cannot start says why (command flow); any other unavailable command stays quiet as before.
        if (!event.repeat && (!command.disabled || flowCommandButton(command.button) || command.button === repeatButton)) pressCommand(command.button);
        return;
      }
    }
    // The Drawing workspace takes its own keys (Esc, Enter, Delete, F, Undo / Redo); no modeling key reaches the hidden model.
    if (drawingUI?.active) { drawingUI.key(event); return; }
    // A sketch takes its own keys. Its profile Extrude is a Solid command like any other: a command key accepts it and starts that command.
    if (sketchUI?.active) { if (!sketchUI.key(event) && !(sketchUI.extrudeOptions && commandKey(event))) displayKey(event); return; }
    const state = editor.state;
    // Esc with no command open stops a Speed Up Pattern check first (pattern-speedup-ui.js): an edit waiting behind it then goes first.
    if (event.key === 'Escape' && !commandOpen() && patternSpeedupUI?.cancel()) { event.preventDefault(); event.stopPropagation(); return; }
    // Esc stops a long operation that runs with no command open (Undo, a marker move, Delete, Open…): nothing is changed.
    if (event.key === 'Escape' && state.pending && !state.draft && !commandOpen()) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) stopOperation();
      return;
    }
    if (event.key === 'Escape' && assembleUI?.dragCancel()) { event.preventDefault(); return; }
    if (event.key === 'Escape' && (!selectMenu.hidden || !createMenu.hidden || !modifyMenu.hidden || !constructMenu.hidden || !inspectMenu.hidden || !insertMenu.hidden || !assembleMenu.hidden)) { const wasSelectOpen = !selectMenu.hidden; closeMenu(); if (wasSelectOpen) selectMenuButton.focus(); event.preventDefault(); return; }
    if (event.key === 'Escape' && componentUI?.menuOpen) return;
    if (libraryUI?.key(event)) return;
    if (appearanceUI?.key(event) || materialUI?.key(event) || parametersUI?.key(event)) return;
    if (event.key === 'Escape' && !propertiesPanel.hidden) { setPropertiesBody(null); render(editor.state); event.preventDefault(); return; }
    if (event.key === 'Escape' && assetUI?.active) { event.preventDefault(); event.stopPropagation(); assetUI.cancel(); render(editor.state); return; }
    if (event.key === 'Enter' && !event.repeat && assetUI?.kind === 'stl-batch' && !editor.state.pending) { event.preventDefault(); event.stopPropagation(); void confirm(); return; }
    if(solidAnalysisUI?.active && solidAnalysisUI.key(event))return;
    if (inspectUI?.active && inspectUI.key(event)) return;
    if (event.key === 'Escape' && assembleBrowser?.menuOpen) return;
    if (assembleUI?.active && (event.key === 'Escape' || event.key === 'Enter') && assembleUI.key(event)) return;
    if ((state.draft || moveSession || extrudeEmpty || combineSession || planeSession || alignUI?.active || phase !== 'idle') && (event.key === 'Escape' || event.key === 'Enter')) {
      if (event.key === 'Enter' && !state.draft && phase !== 'size') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') cancelAll();
      else if (state.draft) void confirmAndRefocus();
      else if (current().commitTyped()) enterEdit();
      return;
    }
    if (phase === 'size' && /^[-0-9.]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !editable(event.target)) {
      // Fusion lets you type a size straight away: digits land in the first size field.
      event.preventDefault();
      labelInputs.length.focus();
      labelInputs.length.value = event.key;
      labelInputs.length.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // Esc puts an armed Fillet away and keeps the selection, as Esc aborts Plasticity's auto-invoked Fillet; a second Esc clears.
    if (event.key === 'Escape' && phase === 'idle' && !state.draft && armedEdges && !roundSession) {
      event.preventDefault();
      if (!event.repeat) dismissArmedFillet();
      return;
    }
    if (event.key === 'Escape' && phase === 'idle' && !state.draft && (selectionSize(currentSelection()) || selectedPlaneId || sketchUI?.selectedProfile || notice)) {
      event.preventDefault();
      clearAllSelection();
      return;
    }
    // Esc with nothing else to close or clear ends a temporary Isolate (isolation-ui.js).
    if (event.key === 'Escape' && phase === 'idle' && !state.draft && isolationUI?.key(event, { escape: true })) return;
    if (editable(event.target)) return;
    // Delete removes what is selected on the canvas (not Backspace); a timeline tile, a Browser row or a field keeps its own Delete.
    if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && deleteTargetsViewport(event)) {
      event.preventDefault();
      if (!event.repeat) void deleteSelection();
      return;
    }
    if (displayKey(event)) return;
    // 1 to 5 set the selection mode; Shift adds or removes that kind. Only while clicking selects (not in a command or a sketch).
    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && /^Digit[1-5]$/.test(event.code) && pickingAllowed(editor.state)) {
      const mode = selectModeForKey(event.code.slice(5));
      if (mode && setSelectMode(mode.id, event.shiftKey)) { event.preventDefault(); return; }
    }
    // S searches commands, as Fusion's shortcut box does (inside a sketch S is the Select tool, taken above).
    if (event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat) {
      event.preventDefault();
      commandPalette.show();
      return;
    }
    // V is Fusion's Toggle Visibility: it hides the selected bodies.
    if (event.key.toLowerCase() === 'v' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat && phase === 'idle' && !state.draft && selection.length) {
      event.preventDefault();
      hideSelectedBodies();
      return;
    }
    // Shift+I isolates the selected bodies for now, or ends Isolate.
    if (isolationUI?.key(event, { selection: phase === 'idle' && !state.draft ? [...selection] : [] })) return;
    const viewShortcut = event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && kernelState === 'ready' ? commandForShiftShortcut(event.key) : null;
    if (viewShortcut) { event.preventDefault(); startAnalysis(viewShortcut.id); return; }
    // Fusion's command keys (F Fillet, M Move, E Extrude, Q Press Pull, A Appearance, I Measure, J Joint, Shift+J As-built Joint)
    // press their ribbon button: with a command open that accepts it first, and a command that cannot start says why.
    if (commandKey(event)) return;
    const analysisShortcut = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat && phase === 'idle' ? commandForShortcut(event.key) : null;
    if (analysisShortcut) {
      event.preventDefault();
      startAnalysis(analysisShortcut.id);
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || kernelState !== 'ready' || phase !== 'idle' || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
    const key = event.key.toLowerCase();
    // Copy (Ctrl+C) a component, Paste (Ctrl+V) an instance of it, Paste New (Ctrl+Shift+V) an independent copy (instances-ui.js).
    if ((key === 'c' || key === 'v') && !state.draft && instancesUI?.key(event)) return;
    if (key === 'z' || key === 'y') {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) void editor.redo();
      else void editor.undo();
    }
  }, { capture: true });
}
