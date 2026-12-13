// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let render;
export let messageField;
export let confirmAndRefocus;
export let cancelAll;
export let confirm;
export let relativePoint;
export let closeMenu;
export let choosePlane;
export let startModify;
export let clickBody;
export let setBodySelection;
export let candidateFaceSafe;
export let editExisting;
export let focusAfterEnd;
export let activeDocument;

export function provideHooks(hooks) {
  ({ render, messageField, confirmAndRefocus, cancelAll, confirm, relativePoint, closeMenu, choosePlane, startModify, clickBody, setBodySelection, candidateFaceSafe, editExisting, focusAfterEnd, activeDocument } = hooks);
}
