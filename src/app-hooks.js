// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let render;
export let messageField;
export let relativePoint;
export let closeMenu;
export let startModify;
export let candidateFaceSafe;
export let activeDocument;
export let removeBodies;
export let creatingStep;

export function provideHooks(hooks) {
  ({ render, messageField, relativePoint, closeMenu, startModify, candidateFaceSafe, activeDocument, removeBodies, creatingStep } = hooks);
}
