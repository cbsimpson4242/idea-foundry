// What moving the mouse and running a command cost on the main thread, counted only on a page opened with `?timing` (as the
// kernel timings in kernel-client.js are): full application renders, drag frames (render.js render with `drag`), hover-path
// updates, viewport frames drawn and the milliseconds spent drawing them, full-scene raycasts (Three.js raycasts over the whole
// displayed model), rebuilds of the viewport's screen-space pick index (one pass over every triangle, once per camera or
// model change), and builds of the body pick mesh's geometry (the model a command picks its input on, viewport.js). The counters live on `globalThis.__frameCounters`; benchmarks reset them by assigning zeros. On a normal page
// nothing is counted.
const timed = typeof location !== 'undefined' && new URLSearchParams(location.search).has('timing');

export const frameCounters = timed
  ? (globalThis.__frameCounters = { renders: 0, dragFrames: 0, hoverUpdates: 0, frames: 0, frameMs: 0, raycasts: 0, pickIndexBuilds: 0, bodyPickBuilds: 0 })
  : null;

export function tally(name, amount = 1) {
  if (frameCounters) frameCounters[name] += amount;
}
