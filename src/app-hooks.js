// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let render;
export let messageField;
export let relativePoint;
export let closeMenu;
export let startModify;
export let clickBody;
export let setBodySelection;
export let candidateFaceSafe;
export let activeDocument;

export function provideHooks(hooks) {
  ({ render, messageField, relativePoint, closeMenu, startModify, clickBody, setBodySelection, candidateFaceSafe, activeDocument } = hooks);
}
