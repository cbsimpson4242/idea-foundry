// Elements of the page shell (index.html) that main.js and the modules split out of it share.
const $ = (selector) => document.querySelector(selector);
export const status = $('#status');
export const container = $('#viewport');
// The dimension overlay of a primitive being created or edited: its labels, height and corner handles and leaders.
export const overlay = $('#dimensions');
export const SLOTS = ['length', 'width', 'height'];
export const labels = Object.fromEntries(SLOTS.map((slot) => [slot, $(`.dim-label[data-axis="${slot}"]`)]));
export const labelInputs = Object.fromEntries(SLOTS.map((slot) => [slot, labels[slot].querySelector('input')]));
export const heightHandle = $('.handle-height');
export const cornerHandles = [...overlay.querySelectorAll('.handle-corner')];
export const leaders = [...overlay.querySelectorAll('.leader')];
// The primitive panel's Position fields.
export const POSITION = ['x', 'y', 'z']; // world coordinates of the feature's anchor (box first corner, cylinder centre)
export const positionInputs = { x: $('#panel-x'), y: $('#panel-y'), z: $('#panel-z') };
