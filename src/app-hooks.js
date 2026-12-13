// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let canStartCommand;
export let render;
export let messageField;
export let confirmAndRefocus;
export let cancelAll;
export let confirm;
export let current;
export let toNumber;
export let setInput;
export let selectionAllowed;
export let relativePoint;
export let editable;
export let clearExtraSelection;
export let closeMenu;
export let choosePlane;
export let isValid;
export let bodyName;
export let fieldsOf;
export let startModify;
export let clickBody;
export let setBodySelection;
export let candidate;
export let candidateFaceSafe;
export let noteProgress;
export let runningCommands;
export let openCommand;
export let editExisting;

export function provideHooks(hooks) {
  ({ canStartCommand, render, messageField, confirmAndRefocus, cancelAll, confirm, current, toNumber, setInput, selectionAllowed, relativePoint, editable, clearExtraSelection, closeMenu, choosePlane, isValid, bodyName, fieldsOf, startModify, clickBody, setBodySelection, candidate, candidateFaceSafe, noteProgress, runningCommands, openCommand, editExisting } = hooks);
}
