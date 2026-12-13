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
// Ribbon commands the command keys and the command flow name (the Validate item of the Inspect menu is created here; main.js adds
// it to the menu).
export const assembleTools = { component: $('#tool-new-component'), joint: $('#tool-joint'), 'as-built': $('#tool-as-built-joint') };
export const modifyAppearanceItem = $('#modify-menu-appearance');
export const measureButton = $('#tool-measure');
export const canvasButton = $('#tool-canvas');
// Validate is contextual rather than a catalog command: it exists for the selected imported BRep body.
export const validateItem = document.createElement('button');
validateItem.id = 'inspect-menu-validate'; validateItem.type = 'button'; validateItem.setAttribute('role', 'menuitem'); validateItem.disabled = true;
validateItem.innerHTML = '<svg aria-hidden="true"><use href="#i-measure" /></svg>Validate Imported Body…';
export const pressPullButton = $('#tool-press-pull');
// The primitive panel, its option rows and size fields, and the view controls the overlay keeps clear of.
export const primitiveOptions = $('#primitive-options');
export const panel = $('#box-panel');
export const panelInputs = { length: $('#panel-length'), width: $('#panel-width'), height: $('#panel-height') };
export const viewControls = $('#view-controls');
