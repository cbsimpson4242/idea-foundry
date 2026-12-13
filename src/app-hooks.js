// Functions main.js keeps (messageField, closeMenu, the canvas helpers relativePoint and candidateFaceSafe, activeDocument) that
// the modules split out of it call back into. main.js hands them over with provideHooks() as its first statement, before anything
// else runs, so a module may call them at any time, as main.js's own hoisted function declarations could be.

export let messageField;
export let relativePoint;
export let closeMenu;
export let candidateFaceSafe;
export let activeDocument;
// render() lives in render.js, which imports nearly every module; drag-frames.js reaches it through here instead, so that module
// stays free of import cycles (Fillet reads its DRAG_SETTLE_MS while it loads).
export let render;

export function provideHooks(hooks) {
  ({ messageField, relativePoint, closeMenu, candidateFaceSafe, activeDocument, render } = hooks);
}
