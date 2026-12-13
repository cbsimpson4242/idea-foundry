// Functions main.js keeps (rendering, the command start checks, …) that the modules split out of it call back into. main.js hands
// them over with provideHooks() as its first statement, before anything else runs, so a module may call them at any time, as
// main.js's own hoisted function declarations could be.

export let canStartCommand;
export let render;

export function provideHooks(hooks) {
  ({ canStartCommand, render } = hooks);
}
