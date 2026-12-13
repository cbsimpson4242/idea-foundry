// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let canStartCommand;
export let render;
export let messageField;
export let refuse;
export let noteInPanel;
export let renderGizmoField;
export let confirmAndRefocus;
export let cancelAll;
export let confirm;
export let current;
export let toNumber;
export let setInput;
export let selectionAllowed;
export let roundLineText;
export let relativePoint;
export let editable;
export let clearExtraSelection;
export let shellLineText;
export let closeMenu;
export let choosePlane;
export let planeLineText;
export let combineLineText;
export let isValid;
export let bodyName;
export let extrudeLineText;
export let fieldsOf;
export let startModify;
export let clickBody;
export let setBodySelection;
export let candidate;
export let moveLineText;
export let candidateFaceSafe;

export function provideHooks(hooks) {
  ({ canStartCommand, render, messageField, refuse, noteInPanel, renderGizmoField, confirmAndRefocus, cancelAll, confirm, current, toNumber, setInput, selectionAllowed, roundLineText, relativePoint, editable, clearExtraSelection, shellLineText, closeMenu, choosePlane, planeLineText, combineLineText, isValid, bodyName, extrudeLineText, fieldsOf, startModify, clickBody, setBodySelection, candidate, moveLineText, candidateFaceSafe } = hooks);
}
